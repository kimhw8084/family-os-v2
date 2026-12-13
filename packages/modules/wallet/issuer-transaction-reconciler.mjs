import { createHash } from "node:crypto";
import { resolvePrincipal } from "../../platform/authz/index.mjs";
import { createActionInTransaction, transitionAction } from "../../platform/actions/index.mjs";
import { calculateBenefitBalance, validateBenefitUse } from "./src/benefit-workflow.ts";
import { validateBonusActivityData } from "./src/bonus-workflow.ts";
import { issuerBenefitCreditCandidates, issuerBenefitPurchaseCandidates, issuerBenefitUseRecordRef } from "./src/issuer-benefit-candidates.ts";
import { issuerBonusActivityCandidates, issuerBonusActivityRecordRef, issuerBonusRefundCandidates } from "./src/issuer-bonus-candidates.ts";
import { discoverIssuerCardAccounts } from "./issuer-card-discovery.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "./card-catalog.mjs";

const MAX_OWNER_OBSERVATIONS = 25_000;
const PAGE_SIZE = 1_000;
const MAX_ACTIVE_OWNERS = 500;
const MAX_DISCOVERED_CARDS_PER_TICK = 100;
const PRINCIPAL_SETTING_PREFIX = "issuer_benefit_reconcile_";
const CARD_DISCOVERY_NAMESPACE = "acf19e1d-6248-5522-9939-6a3cbb49a26f";
const CARD_DISCOVERY_ACTION_NAMESPACE = "fd7218f2-4c0c-5b67-8ab8-137d5938c297";
const PURCHASE_REVIEW_ACTION_KIND = "wallet.issuer_purchase_use_review";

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

function activePrivateOwnerRows(db) {
  return db.prepare(`SELECT householdId, ownerId FROM (
      SELECT DISTINCT r.household_id AS householdId, r.owner_id AS ownerId
      FROM wallet_records r
      JOIN entity_registry e ON e.entity_ref = r.record_ref AND e.household_id = r.household_id AND e.owner_id = r.owner_id
      JOIN household_memberships m ON m.household_id = r.household_id AND m.user_id = r.owner_id AND m.status = 'active'
      WHERE r.record_type = 'card_account' AND r.status = 'active' AND e.deleted_at IS NULL AND e.share_scope = 'private'
      UNION
      SELECT DISTINCT p.household_id AS householdId, p.owner_id AS ownerId
      FROM plaid_connector_credentials p
      JOIN source_connectors c ON c.connector_id = p.connector_id AND c.provider = 'plaid-transactions'
      JOIN source_accounts a ON a.source_account_id = p.source_account_id AND a.enabled = 1
      JOIN household_memberships m ON m.household_id = p.household_id AND m.user_id = p.owner_id AND m.status = 'active'
      JOIN entity_registry e ON e.entity_ref = c.entity_ref AND e.household_id = p.household_id AND e.owner_id = p.owner_id
        AND e.deleted_at IS NULL AND e.share_scope = 'private'
      WHERE p.status = 'connected'
    ) ORDER BY householdId, ownerId LIMIT ?`).all(MAX_ACTIVE_OWNERS);
}

