import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { activateControl } from "../helpers/activate-control.ts";
import { resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createPayloadCryptoFromEnvironment } from "../../packages/platform/runtime/payload-crypto.mjs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createIssuerBenefitIntelligenceWorker } from "../../packages/modules/wallet/issuer-benefit-worker.mjs";
import { getCardCatalogMetadata, getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { ISSUER_BENEFIT_INTELLIGENCE_VERSION, issuerBenefitSourceCandidates } from "../../packages/modules/wallet/issuer-benefit-intelligence.mjs";
import { catalogBenefitDraftCommands } from "../../packages/modules/wallet/src/catalog-benefit-drafts.ts";
import { validateBenefitDefinition } from "../../packages/modules/wallet/src/benefit-workflow.ts";
import { createArtifactMetadata, createImportBatch } from "../../packages/platform/sources/index.mjs";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
const NOW = "2026-12-06T12:00:00.000Z";
const PRODUCT_ID = "us-amex-blue-cash-everyday";

function dateOnlyOffset(date, days) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

async function productFromPinnedCatalog() {
  const bytes = await readFile(join(process.cwd(), "packages/modules/wallet/catalog/us-credit-products-opencard-db-0.4.2.json"), "utf8");
  return JSON.parse(bytes).products.find((item) => item.id === PRODUCT_ID);
}

async function seedCleanEvidence() {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const contentSha256 = createHash("sha256").update("synthetic-benefit-catalog-evidence:" + randomUUID()).digest("hex");
    const batch = createImportBatch(db, principal, {
      idempotencyKey: "catalog-benefit-e2e-" + randomUUID(), contentSha256, inputMime: "text/plain", inputSizeBytes: 64,
      parserId: "synthetic.e2e_fixture", parserVersion: "1", now: NOW,
    });
    const blobRef = "blob:" + randomUUID();
    const artifact = createArtifactMetadata(db, principal, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: "text/plain", declaredMimeType: "text/plain",
      byteSize: 64, receivedAt: NOW, capturedAt: NOW, encryptedBlobRef: blobRef, now: NOW,
    });
    db.prepare(`INSERT INTO encrypted_artifact_blobs
      (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
      VALUES (?, ?, ?, ?, ?, 64, ?, 'present', ?)`).run(
      blobRef, artifact.artifactId, principal.householdId, principal.userId,
      "catalog-benefit-" + artifact.artifactId, `blob-${randomUUID()}.json`, NOW,
    );
    db.prepare(`INSERT INTO artifact_scan_evidence
      (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
      VALUES (?, ?, ?, ?, ?, 'synthetic-e2e', '1', 'fixture-only', 'clean', 'synthetic_fixture_only', ?)`).run(
      randomUUID(), artifact.artifactId, principal.householdId, principal.userId, contentSha256, NOW,
    );
    db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);
    return artifact.artifactId;
  } finally { db.close(); payloadCrypto.close(); }
}

async function seedIssuerTerms(benefitRef, freshness, { matchedBenefit = true, disputedEffectiveTo = false, staleEdition = false,
  deductibleAmountMinor = null, discountRateBps = null, benefitUnitQuantity = null, activationDeadline = null } = {}) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const walletRepository = createWalletRepository(db, {
      sealJson: payloadCrypto.cryptor.sealJson,
      openJson: payloadCrypto.cryptor.openJson,
    });
    const record = walletRepository.readWalletRecord(principal, benefitRef);
    const sourceUrl = "https://www.americanexpress.com/us/credit-cards/card/blue-cash-everyday/";
    const snapshotRef = randomUUID();
    const capturedAt = new Date().toISOString();
    const evidence = [{ sourceUrl, capturedAt, quote: "Synthetic statement credit clause.", snapshotRef }];
    const valueField = (value, candidates = Array.isArray(value) ? value : [value]) => freshness === "fresh"
      ? { state: "observed_unconfirmed", value, candidates, evidence, reason: "Synthetic official-source candidate; personalized terms remain unverified." }
      : { state: "stale", value: null, candidates, evidence, reason: "Synthetic source fixture older than the freshness window." };
    const unknown = { state: "unknown", value: null, candidates: [], evidence: [], reason: "Synthetic source field unavailable." };
    const sourceAsOf = staleEdition ? "2026-09" : null;
    const sourceDateEvidence = staleEdition
      ? [{ sourceUrl, capturedAt: "2026-10-01T12:00:00.000Z", quote: "Guide To Benefits – 09/2026", snapshotRef }]
      : [];
    const effectiveDateEvidence = staleEdition
      ? [{ sourceUrl, capturedAt: "2026-10-01T12:00:00.000Z", quote: "These programs and coverages are effective on March 23, 2023.", snapshotRef }]
      : [];
    const issuerTerms = {
      state: "source_candidates_unconfirmed", capturedAt, sourceAsOf: null,
      explicitEffectiveDatesOnly: true, applicability: { state: "unknown", value: null },
      sources: [{ url: sourceUrl, discoveredFromUrl: "https://www.americanexpress.com/us/credit-cards/",
        snapshotRef, capturedAt, sourceAsOf,
        sourceAsOfPrecision: staleEdition ? "month" : null,
        sourceAsOfEvidence: sourceDateEvidence,
        sourceEffectiveFrom: staleEdition ? "2023-03-23" : null,
        sourceEffectiveFromEvidence: effectiveDateEvidence,
        editionFreshness: staleEdition ? "stale" : "unknown", matchedBenefit, freshness }],
      terms: {
        amountKind: valueField("statement_credit"), amountMinor: valueField("7000"),
        amountSchedule: valueField([{ amountMinor: "7000", currency: "USD", kind: "statement_credit", cadence: "monthly", scope: "each enrolled account" }]),
        rewardRate: valueField([{ basis: "units_per_spend", unit: "Synthetic Points", rewardUnits: "2", spendMinor: "100", spendCurrency: "USD", cadence: "monthly", scope: "synthetic eligible purchases" }]),
        rewardUnits: { state: "unknown", value: null,
          candidates: [{ basis: "fixed_award", rewardUnits: "15000", unit: "points", cadence: "annual_unspecified", scope: "annual issuer award; account anniversary unknown" }],
          evidence, reason: "The source award has no explicit effective dates." },
        discountRate: discountRateBps === null ? unknown : valueField([{ basis: "percentage_discount", percentBps: String(discountRateBps), scope: "Synthetic companion discount clause; applicability remains unknown." }]),
        benefitUnits: benefitUnitQuantity === null ? unknown : valueField([{ quantity: String(benefitUnitQuantity), unit: "checked bags", scope: "Synthetic eligible flight entitlement; applicability remains unknown." }]),
        sourceClauses: valueField(["Synthetic source clause retained verbatim for review."]),
        coverageLimits: unknown,
        deductibles: deductibleAmountMinor === null ? unknown : {
          ...valueField([{ amountMinor: String(deductibleAmountMinor), currency: "USD", scope: "source scope not stated" }]),
          evidence: [{ ...evidence[0], quote: "Synthetic policy deductible clause; policy scope is unstated." }],
        },
        currency: valueField("USD"), cadence: valueField("monthly"), enrollmentRequirement: valueField("required"),
        enrollmentDeadline: activationDeadline === null ? unknown : {
          ...valueField(activationDeadline),
          evidence: [{ ...evidence[0], quote: `Synthetic source says activate by ${activationDeadline}.` }],
        },
        merchantConstraints: unknown, eligibility: valueField(["Primary cardmembers only."]), exclusions: unknown,
        rewardExclusions: freshness === "fresh"
          ? { ...valueField(["Synthetic qualifying purchases do not earn points."]),
            evidence: [{ ...evidence[0], quote: "Synthetic qualifying purchases do not earn points." }] }
          : unknown,
        renewal: unknown, expiration: unknown,
        reversalConditions: freshness === "fresh" ? valueField(["Synthetic statement-credit reversal clause."])
          : { state: "stale", value: null, candidates: ["Synthetic statement-credit reversal clause."], evidence, reason: "Synthetic source fixture older than the freshness window." },
        effectiveFrom: valueField("2026-01-01"),
        effectiveTo: disputedEffectiveTo ? { state: "disputed", value: null, candidates: ["2026-12-31", "2027-12-31"], evidence, reason: "Synthetic conflicting end dates." } : valueField("2027-12-31"),
      },
      coverage: { status: "partial", matchedSourceCount: 1, checkedSourceCount: 1, totalKnownBenefitSources: 2, note: "Synthetic fixture; public source coverage is partial." },
    };
    walletRepository.updateWalletRecord(principal, benefitRef, {
      expectedVersion: record.version, clientActionId: randomUUID(),
      data: { ...record.data, catalogHint: { ...record.data.catalogHint, issuerTerms } }, status: record.status, now: NOW,
    });
  } finally { db.close(); payloadCrypto.close(); }
}

