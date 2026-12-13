import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createHousehold } from "../../packages/platform/household/index.mjs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { isIssuerBenefitSourceProductRelevant, issuerBenefitSourceCandidates, reconcileCardRewardRateSources } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";

const REPRESENTATIVE_PRODUCT_IDS = [
  "us-chase-sapphire-reserve",
  "us-chase-sapphire-preferred",
  "us-chase-ritz-carlton-rewards",
  "us-icbc-us-premier-visa-signature",
  "us-amex-gold",
  "us-amex-platinum",
  "us-citi-strata-premier",
  "us-capital-one-venture-x",
  "us-synchrony-verizon-visa",
  "us-synchrony-walmart-onepay-cashrewards",
  "us-barclays-holland-america-line-rewards-visa",
  "us-barclays-priceline-vip-rewards-visa",
  "us-barclays-rci-elite-rewards-world-mastercard",
  "us-barclays-wyndham-rewards-earner",
  "us-barclays-wyndham-rewards-earner-plus",
  "us-cb2-visa-signature",
  "us-crate-and-barrel-visa-signature",
  "us-td-aeroplan-visa-signature",
  "us-us-bank-altitude-reserve",
  "us-us-bank-flexperks-travel-rewards",
  "us-usaa-rewards-visa-signature",
];
// Optional product IDs keep a focused source qualification reproducible without
// repeating the full public-source sweep. --all-in-scope runs every projected
// product with source-backed benefit outlines.
const requestedArgs = process.argv.slice(2);
const verifyUnchangedReplay = requestedArgs.includes("--verify-unchanged-replay");
if (requestedArgs.filter((argument) => argument === "--verify-unchanged-replay").length > 1) {
  throw new TypeError("duplicate_unchanged_replay_option");
}
const requestedProductIds = requestedArgs.filter((argument) => argument !== "--verify-unchanged-replay");
const allInScopeRequested = requestedProductIds[0] === "--all-in-scope";
const selectedProductIds = allInScopeRequested ? requestedProductIds.slice(1) : requestedProductIds;
if (allInScopeRequested && selectedProductIds.length > 0) throw new TypeError("all_scope_qualification_does_not_accept_product_ids");
if (new Set(selectedProductIds).size !== selectedProductIds.length) throw new TypeError("duplicate_issuer_qualification_product_id");
const catalogSnapshot = JSON.parse(readFileSync(new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url), "utf8"));
for (const productId of selectedProductIds) {
  if (!getCardCatalogProductById(productId)?.benefits.length) throw new TypeError("issuer_qualification_product_unavailable");
}
const PRODUCT_IDS = allInScopeRequested
  ? catalogSnapshot.products.map(({ id }) => getCardCatalogProductById(id)).filter((product) => product?.benefits.length > 0).map((product) => product.id)
  : selectedProductIds.length ? selectedProductIds : REPRESENTATIVE_PRODUCT_IDS;
const capturedAt = new Date().toISOString();
const fieldNames = ["amountKind", "amountMinor", "amountSchedule", "rewardRate", "rewardUnits", "discountRate", "benefitUnits", "sourceClauses", "coverageLimits", "deductibles",
  "currency", "cadence", "enrollmentRequirement", "merchantConstraints", "eligibility", "exclusions", "renewal",
  "enrollmentDeadline", "expiration", "reversalConditions", "effectiveFrom", "effectiveTo"];
const programTermFieldNames = ["enrollmentRequirement", "eligibility", "exclusions", "refundTreatment", "expiration", "stacking", "effectiveFrom", "effectiveTo"];

function sourceTermFieldSummary(field) {
  return {
    state: typeof field?.state === "string" ? field.state : "unknown",
    candidates: Array.isArray(field?.candidates) ? field.candidates : [],
  };
}

function sourceEditionFreshness(sourceAsOf, now) {
  if (typeof sourceAsOf !== "string") return "unknown";
  const target = Date.parse(now);
  if (!Number.isFinite(target)) return "unknown";
  let earliest;
  let latest;
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(sourceAsOf);
  const quarter = /^(\d{4})-Q([1-4])$/.exec(sourceAsOf);
  if (month) {
    earliest = Date.UTC(Number(month[1]), Number(month[2]) - 1, 1);
    latest = Math.min(Date.UTC(Number(month[1]), Number(month[2]), 1) - 1, target);
  } else if (quarter) {
    const startMonth = (Number(quarter[2]) - 1) * 3;
    earliest = Date.UTC(Number(quarter[1]), startMonth, 1);
    latest = Math.min(Date.UTC(Number(quarter[1]), startMonth + 3, 1) - 1, target);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(sourceAsOf)) {
    earliest = Date.parse(`${sourceAsOf}T00:00:00.000Z`);
    latest = earliest;
    if (!Number.isFinite(earliest) || new Date(earliest).toISOString().slice(0, 10) !== sourceAsOf) return "unknown";
  } else return "unknown";
  if (!Number.isFinite(earliest) || !Number.isFinite(latest) || latest < earliest) return "unknown";
  const maximumAgeDays = Math.floor((target - earliest) / 86_400_000);
  const minimumAgeDays = Math.floor((target - latest) / 86_400_000);
  if (minimumAgeDays > 45) return "stale";
  return maximumAgeDays <= 45 ? "fresh" : "unknown";
}

function captureWalletUpdateFailures(repository, failures) {
  const updateWalletRecord = repository.updateWalletRecord;
  return {
    ...repository,
    updateWalletRecord(...args) {
      try { return updateWalletRecord(...args); }
      catch (error) {
        const code = typeof error?.code === "string" && /^[a-z0-9_]+$/.test(error.code) ? error.code
          : error?.message === "Full account identifiers are forbidden" ? "full_account_identifier_guard"
            : "unclassified_wallet_update_failure";
        failures.push({ recordRef: args[1], code });
        throw error;
      }
    },
  };
}

