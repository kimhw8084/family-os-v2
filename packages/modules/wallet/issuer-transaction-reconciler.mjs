import { createHash } from "node:crypto";
import { resolvePrincipal } from "../../platform/authz/index.mjs";
import { calculateBenefitBalance, validateBenefitUse } from "./src/benefit-workflow.ts";
import { validateBonusActivityData } from "./src/bonus-workflow.ts";
import { issuerBenefitCreditCandidates, issuerBenefitUseRecordRef } from "./src/issuer-benefit-candidates.ts";
import { issuerBonusActivityCandidates, issuerBonusActivityRecordRef, issuerBonusRefundCandidates } from "./src/issuer-bonus-candidates.ts";

const MAX_OWNER_OBSERVATIONS = 25_000;
const PAGE_SIZE = 1_000;
const MAX_ACTIVE_OWNERS = 500;
const PRINCIPAL_SETTING_PREFIX = "issuer_benefit_reconcile_";

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function recordsFor(db, walletRepository, principal, type) {
  const rows = db.prepare(`SELECT r.record_ref AS recordRef FROM wallet_records r
    JOIN entity_registry e ON e.entity_ref = r.record_ref AND e.household_id = r.household_id AND e.owner_id = r.owner_id
    WHERE r.household_id = ? AND r.owner_id = ? AND r.record_type = ?
      AND e.deleted_at IS NULL AND e.share_scope = 'private'
    ORDER BY record_ref`).all(principal.householdId, principal.userId, type);
  return rows.flatMap(({ recordRef }) => {
    try {
      const record = walletRepository.readWalletRecord(principal, recordRef, { access: "full" });
      return record ? [record] : [];
    } catch { return []; }
  });
}

