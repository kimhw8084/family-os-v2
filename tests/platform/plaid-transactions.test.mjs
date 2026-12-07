import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeyResolver, createPayloadCryptor, destroyKeyResolver } from '../../packages/platform/crypto/index.mjs';
import {
  collectPlaidSyncPages,
  classifyPlaidReviewSignal,
  createPlaidTransactionsClient,
  createPlaidTransactionsService,
  normalizePlaidTransaction,
  plaidAmountToMinorUnits,
  PLAID_DISCLOSURE_VERSION,
  PLAID_DISCLOSURE_TEXT,
  PlaidTransactionsError,
} from '../../packages/platform/connectors/plaid-transactions.mjs';
import { fixture, NOW } from './helpers.mjs';

const CLIENT_CONFIG = Object.freeze({
  clientId: 'synthetic-plaid-client-id',
  secret: 'synthetic-plaid-secret-never-used-outside-the-test',
  redirectUri: 'https://family.example.test/api/connectors/plaid/oauth-return',
});
const COMPLETION = '2026-11-26T16:00:00.000Z';

test('PLAID-RENEWAL-CANDIDATE-01: only explicit posted credit-account annual-fee debits produce an unverified review signal', () => {
  const expected = {
    kind: 'possible_annual_fee',
    matchBasis: 'explicit_annual_fee_transaction_description',
    status: 'unverified',
    reviewRequired: true,
    canonicalLedgerEffect: false,
  };
  for (const description of ['ANNUAL FEE', 'Annual Membership Fee', 'Annual card fee']) {
    assert.deepEqual(classifyPlaidReviewSignal({ accountType: 'credit', amountMinor: 9_500,
      transactionName: description, pending: false, state: 'active' }), expected);
  }
  for (const rejected of [
    { accountType: 'depository', amountMinor: 9_500, transactionName: 'ANNUAL FEE', pending: false, state: 'active' },
    { accountType: 'credit', amountMinor: -9_500, transactionName: 'ANNUAL FEE', pending: false, state: 'active' },
    { accountType: 'credit', amountMinor: 9_500, transactionName: 'ANNUAL FEE CREDIT', pending: false, state: 'active' },
    { accountType: 'credit', amountMinor: 9_500, transactionName: 'ANNUAL FEE REVERSAL', pending: false, state: 'active' },
    { accountType: 'credit', amountMinor: 9_500, transactionName: 'ANNUAL FEE', pending: true, state: 'active' },
    { accountType: 'credit', amountMinor: 9_500, transactionName: 'ANNUAL FEE', pending: false, state: 'removed' },
    { accountType: 'credit', amountMinor: 9_500, transactionName: 'Synthetic bank fee', pending: false, state: 'active' },
    { accountType: 'credit', amountMinor: null, transactionName: 'ANNUAL FEE', pending: false, state: 'active' },
  ]) assert.equal(classifyPlaidReviewSignal(rejected), null);
});

function createCryptor() {
  const key = Buffer.alloc(32, 0x3c);
  const resolver = createKeyResolver({ activeKeyId: 'synthetic-plaid-v1', keys: { 'synthetic-plaid-v1': key } });
  key.fill(0);
  return {
    cryptor: createPayloadCryptor({ activeKeyId: resolver.activeKeyId, resolveKey: resolver.resolveKey }),
    close: () => destroyKeyResolver(resolver),
  };
}

function plaidStub({ finished = true, pages = null, token = 'synthetic-link-token-0001' } = {}) {
  const calls = [];
  const client = {
    async linkTokenCreate(input) {
      calls.push({ path: 'linkTokenCreate', input });
      return { link_token: token, expiration: '2026-11-26T16:30:00.000Z', hosted_link_url: 'https://secure.plaid.com/hl/synthetic-session' };
    },
    async linkTokenGet(input) {
      calls.push({ path: 'linkTokenGet', input });
      return { link_sessions: finished ? [{ finished_at: COMPLETION, results: { item_add_results: [{
        public_token: 'synthetic-public-token-0001', institution: { name: 'Synthetic Bank' },
      }] } }] : [{ finished_at: null, results: { item_add_results: [] } }] };
    },
    async exchangePublicToken(input) {
      calls.push({ path: 'exchangePublicToken', input });
      return { access_token: 'synthetic-access-token-0001', item_id: 'synthetic-item-id-0001' };
    },
    async transactionsSync(input) {
      calls.push({ path: 'transactionsSync', input });
      return pages.shift();
    },
    async removeItem(input) {
      calls.push({ path: 'removeItem', input });
      return { request_id: 'synthetic-remove-request-01' };
    },
  };
  return { client, calls };
}