function uuidV5(namespace, name) {
  const namespaceBytes = Buffer.from(namespace.replaceAll("-", ""), "hex");
  const digestBytes = createHash("sha1").update(namespaceBytes).update(name, "utf8").digest().subarray(0, 16);
  digestBytes[6] = (digestBytes[6] & 0x0f) | 0x50;
  digestBytes[8] = (digestBytes[8] & 0x3f) | 0x80;
  const hex = digestBytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function discoveredCardRefs(principal, issuerAccountRef) {
  const accountKey = `${principal.householdId}\u0000${principal.userId}\u0000${issuerAccountRef}`;
  return {
    recordRef: uuidV5(CARD_DISCOVERY_NAMESPACE, accountKey),
    clientActionId: uuidV5(CARD_DISCOVERY_ACTION_NAMESPACE, accountKey),
  };
}

function discoveredCardData(candidate, product, recordRef, capturedAt) {
  const provenance = {
    sourceId: "plaid-transactions",
    evidenceRef: candidate.observationRef,
    capturedAt: candidate.observedAt,
    asOf: candidate.observedAt?.slice(0, 10) ?? null,
    policyVersion: "issuer-card-discovery-v1",
  };
  const unknown = (reason) => ({ status: "unknown", value: null, provenance,
    reason: `Issuer account discovery cannot establish personalized terms. ${reason}` });
  const productProvenance = {
    sourceId: `opencard-db@${getCardCatalogMetadata().version.split("@").at(-1)}`,
    evidenceRef: product.id,
    capturedAt,
    asOf: product.lastVerified,
    policyVersion: "public-product-hint-v1",
  };
  return {
    id: recordRef,
    sourceNamespace: "plaid-issuer-card-discovery-v1",
    issuerId: product.issuerId,
    productId: product.id,
    productVersionId: null,
    lifecycle: "discovered",
    openedOn: null,
    closedOn: null,
    lastFour: candidate.accountMask,
    issuer: { status: "observed_unconfirmed", value: product.issuer, provenance,
      reason: "Exact product-name match in an owner-authorized credit-account observation; owner has not confirmed this held card." },
    product: { status: "observed_unconfirmed", value: product.name, provenance,
      reason: "Catalog product candidate from exact authorized account-name matching; account ownership and variant remain unconfirmed." },
    annualFee: unknown("Public fee hints, if any, are not the fee on this account."),
    renewalDate: unknown("No account-specific renewal date was observed."),
    eligibility: unknown("Issuer rules and the household member's application history are unavailable."),
    bonus: unknown("No personalized offer or confirmed eligible spend is linked."),
    issuerAccountRef: candidate.issuerAccountRef,
    issuerDiscoveryObservationRef: candidate.observationRef,
    issuerDiscoverySourceLabel: safeLabel(candidate.sourceLabel, "Authorized issuer source"),
    issuerDiscoveryObservedAt: candidate.observedAt,
    issuerDiscoveryMatch: candidate.match,
    catalogProductId: product.id,
    catalogSnapshotVersion: getCardCatalogMetadata().version,
    catalogProductProvenance: productProvenance,
    catalogLastVerified: product.lastVerified,
    catalogSourceScopeNote: product.sourceScopeNote,
    catalogOfficialUrl: product.officialUrl,
    catalogOfficialUrlWithheld: product.officialUrlWithheld,
    catalogSources: product.sources,
    catalogSourceCount: product.sourceCount,
    catalogSourceOmissionCount: product.sourceOmissionCount,
    catalogBenefitOutlines: product.benefits,
    catalogSignupBonusHint: product.signupBonus,
  };
}

function refreshedDiscoveredCardData(record, candidate, product, capturedAt) {
  const provenance = {
    sourceId: "plaid-transactions",
    evidenceRef: candidate.observationRef,
    capturedAt: candidate.observedAt,
    asOf: candidate.observedAt?.slice(0, 10) ?? null,
    policyVersion: "issuer-card-discovery-v1",
  };
  return {
    ...record.data,
    lastFour: candidate.accountMask,
    issuer: record.data.issuer?.status === "observed_unconfirmed"
      ? { ...record.data.issuer, value: product.issuer, provenance } : record.data.issuer,
    product: record.data.product?.status === "observed_unconfirmed"
      ? { ...record.data.product, value: product.name, provenance } : record.data.product,
    issuerDiscoveryObservationRef: candidate.observationRef,
    issuerDiscoverySourceLabel: safeLabel(candidate.sourceLabel, "Authorized issuer source"),
    issuerDiscoveryObservedAt: candidate.observedAt,
    issuerDiscoveryMatch: candidate.match,
    catalogSnapshotVersion: getCardCatalogMetadata().version,
    catalogProductProvenance: {
      sourceId: `opencard-db@${getCardCatalogMetadata().version.split("@").at(-1)}`,
      evidenceRef: product.id,
      capturedAt,
      asOf: product.lastVerified,
      policyVersion: "public-product-hint-v1",
    },
    catalogLastVerified: product.lastVerified,
    catalogSourceScopeNote: product.sourceScopeNote,
    catalogOfficialUrl: product.officialUrl,
    catalogOfficialUrlWithheld: product.officialUrlWithheld,
    catalogSources: product.sources,
    catalogSourceCount: product.sourceCount,
    catalogSourceOmissionCount: product.sourceOmissionCount,
    catalogBenefitOutlines: product.benefits,
    catalogSignupBonusHint: product.signupBonus,
    issuerDiscoveryRefreshedAt: capturedAt,
  };
}

function ensureCardDiscoveryReviewAction(db, principal, recordRef, sourceFingerprint, now) {
  const obligationKey = `issuer-card-discovery-review:${digest(`${recordRef}\0${sourceFingerprint}`).slice(0, 32)}`;
  const existing = db.prepare("SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?")
    .get(obligationKey, recordRef);
  if (existing) return false;
  const create = db.transaction(() => {
    const raced = db.prepare("SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?")
      .get(obligationKey, recordRef);
    if (raced) return false;
    createActionInTransaction(db, principal, {
      subjectRef: recordRef, obligationKey, kind: "wallet.issuer_card_discovery_review",
      label: "Review changed issuer card match", priority: 2, now,
    });
    return true;
  });
  return create.immediate();
}

function persistDiscoveredCards(db, walletRepository, principal, observations, now, historyTruncated) {
  const discovered = discoverIssuerCardAccounts(observations, { limit: MAX_OWNER_OBSERVATIONS });
  const existingCards = recordsFor(db, walletRepository, principal, "card_account");
  const byIssuerAccount = new Map(existingCards
    .filter((record) => typeof record.data?.issuerAccountRef === "string")
    .map((record) => [record.data.issuerAccountRef, record]));
  const counts = { created: 0, alreadyPresent: 0, deferredCandidates: 0,
    ambiguousOrUnsupported: 0, conflicts: 0, reviewActionsCreated: 0 };
  for (const candidate of discovered.accounts) {
    const existing = candidate.issuerAccountRef ? byIssuerAccount.get(candidate.issuerAccountRef) : null;
    const sourceFingerprint = digest(stableJson({ status: candidate.status, productId: candidate.product?.id ?? null,
      observationRef: candidate.observationRef, observedNames: candidate.observedNames }));
    if (candidate.status !== "candidate" || !candidate.product || !candidate.issuerAccountRef || !candidate.observationRef) {
      if (candidate.status === "ambiguous") counts.ambiguousOrUnsupported += 1;
      if (existing?.data?.lifecycle === "discovered") {
        counts.conflicts += 1;
        if (ensureCardDiscoveryReviewAction(db, principal, existing.recordRef, sourceFingerprint, now)) {
          counts.reviewActionsCreated += 1;
        }
      }
      continue;
    }
    const refs = discoveredCardRefs(principal, candidate.issuerAccountRef);
    const deterministicRecord = existing ?? readProjectionRecord(walletRepository, principal, refs.recordRef);
    if (deterministicRecord) {
      if (deterministicRecord.data?.catalogProductId === candidate.product.id) {
        if (deterministicRecord.data?.lifecycle === "discovered" &&
            (deterministicRecord.data?.issuerDiscoveryObservationRef !== candidate.observationRef ||
             deterministicRecord.data?.catalogSnapshotVersion !== getCardCatalogMetadata().version)) {
          const currentObservedAt = Date.parse(deterministicRecord.data?.issuerDiscoveryObservedAt ?? "");
          const candidateObservedAt = Date.parse(candidate.observedAt ?? "");
          if (Number.isFinite(candidateObservedAt) && (!Number.isFinite(currentObservedAt) || candidateObservedAt >= currentObservedAt)) {
            const nextData = refreshedDiscoveredCardData(deterministicRecord, candidate, candidate.product, now);
            walletRepository.updateWalletRecord(principal, deterministicRecord.recordRef, {
              expectedVersion: deterministicRecord.version,
              clientActionId: uuidV5(CARD_DISCOVERY_ACTION_NAMESPACE,
                `${deterministicRecord.recordRef}\u0000${deterministicRecord.version}\u0000${sourceFingerprint}`),
              data: nextData,
              now,
            });
          }
        }
        counts.alreadyPresent += 1;
      } else {
        counts.conflicts += 1;
        if (ensureCardDiscoveryReviewAction(db, principal, deterministicRecord.recordRef, sourceFingerprint, now)) {
          counts.reviewActionsCreated += 1;
        }
      }
      continue;
    }
    if (counts.created >= MAX_DISCOVERED_CARDS_PER_TICK) {
      counts.deferredCandidates += 1;
      continue;
    }
    const data = discoveredCardData(candidate, candidate.product, refs.recordRef, now);
    walletRepository.createWalletRecord(principal, {
      recordRef: refs.recordRef,
      recordType: "card_account",
      schemaVersion: 1,
      status: "active",
      data,
      clientActionId: refs.clientActionId,
      now,
    });
    const record = readProjectionRecord(walletRepository, principal, refs.recordRef);
    if (!record || record.recordType !== "card_account" || record.data.lifecycle !== "discovered") {
      throw new Error("issuer_card_discovery_persistence_failed");
    }
    byIssuerAccount.set(candidate.issuerAccountRef, record);
    counts.created += 1;
  }
  return { ...counts, totalCandidates: discovered.totalAccountCount,
    accountGroupsTruncated: discovered.moreAccounts, historyTruncated };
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

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function observationFingerprint(observation) {
  return digest(stableJson({
    observationRef: observation.observationRef,
    issuerAccountRef: observation.issuerAccountRef,
    accountType: observation.accountType,
    amountMinor: observation.amountMinor,
    minorUnitExponent: observation.minorUnitExponent,
    currency: observation.currency,
    transactionDate: observation.transactionDate,
    pending: observation.pending,
    state: observation.state,
    sourceAuthorized: observation.sourceAuthorized,
    merchantName: observation.merchantName ?? null,
    name: observation.name ?? null,
  }));
}

function walletFingerprint(record) {
  return digest(stableJson({ status: record.status, data: record.data }));
}

function sourceProjectionRows(db, principal) {
  return db.prepare(`SELECT record_ref AS recordRef, observation_ref AS observationRef,
      record_type AS recordType, source_fingerprint_sha256 AS sourceFingerprint,
      record_fingerprint_sha256 AS recordFingerprint, state
    FROM issuer_transaction_reconcile_projections WHERE household_id = ? AND owner_id = ?`)
    .all(principal.householdId, principal.userId);
}

function saveSourceProjection(db, principal, {
  recordRef, observationRef, recordType, sourceFingerprint, recordFingerprint, state, now,
}) {
  db.prepare(`INSERT INTO issuer_transaction_reconcile_projections
      (household_id, owner_id, record_ref, observation_ref, record_type, source_fingerprint_sha256,
       record_fingerprint_sha256, state, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(household_id, owner_id, record_ref) DO UPDATE SET
      observation_ref = excluded.observation_ref, record_type = excluded.record_type,
      source_fingerprint_sha256 = excluded.source_fingerprint_sha256,
      record_fingerprint_sha256 = excluded.record_fingerprint_sha256,
      state = excluded.state, updated_at = excluded.updated_at`)
    .run(principal.householdId, principal.userId, recordRef, observationRef, recordType,
      sourceFingerprint, recordFingerprint, state, now);
}

function makeProjectionUpdateId(recordRef, sourceFingerprint, status, expectedVersion) {
  const bytes = createHash("sha256")
    .update(`issuer-transaction-projection:v2:${recordRef}:${expectedVersion}:${sourceFingerprint}:${status}`)
    .digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function ensureProjectionReviewAction(db, principal, recordRef, sourceFingerprint, now) {
  const obligationKey = `issuer-transaction-review:${digest(`${recordRef}\0${sourceFingerprint}`).slice(0, 32)}`;
  const existing = db.prepare("SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?").get(obligationKey, recordRef);
  if (existing) return false;
  const create = db.transaction(() => {
    const raced = db.prepare("SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?").get(obligationKey, recordRef);
    if (raced) return false;
    createActionInTransaction(db, principal, {
      subjectRef: recordRef,
      obligationKey,
      kind: "wallet.issuer_transaction_review",
      label: "Review changed bank match",
      priority: 2,
      now,
    });
    return true;
  });
  return create.immediate();
}

function purchaseReviewObligationKey(benefitRef, candidates) {
  const identity = candidates.map((candidate) => ({ observationRef: candidate.observationRef,
    sourceFingerprint: candidate.sourceFingerprint })).sort((left, right) => left.observationRef.localeCompare(right.observationRef));
  return `issuer-benefit-purchase-review:${benefitRef}:${digest(stableJson(identity))}`;
}

function ensurePurchaseReviewAction(db, principal, benefitRef, obligationKey, now) {
  const existing = db.prepare("SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?")
    .get(obligationKey, benefitRef);
  if (existing) return false;
  return db.transaction(() => {
    const raced = db.prepare("SELECT action_id FROM actions WHERE obligation_key = ? AND subject_ref = ?")
      .get(obligationKey, benefitRef);
    if (raced) return false;
    createActionInTransaction(db, principal, {
      subjectRef: benefitRef,
      obligationKey,
      kind: PURCHASE_REVIEW_ACTION_KIND,
      label: "Review possible benefit use",
      priority: 3,
      now,
    });
    return true;
  }).immediate();
}

function hasOpenPurchaseReviewAction(db, principal, benefitRef) {
  return Boolean(db.prepare(`SELECT 1 FROM actions a JOIN entity_registry e ON e.entity_ref = a.action_id
    WHERE a.kind = ? AND a.subject_ref = ? AND e.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL
      AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'human_asserted', 'blocked')
    LIMIT 1`).get(PURCHASE_REVIEW_ACTION_KIND, benefitRef, principal.householdId, principal.userId));
}

function reconcilePurchaseReviewActions(db, principal, candidates, now, { closeStale }) {
  const activeObligations = new Set();
  let created = 0;
  const candidatesByBenefit = new Map();
  for (const candidate of candidates) {
    if (candidate.posting !== "posted") continue;
    const sourceFingerprint = candidate.sourceFingerprint;
    if (!/^[a-f0-9]{64}$/.test(sourceFingerprint ?? "")) continue;
    const entries = candidatesByBenefit.get(candidate.benefitRef) ?? [];
    entries.push({ observationRef: candidate.observationRef, sourceFingerprint });
    candidatesByBenefit.set(candidate.benefitRef, entries);
  }
  for (const [benefitRef, benefitCandidates] of candidatesByBenefit) {
    const obligationKey = purchaseReviewObligationKey(benefitRef, benefitCandidates);
    activeObligations.add(obligationKey);
    // A truncated history cannot prove that an earlier obligation is stale.
    // Its link opens the live benefit review, so keep that one task as the
    // stable entry point while newer candidates continue to appear there.
    if (!closeStale && hasOpenPurchaseReviewAction(db, principal, benefitRef)) continue;
    if (ensurePurchaseReviewAction(db, principal, benefitRef, obligationKey, now)) created += 1;
  }

  if (!closeStale) return created;
  const transitionRows = db.prepare(`SELECT a.action_id AS actionId, a.obligation_key AS obligationKey, a.state,
    e.version AS version FROM actions a JOIN entity_registry e ON e.entity_ref = a.action_id
    WHERE a.kind = ? AND e.household_id = ? AND e.owner_id = ? AND e.deleted_at IS NULL`)
    .all(PURCHASE_REVIEW_ACTION_KIND, principal.householdId, principal.userId);
  for (const row of transitionRows) {
    if (activeObligations.has(row.obligationKey) || !["proposed", "open", "acknowledged", "deferred"].includes(row.state)) continue;
    const clientActionId = uuidV5(CARD_DISCOVERY_ACTION_NAMESPACE,
      `issuer-purchase-review-withdraw:${row.actionId}:${row.version}`);
    try {
      transitionAction(db, principal, row.actionId, {
        expectedVersion: row.version,
        clientActionId,
        command: "dismiss",
        reasonCode: "other",
        now,
      });
    } catch (error) {
      // A concurrent owner action wins; the next source pass will observe its
      // latest state and leave completed or dismissed tasks alone.
      if (error?.code !== "version_conflict") throw error;
    }
  }
  return created;
}

function readProjectionRecord(walletRepository, principal, recordRef) {
  try { return walletRepository.readWalletRecord(principal, recordRef, { access: "full" }); }
  catch { return null; }
}

function observationIdFromEvidenceRef(value) {
  return typeof value === "string" ? /^familyos:\/\/issuer-observation\/([0-9a-f-]{36})$/i.exec(value)?.[1]?.toLowerCase() ?? null : null;
}

function replaceRecord(rows, record) {
  const index = rows.findIndex((row) => row.recordRef === record.recordRef);
  const normalized = { ...record, data: record.data };
  if (index < 0) rows.push(normalized);
  else rows[index] = normalized;
}

function persistAutomaticProjection(db, walletRepository, principal, {
  recordRef, recordType, observationRef, sourceFingerprint, data, status = "active", existingProjection, now,
}) {
  let record = readProjectionRecord(walletRepository, principal, recordRef);
  if (!record) {
    if (!data) return { kind: "none" };
    walletRepository.createWalletRecord(principal, {
      recordRef, recordType, schemaVersion: 1, status, data, clientActionId: recordRef, now,
    });
    record = readProjectionRecord(walletRepository, principal, recordRef);
    if (!record || record.recordType !== recordType) throw new Error("issuer_projection_create_failed");
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: walletFingerprint(record), state: "managed", now,
    });
    return { kind: "created", record };
  }
  if (record.recordType !== recordType) throw new Error("issuer_projection_record_type_conflict");

  const currentFingerprint = walletFingerprint(record);
  if (!existingProjection) {
    if (data && record.status === status && stableJson(record.data) === stableJson(data)) {
      saveSourceProjection(db, principal, {
        recordRef, observationRef, recordType, sourceFingerprint,
        recordFingerprint: currentFingerprint, state: "managed", now,
      });
      return { kind: "unchanged", record };
    }
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: currentFingerprint, state: "review_required", now,
    });
    return { kind: "conflict", record, actionCreated: ensureProjectionReviewAction(db, principal, recordRef, sourceFingerprint, now) };
  }

  // A worker can commit the wallet revision and stop before persisting its
  // projection fingerprint. If the current value is exactly the candidate we
  // just derived from the source, repair that checkpoint instead of mistaking
  // the worker's own partial commit for an owner edit.
  if (existingProjection.state !== "owner_modified" && data && record.status === status &&
      stableJson(record.data) === stableJson(data)) {
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: currentFingerprint, state: "managed", now,
    });
    return { kind: "unchanged", record };
  }

  // Archival keeps the last encrypted payload. When only the status changed,
  // the worker may have committed that archive before its projection checkpoint.
  if (existingProjection.state !== "owner_modified" && !data && record.status === "archived" &&
      walletFingerprint({ status: "active", data: record.data }) === existingProjection.recordFingerprint) {
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: currentFingerprint, state: "review_required", now,
    });
    return { kind: "unchanged", record,
      actionCreated: ensureProjectionReviewAction(db, principal, recordRef, sourceFingerprint, now) };
  }

  if (existingProjection.state === "owner_modified" || currentFingerprint !== existingProjection.recordFingerprint) {
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: currentFingerprint, state: "owner_modified", now,
    });
    return { kind: "conflict", record,
      actionCreated: existingProjection.state === "owner_modified" ? false : ensureProjectionReviewAction(db, principal, recordRef, sourceFingerprint, now) };
  }

  if (data && existingProjection.state === "managed" && existingProjection.sourceFingerprint === sourceFingerprint &&
      record.status === status && currentFingerprint === existingProjection.recordFingerprint) {
    return { kind: "unchanged", record };
  }

  if (data && record.status === status && stableJson(record.data) === stableJson(data)) {
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: currentFingerprint, state: "managed", now,
    });
    return { kind: "unchanged", record };
  }

  if (!data && record.status === "archived") {
    saveSourceProjection(db, principal, {
      recordRef, observationRef, recordType, sourceFingerprint,
      recordFingerprint: currentFingerprint, state: "review_required", now,
    });
    return { kind: "unchanged", record,
      actionCreated: ensureProjectionReviewAction(db, principal, recordRef, sourceFingerprint, now) };
  }

  const nextStatus = data ? status : "archived";
  walletRepository.updateWalletRecord(principal, recordRef, {
    expectedVersion: record.version,
    clientActionId: makeProjectionUpdateId(recordRef, sourceFingerprint, nextStatus, record.version),
    data: data ?? record.data,
    status: nextStatus,
    now,
  });
  record = readProjectionRecord(walletRepository, principal, recordRef);
  if (!record || record.recordType !== recordType) throw new Error("issuer_projection_update_failed");
  const kind = data ? "updated" : "archived";
  saveSourceProjection(db, principal, {
    recordRef, observationRef, recordType, sourceFingerprint,
    recordFingerprint: walletFingerprint(record), state: data ? "managed" : "review_required", now,
  });
  return { kind, record,
    actionCreated: data ? false : ensureProjectionReviewAction(db, principal, recordRef, sourceFingerprint, now) };
}

