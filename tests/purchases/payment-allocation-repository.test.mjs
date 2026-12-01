import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHousehold, issueInvite, acceptInvite } from '../../packages/platform/household/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createArtifactMetadata, createImportBatch } from '../../packages/platform/sources/index.mjs';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { createWalletRepository } from '../../packages/modules/wallet/persistence.mjs';
import { validateWalletLedgerRecord } from '../../packages/modules/wallet/src/ledger-workflow.ts';
import { summarizeLedger } from '../../packages/modules/wallet/src/ledger.ts';
import { validateWalletPurchasePayment } from '../../packages/modules/purchases/payment-allocations.ts';
import { openDatabase } from '../../packages/platform/db/index.mjs';

const NOW = '2026-11-26T12:00:00.000Z';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

function fixture() {
  const db = openDatabase(':memory:');
  const household = createHousehold(db, { ownerUserId: OWNER_ID, displayName: 'Payment fixture', now: NOW });
  const invite = issueInvite(db, resolvePrincipal(db, { userId: OWNER_ID, householdId: household.householdId }), {
    intendedUserId: MEMBER_ID, role: 'member', expiresAt: '2026-11-27T12:00:00.000Z', now: NOW,
  });
  acceptInvite(db, { token: invite.token, userId: MEMBER_ID, now: NOW });
  return {
    db, household,
    owner: resolvePrincipal(db, { userId: OWNER_ID, householdId: household.householdId }),
    member: resolvePrincipal(db, { userId: MEMBER_ID, householdId: household.householdId }),
    close: () => db.close(),
  };
}

function cryptoFixture() {
  const resolver = createKeyResolver({ activeKeyId: 'payment-test-key', keys: { 'payment-test-key': Buffer.alloc(32, 0x57) } });
  return { resolver, cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: (keyId) => resolver.resolveKey(keyId) }) };
}

function cleanArtifact(db, owner, label, mime = 'image/png') {
  const hash = randomUUID().replaceAll('-', '').padEnd(64, 'a').slice(0, 64);
  const batch = createImportBatch(db, owner, {
    idempotencyKey: `${label}-${randomUUID()}`, contentSha256: hash, inputMime: mime, inputSizeBytes: 256,
    parserId: 'synthetic.payment_test', parserVersion: '1', now: NOW,
  });
  const blobRef = `blob:${randomUUID()}`;
  const artifact = createArtifactMetadata(db, owner, {
    importBatchId: batch.importBatchId, contentSha256: hash, sniffedMimeType: mime, declaredMimeType: mime,
    byteSize: 256, receivedAt: NOW, capturedAt: NOW, encryptedBlobRef: blobRef, now: NOW,
  });
  db.prepare(`INSERT INTO encrypted_artifact_blobs
    (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
    VALUES (?, ?, ?, ?, ?, 256, ?, 'present', ?)`)
    .run(blobRef, artifact.artifactId, owner.householdId, owner.userId, `blob-${randomUUID()}`, `blob-${randomUUID()}.json`, NOW);
  const identity = db.prepare(`SELECT a.content_sha256 AS hash, e.household_id AS householdId, e.owner_id AS ownerId
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(artifact.artifactId);
  db.prepare(`INSERT INTO artifact_scan_evidence
    (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'synthetic-av', '1', 'synthetic', 'clean', 'fixture_clean', ?)`)
    .run(randomUUID(), artifact.artifactId, identity.householdId, identity.ownerId, identity.hash, NOW);
  db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?`).run(artifact.artifactId);
  return { ...artifact, batchId: batch.importBatchId, contentSha256: hash };
}