function serviceFor(db, cryptor, client, { minPollIntervalMs = 0 } = {}) {
  return createPlaidTransactionsService(db, {
    clientConfig: CLIENT_CONFIG,
    expectedOrigin: 'https://family.example.test',
    cryptor,
    client,
    minPollIntervalMs,
    clock: () => NOW,
  });
}

test('PLAID-AMOUNT-01: source money is normalized with currency minor units and exact independent oracle values', () => {
  assert.deepEqual(plaidAmountToMinorUnits(1234.56, 'USD'), {
    amountDecimal: '1234.56', amountMinor: 123456, minorUnitExponent: 2,
  });
  assert.deepEqual(plaidAmountToMinorUnits(-12.34, 'CAD'), {
    amountDecimal: '-12.34', amountMinor: -1234, minorUnitExponent: 2,
  });
  assert.deepEqual(plaidAmountToMinorUnits(1400, 'JPY'), {
    amountDecimal: '1400', amountMinor: 1400, minorUnitExponent: 0,
  });
  assert.deepEqual(plaidAmountToMinorUnits(1.234, 'KWD'), {
    amountDecimal: '1.234', amountMinor: 1234, minorUnitExponent: 3,
  });
  assert.deepEqual(plaidAmountToMinorUnits(12.34, null), {
    amountDecimal: '12.34', amountMinor: null, minorUnitExponent: null,
  });
  assert.deepEqual(plaidAmountToMinorUnits(12.34, 'ZZZ'), {
    amountDecimal: '12.34', amountMinor: null, minorUnitExponent: null,
  });
  assert.throws(() => plaidAmountToMinorUnits(12.345, 'USD'), { code: 'plaid_transaction_precision_unsupported' });
  assert.throws(() => plaidAmountToMinorUnits(Number.MAX_VALUE, 'USD'), { code: 'plaid_transaction_amount_invalid' });

  const normalized = normalizePlaidTransaction({
    transaction_id: 'txn_synthetic_01', account_id: 'account_synthetic_01', amount: 19.99,
    iso_currency_code: 'USD', name: '  Synthetic   grocery purchase ', merchant_name: 'Synthetic Market',
    date: '2026-11-25', authorized_date: '2026-11-24', pending: false,
    pending_transaction_id: 'txn_pending_01',
  }, new Map([['account_synthetic_01', { name: 'Rewards card', mask: '•••• 1234', type: 'credit', subtype: 'credit card' }]]));
  assert.equal(normalized.amountMinor, 1999);
  assert.equal(normalized.transactionName, 'Synthetic grocery purchase');
  assert.equal(normalized.accountName, 'Rewards card');
  assert.equal(normalized.pending, false);
  assert.equal(normalized.transactionDate, '2026-11-25');
  assert.equal(normalizePlaidTransaction({ transaction_id: 'txn_unknown_date', account_id: 'acct_unknown_date', amount: 1, iso_currency_code: 'USD', name: 'Test', pending: true, date: '2026-02-30' }).transactionDate, null);
  assert.throws(() => normalizePlaidTransaction({ transaction_id: 'txn_secret@example.test', account_id: 'acct_1', amount: 1, iso_currency_code: 'USD', name: 'Test', pending: false }), { code: 'plaid_transaction_shape_invalid' });
});

