import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createWalletRepository, WalletRecordIntegrityError } from '../../packages/modules/wallet/persistence.mjs';
import { getCardCatalogMetadata, getCardCatalogProductById } from '../../packages/modules/wallet/card-catalog.mjs';
import {
  grantRecordAccess,
  NotFoundError,
  revokeRecordGrant,
  updateVisibility,
  UnauthorizedError,
} from '../../packages/platform/authz/index.mjs';
import { createHousehold, revokeMember } from '../../packages/platform/household/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import { fixture, NOW } from '../platform/helpers.mjs';

const TEST_KEY = Buffer.alloc(32, 0x37);
const PURPOSE = 'family-os.wallet.record.v1';

function testCryptor() {
  let sealCalls = 0;
  let openCalls = 0;
  const contexts = [];
  const contextBytes = (context) => Buffer.from(JSON.stringify({
    purpose: context.purpose,
    householdId: context.householdId,
    ownerId: context.ownerId,
    recordRef: context.recordRef,
    schemaVersion: context.schemaVersion,
  }));
  return {
    get sealCalls() { return sealCalls; },
    get openCalls() { return openCalls; },
    contexts,
    sealJson(value, context) {
      sealCalls += 1;
      contexts.push({ ...context });
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', TEST_KEY, nonce);
      cipher.setAAD(contextBytes(context));
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
      return {
        version: 1,
        algorithm: 'A256GCM',
        keyId: 'synthetic-wallet-key-v1',
        nonce: nonce.toString('base64url'),
        ciphertext: ciphertext.toString('base64url'),
        tag: cipher.getAuthTag().toString('base64url'),
      };
    },
    openJson(envelope, context) {
      openCalls += 1;
      const decipher = createDecipheriv('aes-256-gcm', TEST_KEY, Buffer.from(envelope.nonce, 'base64url'));
      decipher.setAAD(contextBytes(context));
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
      return JSON.parse(Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64url')),
        decipher.final(),
      ]).toString('utf8'));
    },
  };
}

function repository(db, cryptor = testCryptor()) {
  return { repo: createWalletRepository(db, cryptor), cryptor };
}

const cardData = (lastFour = '1234') => ({
  productRef: 'product-synthetic-001',
  issuerRef: 'issuer-synthetic-001',
  ownerId: 'user_owner_001',
  lifecycle: 'active',
  lastFour,
  openedOn: '2026-11-26',
  annualFeeMinor: 9500,
  accountRef: 'wallet-account-synthetic-001',
  companionId: 'synthetic-companion-001',
});

function createInput(overrides = {}) {
  return {
    recordRef: 'wallet-record-synthetic-001',
    recordType: 'card_account',
    schemaVersion: 1,
    status: 'active',
    data: cardData(),
    clientActionId: 'wallet-create-0001',
    now: NOW,
    ...overrides,
  };
}

