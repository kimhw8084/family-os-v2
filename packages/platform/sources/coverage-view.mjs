const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const PROVIDERS = Object.freeze([
  Object.freeze({
    id: 'google-gmail', label: 'Gmail', credentialTable: 'gmail_connector_credentials',
    importTable: 'gmail_message_imports', disclosureTable: 'gmail_disclosure_consents',
    disclosureVersion: 'gmail-readonly-data-use-v5', setupHref: '/integrations#gmail-connector',
    scope: 'Account-holder-selected Gmail search',
  }),
  Object.freeze({
    id: 'microsoft-graph-outlook', label: 'Outlook', credentialTable: 'outlook_connector_credentials',
    importTable: 'outlook_message_imports', disclosureTable: 'outlook_disclosure_consents',
    disclosureVersion: 'microsoft-graph-mail-read-v2', setupHref: '/integrations#outlook-connector',
    scope: 'Inbox only; sender rules filter fetched messages',
  }),
]);

function sourceState(row, configured, now) {
  if (row.connectorStatus === 'revoked' || row.credentialStatus === 'revoked') return 'revoked';
  if (!row.consentActive) return 'consent_revoked';
  if (row.enabled !== 1) return 'disabled';
  if (!configured) return 'oauth_unconfigured';
  if (row.credentialStatus === 'pending') return 'pending';
  if (row.credentialStatus === 'reauthorization_required' || row.credentialStatus === 'revocation_pending') {
    return 'reauthorization_required';
  }
  if (row.connectorStatus === 'blocked' || row.connectorStatus === 'degraded') return 'error';
  if (row.connectorStatus === 'stale') return 'stale';
  if (row.credentialStatus !== 'connected') return 'not_connected';
  if (!row.lastSuccessfulReadAt) return 'waiting_for_first_read';
  const lastRead = Date.parse(row.lastSuccessfulReadAt);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(lastRead) || !Number.isFinite(nowMs) || lastRead > nowMs + 5 * 60_000 || nowMs - lastRead > STALE_AFTER_MS) return 'stale';
  return 'connected';
}