test('PLAID-CLIENT-01: bounded REST transport uses a fixed Plaid Production origin and never leaks provider errors', async () => {
  const calls = [];
  const client = createPlaidTransactionsClient({
    clientId: CLIENT_CONFIG.clientId,
    secret: CLIENT_CONFIG.secret,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ link_token: 'synthetic-link-token-01', hosted_link_url: 'https://secure.plaid.com/hl/synthetic' }), {
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  await client.linkTokenCreate({ client_name: 'Family OS' });
  assert.equal(new URL(calls[0].url).origin, 'https://production.plaid.com');
  assert.equal(new URL(calls[0].url).pathname, '/link/token/create');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.headers['PLAID-SECRET'], CLIENT_CONFIG.secret);
  assert.equal(calls[0].init.body.includes(CLIENT_CONFIG.secret), false);

  const failing = createPlaidTransactionsClient({
    clientId: CLIENT_CONFIG.clientId, secret: CLIENT_CONFIG.secret,
    fetchImpl: async () => new Response(JSON.stringify({ error_code: 'ITEM_LOGIN_REQUIRED', error_message: CLIENT_CONFIG.secret }), { status: 400 }),
  });
  await assert.rejects(() => failing.removeItem({ access_token: 'synthetic-access-token-0001' }), (error) => {
    assert.equal(error.code, 'item_login_required');
    assert.equal(error.message.includes(CLIENT_CONFIG.secret), false);
    return true;
  });
  await assert.rejects(() => failing.removeItem({}), { code: 'item_login_required' });
});

test('PLAID-SYNC-01: pagination restarts from the original cursor after a provider mutation and commits a complete batch', async () => {
  const calls = [];
  let mutationSent = false;
  const client = { async transactionsSync(input) {
    calls.push(input.cursor ?? null);
    if (!mutationSent && input.cursor === 'start') return { added: [], modified: [], removed: [], has_more: true, next_cursor: 'partial' };
    if (!mutationSent && input.cursor === 'partial') {
      mutationSent = true;
      const error = new PlaidTransactionsError('transactions_sync_mutation_during_pagination', { status: 502, retryable: true });
      throw error;
    }
    if (input.cursor === 'start') return { added: [{ transaction_id: 'txn_complete_01' }], modified: [], removed: [], has_more: false, next_cursor: 'complete' };
    throw new Error('The incomplete page must not be replayed alone');
  } };
  const result = await collectPlaidSyncPages(client, { accessToken: 'synthetic-access-token-0001', cursor: 'start' });
  assert.deepEqual(calls, ['start', 'partial', 'start']);
  assert.equal(result.pages.length, 1);
  assert.equal(result.cursor, 'complete');
  assert.equal(result.pages[0].added[0].transaction_id, 'txn_complete_01');
});