function candidateRecordFingerprints(records) {
  return records.map((record) => ({
    recordRef: record.recordRef,
    version: record.version,
    status: record.status,
    dataSha256: createHash("sha256").update(JSON.stringify(record.data)).digest("hex"),
  })).sort((left, right) => left.recordRef.localeCompare(right.recordRef));
}

async function qualifyProduct(productId) {
  const product = getCardCatalogProductById(productId);
  if (!product?.benefits.length) throw new Error(`representative_product_unavailable:${productId}`);
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "family-os-issuer-source-"));
  chmodSync(directory, 0o700);
  const databasePath = join(directory, "qualification.db");
  const databaseKey = randomBytes(32);
  let db = null;
  const walletUpdateFailures = [];
  const cardRef = randomUUID();
  try {
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    const household = createHousehold(db, { ownerUserId: "user_synthetic_issuer_owner", displayName: "Synthetic Issuer Home", now: capturedAt });
    const owner = resolvePrincipal(db, { userId: "user_synthetic_issuer_owner", householdId: household.householdId });
    const cryptor = createPayloadCryptor({ activeKeyId: "issuer-source-qualification-v1", resolveKey: () => Buffer.alloc(32, 0x6d) });
    let walletRepository = captureWalletUpdateFailures(createWalletRepository(db, cryptor), walletUpdateFailures);
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", issuer: product.issuer, product: product.name,
        catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version },
      clientActionId: randomUUID(), now: capturedAt,
    });
    const fetchedUrls = [];
    const fetchTrace = [];
    let serveCachedPublicResponses = false;
    let activeSourceFetchSequence = null;
    let cachedReplaySourceFetchSequence = null;
    const successfulSourceFetchSequences = new Map();
    const fetchPublicSource = async (url, options) => {
      const key = String(url);
      fetchedUrls.push(key);
      if (serveCachedPublicResponses) {
        const cached = cachedReplaySourceFetchSequence?.shift();
        if (!cached) throw new Error("source_replay_response_sequence_exhausted");
        if (cached.requestUrl !== key) throw new Error("source_replay_request_sequence_mismatch");
        fetchTrace.push({ phase: "replay", requestUrl: key, status: cached.status,
          location: cached.headers.find(([name]) => name.toLowerCase() === "location")?.[1] ?? null,
          bodySha256: createHash("sha256").update(cached.body).digest("hex") });
        return new Response(cached.body.length ? Buffer.from(cached.body) : null, { status: cached.status, headers: cached.headers });
      }
      const response = await fetch(url, options);
      const body = Buffer.from(await response.clone().arrayBuffer());
      const headers = [...response.headers].filter(([name]) => !["content-length", "content-encoding", "transfer-encoding"].includes(name.toLowerCase()));
      fetchTrace.push({ phase: "initial", requestUrl: key, status: response.status,
        location: response.headers.get("location"), bodySha256: createHash("sha256").update(body).digest("hex") });
      activeSourceFetchSequence?.push({ requestUrl: key, status: response.status, headers, body });
      return response;
    };
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: fetchPublicSource,
    });
    const preparation = await worker.runOneTick({ now: capturedAt });
    if (preparation.kind !== "catalog_benefit_preparation") throw new Error(`benefit_draft_preparation_failed:${productId}`);
    const catalogSourceUrls = issuerBenefitSourceCandidates(product);
    const catalogSourceUrlSet = new Set(catalogSourceUrls);
    const catalogSourceCount = catalogSourceUrls.length;
    const acquisitions = [];
    let qualificationMeasuredAt = capturedAt;
    for (let tick = 0; tick < catalogSourceCount + 10; tick += 1) {
      const tickAt = new Date(Date.parse(capturedAt) + tick).toISOString();
      qualificationMeasuredAt = tickAt;
      activeSourceFetchSequence = [];
      const acquisition = await worker.runOneTick({ now: tickAt });
      const sourceFetchSequence = activeSourceFetchSequence;
      activeSourceFetchSequence = null;
      if (!acquisition.attempted) break;
      // HTTP redirects can add requests to fetchedUrls, so request-index
      // alignment does not identify the source row the worker attempted.
      // Read the worker's persisted attempt row at this unique tick instead.
      const attemptedSource = db.prepare(`SELECT source_id AS sourceId, source_url AS url FROM issuer_benefit_source_state
        WHERE issuer_id = ? AND product_id = ? AND last_attempt_at = ?`).get(product.issuerId, product.id, tickAt);
      if (acquisition.success && attemptedSource?.sourceId) successfulSourceFetchSequences.set(attemptedSource.sourceId, sourceFetchSequence);
      acquisitions.push({ ...acquisition, sourceUrl: attemptedSource?.url ?? null,
        sourceOrigin: attemptedSource && catalogSourceUrlSet.has(attemptedSource.url) ? "catalog_candidate" : "issuer_linked" });
    }

    // Prove SQLCipher file persistence and repository decryption across a real
    // close/reopen boundary before measuring any prepared benefit records.
    db.close();
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    walletRepository = captureWalletUpdateFailures(createWalletRepository(db, cryptor), walletUpdateFailures);
    let unchangedSourceReplay = null;
    if (verifyUnchangedReplay) {
      const replaySources = db.prepare(`SELECT source_id AS sourceId, last_attempt_at AS lastAttemptAt FROM issuer_benefit_source_state
        WHERE issuer_id = ? AND product_id = ? AND last_content_sha256 IS NOT NULL ORDER BY last_attempt_at, source_id`)
        .all(product.issuerId, product.id);
      const replaySourceState = db.prepare(`SELECT source_id AS sourceId, source_url AS sourceUrl,
        last_content_sha256 AS contentSha256 FROM issuer_benefit_source_state WHERE source_id = ?`);
      const replaySourceDetails = replaySources.map((source) => replaySourceState.get(source.sourceId));
      const beforeSnapshots = db.prepare(`SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?`)
        .get(product.id).count;
      const candidateBenefits = () => walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 200 })
        .filter((record) => record.data.accountId === cardRef && record.data.catalogHint?.productId === product.id);
      const candidateBonusReviews = () => walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 500 })
        .filter((record) => record.status === "active" && record.data.accountRef === cardRef &&
          record.data.catalogHint?.productId === product.id && Array.isArray(record.data.catalogHint?.issuerOffers?.candidates));
      const beforeDrafts = candidateRecordFingerprints(candidateBenefits());
      const beforeBonusReviews = candidateRecordFingerprints(candidateBonusReviews());
      const replayTicks = [];
      if (replaySources.length > 0) {
        db.prepare(`UPDATE issuer_benefit_source_state SET next_attempt_at = ?
          WHERE issuer_id = ? AND product_id = ?`)
          .run("9999-12-31T23:59:59.999Z", product.issuerId, product.id);
        serveCachedPublicResponses = true;
        const replayWorker = createIssuerBenefitIntelligenceWorker(db, { walletRepository, fetchImpl: fetchPublicSource });
        for (let index = 0; index < replaySources.length; index += 1) {
          const replayAt = new Date(Date.parse(capturedAt) + 120_000 + index).toISOString();
          const expectedSourceId = replaySources[index].sourceId;
          db.prepare(`UPDATE issuer_benefit_source_state SET next_attempt_at = ? WHERE source_id = ?`)
            .run(new Date(Date.parse(replayAt) - 1).toISOString(), expectedSourceId);
          cachedReplaySourceFetchSequence = (successfulSourceFetchSequences.get(expectedSourceId) ?? [])
            .map((response) => ({ ...response, headers: [...response.headers], body: Buffer.from(response.body) }));
          const fetchTraceStart = fetchTrace.length;
          const result = await replayWorker.runOneTick({ now: replayAt });
          const replaySequenceExhausted = cachedReplaySourceFetchSequence.length === 0;
          cachedReplaySourceFetchSequence = null;
          qualificationMeasuredAt = replayAt;
          const attempted = db.prepare(`SELECT source_id AS sourceId FROM issuer_benefit_source_state
            WHERE issuer_id = ? AND product_id = ? AND last_attempt_at = ?`).get(product.issuerId, product.id, replayAt);
          const attemptedState = attempted ? replaySourceState.get(attempted.sourceId) : null;
          const expectedState = attempted ? replaySourceDetails.find((source) => source.sourceId === attempted.sourceId) : null;
          replayTicks.push({ attempted: result.attempted === true, succeeded: result.success === true,
            changed: result.changed ?? null, expectedSourceSeen: Boolean(attempted && replaySources.some((source) => source.sourceId === attempted.sourceId)),
            expectedSourceId, replaySequenceExhausted,
            sourceId: attempted?.sourceId ?? null, sourceUrl: attemptedState?.sourceUrl ?? null,
            expectedContentSha256: expectedState?.contentSha256 ?? null,
            actualContentSha256: attemptedState?.contentSha256 ?? null,
            fetchTrace: fetchTrace.slice(fetchTraceStart) });
        }
      }
      const afterSnapshots = db.prepare(`SELECT COUNT(*) AS count FROM issuer_benefit_term_snapshots WHERE product_id = ?`)
        .get(product.id).count;
      const afterDrafts = candidateRecordFingerprints(candidateBenefits());
      const afterBonusReviews = candidateRecordFingerprints(candidateBonusReviews());
      const allSourcesReplayedOnce = replayTicks.length === replaySources.length &&
        new Set(replayTicks.map((tick) => tick.sourceId).filter(Boolean)).size === replaySources.length;
      const everyReplayUnchanged = replayTicks.every((tick) => tick.attempted && tick.succeeded && tick.changed === false &&
        tick.expectedSourceSeen && tick.expectedSourceId === tick.sourceId && tick.replaySequenceExhausted);
      unchangedSourceReplay = {
        attempted: replaySources.length > 0,
        eligibleSuccessfulSourceCount: replaySources.length,
        replayedSourceCount: replayTicks.filter((tick) => tick.attempted && tick.succeeded).length,
        unchangedSourceCount: replayTicks.filter((tick) => tick.succeeded && tick.changed === false).length,
        allSourcesReplayedOnce,
        allReplaysUnchanged: everyReplayUnchanged,
        snapshotsBefore: beforeSnapshots,
        snapshotsAfter: afterSnapshots,
        benefitDraftRecordsBefore: beforeDrafts.length,
        benefitDraftRecordsAfter: afterDrafts.length,
        benefitDraftRecordsUnchanged: JSON.stringify(beforeDrafts) === JSON.stringify(afterDrafts),
        bonusReviewDraftsBefore: beforeBonusReviews.length,
        bonusReviewDraftsAfter: afterBonusReviews.length,
        bonusReviewRecordsUnchanged: JSON.stringify(beforeBonusReviews) === JSON.stringify(afterBonusReviews),
        noSuccessfulSourceAvailable: replaySources.length === 0,
        replayTicks,
        idempotent: replaySources.length === 0 || (allSourcesReplayedOnce && everyReplayUnchanged &&
          beforeSnapshots === afterSnapshots && JSON.stringify(beforeDrafts) === JSON.stringify(afterDrafts) &&
          JSON.stringify(beforeBonusReviews) === JSON.stringify(afterBonusReviews)),
      };
      if (!unchangedSourceReplay.idempotent) throw new Error(`unchanged_source_replay_not_idempotent:${productId}:${JSON.stringify({
        ...unchangedSourceReplay, initialFetchTrace: fetchTrace.filter((event) => event.phase === "initial"),
      })}`);
    }
    const benefits = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 200 })
      .filter((record) => record.data.accountId === cardRef && record.data.catalogHint?.productId === product.id);
    const snapshots = db.prepare(`SELECT snapshot_id AS snapshotRef, source_id AS sourceId, source_url AS sourceUrl,
      content_sha256 AS contentSha256,
      source_as_of AS sourceAsOf, parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE product_id = ? ORDER BY captured_at DESC`).all(product.id);
    const sources = snapshots.map((snapshot) => {
      const terms = JSON.parse(snapshot.termsJson);
      const rewardProgram = terms.cardRewardProgram ?? null;
      const rewardRates = rewardProgram?.terms?.rewardRate?.candidates ?? [];
      const rewardPromotions = rewardProgram?.terms?.rewardPromotions?.candidates ?? [];
      const acquisitionOffers = rewardProgram?.terms?.acquisitionOffers?.candidates ?? [];
      return {
        url: snapshot.sourceUrl,
        contentSha256: snapshot.contentSha256,
        sourceAsOf: terms.source?.sourceAsOf ?? snapshot.sourceAsOf,
        sourceAsOfPrecision: terms.source.sourceAsOfPrecision ?? null,
        sourceEffectiveFrom: terms.source.sourceEffectiveFrom ?? null,
        sourceAsOfStoredDate: snapshot.sourceAsOf,
        parserVersion: snapshot.parserVersion,
        matchedBenefits: terms.coverage?.matchedBenefits ?? 0,
        cardRewardProgram: rewardProgram ? {
          state: rewardProgram.state,
          currentness: rewardProgram.currentness,
          applicability: rewardProgram.applicability?.state ?? "unknown",
          sourceEditionKnown: Boolean(rewardProgram.sourceAsOf || rewardProgram.sourceEffectiveFrom),
          programTermFields: Object.fromEntries(programTermFieldNames.map((fieldName) =>
            [fieldName, sourceTermFieldSummary(rewardProgram.terms?.[fieldName])])),
          candidateRateCount: rewardRates.length,
          explicitlyEffectiveDatedRateCount: rewardRates.filter((rate) => rate.effectiveFrom || rate.effectiveTo).length,
          candidatePromotionCount: rewardPromotions.length,
          acquisitionOfferCandidates: acquisitionOffers.map((offer) => ({
            rewardKind: offer.rewardKind, rewardUnitLabel: offer.rewardUnitLabel, rewardValue: offer.rewardValue,
            minimumSpend: offer.minimumSpend ?? null, windowMonths: offer.windowMonths ?? null,
            startsOn: offer.startsOn ?? null, endsOn: offer.endsOn ?? null,
            effectiveDateState: offer.effectiveDateState ?? "unknown",
            applicability: offer.applicability?.state ?? "unknown",
          })),
          acquisitionOfferCandidateCount: acquisitionOffers.length,
          promotions: rewardPromotions.map((promotion) => ({
            basis: promotion.basis,
            bonusRateBps: promotion.bonusRateBps,
            unit: promotion.unit,
            capUnits: promotion.capUnits ?? null,
            capUnit: promotion.capUnit ?? null,
            effectiveFrom: promotion.effectiveFrom ?? null,
            effectiveFromPeriod: promotion.effectiveFromPeriod ?? null,
            effectiveTo: promotion.effectiveTo ?? null,
            eligibility: promotion.eligibility ?? [],
            refundTreatment: promotion.refundTreatment ?? null,
            fulfillment: promotion.fulfillment ?? null,
            sourceClause: promotion.scope ?? null,
          })),
          rates: rewardRates.map((rate) => ({
            basis: rate.basis,
            multiplier: rate.multiplier ?? null,
            rewardUnits: rate.rewardUnits ?? null,
            unit: rate.unit,
            spendMinor: rate.spendMinor ?? null,
            spendCurrency: rate.spendCurrency ?? null,
            percentBps: rate.percentBps ?? null,
            cadence: rate.cadence ?? null,
            capSpendMinor: rate.capSpendMinor ?? null,
            capSpendCadence: rate.capSpendCadence ?? null,
            appliesAboveSpendMinor: rate.appliesAboveSpendMinor ?? null,
            appliesAboveSpendCadence: rate.appliesAboveSpendCadence ?? null,
            aboveCapMultiplier: rate.aboveCapMultiplier ?? null,
            aboveCapPercentBps: rate.aboveCapPercentBps ?? null,
            aboveCapRewardUnits: rate.aboveCapRewardUnits ?? null,
            aboveCapSpendMinor: rate.aboveCapSpendMinor ?? null,
            effectiveFrom: rate.effectiveFrom ?? null,
            effectiveTo: rate.effectiveTo ?? null,
            sourceClause: rate.scope ?? null,
          })),
        } : null,
      };
    });
    const matchedBenefitIds = new Set(snapshots.flatMap((snapshot) => JSON.parse(snapshot.termsJson).candidates
      .filter((candidate) => candidate.matchedPassageCount > 0).map((candidate) => candidate.benefitId)));
    const issuerTermSources = benefits.find((record) => record.data.catalogHint.issuerTerms)
      ?.data.catalogHint.issuerTerms.sources ?? [];
    const sourceStates = db.prepare(`SELECT source_id AS sourceId, source_url AS url, discovered_from_url AS discoveredFromUrl,
      last_success_at AS lastSuccessAt, last_content_sha256 AS lastContentSha256, last_error_code AS lastErrorCode
      FROM issuer_benefit_source_state WHERE product_id = ? ORDER BY source_url`).all(product.id)
      .map((state) => ({ ...state, sourceOrigin: catalogSourceUrlSet.has(state.url) ? "catalog_candidate" : "issuer_linked",
        productRelevant: isIssuerBenefitSourceProductRelevant(product, state.url) }));
    const latestRewardSnapshotBySource = new Map();
    for (const snapshot of snapshots) {
      if (!JSON.parse(snapshot.termsJson).cardRewardProgram) continue;
      const previous = latestRewardSnapshotBySource.get(snapshot.sourceId);
      if (!previous || previous.capturedAt < snapshot.capturedAt) latestRewardSnapshotBySource.set(snapshot.sourceId, snapshot);
    }
    const cardRewardSources = [...latestRewardSnapshotBySource.values()].map((snapshot) => {
      const state = sourceStates.find((item) => item.sourceId === snapshot.sourceId);
      const checkedAt = state?.lastContentSha256 === snapshot.contentSha256 ? state.lastSuccessAt : snapshot.capturedAt;
      const ageDays = Number.isFinite(Date.parse(checkedAt)) ? Math.floor((Date.parse(qualificationMeasuredAt) - Date.parse(checkedAt)) / 86_400_000) : NaN;
      const sourceAsOf = snapshot.sourceAsOf ?? JSON.parse(snapshot.termsJson).source?.sourceAsOf ?? null;
      return { sourceId: snapshot.sourceId, url: snapshot.sourceUrl, snapshotRef: snapshot.snapshotRef,
        capturedAt: snapshot.capturedAt, lastCheckedAt: checkedAt,
        fetchFreshness: Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= 45 ? "fresh"
          : Number.isFinite(ageDays) && ageDays > 45 ? "stale" : "unknown",
        sourceAsOf, editionFreshness: sourceEditionFreshness(sourceAsOf, capturedAt),
        program: JSON.parse(snapshot.termsJson).cardRewardProgram };
    });
    const cardRewardReconciliation = reconcileCardRewardRateSources(cardRewardSources, capturedAt.slice(0, 10));
    const bonusReviewDrafts = walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 500 })
      .filter((record) => record.status === "active" && record.data.accountRef === cardRef &&
        record.data.catalogHint?.productId === product.id && Array.isArray(record.data.catalogHint?.issuerOffers?.candidates));
    const bonusOfferCandidates = bonusReviewDrafts.flatMap((record) => record.data.catalogHint.issuerOffers.candidates);
    const structuredFields = Object.fromEntries(fieldNames.map((fieldName) => {
      const fieldRows = benefits.map((record) => {
        const field = record.data.catalogHint.issuerTerms?.terms?.[fieldName];
        return { state: field?.state ?? "unknown", candidateCount: Array.isArray(field?.candidates) ? field.candidates.length : 0 };
      });
      return [fieldName, {
        candidateCount: fieldRows.reduce((sum, value) => sum + value.candidateCount, 0),
        observedOrDisputedRecords: fieldRows.filter((value) => value.state === "observed_unconfirmed" || value.state === "disputed").length,
        staleRecords: fieldRows.filter((value) => value.state === "stale").length,
        unknownWithCandidates: fieldRows.filter((value) => value.state === "unknown" && value.candidateCount > 0).length,
        unknownWithoutCandidates: fieldRows.filter((value) => value.state === "unknown" && value.candidateCount === 0).length,
      }];
    }));
    const structuredFieldSamples = benefits.map((record) => {
      const terms = record.data.catalogHint.issuerTerms?.terms ?? {};
      const fields = Object.fromEntries(fieldNames.flatMap((fieldName) => {
        const field = terms[fieldName];
        if (!Array.isArray(field?.candidates) || field.candidates.length === 0) return [];
        return [[fieldName, {
          state: field.state,
          value: field.value,
          candidates: field.candidates,
          evidence: (field.evidence ?? []).slice(0, 3).map(({ sourceUrl, capturedAt, quote, quoteOmitted }) =>
            ({ sourceUrl, capturedAt, quote, quoteOmitted })),
        }]];
      }));
      return Object.keys(fields).length ? {
        benefitId: record.data.catalogHint.benefitId,
        benefitTitle: record.data.catalogHint.title,
        fields,
      } : null;
    }).filter(Boolean);
    return {
      productId: product.id,
      issuer: product.issuer,
      databaseQualification: "encrypted_file_backed_sqlite_reopened_before_readback",
      databaseReopenedBeforeReadback: true,
      unchangedSourceReplay,
      catalogBenefits: product.benefits.length,
      preparedDrafts: preparation.createdCount ?? 0,
      persistedDrafts: benefits.length,
      sourceProjectedDrafts: benefits.filter((record) => record.data.catalogHint.issuerTerms).length,
      sourceProjectionMissingBenefitIds: benefits.filter((record) => !record.data.catalogHint.issuerTerms)
        .map((record) => record.data.catalogHint.benefitId).sort(),
      sourceProjectionMissing: benefits.filter((record) => !record.data.catalogHint.issuerTerms).map((record) => ({
        benefitId: record.data.catalogHint.benefitId, recordRef: record.recordRef, recordVersion: record.version,
        accountMatches: record.data.accountId === cardRef, productMatches: record.data.catalogHint.productId === product.id,
        catalogHintKeys: Object.keys(record.data.catalogHint).sort(),
        issuerTermsValue: record.data.catalogHint.issuerTerms ?? null,
      })),
      matchedBenefitCount: matchedBenefitIds.size,
      matchedBenefitIds: [...matchedBenefitIds].sort(),
      applicabilityUnknownCount: benefits.filter((record) => record.data.catalogHint.issuerTerms?.applicability?.state === "unknown").length,
      sourceCandidateCount: catalogSourceCount,
      fetchedUrlCount: fetchedUrls.length,
      sourceAttemptUrlAttribution: "persisted source-state row at each worker tick; redirect HTTP requests are not treated as separate source attempts",
      sourceAttempts: acquisitions.map((item) => ({ url: item.sourceUrl, origin: item.sourceOrigin, success: item.success,
        errorCode: item.success ? null : item.errorCode ?? "unknown" })),
      successfulAcquisitions: acquisitions.filter((item) => item.success).length,
      failedAcquisitions: acquisitions.filter((item) => !item.success).length,
      failedSources: acquisitions.flatMap((item) => item.success ? [] : [{ url: item.sourceUrl, code: item.errorCode ?? "unknown" }]),
      propagatedDraftUpdates: acquisitions.reduce((sum, item) => sum + (item.propagatedCount ?? 0), 0),
      propagatedBonusReviewUpdates: acquisitions.reduce((sum, item) => sum + (item.bonusPropagatedCount ?? 0), 0),
      bonusReviewDraftCount: bonusReviewDrafts.length,
      issuerOnlyBonusReviewDraftCount: bonusReviewDrafts.filter((record) => record.data.catalogHint.issuerOnly === true).length,
      persistedBonusOfferCandidateCount: bonusOfferCandidates.length,
      bonusOwnerAcceptanceDecisionsRemaining: bonusReviewDrafts.filter((record) => record.data.ownerConfirmedTerms !== true).length,
      walletProjectionWriteFailures: walletUpdateFailures.map((failure) => ({
        benefitId: benefits.find((record) => record.recordRef === failure.recordRef)?.data.catalogHint?.benefitId ?? null,
        code: failure.code,
      })),
      sources,
      cardRewardSources,
      cardRewardReconciliation,
      sourceFreshness: issuerTermSources.map((source) => ({
        url: source.url, sourceAsOf: source.sourceAsOf, sourceAsOfPrecision: source.sourceAsOfPrecision ?? null,
        sourceEffectiveFrom: source.sourceEffectiveFrom ?? null, freshness: source.freshness,
        editionFreshness: source.editionFreshness,
      })),
      sourceStates,
      structuredFields,
      structuredFieldSamples,
      ownerEffort: {
        automaticBenefitDrafts: benefits.length,
        manualRecordCreationActions: 0,
        qualificationOwnerInteractions: 0,
        personalizedApplicabilityDecisionsRemaining: benefits.filter((record) =>
          record.data.catalogHint.issuerTerms?.applicability?.state !== "confirmed").length,
      },
    };
  } finally {
    if (db?.open) db.close();
    databaseKey.fill(0);
    rmSync(directory, { recursive: true, force: true });
  }
}

