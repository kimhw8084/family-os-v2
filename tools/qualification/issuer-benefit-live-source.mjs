import { randomUUID } from "node:crypto";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createPayloadCryptor } from "../../packages/platform/crypto/index.mjs";
import { getCardCatalogProductById, getCardCatalogMetadata } from "../../packages/modules/wallet/card-catalog.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { isIssuerBenefitSourceProductRelevant, issuerBenefitSourceCandidates } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { fixture } from "../../tests/platform/helpers.mjs";

const now = new Date().toISOString();
const productId = process.argv[2] ?? "us-chase-sapphire-reserve";
if (process.argv.length > 3) throw new Error("usage: issuer-benefit-live-source.mjs [catalog-product-id]");
const product = getCardCatalogProductById(productId);
if (!product) throw new Error("synthetic_qualification_product_missing");

const { db, principal, close } = fixture();
const owner = principal();
const walletRepository = createWalletRepository(db, createPayloadCryptor({
  activeKeyId: "synthetic-issuer-qualification-key",
  resolveKey: () => Buffer.alloc(32, 0x4b),
}));
const cardRef = randomUUID();

try {
  walletRepository.createWalletRecord(owner, {
    recordRef: cardRef,
    recordType: "card_account",
    schemaVersion: 1,
    status: "active",
    data: {
      id: cardRef,
      lifecycle: "active",
      product: { status: "unknown", value: product.name, provenance: null },
      issuer: { status: "unknown", value: product.issuer, provenance: null },
      catalogProductId: product.id,
      catalogSnapshotVersion: getCardCatalogMetadata().version,
    },
    clientActionId: randomUUID(),
    now,
  });

  const fetchedUrls = [];
  const worker = createIssuerBenefitIntelligenceWorker(db, {
    walletRepository,
    fetchImpl: async (url, options) => {
      fetchedUrls.push(String(url));
      return fetch(url, options);
    },
  });
  const preparation = await worker.runOneTick({ now });
  if (preparation.kind !== "catalog_benefit_preparation") throw new Error("synthetic_benefit_preparation_failed");
  const sourceUrls = issuerBenefitSourceCandidates(product);
  const requiredSourceUrls = issuerBenefitSourceCandidates(product, { limit: 3 });
  const acquisitions = [];
  for (let tick = 0; tick < sourceUrls.length + 9; tick += 1) {
    const tickNow = new Date(Date.parse(now) + tick).toISOString();
    const acquisition = await worker.runOneTick({ now: tickNow });
    if (!acquisition.attempted) break;
    acquisitions.push(acquisition);
  }
  const replayProbe = await worker.runOneTick({ now: new Date(Date.parse(now) + sourceUrls.length + 20).toISOString() });
  const records = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 100 });
  const matching = records.filter((record) => record.data.accountId === cardRef && record.data.catalogHint?.productId === product.id);
  const persistedIds = new Set(matching.map((record) => record.data.catalogHint.benefitId));
  const emergency = matching.find((record) => record.data.catalogHint.benefitId === "emergency-evacuation");
  const snapshots = db.prepare(`SELECT snapshot_id AS snapshotRef, source_id AS sourceId, source_url AS sourceUrl, content_sha256 AS sha256,
    parser_version AS parserVersion, source_as_of AS sourceAsOf, structured_terms_json AS termsJson
    FROM issuer_benefit_term_snapshots WHERE product_id = ? ORDER BY captured_at DESC`).all(product.id);
  const extractedSources = snapshots.map((snapshot) => ({ snapshot, terms: JSON.parse(snapshot.termsJson) }));
  const acquisitionOfferSnapshots = extractedSources.flatMap(({ snapshot, terms }) => {
    const field = terms?.cardRewardProgram?.terms?.acquisitionOffers;
    const candidates = Array.isArray(field?.candidates) ? field.candidates : [];
    if (candidates.length === 0) return [];
    return [{ url: snapshot.sourceUrl, sourceAsOf: snapshot.sourceAsOf, candidates: candidates.map((candidate) => ({
      rewardKind: candidate.rewardKind,
      rewardUnitLabel: candidate.rewardUnitLabel,
      rewardValue: candidate.rewardValue,
      minimumSpend: candidate.minimumSpend,
      windowMonths: candidate.windowMonths ?? null,
      windowDays: candidate.windowDays ?? null,
      startsOn: candidate.startsOn ?? null,
      endsOn: candidate.endsOn ?? null,
      effectiveDateState: candidate.effectiveDateState,
      applicability: candidate.applicability?.state ?? "unknown",
      evidenceQuoteOmitted: true,
    })) }];
  });
  const rewardProgramSnapshots = extractedSources.flatMap(({ snapshot, terms }) => {
    const program = terms?.cardRewardProgram;
    if (!program) return [];
    const fieldSummary = (field) => ({
      state: field?.state ?? "unknown",
      candidateCount: Array.isArray(field?.candidates) ? field.candidates.length : 0,
    });
    const rewardRate = program.terms?.rewardRate;
    return [{
      url: snapshot.sourceUrl,
      sourceAsOf: snapshot.sourceAsOf,
      state: program.state,
      rewardRate: fieldSummary(rewardRate),
      rewardRateCandidates: (Array.isArray(rewardRate?.candidates) ? rewardRate.candidates : []).map((candidate) => ({
        basis: candidate.basis,
        rewardUnits: candidate.rewardUnits ?? candidate.multiplier ?? null,
        unit: candidate.unit ?? null,
        spendMinor: candidate.spendMinor ?? null,
        capSpendMinor: candidate.capSpendMinor ?? null,
        effectiveFrom: candidate.effectiveFrom ?? null,
        effectiveTo: candidate.effectiveTo ?? null,
      })),
      refundTreatment: fieldSummary(program.terms?.refundTreatment),
      eligibility: fieldSummary(program.terms?.eligibility),
      exclusions: fieldSummary(program.terms?.exclusions),
      expiration: fieldSummary(program.terms?.expiration),
      effectiveFrom: fieldSummary(program.terms?.effectiveFrom),
      effectiveTo: fieldSummary(program.terms?.effectiveTo),
      applicability: program.applicability?.state ?? "unknown",
      currentness: program.currentness ?? "unknown",
    }];
  });
  const bonusReviewRecords = walletRepository.listWalletRecords(owner, { recordType: "bonus_contract", limit: 100 })
    .filter((record) => record.data.catalogHint?.kind === "issuer_acquisition_offer_review" &&
      record.data.catalogHint.productId === product.id);
  const issuerBonusReview = bonusReviewRecords.length === 1 ? bonusReviewRecords[0].data : null;
  const matchedBenefitIds = new Set(extractedSources.flatMap(({ terms }) => (terms?.candidates ?? [])
    .filter((candidate) => candidate.matchedPassageCount > 0).map((candidate) => candidate.benefitId)));
  const candidateSummaries = matching.map((record) => {
    const benefitId = record.data.catalogHint.benefitId;
    const issuerTerms = record.data.catalogHint.issuerTerms;
    const termFields = issuerTerms?.terms ?? {};
    const fieldStates = Object.fromEntries(Object.entries(termFields).map(([name, field]) => {
      if (!field || typeof field !== "object" || typeof field.state !== "string") return [name, "not_modeled"];
      const candidates = Array.isArray(field.candidates) ? field.candidates : field.value == null ? [] : [field.value];
      return [name, `${field.state}:${candidates.length}`];
    }));
    return {
      benefitId,
      matchState: matchedBenefitIds.has(benefitId) ? "source_match_unconfirmed" : "no_source_match",
      amountKind: termFields.amountKind?.value ?? null,
      amountScheduleCandidates: termFields.amountSchedule?.candidates ?? [],
      discountRateCandidates: termFields.discountRate?.candidates ?? [],
      coverageLimitCandidates: termFields.coverageLimits?.candidates ?? [],
      deductibleCandidates: termFields.deductibles?.candidates ?? [],
      rewardRateCandidates: termFields.rewardRate?.candidates ?? [],
      fieldStates,
      applicability: issuerTerms?.applicability?.state ?? "unknown",
    };
  });
  const revisionCount = db.prepare(`SELECT COUNT(*) AS count FROM wallet_record_revisions
    WHERE record_ref IN (SELECT record_ref FROM wallet_records WHERE record_type = 'benefit' AND owner_id = ?)`)
    .get(owner.userId).count;
  const sourceStates = db.prepare(`SELECT source_id AS sourceId, source_url AS url, last_success_at AS lastSuccessAt, next_attempt_at AS nextAttemptAt,
    last_error_code AS lastErrorCode FROM issuer_benefit_source_state WHERE product_id = ? ORDER BY source_url`).all(product.id);
  const sourceStateById = new Map(sourceStates.map((row) => [row.sourceId, row]));
  const output = {
    capturedAt: now,
    qualification: "engineering_only_synthetic_household",
    credentialsOmitted: true,
    sourceRequests: snapshots.map((snapshot) => ({
      url: snapshot.sourceUrl,
      status: sourceStateById.get(snapshot.sourceId)?.lastSuccessAt ? 200 : null,
      lastErrorCode: sourceStateById.get(snapshot.sourceId)?.lastErrorCode ?? null,
      parserVersion: snapshot.parserVersion,
      sha256: snapshot.sha256,
      sourceAsOf: snapshot.sourceAsOf,
    })),
    sourceCoverage: {
      matchedBenefits: matchedBenefitIds.size,
      catalogBenefits: product.benefits.length,
      coverage: matchedBenefitIds.size === product.benefits.length
        ? "all_catalog_benefits_have_some_match_in_scoped_public_sources"
        : matchedBenefitIds.size === 0 ? "none" : "partial",
      requiredSourceUrls,
      perSource: extractedSources.map(({ snapshot, terms }) => ({
        url: snapshot.sourceUrl,
        sourceAsOf: snapshot.sourceAsOf,
        parserVersion: snapshot.parserVersion,
        matchedBenefits: terms?.coverage?.matchedBenefits ?? 0,
        catalogBenefits: terms?.coverage?.totalCatalogBenefits ?? 0,
      })),
      sourceStates: sourceStates.map((state) => ({ ...state,
        productRelevant: isIssuerBenefitSourceProductRelevant(product, state.url) })),
      excludedUnrelatedSourceCount: matching[0]?.data.catalogHint.issuerTerms?.coverage?.excludedUnrelatedSourceCount ?? 0,
      structuredFieldCoverage: Object.fromEntries(Object.keys(candidateSummaries[0]?.fieldStates ?? {}).map((field) => {
        const values = candidateSummaries.map((item) => {
          const [state = "not_modeled", count = "0"] = item.fieldStates[field]?.split(":") ?? [];
          return { state, candidateCount: Number(count) || 0 };
        });
        return [field, {
          candidateCount: values.reduce((sum, value) => sum + value.candidateCount, 0),
          currentOrDisputedRecords: values.filter((value) => value.state === "observed_unconfirmed" || value.state === "disputed").length,
          staleRecords: values.filter((value) => value.state === "stale").length,
          unknownWithCandidates: values.filter((value) => value.state === "unknown" && value.candidateCount > 0).length,
          unknownWithoutCandidates: values.filter((value) => value.state === "unknown" && value.candidateCount === 0).length,
          total: values.length,
        }];
      })),
      fetchedUrlCount: fetchedUrls.length,
    },
    candidateSummaries,
    rewardProgramSnapshots,
    offerPreparation: {
      sourceSnapshotsWithOfferCandidates: acquisitionOfferSnapshots,
      persistedPrivateReviewRecordCount: bonusReviewRecords.length,
      ownerConfirmedTerms: issuerBonusReview?.ownerConfirmedTerms ?? null,
      projectedWindowMonths: issuerBonusReview?.catalogHint?.windowMonths ?? null,
      projectedWindowDays: issuerBonusReview?.catalogHint?.windowDays ?? null,
      projectedIssuerOfferCandidates: issuerBonusReview?.catalogHint?.issuerOffers?.candidates?.map((candidate) => ({
        rewardKind: candidate.rewardKind,
        rewardUnitLabel: candidate.rewardUnitLabel,
        rewardUnits: candidate.rewardUnits,
        rewardMinor: candidate.rewardMinor,
        minimumSpendMinor: candidate.minimumSpendMinor,
        windowMonths: candidate.windowMonths,
        windowDays: candidate.windowDays,
        startsOn: candidate.startsOn,
        endsOn: candidate.endsOn,
        effectiveDateState: candidate.effectiveDateState,
        applicability: candidate.applicability?.state ?? "unknown",
        corroboratingSourceCount: candidate.corroboratingSourceCount,
      })) ?? [],
      replayProbeAttempted: replayProbe.attempted,
      replayProbeChanged: replayProbe.changed ?? false,
      note: "Public offer evidence is automatically persisted to a private synthetic review record; it is not the cardholder's accepted or personalized offer.",
    },
    persistence: {
      preparedDrafts: preparation.createdCount + preparation.alreadyPreparedCount,
      persistedDrafts: matching.length,
      persistedCatalogBenefitIds: persistedIds.size,
      successfulSourceAcquisitions: acquisitions.filter((item) => item.success).length,
      failedSourceAcquisitions: acquisitions.filter((item) => !item.success).length,
      changedProjectionCount: acquisitions.reduce((sum, item) => sum + (item.propagatedCount ?? 0), 0),
      walletRevisionCount: revisionCount,
      snapshotCount: snapshots.length,
      applicabilityUnknownCount: matching.filter((record) => record.data.catalogHint.issuerTerms?.applicability?.state === "unknown").length,
      emergencyEvacuationCoverageLimitCount: emergency?.data.catalogHint.issuerTerms?.terms?.coverageLimits?.candidates?.length ?? 0,
      allPreparedDraftsReceivedProjection: matching.length === product.benefits.length && matching.every((record) => record.data.catalogHint.issuerTerms),
    },
    ownerEffort: {
      automaticBenefitDraftsCreatedOrReused: matching.length,
      manualRecordCreationActions: 0,
      applicabilityConfirmationsStillNeeded: matching.filter((record) =>
        record.data.catalogHint.issuerTerms?.applicability?.state !== "confirmed").length,
      qualificationOwnerInteractions: 0,
      note: "Synthetic qualification only; no household owner consent or personalized term confirmation was performed.",
    },
    exampleStructuredEvidence: {
      globalEntry: matching.find((record) => record.data.catalogHint.benefitId === "global-entry-tsa")?.data.catalogHint.issuerTerms?.terms?.amountSchedule ?? null,
      rentalInsurance: matching.find((record) => record.data.catalogHint.benefitId === "primary-rental-cdw")?.data.catalogHint.issuerTerms?.terms?.coverageLimits ?? null,
      emergencyEvacuation: matching.find((record) => record.data.catalogHint.benefitId === "emergency-evacuation")?.data.catalogHint.issuerTerms?.terms ?? null,
    },
  };
  console.log(JSON.stringify(output));
  const everyRequiredSourceSucceeded = requiredSourceUrls.every((url) => sourceStates.some((state) => state.url === url && state.lastSuccessAt));
  if (!everyRequiredSourceSucceeded || output.persistence.persistedDrafts !== product.benefits.length ||
      output.persistence.persistedCatalogBenefitIds !== product.benefits.length || !output.persistence.allPreparedDraftsReceivedProjection) {
    process.exitCode = 1;
  }
} finally {
  close();
}