async function seedPayments(f) {
  const paymentCrypto = cryptoFixture();
  const { cryptor } = paymentCrypto;
  const purchases = createPurchaseRepository(f.db, cryptor);
  const wallet = createWalletRepository(f.db, cryptor);
  const orderEvidence = cleanArtifact(f.db, f.owner, 'orders', 'text/csv');
  const paymentEvidence = cleanArtifact(f.db, f.owner, 'bank-statement');
  const provenance = { sourceId: 'synthetic.payment_fixture', evidenceId: orderEvidence.artifactId, capturedAt: NOW };
  const observed = (value) => ({ value, status: 'unverified', reason: null, provenance });
  const unknown = (reason) => ({ value: null, status: 'unknown', reason, provenance });
  const orderFacts = [40_000, 10_000, 10_000, 10_000].map((orderTotalMinor, index) => ({
    payload: {
      sourceOrderId: observed(`SYN-PAYMENT-${index + 1}`), orderDate: observed('2026-11-20'),
      orderTotalMinor: observed(orderTotalMinor), currency: observed('USD'),
      merchant: unknown('synthetic merchant not independently authenticated'),
    },
    items: [],
  }));
  const review = await purchases.createImportReview(f.owner, {
    importBatchId: orderEvidence.batchId, sourceArtifactId: orderEvidence.artifactId,
    normalizedObservations: { source: { evidenceId: orderEvidence.artifactId, contentSha256: orderEvidence.contentSha256, capturedAt: NOW }, coverage: { status: 'unknown', reason: 'Synthetic fixture is incomplete.' } },
    orders: orderFacts, now: NOW,
  });
  const orders = await purchases.listOrders(f.owner, review.reviewRef);
  for (const order of orders) purchases.confirmOrder(f.owner, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: `pay-confirm-${randomUUID()}`, now: NOW });

  const accountRef = randomUUID();
  wallet.createWalletRecord(f.owner, {
    recordRef: accountRef, recordType: 'card_account', schemaVersion: 1, status: 'active', clientActionId: `pay-card-${randomUUID()}`, now: NOW,
    data: { issuerId: 'synthetic_issuer', productId: 'synthetic_card', ownerId: f.owner.userId, lifecycle: 'active', openedOn: '2026-01-01', lastFour: null },
  });
  const partyRef = randomUUID();
  wallet.createWalletRecord(f.owner, {
    recordRef: partyRef, recordType: 'account_party', schemaVersion: 1, status: 'active', clientActionId: `pay-party-${randomUUID()}`, now: NOW,
    data: { accountId: accountRef, memberId: MEMBER_ID, role: 'authorized_user', validFrom: '2026-01-01', validTo: null,
      sourceEvidenceRef: paymentEvidence.artifactId, ownerConfirmed: true, evidenceState: 'confirmed' },
  });
  const paymentRefs = [];
  for (const [index, amount] of [12_500, 27_500, 10_000].entries()) {
    const ledgerEntryRef = randomUUID();
    const data = validateWalletLedgerRecord(ledgerEntryRef, {
      accountRef, memberId: MEMBER_ID, kind: 'purchase_principal', amount: `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`,
      currency: 'USD', posting: 'posted', date: '2026-11-20', reversalOf: null,
      sourceEvidenceRef: paymentEvidence.artifactId, sourceLabel: 'Synthetic owner-imported statement', sourceAsOf: '2026-11-21',
      evidenceState: 'confirmed', ownerConfirmed: true,
    }, { now: NOW, evidenceAvailable: true, existingEntries: [], economicKey: `payment-economic-${index}`, sourceIdentity: `payment-source-${index}` });
    wallet.createWalletRecord(f.owner, {
      recordRef: ledgerEntryRef, recordType: 'ledger_entry', schemaVersion: 1, status: 'active', data,
      clientActionId: `pay-ledger-${randomUUID()}`, now: NOW,
    });
    paymentRefs.push(ledgerEntryRef);
  }
  return { paymentCrypto, cryptor, purchases, wallet, paymentEvidence, orders, paymentRefs, accountRef };
}