async function seedCardRewardTerms(productId, observations = null) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const product = getCardCatalogProductById(productId);
    const now = new Date().toISOString();
    const sourceObservations = observations ?? [{ sourceUrl: issuerBenefitSourceCandidates(product)[0], rewardUnits: "3" }];
    for (const observation of sourceObservations) {
      const sourceUrl = observation.sourceUrl;
      const sourceId = createHash("sha256").update(`${product.issuerId}\u0000${product.id}\u0000${sourceUrl}`).digest("hex");
      const contentSha256 = createHash("sha256").update(`synthetic-card-reward-rules:${randomUUID()}`).digest("hex");
      const snapshotRef = randomUUID();
      const rateCandidates = observation.rates ?? [{ basis: "units_per_spend", unit: "points", rewardUnits: observation.rewardUnits,
        spendMinor: "100", spendCurrency: "USD", cadence: null,
        scope: `Synthetic source rule: earn ${observation.rewardUnits} points for every USD 1 spent on eligible dining purchases. No effective date is stated.` }];
      const sourcedRates = rateCandidates.map((rate) => ({ ...rate, scope: rate.scope ?? "Synthetic source reward rate; effective date is unknown." }));
      const sourcePromotions = (observation.promotions ?? []).map((promotion) => ({ ...promotion,
        eligibility: promotion.eligibility ?? [], refundTreatment: promotion.refundTreatment ?? null,
        fulfillment: promotion.fulfillment ?? null, scope: promotion.scope ?? "Synthetic source promotion; no household applicability is established." }));
      const source = { url: sourceUrl, contentSha256, capturedAt: now, sourceAsOf: null, sourceAsOfPrecision: null,
        sourceEffectiveFrom: null, sourceEffectiveFromEvidence: [], effectiveDatePolicy: "explicit_source_dates_only" };
      const unknown = { state: "unknown", value: null, candidates: [], evidence: [], reason: "Synthetic fixture field is not stated." };
      const terms = {
        rewardRate: { state: sourcedRates.length ? "observed_unconfirmed" : "unknown", value: sourcedRates.length ? sourcedRates : null,
          candidates: sourcedRates, evidence: sourcedRates.map((rate) => ({ sourceUrl, contentSha256, capturedAt: now, quote: rate.scope })),
          reason: "Synthetic source clause; effective date and account applicability are unknown." },
        rewardPromotions: { state: sourcePromotions.length ? "observed_unconfirmed" : "unknown", value: sourcePromotions.length ? sourcePromotions : null,
          candidates: sourcePromotions, evidence: sourcePromotions.map((promotion) => ({ sourceUrl, contentSha256, capturedAt: now, quote: promotion.scope })),
          reason: "Synthetic public promotion candidate; household eligibility remains unknown." },
        eligibility: { ...unknown }, exclusions: { ...unknown }, refundTreatment: { ...unknown }, expiration: { ...unknown }, stacking: { ...unknown },
        effectiveFrom: { ...unknown }, effectiveTo: { ...unknown },
      };
      const structured = { version: ISSUER_BENEFIT_INTELLIGENCE_VERSION, source,
        cardRewardProgram: { state: "source_candidates_unconfirmed", sourceAsOf: null, sourceEffectiveFrom: null,
          sourceAsOfEvidence: [], sourceEffectiveFromEvidence: [], currentness: "unknown_until_explicit_source_edition_or_effective_date",
          applicability: { state: "unknown", value: null }, coverage: { status: "partial", matchedRateCount: sourcedRates.length,
            catalogCategoryCount: product.rewards.categories.length, note: "Synthetic E2E fixture only." }, terms }, candidates: [], coverage: { matchedBenefits: 0, totalCatalogBenefits: product.benefits.length } };
      db.prepare(`INSERT INTO issuer_benefit_source_state
        (source_id, issuer_id, product_id, source_url, last_attempt_at, last_success_at, next_attempt_at,
         last_content_sha256, last_error_code, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
        ON CONFLICT(source_id) DO UPDATE SET source_url = excluded.source_url,
          last_attempt_at = excluded.last_attempt_at, last_success_at = excluded.last_success_at,
          next_attempt_at = excluded.next_attempt_at, last_content_sha256 = excluded.last_content_sha256,
          last_error_code = NULL, updated_at = excluded.updated_at`)
        .run(sourceId, product.issuerId, product.id, sourceUrl, now, now, new Date(Date.parse(now) + 7 * 86_400_000).toISOString(), contentSha256, now);
      db.prepare(`INSERT INTO issuer_benefit_term_snapshots
        (snapshot_id, source_id, issuer_id, product_id, source_url, content_sha256, captured_at,
         source_as_of, parser_version, structured_terms_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`)
        .run(snapshotRef, sourceId, product.issuerId, product.id, sourceUrl, contentSha256, now,
          ISSUER_BENEFIT_INTELLIGENCE_VERSION, JSON.stringify(structured));
    }
  } finally { db.close(); payloadCrypto.close(); }
}