test('W-PERSIST-001: create, read, update, replay, and stale writes use encrypted payloads and stable versions', () => {
  const { db, principal, close } = fixture();
  const cryptor = testCryptor();
  try {
    const owner = principal();
    const repo = createWalletRepository(db, cryptor);
    const created = repo.createWalletRecord(owner, createInput());
    assert.equal(created.version, 2);
    assert.equal(created.replayed, false);
    assert.equal(cryptor.sealCalls, 1);
    const createReplay = repo.createWalletRecord(owner, createInput());
    assert.equal(createReplay.replayed, true);
    assert.equal(createReplay.version, 2);
    assert.equal(cryptor.sealCalls, 1, 'a create retry must reuse its receipt without resealing');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM wallet_record_revisions WHERE record_ref = ?').get(created.recordRef).count, 1);
    assert.throws(() => repo.updateWalletRecord(owner, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'wallet-create-0001',
      data: cardData('1111'),
      now: NOW,
    }), { name: 'ConflictError', code: 'version_conflict' });

    const stored = db.prepare('SELECT encrypted_payload_json FROM wallet_record_revisions WHERE record_ref = ? AND revision = 1').get(created.recordRef);
    assert.ok(stored);
    assert.doesNotMatch(stored.encrypted_payload_json, /lastFour|1234|annualFeeMinor|9500/);
    const outbox = db.prepare('SELECT payload_json FROM event_outbox WHERE subject_ref = ?').get(created.recordRef);
    assert.deepEqual(JSON.parse(outbox.payload_json), {
      entity_ref: created.recordRef,
      version: 2,
      record_ref: created.recordRef,
      record_kind: 'card_account',
      record_schema_version: 1,
      record_status: 'active',
    });
    assert.doesNotMatch(outbox.payload_json, /issuer-synthetic|product-synthetic|1234|9500/);

    const read = repo.readWalletRecord(owner, created.recordRef);
    assert.equal(read.version, 2);
    assert.deepEqual(read.data, cardData());
    assert.deepEqual(repo.listWalletRecords(owner).map((record) => record.recordRef), [created.recordRef]);
    assert.deepEqual(repo.listWalletRecords(principal('user_member_001')), [], 'owner-private cards do not appear in another member list');
    const updated = repo.updateWalletRecord(owner, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'wallet-update-0001',
      data: cardData('9876'),
      now: NOW,
    });
    assert.equal(updated.version, 3);
    const sealCountAfterUpdate = cryptor.sealCalls;
    const replay = repo.updateWalletRecord(owner, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'wallet-update-0001',
      data: cardData('0000'),
      now: NOW,
    });
    assert.equal(replay.replayed, true);
    assert.equal(replay.version, 3);
    assert.equal(cryptor.sealCalls, sealCountAfterUpdate, 'a replay must not rewrite the encrypted payload');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM wallet_record_revisions WHERE record_ref = ?').get(created.recordRef).count, 2);
    assert.equal(repo.createWalletRecord(owner, createInput()).version, 2, 'a create receipt preserves its original version after later edits');
    assert.throws(() => repo.createWalletRecord(owner, createInput({ clientActionId: 'wallet-update-0001' })), { name: 'ConflictError', code: 'version_conflict' });
    assert.equal(repo.readWalletRecord(owner, created.recordRef).data.lastFour, '9876');
    assert.throws(() => repo.updateWalletRecord(owner, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'wallet-update-0002',
      data: cardData('0001'),
      now: NOW,
    }), { name: 'ConflictError', code: 'version_conflict' });
    assert.equal(repo.readWalletRecord(owner, created.recordRef).data.lastFour, '9876');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM event_outbox').get().count, 2);
  } finally { close(); }
});

test('W-T-G06 / W-PERSIST-PAGE-001: immutable keyset pages traverse every high-volume owner record exactly once', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const repo = createWalletRepository(db, testCryptor());
    const expected = [];
    for (let index = 0; index < 1_003; index += 1) {
      const recordRef = `wallet-page-${String(index).padStart(4, '0')}`;
      expected.push(recordRef);
      repo.createWalletRecord(owner, {
        recordRef,
        recordType: 'card_account',
        schemaVersion: 1,
        status: 'active',
        data: cardData(String(index % 10).padStart(4, '0')),
        clientActionId: `wallet-page-create-${String(index).padStart(4, '0')}`,
        now: NOW,
      });
    }

    const traversed = [];
    let cursor = null;
    let pageCount = 0;
    do {
      const page = repo.listWalletRecordsPage(owner, { recordType: 'card_account', limit: 137, cursor });
      assert.ok(page.records.length <= 137);
      traversed.push(...page.records.map(({ recordRef }) => recordRef));
      cursor = page.nextCursor;
      pageCount += 1;
      if (pageCount === 1) {
        repo.updateWalletRecord(owner, traversed[0], {
          expectedVersion: 2,
          clientActionId: 'wallet-page-update-0001',
          data: cardData('9999'),
          now: '2026-11-27T12:00:00.000Z',
        });
      }
    } while (cursor);

    assert.equal(pageCount, 8);
    assert.equal(traversed.length, 1_003);
    assert.equal(new Set(traversed).size, 1_003, 'page boundaries must not duplicate records');
    assert.deepEqual(traversed, expected.sort((left, right) => right.localeCompare(left)));
    assert.equal(repo.listWalletRecordsPage(principal('user_member_001'), { recordType: 'card_account', limit: 137 }).records.length, 0,
      'pagination remains member-private');
    assert.throws(() => repo.listWalletRecordsPage(owner, { cursor: 'not-a-cursor' }), { message: 'Invalid wallet page cursor' });
  } finally { close(); }
});