const results = [];
for (const productId of PRODUCT_IDS) results.push(await qualifyProduct(productId));
const projectedProducts = catalogSnapshot.products.map(({ id }) => getCardCatalogProductById(id));
const benefitProducts = projectedProducts.filter((product) => product?.benefits.length > 0);
const sourceScopeExclusions = projectedProducts.flatMap((product) => {
  if (!product?.sourceScopeNote) return [];
  const rawProduct = catalogSnapshot.products.find((candidate) => candidate.id === product.id);
  return [{ productId: product.id, rawCommunityBenefitCount: rawProduct?.benefits?.length ?? 0, note: product.sourceScopeNote }];
});
const productsWithoutSourceCandidate = benefitProducts.filter((product) => issuerBenefitSourceCandidates(product).length === 0);
const catalogSourceCandidateCoverage = {
  catalogVersion: catalogSnapshot.catalogVersion,
  catalogProducts: catalogSnapshot.products.length,
  rawCommunityBenefitProducts: catalogSnapshot.products.filter((product) => product.benefits.length > 0).length,
  benefitProducts: benefitProducts.length,
  sourceScopeExcludedProductCount: sourceScopeExclusions.length,
  sourceScopeExclusions,
  productsWithAtLeastOneAllowlistedSource: benefitProducts.length - productsWithoutSourceCandidate.length,
  productsWithoutSourceCandidate: productsWithoutSourceCandidate.length,
  candidateUrlCount: benefitProducts.reduce((sum, product) => sum + issuerBenefitSourceCandidates(product).length, 0),
  missingProductIds: productsWithoutSourceCandidate.map((product) => product.id).sort(),
  qualificationLimit: "Projected-candidate inventory excludes products with known source/version scope mismatches. URL-candidate inventory does not establish URL reachability, source acquisition, term coverage, or applicability.",
};
const structuredFieldCoverage = results.reduce((totals, product) => {
  for (const field of Object.values(product.structuredFields)) {
    totals.candidateValues += field.candidateCount;
    totals.observedOrDisputedSlots += field.observedOrDisputedRecords;
    totals.staleSlots += field.staleRecords;
    totals.unknownWithCandidates += field.unknownWithCandidates;
    totals.unknownWithoutCandidates += field.unknownWithoutCandidates;
  }
  return totals;
}, { candidateValues: 0, observedOrDisputedSlots: 0, staleSlots: 0, unknownWithCandidates: 0, unknownWithoutCandidates: 0 });
structuredFieldCoverage.totalSlots = results.reduce((sum, product) => sum + product.catalogBenefits * fieldNames.length, 0);
structuredFieldCoverage.slotsWithCandidates = structuredFieldCoverage.observedOrDisputedSlots + structuredFieldCoverage.staleSlots +
  structuredFieldCoverage.unknownWithCandidates;
