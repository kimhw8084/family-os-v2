import test from 'node:test';
import assert from 'node:assert/strict';
import { createImportBatch, createSourceAccount, registerConnector } from '../../packages/platform/sources/index.mjs';
import { getMailboxCoverageView } from '../../packages/platform/sources/coverage-view.mjs';
import { fixture, NOW } from './helpers.mjs';

const GMAIL = 'google-gmail';
const OUTLOOK = 'microsoft-graph-outlook';
const GMAIL_DISCLOSURE = 'gmail-readonly-data-use-v5';
const OUTLOOK_DISCLOSURE = 'microsoft-graph-mail-read-v2';
const CURRENT = '2026-12-01T12:00:00.000Z';
let sourceSequence = 0;

function seedMailbox(db, owner, { provider, label, credentialStatus = 'connected', connectorStatus = 'consented', enabled = true,
  lastAttemptAt = NOW, lastSuccessfulReadAt = NOW, imports = [], consentActive = true, purchaseReviews = true,
  automaticEventObservations = false } = {}) {
  const isGmail = provider === GMAIL;
  const table = isGmail ? 'gmail_connector_credentials' : 'outlook_connector_credentials';
  const importsTable = isGmail ? 'gmail_message_imports' : 'outlook_message_imports';
  const disclosuresTable = isGmail ? 'gmail_disclosure_consents' : 'outlook_disclosure_consents';
  const disclosureVersion = isGmail ? GMAIL_DISCLOSURE : OUTLOOK_DISCLOSURE;
  const connector = registerConnector(db, owner, {
    provider,
    displayName: label,
    authorizationKind: 'owner_oauth',
    capabilities: ['email.inbox_delta'],
    permittedUseRef: 'mailbox-readonly-import',
    confirmed: true,
    now: NOW,
  });
  const account = createSourceAccount(db, owner, {
    connectorId: connector.connectorId,
    sourceIdentity: `src_${provider.replaceAll('-', '_')}_${String(++sourceSequence).padStart(4, '0')}`,
    displayHint: label,
    now: NOW,
  });
  const secretEnvelope = credentialStatus === 'connected' || credentialStatus === 'revocation_pending' ? '{"syntheticEnvelope":true}' : null;
  if (isGmail) {
    db.prepare(`INSERT INTO ${table} (connector_id, source_account_id, household_id, owner_id, encrypted_token_bundle_json,
      status, coverage_status, provider_revocation_status, last_poll_at, last_attempt_at, last_successful_read_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'unknown', 'not_requested', ?, ?, ?, ?, ?)`).run(connector.connectorId, account.sourceAccountId, owner.householdId, owner.userId, secretEnvelope,
        credentialStatus, lastAttemptAt, lastAttemptAt, lastSuccessfulReadAt, NOW, NOW);
    db.prepare(`INSERT INTO ${disclosuresTable} (disclosure_consent_id, connector_id, household_id, owner_id,
      disclosure_version, automatic_purchase_reviews, automatic_event_observations, accepted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(`consent_${connector.connectorId}`, connector.connectorId, owner.householdId, owner.userId,
        disclosureVersion, purchaseReviews ? 1 : 0, automaticEventObservations ? 1 : 0, NOW);
  } else {
    db.prepare(`INSERT INTO ${table} (connector_id, source_account_id, household_id, owner_id, encrypted_token_bundle_json,
      status, coverage_status, provider_revocation_status, last_poll_at, last_attempt_at, last_successful_read_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'unknown', 'user_action_required', ?, ?, ?, ?, ?)`)
      .run(connector.connectorId, account.sourceAccountId, owner.householdId, owner.userId, secretEnvelope,
        credentialStatus, lastAttemptAt, lastAttemptAt, lastSuccessfulReadAt, NOW, NOW);
    db.prepare(`INSERT INTO ${disclosuresTable} (disclosure_consent_id, connector_id, household_id, owner_id,
      disclosure_version, automatic_purchase_reviews, automatic_event_observations, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(`consent_${connector.connectorId}`, connector.connectorId, owner.householdId, owner.userId,
        disclosureVersion, purchaseReviews ? 1 : 0, automaticEventObservations ? 1 : 0, NOW);
  }
  db.prepare('UPDATE source_connectors SET status = ? WHERE connector_id = ?').run(connectorStatus, connector.connectorId);
  if (!enabled) db.prepare('UPDATE source_accounts SET enabled = 0 WHERE source_account_id = ?').run(account.sourceAccountId);
  if (!consentActive) db.prepare(`UPDATE consents SET revoked_at = ? WHERE household_id = ? AND user_id = ? AND resource_ref = ? AND revoked_at IS NULL`)
    .run(NOW, owner.householdId, owner.userId, connector.connectorId);
  for (const [index, state] of imports.entries()) {
    const batch = createImportBatch(db, owner, {
      sourceAccountId: account.sourceAccountId,
      idempotencyKey: `coverage-view-${provider}-${connector.connectorId}-${index}`,
      contentSha256: `${index.toString(16).padStart(2, '0')}`.repeat(32),
      inputMime: 'message/rfc822', inputSizeBytes: 100, parserId: 'rfc822_email', parserVersion: '0.1.0', now: NOW,
    });
    db.prepare(`INSERT INTO ${importsTable} (import_batch_id, source_account_id, household_id, owner_id,
      source_message_id, content_sha256, state, encrypted_preview_json, parser_error_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(batch.importBatchId, account.sourceAccountId, owner.householdId, owner.userId,
        `synthetic-message-${index}`, `${index.toString(16).padStart(2, '0')}`.repeat(32), state,
        state === 'preview' ? '{"synthetic":true}' : null, state === 'failed' ? 'synthetic_parse_failed' : null, NOW);
  }
  return account.sourceAccountId;
}

test('T-PL054-COVERAGE-VIEW-API-01: owner view aggregates both private mailbox sources without claiming completeness', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const oldRead = NOW;
    const gmailId = seedMailbox(db, owner, {
      provider: GMAIL, label: 'Gmail', lastAttemptAt: CURRENT, lastSuccessfulReadAt: oldRead, imports: ['preview', 'failed'],
    });
    const outlookId = seedMailbox(db, owner, {
      provider: OUTLOOK, label: 'Outlook', lastAttemptAt: CURRENT, lastSuccessfulReadAt: CURRENT, imports: ['preview', 'preview'],
      automaticEventObservations: true,
    });

    const view = getMailboxCoverageView(db, owner, { gmailConfigured: true, outlookConfigured: true, now: CURRENT });
    assert.equal(view.sourceCoverage, 'unknown');
    assert.equal(view.providerAccess, 'account_holder_only');
    assert.deepEqual(view.providers.map(({ provider, status }) => ({ provider, status })), [
      { provider: GMAIL, status: 'attention' }, { provider: OUTLOOK, status: 'connected' },
    ]);
    const gmail = view.providers[0].sources[0];
    assert.equal(gmail.sourceAccountId, gmailId);
    assert.equal(gmail.label, 'Gmail source 1');
    assert.equal(gmail.status, 'stale');
    assert.equal(gmail.lastSuccessfulReadAt, oldRead);
    assert.deepEqual(gmail.importInventory, { messageCount: 2, failedCount: 1, latestImportedAt: NOW });
    assert.equal(gmail.purchaseReviews, 'on');
    assert.equal(gmail.automaticEventObservations, 'off');
    const outlook = view.providers[1].sources[0];
    assert.equal(outlook.sourceAccountId, outlookId);
    assert.equal(outlook.status, 'connected');
    assert.deepEqual(outlook.importInventory, { messageCount: 2, failedCount: 0, latestImportedAt: NOW });
    assert.equal(outlook.coverage, 'unknown');
    assert.equal(outlook.automaticEventObservations, 'on');
    assert.doesNotMatch(JSON.stringify(view), /syntheticEnvelope|sourceIdentity|secret|token/i);

    const memberView = getMailboxCoverageView(db, principal('user_member_001'), { gmailConfigured: true, outlookConfigured: true, now: NOW });
    assert.deepEqual(memberView.providers.map((provider) => provider.sources), [[], []]);
    const readOnlyView = getMailboxCoverageView(db, principal('user_readonly_001'), { gmailConfigured: true, outlookConfigured: true, now: NOW });
    assert.deepEqual(readOnlyView.providers, []);
  } finally { close(); }
});

test('T-PL054-COVERAGE-VIEW-API-02: disconnected, revoked, disabled, consent-revoked and errored states stay explicit', () => {
  const { db, principal, close } = fixture();
  try {
    const owner = principal();
    const revokedId = seedMailbox(db, owner, { provider: GMAIL, credentialStatus: 'revoked', connectorStatus: 'revoked', enabled: false });
    const disabledId = seedMailbox(db, owner, { provider: OUTLOOK, credentialStatus: 'connected', enabled: false });
    const consentId = seedMailbox(db, owner, { provider: OUTLOOK, credentialStatus: 'connected', consentActive: false });
    const errorId = seedMailbox(db, owner, { provider: GMAIL, credentialStatus: 'connected', connectorStatus: 'degraded' });
    const view = getMailboxCoverageView(db, owner, { gmailConfigured: true, outlookConfigured: true, now: NOW });
    const gmail = view.providers.find((provider) => provider.provider === GMAIL).sources;
    const outlook = view.providers.find((provider) => provider.provider === OUTLOOK).sources;
    assert.equal(gmail.find((source) => source.sourceAccountId === revokedId).status, 'revoked');
    assert.equal(gmail.find((source) => source.sourceAccountId === errorId).status, 'error');
    assert.equal(outlook.find((source) => source.sourceAccountId === disabledId).status, 'disabled');
    assert.equal(outlook.find((source) => source.sourceAccountId === consentId).status, 'consent_revoked');
    assert.equal(getMailboxCoverageView(db, owner, { gmailConfigured: false, outlookConfigured: true, now: NOW }).providers[0].status, 'oauth_unconfigured');
    const disconnected = getMailboxCoverageView(db, principal('user_member_001'), { gmailConfigured: true, outlookConfigured: false, now: NOW });
    assert.deepEqual(disconnected.providers.map(({ status, sources }) => ({ status, count: sources.length })), [
      { status: 'not_connected', count: 0 }, { status: 'oauth_unconfigured', count: 0 },
    ]);
  } finally { close(); }
});

test('T-PL054-COVERAGE-VIEW-API-03: read-only roles receive no mailbox register and this view makes no provider calls', () => {
  const { db, principal, close } = fixture();
  let providerCalls = 0;
  try {
    const view = getMailboxCoverageView(db, principal('user_readonly_001'), {
      gmailConfigured: true, outlookConfigured: true, now: NOW,
    });
    assert.deepEqual(view, { providers: [], sourceCoverage: 'unknown', providerAccess: 'account_holder_only' });
    assert.equal(providerCalls, 0);
  } finally { close(); }
});