test('W-PERSIST-008 / PL086: wallet persistence uses the real platform AES-GCM cryptor and owner-bound AAD', () => {
  const { db, principal, close } = fixture();
  const resolver = createKeyResolver({ activeKeyId: 'wallet-integration-v1', keys: { 'wallet-integration-v1': Buffer.alloc(32, 0x5b) } });
  const cryptor = createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) });
  try {
    const owner = principal();
    const repository = createWalletRepository(db, cryptor);
    const created = repository.createWalletRecord(owner, createInput());
    const stored = db.prepare('SELECT encrypted_payload_json FROM wallet_record_revisions WHERE record_ref = ? AND revision = 1').get(created.recordRef).encrypted_payload_json;
    assert.equal(stored.includes('product-synthetic-001'), false);
    assert.equal(stored.includes('annualFeeMinor'), false);
    assert.deepEqual(repository.readWalletRecord(owner, created.recordRef).data, cardData());
    assert.throws(() => cryptor.openJson(JSON.parse(stored), {
      purpose: PURPOSE,
      householdId: owner.householdId,
      ownerId: 'user_member_001',
      recordRef: created.recordRef,
      schemaVersion: 1,
    }), /could not be opened/);
  } finally {
    destroyKeyResolver(resolver);
    close();
  }
});

test('W-PERSIST-002: records start private and household summary sharing returns only the owner-approved summary', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const { repo, cryptor } = repository(db);
    const created = repo.createWalletRecord(owner, createInput());
    assert.equal(db.prepare('SELECT share_scope FROM entity_registry WHERE entity_ref = ?').get(created.recordRef).share_scope, 'private');
    assert.throws(() => repo.readWalletRecord(member, created.recordRef), NotFoundError);

    updateVisibility(db, owner, created.recordRef, {
      scope: 'household_summary',
      summary: { label: 'Synthetic travel card', state: 'active' },
      confirmed: true,
      now: NOW,
    });
    const callsBeforeSummary = cryptor.openCalls;
    const summary = repo.readWalletRecord(member, created.recordRef, { access: 'summary' });
    assert.deepEqual(summary, {
      access: 'summary',
      recordRef: created.recordRef,
      version: 3,
      summary: { label: 'Synthetic travel card', state: 'active' },
    });
    assert.equal(cryptor.openCalls, callsBeforeSummary, 'summary access never decrypts private payload');
    assert.throws(() => repo.readWalletRecord(member, created.recordRef), NotFoundError);
    assert.equal('data' in summary, false);
  } finally { close(); }
});

test('W-PERSIST-003: full-record grants are checked on each read and stop working when revoked', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const { repo } = repository(db);
    const created = repo.createWalletRecord(owner, createInput());
    const grant = grantRecordAccess(db, owner, created.recordRef, {
      memberId: member.userId,
      permission: 'read_full',
      confirmed: true,
      now: NOW,
    });
    assert.equal(repo.readWalletRecord(member, created.recordRef).access, 'full');
    revokeRecordGrant(db, owner, created.recordRef, grant.grantId, { now: NOW });
    assert.throws(() => repo.readWalletRecord(member, created.recordRef), NotFoundError);
    assert.throws(() => repo.updateWalletRecord(member, created.recordRef, {
      expectedVersion: 3,
      clientActionId: 'member-update-0001',
      data: cardData('7777'),
      now: NOW,
    }), NotFoundError);
  } finally { close(); }
});

test('W-PERSIST-009 / PL007: member-scoped summary grants expose only the approved fields and revoke immediately', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const { repo } = repository(db);
    const created = repo.createWalletRecord(owner, createInput());
    const grant = grantRecordAccess(db, owner, created.recordRef, {
      memberId: member.userId,
      permission: 'read_summary',
      summary: { label: 'Approved travel account' },
      confirmed: true,
      now: NOW,
    });
    assert.deepEqual(repo.readWalletRecord(member, created.recordRef, { access: 'summary' }), {
      access: 'summary', recordRef: created.recordRef, version: 3, summary: { label: 'Approved travel account' },
    });
    assert.throws(() => repo.readWalletRecord(member, created.recordRef), NotFoundError);
    revokeRecordGrant(db, owner, created.recordRef, grant.grantId, { now: NOW });
    assert.throws(() => repo.readWalletRecord(member, created.recordRef, { access: 'summary' }), NotFoundError);
  } finally { close(); }
});

