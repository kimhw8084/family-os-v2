import { activateControl } from "../helpers/activate-control.ts";
import { expect, test } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const testDirectory = process.env.FAMILY_OS_E2E_DATA_DIR!;
const importNativeEsm = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<Record<string, any>>;
test.describe.configure({ mode: "serial" });


function importWorkspaceModule(relativePath: string) {
  return importNativeEsm(pathToFileURL(resolve(process.cwd(), relativePath)).href);
}

function bonusContract(recordRef: string, title: string, minimumSpend = "1000.00") {
  return {
    recordRef,
    clientActionId: randomUUID(),
    recordType: "bonus_contract",
    data: {
      title,
      offerType: "welcome",
      rewardKind: "cash",
      rewardValue: "750.00",
      currency: "USD",
      minimumSpend,
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
      accountRef: null,
      sourceLabel: "Synthetic issuer offer",
      sourceEvidenceRef: "https://issuer.example/synthetic-offer",
      sourceAsOf: "2026-01-01",
      ownerConfirmedTerms: true,
    },
  };
}

function bonusActivity(recordRef: string, contractRef: string, overrides: Record<string, unknown> = {}) {
  return {
    recordRef,
    clientActionId: randomUUID(),
    recordType: "bonus_posting",
    data: {
      contractRef,
      kind: "purchase",
      amount: "600.00",
      currency: "USD",
      date: "2026-11-02",
      posting: "posted",
      eligibility: "confirmed_eligible",
      sourceLabel: "Synthetic statement",
      sourceEvidenceRef: "https://issuer.example/synthetic-statement",
      ownerConfirmedEligibility: true,
      originalActivityRef: null,
      ...overrides,
    },
  };
}

async function makeCleanOwnerArtifact(label: string) {
  const [authz, dbModule, payloadCryptoModule, sources] = await Promise.all([
    importWorkspaceModule("packages/platform/authz/index.mjs"),
    importWorkspaceModule("packages/platform/db/index.mjs"),
    importWorkspaceModule("packages/platform/runtime/payload-crypto.mjs"),
    importWorkspaceModule("packages/platform/sources/index.mjs"),
  ]);
  const { resolvePrincipal } = authz;
  const { openDatabase } = dbModule;
  const { createPayloadCryptoFromEnvironment } = payloadCryptoModule;
  const { createArtifactMetadata, createImportBatch } = sources;
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(testDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const now = "2026-11-27T12:00:00.000Z";
    const contentSha256 = createHash("sha256").update(`${label}:${randomUUID()}`).digest("hex");
    const batch = createImportBatch(db, principal, {
      idempotencyKey: `${label}-${randomUUID()}`, contentSha256, inputMime: "application/pdf", inputSizeBytes: 64,
      parserId: "synthetic.refund-treatment-evidence", parserVersion: "1", now,
    });
    const blobRef = `blob:${randomUUID()}`;
    const artifact = createArtifactMetadata(db, principal, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: "application/pdf", declaredMimeType: "application/pdf",
      byteSize: 64, receivedAt: now, capturedAt: now, encryptedBlobRef: blobRef, now,
    });
    db.prepare("INSERT INTO encrypted_artifact_blobs (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at) VALUES (?, ?, ?, ?, ?, 64, ?, 'present', ?)")
      .run(blobRef, artifact.artifactId, principal.householdId, principal.userId, `${label}-${artifact.artifactId}`, `blob-${randomUUID()}.json`, now);
    db.prepare("INSERT INTO artifact_scan_evidence (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at) VALUES (?, ?, ?, ?, ?, 'synthetic-e2e', '1', 'fixture-only', 'clean', 'synthetic_fixture_only', ?)")
      .run(randomUUID(), artifact.artifactId, principal.householdId, principal.userId, contentSha256, now);
    db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);
    return artifact.artifactId as string;
  } finally { db.close(); payloadCrypto.close(); }
}