function resolvePaymentForTest(db, wallet, owner, ledgerEntryRef) {
  const record = wallet.readWalletRecord(owner, ledgerEntryRef, { access: 'full' });
  const entry = record.data;
  const account = entry.accountId ? wallet.readWalletRecord(owner, entry.accountId, { access: 'full' }) : null;
  const memberActive = Boolean(db.prepare(`SELECT 1 FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`).get(owner.householdId, entry.memberId));
  const sourceEvidenceCurrent = Boolean(entry.sourceEvidenceRef && db.prepare(`SELECT 1 FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    JOIN artifact_scan_evidence s ON s.artifact_id = a.artifact_id AND s.household_id = e.household_id AND s.owner_id = e.owner_id
      AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean'
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present' LIMIT 1`)
    .get(entry.sourceEvidenceRef, owner.householdId, owner.userId, owner.householdId, owner.userId));
  const parties = wallet.listWalletRecords(owner, { recordType: 'account_party', limit: 1000 }).filter((record) => {
    const party = record.data;
    return record.status === 'active' && party.accountId === entry.accountId && party.memberId === entry.memberId &&
      party.ownerConfirmed === true && party.evidenceState === 'confirmed' && party.validFrom <= (entry.date ?? '') &&
      (party.validTo === null || party.validTo >= (entry.date ?? ''));
  });
  const party = parties.length === 1 ? parties[0].data : null;
  const cardholderEvidenceCurrent = Boolean(party?.sourceEvidenceRef && db.prepare(`SELECT 1 FROM source_artifacts a
    JOIN entity_registry e ON e.entity_ref = a.entity_ref JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    JOIN artifact_scan_evidence s ON s.artifact_id = a.artifact_id AND s.household_id = e.household_id AND s.owner_id = e.owner_id
      AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean'
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present' LIMIT 1`)
    .get(party.sourceEvidenceRef, owner.householdId, owner.userId, owner.householdId, owner.userId));
  return {
    ledgerEntryRef: entry.id, kind: entry.kind, amountMinor: entry.amountMinor, currency: entry.currency,
    posting: entry.status, accountRef: entry.accountId, accountActive: account?.status === 'active' && account.data.lifecycle === 'active',
    memberId: entry.memberId, memberActive, date: entry.date, ownerConfirmed: entry.ownerConfirmed,
    cardholderRole: party?.role ?? null, cardholderEvidenceRef: party?.sourceEvidenceRef ?? null, cardholderEvidenceCurrent,
    evidenceState: entry.evidenceState, sourceEvidenceRef: entry.sourceEvidenceRef, sourceEvidenceCurrent,
  };
}