async function seedIssuerChangeAction({ conflictingCurrentSource = false } = {}) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const walletRepository = createWalletRepository(db, {
      sealJson: payloadCrypto.cryptor.sealJson,
      openJson: payloadCrypto.cryptor.openJson,
    });
    const actualNow = new Date();
    const reviewDate = actualNow.toISOString().slice(0, 10);
    const now = new Date(actualNow.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
    const initialEffectiveFrom = dateOnlyOffset(reviewDate, -365);
    const initialEffectiveTo = dateOnlyOffset(reviewDate, -1);
    const finalEffectiveTo = dateOnlyOffset(reviewDate, 365);
    const product = getCardCatalogProductById("us-amex-platinum");
    if (!product) throw new Error("Pinned synthetic issuer-benefit product is unavailable");
    db.prepare("DELETE FROM issuer_benefit_term_snapshots WHERE product_id = ?").run(product.id);
    db.prepare("DELETE FROM issuer_benefit_source_state WHERE product_id = ?").run(product.id);
    const benefit = product.benefits.find((item) => item.id === "uber-one");
    const sourceUrl = issuerBenefitSourceCandidates(product)[0];
    if (!benefit || !sourceUrl) throw new Error("Pinned synthetic issuer-benefit fixture is unavailable");
    const accountRef = randomUUID();
    const draft = catalogBenefitDraftCommands({ accountRef, productId: product.id, now }).drafts
      .find((item) => item.data.catalogHint.benefitId === benefit.id);
    if (!draft) throw new Error("Pinned synthetic issuer-benefit draft is unavailable");
    const confirmed = validateBenefitDefinition(draft.recordRef, {
      label: benefit.title, accountRef, currency: "USD", cap: "120.00", cadence: "calendar_annual",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: initialEffectiveFrom, effectiveTo: initialEffectiveTo,
      scope: "account", enrollmentRequirement: "required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: randomUUID(), sourceLabel: "Synthetic owner evidence", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
    }, { now, evidenceAvailable: true });
    walletRepository.createWalletRecord(principal, {
      recordRef: accountRef, recordType: "card_account", schemaVersion: 1, status: "active",
      data: { id: accountRef, lifecycle: "active", issuer: product.issuer, product: product.name, catalogProductId: product.id,
        catalogSnapshotVersion: getCardCatalogMetadata().version }, clientActionId: randomUUID(), now,
    });
    walletRepository.createWalletRecord(principal, {
      recordRef: draft.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: { ...confirmed, catalogHint: draft.data.catalogHint }, clientActionId: randomUUID(), now,
    });
    let currentAmount = "120";
    let conflictingAmount = null;
    let currentEffectiveFrom = initialEffectiveFrom;
    let currentEffectiveTo = initialEffectiveTo;
    const issuerBody = (amount) => `<p>Receive a $${amount} statement credit each calendar year after purchase of an auto-renewing Uber One membership. Enrollment required. Only primary cardmembers are eligible. Purchases made directly from Uber are eligible. Memberships purchased through third-party app stores do not qualify. The benefit renews each calendar year. Unused credits expire on account anniversary. We may reverse the credit if the membership purchase is refunded or canceled. Effective as of ${currentEffectiveFrom} and expires on ${currentEffectiveTo}.</p>`;
    const worker = createIssuerBenefitIntelligenceWorker(db, {
      walletRepository,
      fetchImpl: async (url) => {
        if (String(url) !== sourceUrl) throw new Error("synthetic_source_fixture_url_mismatch");
        const conflict = conflictingAmount === null ? "" : issuerBody(conflictingAmount);
        return new Response(`<html><body><h3>Up to $${currentAmount} Uber One Credit</h3>${issuerBody(currentAmount)}${conflict}</body></html>`, {
          status: 200, headers: { "content-type": "text/html" },
        });
      },
    });
    const prepared = await worker.runOneTick({ now });
    if (prepared.kind !== "catalog_benefit_preparation") throw new Error("Synthetic catalog drafts were not prepared");
    const acquired = await worker.runOneTick({ now });
    if (!acquired.success) throw new Error(`Synthetic issuer source acquisition failed: ${acquired.errorCode}`);
    const staleSnapshot = db.prepare("SELECT snapshot_id AS snapshotRef FROM issuer_benefit_term_snapshots WHERE product_id = ? ORDER BY captured_at ASC LIMIT 1").get(product.id);
    if (!staleSnapshot) throw new Error("Initial issuer snapshot was not persisted");
    currentAmount = "130";
    if (conflictingCurrentSource) conflictingAmount = "140";
    currentEffectiveFrom = reviewDate;
    currentEffectiveTo = finalEffectiveTo;
    const refreshedAt = actualNow.toISOString();
    const refreshed = await worker.runOneTick({ now: refreshedAt });
    if (!refreshed.success) throw new Error(`Synthetic changed issuer source refresh failed: ${refreshed.errorCode}`);
    return { benefitRef: draft.recordRef, accountRef, sourceUrl, capturedAt: now, staleSnapshotRef: staleSnapshot.snapshotRef,
      initialEffectiveFrom, initialEffectiveTo, currentEffectiveFrom, currentEffectiveTo };
  } finally { db.close(); payloadCrypto.close(); }
}

