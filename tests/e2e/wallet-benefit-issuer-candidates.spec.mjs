import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { activateControl } from "../helpers/activate-control.ts";
import { registerEntity, resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createPayloadCryptoFromEnvironment } from "../../packages/platform/runtime/payload-crypto.mjs";
import { createImportBatch, createArtifactMetadata } from "../../packages/platform/sources/index.mjs";
import { createPlaidTransactionsService } from "../../packages/platform/connectors/plaid-transactions.mjs";
import { getCardCatalogProductById } from "../../packages/modules/wallet/card-catalog.mjs";
import { issuerBenefitPurchaseUseRecordRef, issuerBenefitUseRecordRef } from "../../packages/modules/wallet/src/issuer-benefit-candidates.ts";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { createIssuerTransactionReconciler } from "../../packages/modules/wallet/issuer-transaction-reconciler.mjs";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
const NOW = "2026-12-05T12:00:00.000Z";
const CATALOG_PRODUCT_ID = "us-amex-green";
const CATALOG_PRODUCT = getCardCatalogProductById(CATALOG_PRODUCT_ID);
if (!CATALOG_PRODUCT) throw new Error("Current catalog test product is unavailable");
const ACCOUNT_NAME = "American Express Green Card";
const DESCRIPTOR = "SYNTHETIC MONTHLY BENEFIT CREDIT";
const PURCHASE_DESCRIPTOR = "SYNTHETIC TRAVEL MERCHANT";

function openTestDatabase() {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  return { db, payloadCrypto };
}

function seedAuthorizedIssuerObservations(descriptor = `${DESCRIPTOR} ${randomUUID()}`) {
  const { db, payloadCrypto } = openTestDatabase();
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const now = NOW;
    const connectorId = randomUUID();
    const accountId = randomUUID();
    const sessionRef = randomUUID();
    const providerAccountId = "synthetic-provider-credit-account";
    const connectorConsentId = randomUUID();
    const linkDisclosureId = randomUUID();
    const usedSlots = new Set(db.prepare("SELECT slot_no AS slotNo FROM plaid_trial_item_slots").all().map((row) => row.slotNo));
    const slotNo = Array.from({ length: 10 }, (_, index) => index + 1).find((slot) => !usedSlots.has(slot));
    if (!slotNo) throw new Error("synthetic_plaid_trial_slots_exhausted");

    db.prepare(`INSERT INTO plaid_link_sessions
      (session_ref, household_id, owner_id, encrypted_link_token_json, state, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`).run(
      sessionRef, principal.householdId, principal.userId, JSON.stringify({ syntheticFixture: true }), "2026-12-05T13:00:00.000Z", now, now,
    );
    db.prepare(`INSERT INTO plaid_trial_item_slots (slot_no, session_ref, state, household_id, owner_id, created_at, updated_at)
      VALUES (?, ?, 'reserved', ?, ?, ?, ?)`).run(slotNo, sessionRef, principal.householdId, principal.userId, now, now);
    db.prepare(`INSERT INTO plaid_disclosure_consents
      (disclosure_consent_id, session_ref, household_id, owner_id, disclosure_version, trial_status_owner_verified,
       no_upgrade_owner_confirmed, accepted_at) VALUES (?, ?, ?, ?, 'plaid-transactions-trial-v1', 1, 1, ?)`)
      .run(linkDisclosureId, sessionRef, principal.householdId, principal.userId, now);
    registerEntity(db, principal, { entityRef: connectorId, moduleId: "platform", entityType: "source_connector", now });
    const consentScope = JSON.stringify({ provider: "plaid-transactions", authorizationKind: "owner_oauth", capabilities: ["issuer.transaction.read"] });
    db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at)
      VALUES (?, ?, ?, 'source_connector', ?, ?, ?, ?)`).run(connectorConsentId, principal.householdId, principal.userId, connectorId, consentScope, now, now);
    db.prepare(`INSERT INTO source_connectors (connector_id, entity_ref, provider, authorization_kind, capabilities_json,
      credential_key_ref, permitted_use_ref, cost_minor, status, created_at, updated_at)
      VALUES (?, ?, 'plaid-transactions', 'owner_oauth', ?, NULL, 'plaid_transactions_trial', 0, 'consented', ?, ?)`)
      .run(connectorId, connectorId, JSON.stringify(["issuer.transaction.read"]), now, now);
    registerEntity(db, principal, { entityRef: accountId, moduleId: "platform", entityType: "source_account", now });
    db.prepare(`INSERT INTO source_accounts (source_account_id, entity_ref, connector_id, source_identity, display_hint, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(accountId, accountId, connectorId, "src_synthetic_benefit_fixture", "Plaid · Synthetic Issuer", now, now);
    db.prepare(`INSERT INTO plaid_connector_credentials (connector_id, source_account_id, session_ref, household_id, owner_id,
      encrypted_token_bundle_json, status, trial_slot_no, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?)`)
      .run(connectorId, accountId, sessionRef, principal.householdId, principal.userId, JSON.stringify({ syntheticFixture: true }), slotNo, now, now);
    db.prepare("UPDATE plaid_trial_item_slots SET state = 'consumed', updated_at = ? WHERE slot_no = ?").run(now, slotNo);
    db.prepare(`UPDATE plaid_link_sessions SET state = 'completed', encrypted_link_token_json = NULL, updated_at = ? WHERE session_ref = ?`)
      .run(now, sessionRef);

    const fillerRows = Array.from({ length: 101 }, (_, index) => ["2026-12-02", -100, `SYNTHETIC NON-MATCHING CREDIT ${String(index).padStart(3, "0")}`]);
    const patternRows = [
      ["2026-09-15", -700, descriptor], ["2026-10-15", -700, descriptor],
      ["2026-11-15", -700, descriptor], ["2026-12-01", -700, descriptor],
    ];
    const purchaseRows = [
      ["2026-09-18", 2_400, PURCHASE_DESCRIPTOR], ["2026-10-18", 1_800, PURCHASE_DESCRIPTOR],
      ["2026-11-18", 3_100, PURCHASE_DESCRIPTOR], ["2026-12-01", 2_700, PURCHASE_DESCRIPTOR],
    ];
    const rows = [...fillerRows, ...patternRows, ...purchaseRows];
    for (const [index, [transactionDate, amountMinor, descriptor]] of rows.entries()) {
      db.prepare(`INSERT INTO plaid_transaction_observations (
        observation_ref, source_account_id, household_id, owner_id, provider_transaction_id, provider_account_id,
        account_name, account_mask, account_type, account_subtype, amount_minor, amount_source_decimal, minor_unit_exponent,
        currency, transaction_name, merchant_name, transaction_date, authorized_date, pending, pending_transaction_id,
        state, observed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'credit', 'credit card', ?, ?, 2, 'USD', ?, ?, ?, ?, 0, NULL, 'active', ?)`)
        .run(randomUUID(), accountId, principal.householdId, principal.userId, `synthetic-transaction-${descriptor}-${transactionDate}-${String(index).padStart(3, "0")}`, providerAccountId,
          ACCOUNT_NAME, "••42", amountMinor, amountMinor === -700 ? "-7.00" : amountMinor > 0 ? (amountMinor / 100).toFixed(2) : "-1.00", descriptor, "Synthetic issuer transaction", transactionDate, transactionDate, now);
    }
    const transactionService = createPlaidTransactionsService(db, { cryptor: payloadCrypto.cryptor });
    if (transactionService.listTransactions(principal, { limit: 100 }).items.some((item) => item.name === descriptor)) {
      throw new Error("synthetic_history_precondition_not_met: recurring credits must be outside the newest 100");
    }

    return { principal, connectorConsentId, issuerAccountRef: createHash("sha256").update(`${accountId}\u0000${providerAccountId}`).digest("hex"), observationCount: rows.length, descriptor };
  } finally { db.close(); payloadCrypto.close(); }
}