test('T-CX001/T-CX002: payment links reconcile split tender, shared transactions, correction history, and leave Wallet totals unchanged', async () => {
  const f = fixture();
  let paymentCrypto;
  try {
    const seed = await seedPayments(f);
    paymentCrypto = seed.paymentCrypto;
    const walletEntriesBefore = seed.wallet.listWalletRecords(f.owner, { recordType: 'ledger_entry', limit: 20 }).map((record) => record.data);
    const walletSummaryBefore = summarizeLedger(walletEntriesBefore, 'USD');
    const payment = (ref) => resolvePaymentForTest(f.db, seed.wallet, f.owner, ref);
    const allocate = async (order, ledgerEntryRef, amountMinor, actionId, correction = {}) => seed.purchases.allocateOrderPayment(f.owner, {
      orderRef: order.orderRef, expectedVersion: seed.dbVersion ?? (await seed.purchases.orderPaymentWorkspace(f.owner, order.orderRef)).version,
      clientActionId: actionId, ledgerEntryRef, amountMinor, ownerConfirmed: true,
      supersedesRef: correction.supersedesRef ?? null, correctionReason: correction.correctionReason ?? null, now: NOW,
    }, () => payment(ledgerEntryRef));

    const firstActionId = `pay-link-${randomUUID()}`;
    const first = await allocate(seed.orders[0], seed.paymentRefs[0], 12_500, firstActionId);
    const second = await allocate(seed.orders[0], seed.paymentRefs[1], 27_500, `pay-link-${randomUUID()}`);
    let workspace = await seed.purchases.orderPaymentWorkspace(f.owner, seed.orders[0].orderRef);
    assert.equal(workspace.reconciliation.status, 'owner_asserted_match');
    assert.equal(workspace.reconciliation.allocatedMinor, 40_000, 'independent oracle: 12,500 + 27,500 = 40,000 exact cents');
    assert.equal(workspace.reconciliation.remainingMinor, 0);
    assert.equal(workspace.allocations.length, 2);
    assert.equal(workspace.allocations.every((allocation) => allocation.status === 'owner_asserted' && allocation.sourceEvidenceCurrent), true);

    const sharedPaymentFirst = await allocate(seed.orders[1], seed.paymentRefs[2], 5_000, `pay-link-${randomUUID()}`);
    const sharedPaymentSecond = await allocate(seed.orders[2], seed.paymentRefs[2], 5_000, `pay-link-${randomUUID()}`);
    assert.ok(sharedPaymentFirst.allocationRef && sharedPaymentSecond.allocationRef, 'one posted $100 Wallet purchase may be split across two orders');
    await assert.rejects(() => allocate(seed.orders[3], seed.paymentRefs[2], 1, `pay-link-${randomUUID()}`), /purchase_payment_allocations_exceed_posted_entry/);

    const correction = await seed.purchases.allocateOrderPayment(f.owner, {
      orderRef: seed.orders[2].orderRef,
      expectedVersion: (await seed.purchases.orderPaymentWorkspace(f.owner, seed.orders[2].orderRef)).version,
      clientActionId: `pay-correct-${randomUUID()}`, ledgerEntryRef: seed.paymentRefs[2], amountMinor: 5_000,
      ownerConfirmed: true, supersedesRef: sharedPaymentSecond.allocationRef, correctionReason: 'Synthetic correction preserves the confirmed amount.', now: NOW,
    }, () => payment(seed.paymentRefs[2]));
    assert.equal(correction.revision, 2);
    const revisions = f.db.prepare('SELECT revision FROM purchase_payment_allocations WHERE supersedes_ref = ? OR allocation_ref = ? ORDER BY revision').all(sharedPaymentSecond.allocationRef, sharedPaymentSecond.allocationRef);
    assert.deepEqual(revisions.map((row) => row.revision), [1, 2]);

    const replay = await seed.purchases.allocateOrderPayment(f.owner, {
      orderRef: seed.orders[0].orderRef, expectedVersion: 2, clientActionId: firstActionId,
      ledgerEntryRef: seed.paymentRefs[0], amountMinor: 12_500, ownerConfirmed: true, now: NOW,
    }, () => payment(seed.paymentRefs[0]));
    assert.equal(replay.replayed, true, 'the stable action retry resolves to the existing allocation without duplicating it');

    const walletEntriesAfter = seed.wallet.listWalletRecords(f.owner, { recordType: 'ledger_entry', limit: 20 }).map((record) => record.data);
    assert.equal(walletEntriesAfter.length, 3, 'linking creates no extra Wallet ledger entries');
    assert.deepEqual(summarizeLedger(walletEntriesAfter, 'USD'), walletSummaryBefore, 'bank transactions and order totals are not counted twice');
    const stored = f.db.prepare('SELECT ledger_entry_ref_sha256 AS ledgerHash, encrypted_details_json AS envelope FROM purchase_payment_allocations WHERE allocation_ref = ?').get(first.allocationRef);
    assert.equal(stored.ledgerHash.includes(seed.paymentRefs[0]), false, 'raw Wallet IDs stay out of clear link metadata');
    assert.equal(stored.envelope.includes(seed.paymentRefs[0]), false, 'cross-module financial links are stored in authenticated ciphertext');
    assert.throws(() => f.db.prepare('UPDATE purchase_payment_allocations SET evidence_status = evidence_status WHERE allocation_ref = ?').run(first.allocationRef), /append-only/);
    await assert.rejects(() => seed.purchases.orderPaymentWorkspace(f.member, seed.orders[0].orderRef), { name: 'NotFoundError' }, 'private payment links are not readable by an unrelated household member');
    assert.throws(() => seed.wallet.readWalletRecord(f.member, seed.paymentRefs[0], { access: 'full' }), { name: 'NotFoundError' }, 'non-owners cannot read private Wallet payment sources');
  } finally {
    if (paymentCrypto) destroyKeyResolver(paymentCrypto.resolver);
    f.close();
  }
});