test("W1 benefit catalog batch review creates idempotent unknown drafts and confirms only with private evidence", async ({ page, request, playwright }, testInfo) => {
  test.setTimeout(90_000);
  const product = await productFromPinnedCatalog();
  expect(product?.benefits).toHaveLength(9);
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("Blue Cash Everyday");
  const productChoice = page.getByRole("button", { name: /Blue Cash Everyday.*American Express.*personal.*active listing/ }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText("Public outline · 9 benefit descriptions"), testInfo.project.name);
  await expect(page.getByRole("note")).toContainText("1 of 2 cited source URLs are withheld by the wallet’s sensitive-identifier filter");
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("9 benefit review drafts prepared; terms and applicability remain unknown");
  const cardsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(cardsResponse.status()).toBe(200);
  const account = (await cardsResponse.json()).records.find((item) => item.data.lastFour === lastFour);
  expect(account?.data.catalogProductId).toBe(PRODUCT_ID);
  expect(account?.data.catalogSourceCount).toBe(2);
  expect(account?.data.catalogSourceOmissionCount).toBe(1);
  const accountRef = account.recordRef;
  await seedCardRewardTerms(PRODUCT_ID);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const denied = await anonymous.post("/api/v1/wallet/benefits/catalog-drafts", { headers: { origin }, data: { accountRef } });
    expect(denied.status()).toBe(401);
  } finally { await anonymous.dispose(); }
  const wrongOrigin = await request.post("/api/v1/wallet/benefits/catalog-drafts", {
    headers: { origin: "https://attacker.invalid" }, data: { accountRef },
  });
  expect(wrongOrigin.status()).toBe(403);
  const inaccessible = await request.post("/api/v1/wallet/benefits/catalog-drafts", {
    headers: { origin }, data: { accountRef: randomUUID() },
  });
  expect(inaccessible.status()).toBe(404);

  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  await expect(cardRewardRules).toBeVisible();
  await expect(cardRewardRules).toContainText("3 points / USD 1.00 spend");
  await expect(cardRewardRules).toContainText("The issuer page states no edition or effective date");
  const rewardClause = cardRewardRules.locator("details").filter({ hasText: "Source clause" });
  await activateControl(page, rewardClause.locator("summary"), testInfo.project.name);
  await expect(rewardClause).toContainText("No effective date is stated");
  await page.screenshot({ path: testInfo.outputPath("card-reward-rules.png"), animations: "disabled", caret: "hide" });
  const outlines = page.locator(".wallet-catalog-outlines");
  await activateControl(page, outlines.locator("summary"), testInfo.project.name);
  const group = page.getByRole("region", { name: new RegExp(product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
  await expect(group).toBeVisible();
  await expect(group).toContainText("9 public benefit descriptions");
  const firstOutline = group.locator("li").filter({ hasText: product.benefits[0].title });
  await activateControl(page, firstOutline.getByRole("button", { name: /Review exact terms/ }), testInfo.project.name);
  const directForm = page.locator(".wallet-manual-entry").first();
  await expect(directForm).toHaveAttribute("open", "");
  await expect(directForm.locator(":scope > summary")).toHaveText("Review exact terms for this catalog hint");
  await expect(directForm).toContainText("Public hint · USD 7.00 monthly");
  await expect(directForm.getByLabel("Exact allowance in USD (optional)")).toHaveValue("");
  await expect(directForm.getByLabel("Exact allowance in USD (optional)")).toHaveAttribute("placeholder", "Exact issuer amount");
  await expect(directForm.getByLabel("Reset cadence")).toHaveValue("");
  await expect(directForm).toContainText("does not confirm your card’s benefit or eligibility");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-catalog-suggestion-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const automaticDrafts = await (await request.get("/api/v1/wallet/benefits?limit=100")).json();
  const draftsForCard = automaticDrafts.benefits.filter((item) => item.rule.accountId === accountRef && item.rule.catalogHint?.productId === PRODUCT_ID);
  expect(draftsForCard).toHaveLength(9, "saving the catalog card automatically persists its benefit review drafts");
  expect(draftsForCard.every((item) => item.rule.status === "unknown" && item.rule.ownerConfirmedTerms === false)).toBe(true);
  const firstDraft = draftsForCard.find((item) => item.rule.catalogHint?.benefitId === product.benefits[0].id);
  expect(firstDraft).toBeTruthy();
  await seedIssuerTerms(firstDraft.rule.id, "stale");
  const secondDraft = draftsForCard.find((item) => item.rule.catalogHint?.benefitId === product.benefits[1].id);
  expect(secondDraft).toBeTruthy();
  await seedIssuerTerms(secondDraft.rule.id, "fresh", { deductibleAmountMinor: "5000", discountRateBps: "5000", benefitUnitQuantity: "2" });
  const thirdDraft = draftsForCard.find((item) => item.rule.catalogHint?.benefitId === product.benefits[2].id);
  expect(thirdDraft).toBeTruthy();
  await seedIssuerTerms(thirdDraft.rule.id, "fresh", { matchedBenefit: false });
  const fourthDraft = draftsForCard.find((item) => item.rule.catalogHint?.benefitId === product.benefits[3].id);
  expect(fourthDraft).toBeTruthy();
  await seedIssuerTerms(fourthDraft.rule.id, "fresh", { disputedEffectiveTo: true });
  const fifthDraft = draftsForCard.find((item) => item.rule.catalogHint?.benefitId === product.benefits[4].id);
  expect(fifthDraft).toBeTruthy();
  await seedIssuerTerms(fifthDraft.rule.id, "fresh", { staleEdition: true });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const staleBenefitCard = page.locator(".wallet-card-row").filter({ hasText: firstDraft.rule.label });
  await staleBenefitCard.scrollIntoViewIfNeeded();
  const issuerTermsPanel = staleBenefitCard.locator(".wallet-benefit-issuer-terms");
  await expect(issuerTermsPanel).toContainText("All source fetches are stale.");
  await expect(issuerTermsPanel).toContainText("Effective dates: from stale · through stale.");
  await expect(issuerTermsPanel).toContainText("Amount schedule evidence stale; historical candidates are not shown as current.");
  await expect(issuerTermsPanel).toContainText("Historical reversal terms · stale: Synthetic statement-credit reversal clause.");
  await expect(issuerTermsPanel).not.toContainText("USD 70.00", "stale monetary candidates must not look current in the household UI");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-stale-source-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const sourceDisclosure = issuerTermsPanel.locator("details");
  await activateControl(page, sourceDisclosure.locator("summary"), testInfo.project.name);
  await expect(sourceDisclosure).toContainText("linked from www.americanexpress.com");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-linked-source-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  await expect(issuerTermsPanel.locator("blockquote").first()).toContainText("Synthetic statement credit clause.");
  const freshBenefitCard = page.locator(".wallet-card-row").filter({ hasText: secondDraft.rule.label });
  await freshBenefitCard.scrollIntoViewIfNeeded();
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText("Source fetches checked within 45 days. 1 issuer edition date is not stated.");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText("Source-stated amount schedule: USD 70.00 statement credit · monthly · each enrolled account.");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText(
    "Policy deductible candidates · unconfirmed: USD 50.00 · source scope not stated");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText(
    "Issuer discount candidate · effective dates and account applicability unknown: 50% · Synthetic companion discount clause");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText(
    "Issuer quantity candidate · account eligibility unknown: 2 checked bags");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText("Reversal terms · public source candidate: Synthetic statement-credit reversal clause.");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText("Source-stated reward rate: 2 Synthetic Points per USD 1.00 spend · monthly.");
  await expect(freshBenefitCard.locator(".wallet-benefit-issuer-terms")).toContainText(
    "Reward award candidate · effective date unknown: 15,000 points · annual unspecified · annual issuer award; account anniversary unknown");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-reward-units-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-fresh-source-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const deductibleAccessibility = await new AxeBuilder({ page }).include(".wallet-benefit-issuer-terms").analyze();
  expect(deductibleAccessibility.violations, JSON.stringify(deductibleAccessibility.violations)).toEqual([]);
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-deductible-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const freshSourceDisclosure = freshBenefitCard.locator(".wallet-benefit-issuer-terms details");
  await activateControl(page, freshSourceDisclosure.locator("summary"), testInfo.project.name);
  await expect(freshSourceDisclosure).toContainText("reward exclusions");
  await expect(freshSourceDisclosure).toContainText("source clauses · latest fetched snapshot");
  await expect(freshSourceDisclosure).toContainText("Synthetic qualifying purchases do not earn points.");
  await expect(freshSourceDisclosure).toContainText("Synthetic policy deductible clause; policy scope is unstated.");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-reward-exclusions-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  await activateControl(page, freshBenefitCard.getByRole("button", { name: "Review exact terms" }), testInfo.project.name);
  const freshReviewForm = page.locator(".wallet-manual-entry").first();
  await expect(freshReviewForm.getByLabel("Exact allowance in USD (optional)")).toHaveValue("70.00");
  await expect(freshReviewForm.getByLabel("Reset cadence")).toHaveValue("monthly");
  await activateControl(page, freshReviewForm.getByRole("button", { name: "Cancel review" }), testInfo.project.name);
  const unmatchedFreshBenefitCard = page.locator(".wallet-card-row").filter({ hasText: thirdDraft.rule.label });
  await activateControl(page, unmatchedFreshBenefitCard.getByRole("button", { name: "Review exact terms" }), testInfo.project.name);
  const unmatchedFreshReviewForm = page.locator(".wallet-manual-entry").first();
  await expect(unmatchedFreshReviewForm.getByLabel("Exact allowance in USD (optional)")).toHaveValue("");
  await expect(unmatchedFreshReviewForm.getByLabel("Reset cadence")).toHaveValue("");
  await activateControl(page, unmatchedFreshReviewForm.getByRole("button", { name: "Cancel review" }), testInfo.project.name);
  const disputedDateBenefitCard = page.locator(".wallet-card-row").filter({ hasText: fourthDraft.rule.label });
  await activateControl(page, disputedDateBenefitCard.getByRole("button", { name: "Review exact terms" }), testInfo.project.name);
  const disputedDateReviewForm = page.locator(".wallet-manual-entry").first();
  await expect(disputedDateReviewForm.getByLabel("Exact allowance in USD (optional)")).toHaveValue("");
  await expect(disputedDateReviewForm.getByLabel("Reset cadence")).toHaveValue("");
  await activateControl(page, disputedDateReviewForm.getByRole("button", { name: "Cancel review" }), testInfo.project.name);
  const staleEditionBenefitCard = page.locator(".wallet-card-row").filter({ hasText: fifthDraft.rule.label });
  await staleEditionBenefitCard.scrollIntoViewIfNeeded();
  const staleEditionPanel = staleEditionBenefitCard.locator(".wallet-benefit-issuer-terms");
  await expect(staleEditionPanel).toContainText("The issuer edition is stale; a recent fetch does not refresh it.");
  await expect(staleEditionPanel).toContainText("Amount schedule evidence stale; historical candidates are not shown as current.");
  await expect(staleEditionPanel).not.toContainText("Source-stated amount schedule:");
  await expect(staleEditionPanel).not.toContainText("USD 70.00", "stale monetary candidates stay out of the summary, while their dated source quotes remain reviewable");
  await activateControl(page, staleEditionPanel.locator("details summary"), testInfo.project.name);
  const staleEditionDisclosure = staleEditionPanel.locator("details");
  await expect(staleEditionDisclosure).toContainText(`amount schedule · latest fetched snapshot · captured ${new Date().toISOString().slice(0, 10)} · stale issuer edition`);
  await expect(staleEditionDisclosure).toContainText("issue month 2026-09 · programs effective from 2023-03-23");
  await expect(staleEditionDisclosure).toContainText("Guide To Benefits – 09/2026");
  await expect(staleEditionDisclosure).toContainText("program effective date");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-stale-edition-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  await activateControl(page, staleEditionBenefitCard.getByRole("button", { name: "Review exact terms" }), testInfo.project.name);
  const staleEditionReviewForm = page.locator(".wallet-manual-entry").first();
  await expect(staleEditionReviewForm.getByLabel("Exact allowance in USD (optional)")).toHaveValue("");
  await expect(staleEditionReviewForm.getByLabel("Reset cadence")).toHaveValue("");
  await activateControl(page, staleEditionReviewForm.getByRole("button", { name: "Cancel review" }), testInfo.project.name);
  await activateControl(page, outlines.locator("summary"), testInfo.project.name);
  await expect(group).toBeVisible();
  const accessibility = await new AxeBuilder({ page }).include(".wallet-catalog-outlines").analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations)).toEqual([]);
  const prepare = group.getByRole("button", { name: "Prepare missing reviews" });
  const createDrafts = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits/catalog-drafts") && response.request().method() === "POST");
  await activateControl(page, prepare, testInfo.project.name);
  const createDraftsResponse = await createDrafts;
  const createDraftsBody = await createDraftsResponse.json();
  expect(createDraftsResponse.status()).toBe(200);
  expect(createDraftsBody).toMatchObject({
    createdCount: 0, alreadyPreparedCount: 9, unsupportedCount: 0, totalProductBenefits: 9, applicability: "unknown", terms: "unknown",
  });
  await expect(page.locator(".form-message[role='status']")).toContainText("0 private review drafts prepared; 9 already existed");
  const firstDraftReview = page.locator(".wallet-benefit-catalog-draft")
    .filter({ hasText: product.benefits[0].title })
    .getByRole("button", { name: "Review exact terms" });
  await expect(firstDraftReview).toBeVisible();
  await activateControl(page, firstDraftReview, testInfo.project.name);
  const form = page.locator(".wallet-manual-entry").first();
  await expect(form).toHaveAttribute("open", "");
  await expect(form.getByLabel("Benefit name")).toHaveValue(product.benefits[0].title);
  await expect(form.getByLabel("Card account")).toHaveValue(accountRef);
  await expect(form.getByLabel("Exact allowance in USD (optional)")).toHaveValue("");
  await expect(form.getByLabel("Exact allowance in USD (optional)")).toHaveAttribute("placeholder", "Exact issuer amount");
  await expect(form.getByLabel("Reset cadence")).toHaveValue("");
  await expect(form.getByLabel("Private evidence reference")).toHaveValue("");
  await expect(form).toContainText("Private draft remains unknown until you confirm exact terms and evidence.");
  await expect(form).toContainText("1/2 citations withheld; source coverage partial.");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-catalog-draft-review-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });

  const draft = (await (await request.get("/api/v1/wallet/benefits?limit=100")).json()).benefits.find((item) =>
    item.rule.catalogHint?.productId === PRODUCT_ID && item.rule.catalogHint?.benefitId === product.benefits[0].id);
  expect(draft).toBeTruthy();
  const artifactRef = await seedCleanEvidence();
  await form.getByLabel("Exact allowance in USD (optional)").fill("120.00");
  await form.getByLabel("Reset cadence").selectOption("calendar_annual");
  await form.getByLabel("Issuer or account timezone").fill("America/Chicago");
  await form.getByLabel("Effective from (optional)").fill("2026-01-01");
  await form.locator('[name="enrollmentRequirement"]').selectOption("not_required");
  await form.getByLabel("Private evidence reference").fill(artifactRef);
  await form.getByLabel("Source label (optional)").fill("Synthetic private statement fixture");
  await form.getByLabel("Evidence as of (optional)").fill("2026-01-01");
  await form.getByLabel("I checked these exact terms against my private attachment.").check();
  const patchDraft = page.waitForResponse((response) => response.url().endsWith(`/api/v1/wallet/benefits/${draft.rule.id}`) && response.request().method() === "PATCH");
  await activateControl(page, form.getByRole("button", { name: "Save reviewed terms" }), testInfo.project.name);
  expect((await patchDraft).status()).toBe(200);

  const workspaceResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  expect(workspaceResponse.status()).toBe(200);
  const workspace = await workspaceResponse.json();
  const reviewed = workspace.benefits.find((item) => item.rule.id === draft.rule.id);
  expect(reviewed.version).toBe(draft.version + 1);
  expect(reviewed.rule).toMatchObject({ status: "confirmed", ownerConfirmedTerms: true, capMinor: 12_000, cadence: "calendar_annual", timezone: "America/Chicago" });
  expect(reviewed.rule.catalogHint).toMatchObject({ version: "opencard-db@0.4.2", applicability: "unknown", productId: PRODUCT_ID, sourceCount: 2, sourceOmissionCount: 1 });
  expect(reviewed.rule.catalogHint.sourceUrls).toHaveLength(1);
  expect(reviewed.balance.confirmedRemaining).toMatchObject({ minor: 12_000, currency: "USD" });
  expect(workspace.issuerUseCandidates).toEqual([]);
  expect(workspace.issuerPurchaseCandidates).toEqual([]);

  const replay = await request.post("/api/v1/wallet/benefits/catalog-drafts", { headers: { origin }, data: { accountRef } });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toMatchObject({ createdCount: 0, alreadyPreparedCount: 9, unsupportedCount: 0 });
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-catalog-review-saved-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});

