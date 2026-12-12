const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const CARDHOLDER_ROLES = new Set(["primary", "joint_owner", "authorized_user", "employee"]);

function privateCleanArtifactExists(db, principal, reference) {
  if (!reference || !UUID.test(reference)) return false;
  return Boolean(db.prepare(`SELECT a.artifact_id
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    JOIN artifact_scan_evidence s ON s.artifact_id = a.artifact_id
      AND s.household_id = e.household_id AND s.owner_id = e.owner_id
      AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean'
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
    LIMIT 1`).get(reference, principal.householdId, principal.userId, principal.householdId, principal.userId));
}

function validDateOnly(value) {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function memberRows(db, principal) {
  return db.prepare(`SELECT m.user_id AS userId, u.name AS name, m.role AS role
    FROM household_memberships m JOIN user u ON u.id = m.user_id
    WHERE m.household_id = ? AND m.status = 'active' ORDER BY u.name, m.user_id`).all(principal.householdId);
}

function loadAllWalletRecords(walletRepository, principal, recordType) {
  const records = [];
  let cursor = null;
  do {
    const page = walletRepository.listWalletRecordsPage(principal, { recordType, limit: 200, cursor });
    records.push(...page.records);
    cursor = page.nextCursor;
    if (records.length > 10_000) throw new RangeError("wallet_record_page_limit_exceeded");
  } while (cursor);
  return records;
}

function resolveCardholderEvidence(db, principal, accountPartyRecords, accountRef, memberId, transactionDate, cleanEvidenceCache) {
  if (!validDateOnly(transactionDate)) return null;
  const matches = accountPartyRecords.filter((record) => {
    const party = record.data;
    return record.status === "active" && party.accountId === accountRef && party.memberId === memberId &&
      CARDHOLDER_ROLES.has(String(party.role)) && validDateOnly(party.validFrom) && party.validFrom <= transactionDate &&
      (party.validTo === null || (validDateOnly(party.validTo) && party.validTo >= transactionDate)) &&
      party.ownerConfirmed === true && party.evidenceState === "confirmed" && typeof party.sourceEvidenceRef === "string";
  });
  if (matches.length !== 1) return null;
  const evidenceRef = matches[0].data.sourceEvidenceRef;
  if (!cleanEvidenceCache.has(evidenceRef)) cleanEvidenceCache.set(evidenceRef, privateCleanArtifactExists(db, principal, evidenceRef));
  return cleanEvidenceCache.get(evidenceRef) ? { role: matches[0].data.role, evidenceRef } : null;
}

function toLedgerEntry(record) {
  if (record?.data?.id !== record?.recordRef) throw new TypeError("stored_ledger_record_invalid");
  return record.data;
}

/**
 * Return only owner-visible posted purchases with current clean evidence and one
 * active, date-bound, owner-confirmed cardholder relationship. Shared by the web
 * surface and background reconciliation so their qualification rules cannot drift.
 */
export function listWalletPurchasePaymentCandidates(db, walletRepository, principal) {
  if (!db?.prepare || !walletRepository?.listWalletRecordsPage || principal?.role !== "owner") return [];
  const members = new Map(memberRows(db, principal).map((member) => [member.userId, member.name]));
  const accounts = new Map();
  const accountPartyRecords = loadAllWalletRecords(walletRepository, principal, "account_party");
  const cleanEvidenceCache = new Map();
  const records = loadAllWalletRecords(walletRepository, principal, "ledger_entry").filter((record) => record.status === "active");
  const candidates = [];
  for (const record of records) {
    let entry;
    try {
      entry = toLedgerEntry(record);
      if (!entry.accountId || !members.has(entry.memberId) || entry.kind !== "purchase_principal" || entry.status !== "posted" ||
          !entry.ownerConfirmed || entry.evidenceState !== "confirmed") continue;
      if (!cleanEvidenceCache.has(entry.sourceEvidenceRef)) {
        cleanEvidenceCache.set(entry.sourceEvidenceRef, privateCleanArtifactExists(db, principal, entry.sourceEvidenceRef));
      }
      if (!cleanEvidenceCache.get(entry.sourceEvidenceRef)) continue;
      const cardholderEvidence = resolveCardholderEvidence(db, principal, accountPartyRecords, entry.accountId, entry.memberId, entry.date, cleanEvidenceCache);
      if (!cardholderEvidence) continue;
      if (!accounts.has(entry.accountId)) {
        const account = walletRepository.readWalletRecord(principal, entry.accountId, { access: "full" });
        accounts.set(entry.accountId, {
          issuerId: typeof account.data.issuerId === "string" ? account.data.issuerId : "Card",
          productId: typeof account.data.productId === "string" ? account.data.productId : "account",
          lastFour: typeof account.data.lastFour === "string" && /^\d{4}$/.test(account.data.lastFour) ? account.data.lastFour : null,
          active: account.access === "full" && account.recordType === "card_account" && account.status === "active" && account.data.lifecycle === "active",
        });
      }
      const account = accounts.get(entry.accountId);
      if (!account.active) continue;
      candidates.push({
        ledgerEntryRef: entry.id,
        accountRef: entry.accountId,
        accountLabel: `${account.issuerId} · ${account.productId}`,
        lastFour: account.lastFour,
        memberId: entry.memberId,
        memberName: members.get(entry.memberId) ?? "Household member",
        cardholderRole: cardholderEvidence.role,
        cardholderEvidenceRef: cardholderEvidence.evidenceRef,
        amountMinor: Math.abs(entry.amountMinor),
        currency: entry.currency,
        date: entry.date,
        merchantName: entry.merchantName ?? null,
      });
    } catch { /* Unqualified, corrupt, or inaccessible records are not match candidates. */ }
  }
  return candidates;
}

export function walletPaymentCandidateFingerprint(candidates) {
  return candidates.map(({ ledgerEntryRef, accountRef, lastFour, memberId, cardholderRole, cardholderEvidenceRef,
    amountMinor, currency, date, merchantName }) => ({ ledgerEntryRef, accountRef, lastFour, memberId, cardholderRole,
    cardholderEvidenceRef, amountMinor, currency, date, merchantName })).sort((a, b) => a.ledgerEntryRef.localeCompare(b.ledgerEntryRef));
}