async function seedCleanEvidence() {
  const { db, payloadCrypto } = openTestDatabase();
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const contentSha256 = createHash("sha256").update("synthetic issuer benefit terms fixture").digest("hex");
    const batch = createImportBatch(db, principal, {
      idempotencyKey: "issuer-benefit-terms-" + randomUUID(), contentSha256, inputMime: "text/plain", inputSizeBytes: 48,
      parserId: "synthetic.issuer_benefit_fixture", parserVersion: "1", now: NOW,
    });
    const blobRef = "blob:" + randomUUID();
    const artifact = createArtifactMetadata(db, principal, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: "text/plain", declaredMimeType: "text/plain",
      byteSize: 48, receivedAt: NOW, capturedAt: NOW, encryptedBlobRef: blobRef, now: NOW,
    });
    db.prepare(`INSERT INTO encrypted_artifact_blobs
      (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
      VALUES (?, ?, ?, ?, ?, 48, ?, 'present', ?)`)
      .run(blobRef, artifact.artifactId, principal.householdId, principal.userId, "issuer-benefit-terms-" + artifact.artifactId,
        `blob-${randomUUID()}.json`, NOW);
    db.prepare(`INSERT INTO artifact_scan_evidence
      (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
      VALUES (?, ?, ?, ?, ?, 'synthetic-e2e', '1', 'fixture-only', 'clean', 'synthetic_fixture_only', ?)`)
      .run(randomUUID(), artifact.artifactId, principal.householdId, principal.userId, contentSha256, NOW);
    db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);
    return artifact.artifactId;
  } finally { db.close(); payloadCrypto.close(); }
}

function runIssuerTransactionReconciliation(now) {
  const { db, payloadCrypto } = openTestDatabase();
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const walletRepository = createWalletRepository(db, payloadCrypto.cryptor);
    const plaidTransactionsService = createPlaidTransactionsService(db, { cryptor: payloadCrypto.cryptor });
    return createIssuerTransactionReconciler(db, { walletRepository, plaidTransactionsService }).runOneTick({ now });
  } finally { db.close(); payloadCrypto.close(); }
}

function cardRecord(recordRef, issuerAccountRef) {
  const provenance = { sourceId: "synthetic.e2e_fixture", evidenceRef: recordRef, capturedAt: NOW, asOf: "2026-12-05", policyVersion: "fixture-v1" };
  const issuer = CATALOG_PRODUCT.issuer;
  const product = CATALOG_PRODUCT.name;
  const asserted = (value) => ({ status: "owner_asserted", value, provenance, reason: "Synthetic test fixture only" });
  return {
    id: recordRef, sourceNamespace: "synthetic.e2e_fixture", issuerId: CATALOG_PRODUCT.issuerId, productId: CATALOG_PRODUCT.id, productVersionId: null,
    lifecycle: "active", openedOn: null, closedOn: null, lastFour: null, issuerAccountRef,
    issuer: asserted(issuer), product: asserted(product),
    annualFee: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    renewalDate: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    eligibility: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    bonus: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    catalogSnapshotVersion: "opencard-db@0.4.2",
    catalogProductId: CATALOG_PRODUCT.id,
    catalogLastVerified: CATALOG_PRODUCT.lastVerified,
    catalogOfficialUrl: CATALOG_PRODUCT.officialUrl,
    catalogOfficialUrlWithheld: CATALOG_PRODUCT.officialUrlWithheld,
    catalogSources: CATALOG_PRODUCT.sources,
    catalogSourceCount: CATALOG_PRODUCT.sourceCount,
    catalogSourceOmissionCount: CATALOG_PRODUCT.sourceOmissionCount,
    catalogBenefitOutlines: CATALOG_PRODUCT.benefits,
    catalogSignupBonusHint: CATALOG_PRODUCT.signupBonus,
  };
}

