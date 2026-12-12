import { randomBytes, randomUUID } from "node:crypto";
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
import { isIssuerBenefitSourceProductRelevant, issuerBenefitSourceCandidates } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";

const PRODUCT_IDS = [
  "us-chase-sapphire-reserve",
  "us-chase-ritz-carlton-rewards",
  "us-icbc-us-premier-visa-signature",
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
const capturedAt = new Date().toISOString();
const catalogSnapshot = JSON.parse(readFileSync(new URL("../../packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json", import.meta.url), "utf8"));
const fieldNames = ["amountKind", "amountMinor", "amountSchedule", "rewardRate", "rewardUnits", "coverageLimits", "deductibles",
  "currency", "cadence", "enrollmentRequirement", "merchantConstraints", "eligibility", "exclusions", "renewal",
  "expiration", "reversalConditions", "effectiveFrom", "effectiveTo"];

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
    const cryptor = createPayloadCryptor({ activeKeyId: `issuer-source-${productId}`, resolveKey: () => Buffer.alloc(32, 0x6d) });
    let walletRepository = captureWalletUpdateFailures(createWalletRepository(db, cryptor), walletUpdateFailures);
    walletRepository.createWalletRecord(owner, {
      recordRef: cardRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: cardRef, lifecycle: "active", issuer: product.issuer, product: product.name,
        catalogProductId: product.id, catalogSnapshotVersion: getCardCatalogMetadata().version },
      clientActionId: randomUUID(), now: capturedAt,
    });
    const fetchedUrls = [];
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url, options) => {
        fetchedUrls.push(String(url));
        return fetch(url, options);
      },
    });
    const preparation = await worker.runOneTick({ now: capturedAt });
    if (preparation.kind !== "catalog_benefit_preparation") throw new Error(`benefit_draft_preparation_failed:${productId}`);
    const catalogSourceCount = issuerBenefitSourceCandidates(product).length;
    const acquisitions = [];
    for (let tick = 0; tick < catalogSourceCount + 10; tick += 1) {
      const tickAt = new Date(Date.parse(capturedAt) + tick).toISOString();
      const acquisition = await worker.runOneTick({ now: tickAt });
      if (!acquisition.attempted) break;
      acquisitions.push(acquisition);
    }

    // Prove SQLCipher file persistence and repository decryption across a real
    // close/reopen boundary before measuring any prepared benefit records.
    db.close();
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    walletRepository = captureWalletUpdateFailures(createWalletRepository(db, cryptor), walletUpdateFailures);
    const benefits = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 200 })
      .filter((record) => record.data.accountId === cardRef && record.data.catalogHint?.productId === product.id);
    const snapshots = db.prepare(`SELECT snapshot_id AS snapshotRef, source_id AS sourceId, source_url AS sourceUrl,
      content_sha256 AS contentSha256,
      source_as_of AS sourceAsOf, parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE product_id = ? ORDER BY captured_at DESC`).all(product.id);
    const sources = snapshots.map((snapshot) => {
      const terms = JSON.parse(snapshot.termsJson);
      return {
        url: snapshot.sourceUrl,
        contentSha256: snapshot.contentSha256,
        sourceAsOf: terms.source?.sourceAsOf ?? snapshot.sourceAsOf,
        sourceAsOfPrecision: terms.source.sourceAsOfPrecision ?? null,
        sourceEffectiveFrom: terms.source.sourceEffectiveFrom ?? null,
        sourceAsOfStoredDate: snapshot.sourceAsOf,
        parserVersion: snapshot.parserVersion,
        matchedBenefits: terms.coverage?.matchedBenefits ?? 0,
      };
    });
    const matchedBenefitIds = new Set(snapshots.flatMap((snapshot) => JSON.parse(snapshot.termsJson).candidates
      .filter((candidate) => candidate.matchedPassageCount > 0).map((candidate) => candidate.benefitId)));
    const issuerTermSources = benefits.find((record) => record.data.catalogHint.issuerTerms)
      ?.data.catalogHint.issuerTerms.sources ?? [];
    const sourceStates = db.prepare(`SELECT source_url AS url, last_success_at AS lastSuccessAt, last_error_code AS lastErrorCode
      FROM issuer_benefit_source_state WHERE product_id = ? ORDER BY source_url`).all(product.id)
      .map((state) => ({ ...state, productRelevant: isIssuerBenefitSourceProductRelevant(product, state.url) }));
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
      successfulAcquisitions: acquisitions.filter((item) => item.success).length,
      failedAcquisitions: acquisitions.filter((item) => !item.success).length,
      failedSources: acquisitions.flatMap((item, index) => item.success ? [] : [{ url: fetchedUrls[index] ?? null, code: item.errorCode ?? "unknown" }]),
      propagatedDraftUpdates: acquisitions.reduce((sum, item) => sum + (item.propagatedCount ?? 0), 0),
      walletProjectionWriteFailures: walletUpdateFailures.map((failure) => ({
        benefitId: benefits.find((record) => record.recordRef === failure.recordRef)?.data.catalogHint?.benefitId ?? null,
        code: failure.code,
      })),
      sources,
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
const benefitProducts = catalogSnapshot.products.map(({ id }) => getCardCatalogProductById(id)).filter((product) => product?.benefits.length > 0);
const productsWithoutSourceCandidate = benefitProducts.filter((product) => issuerBenefitSourceCandidates(product).length === 0);
const catalogSourceCandidateCoverage = {
  catalogVersion: catalogSnapshot.catalogVersion,
  catalogProducts: catalogSnapshot.products.length,
  benefitProducts: benefitProducts.length,
  productsWithAtLeastOneAllowlistedSource: benefitProducts.length - productsWithoutSourceCandidate.length,
  productsWithoutSourceCandidate: productsWithoutSourceCandidate.length,
  candidateUrlCount: benefitProducts.reduce((sum, product) => sum + issuerBenefitSourceCandidates(product).length, 0),
  missingProductIds: productsWithoutSourceCandidate.map((product) => product.id).sort(),
  qualificationLimit: "URL-candidate inventory only; it does not establish URL reachability, source acquisition, term coverage, or applicability.",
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
const output = {
  qualification: "engineering_only_synthetic_households_public_official_sources",
  databaseQualification: `${results.length}_encrypted_file_backed_sqlite_databases_closed_reopened_and_read_back`,
  capturedAt,
  credentialsOmitted: true,
  noFinancialOrMerchantActionsSubmitted: true,
  sourceSectionBoundaryRegression: "covered by tests/wallet/issuer-benefit-intelligence.test.mjs",
  catalogSourceCandidateCoverage,
  structuredFieldCoverage,
  precisionCaveat: "No independent human adjudication of every public-source passage was performed; candidate matches are not verified issuer applicability.",
  sourceCoverage: results,
  ownerEffort: {
    catalogCardScenarios: results.length,
    automaticBenefitDrafts: results.reduce((sum, item) => sum + item.preparedDrafts, 0),
    manualRecordCreationActions: 0,
    qualificationOwnerInteractions: 0,
    personalizedApplicabilityDecisionsRemaining: results.reduce((sum, item) => sum + item.ownerEffort.personalizedApplicabilityDecisionsRemaining, 0),
    elapsedTimeSavingsBaseline: "not measured",
  },
};
console.log(JSON.stringify(output));
if (results.some((item) => item.persistedDrafts !== item.catalogBenefits)) process.exitCode = 1;