test("A1 issuer activation deadlines render as source candidates without implying account applicability", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const { benefitRef } = await seedIssuerChangeAction();
  await seedIssuerTerms(benefitRef, "fresh", { activationDeadline: "2029-12-31" });
  await page.goto(`/wallet/benefits?benefitRef=${benefitRef}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const terms = page.locator(`.wallet-card-row[data-benefit-ref="${benefitRef}"] .wallet-benefit-issuer-terms`);
  await expect(terms).toBeVisible();
  await expect(terms).toContainText("Activation deadline: Dec 31, 2029.");
  await expect(terms).toContainText("Account applicability remains unknown.");
  await terms.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-activation-deadline-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});

test("W1 issuer change action opens a source-bound card review and refuses a stale snapshot reference", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const { benefitRef, accountRef, capturedAt, staleSnapshotRef, initialEffectiveFrom, initialEffectiveTo,
    currentEffectiveFrom, currentEffectiveTo } = await seedIssuerChangeAction();
  await page.goto("/actions", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  const reviewLink = page.locator(`ol[aria-label="Open household actions"] > li a[href="/wallet/benefits?benefitRef=${benefitRef}"]`);
  const reviewAction = reviewLink.locator("xpath=ancestor::li[1]");
  await expect(reviewAction).toContainText("Review issuer benefit terms");
  await expect(reviewLink).toHaveAttribute("href", `/wallet/benefits?benefitRef=${benefitRef}`);

  const workspaceResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  expect(workspaceResponse.status()).toBe(200);
  const workspace = await workspaceResponse.json();
  const seeded = workspace.benefits.find((item) => item.rule.id === benefitRef);
  expect(seeded).toBeTruthy();
  expect(seeded.rule.catalogHint.issuerTerms.terms.amountSchedule).toMatchObject({
    state: "observed_unconfirmed",
    value: [{ amountMinor: "13000", currency: "USD", kind: "statement_credit", cadence: "calendar_annual" }],
  });
  expect(seeded.rule.catalogHint.issuerTerms.sources.some((source) =>
    source.matchedBenefit === true && source.freshness === "fresh" && source.editionFreshness !== "stale")).toBe(true);
  const staleReview = await request.patch(`/api/v1/wallet/benefits/${benefitRef}`, {
    headers: { origin },
    data: {
      expectedVersion: seeded.version, clientActionId: randomUUID(),
      data: {
        label: seeded.rule.label, accountRef, currency: "USD", cap: "120.00", cadence: "calendar_annual",
        timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: initialEffectiveFrom, effectiveTo: initialEffectiveTo,
        scope: "account", enrollmentRequirement: "required", enrollmentState: "unknown", termsState: "unknown",
        sourceEvidenceRef: `familyos://issuer-benefit-snapshot/${staleSnapshotRef}`, sourceLabel: "Synthetic issuer source",
        sourceAsOf: capturedAt.slice(0, 10), ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
        issuerCreditMatch: null, issuerPurchaseMatch: null,
      },
    },
  });
  expect(staleReview.status()).toBe(422);
  expect(await staleReview.json()).toEqual({ error: "source_evidence_unavailable" });

  await activateControl(page, reviewLink, testInfo.project.name);
  await expect(page).toHaveURL(`/wallet/benefits?benefitRef=${benefitRef}`);
  const reviewFormDisclosure = page.locator(".wallet-benefits-workspace details.wallet-manual-entry").first();
  await expect(reviewFormDisclosure).toHaveAttribute("open", "");
  const form = reviewFormDisclosure.locator("form.wallet-form");
  await expect(form.getByLabel("Exact allowance in USD (optional)")).toHaveValue("130.00");
  await expect(form.getByLabel("Reset cadence")).toHaveValue("calendar_annual");
  await expect(form.getByLabel("Effective from (optional)")).toHaveValue(currentEffectiveFrom);
  await expect(form.getByLabel("Effective through (optional)")).toHaveValue(currentEffectiveTo);
  await expect(form.locator('select[name="enrollmentRequirement"]')).toHaveValue("required");
  await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveValue(/^familyos:\/\/issuer-benefit-snapshot\/[0-9a-f-]{36}$/i);
  await expect(form).toContainText("Official issuer source · www.americanexpress.com");
  await expect(form).toContainText("Private draft remains unknown until you confirm exact terms and evidence.");
  const reviewedBenefitRow = page.locator(".wallet-card-row").filter({ hasText: "Uber One credit" }).first();
  const issuerDisclosure = reviewedBenefitRow.locator(".wallet-benefit-issuer-terms details").filter({ hasText: "Source evidence" }).first();
  await activateControl(page, issuerDisclosure.locator("summary"), testInfo.project.name);
  await expect(issuerDisclosure).toContainText("Only primary cardmembers are eligible.");
  await expect(issuerDisclosure).toContainText("Memberships purchased through third-party app stores do not qualify.");
  await expect(issuerDisclosure).toContainText(/amount schedule · earlier captured snapshot · captured 20\d\d-\d\d-\d\d/i);
  await expect(issuerDisclosure).toContainText(/amount schedule · latest fetched snapshot · captured 20\d\d-\d\d-\d\d/i);
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-source-bound-review-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });

  await activateControl(page, form.getByLabel("I verified these official terms apply to this exact card account."), testInfo.project.name, "check");
  const save = page.waitForResponse((response) => response.url().endsWith(`/api/v1/wallet/benefits/${benefitRef}`) && response.request().method() === "PATCH");
  await activateControl(page, form.getByRole("button", { name: "Save reviewed terms" }), testInfo.project.name);
  const saved = await save;
  const savedBody = await saved.json();
  expect(saved.status(), JSON.stringify(savedBody)).toBe(200);
  expect(savedBody.issuerReviewCompleted).toBe(true);
  await expect(page.locator(".form-message[role='status']")).toContainText("Official-source candidate reviewed for this card");
  const afterResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  const after = (await afterResponse.json()).benefits.find((item) => item.rule.id === benefitRef);
  expect(after.rule).toMatchObject({ ownerConfirmedTerms: true, capMinor: 13_000, cadence: "calendar_annual", effectiveFrom: currentEffectiveFrom, effectiveTo: currentEffectiveTo });
  expect(after.rule.provenance).toMatchObject({ sourceId: "public-issuer-benefit-source", policyVersion: "wallet-benefit-official-source-review-v1" });
  expect(after.rule.provenance.evidenceRef).toMatch(/^familyos:\/\/issuer-benefit-snapshot\/[0-9a-f-]{36}$/i);
  expect(after.rule.catalogHint.issuerTerms.applicability.state).toBe("unknown");
  const completedActionsResponse = await request.get("/api/v1/actions?state=human_asserted&limit=500");
  expect(completedActionsResponse.status()).toBe(200);
  const completedReview = (await completedActionsResponse.json()).actions.find((item) =>
    item.title === "Review issuer benefit terms" && item.workflowHref === `/wallet/benefits?benefitRef=${benefitRef}`);
  expect(completedReview?.state).toBe("human_asserted");
});

