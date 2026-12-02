import { activateControl } from "../helpers/activate-control.ts";
import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createPayloadCryptoFromEnvironment } from "../../packages/platform/runtime/payload-crypto.mjs";
import { createArtifactMetadata, createImportBatch } from "../../packages/platform/sources/index.mjs";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
const ownerName = "Synthetic travel credit " + randomUUID().slice(0, 6);

function localDateInTimezone(timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function makeCleanEvidence() {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const now = "2026-11-27T12:00:00.000Z";
    const contentSha256 = createHash("sha256").update("synthetic-benefit-evidence:" + randomUUID()).digest("hex");
    const batch = createImportBatch(db, principal, {
      idempotencyKey: "benefit-e2e-" + randomUUID(), contentSha256, inputMime: "text/plain", inputSizeBytes: 64,
      parserId: "synthetic.e2e_fixture", parserVersion: "1", now,
    });
    const blobRef = "blob:" + randomUUID();
    const artifact = createArtifactMetadata(db, principal, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: "text/plain", declaredMimeType: "text/plain",
      byteSize: 64, receivedAt: now, capturedAt: now, encryptedBlobRef: blobRef, now,
    });
    db.prepare("INSERT INTO encrypted_artifact_blobs (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at) VALUES (?, ?, ?, ?, ?, 64, ?, 'present', ?)")
      .run(blobRef, artifact.artifactId, principal.householdId, principal.userId, "benefit-" + artifact.artifactId, "blob-" + randomUUID() + ".json", now);
    db.prepare("INSERT INTO artifact_scan_evidence (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at) VALUES (?, ?, ?, ?, ?, 'synthetic-e2e', '1', 'fixture-only', 'clean', 'synthetic_fixture_only', ?)")
      .run(randomUUID(), artifact.artifactId, principal.householdId, principal.userId, contentSha256, now);
    db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);
    return artifact.artifactId;
  } finally { db.close(); payloadCrypto.close(); }
}

function cardRecord(recordRef) {
  const provenance = { sourceId: "synthetic.e2e_fixture", evidenceRef: recordRef, capturedAt: "2026-11-27T12:00:00.000Z", asOf: "2026-11-27", policyVersion: "fixture-v1" };
  const issuer = "Synthetic issuer";
  const product = "Synthetic travel card";
  const asserted = (value) => ({ status: "owner_asserted", value, provenance, reason: "Synthetic test fixture only" });
  return {
    id: recordRef, sourceNamespace: "synthetic.e2e_fixture", issuerId: issuer, productId: product, productVersionId: null,
    lifecycle: "active", openedOn: null, closedOn: null, lastFour: null,
    issuer: asserted(issuer), product: asserted(product), annualFee: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    renewalDate: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    eligibility: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    bonus: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
  };
}

async function signInShareMember(browser, projectName) {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const response = await context.request.post(origin + "/api/auth/sign-in/email", {
    headers: { origin, "content-type": "application/json" },
    data: { email: "share-" + projectName + "@familyos.test", password: "Synthetic-Share-Target-Password-001!" },
  });
  expect(response.status()).toBe(200);
  return context;
}