structuredFieldCoverage.slotsWithCandidatesPercent = structuredFieldCoverage.totalSlots === 0 ? 0
  : Math.round(structuredFieldCoverage.slotsWithCandidates / structuredFieldCoverage.totalSlots * 10_000) / 100;
const benefitSlotCount = results.reduce((sum, product) => sum + product.catalogBenefits, 0);
const structuredFieldCoverageByName = Object.fromEntries(fieldNames.map((fieldName) => {
  const coverage = results.reduce((totals, product) => {
    const field = product.structuredFields[fieldName];
    if (!field) return totals;
    totals.candidateValues += field.candidateCount;
    totals.observedOrDisputedSlots += field.observedOrDisputedRecords;
    totals.staleSlots += field.staleRecords;
    totals.unknownWithCandidates += field.unknownWithCandidates;
    totals.unknownWithoutCandidates += field.unknownWithoutCandidates;
    return totals;
  }, { candidateValues: 0, observedOrDisputedSlots: 0, staleSlots: 0, unknownWithCandidates: 0, unknownWithoutCandidates: 0 });
  coverage.totalSlots = benefitSlotCount;
  coverage.slotsWithCandidates = coverage.observedOrDisputedSlots + coverage.staleSlots + coverage.unknownWithCandidates;
  coverage.slotsWithCandidatesPercent = benefitSlotCount === 0 ? 0
    : Math.round(coverage.slotsWithCandidates / benefitSlotCount * 10_000) / 100;
  return [fieldName, coverage];
}));
const sourceAcquisitionCoverage = results.reduce((coverage, product) => {
  coverage.attemptedSourceCount += product.sourceAttempts.length;
  coverage.successfulSourceAttempts += product.successfulAcquisitions;
  coverage.failedSourceAttempts += product.failedAcquisitions;
  coverage.persistedSourceSnapshots += product.sources.length;
  coverage.productsWithMatchedPassages += product.matchedBenefitCount > 0 ? 1 : 0;
  coverage.benefitOutlinesWithMatchedPassage += product.matchedBenefitCount;
  for (const source of product.sourceStates) {
    const key = source.sourceOrigin === "catalog_candidate" ? "catalogCandidate" : "issuerLinked";
    coverage.sourceOriginCounts[key].knownSources += 1;
    if (source.lastContentSha256) coverage.sourceOriginCounts[key].successfulSources += 1;
    else if (source.lastErrorCode) coverage.sourceOriginCounts[key].failedSources += 1;
  }
  for (const attempt of product.sourceAttempts) {
    if (attempt.success) continue;
    const code = attempt.errorCode ?? "unknown";
    coverage.failureCodes[code] = (coverage.failureCodes[code] ?? 0) + 1;
  }
  return coverage;
}, {
  pinnedUrlCandidateCount: catalogSourceCandidateCoverage.candidateUrlCount,
  attemptedSourceCount: 0,
  successfulSourceAttempts: 0,
  failedSourceAttempts: 0,
  persistedSourceSnapshots: 0,
  productsWithMatchedPassages: 0,
  benefitOutlinesWithMatchedPassage: 0,
  sourceOriginCounts: {
    catalogCandidate: { knownSources: 0, successfulSources: 0, failedSources: 0 },
    issuerLinked: { knownSources: 0, successfulSources: 0, failedSources: 0 },
  },
  failureCodes: {},
});
const acquiredRewardPrograms = results.flatMap((product) => product.cardRewardSources.map((source) => source.program));
const programTermFieldCoverageByName = Object.fromEntries(programTermFieldNames.map((fieldName) => {
  const fields = acquiredRewardPrograms.map((program) => sourceTermFieldSummary(program.terms?.[fieldName]));
  return [fieldName, {
    sourceCount: fields.length,
    candidateValues: fields.reduce((count, field) => count + field.candidates.length, 0),
    sourcesWithCandidates: fields.filter((field) => field.candidates.length > 0).length,
    unknownSources: fields.filter((field) => field.state === "unknown").length,
    disputedSources: fields.filter((field) => field.state === "disputed").length,
    staleSources: fields.filter((field) => field.state === "stale").length,
  }];
}));
const output = {
  qualification: "engineering_only_synthetic_households_public_official_sources",
  databaseQualification: `${results.length}_encrypted_file_backed_sqlite_databases_closed_reopened_and_read_back`,
  capturedAt,
  credentialsOmitted: true,
  noFinancialOrMerchantActionsSubmitted: true,
  sourceSectionBoundaryRegression: "covered by tests/wallet/issuer-benefit-intelligence.test.mjs",
  catalogSourceCandidateCoverage,
  sourceAcquisitionCoverage,
  unchangedSourceReplayCoverage: verifyUnchangedReplay ? {
    productsWithSuccessfulSource: results.filter((product) => product.successfulAcquisitions > 0).length,
    productsWithNoSuccessfulSource: results.filter((product) => product.successfulAcquisitions === 0).length,
    productsWithEverySuccessfulSourceReplayedUnchanged: results.filter((product) => product.successfulAcquisitions > 0 &&
      product.unchangedSourceReplay?.idempotent === true).length,
    successfulSourcesReplayed: results.reduce((sum, product) => sum + (product.unchangedSourceReplay?.replayedSourceCount ?? 0), 0),
    successfulSourcesUnchanged: results.reduce((sum, product) => sum + (product.unchangedSourceReplay?.unchangedSourceCount ?? 0), 0),
    limitation: "Every successfully acquired source is replayed once from its captured request/redirect response sequence per product; products without any successful source are counted separately.",
  } : null,
  sourceAcquisitionFailuresByProduct: results.flatMap((product) => product.sourceAttempts
    .filter((attempt) => !attempt.success)
    .map((attempt) => ({ productId: product.productId, errorCode: attempt.errorCode ?? "unknown" }))),
  structuredFieldCoverage,
  structuredFieldCoverageByName,
  cardRewardProgramCoverage: {
    acquiredProductSources: results.reduce((sum, product) => sum + product.cardRewardSources.length, 0),
    acquiredSourcesWithRateCandidates: results.reduce((sum, product) => sum + product.cardRewardSources.filter((source) =>
      (source.program.terms.rewardRate.candidates?.length ?? 0) > 0).length, 0),
    acquiredSourceCandidateRates: results.reduce((sum, product) => sum + product.cardRewardSources.reduce((count, source) =>
      count + (source.program.terms.rewardRate.candidates?.length ?? 0), 0), 0),
    acquiredPostCapTierTransitions: results.flatMap((product) => product.cardRewardSources.flatMap((source) =>
      (source.program.terms.rewardRate.candidates ?? [])
        .filter((rate) => rate.appliesAboveSpendMinor && (rate.aboveCapMultiplier || rate.aboveCapPercentBps || rate.aboveCapRewardUnits))
        .map((rate) => ({ productId: product.productId, sourceUrl: source.url, headlineMultiplier: rate.multiplier ?? null,
          headlineRewardUnits: rate.rewardUnits ?? null, postCapMultiplier: rate.aboveCapMultiplier ?? null,
          postCapPercentBps: rate.aboveCapPercentBps ?? null, postCapRewardUnits: rate.aboveCapRewardUnits ?? null,
          capSpendMinor: rate.appliesAboveSpendMinor, cadence: rate.appliesAboveSpendCadence ?? rate.capSpendCadence ?? null,
          applicability: source.program.applicability?.state ?? "unknown", sourceClause: rate.scope ?? null })))),
    acquiredSourcePromotionCandidates: results.reduce((sum, product) => sum + product.cardRewardSources.reduce((count, source) =>
      count + (source.program.terms.rewardPromotions?.candidates?.length ?? 0), 0), 0),
    freshComparableCandidateRates: results.reduce((sum, product) => sum + product.cardRewardReconciliation.candidateRateCount, 0),
    freshExplicitlyEffectiveDatedRates: results.reduce((sum, product) => sum + product.cardRewardReconciliation.explicitlyEffectiveDatedCandidateCount, 0),
    freshUndatedRates: results.reduce((sum, product) => sum + product.cardRewardReconciliation.undatedCandidateCount, 0),
    applicabilityUnknownSources: results.reduce((sum, product) => sum + product.cardRewardSources.filter((source) =>
      source.program.applicability?.state === "unknown").length, 0),
    sourceDisagreements: results.reduce((sum, product) => sum + product.cardRewardReconciliation.conflictCount, 0),
    productsWithSourceDisagreements: results.filter((product) => product.cardRewardReconciliation.conflictCount > 0).length,
    unresolvedSourceVariantGroups: results.reduce((sum, product) => sum + product.cardRewardReconciliation.sourceVariantCount, 0),
    corroboratedRuleGroups: results.reduce((sum, product) => sum + product.cardRewardReconciliation.corroboratedGroupCount, 0),
    nonCurrentRewardSourcesExcluded: results.reduce((sum, product) => sum + product.cardRewardReconciliation.excludedNonCurrentSourceCount, 0),
    acquiredWelcomeOfferSourceCount: results.reduce((sum, product) => sum + product.cardRewardSources.filter((source) =>
      (source.program.terms.acquisitionOffers?.candidates?.length ?? 0) > 0).length, 0),
    acquiredWelcomeOfferCandidateCount: results.reduce((sum, product) => sum + product.cardRewardSources.reduce((count, source) =>
      count + (source.program.terms.acquisitionOffers?.candidates?.length ?? 0), 0), 0),
    explicitWelcomeOfferDateCandidateCount: results.reduce((sum, product) => sum + product.cardRewardSources.reduce((count, source) =>
      count + (source.program.terms.acquisitionOffers?.candidates ?? []).filter((offer) => offer.startsOn || offer.endsOn).length, 0), 0),
    welcomeOfferCandidatesWithUnknownApplicability: results.reduce((sum, product) => sum + product.cardRewardSources.reduce((count, source) =>
      count + (source.program.terms.acquisitionOffers?.candidates ?? []).filter((offer) => offer.applicability?.state !== "confirmed").length, 0), 0),
    programTermSourceCount: acquiredRewardPrograms.length,
    programTermFieldCoverageByName,
    qualificationLimit: "Reward rates and time-bound promotion candidates are source-backed parsing outputs persisted through encrypted database close/reopen. No rate is considered current or household-applicable without explicit evidence and owner qualification.",
  },
  precisionCaveat: "No independent human adjudication of every public-source passage was performed; candidate matches are not verified issuer applicability.",
  sourceCoverage: results,
  ownerEffort: {
    catalogCardScenarios: results.length,
    automaticBenefitDrafts: results.reduce((sum, item) => sum + item.preparedDrafts, 0),
    manualRecordCreationActions: 0,
    qualificationOwnerInteractions: 0,
    automaticallyPersistedBonusReviewDrafts: results.reduce((sum, item) => sum + item.bonusReviewDraftCount, 0),
    automaticallyPersistedWelcomeOfferCandidates: results.reduce((sum, item) => sum + item.persistedBonusOfferCandidateCount, 0),
    issuerOnlyBonusReviewDrafts: results.reduce((sum, item) => sum + item.issuerOnlyBonusReviewDraftCount, 0),
    personalizedOfferAcceptanceDecisionsRemaining: results.reduce((sum, item) => sum + item.bonusOwnerAcceptanceDecisionsRemaining, 0),
    personalizedApplicabilityDecisionsRemaining: results.reduce((sum, item) => sum + item.ownerEffort.personalizedApplicabilityDecisionsRemaining, 0),
    elapsedTimeSavingsBaseline: "not measured",
  },
};
console.log(JSON.stringify(output));
if (results.some((item) => item.persistedDrafts !== item.catalogBenefits ||
    (verifyUnchangedReplay && item.successfulAcquisitions > 0 && item.unchangedSourceReplay?.idempotent !== true))) process.exitCode = 1;