function providerRows(db, principal, provider, configured, now) {
  const rows = db.prepare(`SELECT g.connector_id AS connectorId, g.source_account_id AS sourceAccountId,
      g.status AS credentialStatus, g.last_attempt_at AS lastAttemptAt,
      g.last_successful_read_at AS lastSuccessfulReadAt, c.status AS connectorStatus, a.enabled,
      EXISTS (SELECT 1 FROM consents cn WHERE cn.household_id = g.household_id AND cn.user_id = g.owner_id
        AND cn.resource_ref = c.entity_ref AND cn.consent_type = 'source_connector' AND cn.revoked_at IS NULL) AS consentActive,
      (SELECT COUNT(*) FROM ${provider.importTable} i WHERE i.source_account_id = g.source_account_id
        AND i.household_id = g.household_id AND i.owner_id = g.owner_id) AS importCount,
      (SELECT COUNT(*) FROM ${provider.importTable} i WHERE i.source_account_id = g.source_account_id
        AND i.household_id = g.household_id AND i.owner_id = g.owner_id AND i.state = 'failed') AS failedImportCount,
      (SELECT MAX(i.created_at) FROM ${provider.importTable} i WHERE i.source_account_id = g.source_account_id
        AND i.household_id = g.household_id AND i.owner_id = g.owner_id) AS latestImportAt,
      (SELECT d.automatic_purchase_reviews FROM ${provider.disclosureTable} d
        WHERE d.connector_id = g.connector_id AND d.household_id = g.household_id AND d.owner_id = g.owner_id
        ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) AS purchaseReviewConsent,
      (SELECT d.automatic_event_observations FROM ${provider.disclosureTable} d
        WHERE d.connector_id = g.connector_id AND d.household_id = g.household_id AND d.owner_id = g.owner_id
        ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) AS eventObservationConsent,
      (SELECT d.disclosure_version FROM ${provider.disclosureTable} d
        WHERE d.connector_id = g.connector_id AND d.household_id = g.household_id AND d.owner_id = g.owner_id
        ORDER BY d.accepted_at DESC, d.disclosure_consent_id DESC LIMIT 1) AS disclosureVersion,
      ${provider.id === 'google-gmail' ? `(SELECT m.amazon_account_label FROM gmail_amazon_account_mappings m
        WHERE m.source_account_id = g.source_account_id AND m.household_id = g.household_id AND m.owner_id = g.owner_id
          AND m.state = 'active' ORDER BY m.created_at DESC, m.mapping_ref DESC LIMIT 1)` : 'NULL'} AS privateLabel
    FROM ${provider.credentialTable} g
    JOIN source_connectors c ON c.connector_id = g.connector_id
    JOIN source_accounts a ON a.source_account_id = g.source_account_id AND a.connector_id = c.connector_id
    JOIN entity_registry ce ON ce.entity_ref = c.entity_ref
    JOIN entity_registry ae ON ae.entity_ref = a.entity_ref
    WHERE g.household_id = ? AND g.owner_id = ? AND c.provider = ? AND c.authorization_kind = 'owner_oauth'
      AND ce.household_id = g.household_id AND ce.owner_id = g.owner_id AND ce.share_scope = 'private' AND ce.deleted_at IS NULL
      AND ae.household_id = g.household_id AND ae.owner_id = g.owner_id AND ae.share_scope = 'private' AND ae.deleted_at IS NULL
    ORDER BY g.created_at ASC, g.connector_id ASC LIMIT 40`)
    .all(principal.householdId, principal.userId, provider.id);

  return rows.map((row, index) => ({
    sourceAccountId: row.sourceAccountId,
    label: typeof row.privateLabel === 'string' && row.privateLabel.trim()
      ? row.privateLabel : `${provider.label} source ${index + 1}`,
    status: sourceState({ ...row, consentActive: row.consentActive === 1, enabled: Number(row.enabled) }, configured, now),
    lastAttemptAt: row.lastAttemptAt ?? null,
    lastSuccessfulReadAt: row.lastSuccessfulReadAt ?? null,
    purchaseReviews: row.disclosureVersion === provider.disclosureVersion && row.purchaseReviewConsent === 1 ? 'on' : 'off',
    automaticEventObservations: row.disclosureVersion === provider.disclosureVersion && row.eventObservationConsent === 1 ? 'on' : 'off',
    importInventory: {
      messageCount: Number(row.importCount),
      failedCount: Number(row.failedImportCount),
      latestImportedAt: row.latestImportAt ?? null,
    },
    coverage: 'unknown',
  }));
}

/**
 * Build an account-holder-private, provider-local coverage summary. This reads
 * persisted status only; it never calls Gmail, Microsoft, OAuth, or a worker.
 */
export function getMailboxCoverageView(db, principal, {
  gmailConfigured = false,
  outlookConfigured = false,
  now = new Date().toISOString(),
} = {}) {
  if (!['owner', 'member'].includes(principal?.role)) {
    return { providers: [], sourceCoverage: 'unknown', providerAccess: 'account_holder_only' };
  }
  const configuration = new Map([
    ['google-gmail', gmailConfigured === true],
    ['microsoft-graph-outlook', outlookConfigured === true],
  ]);
  const providers = PROVIDERS.map((provider) => {
    const configured = configuration.get(provider.id) === true;
    const sources = providerRows(db, principal, provider, configured, now);
    const status = !configured ? 'oauth_unconfigured'
      : sources.length === 0 ? 'not_connected'
        : sources.every((source) => source.status === 'connected') ? 'connected' : 'attention';
    return {
      provider: provider.id,
      label: provider.label,
      configured,
      status,
      scope: provider.scope,
      setupHref: provider.setupHref,
      sources,
      coverage: 'unknown',
    };
  });
  return { providers, sourceCoverage: 'unknown', providerAccess: 'account_holder_only' };
}