test('T-CX002: stale source evidence cannot qualify a payment link and makes existing reconciliation unknown', async () => {
  const f = fixture();
  let paymentCrypto;
  try {
    const seed = await seedPayments(f);
    paymentCrypto = seed.paymentCrypto;
    const payment = (ref) => resolvePaymentForTest(f.db, seed.wallet, f.owner, ref);
    const initial = payment(seed.paymentRefs[0]);
    assert.equal(initial.sourceEvidenceCurrent, true);
    const beforeLink = await seed.purchases.orderPaymentWorkspace(f.owner, seed.orders[0].orderRef);
    await seed.purchases.allocateOrderPayment(f.owner, {
      orderRef: seed.orders[0].orderRef, expectedVersion: beforeLink.version, clientActionId: `initial-payment-${randomUUID()}`,
      ledgerEntryRef: seed.paymentRefs[0], amountMinor: 12_500, ownerConfirmed: true, now: NOW,
    }, () => payment(seed.paymentRefs[0]));
    const identity = f.db.prepare(`SELECT a.content_sha256 AS hash, e.household_id AS householdId, e.owner_id AS ownerId
      FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref WHERE a.artifact_id = ?`).get(seed.paymentEvidence.artifactId);
    f.db.prepare(`INSERT INTO artifact_scan_evidence
      (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
      VALUES (?, ?, ?, ?, ?, 'synthetic-av', '1', 'synthetic', 'failed', 'fixture_failed', ?)`)
      .run(randomUUID(), seed.paymentEvidence.artifactId, identity.householdId, identity.ownerId, identity.hash, NOW);
    f.db.prepare(`UPDATE source_artifacts SET malware_scan_status = 'failed' WHERE artifact_id = ?`).run(seed.paymentEvidence.artifactId);
    assert.equal(payment(seed.paymentRefs[0]).sourceEvidenceCurrent, false);
    assert.throws(() => validateWalletPurchasePayment(payment(seed.paymentRefs[0])), /wallet_purchase_payment_unqualified/);
    const staleWorkspace = await seed.purchases.orderPaymentWorkspace(f.owner, seed.orders[0].orderRef);
    assert.equal(staleWorkspace.reconciliation.status, 'unknown', 'previous owner assertions become unknown when their evidence is no longer current');
    await assert.rejects(() => seed.purchases.allocateOrderPayment(f.owner, {
      orderRef: seed.orders[0].orderRef,
      expectedVersion: staleWorkspace.version,
      clientActionId: `stale-payment-${randomUUID()}`, ledgerEntryRef: seed.paymentRefs[0], amountMinor: 12_500, ownerConfirmed: true, now: NOW,
    }, () => payment(seed.paymentRefs[0])), /wallet_purchase_payment_unqualified/);
  } finally {
    if (paymentCrypto) destroyKeyResolver(paymentCrypto.resolver);
    f.close();
  }
});

test('T-CX002: a posted payment link becomes unknown when its owner-confirmed cardholder relationship is archived', async () => {
  const f = fixture();
  let paymentCrypto;
  try {
    const seed = await seedPayments(f);
    paymentCrypto = seed.paymentCrypto;
    const resolvePayment = (ref) => resolvePaymentForTest(f.db, seed.wallet, f.owner, ref);
    const before = await seed.purchases.orderPaymentWorkspace(f.owner, seed.orders[0].orderRef);
    await seed.purchases.allocateOrderPayment(f.owner, {
      orderRef: seed.orders[0].orderRef, expectedVersion: before.version, clientActionId: `party-link-${randomUUID()}`,
      ledgerEntryRef: seed.paymentRefs[0], amountMinor: 12_500, ownerConfirmed: true, now: NOW,
    }, () => resolvePayment(seed.paymentRefs[0]));
    const party = seed.wallet.listWalletRecords(f.owner, { recordType: 'account_party', limit: 10 })[0];
    seed.wallet.updateWalletRecord(f.owner, party.recordRef, {
      expectedVersion: party.version, clientActionId: `party-archive-${randomUUID()}`, status: 'archived', data: party.data, now: NOW,
    });
    const after = await seed.purchases.orderPaymentWorkspace(f.owner, seed.orders[0].orderRef, resolvePayment);
    assert.equal(after.reconciliation.status, 'unknown', 'the encrypted allocation does not keep asserting cardholder status after its current Wallet party record is archived');
  } finally {
    if (paymentCrypto) destroyKeyResolver(paymentCrypto.resolver);
    f.close();
  }
});