test("posted owner-configured benefit purchases arrive in the private action inbox and open the matching workflow", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const source = seedAuthorizedIssuerObservations("SYNTHETIC BENEFIT INBOX");
  const artifactRef = await seedCleanEvidence();
  const accountRef = randomUUID();
  const card = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: { recordRef: accountRef, clientActionId: randomUUID(), recordType: "card_account", data: cardRecord(accountRef, source.issuerAccountRef) },
  });
  expect(card.status(), await card.text()).toBe(201);
  const initial = await (await request.get("/api/v1/wallet/benefits?limit=100")).json();
  const pattern = initial.recurringPurchases.find((candidate) => candidate.issuerAccountRef === source.issuerAccountRef);
  expect(pattern).toBeTruthy();
  expect(initial.issuerPurchaseCandidates).toHaveLength(0);

  const benefitRef = randomUUID();
  const benefit = await request.post("/api/v1/wallet/benefits", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: benefitRef, clientActionId: randomUUID(), data: {
      label: "Synthetic monthly merchant benefit", accountRef, currency: "USD", cap: "50.00", cadence: "monthly",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
      scope: "account", enrollmentRequirement: "not_required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic private issuer benefit terms", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false, issuerCreditMatch: null,
      issuerPurchaseMatch: { version: 1, descriptor: pattern.descriptor, sourceEvidenceRef: pattern.sourceEvidenceRef,
        sourceAsOf: pattern.sourceAsOf, observedCount: pattern.observedCount, distinctMonthCount: pattern.distinctMonthCount,
        ownerConfirmed: true },
    } },
  });
  expect(benefit.status(), await benefit.text()).toBe(201);

  const configuredWorkspace = await request.get("/api/v1/wallet/benefits?limit=100");
  const configuredBody = await configuredWorkspace.json();
  expect(configuredBody.issuerPurchaseCandidates).toHaveLength(4);
  expect(configuredBody.issuerPurchaseCandidates.every((candidate) => candidate.benefitRef === benefitRef)).toBe(true);

  const reconciliation = runIssuerTransactionReconciliation("2026-12-05T12:05:00.000Z");
  expect(reconciliation).toMatchObject({ attempted: true, success: true, purchaseReviewActionsCreated: 1 });
  const inboxResponse = await request.get("/api/v1/actions");
  expect(inboxResponse.status()).toBe(200);
  const inbox = await inboxResponse.json();
  const reviews = inbox.actions.filter((action) => action.title === "Review possible benefit use");
  expect(reviews).toHaveLength(1, "the inbox aggregates all outstanding matches for the same benefit into one workflow task");
  expect(reviews.every((action) => action.workflowHref === `/wallet/benefits?benefitRef=${benefitRef}`)).toBe(true);
  expect(reviews.every((action) => action.sourceRef === null)).toBe(true);
  expect(reviews[0].timingApplicable).toBe(false);

  await page.goto("/actions");
  await expect(page.getByRole("heading", { name: "Actions", exact: true })).toBeVisible();
  const actionRows = page.locator('section[aria-labelledby="actions-title"] ol > li');
  await expect(actionRows).toHaveCount(1);
  await expect(actionRows.first()).not.toContainText("Timing unknown");
  const reviewLink = page.getByRole("link", { name: "Review benefit use", exact: true }).first();
  await expect(reviewLink).toBeVisible();
  await page.screenshot({ path: join("evidence/screens", `issuer-purchase-review-inbox-${testInfo.project.name}.png`), animations: "disabled", caret: "hide", fullPage: true });
  await reviewLink.click();
  await expect(page).toHaveURL(new RegExp(`/wallet/benefits\\?benefitRef=${benefitRef}`));
  const purchaseSection = page.getByRole("region", { name: "Possible benefit purchases" });
  await expect(purchaseSection).toBeVisible();
  await expect(purchaseSection.locator(".wallet-purchase-match-row")).toHaveCount(4);
  await purchaseSection.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join("evidence/screens", `issuer-purchase-review-workflow-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  if (testInfo.project.name.endsWith("mobile")) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
});

test("W1-CATALOG-06 / issuer credit review retains automatic catalog benefit prefill context", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const source = seedAuthorizedIssuerObservations(`${DESCRIPTOR} CATALOG`);
  const artifactRef = await seedCleanEvidence();
  const accountRef = randomUUID();
  const card = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: { recordRef: accountRef, clientActionId: randomUUID(), recordType: "card_account", data: cardRecord(accountRef, source.issuerAccountRef) },
  });
  expect(card.status(), await card.text()).toBe(201);

  const initialWorkspace = await request.get("/api/v1/wallet/benefits?limit=100");
  expect(initialWorkspace.status()).toBe(200);
  const initialBody = await initialWorkspace.json();
  expect(initialBody.issuerCoverage).toMatchObject({ state: "stored_history_scanned", checkedCount: 109, authorizedCount: 109, moreAvailable: false });
  expect(initialBody.recurringCredits).toHaveLength(1);
  expect(initialBody.recurringCredits[0]).toMatchObject({
    issuerAccountRef: source.issuerAccountRef, descriptor: source.descriptor, observedCount: 4, distinctMonthCount: 4,
    basis: "same_exact_credit_description_across_months",
  });
  expect(initialBody.recurringPurchases).toHaveLength(1);
  expect(initialBody.recurringPurchases[0]).toMatchObject({
    issuerAccountRef: source.issuerAccountRef, descriptor: PURCHASE_DESCRIPTOR, observedCount: 4, distinctMonthCount: 4,
    basis: "same_exact_purchase_description_across_months",
  });

  const benefitRef = randomUUID();
  const pattern = initialBody.recurringCredits[0];
  const benefitResponse = await request.post("/api/v1/wallet/benefits", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: benefitRef, clientActionId: randomUUID(), data: {
      label: "Synthetic monthly statement credit", accountRef, currency: "USD", cap: "10.00", cadence: "monthly",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
      scope: "account", enrollmentRequirement: "not_required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic private issuer benefit terms", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
      issuerCreditMatch: { version: 1, descriptor: pattern.descriptor, sourceEvidenceRef: pattern.sourceEvidenceRef,
        sourceAsOf: pattern.sourceAsOf, observedCount: pattern.observedCount, distinctMonthCount: pattern.distinctMonthCount, ownerConfirmed: true },
    } },
  });
  expect(benefitResponse.status(), await benefitResponse.text()).toBe(201);

  const workspace = await request.get("/api/v1/wallet/benefits?limit=100");
  const workspaceBody = await workspace.json();
  expect(workspaceBody.issuerUseCandidates).toHaveLength(4);
  const currentCandidate = workspaceBody.issuerUseCandidates.find((candidate) => candidate.date === "2026-12-01");
  expect(currentCandidate).toMatchObject({ benefitRef, benefitLabel: "Synthetic monthly statement credit", amountMinor: 700, posting: "posted", eligibility: "unknown" });
  expect(currentCandidate.sourceEvidenceRef).toMatch(/^familyos:\/\/issuer-observation\//);

  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const catalogOutlines = page.locator(".wallet-catalog-outlines");
  await expect(catalogOutlines).toBeVisible();
  await expect(catalogOutlines).not.toHaveAttribute("open", "");
  const outlineSummary = catalogOutlines.locator("summary");
  await expect(outlineSummary).toContainText("1 public hints");
  await expect(outlineSummary).toBeVisible();
  await activateControl(page, outlineSummary, testInfo.project.name);
  await expect(catalogOutlines).toHaveAttribute("open", "");
  await expect(catalogOutlines).toContainText("1 public benefit descriptions");
  await expect(catalogOutlines).toContainText("account’s version, eligibility, allowance, or enrollment");
  await expect(catalogOutlines).toContainText("Issuer source");
  const prefill = catalogOutlines.getByRole("button", { name: "Add name to terms form: CLEAR+ credit for American Express · American Express® Green Card" });
  const catalogA11y = await new AxeBuilder({ page }).include(".wallet-catalog-outlines").analyze();
  expect(catalogA11y.violations, JSON.stringify(catalogA11y.violations)).toEqual([]);
  await activateControl(page, prefill, testInfo.project.name);
  const catalogTermsForm = page.locator(".wallet-manual-entry").first();
  await expect(catalogTermsForm).toHaveAttribute("open", "");
  const catalogContext = catalogTermsForm.getByRole("note", { name: "Public card catalog hint" });
  expect((await catalogContext.boundingBox())?.y ?? 0).toBeGreaterThan(64);
  await expect(catalogContext).toContainText("Issuer source · public product snapshot · checked 2026-07-23");
  const originalDescription = catalogContext.locator(".wallet-catalog-original-description");
  await expect(originalDescription.locator("summary")).toHaveText("Original public description");
  await expect(originalDescription.locator("p")).not.toBeVisible();
  await expect(catalogContext).toContainText("Prefilled from public snapshot · USD 209.00 calendar annual");
  await expect(catalogContext).toContainText("This public hint does not confirm your card’s benefit or eligibility.");
  await expect(catalogContext).toContainText("Not saved yet. A balance remains unknown until private terms and evidence are confirmed.");
  await expect(catalogContext.getByRole("link", { name: "Review product page" })).toHaveAttribute("href", CATALOG_PRODUCT.officialUrl);
  await expect(page.getByLabel("Benefit name")).toHaveValue("CLEAR+ credit");
  await expect(page.getByLabel("Card account")).toHaveValue(accountRef);
  await expect(page.getByLabel("Exact allowance in USD (optional)")).toHaveValue("209.00");
  await expect(page.getByLabel("Reset cadence")).toHaveValue("calendar_annual");
  await expect(catalogTermsForm.getByLabel("Private evidence reference")).toHaveValue("");
  await expect(page.getByLabel("Benefit name")).toBeFocused();
  if (testInfo.project.name.endsWith("mobile")) {
    const focusedBottom = await page.getByLabel("Benefit name").evaluate((element) => element.getBoundingClientRect().bottom);
    const navigationTop = await page.locator(".mobile-nav").evaluate((element) => element.getBoundingClientRect().top);
    expect(focusedBottom).toBeLessThanOrEqual(navigationTop - 8);
  }
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-catalog-prefill-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  await activateControl(page, originalDescription.locator("summary"), testInfo.project.name);
  await expect(originalDescription.locator("p")).toContainText("Up to $209 in statement credits per calendar year toward CLEAR+ membership when charged to the Card; enrollment with CLEAR required.");
  await activateControl(page, catalogTermsForm.locator(":scope > summary"), testInfo.project.name);
  await expect(catalogTermsForm).not.toHaveAttribute("open", "");
  await expect(page.getByRole("heading", { name: "Issuer credit matches" })).toBeVisible();
  const candidateRow = page.locator(".wallet-issuer-review .wallet-credit-match-row").filter({ hasText: "2026-12-01" });
  await expect(candidateRow).toContainText("Synthetic monthly statement credit");
  const confirmIssuerCredit = candidateRow.getByRole("button", { name: "Confirm USD 7.00 credit" });
  await expect(candidateRow.getByRole("checkbox")).toHaveCount(0);
  await expect(confirmIssuerCredit).toBeEnabled();
  const createUsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits/usage") && response.request().method() === "POST");
  await activateControl(page, confirmIssuerCredit, testInfo.project.name);
  const createUseResponse = await createUsePromise;
  expect(createUseResponse.status(), await createUseResponse.text()).toBe(201);

  const usesResponse = await request.get("/api/v1/wallet/benefits/usage?limit=100");
  const uses = (await usesResponse.json()).uses.filter((use) => use.data.benefitId === benefitRef);
  expect(uses).toHaveLength(1);
  expect(uses[0].data).toMatchObject({
    amountMinor: 700, currency: "USD", date: "2026-12-01", posting: "posted", evidence: "confirmed",
    sourceEvidenceRef: currentCandidate.sourceEvidenceRef,
  });
  expect(uses[0].data.provenance).toMatchObject({ sourceId: "plaid-issuer-transactions", policyVersion: "wallet-benefit-issuer-review-v1" });
  const allowance = await request.get("/api/v1/wallet/benefits?limit=100");
  expect((await allowance.json()).benefits[0].balance.confirmedRemaining).toMatchObject({ minor: 300, currency: "USD" });
  const issuerSection = page.getByRole("region", { name: "Issuer credit matches" });
  await expect(issuerSection.locator(".wallet-credit-match-row")).toHaveCount(3);
  const sectionWidth = await page.locator(".wallet-benefits-workspace > .section-card").first().evaluate((element) => element.getBoundingClientRect().width);
  expect(sectionWidth).toBeGreaterThan(testInfo.project.name.endsWith("mobile") ? 300 : 600);
  const screenshotDirectory = join("evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await issuerSection.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(screenshotDirectory, `wallet-benefit-issuer-review-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });

  const duplicate = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: issuerBenefitUseRecordRef(benefitRef, currentCandidate.observationRef), clientActionId: randomUUID(), data: {
      benefitRef, amount: "7.00", date: "2026-12-01", subjectMemberId: null, subjectEligibilityState: "not_applicable",
      posting: "posted", evidenceState: "unknown", sourceEvidenceRef: currentCandidate.sourceEvidenceRef,
      sourceLabel: currentCandidate.sourceLabel, ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false,
      sourceAsOf: "2026-12-01", reversalOf: null,
    } },
  });
  expect(duplicate.status()).toBe(200);
  expect((await duplicate.json()).duplicate).toBe(true);

  const conflictingCreditReplay = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: issuerBenefitUseRecordRef(benefitRef, currentCandidate.observationRef), clientActionId: randomUUID(), data: {
      benefitRef, amount: "7.01", date: "2026-12-01", subjectMemberId: null, subjectEligibilityState: "not_applicable",
      posting: "posted", evidenceState: "unknown", sourceEvidenceRef: currentCandidate.sourceEvidenceRef,
      sourceLabel: currentCandidate.sourceLabel, ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false,
      sourceAsOf: "2026-12-01", reversalOf: null,
    } },
  });
  expect(conflictingCreditReplay.status()).toBe(409);
  expect(await conflictingCreditReplay.json()).toEqual({ error: "issuer_transaction_replay_conflict" });

  const tamperedCandidate = workspaceBody.issuerUseCandidates.find((candidate) => candidate.date === "2026-11-15");
  const tampered = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: issuerBenefitUseRecordRef(benefitRef, tamperedCandidate.observationRef), clientActionId: randomUUID(), data: {
      benefitRef, amount: "7.01", date: tamperedCandidate.date, subjectMemberId: null, subjectEligibilityState: "not_applicable",
      posting: "posted", evidenceState: "unknown", sourceEvidenceRef: tamperedCandidate.sourceEvidenceRef,
      sourceLabel: tamperedCandidate.sourceLabel, ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false,
      sourceAsOf: tamperedCandidate.date, reversalOf: null,
    } },
  });
  expect(tampered.status()).toBe(422);
  expect(await tampered.json()).toEqual({ error: "issuer_credit_observation_does_not_match" });

  const conflictingBenefitRef = randomUUID();
  const conflictingBenefit = await request.post("/api/v1/wallet/benefits", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: conflictingBenefitRef, clientActionId: randomUUID(), data: {
      label: "Synthetic second matching benefit", accountRef, currency: "USD", cap: "10.00", cadence: "monthly",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
      scope: "account", enrollmentRequirement: "not_required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic private issuer benefit terms", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
      issuerCreditMatch: { version: 1, descriptor: pattern.descriptor, sourceEvidenceRef: pattern.sourceEvidenceRef,
        sourceAsOf: pattern.sourceAsOf, observedCount: pattern.observedCount, distinctMonthCount: pattern.distinctMonthCount, ownerConfirmed: true },
    } },
  });
  expect(conflictingBenefit.status(), await conflictingBenefit.text()).toBe(201);

  const pagedWorkspace = await request.get("/api/v1/wallet/benefits?limit=1");
  const pagedBody = await pagedWorkspace.json();
  expect(pagedBody.benefits).toHaveLength(1);
  expect(pagedBody.issuerUseCandidates).toHaveLength(0, "used credits must not be suggested again for another benefit");
  expect(pagedBody.issuerUseExceptions).toHaveLength(3);
  const ambiguousCandidate = workspaceBody.issuerUseCandidates.find((candidate) => candidate.date === "2026-11-15");
  const ambiguous = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: issuerBenefitUseRecordRef(benefitRef, ambiguousCandidate.observationRef), clientActionId: randomUUID(), data: {
      benefitRef, amount: "7.00", date: ambiguousCandidate.date, subjectMemberId: null, subjectEligibilityState: "not_applicable",
      posting: "posted", evidenceState: "unknown", sourceEvidenceRef: ambiguousCandidate.sourceEvidenceRef,
      sourceLabel: ambiguousCandidate.sourceLabel, ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false,
      sourceAsOf: ambiguousCandidate.date, reversalOf: null,
    } },
  });
  expect(ambiguous.status()).toBe(422);
  expect(await ambiguous.json()).toEqual({ error: "issuer_credit_match_ambiguous" });

  const purchasePattern = initialBody.recurringPurchases[0];
  const purchaseBenefitRef = randomUUID();
  const purchaseBenefit = await request.post("/api/v1/wallet/benefits", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: purchaseBenefitRef, clientActionId: randomUUID(), data: {
      label: "Synthetic merchant travel benefit", accountRef, currency: "USD", cap: "50.00", cadence: "monthly",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
      scope: "account", enrollmentRequirement: "not_required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic private issuer benefit terms", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false, issuerCreditMatch: null,
      issuerPurchaseMatch: { version: 1, descriptor: purchasePattern.descriptor, sourceEvidenceRef: purchasePattern.sourceEvidenceRef,
        sourceAsOf: purchasePattern.sourceAsOf, observedCount: purchasePattern.observedCount,
        distinctMonthCount: purchasePattern.distinctMonthCount, ownerConfirmed: true },
    } },
  });
  expect(purchaseBenefit.status(), await purchaseBenefit.text()).toBe(201);

  const purchaseWorkspace = await request.get("/api/v1/wallet/benefits?limit=100");
  const purchaseWorkspaceBody = await purchaseWorkspace.json();
  expect(purchaseWorkspaceBody.issuerPurchaseCandidates).toHaveLength(4);
  const currentPurchaseCandidate = purchaseWorkspaceBody.issuerPurchaseCandidates.find((candidate) => candidate.date === "2026-12-01");
  expect(currentPurchaseCandidate).toMatchObject({
    benefitRef: purchaseBenefitRef, benefitLabel: "Synthetic merchant travel benefit", amountMinor: 2_700,
    posting: "posted", eligibility: "unknown", basis: "confirmed_benefit_exact_purchase_descriptor_and_linked_card",
  });
  expect(currentPurchaseCandidate.sourceEvidenceRef).toMatch(/^familyos:\/\/issuer-observation\//);

  const purchaseUseRecordRef = issuerBenefitPurchaseUseRecordRef(purchaseBenefitRef, currentPurchaseCandidate.observationRef);
  const tooLargePurchaseUse = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: purchaseUseRecordRef, clientActionId: randomUUID(), data: {
      benefitRef: purchaseBenefitRef, amount: "27.01", date: currentPurchaseCandidate.date, subjectMemberId: null,
      subjectEligibilityState: "not_applicable", posting: "posted", evidenceState: "unknown",
      sourceEvidenceRef: currentPurchaseCandidate.sourceEvidenceRef, sourceLabel: currentPurchaseCandidate.sourceLabel,
      ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false, sourceAsOf: currentPurchaseCandidate.date, reversalOf: null,
    } },
  });
  expect(tooLargePurchaseUse.status()).toBe(422);
  expect(await tooLargePurchaseUse.json()).toEqual({ error: "issuer_purchase_use_does_not_match" });

  const purchaseSection = page.getByRole("region", { name: "Possible benefit purchases" });
  await activateControl(page, purchaseSection.getByRole("button", { name: "Refresh" }), testInfo.project.name);
  await expect(purchaseSection.locator(".wallet-purchase-match-groups")).toBeVisible();
  const purchaseA11y = await new AxeBuilder({ page }).include(".wallet-purchase-match-groups").analyze();
  expect(purchaseA11y.violations, JSON.stringify(purchaseA11y.violations)).toEqual([]);
  const purchaseCandidateRow = purchaseSection.locator(".wallet-purchase-match-row").filter({ hasText: "2026-12-01" });
  await expect(purchaseCandidateRow).toContainText("USD 27.00");
  await purchaseCandidateRow.getByLabel("Amount applied (USD)").fill("5.00");
  await purchaseSection.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(screenshotDirectory, `wallet-benefit-purchase-review-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const createPurchaseUsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits/usage") && response.request().method() === "POST");
  await activateControl(page, purchaseCandidateRow.getByRole("button", { name: "Record use" }), testInfo.project.name);
  const createPurchaseUseResponse = await createPurchaseUsePromise;
  expect(createPurchaseUseResponse.status(), await createPurchaseUseResponse.text()).toBe(201);
  await expect(purchaseSection.locator(".wallet-purchase-match-row")).toHaveCount(3);
  const savedPurchaseUsesResponse = await request.get("/api/v1/wallet/benefits/usage?limit=100");
  const savedPurchaseUses = (await savedPurchaseUsesResponse.json()).uses.filter((use) => use.data.benefitId === purchaseBenefitRef);
  expect(savedPurchaseUses).toHaveLength(1);
  expect(savedPurchaseUses[0].data).toMatchObject({
    amountMinor: 500, currency: "USD", date: "2026-12-01", posting: "posted", evidence: "confirmed",
    sourceEvidenceRef: currentPurchaseCandidate.sourceEvidenceRef,
  });
  expect(savedPurchaseUses[0].data.provenance).toMatchObject({ sourceId: "plaid-issuer-transactions", policyVersion: "wallet-benefit-issuer-review-v1" });
  const purchaseDuplicate = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: purchaseUseRecordRef, clientActionId: randomUUID(), data: {
      benefitRef: purchaseBenefitRef, amount: "5.00", date: currentPurchaseCandidate.date, subjectMemberId: null,
      subjectEligibilityState: "not_applicable", posting: "posted", evidenceState: "unknown",
      sourceEvidenceRef: currentPurchaseCandidate.sourceEvidenceRef, sourceLabel: currentPurchaseCandidate.sourceLabel,
      ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false, sourceAsOf: currentPurchaseCandidate.date, reversalOf: null,
    } },
  });
  expect(purchaseDuplicate.status()).toBe(200);
  expect((await purchaseDuplicate.json()).duplicate).toBe(true);
  const conflictingPurchaseReplay = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: purchaseUseRecordRef, clientActionId: randomUUID(), data: {
      benefitRef: purchaseBenefitRef, amount: "4.99", date: currentPurchaseCandidate.date, subjectMemberId: null,
      subjectEligibilityState: "not_applicable", posting: "posted", evidenceState: "unknown",
      sourceEvidenceRef: currentPurchaseCandidate.sourceEvidenceRef, sourceLabel: currentPurchaseCandidate.sourceLabel,
      ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false, sourceAsOf: currentPurchaseCandidate.date, reversalOf: null,
    } },
  });
  expect(conflictingPurchaseReplay.status()).toBe(409);
  expect(await conflictingPurchaseReplay.json()).toEqual({ error: "issuer_transaction_replay_conflict" });

  const conflictingPurchaseBenefitRef = randomUUID();
  const conflictingPurchaseBenefit = await request.post("/api/v1/wallet/benefits", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: conflictingPurchaseBenefitRef, clientActionId: randomUUID(), data: {
      label: "Synthetic second merchant benefit", accountRef, currency: "USD", cap: "20.00", cadence: "monthly",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
      scope: "account", enrollmentRequirement: "not_required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic private issuer benefit terms", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false, issuerCreditMatch: null,
      issuerPurchaseMatch: { version: 1, descriptor: purchasePattern.descriptor, sourceEvidenceRef: purchasePattern.sourceEvidenceRef,
        sourceAsOf: purchasePattern.sourceAsOf, observedCount: purchasePattern.observedCount,
        distinctMonthCount: purchasePattern.distinctMonthCount, ownerConfirmed: true },
    } },
  });
  expect(conflictingPurchaseBenefit.status(), await conflictingPurchaseBenefit.text()).toBe(201);
  const ambiguousPurchaseWorkspace = await request.get("/api/v1/wallet/benefits?limit=100");
  const ambiguousPurchaseBody = await ambiguousPurchaseWorkspace.json();
  expect(ambiguousPurchaseBody.issuerPurchaseCandidates).toHaveLength(0);
  expect(ambiguousPurchaseBody.issuerPurchaseExceptions).toHaveLength(3);
  const ambiguousPurchaseCandidate = purchaseWorkspaceBody.issuerPurchaseCandidates.find((candidate) => candidate.date === "2026-11-18");
  const ambiguousPurchaseUse = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: issuerBenefitPurchaseUseRecordRef(purchaseBenefitRef, ambiguousPurchaseCandidate.observationRef), clientActionId: randomUUID(), data: {
      benefitRef: purchaseBenefitRef, amount: "5.00", date: ambiguousPurchaseCandidate.date, subjectMemberId: null,
      subjectEligibilityState: "not_applicable", posting: "posted", evidenceState: "unknown",
      sourceEvidenceRef: ambiguousPurchaseCandidate.sourceEvidenceRef, sourceLabel: ambiguousPurchaseCandidate.sourceLabel,
      ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false, sourceAsOf: ambiguousPurchaseCandidate.date, reversalOf: null,
    } },
  });
  expect(ambiguousPurchaseUse.status()).toBe(422);
  expect(await ambiguousPurchaseUse.json()).toEqual({ error: "issuer_purchase_match_ambiguous" });

  const { db, payloadCrypto } = openTestDatabase();
  try {
    db.prepare("UPDATE consents SET revoked_at = ? WHERE consent_id = ?").run(NOW, source.connectorConsentId);
  } finally { db.close(); payloadCrypto.close(); }
  const afterRevocation = await request.get("/api/v1/wallet/benefits?limit=100");
  const afterRevocationBody = await afterRevocation.json();
  expect(afterRevocationBody.issuerUseCandidates).toHaveLength(0);
  expect(afterRevocationBody.issuerPurchaseCandidates).toHaveLength(0);
  await activateControl(page, issuerSection.getByRole("button", { name: "Refresh" }), testInfo.project.name);
  await expect(issuerSection.getByText("No currently authorized issuer observations were found. Source coverage is unknown.")).toBeVisible();
  await expect(issuerSection.locator(".wallet-credit-match-row")).toHaveCount(0);
  await expect(purchaseSection.locator(".wallet-purchase-match-row")).toHaveCount(0);
});

test("W1 exact issuer credit batch records matched credits and retries only the unresolved observation", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const source = seedAuthorizedIssuerObservations(`${DESCRIPTOR} BATCH`);
  const artifactRef = await seedCleanEvidence();
  const accountRef = randomUUID();
  const card = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: { recordRef: accountRef, clientActionId: randomUUID(), recordType: "card_account", data: cardRecord(accountRef, source.issuerAccountRef) },
  });
  expect(card.status(), await card.text()).toBe(201);

  const initialWorkspace = await request.get("/api/v1/wallet/benefits?limit=100");
  const initialBody = await initialWorkspace.json();
  expect(initialWorkspace.status()).toBe(200);
  const pattern = initialBody.recurringCredits.find((candidate) => candidate.descriptor === source.descriptor);
  expect(pattern).toBeTruthy();
  const benefitRef = randomUUID();
  const benefitLabel = "Synthetic monthly statement credit batch";
  const benefitResponse = await request.post("/api/v1/wallet/benefits", {
    headers: { origin, "content-type": "application/json" },
    data: { recordRef: benefitRef, clientActionId: randomUUID(), data: {
      label: benefitLabel, accountRef, currency: "USD", cap: "10.00", cadence: "monthly",
      timezone: "America/Chicago", anniversaryAnchor: null, effectiveFrom: "2026-01-01", effectiveTo: null,
      scope: "account", enrollmentRequirement: "not_required", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic private issuer benefit terms", sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
      issuerCreditMatch: { version: 1, descriptor: pattern.descriptor, sourceEvidenceRef: pattern.sourceEvidenceRef,
        sourceAsOf: pattern.sourceAsOf, observedCount: pattern.observedCount, distinctMonthCount: pattern.distinctMonthCount, ownerConfirmed: true },
    } },
  });
  expect(benefitResponse.status(), await benefitResponse.text()).toBe(201);

  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.__familyOsTestCreditPosts = [];
    let rejectNextPost = true;
    window.fetch = async (input, init) => {
      const inputUrl = input instanceof Request ? input.url : String(input);
      const url = new URL(inputUrl, window.location.href);
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (url.pathname !== "/api/v1/wallet/benefits/usage" || method !== "POST") return nativeFetch(input, init);
      const body = typeof init?.body === "string" ? init.body : input instanceof Request ? await input.clone().text() : "{}";
      const payload = JSON.parse(body);
      const entry = { date: payload.data.date, actionId: payload.clientActionId, status: null };
      window.__familyOsTestCreditPosts.push(entry);
      if (rejectNextPost) {
        rejectNextPost = false;
        entry.status = 422;
        return new Response(JSON.stringify({ error: "issuer_credit_observation_does_not_match" }), {
          status: 422,
          headers: { "content-type": "application/json" },
        });
      }
      const response = await nativeFetch(input, init);
      entry.status = response.status;
      return response;
    };
  });
  const readPosts = () => page.evaluate(() => window.__familyOsTestCreditPosts);

  await page.goto("/wallet/benefits", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#main-content")).toHaveAttribute("data-app-hydrated", "true");
  const issuerSection = page.getByRole("region", { name: "Issuer credit matches" });
  const group = page.locator(".wallet-credit-match-group").filter({ hasText: benefitLabel });
  await expect(group.locator(".wallet-credit-match-row")).toHaveCount(4);
  await expect(group.locator("header")).toContainText("USD 28.00");
  await expect(group.getByRole("button", { name: "Confirm all 4 credits" })).toBeEnabled();
  const a11y = await new AxeBuilder({ page }).include(".wallet-issuer-review").analyze();
  expect(a11y.violations, JSON.stringify(a11y.violations)).toEqual([]);
  await group.getByRole("button", { name: "Confirm all 4 credits" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-credit-batch-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });

  await activateControl(page, group.getByRole("button", { name: "Confirm all 4 credits" }), testInfo.project.name);
  await expect.poll(async () => {
    const attempts = await readPosts();
    return attempts.length === 4 && attempts.every((attempt) => Number.isInteger(attempt.status));
  }).toBe(true);
  const posts = await readPosts();
  const failedObservationDate = posts[0].date;
  expect(posts.filter((candidate) => candidate.status === 201)).toHaveLength(3);
  expect(posts.find((candidate) => candidate.date === failedObservationDate)?.status).toBe(422);
  await expect(page.getByText("Recorded 3 of 4 matches. 1 could not be recorded and need a fresh source review.")).toBeVisible();

  const partialUsesResponse = await request.get("/api/v1/wallet/benefits/usage?limit=100");
  const partialUses = (await partialUsesResponse.json()).uses.filter((use) => use.data.benefitId === benefitRef);
  expect(partialUses).toHaveLength(3);
  const partialWorkspaceResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  expect((await partialWorkspaceResponse.json()).issuerUseCandidates).toHaveLength(1);
  await expect(group.locator(".wallet-credit-match-row")).toHaveCount(1);
  await expect(group.locator(".wallet-credit-match-row").first()).toContainText(failedObservationDate);
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-credit-batch-partial-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });

  const retry = group.locator(".wallet-credit-match-row").first().getByRole("button", { name: "Confirm USD 7.00 credit" });
  await activateControl(page, retry, testInfo.project.name);
  await expect(page.getByText("Issuer credit linked to the benefit")).toBeVisible();
  await expect.poll(async () => (await readPosts()).length).toBe(5);
  const retryActions = (await readPosts()).filter((candidate) => candidate.date === failedObservationDate).map((candidate) => candidate.actionId);
  expect(retryActions).toHaveLength(2);
  expect(retryActions[0]).toBe(retryActions[1]);

  const finalUsesResponse = await request.get("/api/v1/wallet/benefits/usage?limit=100");
  const finalUses = (await finalUsesResponse.json()).uses.filter((use) => use.data.benefitId === benefitRef);
  expect(finalUses).toHaveLength(4);
  expect(finalUses.map((use) => use.data.sourceEvidenceRef).filter(Boolean)).toHaveLength(4);
  const finalWorkspaceResponse = await request.get("/api/v1/wallet/benefits?limit=100");
  const finalWorkspaceBody = await finalWorkspaceResponse.json();
  expect(finalWorkspaceBody.issuerUseCandidates, JSON.stringify(finalWorkspaceBody.issuerUseCandidates)).toHaveLength(0);
  await expect(issuerSection.locator(".wallet-credit-match-row")).toHaveCount(0);
  expect(finalWorkspaceBody.benefits[0].balance.confirmedRemaining).toMatchObject({ minor: 300, currency: "USD" });
});
