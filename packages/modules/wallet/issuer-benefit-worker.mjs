import { createHash } from "node:crypto";
import { resolvePrincipal } from "../../platform/authz/index.mjs";
import { createAction } from "../../platform/actions/index.mjs";
import { extractPublicPdfText } from "../../platform/importers/index.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "./card-catalog.mjs";
import { catalogBenefitDraftCommands } from "./src/catalog-benefit-drafts.ts";
import { catalogBonusDraftCommand } from "./src/catalog-bonus-drafts.ts";
import { validateBonusContractData } from "./src/bonus-workflow.ts";
import { canonicalIssuerBenefitSourceUrl, ISSUER_BENEFIT_INTELLIGENCE_VERSION, resolveIssuerBenefitField } from "./issuer-benefit-intelligence.mjs";
import { issuerBenefitReviewObligation } from "./issuer-benefit-review.mjs";
import { extractIssuerBenefitIntelligence, htmlToIssuerText, isIssuerBenefitSourceUrl, isIssuerBenefitSourceRedirectAllowed, issuerBenefitLinkedTermCandidates,
  isIssuerBenefitSourceProductRelevant, issuerBenefitSourceCandidates, MAX_DISCOVERED_ISSUER_TERM_SOURCES } from "./issuer-benefit-intelligence.mjs";

const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const SUCCESS_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_RETRY_MS = 6 * 60 * 60 * 1000;
const TERM_FIELDS = ["amountKind", "amountMinor", "amountSchedule", "rewardRate", "rewardUnits", "discountRate", "benefitUnits", "sourceClauses", "coverageLimits", "deductibles", "currency", "cadence", "enrollmentRequirement", "enrollmentDeadline", "merchantConstraints", "eligibility", "exclusions", "rewardExclusions", "renewal", "expiration", "reversalConditions", "effectiveFrom", "effectiveTo"];
const CLAUSE_FIELDS = new Set(["merchantConstraints", "eligibility", "exclusions", "rewardExclusions", "renewal", "expiration", "reversalConditions"]);
const WORKER_NAMESPACE = "f2b1d570-9b56-5e91-80ef-50eb6473c812";

function uuidV5(namespace, name) {
  const namespaceBytes = Buffer.from(namespace.replaceAll("-", ""), "hex");
  const digest = createHash("sha1").update(namespaceBytes).update(name, "utf8").digest().subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function timestamp(value) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new TypeError("issuer_worker_time_invalid");
  return parsed;
}

function plusMilliseconds(value, duration) {
  return new Date(timestamp(value) + duration).toISOString();
}

function safeSourceId(issuerId, productId, url) {
  return sha256(issuerId + "\u0000" + productId + "\u0000" + url);
}

function sourcedEvidence(item, snapshot) {
  return { ...item, contentSha256: typeof item.contentSha256 === "string" ? item.contentSha256 : snapshot.contentSha256 };
}

function evidenceKey(item) {
  return JSON.stringify([item.sourceUrl, item.contentSha256, item.quote]);
}

function hasSafeSourceEvidence(item) {
  return Boolean(item && (typeof item.quote === "string" ||
    (item.quote === null && item.quoteOmitted === "long_numeric_identifier_guard")));
}

async function boundedBody(response) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new Error("issuer_source_size_limit");
  if (!response.body) throw new Error("issuer_source_empty");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    size += result.value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error("issuer_source_size_limit");
    }
    chunks.push(Buffer.from(result.value));
  }
  return Buffer.concat(chunks, size);
}

function redirectUrl(response, currentUrl, product) {
  const location = response.headers.get("location");
  if (!location) throw new Error("issuer_source_redirect_blocked");
  const target = new URL(location, currentUrl).toString();
  const sameHost = new URL(target).hostname === new URL(currentUrl).hostname;
  const productRedirect = isIssuerBenefitSourceRedirectAllowed(product.id, currentUrl, target);
  const canonicalTarget = canonicalIssuerBenefitSourceUrl(target, product.id);
  if ((!sameHost && !productRedirect) || !canonicalTarget || !isIssuerBenefitSourceUrl(canonicalTarget, product.issuerId, product.id)) {
    throw new Error("issuer_source_redirect_blocked");
  }
  // Some issuers redirect back to the clean route when the approved query is
  // removed from the request. Fetch only the exact pinned target, then persist
  // the canonical query-free URL as the evidence identity below.
  return target;
}

async function fetchPublicDocument(fetchImpl, initialUrl, issuerId, product) {
  let url = initialUrl;
  let response;
  for (let hop = 0; hop <= 3; hop += 1) {
    if (!isIssuerBenefitSourceUrl(url, issuerId, product.id)) throw new Error("issuer_source_host_blocked");
    response = await fetchImpl(url, {
      method: "GET", redirect: "manual", credentials: "omit", cache: "no-store",
      signal: AbortSignal.timeout(15_000),
      headers: { accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.8" },
    });
    if (response.status >= 300 && response.status < 400) {
      if (hop === 3) throw new Error("issuer_source_redirect_limit");
      url = redirectUrl(response, url, product);
      continue;
    }
    break;
  }
  if (!response || response.status !== 200) throw new Error("issuer_source_http_status");
  const bytes = await boundedBody(response);
  const finalUrl = canonicalIssuerBenefitSourceUrl(url, product.id) ?? url;
  const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const pdfSignature = bytes.subarray(0, 1024).toString("latin1").includes("%PDF-");
  if (pdfSignature && (contentType === "application/pdf" || contentType === "application/octet-stream")) {
    return { bytes, mediaType: "application/pdf", text: await extractPublicPdfText(bytes), finalUrl };
  }
  if (!["text/html", "application/xhtml+xml", "text/plain"].includes(contentType)) throw new Error("issuer_source_type_unsupported");
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return { bytes, mediaType: contentType, text: htmlToIssuerText(raw), finalUrl,
    linkedTermCandidates: issuerBenefitLinkedTermCandidates(raw, finalUrl, issuerId, { product }) };
}

function sourceRows(db) {
  return db.prepare(`SELECT r.record_ref AS recordRef, r.household_id AS householdId, r.owner_id AS ownerId
    FROM wallet_records r
    JOIN entity_registry e ON e.entity_ref = r.record_ref AND e.household_id = r.household_id AND e.owner_id = r.owner_id
    JOIN household_memberships m ON m.household_id = r.household_id AND m.user_id = r.owner_id AND m.status = 'active'
    WHERE r.record_type = 'card_account' AND r.status = 'active' AND e.deleted_at IS NULL AND e.share_scope = 'private'
    ORDER BY r.updated_at, r.record_ref LIMIT 500`).all();
}

/** Prepare unknown private benefit drafts automatically after an owner-authorized catalog card appears. */
function prepareOneCardBenefitCatalog(db, walletRepository, now) {
  const catalogVersion = getCardCatalogMetadata().version;
  const welcomeAccountsByOwner = new Map();
  for (const row of sourceRows(db)) {
    let principal;
    let card;
    try {
      principal = resolvePrincipal(db, { householdId: row.householdId, userId: row.ownerId });
      card = walletRepository.readWalletRecord(principal, row.recordRef);
    } catch { continue; }
    if (!card || card.recordType !== "card_account" || card.status !== "active" ||
        !["active", "discovered"].includes(card.data.lifecycle) ||
        card.data.catalogSnapshotVersion !== catalogVersion || typeof card.data.catalogProductId !== "string") continue;
    const product = getCardCatalogProductById(card.data.catalogProductId);
    // Catalog application status does not describe a household's held account.
    // Source terms for any known product with an active account, while freshness
    // and effective dates determine whether the terms are current.
    if (!product) continue;
    const benefitRefs = db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
      WHERE household_id = ? AND owner_id = ? AND record_type = 'benefit' AND status = 'active'
      ORDER BY record_ref`).all(principal.householdId, principal.userId);
    const existing = [];
    for (const benefitRow of benefitRefs) {
      try {
        const benefit = walletRepository.readWalletRecord(principal, benefitRow.recordRef);
        if (benefit?.recordType === "benefit" && benefit.status === "active") existing.push(benefit.data);
      } catch { /* Corrupt or inaccessible records are not used to infer coverage. */ }
    }
    const result = catalogBenefitDraftCommands({
      accountRef: card.recordRef,
      productId: product.id,
      existing,
      allowHeldAccount: true,
      now,
    });
    let createdCount = 0;
    for (const draft of result.drafts) {
      walletRepository.createWalletRecord(principal, {
        recordRef: draft.recordRef,
        recordType: "benefit",
        schemaVersion: 1,
        status: "active",
        data: draft.data,
        clientActionId: draft.clientActionId,
        now,
      });
      createdCount += 1;
    }
    // Product source snapshots are shared across accounts. A card added after
    // the last fetch still needs its private benefit drafts projected from the
    // cached source snapshot; waiting for the next refresh leaves a second
    // holder of the same product without the intelligence already acquired.
    if (createdCount > 0 && db.prepare(`SELECT 1 FROM issuer_benefit_term_snapshots
      WHERE issuer_id = ? AND product_id = ? LIMIT 1`).get(product.issuerId, product.id)) {
      propagateToBenefitDrafts(db, walletRepository, principal, product, card.recordRef, now);
    }
    let bonusDraftCreatedCount = 0;
    const bonusDraft = catalogBonusDraftCommand(card, now);
    if (bonusDraft) {
      const ownerKey = `${principal.householdId}\u0000${principal.userId}`;
      if (!welcomeAccountsByOwner.has(ownerKey)) {
        const accounts = new Set();
        const contractRows = db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
          WHERE household_id = ? AND owner_id = ? AND record_type = 'bonus_contract' AND status = 'active'
          ORDER BY record_ref`).all(principal.householdId, principal.userId);
        for (const contractRow of contractRows) {
          try {
            const contract = walletRepository.readWalletRecord(principal, contractRow.recordRef);
            if (contract?.recordType === "bonus_contract" && contract.status === "active" &&
                contract.data.offerType === "welcome" && typeof contract.data.accountRef === "string") {
              accounts.add(contract.data.accountRef);
            }
          } catch { /* Inaccessible records do not count as evidence of a tracked offer. */ }
        }
        welcomeAccountsByOwner.set(ownerKey, accounts);
      }
      const activeWelcomeAccounts = welcomeAccountsByOwner.get(ownerKey);
      const activeWelcomeOfferExists = activeWelcomeAccounts.has(card.recordRef);
      let existingDraft = false;
      try { existingDraft = Boolean(walletRepository.readWalletRecord(principal, bonusDraft.recordRef)); }
      catch { /* Missing deterministic draft is created below. */ }
      if (!activeWelcomeOfferExists && !existingDraft) {
        walletRepository.createWalletRecord(principal, {
          recordRef: bonusDraft.recordRef,
          recordType: "bonus_contract",
          schemaVersion: 1,
          status: "active",
          data: bonusDraft.data,
          clientActionId: bonusDraft.clientActionId,
          now,
        });
        activeWelcomeAccounts.add(card.recordRef);
        bonusDraftCreatedCount = 1;
      }
    }
    if (createdCount > 0 || bonusDraftCreatedCount > 0) return { attempted: true, success: true, cardRef: card.recordRef, createdCount,
      alreadyPreparedCount: result.alreadyPreparedCount, unsupportedCount: result.unsupportedCount, bonusDraftCreatedCount };
  }
  return { attempted: false, reason: "no_catalog_benefit_drafts_missing" };
}