test("W-T-R067/R068/R070/R071/R075, PL010: sourced bonus progress persists privately and stays exact", async ({ browser, playwright, request }, testInfo) => {
  const ownerTitle = `Owner-private synthetic offer ${testInfo.project.name}`;
  const ownerRecordRef = randomUUID();
  const ownerCreate = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin },
    data: bonusContract(ownerRecordRef, ownerTitle),
  });
  expect(ownerCreate.status()).toBe(201);
  expect(ownerCreate.headers()["cache-control"]).toContain("no-store");
  expect((await (await request.get("/api/v1/wallet/bonus-progress")).json()).offers.map((offer: { contract: { recordRef: string } }) => offer.contract.recordRef)).toContain(ownerRecordRef);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/wallet/bonus-progress")).status()).toBe(401);
    const anonymousWrite = await anonymous.post("/api/v1/wallet/bonus-progress", {
      headers: { origin, "content-type": "application/json" },
      data: bonusContract(randomUUID(), "Rejected anonymous offer"),
    });
    expect(anonymousWrite.status()).toBe(401);
    const crossOrigin = await request.post("/api/v1/wallet/bonus-progress", {
      headers: { origin: "https://attacker.invalid" },
      data: bonusContract(randomUUID(), "Rejected cross-origin offer"),
    });
    expect(crossOrigin.status()).toBe(403);
  } finally { await anonymous.dispose(); }

  const invite = JSON.parse(await readFile(`${testDirectory}/bonus-invite.tokens.json`, "utf8"))[testInfo.project.name] as { email: string; token: string };
  const member = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const signup = await member.request.post("/api/auth/sign-up/email", {
      headers: { origin, "content-type": "application/json" },
      data: { inviteToken: invite.token, name: "Synthetic Bonus Member", email: invite.email, password: "Synthetic-Bonus-Member-001!" },
    });
    expect(signup.status()).toBe(200);
    const privateOffers = await member.request.get("/api/v1/wallet/bonus-progress");
    expect(privateOffers.status()).toBe(200);
    expect(await privateOffers.json()).toMatchObject({ offers: [], sourceCoverage: "unknown", liveSource: "not_connected" });
    const crossOwnerActivity = await member.request.post("/api/v1/wallet/bonus-progress", {
      headers: { origin, "content-type": "application/json" },
      data: { recordRef: randomUUID(), clientActionId: randomUUID(), recordType: "bonus_posting", data: {
        contractRef: ownerRecordRef, kind: "purchase", amount: "1.00", currency: "USD", date: "2026-11-02",
        posting: "posted", eligibility: "unknown", sourceLabel: null, sourceEvidenceRef: null,
        ownerConfirmedEligibility: false, originalActivityRef: null,
      } },
    });
    expect(crossOwnerActivity.status()).toBe(404);

    const title = `Synthetic offer ${testInfo.project.name}`;
    const contractRef = randomUUID();
    const memberOffer = await member.request.post("/api/v1/wallet/bonus-progress", {
      headers: { origin, "content-type": "application/json" },
      data: bonusContract(contractRef, title),
    });
    expect(memberOffer.status()).toBe(201);
    const entries = [
      bonusActivity(randomUUID(), contractRef),
      bonusActivity(randomUUID(), contractRef, { amount: "200.00", date: "2026-11-04", posting: "pending" }),
      bonusActivity(randomUUID(), contractRef, { amount: "50.00", date: null, eligibility: "unknown", sourceLabel: null, sourceEvidenceRef: null, ownerConfirmedEligibility: false }),
      bonusActivity(randomUUID(), contractRef, { kind: "fee", amount: "25.00", date: "2026-11-05", eligibility: "unknown", sourceLabel: null, sourceEvidenceRef: null, ownerConfirmedEligibility: false }),
    ];
    let purchaseRef = "";
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (index === 0) purchaseRef = entry.recordRef;
      const saved = await member.request.post("/api/v1/wallet/bonus-progress", {
        headers: { origin, "content-type": "application/json" }, data: entry,
      });
      expect(saved.status()).toBe(201);
    }
    const refund = await member.request.post("/api/v1/wallet/bonus-progress", {
      headers: { origin, "content-type": "application/json" },
      data: bonusActivity(randomUUID(), contractRef, {
        kind: "refund", amount: "-100.00", date: "2026-11-06", originalActivityRef: purchaseRef,
        sourceLabel: "Synthetic refund statement", sourceEvidenceRef: "https://issuer.example/synthetic-refund",
      }),
    });
    expect(refund.status()).toBe(201);
    const memberProgress = await member.request.get("/api/v1/wallet/bonus-progress");
    expect(memberProgress.status()).toBe(200);
    const progressBody = await memberProgress.json();
    const savedOffer = progressBody.offers.find((offer: { contract: { recordRef: string } }) => offer.contract.recordRef === contractRef);
    expect(savedOffer.progress).toMatchObject({
      status: "active",
      confirmedSpend: { minor: 50_000, currency: "USD" },
      pendingSpend: { minor: 20_000, currency: "USD" },
      unresolvedActivityMinor: 5_000,
      remainingConfirmed: { minor: 50_000, currency: "USD" },
    });
    expect(progressBody).toMatchObject({ sourceCoverage: "unknown", liveSource: "not_connected" });

    const page = await member.newPage();
    await page.goto("/wallet/bonuses");
    await expect(page.getByRole("heading", { name: "Welcome bonuses" })).toBeVisible();
    const offer = page.locator(".bonus-offer").filter({ hasText: title });
    await expect(offer).toContainText("USD 500.00");
    await expect(offer).toContainText("USD 1000.00");
    await expect(offer).not.toContainText("USD USD");
    await expect(offer).toContainText("USD 200.00");
    await expect(offer).toContainText("USD 50.00");
    await expect(offer).toContainText("5 activity records");
    await expect(offer).toContainText("source coverage unknown");
    const estimatedTitle = `Synthetic incomplete terms ${testInfo.project.name}`;
    const offerTermsDisclosure = page.locator("details.bonus-manual-entry").nth(0);
    await expect(offerTermsDisclosure).not.toHaveAttribute("open", "");
    const offerTermsSummary = offerTermsDisclosure.locator("summary");
    const summaryBounds = await offerTermsSummary.boundingBox();
    expect(summaryBounds?.height ?? 0).toBeGreaterThanOrEqual(44);
    const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: join(screenshotDirectory, `wallet-bonus-overview-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
    await activateControl(page, offerTermsSummary, testInfo.project.name);
    await expect(offerTermsDisclosure).toHaveAttribute("open", "");
    const offerForm = offerTermsDisclosure.locator("form.wallet-form");
    const bonusFormColumns = await offerForm.evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
    expect(bonusFormColumns).toBe(testInfo.project.name.includes("mobile") ? 1 : 3);
    const minimumSpendInput = offerForm.locator('[name="minimumSpend"]');
    const minimumSpendFits = await minimumSpendInput.evaluate((element) => element.clientWidth > 0 && element.scrollWidth <= element.clientWidth);
    expect(minimumSpendFits).toBe(true);
    const bonusFormScreenshot = join(screenshotDirectory, `wallet-bonus-form-${testInfo.project.name}.png`);
    await page.screenshot({ path: bonusFormScreenshot, fullPage: !testInfo.project.name.endsWith("mobile") });
    await offerForm.locator('[name="title"]').fill(estimatedTitle);
    await offerForm.locator('[name="rewardKind"]').selectOption("points");
    await offerForm.locator('[name="rewardValue"]').fill("50000");
    const estimatedSave = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/bonus-progress") && response.request().method() === "POST", { timeout: 8000 });
    await offerForm.locator('[name="title"]').press("Enter");
    const estimatedResponse = await estimatedSave;
    expect(estimatedResponse.status()).toBe(201);
    await expect(page.getByRole("status")).toContainText("Offer terms saved privately");
    const estimatedReceipt = await estimatedResponse.json();
    const afterFormSave = await member.request.get("/api/v1/wallet/bonus-progress");
    expect(afterFormSave.status()).toBe(200);
    const afterFormBody = await afterFormSave.json();
    const estimatedOfferData = afterFormBody.offers.find((offer: { contract: { recordRef: string } }) => offer.contract.recordRef === estimatedReceipt.result.recordRef);
    expect(estimatedOfferData).toMatchObject({
      contract: { title: estimatedTitle, status: "estimated", thresholdMinor: null, sourceAsOf: null },
      progress: { status: "unknown", threshold: null, confirmedSpend: null },
    });
    const estimatedCard = page.locator(".bonus-offer").filter({ hasText: estimatedTitle });
    await expect(estimatedCard).toContainText("minimum spend unknown");
    await expect(estimatedCard).toContainText("estimated terms");
    await expect(estimatedCard).toContainText("Confirmed eligible spendUnknown");
    await expect(estimatedCard).toContainText("as of unknown");
  } finally { await member.close(); }
});

test("bonus load failure stays distinct from an empty feed and marks retained data stale", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ storageState: process.env.FAMILY_OS_E2E_STORAGE_STATE!, serviceWorkers: "block" });
  const page = await context.newPage();
  const routePattern = "**/api/v1/wallet/bonus-progress";
  const unavailable = { status: 503, contentType: "application/json", body: JSON.stringify({ error: "bonus_unavailable" }) };
  let failInitialRead = true;
  await page.route(routePattern, async (route) => {
    if (route.request().method() === "GET" && failInitialRead) {
      failInitialRead = false;
      await route.fulfill(unavailable);
      return;
    }
    await route.continue();
  });
  try {
    await page.goto("/wallet/bonuses");
    await expect(page.getByRole("heading", { name: "Bonus records unavailable" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No offers imported" })).toHaveCount(0);
    await activateControl(page, page.getByRole("button", { name: "Retry bonus records" }), testInfo.project.name);
    await expect(page.locator(".bonus-offer").first()).toBeVisible();
    const refreshButton = page.getByRole("button", { name: "Refresh" });
    await expect(refreshButton).toBeEnabled();

    await page.unroute(routePattern);
    await page.route(routePattern, async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill(unavailable);
        await page.unroute(routePattern);
        return;
      }
      await route.continue();
    });
    const failedRefresh = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/bonus-progress") && response.request().method() === "GET" && response.status() === 503);
    await activateControl(page, refreshButton, testInfo.project.name);
    await failedRefresh;
    await expect(page.locator(".bonus-load-error")).toContainText("Showing the last loaded records, which may be stale");
    await expect(page.locator(".bonus-offer").first()).toBeVisible();
  } finally {
    await page.unroute(routePattern);
    await context.close();
  }
});

test("W-T-R067/R068/R071/R075 — owner reviews an existing refund without changing its purchase or amount", async ({ page, playwright, request }, testInfo) => {
  const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
  const title = `Synthetic refund review ${testInfo.project.name}`;
  const contractRef = randomUUID();
  const contract = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: bonusContract(contractRef, title, "6000.00"),
  });
  expect(contract.status()).toBe(201);
  const purchaseRef = randomUUID();
  const purchase = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: bonusActivity(purchaseRef, contractRef, { amount: "6150.00" }),
  });
  expect(purchase.status()).toBe(201);
  const refundRef = randomUUID();
  const refund = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: bonusActivity(refundRef, contractRef, {
      kind: "refund", amount: "-350.00", date: "2026-11-15", eligibility: "unknown",
      sourceLabel: null, sourceEvidenceRef: null, ownerConfirmedEligibility: false, originalActivityRef: purchaseRef,
    }),
  });
  expect(refund.status()).toBe(201);
  const treatmentEvidenceRef = await makeCleanOwnerArtifact(`refund-treatment-${testInfo.project.name}`);
  const before = await request.get("/api/v1/wallet/bonus-progress");
  expect(before.status()).toBe(200);
  const beforeOffer = (await before.json()).offers.find((offer: { contract: { recordRef: string } }) => offer.contract.recordRef === contractRef);
  expect(beforeOffer.progress).toMatchObject({
    confirmedSpend: { minor: 615_000, currency: "USD" },
    unresolvedActivityMinor: 35_000,
    remainingConfirmed: { minor: 0, currency: "USD" },
  });

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const unauthorized = await anonymous.put("/api/v1/wallet/bonus-progress", {
      headers: { origin, "content-type": "application/json" },
      data: { recordRef: refundRef, expectedVersion: 1, clientActionId: randomUUID(), eligibility: "confirmed_eligible",
        sourceLabel: "Synthetic source", sourceEvidenceRef: `artifact:${treatmentEvidenceRef}`, ownerConfirmedEligibility: true },
    });
    expect(unauthorized.status()).toBe(401);
  } finally { await anonymous.dispose(); }

  await page.goto("/wallet/bonuses");
  const offer = page.locator(".bonus-offer").filter({ hasText: title });
  await expect(offer).toBeVisible();
  const review = offer.locator("details.refund-treatment");
  const reviewSummary = review.locator("summary");
  await activateControl(page, reviewSummary, testInfo.project.name);
  const treatmentForm = review.locator("form.wallet-form");
  await treatmentForm.locator('[name="eligibility"]').selectOption("confirmed_eligible");
  await treatmentForm.locator('[name="sourceLabel"]').fill("Synthetic owner-reviewed issuer terms");
  await treatmentForm.locator('[name="sourceEvidenceRef"]').fill(`artifact:${treatmentEvidenceRef}`);
  const eligibilityConfirmation = treatmentForm.locator('[name="ownerConfirmedEligibility"]');
  await activateControl(page, eligibilityConfirmation, testInfo.project.name, "check");
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/bonus-progress") && response.request().method() === "PUT");
  const saveButton = treatmentForm.getByRole("button", { name: "Save refund review" });
  await activateControl(page, saveButton, testInfo.project.name);
  expect((await saved).status()).toBe(200);
  await expect(page.locator('p.form-message[role="status"]')).toContainText("Refund treatment saved as an owner assertion");
  await expect(offer).toContainText("USD 5800.00");
  await expect(offer).toContainText("USD 200.00");
  await expect(offer).toContainText("source coverage unknown");

  const staleUpdate = await request.put("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: { recordRef: refundRef, expectedVersion: 1, clientActionId: randomUUID(), eligibility: "confirmed_ineligible",
      sourceLabel: "Synthetic source correction", sourceEvidenceRef: `artifact:${treatmentEvidenceRef}`, ownerConfirmedEligibility: true },
  });
  expect(staleUpdate.status(), JSON.stringify(await staleUpdate.json())).toBe(409);
  const immutableAmountChange = await request.put("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: { recordRef: refundRef, expectedVersion: 2, clientActionId: randomUUID(), eligibility: "confirmed_ineligible",
      sourceLabel: "Synthetic source correction", sourceEvidenceRef: `artifact:${treatmentEvidenceRef}`, ownerConfirmedEligibility: true, amount: "-1.00" },
  });
  expect(immutableAmountChange.status()).toBe(400);

  const screenshotDirectory = resolve(process.cwd(), "evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({
    path: resolve(screenshotDirectory, `wallet-refund-treatment-${testInfo.project.name}.png`),
    fullPage: !testInfo.project.name.endsWith("mobile"),
  });
});