function reconcileOwner(db, walletRepository, transactionService, principal, now) {
  const history = loadHistory(transactionService, principal);
  const cardDiscovery = persistDiscoveredCards(db, walletRepository, principal, history.observations, now, history.truncated);
  const cardRows = recordsFor(db, walletRepository, principal, "card_account").filter(activeRecord);
  const cards = cardRows.filter((card) => card.data?.lifecycle !== "not_held" &&
    /^[a-f0-9]{64}$/.test(card.data?.issuerAccountRef ?? ""));
  const counts = { benefitCreated: 0, benefitUpdated: 0, benefitArchived: 0, bonusCreated: 0, bonusUpdated: 0,
    bonusArchived: 0, bonusRefundCreated: 0, sourceConflicts: 0, reviewActionsCreated: 0, purchaseReviewActionsCreated: 0 };
  if (!history.observations.length) return { scanned: 0, ...counts, cardDiscovery, ambiguousCredits: 0, truncated: history.truncated };
  if (cards.length === 0) return { scanned: history.observations.length, ...counts, cardDiscovery,
    ambiguousCredits: 0, truncated: history.truncated };
  const observationsByRef = new Map(history.observations.map((observation) => [observation.observationRef, observation]));
  const fingerprintsByRef = new Map(history.observations.map((observation) => [observation.observationRef, observationFingerprint(observation)]));
  const projections = sourceProjectionRows(db, principal);
  const projectionsByRef = new Map(projections.map((projection) => [projection.recordRef, projection]));
  const managedProjectionRefs = new Set(projections.filter((projection) => projection.state !== "owner_modified")
    .map((projection) => projection.recordRef));

  const benefitRows = recordsFor(db, walletRepository, principal, "benefit");
  const rules = benefitRows.filter(activeRecord).map((record) => record.data);
  const allUseRows = recordsFor(db, walletRepository, principal, "benefit_use");
  const legacyAutoUseRows = allUseRows.filter((record) => !projectionsByRef.has(record.recordRef) &&
    typeof record.data?.sourceLabel === "string" && record.data.sourceLabel.startsWith("Automatically reconciled ·") &&
    observationIdFromEvidenceRef(record.data.sourceEvidenceRef));
  const autoUseRows = [...new Map([...projections.filter((projection) => projection.recordType === "benefit_use"),
    ...legacyAutoUseRows.map((record) => ({ recordRef: record.recordRef, observationRef: observationIdFromEvidenceRef(record.data.sourceEvidenceRef),
      recordType: "benefit_use", state: "managed" }))].map((projection) => [projection.recordRef, projection])).values()];
  const activeUses = allUseRows.filter((record) => activeRecord(record) && !managedProjectionRefs.has(record.recordRef) &&
    !legacyAutoUseRows.some((automatic) => automatic.recordRef === record.recordRef)).map((record) => record.data);
  const seenEvidenceRefs = new Set(allUseRows.filter((record) => !managedProjectionRefs.has(record.recordRef) &&
    !legacyAutoUseRows.some((automatic) => automatic.recordRef === record.recordRef)).map((record) => record.data?.sourceEvidenceRef)
    .filter((reference) => typeof reference === "string"));
  const creditCandidates = rules.flatMap((rule) => {
    const card = cards.find((candidate) => candidate.recordRef === rule.accountId) ?? null;
    return issuerBenefitCreditCandidates({ rule, card, observations: history.observations, seenEvidenceRefs });
  });
  const purchaseCandidates = rules.flatMap((rule) => {
    const card = cards.find((candidate) => candidate.recordRef === rule.accountId) ?? null;
    return issuerBenefitPurchaseCandidates({ rule, card, observations: history.observations, seenEvidenceRefs });
  });
  const purchasesByObservation = new Map();
  for (const candidate of purchaseCandidates) {
    const entries = purchasesByObservation.get(candidate.observationRef) ?? [];
    entries.push(candidate);
    purchasesByObservation.set(candidate.observationRef, entries);
  }
  const exactPurchaseCandidates = [...purchasesByObservation.values()].filter((entries) => entries.length === 1)
    .map((entries) => ({ ...entries[0], sourceFingerprint: fingerprintsByRef.get(entries[0].observationRef) }));
  const creditsByObservation = new Map();
  for (const candidate of creditCandidates) {
    const entries = creditsByObservation.get(candidate.observationRef) ?? [];
    entries.push(candidate);
    creditsByObservation.set(candidate.observationRef, entries);
  }
  const uniqueCredits = [...creditsByObservation.values()].filter((entries) => entries.length === 1)
    .map((entries) => entries[0]).filter((candidate) => candidate.posting === "posted")
    .sort((left, right) => left.date.localeCompare(right.date) || left.observationRef.localeCompare(right.observationRef));
  const handledUseRefs = new Set();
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
    const observation = observationsByRef.get(candidate.observationRef);
    const sourceFingerprint = fingerprintsByRef.get(candidate.observationRef);
    if (!observation || !sourceFingerprint) continue;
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
    const projected = persistAutomaticProjection(db, walletRepository, principal, {
      recordRef, recordType: "benefit_use", observationRef: candidate.observationRef, sourceFingerprint,
      data, existingProjection: projectionsByRef.get(recordRef), now,
    });
    handledUseRefs.add(recordRef);
    if (projected.kind === "created") counts.benefitCreated += 1;
    if (projected.kind === "updated") counts.benefitUpdated += 1;
    if (projected.kind === "archived") counts.benefitArchived += 1;
    if (projected.kind === "conflict") counts.sourceConflicts += 1;
    if (projected.actionCreated) counts.reviewActionsCreated += 1;
    if (projected.kind !== "conflict" && projected.record?.status === "active") activeUses.push(projected.record.data);
    if (projected.record) replaceRecord(allUseRows, projected.record);
  }

  const autoUseProjectionRows = [...new Map([...projections.filter((projection) => projection.recordType === "benefit_use"), ...autoUseRows]
    .map((projection) => [projection.recordRef, projection])).values()];
  for (const projection of autoUseProjectionRows) {
    if (handledUseRefs.has(projection.recordRef) || !observationsByRef.has(projection.observationRef)) continue;
    const sourceFingerprint = fingerprintsByRef.get(projection.observationRef);
    if (!sourceFingerprint) continue;
    const current = readProjectionRecord(walletRepository, principal, projection.recordRef);
    if (!current) continue;
    if (projection.state === "owner_modified") {
      if (projection.sourceFingerprint !== sourceFingerprint) {
        saveSourceProjection(db, principal, { ...projection, sourceFingerprint,
          recordFingerprint: walletFingerprint(current), state: "owner_modified", now });
        counts.sourceConflicts += 1;
        if (ensureProjectionReviewAction(db, principal, projection.recordRef, sourceFingerprint, now)) counts.reviewActionsCreated += 1;
      }
      continue;
    }
    const result = persistAutomaticProjection(db, walletRepository, principal, {
      recordRef: projection.recordRef, recordType: "benefit_use", observationRef: projection.observationRef,
      sourceFingerprint, data: null, existingProjection: projectionsByRef.get(projection.recordRef) ?? null, now,
    });
    if (result.kind === "archived") counts.benefitArchived += 1;
    if (result.kind === "conflict") counts.sourceConflicts += 1;
    if (result.actionCreated) counts.reviewActionsCreated += 1;
    if (result.record) replaceRecord(allUseRows, result.record);
  }

  const contractRows = recordsFor(db, walletRepository, principal, "bonus_contract");
  const contracts = contractRows.filter(activeRecord).map((record) => record.data);
  const allBonusRows = recordsFor(db, walletRepository, principal, "bonus_posting");
  const legacyAutoBonusRows = allBonusRows.filter((record) => !projectionsByRef.has(record.recordRef) &&
    typeof record.data?.sourceLabel === "string" && /^(?:Automatically tracked|Automatically matched refund) ·/.test(record.data.sourceLabel) &&
    observationIdFromEvidenceRef(record.data.sourceEvidenceRef));
  const autoBonusRows = [...new Map([...projections.filter((projection) => projection.recordType === "bonus_posting"),
    ...legacyAutoBonusRows.map((record) => ({ recordRef: record.recordRef, observationRef: observationIdFromEvidenceRef(record.data.sourceEvidenceRef),
      recordType: "bonus_posting", state: "managed" }))].map((projection) => [projection.recordRef, projection])).values()];
  const autoBonusRefs = new Set(autoBonusRows.map((projection) => projection.recordRef));
  const handledBonusRefs = new Set();
  const exactPostedBonusRefs = new Set();
  for (const contract of contracts) {
    const card = cards.find((candidate) => candidate.recordRef === contract.accountRef) ?? null;
    const priorForContract = allBonusRows.filter((record) => record.data?.contractRef === contract.recordRef);
    const usedRefs = new Set(priorForContract.filter((record) => !managedProjectionRefs.has(record.recordRef) &&
      !legacyAutoBonusRows.some((automatic) => automatic.recordRef === record.recordRef)).map((record) => record.data?.sourceEvidenceRef)
      .filter((reference) => typeof reference === "string"));
    const candidates = issuerBonusActivityCandidates({ contract, card, observations: history.observations, seenEvidenceRefs: usedRefs });
    for (const candidate of candidates) {
      const recordRef = issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef);
      if (candidate.posting !== "posted" && !autoBonusRefs.has(recordRef)) continue;
      const observation = observationsByRef.get(candidate.observationRef);
      const sourceFingerprint = fingerprintsByRef.get(candidate.observationRef);
      if (!observation || !sourceFingerprint) continue;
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
      const projected = persistAutomaticProjection(db, walletRepository, principal, {
        recordRef, recordType: "bonus_posting", observationRef: candidate.observationRef, sourceFingerprint,
        data, existingProjection: projectionsByRef.get(recordRef), now,
      });
      handledBonusRefs.add(recordRef);
      if (projected.kind === "created") counts.bonusCreated += 1;
      if (projected.kind === "updated") counts.bonusUpdated += 1;
      if (projected.kind === "archived") counts.bonusArchived += 1;
      if (projected.kind === "conflict") counts.sourceConflicts += 1;
      if (projected.actionCreated) counts.reviewActionsCreated += 1;
      if (projected.record) replaceRecord(allBonusRows, projected.record);
      if (projected.kind !== "conflict" && projected.record?.status === "active" && candidate.posting === "posted") exactPostedBonusRefs.add(recordRef);
    }

    const alreadyRefundedActivityRefs = new Set(allBonusRows
      .filter((record) => !autoBonusRefs.has(record.recordRef) && record.status === "active" && record.data?.contractRef === contract.recordRef &&
        (record.data?.kind === "refund" || record.data?.kind === "reversal"))
      .map((record) => record.data?.originalPurchaseIdentity)
      .filter((recordRef) => typeof recordRef === "string"));
    const exactPurchases = candidates.filter((candidate) => candidate.posting === "posted" &&
      exactPostedBonusRefs.has(issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef)));
    const refundCandidates = issuerBonusRefundCandidates({
      contract, card, observations: history.observations, purchases: exactPurchases, seenEvidenceRefs: usedRefs,
      alreadyRefundedActivityRefs,
    });
    for (const candidate of refundCandidates) {
      const recordRef = issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef);
      const observation = observationsByRef.get(candidate.observationRef);
      const sourceFingerprint = fingerprintsByRef.get(candidate.observationRef);
      if (!observation || !sourceFingerprint) continue;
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
      const projected = persistAutomaticProjection(db, walletRepository, principal, {
        recordRef, recordType: "bonus_posting", observationRef: candidate.observationRef, sourceFingerprint,
        data, existingProjection: projectionsByRef.get(recordRef), now,
      });
      handledBonusRefs.add(recordRef);
      if (projected.kind === "created") { counts.bonusCreated += 1; counts.bonusRefundCreated += 1; }
      if (projected.kind === "updated") counts.bonusUpdated += 1;
      if (projected.kind === "archived") counts.bonusArchived += 1;
      if (projected.kind === "conflict") counts.sourceConflicts += 1;
      if (projected.actionCreated) counts.reviewActionsCreated += 1;
      if (projected.record) replaceRecord(allBonusRows, projected.record);
    }
  }

  const autoBonusProjectionRows = [...new Map([...projections.filter((projection) => projection.recordType === "bonus_posting"), ...autoBonusRows]
    .map((projection) => [projection.recordRef, projection])).values()];
  for (const projection of autoBonusProjectionRows) {
    if (handledBonusRefs.has(projection.recordRef) || !observationsByRef.has(projection.observationRef)) continue;
    const sourceFingerprint = fingerprintsByRef.get(projection.observationRef);
    if (!sourceFingerprint) continue;
    const current = readProjectionRecord(walletRepository, principal, projection.recordRef);
    if (!current) continue;
    if (projection.state === "owner_modified") {
      if (projection.sourceFingerprint !== sourceFingerprint) {
        saveSourceProjection(db, principal, { ...projection, sourceFingerprint,
          recordFingerprint: walletFingerprint(current), state: "owner_modified", now });
        counts.sourceConflicts += 1;
        if (ensureProjectionReviewAction(db, principal, projection.recordRef, sourceFingerprint, now)) counts.reviewActionsCreated += 1;
      }
      continue;
    }
    const result = persistAutomaticProjection(db, walletRepository, principal, {
      recordRef: projection.recordRef, recordType: "bonus_posting", observationRef: projection.observationRef,
      sourceFingerprint, data: null, existingProjection: projectionsByRef.get(projection.recordRef) ?? null, now,
    });
    if (result.kind === "archived") counts.bonusArchived += 1;
    if (result.kind === "conflict") counts.sourceConflicts += 1;
    if (result.actionCreated) counts.reviewActionsCreated += 1;
    if (result.record) replaceRecord(allBonusRows, result.record);
  }

  counts.purchaseReviewActionsCreated = reconcilePurchaseReviewActions(db, principal, exactPurchaseCandidates, now,
    { closeStale: !history.truncated && history.observations.length > 0 });

  return {
    scanned: history.observations.length,
    ...counts,
    cardDiscovery,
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