test('PLAID-LINK-SYNC-01: synthetic Hosted Link persists encrypted issuer observations, applies idempotent deltas, and disconnects safely', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createCryptor();
  const pages = [
    { accounts: [{ account_id: 'account_synthetic_01', name: 'Synthetic Rewards', official_name: 'Synthetic Rewards Visa', mask: '1234', type: 'credit', subtype: 'credit card' }],
      added: [
        { transaction_id: 'txn_pending_01', account_id: 'account_synthetic_01', amount: 19.99, iso_currency_code: 'USD', name: 'Synthetic retailer order', merchant_name: 'Synthetic Market', date: '2026-11-24', authorized_date: '2026-11-23', pending: true },
        { transaction_id: 'txn_annual_fee_01', account_id: 'account_synthetic_01', amount: 95.00, iso_currency_code: 'USD', name: 'ANNUAL MEMBERSHIP FEE', merchant_name: 'Synthetic Bank', date: '2026-11-12', authorized_date: '2026-11-11', pending: false },
      ],
      modified: [], removed: [], has_more: true, next_cursor: 'synthetic-cursor-1' },
    { accounts: [],
      added: [{ transaction_id: 'txn_posted_01', account_id: 'account_synthetic_01', amount: 20.49, iso_currency_code: 'USD', name: 'Synthetic retailer order posted', merchant_name: 'Synthetic Market', date: '2026-11-25', authorized_date: '2026-11-23', pending: false, pending_transaction_id: 'txn_pending_01' }],
      modified: [], removed: [{ transaction_id: 'txn_pending_01' }], has_more: false, next_cursor: 'synthetic-cursor-2' },
  ];
  const { client, calls } = plaidStub({ pages });
  try {
    const owner = principal();
    const member = principal('user_member_001');
    const service = serviceFor(db, cryptor, client);
    assert.equal(service.isConfigured(), true);
    assert.equal(PLAID_DISCLOSURE_TEXT.some((line) => line.toLowerCase().includes('ten')), true);
    await assert.rejects(() => service.startLink(owner, {
      confirmed: true, disclosureVersion: PLAID_DISCLOSURE_VERSION, trialStatusOwnerVerified: true, noUpgradeOwnerConfirmed: false, now: NOW,
    }), { code: 'plaid_trial_attestation_required' });
    assert.equal(calls.length, 0, 'no provider request occurs before both trial safety attestations');

    const started = await service.startLink(owner, {
      confirmed: true, disclosureVersion: PLAID_DISCLOSURE_VERSION,
      trialStatusOwnerVerified: true, noUpgradeOwnerConfirmed: true, now: NOW,
    });
    assert.equal(started.status, 'pending');
    assert.equal(started.hostedLinkUrl, 'https://secure.plaid.com/hl/synthetic-session');
    assert.equal(calls[0].path, 'linkTokenCreate');
    assert.deepEqual(calls[0].input.products, ['transactions']);
    assert.deepEqual(calls[0].input.country_codes, ['US']);
    assert.equal(calls[0].input.transactions.days_requested, 730);
    assert.equal(Object.hasOwn(calls[0].input, 'webhook'), false);
    const linkRow = db.prepare('SELECT encrypted_link_token_json AS value FROM plaid_link_sessions WHERE session_ref = ?').get(started.sessionRef);
    assert.equal(linkRow.value.includes('synthetic-link-token-0001'), false, 'the Link token is not stored in plaintext');

    const connected = await service.resumeLinkSession(owner, started.sessionRef, { now: '2026-11-26T12:05:00.000Z' });
    assert.equal(connected.status, 'completed');
    assert.equal(connected.connection.coverage, 'unknown');
    assert.equal(calls.some((call) => call.path === 'exchangePublicToken' && call.input.public_token === 'synthetic-public-token-0001'), true);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM plaid_trial_item_slots WHERE state = ?').get('consumed').count, 1);
    const status = service.listStatuses(owner);
    assert.equal(status.usedOrReservedSlots, 1);
    assert.equal(status.connectors[0].sourceLabel, 'Plaid · Synthetic Bank');
    assert.equal(status.connectors[0].coverage, 'unknown');
    const credential = db.prepare('SELECT encrypted_token_bundle_json AS value FROM plaid_connector_credentials WHERE connector_id = ?')
      .get(connected.connection.connectorId);
    for (const secret of ['test-token', 'test-item']) assert.equal(credential.value.includes(secret), false);

    let firstPoll;
    try { firstPoll = await service.syncOneConnectedAccount({ workerId: 'synthetic-worker-01', now: '2026-11-26T12:06:00.000Z' }); }
    catch (error) { console.error(error.cause); throw error; }
    assert.deepEqual(firstPoll, { processed: true, added: 3, modified: 0, removed: 1, coverage: 'unknown' });
    assert.deepEqual(calls.filter((call) => call.path === 'transactionsSync').map((call) => call.input.cursor ?? null), [null, 'synthetic-cursor-1']);
    const observed = db.prepare(`SELECT provider_transaction_id AS id, amount_minor AS amountMinor, currency, pending, state,
        pending_transaction_id AS pendingTransactionId, transaction_date AS transactionDate
      FROM plaid_transaction_observations WHERE household_id = ? AND owner_id = ? ORDER BY id`).all(owner.householdId, owner.userId);
    assert.deepEqual(observed, [
      { id: 'txn_annual_fee_01', amountMinor: 9500, currency: 'USD', pending: 0, state: 'active', pendingTransactionId: null, transactionDate: '2026-11-12' },
      { id: 'txn_pending_01', amountMinor: 1999, currency: 'USD', pending: 1, state: 'removed', pendingTransactionId: null, transactionDate: '2026-11-24' },
      { id: 'txn_posted_01', amountMinor: 2049, currency: 'USD', pending: 0, state: 'active', pendingTransactionId: 'txn_pending_01', transactionDate: '2026-11-25' },
    ]);
    const annualFee = service.listTransactions(owner, { limit: 10 }).items.find((item) => item.sourceTransactionId === 'txn_annual_fee_01');
    assert.ok(annualFee);
    assert.equal(annualFee.sourceAuthorized, true, 'currently authorized observations may inform card discovery');
    assert.match(annualFee.issuerAccountRef, /^[a-f0-9]{64}$/);
    assert.equal(Object.hasOwn(annualFee, 'providerAccountId'), false);
    assert.equal(Object.hasOwn(annualFee, 'localSourceAccountRef'), false);
    const otherTransactionFromSameAccount = service.listTransactions(owner, { limit: 10 }).items.find((item) => item.sourceTransactionId === 'txn_posted_01');
    assert.equal(otherTransactionFromSameAccount.issuerAccountRef, annualFee.issuerAccountRef, 'the private opaque account reference remains stable across transactions');
    assert.deepEqual({ accountType: annualFee.accountType, amountMinor: annualFee.amountMinor, name: annualFee.name, pending: annualFee.pending, state: annualFee.state },
      { accountType: 'credit', amountMinor: 9500, name: 'ANNUAL MEMBERSHIP FEE', pending: false, state: 'active' });
    assert.equal(annualFee.reviewSignal.kind, 'possible_annual_fee');
    assert.equal(annualFee.reviewSignal.status, 'unverified');
    assert.equal(annualFee.canonicalLedgerEffect, false);
    const exactObservation = service.listTransactions(owner, { limit: 1, observationRef: annualFee.observationRef });
    assert.deepEqual(exactObservation.items.map((item) => item.observationRef), [annualFee.observationRef], 'exact observation reads support owner-only review handoffs');
    assert.equal(exactObservation.nextCursor, null);
    assert.equal(service.listTransactions(member, { observationRef: annualFee.observationRef }).items.length, 0, 'another household member cannot resolve an owner-private observation reference');
    assert.throws(() => service.listTransactions(owner, { observationRef: 'not-a-uuid' }), { code: 'plaid_observation_ref_invalid' });
    assert.throws(() => service.listTransactions(owner, { observationRef: annualFee.observationRef, cursor: 'eyJkYXRlIjoiIiwicmVmIjoidHhuXzAxIn0' }), { code: 'plaid_query_invalid' });
    const displayed = service.listTransactions(owner, { limit: 1 });
    assert.equal(displayed.items.length, 1);
    assert.equal(displayed.items[0].sourceTrust, 'provider_observation_unverified');
    assert.equal(displayed.items[0].canonicalLedgerEffect, false);
    assert.ok(displayed.nextCursor);
    assert.equal(service.listTransactions(owner, { limit: 1, cursor: displayed.nextCursor }).items[0].state, 'removed');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_entries').get().count, 0, 'issuer observations never become canonical ledger effects');

    pages.push({ accounts: [], added: [{ transaction_id: 'txn_annual_fee_02', account_id: 'account_synthetic_01', amount: 250, iso_currency_code: 'USD',
      name: 'ANNUAL FEE', merchant_name: 'Synthetic Bank', date: '2026-11-01', authorized_date: '2026-10-31', pending: false }],
      modified: [], removed: [], has_more: false, next_cursor: 'synthetic-cursor-3' });
    const incrementalPoll = await service.syncOneConnectedAccount({ workerId: 'synthetic-worker-01', now: '2026-11-26T12:06:30.000Z' });
    assert.deepEqual(incrementalPoll, { processed: true, added: 1, modified: 0, removed: 0, coverage: 'unknown' });
    const incrementalFee = service.listTransactions(owner, { limit: 10 }).items.find((item) => item.sourceTransactionId === 'txn_annual_fee_02');
    assert.equal(incrementalFee.accountType, 'credit', 'incremental pages retain the previously observed account type');
    assert.equal(incrementalFee.accountMask, '1234', 'only the provider-masked account suffix is retained');
    assert.equal(incrementalFee.reviewSignal.kind, 'possible_annual_fee');

    const disconnected = service.revokeConnector(owner, connected.connection.connectorId, { confirmed: true, now: '2026-11-26T12:07:00.000Z' });
    assert.equal(disconnected.pollingStopped, true);
    assert.equal(service.listTransactions(owner, { limit: 10 }).items.find((item) => item.sourceTransactionId === 'txn_annual_fee_01').sourceAuthorized,
      false, 'historical observations remain readable but cease to authorize automated card discovery after revocation');
    assert.equal(db.prepare('SELECT status FROM plaid_connector_credentials WHERE connector_id = ?').get(connected.connection.connectorId).status, 'revocation_pending');
    assert.equal((await service.syncOneConnectedAccount({ workerId: 'synthetic-worker-02', now: '2026-11-26T12:08:00.000Z' })).processed, false);
    const cleanup = await service.runOneWorkerTask({ workerId: 'synthetic-worker-03', now: '2026-11-26T12:09:00.000Z' });
    assert.deepEqual(cleanup, { task: 'revocation', processed: true });
    assert.equal(calls.some((call) => call.path === 'removeItem'), true);
    assert.deepEqual(db.prepare('SELECT status, encrypted_token_bundle_json AS encrypted FROM plaid_connector_credentials WHERE connector_id = ?')
      .get(connected.connection.connectorId), { status: 'revoked', encrypted: null });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM plaid_transaction_observations WHERE state = ?').get('active').count, 3,
      'existing owner-private source observations remain visible as historical evidence after disconnect');

    assert.equal(service.listTransactions(member).items.length, 0);
    assert.throws(() => service.revokeConnector(member, connected.connection.connectorId, { confirmed: true, now: NOW }), { name: 'NotFoundError' });
  } finally {
    closeCrypto();
    close();
  }
});