function recordIdentityExists(db, principal, recordRef) {
  return Boolean(db.prepare(`SELECT 1 FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(principal.householdId, principal.userId, recordRef));
}

function activePrivateOwnerRows(db) {
  return db.prepare(`SELECT DISTINCT r.household_id AS householdId, r.owner_id AS ownerId
    FROM wallet_records r
    JOIN entity_registry e ON e.entity_ref = r.record_ref AND e.household_id = r.household_id AND e.owner_id = r.owner_id
    JOIN household_memberships m ON m.household_id = r.household_id AND m.user_id = r.owner_id AND m.status = 'active'
    WHERE r.record_type = 'card_account' AND r.status = 'active' AND e.deleted_at IS NULL AND e.share_scope = 'private'
    ORDER BY r.household_id, r.owner_id LIMIT ?`).all(MAX_ACTIVE_OWNERS);
}

function loadHistory(service, principal) {
  const observations = [];
  const contentByRef = new Map();
  const cursors = new Set();
  let cursor = null;
  do {
    const limit = Math.min(PAGE_SIZE, MAX_OWNER_OBSERVATIONS - observations.length);
    const page = service.listTransactions(principal, { limit, cursor });
    if (!page || !Array.isArray(page.items) || page.items.length > limit ||
        (page.nextCursor !== null && typeof page.nextCursor !== "string")) throw new TypeError("issuer_reconcile_page_invalid");
    for (const observation of page.items) {
      if (typeof observation?.observationRef !== "string") throw new TypeError("issuer_reconcile_observation_invalid");
      const serialized = JSON.stringify(observation);
      const prior = contentByRef.get(observation.observationRef);
      if (prior !== undefined && prior !== serialized) throw new TypeError("issuer_reconcile_duplicate_conflict");
      if (prior === undefined) {
        contentByRef.set(observation.observationRef, serialized);
        observations.push(observation);
      }
    }
    if (page.nextCursor === null) { cursor = null; break; }
    if (!page.nextCursor || page.nextCursor.length > 2048 || page.nextCursor === cursor || cursors.has(page.nextCursor) || page.items.length === 0) {
      throw new TypeError("issuer_reconcile_cursor_invalid");
    }
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  } while (observations.length < MAX_OWNER_OBSERVATIONS);
  return { observations, truncated: cursor !== null };
}

function activeRecord(record) {
  return Boolean(record && record.status === "active" && record.data && typeof record.data === "object");
}

function amountText(minor) {
  const magnitude = Math.abs(minor);
  const whole = Math.floor(magnitude / 100);
  const fraction = String(magnitude % 100).padStart(2, "0");
  return `${minor < 0 ? "-" : ""}${whole}.${fraction}`;
}

function safeLabel(value, fallback = "Issuer transaction") {
  const normalized = String(value ?? fallback).normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/(?:\d[ -]?){8,34}/g, "[identifier withheld]");
  return normalized.slice(0, 120) || fallback;
}

function eligibleOwners(db, now) {
  return activePrivateOwnerRows(db).map((row) => {
    const principal = resolvePrincipal(db, { householdId: row.householdId, userId: row.ownerId });
    const key = PRINCIPAL_SETTING_PREFIX + digest(`${principal.householdId}\u0000${principal.userId}`).slice(0, 24);
    const state = db.prepare("SELECT setting_value AS lastRun FROM system_settings WHERE setting_key = ?").get(key);
    return { principal, key, lastRun: state?.lastRun ?? "" };
  }).filter((entry) => {
    const lastRunAt = Date.parse(entry.lastRun);
    return !entry.lastRun || !Number.isFinite(lastRunAt) || lastRunAt <= Date.parse(now) - 60_000;
  })
    .sort((left, right) => left.lastRun.localeCompare(right.lastRun) || left.key.localeCompare(right.key));
}

function markOwnerRun(db, key, now) {
  db.prepare(`INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`).run(key, now, now);
}

function reconcileOwner(db, walletRepository, transactionService, principal, now) {
  const cardRows = recordsFor(db, walletRepository, principal, "card_account").filter(activeRecord);
  const cards = cardRows.filter((card) => /^[a-f0-9]{64}$/.test(card.data?.issuerAccountRef ?? ""));
  if (cards.length === 0) return { scanned: 0, benefitCreated: 0, bonusCreated: 0, ambiguousCredits: 0, truncated: false };
  const history = loadHistory(transactionService, principal);
  if (!history.observations.length) return { scanned: 0, benefitCreated: 0, bonusCreated: 0, ambiguousCredits: 0, truncated: history.truncated };

  const benefitRows = recordsFor(db, walletRepository, principal, "benefit");
  const rules = benefitRows.filter(activeRecord).map((record) => record.data);
  const allUseRows = recordsFor(db, walletRepository, principal, "benefit_use");
  const activeUses = allUseRows.filter(activeRecord).map((record) => record.data);
  const seenEvidenceRefs = new Set(allUseRows.map((record) => record.data?.sourceEvidenceRef)
    .filter((reference) => typeof reference === "string"));
  const creditCandidates = rules.flatMap((rule) => {
    const card = cards.find((candidate) => candidate.recordRef === rule.accountId) ?? null;
    return issuerBenefitCreditCandidates({ rule, card, observations: history.observations, seenEvidenceRefs });
  });
  const creditsByObservation = new Map();
  for (const candidate of creditCandidates) {
    const entries = creditsByObservation.get(candidate.observationRef) ?? [];
    entries.push(candidate);
    creditsByObservation.set(candidate.observationRef, entries);
  }
  const uniqueCredits = [...creditsByObservation.values()].filter((entries) => entries.length === 1)
    .map((entries) => entries[0]).filter((candidate) => candidate.posting === "posted")
    .sort((left, right) => left.date.localeCompare(right.date) || left.observationRef.localeCompare(right.observationRef));
  let benefitCreated = 0;
  for (const candidate of uniqueCredits) {
    const rule = rules.find((entry) => entry.id === candidate.benefitRef);
    if (!rule || !Number.isSafeInteger(rule.capMinor) || rule.capMinor < candidate.amountMinor) continue;
    let balance;
    try {
      balance = calculateBenefitBalance(rule, activeUses, `${candidate.date}T12:00:00.000Z`);
    } catch { continue; }
    if (balance.confirmedRemaining === null || balance.confirmedRemaining.minor < candidate.amountMinor ||
        balance.expectedRemainingAfterPending === null || balance.expectedRemainingAfterPending.minor < candidate.amountMinor ||
        (balance.unresolvedUsage?.minor ?? 0) > 0) continue;
    const recordRef = issuerBenefitUseRecordRef(candidate.benefitRef, candidate.observationRef);
    if (allUseRows.some((record) => record.recordRef === recordRef) || recordIdentityExists(db, principal, recordRef)) continue;
    const sourceLabel = safeLabel(`Automatically reconciled · ${candidate.descriptor}`);
    const data = validateBenefitUse(recordRef, {
      benefitRef: candidate.benefitRef,
      amount: amountText(candidate.amountMinor),
      date: candidate.date,
      subjectMemberId: null,
      subjectEligibilityState: "not_applicable",
      posting: candidate.posting,
      evidenceState: "unknown",
      sourceEvidenceRef: candidate.sourceEvidenceRef,
      sourceLabel,
      sourceAsOf: candidate.date,
      // The pattern-to-benefit link is already explicitly owner-confirmed. The
      // worker does not infer personalized eligibility from the transaction.
      ownerConfirmedUse: true,
    }, rule, { now, evidenceAvailable: true, existingUses: activeUses });
    walletRepository.createWalletRecord(principal, {
      recordRef, recordType: "benefit_use", schemaVersion: 1, status: "active", data,
      clientActionId: recordRef, now,
    });
    activeUses.push(data);
    benefitCreated += 1;
  }

  const contractRows = recordsFor(db, walletRepository, principal, "bonus_contract");
  const contracts = contractRows.filter(activeRecord).map((record) => record.data);
  const allBonusRows = recordsFor(db, walletRepository, principal, "bonus_posting");
  let bonusCreated = 0;
  let bonusRefundCreated = 0;
  for (const contract of contracts) {
    const card = cards.find((candidate) => candidate.recordRef === contract.accountRef) ?? null;
    const priorForContract = allBonusRows.filter((record) => record.data?.contractRef === contract.recordRef);
    const usedRefs = new Set(priorForContract.map((record) => record.data?.sourceEvidenceRef)
      .filter((reference) => typeof reference === "string"));
    const candidates = issuerBonusActivityCandidates({ contract, card, observations: history.observations, seenEvidenceRefs: usedRefs });
    for (const candidate of candidates) {
      if (candidate.posting !== "posted") continue;
      const recordRef = issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef);
      if (allBonusRows.some((record) => record.recordRef === recordRef) || recordIdentityExists(db, principal, recordRef)) continue;
      const sourceLabel = safeLabel(`Automatically tracked · ${candidate.merchant}`);
      const data = validateBonusActivityData(recordRef, {
        contractRef: contract.recordRef,
        kind: "purchase",
        amount: amountText(candidate.amountMinor),
        currency: candidate.currency,
        date: candidate.date,
        posting: candidate.posting,
        eligibility: "unknown",
        sourceLabel,
        sourceEvidenceRef: candidate.sourceEvidenceRef,
        ownerConfirmedEligibility: false,
        originalActivityRef: null,
      });
      walletRepository.createWalletRecord(principal, {
        recordRef, recordType: "bonus_posting", schemaVersion: 1, status: "active", data,
        clientActionId: recordRef, now,
      });
      allBonusRows.push({ recordRef, status: "active", data });
      bonusCreated += 1;
    }

    const persistedPurchaseRefs = new Set(allBonusRows
      .filter((record) => record.data?.contractRef === contract.recordRef && record.data?.kind === "purchase")
      .map((record) => record.recordRef));
    const alreadyRefundedActivityRefs = new Set(allBonusRows
      .filter((record) => record.status === "active" && record.data?.contractRef === contract.recordRef &&
        (record.data?.kind === "refund" || record.data?.kind === "reversal"))
      .map((record) => record.data?.originalPurchaseIdentity)
      .filter((recordRef) => typeof recordRef === "string"));
    const exactPurchases = candidates.filter((candidate) => candidate.posting === "posted" &&
      persistedPurchaseRefs.has(issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef)));
    const refundCandidates = issuerBonusRefundCandidates({
      contract, card, observations: history.observations, purchases: exactPurchases, seenEvidenceRefs: usedRefs,
      alreadyRefundedActivityRefs,
    });
    for (const candidate of refundCandidates) {
      const recordRef = issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef);
      if (allBonusRows.some((record) => record.recordRef === recordRef) || recordIdentityExists(db, principal, recordRef)) continue;
      const sourceLabel = safeLabel(`Automatically matched refund · ${candidate.merchant}`);
      const data = validateBonusActivityData(recordRef, {
        contractRef: contract.recordRef,
        kind: "refund",
        amount: amountText(candidate.amountMinor),
        currency: candidate.currency,
        date: candidate.date,
        posting: candidate.posting,
        eligibility: "unknown",
        sourceLabel,
        sourceEvidenceRef: candidate.sourceEvidenceRef,
        ownerConfirmedEligibility: false,
        originalActivityRef: candidate.originalActivityRef,
      });
      walletRepository.createWalletRecord(principal, {
        recordRef, recordType: "bonus_posting", schemaVersion: 1, status: "active", data,
        clientActionId: recordRef, now,
      });
      allBonusRows.push({ recordRef, status: "active", data });
      bonusCreated += 1;
      bonusRefundCreated += 1;
    }
  }

  return {
    scanned: history.observations.length,
    benefitCreated,
    bonusCreated,
    bonusRefundCreated,
    ambiguousCredits: [...creditsByObservation.values()].filter((entries) => entries.length > 1).length,
    truncated: history.truncated,
  };
}

/** Persist only owner-authorized source observations with exact, unique owner-confirmed links. */
export function createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService } = {}) {
  if (!db?.prepare || !walletRepository || typeof plaidTransactionsService?.listTransactions !== "function") {
    throw new TypeError("issuer_transaction_reconciler_dependencies_required");
  }
  return Object.freeze({
    runOneTick({ now = new Date().toISOString() } = {}) {
      if (!Number.isFinite(Date.parse(now))) throw new TypeError("issuer_reconcile_time_invalid");
      const owner = eligibleOwners(db, now)[0];
      if (!owner) return { attempted: false, reason: "no_due_private_owner" };
      markOwnerRun(db, owner.key, now);
      const result = reconcileOwner(db, walletRepository, plaidTransactionsService, owner.principal, now);
      return { attempted: true, success: true, ...result };
    },
  });
}