test('W-PERSIST-004: revoked membership and foreign-household lookups cannot read or write the record', () => {
  const { db, principal, household, close } = fixture();
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const { repo } = repository(db);
    const created = repo.createWalletRecord(owner, createInput());
    const foreignHousehold = createHousehold(db, { ownerUserId: 'user_other_owner_001', displayName: 'Other Synthetic Home', now: NOW });
    const foreignPrincipal = {
      userId: 'user_other_owner_001',
      householdId: foreignHousehold.householdId,
    };
    assert.throws(() => repo.readWalletRecord(foreignPrincipal, created.recordRef), NotFoundError);
    assert.throws(() => repo.updateWalletRecord(member, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'member-update-0002',
      data: cardData('4444'),
      now: NOW,
    }), NotFoundError);

    revokeMember(db, owner, member.userId, { now: NOW });
    assert.throws(() => repo.readWalletRecord(member, created.recordRef), UnauthorizedError);
    assert.throws(() => repo.updateWalletRecord(member, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'member-update-0003',
      data: cardData('4444'),
      now: NOW,
    }), UnauthorizedError);
    assert.equal(household.householdId, owner.householdId);
  } finally { close(); }
});

test('W-PERSIST-005: prohibited financial identifiers, credentials, malformed shapes, and oversized values fail before persistence', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const { repo } = repository(db);
    const invalid = [
      { pan: '4111111111111111' },
      { card: { cvv: '123' } },
      { issuerPassword: 'not-a-real-password' },
      { bankAccessToken: 'synthetic-token-value' },
      { accountNumber: '0000123456789012' },
      { notes: 'full account identifier 123456789012' },
      { notes: 'grouped identifier 1234-5678-9012' },
      { accountId: '123456789012' },
      { accountId: 12345678 },
      { lastFour: '12345' },
      { accountRef: 'wallet-account-123456789012' },
      { sourceAccountId: 'provider-account-synthetic' },
      { ownerId: 'user_other_owner_001' },
      { householdId: 'household-other-synthetic' },
      { recordRef: 'wallet-record-other-synthetic' },
    ];
    for (let index = 0; index < invalid.length; index += 1) {
      assert.throws(() => repo.createWalletRecord(owner, createInput({
        recordRef: `wallet-invalid-${index}`,
        clientActionId: `wallet-invalid-${String(index).padStart(4, '0')}`,
        data: invalid[index],
      })), TypeError);
    }
    assert.throws(() => repo.createWalletRecord(owner, createInput({ recordType: 'unknown_type' })), TypeError);
    assert.throws(() => repo.createWalletRecord(owner, createInput({ schemaVersion: 2 })), TypeError);
    assert.throws(() => repo.createWalletRecord(owner, createInput({ data: [] })), TypeError);
    const cyclic = {}; cyclic.self = cyclic;
    assert.throws(() => repo.createWalletRecord(owner, createInput({ data: cyclic })), TypeError);
    assert.throws(() => repo.createWalletRecord(owner, createInput({ data: { memo: 'x'.repeat(1_048_577) } })), RangeError);
    assert.throws(() => repo.createWalletRecord(owner, createInput({ data: { accountId: '1234567890' } })), TypeError);
    const issuerReference = '1'.repeat(64);
    const issuerReferenceRecord = repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-record-issuer-reference',
      clientActionId: 'wallet-issuer-ref-001',
      data: { issuerAccountRef: issuerReference },
    }));
    assert.ok(issuerReferenceRecord.recordRef, 'opaque SHA-256 issuer references may contain long digit runs');
    assert.throws(() => repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-record-invalid-issuer-reference',
      clientActionId: 'wallet-issuer-ref-002',
      data: { issuerAccountRef: 'provider-account-12345678' },
    })), TypeError);
    const issuerObservationRecord = repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-record-issuer-observation',
      clientActionId: 'wallet-issuer-obs-001',
      data: { sourceEvidenceRef: 'familyos://issuer-observation/11111111-1111-4111-8111-111111111111' },
    }));
    assert.ok(issuerObservationRecord.recordRef, 'opaque internal observation URIs are not payment identifiers');
    const allowed = repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-record-internal-ref',
      clientActionId: 'wallet-internal-001',
      data: { accountId: 'wallet-account-synthetic-002', companionId: 'synthetic-companion-002', lastFour: '4321' },
    }));
    assert.ok(allowed.recordRef);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM wallet_records').get().count, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM entity_registry WHERE module_id = ? AND entity_type = ?').get('wallet', 'wallet_record').count, 3);
  } finally { close(); }
});