test('PLAID-LINK-02: unfinished Hosted Link is a persisted state and does not create a source or consume the Item slot', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createCryptor();
  const { client, calls } = plaidStub({ finished: false });
  try {
    const owner = principal();
    const service = serviceFor(db, cryptor, client);
    const started = await service.startLink(owner, {
      confirmed: true, disclosureVersion: PLAID_DISCLOSURE_VERSION,
      trialStatusOwnerVerified: true, noUpgradeOwnerConfirmed: true, now: NOW,
    });
    const first = await service.resumeLinkSession(owner, started.sessionRef, { now: '2026-11-26T12:05:00.000Z' });
    assert.equal(first.status, 'pending');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM plaid_connector_credentials').get().count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM source_connectors WHERE provider = ?').get('plaid-transactions').count, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM plaid_trial_item_slots').get().count, 1, 'unfinished slots remain reserved to prevent concurrent over-allocation');
    assert.equal(calls.some((call) => call.path === 'exchangePublicToken'), false);
  } finally {
    closeCrypto();
    close();
  }
});

test('PLAID-SLOT-01: session completion without an Item releases only its reservation', async () => {
  const { db, principal, close } = fixture();
  const { cryptor, close: closeCrypto } = createCryptor();
  const { client } = plaidStub({ finished: true });
  client.linkTokenGet = async () => ({ link_sessions: [{ finished_at: COMPLETION, results: { item_add_results: [] } }] });
  try {
    const owner = principal();
    const service = serviceFor(db, cryptor, client);
    const started = await service.startLink(owner, {
      confirmed: true, disclosureVersion: PLAID_DISCLOSURE_VERSION,
      trialStatusOwnerVerified: true, noUpgradeOwnerConfirmed: true, now: NOW,
    });
    const result = await service.resumeLinkSession(owner, started.sessionRef, { now: '2026-11-26T12:05:00.000Z' });
    assert.equal(result.status, 'cancelled');
    assert.equal(service.listStatuses(owner).usedOrReservedSlots, 0);
    assert.equal(db.prepare('SELECT state FROM plaid_link_sessions WHERE session_ref = ?').get(started.sessionRef).state, 'cancelled');
  } finally {
    closeCrypto();
    close();
  }
});