function getDueSource(db, walletRepository, now) {
  const catalogVersion = getCardCatalogMetadata().version;
  for (const row of sourceRows(db)) {
    let principal;
    let card;
    try {
      principal = resolvePrincipal(db, { householdId: row.householdId, userId: row.ownerId });
      card = walletRepository.readWalletRecord(principal, row.recordRef);
    } catch { continue; }
    if (!card || card.recordType !== "card_account" || card.status !== "active" ||
        !["active", "discovered"].includes(card.data.lifecycle) ||
        card.data.catalogSnapshotVersion !== catalogVersion || typeof card.data.catalogProductId !== "string") continue;
    const product = getCardCatalogProductById(card.data.catalogProductId);
    if (!product || (product.benefits.length === 0 && !product.rewards)) continue;
    const catalogUrls = issuerBenefitSourceCandidates(product);
    const discoveredRows = db.prepare(`SELECT source_url AS url, discovered_from_url AS discoveredFromUrl
      FROM issuer_benefit_source_state WHERE issuer_id = ? AND product_id = ? AND discovered_from_url IS NOT NULL
      ORDER BY source_url LIMIT ?`).all(product.issuerId, product.id, MAX_DISCOVERED_ISSUER_TERM_SOURCES)
      .filter((source) => isIssuerBenefitSourceProductRelevant(product, source.url));
    const candidates = [...discoveredRows.map((source) => ({ ...source, catalogSource: catalogUrls.includes(source.url) })),
      ...catalogUrls.map((url) => ({ url, discoveredFromUrl: null, catalogSource: true }))];
    const seen = new Set();
    for (const candidate of candidates) {
      const url = candidate.url;
      if (!isIssuerBenefitSourceUrl(url, product.issuerId, product.id) || seen.has(url)) continue;
      seen.add(url);
      const sourceId = safeSourceId(product.issuerId, product.id, url);
      const state = db.prepare(`SELECT st.next_attempt_at AS nextAttemptAt, st.last_content_sha256 AS lastContentSha256,
          st.last_error_code AS lastErrorCode, snapshot.parser_version AS parserVersion
        FROM issuer_benefit_source_state st
        LEFT JOIN issuer_benefit_term_snapshots snapshot
          ON snapshot.source_id = st.source_id AND snapshot.content_sha256 = st.last_content_sha256
        WHERE st.source_id = ?`).get(sourceId);
      // A parser upgrade changes the source projection even when the issuer's
      // page bytes have not changed. Re-fetch that exact public source once so
      // the new parser can replace its old projection immediately; do not wait
      // for the normal weekly polling window. A failed recent fetch still
      // respects the bounded retry schedule.
      const parserProjectionOutdated = Boolean(state?.lastContentSha256) && state.lastErrorCode === null &&
        state.parserVersion !== ISSUER_BENEFIT_INTELLIGENCE_VERSION;
      if (state && state.nextAttemptAt > now && !parserProjectionOutdated) continue;
      return { principal, card, product, sourceId, url, discoveredFromUrl: candidate.discoveredFromUrl,
        catalogSource: candidate.catalogSource };
    }
  }
  return null;
}

function updateSourceState(db, source, { now, nextAttemptAt, success, contentSha256 = null, errorCode = null }) {
  db.prepare(`INSERT INTO issuer_benefit_source_state
    (source_id, issuer_id, product_id, source_url, discovered_from_url, last_attempt_at, last_success_at, next_attempt_at,
      last_content_sha256, last_error_code, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id) DO UPDATE SET
      discovered_from_url = COALESCE(issuer_benefit_source_state.discovered_from_url, excluded.discovered_from_url),
      last_attempt_at = excluded.last_attempt_at,
      last_success_at = COALESCE(excluded.last_success_at, issuer_benefit_source_state.last_success_at),
      next_attempt_at = excluded.next_attempt_at,
      last_content_sha256 = COALESCE(excluded.last_content_sha256, issuer_benefit_source_state.last_content_sha256),
      last_error_code = excluded.last_error_code,
      updated_at = excluded.updated_at`)
    .run(source.sourceId, source.issuerId, source.productId, source.url, source.discoveredFromUrl ?? null, now,
      success ? now : null, nextAttemptAt, contentSha256, errorCode, now);
}

function latestSnapshots(db, issuerId, productId) {
  const product = getCardCatalogProductById(productId);
  return db.prepare(`SELECT s.snapshot_id AS snapshotRef, s.source_id AS sourceId, s.source_url AS sourceUrl, s.content_sha256 AS contentSha256,
      s.captured_at AS capturedAt, st.last_success_at AS sourceLastCheckedAt, st.last_content_sha256 AS lastContentSha256,
      st.discovered_from_url AS discoveredFromUrl,
      s.source_as_of AS sourceAsOf, s.structured_terms_json AS termsJson
    FROM issuer_benefit_term_snapshots s JOIN issuer_benefit_source_state st ON st.source_id = s.source_id
    WHERE s.issuer_id = ? AND s.product_id = ?
    ORDER BY s.source_id, s.captured_at`).all(issuerId, productId)
    .filter((row) => product && isIssuerBenefitSourceProductRelevant(product, row.sourceUrl))
    .map((row) => {
      const terms = JSON.parse(row.termsJson);
      return { ...row, isCurrentSnapshot: row.lastContentSha256 === row.contentSha256,
        sourceAsOf: row.sourceAsOf ?? terms.source?.sourceAsOf ?? null };
    });
}