test('W-PERSIST-006: authenticated context binds purpose, household, owner, record, and schema version', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const cryptor = testCryptor();
    const repo = createWalletRepository(db, cryptor);
    const created = repo.createWalletRecord(owner, createInput());
    assert.deepEqual(cryptor.contexts[0], {
      purpose: PURPOSE,
      householdId: owner.householdId,
      ownerId: owner.userId,
      recordRef: created.recordRef,
      schemaVersion: 1,
    });
    assert.deepEqual(repo.readWalletRecord(owner, created.recordRef).data, cardData());
    assert.equal(cryptor.sealCalls, 1);
    assert.equal(cryptor.openCalls, 1);

    const wrongContextEnvelope = cryptor.sealJson(cardData('0000'), {
      purpose: PURPOSE,
      householdId: owner.householdId,
      ownerId: 'user_other_owner_001',
      recordRef: created.recordRef,
      schemaVersion: 1,
    });
    db.prepare(`INSERT INTO wallet_record_revisions
      (record_ref, household_id, owner_id, revision, record_type, schema_version, status, encrypted_payload_json, created_at)
      VALUES (?, ?, ?, 2, 'card_account', 1, 'active', ?, ?)`)
      .run(created.recordRef, owner.householdId, owner.userId, JSON.stringify(wrongContextEnvelope), NOW);
    db.prepare('UPDATE wallet_records SET revision = 2 WHERE record_ref = ?').run(created.recordRef);
    assert.throws(() => repo.readWalletRecord(owner, created.recordRef), (error) => {
      assert.ok(error instanceof WalletRecordIntegrityError);
      assert.equal(error.code, 'wallet_record_context_or_authentication_failed');
      assert.doesNotMatch(error.message, /wrongContext|owner|payload|1234/);
      return true;
    });
    assert.throws(() => repo.updateWalletRecord(owner, created.recordRef, {
      expectedVersion: 2,
      clientActionId: 'wallet-update-bad-context',
      data: cardData('2222'),
      now: NOW,
    }), (error) => error instanceof WalletRecordIntegrityError && error.code === 'wallet_record_context_or_authentication_failed');
    assert.equal(db.prepare('SELECT revision FROM wallet_records WHERE record_ref = ?').get(created.recordRef).revision, 2);
  } finally { close(); }
});

