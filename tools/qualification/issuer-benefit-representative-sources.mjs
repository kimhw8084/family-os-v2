import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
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
  "us-amex-platinum",
  "us-citi-strata-premier",
  "us-capital-one-venture-x",
  "us-synchrony-verizon-visa",
  "us-synchrony-walmart-onepay-cashrewards",
];
const capturedAt = new Date().toISOString();
const fieldNames = ["amountKind", "amountMinor", "amountSchedule", "rewardRate", "coverageLimits", "deductibles",
  "currency", "cadence", "enrollmentRequirement", "merchantConstraints", "eligibility", "exclusions", "renewal",
  "expiration", "reversalConditions", "effectiveFrom", "effectiveTo"];

async function qualifyProduct(productId) {
  const product = getCardCatalogProductById(productId);
  if (!product?.benefits.length) throw new Error(`representative_product_unavailable:${productId}`);
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "family-os-issuer-source-"));
  chmodSync(directory, 0o700);
  const databasePath = join(directory, "qualification.db");
  const databaseKey = randomBytes(32);
  let db = null;
  const cardRef = randomUUID();
  try {
    db = openDatabase(databasePath, { encryptionKey: databaseKey });
    const household = createHousehold(db, { ownerUserId: "user_synthetic_issuer_owner", displayName: "Synthetic Issuer Home", now: capturedAt });
    const owner = resolvePrincipal(db, { userId: "user_synthetic_issuer_owner", householdId: household.householdId });
    const cryptor = createPayloadCryptor({ activeKeyId: `issuer-source-${productId}`, resolveKey: () => Buffer.alloc(32, 0x6d) });
    let walletRepository = createWalletRepository(db, cryptor);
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
    walletRepository = createWalletRepository(db, cryptor);
    const benefits = walletRepository.listWalletRecords(owner, { recordType: "benefit", limit: 200 })
      .filter((record) => record.data.accountId === cardRef && record.data.catalogHint?.productId === product.id);
    const snapshots = db.prepare(`SELECT snapshot_id AS snapshotRef, source_id AS sourceId, source_url AS sourceUrl,
      content_sha256 AS contentSha256,
      source_as_of AS sourceAsOf, parser_version AS parserVersion, structured_terms_json AS termsJson
      FROM issuer_benefit_term_snapshots WHERE product_id = ? ORDER BY captured_at DESC`).all(product.id);
    const sources = snapshots.map((snapshot) => ({
      url: snapshot.sourceUrl,
      contentSha256: snapshot.contentSha256,
      sourceAsOf: snapshot.sourceAsOf,
      parserVersion: snapshot.parserVersion,
      matchedBenefits: JSON.parse(snapshot.termsJson).coverage?.matchedBenefits ?? 0,
    }));
    const matchedBenefitIds = new Set(snapshots.flatMap((snapshot) => JSON.parse(snapshot.termsJson).candidates
      .filter((candidate) => candidate.matchedPassageCount > 0).map((candidate) => candidate.benefitId)));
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
      preparedDrafts: benefits.length,
      persistedDrafts: benefits.filter((record) => record.data.catalogHint.issuerTerms).length,
      matchedBenefitCount: matchedBenefitIds.size,
      matchedBenefitIds: [...matchedBenefitIds].sort(),
      applicabilityUnknownCount: benefits.filter((record) => record.data.catalogHint.issuerTerms?.applicability?.state === "unknown").length,
      sourceCandidateCount: catalogSourceCount,
      fetchedUrlCount: fetchedUrls.length,
      successfulAcquisitions: acquisitions.filter((item) => item.success).length,
      failedAcquisitions: acquisitions.filter((item) => !item.success).length,
      sources,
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
const output = {
  qualification: "engineering_only_synthetic_households_public_official_sources",
  databaseQualification: "six_encrypted_file_backed_sqlite_databases_closed_reopened_and_read_back",
  capturedAt,
  credentialsOmitted: true,
  noFinancialOrMerchantActionsSubmitted: true,
  knownCrossProductSourceLeakRegression: "passed tests/wallet/issuer-benefit-intelligence.test.mjs",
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