function compareSourceSnapshotRecency(left, right) {
  return Number(left.isCurrentSnapshot === true) - Number(right.isCurrentSnapshot === true) ||
    left.capturedAt.localeCompare(right.capturedAt) || left.snapshotRef.localeCompare(right.snapshotRef);
}

function latestSnapshotBySource(snapshots) {
  const bySource = new Map();
  for (const snapshot of snapshots) {
    const current = bySource.get(snapshot.sourceId);
    if (!current || compareSourceSnapshotRecency(snapshot, current) > 0) bySource.set(snapshot.sourceId, snapshot);
  }
  return bySource;
}

function majorAmountToMinor(value) {
  if (typeof value !== "string") return null;
  const match = /^(0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

function projectedWelcomeOfferCandidates(db, product, now) {
  const asOf = now.slice(0, 10);
  const bySource = latestSnapshotBySource(latestSnapshots(db, product.issuerId, product.id));
  const sources = [...bySource.values()].sort((left, right) => left.sourceId.localeCompare(right.sourceId)).map((snapshot) => {
    const checkedAt = snapshot.sourceLastCheckedAt ?? snapshot.capturedAt;
    const ageDays = Math.floor((Date.parse(now) - Date.parse(checkedAt)) / 86_400_000);
    const freshness = Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= 45 ? "fresh"
      : Number.isFinite(ageDays) && ageDays > 45 ? "stale" : "unknown";
    return { snapshot, checkedAt, freshness, editionFreshness: editionFreshness(snapshot.sourceAsOf, asOf) };
  });
  const grouped = new Map();
  for (const source of sources) {
    let structured;
    try { structured = JSON.parse(source.snapshot.termsJson); } catch { continue; }
    const offerField = structured?.cardRewardProgram?.terms?.acquisitionOffers;
    const candidates = Array.isArray(offerField?.candidates) ? offerField.candidates : [];
    for (const candidate of candidates) {
      if (candidate?.basis !== "issuer_welcome_offer_candidate" ||
          !["cash", "points", "miles", "certificate"].includes(candidate.rewardKind) || typeof candidate.rewardUnitLabel !== "string" ||
          !/^[1-9]\d{0,11}(?:\.\d{1,2})?$/.test(candidate.rewardValue ?? "")) continue;
      const rewardMinor = candidate.rewardKind === "cash" ? majorAmountToMinor(candidate.rewardValue) : null;
      const rewardUnits = candidate.rewardKind === "cash" ? null : Number(candidate.rewardValue);
      if ((candidate.rewardKind === "cash" && !rewardMinor) || (candidate.rewardKind !== "cash" &&
          (!Number.isSafeInteger(rewardUnits) || rewardUnits <= 0))) continue;
      const minimumSpendMinor = majorAmountToMinor(candidate.minimumSpend);
      const exactTerms = {
        rewardKind: candidate.rewardKind,
        rewardUnitLabel: candidate.rewardUnitLabel,
        rewardMinor,
        rewardUnits,
        minimumSpendMinor,
        windowMonths: Number.isSafeInteger(candidate.windowMonths) ? candidate.windowMonths : null,
        windowDays: Number.isSafeInteger(candidate.windowDays) ? candidate.windowDays : null,
        startsOn: typeof candidate.startsOn === "string" ? candidate.startsOn : null,
        endsOn: typeof candidate.endsOn === "string" ? candidate.endsOn : null,
        effectiveDateState: candidate.effectiveDateState === "observed_unconfirmed" ? "observed_unconfirmed" : "unknown",
      };
      const key = JSON.stringify(exactTerms);
      const row = grouped.get(key) ?? { ...exactTerms, sources: [] };
      const sourceEvidence = Array.isArray(candidate.evidence) ? candidate.evidence.find((item) => item?.sourceUrl === source.snapshot.sourceUrl) : null;
      row.sources.push({
        url: source.snapshot.sourceUrl,
        snapshotRef: source.snapshot.snapshotRef,
        capturedAt: source.snapshot.capturedAt,
        sourceAsOf: source.snapshot.sourceAsOf,
        freshness: source.freshness,
        editionFreshness: source.editionFreshness,
        evidenceQuote: typeof sourceEvidence?.quote === "string" ? sourceEvidence.quote : null,
        evidenceQuoteOmitted: sourceEvidence?.quoteOmitted === "long_numeric_identifier_guard" ? sourceEvidence.quoteOmitted : null,
      });
      grouped.set(key, row);
    }
  }
  const candidates = [...grouped.values()].map((candidate) => ({
    ...candidate,
    sources: candidate.sources.sort((left, right) => left.url.localeCompare(right.url)),
    corroboratingSourceCount: candidate.sources.length,
    applicability: { state: "unknown", reason: "Public product terms do not establish which personalized offer this account received or accepted." },
    currentness: candidate.effectiveDateState === "observed_unconfirmed"
      ? candidate.sources.some((source) => source.freshness === "fresh" && source.editionFreshness !== "stale")
        ? (candidate.startsOn && candidate.startsOn > asOf) || (candidate.endsOn && candidate.endsOn < asOf)
          ? "outside_explicit_source_dates" : "inside_explicit_source_dates"
        : "unknown_due_to_source_freshness"
      : "unknown_without_explicit_offer_dates",
  })).sort((left, right) => left.rewardKind.localeCompare(right.rewardKind)
    || (left.rewardMinor ?? Number.MAX_SAFE_INTEGER) - (right.rewardMinor ?? Number.MAX_SAFE_INTEGER)
    || (left.rewardUnits ?? Number.MAX_SAFE_INTEGER) - (right.rewardUnits ?? Number.MAX_SAFE_INTEGER)
    || (left.minimumSpendMinor ?? Number.MAX_SAFE_INTEGER) - (right.minimumSpendMinor ?? Number.MAX_SAFE_INTEGER)
    || (left.windowMonths ?? Number.MAX_SAFE_INTEGER) - (right.windowMonths ?? Number.MAX_SAFE_INTEGER)
    || (left.windowDays ?? Number.MAX_SAFE_INTEGER) - (right.windowDays ?? Number.MAX_SAFE_INTEGER)
    || (left.startsOn ?? "").localeCompare(right.startsOn ?? "")
    || (left.endsOn ?? "").localeCompare(right.endsOn ?? ""));
  const reconciliationState = candidates.length > 1 ? "multiple_public_candidates_unreconciled"
    : candidates.length === 1 ? "single_public_candidate_unconfirmed" : "no_public_candidate";
  return {
    version: 1,
    state: candidates.length ? "source_candidates_unconfirmed" : "no_public_offer_candidate",
    reconciliationState,
    applicability: "unknown",
    checkedSourceCount: sources.length,
    partialCoverage: true,
    candidates,
    sources: sources.map((source) => ({ url: source.snapshot.sourceUrl, snapshotRef: source.snapshot.snapshotRef,
      capturedAt: source.snapshot.capturedAt, sourceAsOf: source.snapshot.sourceAsOf, freshness: source.freshness,
      editionFreshness: source.editionFreshness })),
    reason: candidates.length
      ? "Official source offer candidates are not the cardholder's accepted offer. Verify account-specific terms and dates before tracking spend."
      : "No supported offer was extracted from the checked product sources. Personalized application offers may differ or be unavailable in public pages.",
  };
}

function issuerOfferReviewDraftCommand(walletRepository, principal, product, card, issuerOffers, now) {
  if (issuerOffers.state !== "source_candidates_unconfirmed" || issuerOffers.candidates.length === 0) return null;
  let existing;
  try { existing = walletRepository.listWalletRecords(principal, { recordType: "bonus_contract", limit: 500 }); }
  catch { return null; }
  const stableName = `issuer-acquisition-review\u0000${card.recordRef}\u0000${product.id}\u0000${getCardCatalogMetadata().version}`;
  const recordRef = uuidV5(WORKER_NAMESPACE, stableName);
  if (existing.some((record) => record.status === "active" && record.data?.accountRef === card.recordRef &&
      record.data?.offerType === "welcome" && (record.data?.ownerConfirmedTerms === true || record.recordRef !== recordRef))) return null;
  const validated = validateBonusContractData(recordRef, {
    title: `Official issuer welcome offer review · ${product.name}`,
    offerType: "welcome", rewardKind: "status", rewardValue: "Review issuer terms", currency: "USD",
    minimumSpend: null, startsOn: null, endsOn: null, accountRef: card.recordRef,
    sourceLabel: "Official issuer source candidates · account terms unknown", sourceEvidenceRef: null,
    sourceAsOf: null, ownerConfirmedTerms: false,
  }, now);
  const data = {
    ...validated, recordRef, id: recordRef,
    catalogHint: {
      kind: "issuer_acquisition_offer_review", source: "official issuer page", productId: product.id,
      catalogAsOf: null,
      windowMonths: issuerOffers.candidates.length === 1 ? issuerOffers.candidates[0].windowMonths : null,
      windowDays: issuerOffers.candidates.length === 1 ? issuerOffers.candidates[0].windowDays : null,
      description: issuerOffers.reason, officialProductUrl: null,
      ownerOfferVerified: false, issuerOnly: true, issuerOffers,
    },
  };
  return { recordRef, clientActionId: uuidV5(WORKER_NAMESPACE,
    `${recordRef}\u0000issuer-acquisition-review\u0000${sha256(JSON.stringify(data))}`), data };
}

function propagateToBonusDraft(db, walletRepository, principal, product, card, now) {
  const communityCommand = catalogBonusDraftCommand(card, now);
  const issuerOffers = projectedWelcomeOfferCandidates(db, product, now);
  const command = communityCommand ?? issuerOfferReviewDraftCommand(walletRepository, principal, product, card, issuerOffers, now);
  if (!command) return false;
  let contract = null;
  try { contract = walletRepository.readWalletRecord(principal, command.recordRef); } catch {}
  if (!contract) {
    const data = communityCommand
      ? { ...command.data, catalogHint: { ...command.data.catalogHint, issuerOffers } }
      : command.data;
    try {
      walletRepository.createWalletRecord(principal, {
        recordRef: command.recordRef, recordType: "bonus_contract", schemaVersion: 1, status: "active",
        data, clientActionId: command.clientActionId, now,
      });
      return true;
    } catch { return false; }
  }
  if (contract.recordType !== "bonus_contract" || contract.status !== "active" || contract.data?.ownerConfirmedTerms === true ||
      contract.data?.accountRef !== card.recordRef || contract.data?.catalogHint?.productId !== product.id ||
      (communityCommand && contract.data?.catalogHint?.kind !== "community_signup_bonus_reference") ||
      (!communityCommand && contract.data?.catalogHint?.kind !== "issuer_acquisition_offer_review")) return false;
  if (JSON.stringify(contract.data.catalogHint.issuerOffers ?? null) === JSON.stringify(issuerOffers)) return false;
  const data = { ...contract.data, catalogHint: { ...contract.data.catalogHint, issuerOffers } };
  const actionId = uuidV5(WORKER_NAMESPACE, `${contract.recordRef}\u0000issuer-welcome-offers\u0000${sha256(JSON.stringify(issuerOffers))}`);
  try {
    walletRepository.updateWalletRecord(principal, contract.recordRef, {
      expectedVersion: contract.version, clientActionId: actionId, data, status: contract.status, now,
    });
    return true;
  } catch { return false; }
}

function editionFreshness(sourceAsOf, asOf) {
  if (typeof sourceAsOf !== "string" || typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return "unknown";
  const targetTime = Date.parse(asOf + "T23:59:59.999Z");
  if (!Number.isFinite(targetTime) || new Date(targetTime).toISOString().slice(0, 10) !== asOf) return "unknown";
  let earliestSourceTime;
  let latestSourceTime;
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(sourceAsOf);
  const quarter = /^(\d{4})-Q([1-4])$/.exec(sourceAsOf);
  if (month) {
    const year = Number(month[1]);
    const monthNumber = Number(month[2]);
    earliestSourceTime = Date.UTC(year, monthNumber - 1, 1);
    latestSourceTime = Math.min(Date.UTC(year, monthNumber, 1) - 1, targetTime);
  } else if (quarter) {
    const year = Number(quarter[1]);
    const startMonth = (Number(quarter[2]) - 1) * 3;
    earliestSourceTime = Date.UTC(year, startMonth, 1);
    latestSourceTime = Math.min(Date.UTC(year, startMonth + 3, 1) - 1, targetTime);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(sourceAsOf)) {
    earliestSourceTime = Date.parse(sourceAsOf + "T00:00:00.000Z");
    latestSourceTime = earliestSourceTime;
    if (new Date(earliestSourceTime).toISOString().slice(0, 10) !== sourceAsOf) return "unknown";
  } else {
    return "unknown";
  }
  if (!Number.isFinite(earliestSourceTime) || !Number.isFinite(latestSourceTime) || latestSourceTime < earliestSourceTime) return "unknown";
  const maximumAgeDays = Math.floor((targetTime - earliestSourceTime) / 86_400_000);
  const minimumAgeDays = Math.floor((targetTime - latestSourceTime) / 86_400_000);
  if (minimumAgeDays > 45) return "stale";
  if (maximumAgeDays <= 45) return "fresh";
  return "unknown";
}

function mergeClauseField(entries, dated, asOf, allValues, allEvidence) {
  const bySource = new Map();
  for (const entry of entries) {
    const sourceId = entry.snapshot.sourceId;
    const group = bySource.get(sourceId) ?? [];
    group.push(entry);
    bySource.set(sourceId, group);
  }
  const values = [];
  const evidence = [];
  let disputed = false;
  let stale = false;
  for (const [sourceId, sourceEntries] of bySource) {
    const latestSnapshot = latestSnapshotBySource(sourceEntries.map((entry) => entry.snapshot)).get(sourceId);
    const latestEntries = sourceEntries.filter((entry) => entry.snapshot.snapshotRef === latestSnapshot.snapshotRef);
    if (latestEntries.every((entry) => entry.field?.state === "unknown")) continue;
    if (latestEntries.some((entry) => editionFreshness(entry.snapshot.sourceAsOf, asOf) === "stale")) {
      stale = true;
      continue;
    }
    const checkedAt = latestEntries.reduce((latest, entry) => {
      const candidate = entry.snapshot.lastCheckedAt ?? entry.snapshot.capturedAt;
      return candidate > latest ? candidate : latest;
    }, "");
    const checked = Date.parse(checkedAt);
    const target = Date.parse(asOf + "T23:59:59.999Z");
    const ageDays = Math.floor((target - checked) / 86_400_000);
    const fresh = Number.isFinite(checked) && ageDays >= 0 && ageDays <= 45;
    const datedVersions = dated.filter((version) => version.provenance.sourceId === sourceId);
    const latestHasExplicitDates = latestEntries.some((entry) =>
      typeof entry.candidate.terms.effectiveFrom?.value === "string" || typeof entry.candidate.terms.effectiveTo?.value === "string");

    if (!fresh) {
      if (sourceEntries.some((entry) => entry.field?.state !== "unknown")) stale = true;
      continue;
    }
    if (latestHasExplicitDates && datedVersions.length > 0) {
      const resolved = resolveIssuerBenefitField(datedVersions, asOf);
      if (resolved.state === "disputed") { disputed = true; continue; }
      if (resolved.state === "stale") { stale = true; continue; }
      if (resolved.state !== "observed_unconfirmed" && resolved.state !== "confirmed") continue;
      const active = datedVersions.find((version) => (!version.effectiveFrom || version.effectiveFrom <= asOf) &&
        (!version.effectiveTo || version.effectiveTo >= asOf));
      if (!active) continue;
      const activeEntry = sourceEntries.find((entry) => entry.snapshot.snapshotRef === active.id);
      for (const value of Array.isArray(resolved.value) ? resolved.value : [resolved.value]) {
        if (typeof value === "string" && !values.includes(value)) values.push(value);
      }
      for (const item of activeEntry?.field?.evidence ?? []) {
        if (hasSafeSourceEvidence(item)) {
          const attributed = sourcedEvidence(item, activeEntry.snapshot);
          if (!evidence.some((known) => evidenceKey(known) === evidenceKey(attributed))) evidence.push(attributed);
        }
      }
      continue;
    }

    for (const entry of latestEntries) {
      for (const value of Array.isArray(entry.field?.value) ? entry.field.value : []) {
        if (typeof value === "string" && !values.includes(value)) values.push(value);
      }
      for (const item of entry.field?.evidence ?? []) {
        if (hasSafeSourceEvidence(item)) {
          const attributed = sourcedEvidence(item, entry.snapshot);
          if (!evidence.some((known) => evidenceKey(known) === evidenceKey(attributed))) evidence.push(attributed);
        }
      }
    }
  }
  if (disputed) return { state: "disputed", value: null, candidates: allValues, evidence: allEvidence.slice(0, 10), reason: "Overlapping explicitly effective official clauses conflict." };
  if (values.length > 0) return { state: "observed_unconfirmed", value: values, candidates: allValues, evidence: evidence.slice(0, 10), reason: "Only current and recently checked official clauses are selected; explicit source date ranges must cover this day. Personal applicability remains unverified." };
  if (stale) return { state: "stale", value: null, candidates: allValues, evidence: allEvidence.slice(0, 10), reason: "The latest successful official-source check is outside the freshness window; historic clauses remain candidates only." };
  return { state: "unknown", value: null, candidates: allValues, evidence: allEvidence.slice(0, 10), reason: "No current fresh official-source clause was found." };
}

function reconcileAmountScheduleCandidateSources(candidates) {
  const groups = new Map();
  for (const candidate of candidates) {
    const { sourceUrl, snapshotRef, supportingSources: _supportingSources, cadence: _cadence, scope: _scope, ...term } = candidate;
    const key = JSON.stringify(term);
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }

  const output = [];
  for (const group of groups.values()) {
    if (group.length < 2) {
      output.push(...group);
      continue;
    }
    const explicitProfiles = new Set(group
      .filter((item) => typeof item.cadence === "string" || typeof item.scope === "string")
      .map((item) => JSON.stringify([item.cadence ?? null, item.scope ?? null])));
    if (explicitProfiles.size > 1) {
      output.push(...group);
      continue;
    }
    const cadences = [...new Set(group.map((item) => item.cadence).filter((item) => typeof item === "string"))];
    const scopes = [...new Set(group.map((item) => item.scope).filter((item) => typeof item === "string"))];
    if (cadences.length > 1 || scopes.length > 1) {
      output.push(...group);
      continue;
    }

    const specificity = (item) => Number(typeof item.cadence === "string") + Number(typeof item.scope === "string");
    const ranked = [...group].sort((a, b) => specificity(b) - specificity(a) ||
      String(a.snapshotRef ?? "").localeCompare(String(b.snapshotRef ?? "")) ||
      String(a.sourceUrl ?? "").localeCompare(String(b.sourceUrl ?? "")));
    const primary = ranked[0];
    const sourceMap = new Map();
    for (const item of group) {
      for (const source of [
      ...(Array.isArray(item.supportingSources) ? item.supportingSources : []),
      ...(typeof item.sourceUrl === "string" && typeof item.snapshotRef === "string"
        ? [{ sourceUrl: item.sourceUrl, snapshotRef: item.snapshotRef }] : []),
      ]) {
        if (typeof source?.sourceUrl !== "string" || typeof source?.snapshotRef !== "string") continue;
        sourceMap.set(source.snapshotRef + "\u0000" + source.sourceUrl, source);
      }
    }
    const supportingSources = [...sourceMap.values()].sort((a, b) =>
      a.snapshotRef.localeCompare(b.snapshotRef) || a.sourceUrl.localeCompare(b.sourceUrl));
    output.push({
      ...primary,
      ...(cadences.length === 1 ? { cadence: cadences[0] } : {}),
      ...(scopes.length === 1 ? { scope: scopes[0] } : {}),
      supportingSources,
    });
  }
  return output;
}

function mergeField(entries, fieldName, asOf) {
  if (fieldName === "sourceClauses") {
    const candidates = [];
    const evidence = [];
    for (const entry of entries) {
      for (const candidate of entry.field?.candidates ?? []) {
        if (typeof candidate === "string" && !candidates.includes(candidate)) candidates.push(candidate);
      }
      for (const item of entry.field?.evidence ?? []) {
        if (!hasSafeSourceEvidence(item)) continue;
        const attributed = sourcedEvidence(item, entry.snapshot);
        if (!evidence.some((existing) => evidenceKey(existing) === evidenceKey(attributed))) evidence.push(attributed);
      }
    }
    return { state: "unknown", value: null, candidates, evidence: evidence.slice(0, 10),
      reason: "Exact passages are retained for source review; they are not reconciled or used as calculated terms." };
  }
  const values = [];
  const evidence = [];
  let disputed = false;
  const dated = [];
  let hasUndated = false;
  const latestBySource = new Map();
  for (const entry of entries) {
    const sourceId = entry.snapshot.sourceId;
    const known = latestBySource.get(sourceId);
    if (!known || compareSourceSnapshotRecency(entry.snapshot, known.snapshot) > 0) latestBySource.set(sourceId, {
      snapshot: entry.snapshot, entries: [entry],
    });
    else if (known.snapshot.snapshotRef === entry.snapshot.snapshotRef) known.entries.push(entry);
  }
  const usableSources = new Set([...latestBySource].filter(([, latest]) =>
    latest.entries.some((entry) => entry.field?.state !== "unknown") &&
    !latest.entries.some((entry) => editionFreshness(entry.snapshot.sourceAsOf, asOf) === "stale"))
    .map(([sourceId]) => sourceId));
  const staleEditionSources = new Set([...latestBySource].filter(([, latest]) =>
    latest.entries.some((entry) => entry.field?.state !== "unknown") &&
    latest.entries.some((entry) => editionFreshness(entry.snapshot.sourceAsOf, asOf) === "stale"))
    .map(([sourceId]) => sourceId));
  const latestSnapshotRefs = new Map([...latestBySource].map(([sourceId, latest]) =>
    [sourceId, latest.snapshot.snapshotRef]));
  const currentValues = [];
  const currentEvidence = [];
  for (const entry of entries) {
    const field = entry.field;
    if (!field || field.state === "unknown") continue;
    const isCurrentSnapshot = latestSnapshotRefs.get(entry.snapshot.sourceId) === entry.snapshot.snapshotRef;
    if (field.state === "disputed" && isCurrentSnapshot) disputed = true;
    const entryEditionFreshness = editionFreshness(entry.snapshot.sourceAsOf, asOf);
    const effectiveFrom = entry.candidate.terms.effectiveFrom?.state === "observed_unconfirmed"
      ? entry.candidate.terms.effectiveFrom.value : null;
    const effectiveTo = entry.candidate.terms.effectiveTo?.state === "observed_unconfirmed"
      ? entry.candidate.terms.effectiveTo.value : null;
    if (isCurrentSnapshot && entryEditionFreshness !== "stale" && (typeof effectiveFrom === "string" || typeof effectiveTo === "string")) {
      const lastCheckedAt = entry.snapshot.lastCheckedAt ?? entry.snapshot.capturedAt;
      const version = { id: entry.snapshot.snapshotRef, effectiveFrom: typeof effectiveFrom === "string" ? effectiveFrom : null,
        effectiveTo: typeof effectiveTo === "string" ? effectiveTo : null, status: "confirmed", value: field.value, field,
        capturedAt: lastCheckedAt, provenance: { sourceId: entry.snapshot.sourceId, evidenceRef: entry.snapshot.snapshotRef,
        capturedAt: lastCheckedAt, asOf: lastCheckedAt.slice(0, 10), policyVersion: ISSUER_BENEFIT_INTELLIGENCE_VERSION } };
      const duplicateIndex = dated.findIndex((candidate) => candidate.provenance.sourceId === version.provenance.sourceId &&
        candidate.effectiveFrom === version.effectiveFrom && candidate.effectiveTo === version.effectiveTo &&
        JSON.stringify(candidate.value) === JSON.stringify(version.value));
      if (duplicateIndex < 0) dated.push(version);
      else if (dated[duplicateIndex].capturedAt < version.capturedAt) dated[duplicateIndex] = version;
    } else if (isCurrentSnapshot && entryEditionFreshness !== "stale") hasUndated = true;
    for (const candidate of Array.isArray(field.candidates) ? field.candidates : []) {
      const expanded = CLAUSE_FIELDS.has(fieldName) && Array.isArray(candidate) ? candidate : [candidate];
      for (const value of expanded) {
        if (typeof value !== "string") continue;
        if (!values.includes(value)) values.push(value);
        if (isCurrentSnapshot && entryEditionFreshness !== "stale" && !currentValues.includes(value)) currentValues.push(value);
      }
    }
    for (const item of Array.isArray(field.evidence) ? field.evidence : []) {
      if (!hasSafeSourceEvidence(item)) continue;
      const attributed = sourcedEvidence(item, entry.snapshot);
      if (!evidence.some((existing) => evidenceKey(existing) === evidenceKey(attributed))) evidence.push(attributed);
      if (isCurrentSnapshot && entryEditionFreshness !== "stale" &&
          !currentEvidence.some((existing) => evidenceKey(existing) === evidenceKey(attributed))) currentEvidence.push(attributed);
    }
  }
  if (CLAUSE_FIELDS.has(fieldName)) {
    const currentEntries = entries.filter((entry) => usableSources.has(entry.snapshot.sourceId) ||
      staleEditionSources.has(entry.snapshot.sourceId));
    return mergeClauseField(currentEntries, dated, asOf, values, evidence);
  }
  if (fieldName === "amountSchedule" || fieldName === "rewardRate" || fieldName === "rewardUnits" || fieldName === "discountRate" || fieldName === "benefitUnits" || fieldName === "coverageLimits" || fieldName === "deductibles") {
    const allCandidates = entries.flatMap((entry) => {
      const raw = Array.isArray(entry.field?.candidates) ? entry.field.candidates
        : Array.isArray(entry.field?.value) ? entry.field.value : [];
      const effectiveFrom = entry.candidate.terms.effectiveFrom?.state === "observed_unconfirmed" &&
        typeof entry.candidate.terms.effectiveFrom.value === "string"
        ? entry.candidate.terms.effectiveFrom.value : null;
      const effectiveTo = entry.candidate.terms.effectiveTo?.state === "observed_unconfirmed" &&
        typeof entry.candidate.terms.effectiveTo.value === "string"
        ? entry.candidate.terms.effectiveTo.value : null;
      return raw.filter((item) => item && typeof item === "object").map((item) => ({
        ...item, sourceUrl: entry.snapshot.sourceUrl,
        snapshotRef: entry.snapshot.snapshotRef,
        ...(!item.effectiveFrom && effectiveFrom ? { effectiveFrom } : {}),
        ...(!item.effectiveTo && effectiveTo ? { effectiveTo } : {}),
      }));
    });
    const versionsBySource = new Map();
    let sourceDisputed = false;
    let sawStaleVersion = false;
    for (const version of dated) {
      const sourceId = version.provenance.sourceId;
      const list = versionsBySource.get(sourceId) ?? [];
      list.push(version);
      versionsBySource.set(sourceId, list);
    }

    const current = [];
    for (const [sourceId, versions] of versionsBySource) {
      const result = resolveIssuerBenefitField(versions, asOf);
      if (result.state === "disputed") sourceDisputed = true;
      if (result.state === "stale") sawStaleVersion = true;
      if (result.state !== "observed_unconfirmed" || !Array.isArray(result.value)) continue;
      for (const item of result.value) if (item && typeof item === "object") current.push({ ...item, sourceId });
    }

    const byCadence = new Map();
    for (const item of current) {
      const key = fieldName === "amountSchedule"
        ? item.kind + "\u0000" + (item.cadence ?? "unknown") + "\u0000" + String(item.scope ?? "unknown").toLocaleLowerCase("en-US")
        : fieldName === "rewardRate" || fieldName === "rewardUnits"
          ? item.basis + "\u0000" + item.unit + "\u0000" + (item.cadence ?? "unknown") + "\u0000" + String(item.scope ?? "unknown").toLocaleLowerCase("en-US")
          : fieldName === "discountRate"
            ? item.basis + "\u0000" + String(item.scope ?? "unknown").toLocaleLowerCase("en-US")
            : fieldName === "benefitUnits"
              ? item.unit + "\u0000" + String(item.scope ?? "unknown").toLocaleLowerCase("en-US")
          : String(item.scope ?? "unknown").toLocaleLowerCase("en-US");
      const sources = byCadence.get(key) ?? new Map();
      const sourceValues = sources.get(item.sourceId) ?? [];
      sourceValues.push(item);
      sources.set(item.sourceId, sourceValues);
      byCadence.set(key, sources);
    }
    let hasConflict = false;
    if (fieldName === "amountSchedule") {
      for (let left = 0; left < current.length; left += 1) {
        for (let right = left + 1; right < current.length; right += 1) {
          const a = current[left];
          const b = current[right];
          const aScope = typeof a.scope === "string" ? a.scope.trim().toLocaleLowerCase("en-US") : "";
          const bScope = typeof b.scope === "string" ? b.scope.trim().toLocaleLowerCase("en-US") : "";
          const comparableScope = !aScope || !bScope || aScope === bScope;
          if (!a.alternative && !b.alternative && a.kind === b.kind && a.currency === b.currency &&
              a.cadence === b.cadence && comparableScope && a.amountMinor !== b.amountMinor) hasConflict = true;
        }
      }
    }
    for (const sourceGroups of byCadence.values()) {
      const canonicalSets = [];
      for (const sourceItems of sourceGroups.values()) {
        const measures = new Set(sourceItems.map((item) => fieldName === "rewardRate"
          ? item.basis === "percent_of_purchase" ? `percent:${item.percentBps}` : `units:${item.rewardUnits}/${item.spendMinor}`
          : fieldName === "rewardUnits" ? `award:${item.rewardUnits}`
          : fieldName === "discountRate" ? `discount:${item.percentBps}`
          : fieldName === "benefitUnits" ? `quantity:${item.quantity}`
          : String(item.amountMinor)));
        if (measures.size > 1 && !sourceItems.every((item) => item.alternative === true)) hasConflict = true;
        canonicalSets.push([...measures].sort().join(","));
      }
      if (canonicalSets.length > 1 && canonicalSets.some((value) => value !== canonicalSets[0])) hasConflict = true;
    }
    const safeCurrent = current.map(({ sourceId: _sourceId, ...item }) => item);
    const safeCandidates = fieldName === "amountSchedule"
      ? reconcileAmountScheduleCandidateSources(allCandidates)
      : allCandidates;
    const sawStaleEdition = entries.some((entry) => entry.field?.state !== "unknown" &&
      editionFreshness(entry.snapshot.sourceAsOf, asOf) === "stale");
    if (sourceDisputed || hasConflict) {
      return { state: "disputed", value: null, candidates: safeCandidates, evidence: evidence.slice(0, 10), reason: "Currently effective official source schedules overlap or disagree for the same unit, cadence, and source scope." };
    }
    if (safeCurrent.length === 0) {
      return sawStaleEdition
        ? { state: "stale", value: null, candidates: safeCandidates, evidence: evidence.slice(0, 10), reason: "The latest issuer guide edition is outside the source-edition freshness window; historical schedules remain candidates only." }
        : sawStaleVersion
        ? { state: "stale", value: null, candidates: safeCandidates, evidence: evidence.slice(0, 10), reason: "The explicitly effective source schedule is outside the source freshness window." }
        : { state: "unknown", value: null, candidates: safeCandidates, evidence: evidence.slice(0, 10), reason: safeCandidates.length
          ? "Source passages were found, but no explicitly effective schedule covers this date."
          : "No source-stated schedule was found." };
    }
    const uniqueCurrent = safeCurrent.filter((item, index, all) => all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(item)) === index);
    return { state: "observed_unconfirmed", value: uniqueCurrent, candidates: safeCandidates, evidence: evidence.slice(0, 10),
      reason: "Only explicitly effective fresh source schedules are selected; historic and undated passages remain candidates and account applicability remains unverified." };
  }
  if (dated.length > 0 && !hasUndated) {
    const sourceIds = [...new Set(entries.map((entry) => entry.snapshot.sourceId))];
    const resolved = [];
    for (const sourceId of sourceIds) {
      const sourceVersions = dated.filter((version) => version.provenance.sourceId === sourceId);
      const result = resolveIssuerBenefitField(sourceVersions, asOf);
      if (result.state === "disputed") return { state: "disputed", value: null, candidates: values, evidence: evidence.slice(0, 10), reason: result.reason };
      if (result.state === "observed_unconfirmed" || result.state === "confirmed") resolved.push(result.value);
      if (result.state === "stale") return { state: "stale", value: null, candidates: values, evidence: evidence.slice(0, 10), reason: result.reason };
    }
    const effectiveValues = [...new Set(resolved.flatMap((value) => Array.isArray(value) ? value : [value]).filter((value) => typeof value === "string"))];
    if (effectiveValues.length > 1) return { state: "disputed", value: null, candidates: effectiveValues, evidence: evidence.slice(0, 10), reason: "Effective official source versions disagree for this date." };
    if (effectiveValues.length === 1) return { state: "observed_unconfirmed", value: effectiveValues[0], candidates: effectiveValues, evidence: evidence.slice(0, 10), reason: "Explicitly effective source candidate only; account-specific terms are unverified." };
    return { state: "unknown", value: null, candidates: values, evidence: evidence.slice(0, 10), reason: "No explicitly effective source version covers this date." };
  }
  if (!hasUndated && dated.length === 0 && values.length > 0) {
    return staleEditionSources.size > 0
      ? { state: "stale", value: null, candidates: values, evidence: evidence.slice(0, 10), reason: "The latest issuer guide edition is outside the source-edition freshness window; historical values remain candidates only." }
      : { state: "unknown", value: null, candidates: values, evidence: evidence.slice(0, 10),
        reason: "Source passages remain historical candidates, but no current effective term covers this date." };
  }
  return currentValues.length === 0
    ? staleEditionSources.size > 0
      ? { state: "stale", value: null, candidates: values, evidence: evidence.slice(0, 10), reason: "The latest issuer guide edition is outside the source-edition freshness window; historical values remain candidates only." }
      : { state: "unknown", value: null, candidates: values, evidence: evidence.slice(0, 10), reason: "No current official-source value was found." }
    : disputed || currentValues.length > 1
      ? { state: "disputed", value: null, candidates: values, evidence: currentEvidence.slice(0, 10), reason: "Official source passages conflict; review is required." }
      : { state: "observed_unconfirmed", value: currentValues[0], candidates: values, evidence: currentEvidence.slice(0, 10), reason: "Official-source candidate only; account-specific eligibility and terms are unverified." };
}

function mergedBenefitTerms(db, product, benefitId, now) {
  const snapshots = latestSnapshots(db, product.issuerId, product.id).map((row) => ({
    snapshotRef: row.snapshotRef, sourceId: row.sourceId, sourceUrl: row.sourceUrl, contentSha256: row.contentSha256,
    discoveredFromUrl: row.discoveredFromUrl, capturedAt: row.capturedAt,
    isCurrentSnapshot: row.isCurrentSnapshot,
    lastCheckedAt: row.lastContentSha256 === row.contentSha256 ? row.sourceLastCheckedAt : row.capturedAt,
    sourceAsOf: row.sourceAsOf, terms: JSON.parse(row.termsJson),
  }));
  const termEntries = snapshots.map((snapshot) => {
    const candidate = snapshot.terms.candidates.find((item) => item.benefitId === benefitId);
    return { snapshot, candidate: candidate ?? {
      benefitId, matchedPassageCount: 0, terms: Object.fromEntries(TERM_FIELDS.map((field) => [field, {
        state: "unknown", value: null, candidates: [], evidence: [], reason: "No current matched passage exists in this source snapshot.",
      }])),
    } };
  });
  const matching = termEntries.filter(({ candidate }) => candidate.matchedPassageCount > 0);
  const sourcesById = latestSnapshotBySource(snapshots);
  const terms = Object.fromEntries(TERM_FIELDS.map((field) => [field,
    mergeField(termEntries.map(({ snapshot, candidate }) => ({ snapshot, candidate, field: candidate.terms[field] })), field, now.slice(0, 10))]));
  for (const field of Object.values(terms)) {
    field.evidence = field.evidence.map((item) => {
      const snapshot = snapshots.find((candidate) => candidate.sourceUrl === item.sourceUrl &&
        candidate.contentSha256 === item.contentSha256);
      const { contentSha256: _contentSha256, ...safeEvidence } = item;
      return { ...safeEvidence, snapshotRef: snapshot?.snapshotRef ?? null };
    });
  }
  const latestSources = [...sourcesById.values()].sort((left, right) => left.sourceId.localeCompare(right.sourceId));
  const latestCapturedAt = latestSources.reduce((latest, item) => item.capturedAt > latest ? item.capturedAt : latest, "");
  const latestCheckedAt = latestSources.reduce((latest, item) => item.lastCheckedAt > latest ? item.lastCheckedAt : latest, "");
  const latestMatches = latestSources.filter((snapshot) => {
    const candidate = snapshot.terms.candidates.find((item) => item.benefitId === benefitId);
    return candidate?.matchedPassageCount > 0;
  });
  const matchedSourceIds = new Set(latestMatches.map((snapshot) => snapshot.sourceId));
  const catalogSourceUrls = issuerBenefitSourceCandidates(product);
  const sourceRows = db.prepare(`SELECT source_url AS url, discovered_from_url AS discoveredFromUrl FROM issuer_benefit_source_state
    WHERE issuer_id = ? AND product_id = ?`).all(product.issuerId, product.id);
  const discoveredSourceUrls = sourceRows.filter((row) => row.discoveredFromUrl &&
    isIssuerBenefitSourceProductRelevant(product, row.url)).map((row) => row.url);
  const excludedUnrelatedSourceCount = sourceRows.filter((row) =>
    !isIssuerBenefitSourceProductRelevant(product, row.url)).length;
  const age = (checkedAt) => Math.floor((Date.parse(now) - Date.parse(checkedAt)) / 86_400_000);
  return {
    version: ISSUER_BENEFIT_INTELLIGENCE_VERSION,
    state: latestMatches.length ? "source_candidates_unconfirmed" : "no_source_match",
    capturedAt: latestCapturedAt || now,
    lastCheckedAt: latestCheckedAt || latestCapturedAt || now,
    sourceAsOf: null,
    explicitEffectiveDatesOnly: true,
    applicability: { state: "unknown", value: null, reason: "Public terms do not establish this cardholder's account-specific eligibility." },
    sources: latestSources.map((snapshot) => ({
      url: snapshot.sourceUrl, snapshotRef: snapshot.snapshotRef, capturedAt: snapshot.capturedAt,
      discoveredFromUrl: snapshot.discoveredFromUrl ?? null,
      sourceAsOf: snapshot.sourceAsOf, mediaType: snapshot.terms.source.mediaType ?? null,
      sourceAsOfPrecision: snapshot.terms.source.sourceAsOfPrecision ?? null,
      sourceAsOfEvidence: (snapshot.terms.source.sourceAsOfEvidence ?? []).map(({ contentSha256: _hash, ...evidence }) => ({
        ...evidence, snapshotRef: snapshot.snapshotRef,
      })),
      sourceEffectiveFrom: snapshot.terms.source.sourceEffectiveFrom ?? null,
      sourceEffectiveFromEvidence: (snapshot.terms.source.sourceEffectiveFromEvidence ?? []).map(({ contentSha256: _hash, ...evidence }) => ({
        ...evidence, snapshotRef: snapshot.snapshotRef,
      })),
      matchedBenefit: matchedSourceIds.has(snapshot.sourceId),
      freshness: age(snapshot.lastCheckedAt) >= 0 && age(snapshot.lastCheckedAt) <= 45 ? "fresh" : "stale",
      editionFreshness: editionFreshness(snapshot.sourceAsOf, now.slice(0, 10)),
    })),
    terms,
    coverage: {
      status: "partial", matchedSourceCount: latestMatches.length, checkedSourceCount: sourcesById.size,
      totalKnownBenefitSources: new Set([...catalogSourceUrls, ...discoveredSourceUrls]).size,
      excludedUnrelatedSourceCount,
      note: "Source acquisition is allowlisted and partial. Catalog and issuer pages do not prove account coverage.",
    },
  };
}

function propagateToBenefitDrafts(db, walletRepository, principal, product, cardRef, now) {
  const rows = db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_type = 'benefit' AND status = 'active'
    ORDER BY record_ref`).all(principal.householdId, principal.userId);
  let updated = 0;
  for (const row of rows) {
    let benefit;
    try { benefit = walletRepository.readWalletRecord(principal, row.recordRef); } catch { continue; }
    const data = benefit?.data;
    const hint = data?.catalogHint;
    if (benefit?.recordType !== "benefit" || !data || data.accountId !== cardRef ||
        !hint || hint.version !== product.catalogSourceId || hint.productId !== product.id ||
        typeof hint.benefitId !== "string") continue;
    const issuerTerms = mergedBenefitTerms(db, product, hint.benefitId, now);
    const { lastCheckedAt: _lastCheckedAt, ...storedIssuerTerms } = issuerTerms;
    const review = issuerBenefitReviewObligation({
      benefitRef: row.recordRef, benefit: data, previousTerms: hint.issuerTerms ?? null, currentTerms: storedIssuerTerms, now,
    });
    const openReview = review && db.prepare(`SELECT 1 FROM actions WHERE subject_ref = ? AND kind = ?
      AND state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner', 'blocked') LIMIT 1`)
      .get(row.recordRef, review.kind);
    if (review && !openReview && !db.prepare("SELECT 1 FROM actions WHERE obligation_key = ? AND subject_ref = ?")
      .get(review.obligationKey, row.recordRef)) {
      createAction(db, principal, {
        subjectRef: row.recordRef, obligationKey: review.obligationKey, kind: review.kind,
        label: "Issuer benefit evidence needs review", priority: 2, now,
      });
    }
    if (JSON.stringify(hint.issuerTerms ?? null) === JSON.stringify(storedIssuerTerms)) continue;
    const nextData = { ...data, catalogHint: { ...hint, issuerTerms: storedIssuerTerms } };
    const revisionHash = sha256(JSON.stringify(storedIssuerTerms));
    const actionId = uuidV5(WORKER_NAMESPACE, row.recordRef + "\u0000" + revisionHash);
    try {
      walletRepository.updateWalletRecord(principal, row.recordRef, {
        expectedVersion: benefit.version, clientActionId: actionId, data: nextData, status: benefit.status, now,
      });
      updated += 1;
    } catch { /* Owner edits win; a later tick reloads before retrying. */ }
  }
  return updated;
}

function propagateToProductAccounts(db, walletRepository, product, now) {
  const catalogVersion = getCardCatalogMetadata().version;
  let propagatedCount = 0;
  let bonusPropagatedCount = 0;
  for (const row of sourceRows(db)) {
    let principal;
    let card;
    try {
      principal = resolvePrincipal(db, { householdId: row.householdId, userId: row.ownerId });
      card = walletRepository.readWalletRecord(principal, row.recordRef);
    } catch { continue; }
    if (!card || card.recordType !== "card_account" || card.status !== "active" ||
        !["active", "discovered"].includes(card.data.lifecycle) ||
        card.data.catalogSnapshotVersion !== catalogVersion || card.data.catalogProductId !== product.id) continue;
    propagatedCount += propagateToBenefitDrafts(db, walletRepository, principal, product, card.recordRef, now);
    if (propagateToBonusDraft(db, walletRepository, principal, product, card, now)) bonusPropagatedCount += 1;
  }
  return { propagatedCount, bonusPropagatedCount };
}

function failureCode(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  if (message === "issuer_text_empty") return "issuer_source_text_empty";
  if (message === "issuer_text_size_invalid" || message === "issuer_text_too_large" || message === "issuer_document_too_large") {
    return "issuer_source_text_size_invalid";
  }
  return /^issuer_source_[a-z_]+$/.test(message) ? message : "issuer_source_fetch_failed";
}

export function createIssuerBenefitIntelligenceWorker(db, { walletRepository, fetchImpl = globalThis.fetch } = {}) {
  if (!db?.prepare || typeof walletRepository?.readWalletRecord !== "function" ||
      typeof walletRepository?.updateWalletRecord !== "function" || typeof fetchImpl !== "function") {
    throw new TypeError("issuer_benefit_worker_dependencies_invalid");
  }
  return Object.freeze({
    async runOneTick({ now = new Date().toISOString() } = {}) {
      timestamp(now);
      const preparation = prepareOneCardBenefitCatalog(db, walletRepository, now);
      if (preparation.attempted) return { ...preparation, kind: "catalog_benefit_preparation" };
      const due = getDueSource(db, walletRepository, now);
      if (!due) return { attempted: false, reason: "no_due_private_catalog_card" };
      const source = { sourceId: due.sourceId, issuerId: due.product.issuerId, productId: due.product.id, url: due.url,
        discoveredFromUrl: due.discoveredFromUrl };
      try {
        const document = await fetchPublicDocument(fetchImpl, due.url, due.product.issuerId, due.product);
        if (!isIssuerBenefitSourceProductRelevant(due.product, document.finalUrl)) {
          throw new Error("issuer_source_product_mismatch");
        }
        const contentSha256 = sha256(document.bytes);
        const intelligence = extractIssuerBenefitIntelligence({
          sourceText: document.text, sourceUrl: document.finalUrl, issuerId: due.product.issuerId,
          productId: due.product.id, benefits: due.product.benefits, rewards: due.product.rewards, capturedAt: now, contentSha256,
          discoveredFromUrl: due.discoveredFromUrl, mediaType: document.mediaType,
        });
        const snapshotId = uuidV5(WORKER_NAMESPACE, source.sourceId + "\u0000" + contentSha256);
        const prior = db.prepare(`SELECT parser_version AS parserVersion, structured_terms_json AS structuredTermsJson
          FROM issuer_benefit_term_snapshots WHERE source_id = ? AND content_sha256 = ?`).get(source.sourceId, contentSha256);
        const structuredTermsJson = JSON.stringify(intelligence);
        const changed = !prior || prior.parserVersion !== intelligence.version;
        let discoveredCount = 0;
        const persist = db.transaction(() => {
          updateSourceState(db, source, {
            now, nextAttemptAt: plusMilliseconds(now, SUCCESS_REFRESH_MS), success: true, contentSha256, errorCode: null,
          });
          db.prepare(`INSERT INTO issuer_benefit_term_snapshots
          (snapshot_id, source_id, issuer_id, product_id, source_url, content_sha256, captured_at,
            source_as_of, parser_version, structured_terms_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(source_id, content_sha256) DO UPDATE SET
            source_as_of = excluded.source_as_of,
            parser_version = excluded.parser_version,
            structured_terms_json = excluded.structured_terms_json
          WHERE issuer_benefit_term_snapshots.parser_version <> excluded.parser_version`)
            .run(snapshotId, source.sourceId, source.issuerId, source.productId, document.finalUrl, contentSha256,
            now, ["month", "quarter"].includes(intelligence.source.sourceAsOfPrecision) ? null : intelligence.source.sourceAsOf,
            intelligence.version, structuredTermsJson);
          const linkedTermCandidates = due.catalogSource && !due.discoveredFromUrl ? document.linkedTermCandidates ?? [] : [];
          if (linkedTermCandidates.length > 0) {
            let knownCount = db.prepare(`SELECT COUNT(*) AS count FROM issuer_benefit_source_state
              WHERE issuer_id = ? AND product_id = ? AND discovered_from_url IS NOT NULL`)
              .get(source.issuerId, source.productId).count;
            const insertDiscovered = db.prepare(`INSERT OR IGNORE INTO issuer_benefit_source_state
              (source_id, issuer_id, product_id, source_url, discovered_from_url, last_attempt_at, last_success_at,
                next_attempt_at, last_content_sha256, last_error_code, updated_at)
              VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, ?)`);
            for (const linked of linkedTermCandidates) {
              if (knownCount >= MAX_DISCOVERED_ISSUER_TERM_SOURCES) break;
              const linkedSourceId = safeSourceId(source.issuerId, source.productId, linked.url);
              const inserted = insertDiscovered.run(linkedSourceId, source.issuerId, source.productId,
                linked.url, document.finalUrl, now, now);
              if (inserted.changes > 0) {
                knownCount += 1;
                discoveredCount += 1;
              }
            }
          }
        });
        persist.immediate();
        const propagated = propagateToProductAccounts(db, walletRepository, due.product, now);
        return {
          attempted: true, success: true, changed, snapshotId,
          matchedBenefits: intelligence.coverage.matchedBenefits,
          totalBenefits: intelligence.coverage.totalCatalogBenefits,
          propagatedCount: propagated.propagatedCount, bonusPropagatedCount: propagated.bonusPropagatedCount,
          discoveredSourceCount: discoveredCount, coverage: "partial",
        };
      } catch (error) {
        const code = failureCode(error);
        updateSourceState(db, source, {
          now, nextAttemptAt: plusMilliseconds(now, FAILURE_RETRY_MS), success: false, errorCode: code,
        });
        try { propagateToProductAccounts(db, walletRepository, due.product, now); }
        catch {
          return { attempted: true, success: false, errorCode: code, projectionErrorCode: "issuer_term_projection_failed" };
        }
        return { attempted: true, success: false, errorCode: code };
      }
    },
  });
}