test('W-PERSIST-010: source-bound issuer benefit money persists while generic identifiers and payment cards stay blocked', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const { repo } = repository(db);
    const snapshotRef = '11111111-1111-4111-8111-111111111111';
    const field = (value) => ({ state: 'observed_unconfirmed', value, candidates: [value], evidence: [{ snapshotRef }] });
    const schedule = { amountMinor: '10000000', currency: 'USD', kind: 'statement_credit', cadence: 'annual_unspecified' };
    const paymentCardSchedule = { ...schedule, amountMinor: '4111111111111111' };
    const coverage = { amountMinor: '750000000', currency: 'USD', scope: 'per covered event' };
    const deductible = { amountMinor: '10000000', currency: 'USD', scope: 'source scope not stated' };
    const productId = 'product-synthetic-benefit-terms';
    const benefitId = 'synthetic-benefit';
    const sourceId = 'a'.repeat(64);
    const sourceUrl = 'https://issuer.example/benefits/1438058793715253373.html';
    db.prepare(`INSERT INTO issuer_benefit_source_state
      (source_id, issuer_id, product_id, source_url, next_attempt_at, updated_at)
      VALUES (?, 'issuer-synthetic-001', ?, ?, ?, ?)`)
      .run(sourceId, productId, sourceUrl, NOW, NOW);
    db.prepare(`INSERT INTO issuer_benefit_term_snapshots
      (snapshot_id, source_id, issuer_id, product_id, source_url, content_sha256, captured_at,
       source_as_of, parser_version, structured_terms_json)
      VALUES (?, ?, 'issuer-synthetic-001', ?, ?, ?, ?, NULL,
        'issuer-benefit-intelligence@11', ?)`)
      .run(snapshotRef, sourceId, productId, sourceUrl, 'b'.repeat(64), NOW, JSON.stringify({ candidates: [{ benefitId, terms: {
        amountMinor: field('10000000'),
        amountSchedule: {
          state: 'observed_unconfirmed', value: [schedule, paymentCardSchedule], candidates: [schedule, paymentCardSchedule],
          evidence: [{ snapshotRef, value: schedule }, { snapshotRef, value: paymentCardSchedule }],
        },
        coverageLimits: {
          state: 'observed_unconfirmed', value: [coverage], candidates: [coverage], evidence: [{ snapshotRef, value: coverage }],
        },
        deductibles: {
          state: 'observed_unconfirmed', value: [deductible], candidates: [deductible], evidence: [{ snapshotRef, value: deductible }],
        },
      } }] }));
    const issuerTerms = {
      sources: [{ snapshotRef, url: sourceUrl, matchedBenefit: true, freshness: 'fresh' }],
      terms: {
        currency: field('USD'),
        amountMinor: field('10000000'),
        amountSchedule: { state: 'observed_unconfirmed', value: [schedule], candidates: [schedule], evidence: [{ snapshotRef, value: schedule }] },
        coverageLimits: { state: 'observed_unconfirmed', value: [coverage], candidates: [coverage], evidence: [{ snapshotRef, value: coverage }] },
        deductibles: { state: 'observed_unconfirmed', value: [deductible], candidates: [deductible], evidence: [{ snapshotRef, value: deductible }] },
      },
    };
    const created = repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-benefit-money-001',
      recordType: 'benefit',
      clientActionId: 'wallet-benefit-money-01',
      data: { catalogHint: { productId, benefitId, issuerTerms } },
    }));
    const persisted = repo.readWalletRecord(owner, created.recordRef).data.catalogHint.issuerTerms.terms;
    assert.equal(persisted.amountMinor.value, '10000000');
    assert.equal(persisted.amountSchedule.value[0].amountMinor, '10000000');
    assert.equal(persisted.coverageLimits.value[0].amountMinor, '750000000');
    assert.equal(persisted.deductibles.value[0].amountMinor, '10000000');
    assert.equal(repo.readWalletRecord(owner, created.recordRef).data.catalogHint.issuerTerms.sources[0].url, sourceUrl,
      'a long numeric source path is allowed only when it is present in the persisted exact-product snapshot');
    assert.throws(() => repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-benefit-fabricated-source-url',
      recordType: 'benefit',
      clientActionId: 'wallet-benefit-fake-url-1',
      data: { catalogHint: { productId, benefitId, issuerTerms: {
        ...issuerTerms,
        sources: [{ ...issuerTerms.sources[0], url: 'https://issuer.example/benefits/9999999999999999999.html' }],
      } } },
    })), /Full account identifiers are forbidden/,
    'a numerically identifying URL not backed by the exact persisted product snapshot stays blocked');
    assert.throws(() => repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-generic-large-money',
      clientActionId: 'wallet-generic-money-1',
      data: { amountMinor: '10000000', currency: 'USD', kind: 'statement_credit' },
    })), /Full account identifiers are forbidden/);
    const fabricatedSnapshotRef = '22222222-2222-4222-8222-222222222222';
    const fabricatedTerms = structuredClone(issuerTerms);
    fabricatedTerms.sources[0].snapshotRef = fabricatedSnapshotRef;
    for (const term of Object.values(fabricatedTerms.terms)) {
      if (Array.isArray(term?.evidence)) for (const evidence of term.evidence) evidence.snapshotRef = fabricatedSnapshotRef;
    }
    assert.throws(() => repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-benefit-fabricated-snapshot',
      recordType: 'benefit',
      clientActionId: 'wallet-benefit-fake-01',
      data: { catalogHint: { productId, benefitId, issuerTerms: fabricatedTerms } },
    })), /Full account identifiers are forbidden/,
    'a caller cannot bypass the account-identifier guard by fabricating source-reference metadata');

    assert.throws(() => repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-benefit-pan-guard',
      recordType: 'benefit',
      clientActionId: 'wallet-benefit-pan-01',
      data: { catalogHint: { productId, benefitId, issuerTerms: {
        ...issuerTerms,
        terms: { ...issuerTerms.terms, amountSchedule: {
          state: 'observed_unconfirmed', value: [paymentCardSchedule], candidates: [paymentCardSchedule],
          evidence: [{ snapshotRef, value: paymentCardSchedule }],
        } },
      } } },
    })), /Payment card numbers are forbidden/);
  } finally { close(); }
});