test("CX010 / W-T-R101/R130: evidenced issuer credit reversal recomputes allowance; unknowns and cross-owner access fail closed", async ({ page, request, playwright, browser }, testInfo) => {
  test.setTimeout(90_000);
  const browserErrors = [];
  const pendingNextAssets = new Set();
  const initialCookies = await page.context().cookies(origin);
  console.log(`Initial browser cookie names: ${JSON.stringify(initialCookies.map(({ name, domain, secure, sameSite }) => ({ name, domain, secure, sameSite })))}`);
  expect(initialCookies.some((cookie) => cookie.name === "family-os.session_token"), "synthetic owner session must load into the browser context").toBe(true);
  page.on("pageerror", (error) => browserErrors.push(`pageerror: ${error.stack ?? error.message}`));
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(`console: ${message.text()}`); });
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/_next/static/")) pendingNextAssets.add(new URL(request.url()).pathname); });
  page.on("requestfinished", (request) => { pendingNextAssets.delete(new URL(request.url()).pathname); });
  page.on("requestfailed", (request) => {
    const asset = new URL(request.url()).pathname;
    if (pendingNextAssets.delete(asset)) browserErrors.push(`asset request failed: ${asset} · ${request.failure()?.errorText ?? "unknown"}`);
  });
  const periodDate = localDateInTimezone("America/Chicago");
  const accountRef = randomUUID();
  const account = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: { recordRef: accountRef, clientActionId: randomUUID(), recordType: "card_account", data: cardRecord(accountRef) },
  });
  expect(account.status()).toBe(201);
  const unsupportedArtifact = await request.post("/api/v1/wallet/benefits", {
    headers: { origin },
    data: {
      recordRef: randomUUID(), clientActionId: randomUUID(), data: {
        label: "Rejected unattached evidence", accountRef, currency: "USD", cap: "50.00",
        cadence: "monthly", timezone: "America/Chicago", anniversaryAnchor: null,
        effectiveFrom: null, effectiveTo: null, scope: "account", enrollmentRequirement: "not_required",
        enrollmentState: "unknown", termsState: "unknown", sourceEvidenceRef: randomUUID(),
        sourceLabel: "Synthetic missing file", sourceAsOf: "2026-11-01", ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
      },
    },
  });
  expect(unsupportedArtifact.status()).toBe(422);
  expect(await unsupportedArtifact.json()).toEqual({ error: "source_evidence_unavailable" });
  const staleTerms = await request.post("/api/v1/wallet/benefits", {
    headers: { origin },
    data: {
      recordRef: randomUUID(), clientActionId: randomUUID(), data: {
        label: "Rejected stale terms", accountRef, currency: "USD", cap: "50.00",
        cadence: "monthly", timezone: "America/Chicago", anniversaryAnchor: null,
        effectiveFrom: null, effectiveTo: null, scope: "account", enrollmentRequirement: "not_required",
        enrollmentState: "unknown", termsState: "stale", sourceEvidenceRef: null, sourceLabel: null, sourceAsOf: null,
        ownerConfirmedTerms: true, ownerConfirmedEnrollment: false,
      },
    },
  });
  expect(staleTerms.status()).toBe(400);
  expect(await staleTerms.json()).toEqual({ error: "terms_state_requires_review" });
  const artifactRef = await makeCleanEvidence();
  const pageAuthCookie = (await page.context().cookies(origin)).find((cookie) => cookie.name === "family-os.session_token");
  console.log(`Wallet route auth cookie: ${JSON.stringify({ present: Boolean(pageAuthCookie), domain: pageAuthCookie?.domain ?? null, secure: pageAuthCookie?.secure ?? null, sameSite: pageAuthCookie?.sameSite ?? null })}`);
  try { await page.goto("/wallet/benefits"); }
  catch (error) {
    console.error(`Unfinished Next assets: ${JSON.stringify([...pendingNextAssets])}`);
    throw error;
  }
  const main = page.locator("#main-content");
  await expect.poll(async () => ({ hydrated: await main.getAttribute("data-app-hydrated"), browserErrors }), { timeout: 7000 })
    .toEqual({ hydrated: "true", browserErrors: [] });
  await expect(page.getByRole("heading", { name: "Benefits" })).toBeVisible();
  await expect(page.locator(".sidebar .nav-link[aria-current='page']")).toHaveCount(1);
  await expect(page.locator(".sidebar .nav-link[aria-current='page']")).toHaveAttribute("href", "/wallet/benefits");
  await expect(page.getByText(/issuer catalog coverage: unknown/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Benefit allowances" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Benefit use history" })).toHaveCount(0);
  await expect(page.getByText("No saved benefit terms yet.", { exact: true })).toBeVisible();

  const benefitDisclosure = page.locator(".wallet-benefits-workspace details.wallet-manual-entry").nth(0);
  await expect(benefitDisclosure).not.toHaveAttribute("open", "");
  const sourceFirstScreenshotDirectory = "evidence/screens";
  await mkdir(sourceFirstScreenshotDirectory, { recursive: true });
  await page.screenshot({ path: `${sourceFirstScreenshotDirectory}/wallet-benefit-overview-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });
  await expect(page).toHaveScreenshot("source-first-benefits-viewport.png", { animations: "disabled", caret: "hide", scale: "css" });
  await activateControl(page, benefitDisclosure.locator("summary"), testInfo.project.name);
  await expect(benefitDisclosure).toHaveAttribute("open", "");
  const benefitForm = benefitDisclosure.locator("form.wallet-form");
  await benefitForm.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${sourceFirstScreenshotDirectory}/wallet-benefit-terms-${testInfo.project.name}.png`, animations: "disabled", caret: "hide" });
  await benefitForm.getByLabel("Benefit name").fill(ownerName);
  await benefitForm.getByLabel("Card account").selectOption(accountRef);
  await benefitForm.getByLabel("Exact allowance in USD (optional)").fill("100.00");
  await benefitForm.getByLabel("Reset cadence").selectOption("monthly");
  await benefitForm.getByLabel("Issuer or account timezone").fill("America/Chicago");
  await benefitForm.getByLabel("Benefit scope").selectOption("account");
  await benefitForm.locator('[name="enrollmentRequirement"]').selectOption("not_required");
  await benefitForm.getByLabel("Private evidence reference").fill(artifactRef);
  await benefitForm.getByLabel("Source label (optional)").fill("Synthetic private card benefit attachment");
  await benefitForm.getByLabel("Evidence as of (optional)").fill(periodDate);
  await activateControl(page, benefitForm.getByLabel("I checked these exact terms against my private attachment."), testInfo.project.name, "check");
  const createBenefitPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits") && response.request().method() === "POST");
  await activateControl(page, benefitForm.getByRole("button", { name: "Save private benefit" }), testInfo.project.name);
  const createdBenefitResponse = await createBenefitPromise;
  const createdBenefitBody = await createdBenefitResponse.json();
  expect(createdBenefitResponse.status(), JSON.stringify({ body: createdBenefitBody, request: createdBenefitResponse.request().postDataJSON() })).toBe(201);
  const benefitRef = createdBenefitBody.result.recordRef;
  await expect(page.getByText("Benefit terms saved privately", { exact: false })).toBeVisible();
  const benefitCard = page.locator(".wallet-card-list").first().locator(".wallet-card-row").filter({ hasText: ownerName });
  await expect(benefitCard).toContainText("Owner confirmed from private evidence");
  await expect(benefitCard).toContainText("USD 100.00");

  const allowanceSection = page.locator(".wallet-benefits-workspace > .section-card").filter({ has: page.getByRole("heading", { name: "Benefit allowances" }) });
  await expect(allowanceSection).toBeVisible();
  const refreshButton = allowanceSection.getByRole("button", { name: "Refresh" });
  expect(await refreshButton.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe("nowrap");
  const refreshBounds = await refreshButton.boundingBox();
  expect(refreshBounds?.height ?? 0).toBeGreaterThanOrEqual(testInfo.project.name.endsWith("mobile") ? 44 : 36);
  expect(refreshBounds?.height ?? 99).toBeLessThan(50);
  const allowanceStyle = await allowanceSection.evaluate((element) => ({ left: getComputedStyle(element).borderLeftWidth, top: getComputedStyle(element).borderTopWidth }));
  expect(allowanceStyle).toEqual({ left: "0px", top: "1px" });
  if (testInfo.project.name.endsWith("mobile")) {
    const heading = await refreshButton.locator("xpath=ancestor::div[contains(@class,'section-heading')]").evaluate((element) => getComputedStyle(element).flexDirection);
    expect(heading).toBe("column");
  }

  const memberBody = await (await request.get("/api/v1/wallet/benefits")).json();
  const memberId = memberBody.members.find((member) => member.name.includes("Share Target")).userId;
  const usageDisclosure = page.locator(".wallet-benefits-workspace details.wallet-manual-entry").nth(1);
  await activateControl(page, usageDisclosure.locator("summary"), testInfo.project.name);
  const useForm = usageDisclosure.locator("form.wallet-form");
  await useForm.locator('[name="benefitRef"]').selectOption(benefitRef);
  await useForm.getByLabel("Amount in USD").fill("12.34");
  await useForm.getByLabel("Use date (optional)").fill(periodDate);
  await useForm.getByLabel("Posting state").selectOption("posted");
  await useForm.getByLabel("Private evidence reference").fill(artifactRef);
  await useForm.getByLabel("Source label (optional)").fill("Synthetic private account statement");
  await useForm.getByLabel("Evidence as of (optional)").fill(periodDate);
  await activateControl(page, useForm.getByLabel("I confirmed this exact use against my private attachment."), testInfo.project.name, "check");
  const createUsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits/usage") && response.request().method() === "POST");
  await activateControl(page, useForm.getByRole("button", { name: "Save benefit use" }), testInfo.project.name);
  const createdUseResponse = await createUsePromise;
  expect(createdUseResponse.status()).toBe(201);
  const createdUseBody = await createdUseResponse.json();
  const originalUseRef = createdUseBody.result.recordRef;
  await expect(page.getByText("Benefit use or issuer credit reversal saved privately", { exact: false })).toBeVisible();
  await expect(page.locator(".wallet-card-list").first().locator(".wallet-card-row").filter({ hasText: ownerName })).toContainText("USD 87.66");

  await useForm.getByLabel("Benefit").selectOption(benefitRef);
  await useForm.getByLabel("Positive amount in USD").fill("2.34");
  await useForm.getByLabel("Use date (optional)").fill(periodDate);
  await useForm.getByLabel("Posting state").selectOption("posted");
  await useForm.getByLabel("Reverses a posted issuer credit (optional)").selectOption(originalUseRef);
  await useForm.getByLabel("Private evidence reference").fill(artifactRef);
  await useForm.getByLabel("Source label (optional)").fill("Synthetic issuer credit reversal");
  await useForm.getByLabel("Evidence as of (optional)").fill(periodDate);
  await activateControl(page, useForm.getByLabel("I confirmed this exact use against my private attachment."), testInfo.project.name, "check");
  const reversalPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits/usage") && response.request().method() === "POST");
  await activateControl(page, useForm.getByRole("button", { name: "Save benefit use" }), testInfo.project.name);
  const reversalResponse = await reversalPromise;
  expect(reversalResponse.status(), JSON.stringify(await reversalResponse.json())).toBe(201);
  await expect(page.getByText("issuer credit reversal saved privately", { exact: false })).toBeVisible();
  await expect(page.locator(".wallet-card-list").first().locator(".wallet-card-row").filter({ hasText: ownerName })).toContainText("USD 90.00");
  const confirmedUses = await (await request.get("/api/v1/wallet/benefits/usage?limit=200")).json();
  const linkedUseRows = confirmedUses.uses.filter((use) => use.data.benefitId === benefitRef);
  expect(linkedUseRows).toHaveLength(2);
  expect(linkedUseRows.some((use) => use.recordRef === originalUseRef && use.data.amountMinor === 1234 && !use.data.reversalOf)).toBe(true);
  expect(linkedUseRows.some((use) => use.data.reversalOf === originalUseRef && use.data.amountMinor === -234)).toBe(true);
  const excessiveReversal = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin }, data: {
      recordRef: randomUUID(), clientActionId: randomUUID(), data: {
        benefitRef, amount: "10.01", date: periodDate, subjectMemberId: null,
        subjectEligibilityState: "not_applicable", posting: "posted", evidenceState: "unknown",
        sourceEvidenceRef: artifactRef, sourceLabel: "Synthetic over-reversal attempt",
        ownerConfirmedUse: true, ownerConfirmedSubjectEligibility: false, sourceAsOf: periodDate, reversalOf: originalUseRef,
      },
    },
  });
  expect(excessiveReversal.status()).toBe(400);
  expect(await excessiveReversal.json()).toEqual({ error: "reversal_amount_exceeds_remaining" });

  const unverified = {
    recordRef: randomUUID(), clientActionId: randomUUID(), data: {
      label: "Synthetic unknown " + testInfo.project.name, accountRef, currency: "USD", cap: "25.50",
      cadence: null, timezone: null, anniversaryAnchor: null, effectiveFrom: null, effectiveTo: null,
      scope: "account", enrollmentRequirement: "unknown", enrollmentState: "unknown", termsState: "unknown",
      sourceEvidenceRef: null, sourceLabel: null, sourceAsOf: null, ownerConfirmedTerms: false, ownerConfirmedEnrollment: false,
    },
  };
  const firstWrite = await request.post("/api/v1/wallet/benefits", { headers: { origin }, data: unverified });
  const replayWrite = await request.post("/api/v1/wallet/benefits", { headers: { origin }, data: unverified });
  expect(firstWrite.status()).toBe(201);
  expect(replayWrite.status()).toBe(201);
  const firstBody = await firstWrite.json();
  const replayBody = await replayWrite.json();
  expect(replayBody.result.recordRef).toBe(firstBody.result.recordRef);
  expect(replayBody.result.replayed).toBe(true);
  const workspace = await (await request.get("/api/v1/wallet/benefits")).json();
  const savedBenefit = workspace.benefits.find((item) => item.rule.id === benefitRef);
  expect(savedBenefit.balance).toMatchObject({
    status: "partial", confirmedRemaining: { minor: 9_000, currency: "USD" },
    pendingUsed: { minor: 0, currency: "USD" }, unresolvedUsage: { minor: 0, currency: "USD" },
  });
  const unknownBenefit = workspace.benefits.find((item) => item.rule.label === unverified.data.label);
  expect(unknownBenefit.balance).toMatchObject({ status: "unknown", confirmedRemaining: null });
  expect(workspace.benefits.filter((item) => item.rule.label === unverified.data.label)).toHaveLength(1);
  expect(workspace.sourceCoverage).toBe("unknown");

  const partyBenefitRef = randomUUID();
  const partyBenefit = await request.post("/api/v1/wallet/benefits", {
    headers: { origin },
    data: {
      recordRef: partyBenefitRef, clientActionId: randomUUID(), data: {
        ...unverified.data, label: "Synthetic party benefit " + testInfo.project.name, scope: "eligible_party",
        cadence: "monthly", timezone: "America/Chicago", enrollmentRequirement: "not_required",
      },
    },
  });
  expect(partyBenefit.status()).toBe(201);
  const partyUse = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin },
    data: {
      recordRef: randomUUID(), clientActionId: randomUUID(), data: {
        benefitRef: partyBenefitRef, amount: "5.00", date: periodDate, subjectMemberId: memberId,
        posting: "pending", evidenceState: "unknown", sourceEvidenceRef: null, sourceLabel: null,
        ownerConfirmedUse: false, sourceAsOf: null,
      },
    },
  });
  expect(partyUse.status()).toBe(201);
  const foreignPartyUse = await request.post("/api/v1/wallet/benefits/usage", {
    headers: { origin },
    data: {
      recordRef: randomUUID(), clientActionId: randomUUID(), data: {
        benefitRef: partyBenefitRef, amount: "5.00", date: periodDate, subjectMemberId: randomUUID(),
        posting: "pending", evidenceState: "unknown", sourceEvidenceRef: null, sourceLabel: null,
        ownerConfirmedUse: false, ownerConfirmedSubjectEligibility: false, sourceAsOf: null,
      },
    },
  });
  expect(foreignPartyUse.status()).toBe(404);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/wallet/benefits")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/wallet/benefits/usage")).status()).toBe(401);
    const unauthorizedWrite = await anonymous.post("/api/v1/wallet/benefits", { headers: { origin }, data: unverified });
    expect(unauthorizedWrite.status()).toBe(401);
  } finally { await anonymous.dispose(); }

  const crossOwnerContext = await signInShareMember(browser, testInfo.project.name);
  try {
    const privateList = await crossOwnerContext.request.get(origin + "/api/v1/wallet/benefits");
    expect(privateList.status()).toBe(200);
    expect((await privateList.json()).benefits).toEqual([]);
    const crossOwnerUse = await crossOwnerContext.request.post(origin + "/api/v1/wallet/benefits/usage", {
      headers: { origin },
      data: {
        recordRef: randomUUID(), clientActionId: randomUUID(), data: {
          benefitRef, amount: "1.00", date: periodDate, subjectMemberId: null,
          posting: "posted", evidenceState: "unknown", sourceEvidenceRef: null, sourceLabel: null,
          ownerConfirmedUse: false, sourceAsOf: null,
        },
      },
    });
    expect(crossOwnerUse.status()).toBe(404);
    const crossOwnerAccount = await crossOwnerContext.request.post(origin + "/api/v1/wallet/benefits", {
      headers: { origin },
      data: { ...unverified, recordRef: randomUUID(), clientActionId: randomUUID() },
    });
    expect(crossOwnerAccount.status()).toBe(404);
  } finally { await crossOwnerContext.close(); }

  const crossOrigin = await request.post("/api/v1/wallet/benefits", {
    headers: { origin: "https://attacker.invalid" }, data: unverified,
  });
  expect(crossOrigin.status()).toBe(403);
  expect(createdBenefitBody.result.version).toBeGreaterThan(0);
  const screenshotDirectory = join(process.cwd(), "evidence", "screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.locator(".wallet-benefits-workspace").screenshot({ path: join(screenshotDirectory, "wallet-benefit-reversal-" + testInfo.project.name + ".png"), animations: "disabled", caret: "hide" });
});