test("W1 issuer conflict review shows only current effective competing schedules", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const { benefitRef } = await seedIssuerChangeAction({ conflictingCurrentSource: true });
  await page.goto(`/wallet/benefits?benefitRef=${benefitRef}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const terms = page.locator(".wallet-benefit-issuer-terms").filter({ hasText: "Conflicting current source schedules" }).first();
  await expect(terms).toBeVisible();
  const conflict = terms.locator("p").filter({ hasText: "Conflicting current source schedules" });
  await expect(conflict).toContainText("listed below");
  const schedules = terms.getByLabel("Current competing source schedules");
  await expect(schedules.getByRole("listitem")).toHaveCount(2);
  await expect(schedules).toContainText("USD 130.00 statement credit");
  await expect(schedules).toContainText("USD 140.00 statement credit");
  await expect(schedules).toContainText("Effective");
  await expect(schedules).toContainText("americanexpress.com");
  await expect(schedules).not.toContainText("USD 120.00");
  await expect(terms).toContainText("Account applicability remains unknown.");
  await schedules.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-source-conflict-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});

test("W1 card reward source disagreement stays visible without choosing a current rate", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-synchrony-walmart-onepay-cashrewards");
  const sourceUrls = issuerBenefitSourceCandidates(product);
  expect(sourceUrls.length).toBeGreaterThan(1);
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill(product.name);
  const productChoice = page.getByRole("button", { name: new RegExp(`${product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*${product.issuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(new RegExp(`Public outline · ${product.benefits.length} benefit descriptions`)), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText(`${product.benefits.length} benefit review drafts prepared; terms and applicability remain unknown`);
  const cardsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(cardsResponse.status()).toBe(200);
  const account = (await cardsResponse.json()).records.find((item) => item.data.lastFour === lastFour);
  expect(account?.data.catalogProductId).toBe(product.id);

  await seedCardRewardTerms(product.id, [
    { sourceUrl: sourceUrls[0], rewardUnits: "2" },
    { sourceUrl: sourceUrls[1], rewardUnits: "3" },
  ]);
  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  const cardRules = cardRewardRules.locator(".wallet-product-reward-list article").filter({ hasText: product.name });
  await expect(cardRules).toContainText("1 source disagreement");
  const disagreement = cardRules.locator(".wallet-product-reward-conflicts");
  await activateControl(page, disagreement.locator("summary"), testInfo.project.name);
  await expect(disagreement).toContainText("undated source disagreement");
  await expect(disagreement).toContainText("2 points / USD 1.00 spend");
  await expect(disagreement).toContainText("3 points / USD 1.00 spend");
  await expect(disagreement).toContainText("No current or personalized earning rate is selected.");
  await expect(disagreement).toContainText(new URL(sourceUrls[0]).hostname);
  await expect(disagreement).toContainText(new URL(sourceUrls[1]).hostname);
  await page.screenshot({ path: testInfo.outputPath("card-reward-source-disagreement.png"), animations: "disabled", caret: "hide" });
});

test("W1 card reward tiers from one source remain unresolved when their conditions are not extracted", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-icbc-us-premier-visa-signature");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill(product.name);
  const escapedProductName = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedIssuer = product.issuer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productChoice = page.getByRole("button", { name: new RegExp(`${escapedProductName}.*${escapedIssuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(`Public outline · ${product.benefits.length} benefit descriptions`), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("1 benefit review draft prepared; terms and applicability remain unknown");
  await seedCardRewardTerms(product.id, [{ sourceUrl, rates: [
    { basis: "percent_of_purchase", unit: "cash back", percentBps: "100", cadence: null,
      scope: "Synthetic source clause: EARN 1% cash back on every purchase *" },
    { basis: "percent_of_purchase", unit: "cash back", percentBps: "150", cadence: null,
      scope: "Synthetic source clause: EARN 1.5% cash back on every purchase *" },
    { basis: "percent_of_purchase", unit: "cash back", percentBps: "200", cadence: null,
      scope: "Synthetic source clause: EARN 2% cash back on every purchase *" },
  ] }]);
  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  const cardRules = cardRewardRules.locator(".wallet-product-reward-list article").filter({ hasText: product.name });
  await expect(cardRules).toContainText("1 unresolved rate variant");
  const variants = cardRules.locator(".wallet-product-reward-conflicts");
  await activateControl(page, variants.locator("summary"), testInfo.project.name);
  await expect(variants).toContainText("They may be separate tiers");
  await expect(variants).toContainText("1% cash back");
  await expect(variants).toContainText("1.5% cash back");
  await expect(variants).toContainText("2% cash back");
  await expect(variants).toContainText("no rate is selected.");
  await expect(variants).toContainText(new URL(sourceUrl).hostname);
  await page.screenshot({ path: testInfo.outputPath("card-reward-unresolved-tiers.png"), animations: "disabled", caret: "hide" });
});

test("W1 capped cash-back schedule shows the sourced cap and post-cap rate without selecting personal terms", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-amex-blue-business-cash");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill(product.name);
  const escapedProductName = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedIssuer = product.issuer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productChoice = page.getByRole("button", { name: new RegExp(`${escapedProductName}.*${escapedIssuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(new RegExp(`Public outline · ${product.benefits.length} benefit descriptions`)), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText(`${product.benefits.length} benefit review drafts prepared; terms and applicability remain unknown`);

  await seedCardRewardTerms(product.id, [{ sourceUrl, rates: [{ basis: "percent_of_purchase", unit: "cash back", percentBps: "200",
    cadence: "calendar_annual", capSpendMinor: "5000000", capSpendCadence: "calendar_annual", appliesAboveSpendMinor: "5000000",
    appliesAboveSpendCadence: "calendar_annual", aboveCapPercentBps: "100",
    scope: "Synthetic source clause: 2% cash back up to USD 50,000 per calendar year, then 1% above the cap." }] }]);
  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  const cardRules = cardRewardRules.locator(".wallet-product-reward-list article").filter({ hasText: product.name });
  await expect(cardRules).toContainText("account applicability unknown");
  const sourcedRate = cardRules.getByRole("list", { name: `${product.name} source reward rates` });
  const tier = sourcedRate.locator("li").filter({ hasText: "2% cash back" });
  await expect(tier).toContainText("up to USD 50,000.00 spend per calendar year");
  await expect(tier).toContainText("then 1% cash back above USD 50,000.00");
  await expect(tier).not.toContainText("first USD 50,000.00 per billing cycle");
  await expect(cardRules).not.toContainText("Current household earning rate");
  await page.screenshot({ path: join("evidence/screens", `card-reward-capped-tier-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const sourceClause = tier.locator("details");
  await activateControl(page, sourceClause.locator("summary"), testInfo.project.name);
  await expect(sourceClause).toContainText("Synthetic source clause");
});

test("W1 Amex Gold category caps retain the issuer-stated 1X post-cap rate", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-amex-gold");
  const sourceUrl = "https://www.americanexpress.com/us/credit-cards/card/gold-card/";
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("American Express Gold");
  const escapedProductName = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedIssuer = product.issuer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productChoice = page.getByRole("button", { name: new RegExp(`${escapedProductName}.*${escapedIssuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(`Public outline · ${product.benefits.length} benefit descriptions`), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await seedCardRewardTerms(product.id, [{ sourceUrl, rates: [
    { basis: "issuer_multiplier", unit: "points", multiplier: "4", capSpendMinor: "5000000", capSpendCadence: "calendar_annual",
      appliesAboveSpendMinor: "5000000", appliesAboveSpendCadence: "calendar_annual", aboveCapMultiplier: "1",
      scope: "4X points at restaurants worldwide. Per dollar spent on up to $50,000 in purchases per calendar year, then 1X points." },
    { basis: "issuer_multiplier", unit: "points", multiplier: "4", capSpendMinor: "2500000", capSpendCadence: "calendar_annual",
      appliesAboveSpendMinor: "2500000", appliesAboveSpendCadence: "calendar_annual", aboveCapMultiplier: "1",
      scope: "4X points at U.S. supermarkets. Per dollar spent on up to $25,000 in purchases per calendar year, then 1X points for the rest of the year." },
  ] }]);
  const benefitsResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  expect(benefitsResponse.ok()).toBeTruthy();
  const benefitsBody = await benefitsResponse.json();
  const persistedRewards = benefitsBody.cardIssuerRewards.find((item) => item.productId === product.id);
  expect(persistedRewards).toBeTruthy();
  expect(persistedRewards.sources[0].program.terms.rewardRate.candidates.map((rate) => [rate.capSpendMinor, rate.capSpendCadence,
    rate.appliesAboveSpendMinor, rate.appliesAboveSpendCadence, rate.aboveCapMultiplier])).toEqual([
    ["5000000", "calendar_annual", "5000000", "calendar_annual", "1"],
    ["2500000", "calendar_annual", "2500000", "calendar_annual", "1"],
  ]);
  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  const cardRules = cardRewardRules.locator(".wallet-product-reward-list article").filter({ hasText: product.name });
  const sourcedRates = cardRules.getByRole("list", { name: `${product.name} source reward rates` });
  const restaurant = sourcedRates.locator("li").filter({ hasText: "4× points" }).filter({ hasText: "USD 50,000.00" });
  await expect(restaurant).toContainText("up to USD 50,000.00 spend per calendar year");
  await expect(restaurant).toContainText("then 1× points above USD 50,000.00");
  const supermarket = sourcedRates.locator("li").filter({ hasText: "USD 25,000.00" });
  await expect(supermarket).toContainText("then 1× points above USD 25,000.00");
  await expect(cardRules).toContainText("account applicability unknown");
  await expect(cardRules).not.toContainText("Current household earning rate");
  const accessibility = await new AxeBuilder({ page }).include(".wallet-product-reward-intelligence").analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations)).toEqual([]);
  await page.screenshot({ path: join("evidence/screens", `card-reward-amex-post-cap-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});

test("W1 reward multiplier source conflicts remain visible with both tier schedules", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-amex-gold");
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill("American Express Gold");
  const escapedProductName = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedIssuer = product.issuer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productChoice = page.getByRole("button", { name: new RegExp(`${escapedProductName}.*${escapedIssuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(`Public outline · ${product.benefits.length} benefit descriptions`), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  const scope = "X points at restaurants worldwide, up to $50,000 per calendar year, then 1X points.";
  await seedCardRewardTerms(product.id, [
    { sourceUrl: "https://www.americanexpress.com/us/credit-cards/card/gold-card/", rates: [{ basis: "issuer_multiplier", unit: "points",
      multiplier: "4", capSpendMinor: "5000000", capSpendCadence: "calendar_annual", appliesAboveSpendMinor: "5000000",
      appliesAboveSpendCadence: "calendar_annual", aboveCapMultiplier: "1", scope: `4${scope}` }] },
    { sourceUrl: "https://www.americanexpress.com/en-us/account/get-started/gold/explore-benefits", rates: [{ basis: "issuer_multiplier", unit: "points",
      multiplier: "5", capSpendMinor: "5000000", capSpendCadence: "calendar_annual", appliesAboveSpendMinor: "5000000",
      appliesAboveSpendCadence: "calendar_annual", aboveCapMultiplier: "1", scope: `5${scope}` }] },
  ]);
  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRules = page.getByRole("region", { name: "Card reward rules" })
    .locator(".wallet-product-reward-list article").filter({ hasText: product.name }).last();
  await expect(cardRules).toContainText("1 source disagreement");
  const disagreement = cardRules.locator(".wallet-product-reward-conflicts");
  await activateControl(page, disagreement.locator("summary"), testInfo.project.name);
  await expect(disagreement).toContainText("4× points · up to USD 50,000.00 per calendar year · then 1× points above USD 50,000.00");
  await expect(disagreement).toContainText("5× points · up to USD 50,000.00 per calendar year · then 1× points above USD 50,000.00");
  await expect(disagreement).toContainText("No current or personalized earning rate is selected.");
  const accessibility = await new AxeBuilder({ page }).include(".wallet-product-reward-intelligence").analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations)).toEqual([]);
  await page.screenshot({ path: join("evidence/screens", `card-reward-multiplier-conflict-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});

test("W1 unquantified issuer threshold stays visible and excluded from spend calculations", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-us-bank-business-altitude-power");
  const sourceUrl = issuerBenefitSourceCandidates(product)[0];
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill(product.name);
  const escapedProductName = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedIssuer = product.issuer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productChoice = page.getByRole("button", { name: new RegExp(`${escapedProductName}.*${escapedIssuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(new RegExp(`Public outline · ${product.benefits.length} benefit descriptions`)), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("4 benefit review drafts prepared; terms and applicability remain unknown");

  const sourceClause = "You will earn 0.5 additional point (2.5 points total) on your first $5,000 spent in combined eligible Net Purchases made using a mobile wallet or a Virtual Card.";
  await seedCardRewardTerms(product.id, [{ sourceUrl, rates: [{ basis: "threshold_total_unresolved", unit: "points", rewardUnits: "2.5",
    capSpendMinor: "500000", spendCurrency: "USD", scope: sourceClause }] }]);
  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  const cardRules = cardRewardRules.locator(".wallet-product-reward-list article").filter({ hasText: product.name });
  const sourcedRates = cardRules.getByRole("list", { name: `${product.name} source reward rates` });
  const threshold = sourcedRates.locator("li").filter({ hasText: "2.5 points total stated" });
  await expect(threshold).toContainText("first USD 5,000.00 spend");
  await expect(threshold).toContainText("Accrual unit not stated · excluded from spend calculations");
  await expect(threshold).not.toContainText("2.5 points / USD 1.00 spend");
  await expect(cardRules).not.toContainText("Current household earning rate");
  await page.screenshot({ path: join("evidence/screens", `card-reward-threshold-basis-unknown-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const sourceDetails = threshold.locator("details");
  await activateControl(page, sourceDetails.locator("summary"), testInfo.project.name);
  await expect(sourceDetails).toContainText(sourceClause);
});

test("W1 dated public card promotion stays source-bound and responsive after encrypted record reload", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const product = getCardCatalogProductById("us-barclays-hawaiian-airlines-world-elite");
  const sourceUrl = "https://www.boh.com/personal/credit-card/benefits";
  expect(issuerBenefitSourceCandidates(product)).toContain(sourceUrl);
  const lastFour = String(1000 + Math.floor(Math.random() * 9000));
  await page.goto("/wallet", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  await page.getByRole("searchbox", { name: "Find a card product" }).fill(product.name);
  const escapedProductName = product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedIssuer = product.issuer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productChoice = page.getByRole("button", { name: new RegExp(`${escapedProductName}.*${escapedIssuer}.*active listing`) }).first();
  await expect(productChoice).toBeVisible({ timeout: 10_000 });
  await activateControl(page, productChoice, testInfo.project.name);
  await activateControl(page, page.getByText(new RegExp(`Public outline · ${product.benefits.length} benefit descriptions`)), testInfo.project.name);
  await page.getByLabel("Last four digits (optional)").fill(lastFour);
  await activateControl(page, page.getByRole("button", { name: "Save held card" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("benefit review draft");
  const cards = await (await request.get("/api/v1/wallet/records?recordType=card_account&limit=200")).json();
  const account = cards.records.find((record) => record.data.lastFour === lastFour);
  expect(account?.data.catalogProductId).toBe(product.id);
  await seedCardRewardTerms(product.id, [{ sourceUrl, rates: [
    { basis: "issuer_multiplier", multiplier: "3", unit: "points", scope: "Synthetic source category: 3x points on eligible airline purchases" },
  ], promotions: [{
    basis: "percentage_of_base_earnings", bonusRateBps: "5000", unit: "Atmos Rewards points", capUnits: "5000", capUnit: "points",
    effectiveFrom: null, effectiveFromPeriod: { precision: "statement_cycle", period: "2026-02", qualifier: "transactions reflected on the February 2026 statement" },
    effectiveTo: "2026-12-31", eligibility: ["Synthetic offer applies only to select cardmembers who meet the published residency condition."],
    refundTreatment: "Synthetic net-purchase clause subtracts credits, returns and adjustments.",
    fulfillment: "Synthetic fulfillment is 4–6 weeks after statement closing.",
    scope: "Synthetic official-source promotion clause; not household-confirmed.",
  }] }]);

  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const cardRewardRules = page.getByRole("region", { name: "Card reward rules" });
  const cardRules = cardRewardRules.locator(".wallet-product-reward-list article").filter({ hasText: product.name });
  await expect(cardRules).toContainText("3× points");
  await expect(cardRules).toContainText("household spend calculation unavailable");
  const promotion = cardRules.locator(".wallet-product-reward-promotion");
  await expect(promotion).toContainText("Limited-time earning boost");
  await expect(promotion).toContainText("Source candidate · card eligibility unknown");
  await expect(promotion).toContainText("Additional 50% of base Atmos Rewards points");
  await expect(promotion).toContainText("up to 5,000 points");
  await expect(promotion).toContainText("February 2026 statement");
  await expect(promotion).toContainText("exact date unknown");
  await expect(promotion).toContainText("through 2026-12-31");
  await expect(promotion).toContainText("Not applied to household estimates");
  const offerTerms = promotion.locator("details");
  await expect(offerTerms).not.toHaveAttribute("open", "");
  await activateControl(page, offerTerms.locator("summary"), testInfo.project.name);
  await expect(offerTerms).toContainText("credits, returns and adjustments");
  await expect(offerTerms).toContainText("4–6 weeks after statement closing");
  const detailBounds = await offerTerms.locator("summary").evaluate((element) => element.getBoundingClientRect().toJSON());
  if (testInfo.project.name.endsWith("mobile")) expect(detailBounds.height).toBeGreaterThanOrEqual(44);
  const accessibility = await new AxeBuilder({ page }).include(".wallet-product-reward-intelligence").analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations)).toEqual([]);
  await page.screenshot({ path: join("evidence/screens", `wallet-card-reward-promotion-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
});