test('W-PERSIST-011: exact pinned catalog URLs survive identifier screening only for their matching card product', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const { repo } = repository(db);
    const product = getCardCatalogProductById('us-barclays-aarp-essential-rewards');
    const catalogFields = {
      catalogProductId: product.id,
      catalogSnapshotVersion: getCardCatalogMetadata().version,
      catalogOfficialUrl: product.officialUrl,
      catalogOfficialUrlWithheld: false,
      catalogSources: product.sources,
    };
    const created = repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-pinned-catalog-url-001',
      clientActionId: 'catalog-url-save-01',
      data: { ...cardData(), ...catalogFields },
    }));
    const persisted = repo.readWalletRecord(owner, created.recordRef);
    assert.equal(persisted.data.catalogOfficialUrl, product.officialUrl);
    assert.deepEqual(persisted.data.catalogSources, product.sources);

    const nestedCatalogHint = {
      version: getCardCatalogMetadata().version,
      productId: product.id,
      officialUrl: product.officialUrl,
      sourceUrls: product.sources,
    };
    const benefit = repo.createWalletRecord(owner, createInput({
      recordRef: 'wallet-pinned-catalog-nested-url-001',
      recordType: 'benefit',
      clientActionId: 'catalog-url-nested-01',
      data: { id: 'benefit-public-url', accountId: 'wallet-account-synthetic-001', catalogHint: nestedCatalogHint },
    }));
    assert.deepEqual(repo.readWalletRecord(owner, benefit.recordRef).data.catalogHint, nestedCatalogHint,
      'the exact same pinned public URL may be referenced from its versioned product benefit hint');

    for (const [suffix, changedFields] of [
      ['changed-url', { catalogOfficialUrl: product.officialUrl + '?other=12345678' }],
      ['foreign-product', { catalogProductId: 'us-amex-platinum' }],
      ['unlisted-source', { catalogSources: ['https://attacker.example/card/12345678'] }],
    ]) {
      assert.throws(() => repo.createWalletRecord(owner, createInput({
        recordRef: `wallet-pinned-catalog-${suffix}`,
        clientActionId: `catalog-url-${suffix}`,
        data: { ...cardData(), ...catalogFields, ...changedFields },
      })), /Full account identifiers are forbidden/, suffix);
    }
    for (const [suffix, hint] of [
      ['nested-changed-url', { ...nestedCatalogHint, officialUrl: product.officialUrl + '?other=12345678' }],
      ['nested-foreign-product', { ...nestedCatalogHint, productId: 'us-amex-platinum' }],
    ]) {
      assert.throws(() => repo.createWalletRecord(owner, createInput({
        recordRef: `wallet-pinned-catalog-${suffix}`,
        recordType: 'benefit',
        clientActionId: `catalog-url-${suffix}`,
        data: { id: `benefit-${suffix}`, accountId: 'wallet-account-synthetic-001', catalogHint: hint },
      })), /Full account identifiers are forbidden/, suffix);
    }
  } finally { close(); }
});

test('W-PERSIST-007: migration constraints accept only the platform encrypted envelope and records are retained', () => {
  const { db, principal, close } = fixture();
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    assert.ok(tables.includes('wallet_records'));
    const { repo } = repository(db);
    const owner = principal();
    const created = repo.createWalletRecord(owner, createInput());
    assert.throws(() => db.prepare(`INSERT INTO wallet_record_revisions
      (record_ref, household_id, owner_id, revision, record_type, schema_version, status, encrypted_payload_json, created_at)
      VALUES (?, ?, ?, 2, 'card_account', 1, 'active', '{}', ?)`)
      .run(created.recordRef, owner.householdId, owner.userId, NOW), /CHECK/);
    assert.throws(() => db.prepare('DELETE FROM wallet_record_revisions WHERE record_ref = ?').run(created.recordRef), /append-only/);
    assert.throws(() => db.prepare('DELETE FROM wallet_records WHERE record_ref = ?').run(created.recordRef), /cannot be deleted/);
    assert.throws(() => db.prepare(`INSERT INTO wallet_records
      (record_ref, household_id, owner_id, record_type, schema_version, status, revision, created_at, updated_at)
      VALUES ('orphan-record', 'unknown-household', 'unknown-owner', 'card_account', 1, 'active', 1, ?, ?)`)
      .run(NOW, NOW));
  } finally { close(); }
});

