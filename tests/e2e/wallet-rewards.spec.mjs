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
    const contentSha256 = createHash("sha256").update("synthetic-reward-evidence:" + randomUUID()).digest("hex");
    const batch = createImportBatch(db, principal, {
      idempotencyKey: "reward-e2e-" + randomUUID(), contentSha256, inputMime: "text/plain", inputSizeBytes: 64,
      parserId: "synthetic.e2e_fixture", parserVersion: "1", now,
    });
    const blobRef = "blob:" + randomUUID();
    const artifact = createArtifactMetadata(db, principal, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: "text/plain", declaredMimeType: "text/plain",
      byteSize: 64, receivedAt: now, capturedAt: now, encryptedBlobRef: blobRef, now,
    });
    db.prepare("INSERT INTO encrypted_artifact_blobs (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at) VALUES (?, ?, ?, ?, ?, 64, ?, 'present', ?)")
      .run(blobRef, artifact.artifactId, principal.householdId, principal.userId, "reward-" + artifact.artifactId, "blob-" + randomUUID() + ".json", now);
    db.prepare("INSERT INTO artifact_scan_evidence (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at) VALUES (?, ?, ?, ?, ?, 'synthetic-e2e', '1', 'fixture-only', 'clean', 'synthetic_fixture_only', ?)")
      .run(randomUUID(), artifact.artifactId, principal.householdId, principal.userId, contentSha256, now);
    db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);
    return artifact.artifactId;
  } finally { db.close(); payloadCrypto.close(); }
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

function input(data, recordType = "reward_account") {
  return { recordRef: randomUUID(), clientActionId: randomUUID(), recordType, data };
}

async function confirmFromPrivate(form, dateLabel, confirmationLabel, projectName) {
  const date = form.getByLabel(dateLabel);
  const confirmation = form.getByLabel(confirmationLabel);
  await date.evaluate((element) => element.blur());
  await confirmation.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await activateControl(form.page(), confirmation, projectName, "check");
}

async function openOwnerEntry(page, index, projectName) {
  const disclosure = page.locator(".wallet-rewards-workspace details.wallet-manual-entry").nth(index);
  await expect(disclosure).not.toHaveAttribute("open", "");
  const bounds = await disclosure.locator("summary").boundingBox();
  expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(44);
  await activateControl(page, disclosure.locator("summary"), projectName);
  await expect(disclosure).toHaveAttribute("open", "");
  return disclosure.locator("form.wallet-form");
}

test("W-T-R240/R241/R243/R246/R255/R261/R262 and CX009: persisted rewards and exact purchase refund adjustments remain private", async ({ page, request, playwright, browser }, testInfo) => {
  test.setTimeout(90_000);
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(`pageerror: ${error.stack ?? error.message}`));
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(`console: ${message.text()}`); });
  const suffix = testInfo.project.name;
  await mkdir("evidence/screens", { recursive: true });
  const evidenceRef = await makeCleanEvidence();
  const privateId = "SyntheticMember-" + randomUUID().slice(0, 4);

  const coverage = await request.get("/api/v1/wallet/rewards");
  expect(coverage.status()).toBe(200);
  const coverageBody = await coverage.json();
  expect(coverageBody.sourceCoverage).toBe("unknown");
  expect(coverageBody.liveSource).toBe("not_connected");
  expect(coverage.headers()["cache-control"]).toContain("no-store");

  const paymentNumber = await request.post("/api/v1/wallet/rewards", {
    headers: { origin },
    data: input({
      programName: "Rejected synthetic payment number " + suffix, category: "bank", unit: "points", scale: 0,
      currency: null, membershipId: "4111111111111111", sourceState: "unknown", sourceEvidenceRef: null,
      sourceLabel: null, sourceAsOf: null, ownerConfirmedSource: false,
    }),
  });
  expect(paymentNumber.status()).toBe(400);
  expect(JSON.stringify(await (await request.get("/api/v1/wallet/rewards")).json())).not.toContain("4111111111111111");

  const crossOrigin = await request.post("/api/v1/wallet/rewards", {
    headers: { origin: "https://attacker.invalid" }, data: input({}),
  });
  expect(crossOrigin.status()).toBe(403);

  const unsupportedEvidence = await request.post("/api/v1/wallet/rewards", {
    headers: { origin }, data: input({
      programName: "Rejected synthetic unattached evidence " + suffix, category: "bank", unit: "points", scale: 0,
      currency: null, membershipId: null, sourceState: "unknown", sourceEvidenceRef: randomUUID(),
      sourceLabel: "Synthetic missing file", sourceAsOf: null, ownerConfirmedSource: false,
    }),
  });
  expect(unsupportedEvidence.status()).toBe(422);
  expect(await unsupportedEvidence.json()).toEqual({ error: "source_evidence_unavailable" });

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/wallet/rewards")).status()).toBe(401);
    expect((await anonymous.post("/api/v1/wallet/rewards", { headers: { origin }, data: input({}) })).status()).toBe(401);
  } finally { await anonymous.dispose(); }

  await page.goto("/wallet/rewards");
  const main = page.locator("#main-content");
  await expect.poll(async () => ({ hydrated: await main.getAttribute("data-app-hydrated"), browserErrors }), { timeout: 7000 })
    .toEqual({ hydrated: "true", browserErrors: [] });
  await expect(page.getByRole("heading", { name: "Rewards", level: 1 })).toBeVisible();
  const sourceStatus = page.getByTestId("rewards-source-status");
  await expect(sourceStatus).toContainText("Source coverage: unknown");
  await expect(sourceStatus).toContainText("Live sync: not connected");
  await expect(page.getByRole("link", { name: "Connect sources" })).toHaveAttribute("href", "/integrations");
  await expect(page.getByTestId("reward-program-next-step")).toContainText("No reviewed programs");
  await expect(page.getByTestId("reward-dependent-prerequisites")).toContainText("Save a program to unlock");
  for (const section of ["reward-balances", "reward-redemptions", "reward-transfers", "reward-earnings"]) {
    await expect(page.getByTestId(section)).toHaveCount(0);
  }
  const programsSection = page.locator(".wallet-rewards-workspace .section-card").filter({ has: page.getByRole("heading", { name: "Reward programs" }) });
  await expect(programsSection.getByRole("button", { name: "Refresh" })).toHaveCount(0, "refresh is not useful before a program exists");
  const programEntry = page.locator(".wallet-rewards-next-step details.wallet-manual-entry");
  await expect(programEntry).not.toHaveAttribute("open", "", "the manual fallback stays collapsed until requested");
  await expect(programEntry.locator("summary")).toContainText("Add verified reward terms");
  const sourceLinkBounds = await page.getByRole("link", { name: "Connect sources" }).boundingBox();
  expect(sourceLinkBounds?.height ?? 99).toBeLessThan(50);
  if (suffix.endsWith("mobile")) expect(sourceLinkBounds?.height ?? 0).toBeGreaterThanOrEqual(44);
  await page.locator(".wallet-rewards-workspace").screenshot({ path: `evidence/screens/wallet-rewards-overview-${suffix}.png`, animations: "disabled", caret: "hide" });
  await expect(page.locator(".wallet-rewards-workspace")).toHaveScreenshot("source-first-rewards-workspace.png", { animations: "disabled", caret: "hide", scale: "css" });
  const programForm = await openOwnerEntry(page, 0, testInfo.project.name);
  await page.locator(".wallet-rewards-next-step").screenshot({ path: `evidence/screens/wallet-rewards-program-entry-${suffix}.png`, animations: "disabled", caret: "hide" });
  await programForm.getByLabel("Program name").fill("Synthetic bank points " + suffix + " " + randomUUID().slice(0, 6));
  await programForm.getByLabel("Program category").selectOption("bank");
  await programForm.getByLabel("Reward unit").selectOption("points");
  await programForm.getByLabel("Exact unit decimals").fill("0");
  await programForm.getByLabel("Program membership ID").fill(privateId);
  await programForm.getByLabel("Evidence state").selectOption("confirmed");
  await programForm.getByLabel("Private evidence ID (from Inbox)").fill(evidenceRef);
  await programForm.getByLabel("Source label").fill("Synthetic private reward statement");
  await programForm.getByLabel("Evidence as of").fill("2026-11-26");
  await confirmFromPrivate(programForm, "Evidence as of", "I checked these exact program details against the attached private source.", testInfo.project.name);
  const programPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/rewards") && response.request().method() === "POST");
  await activateControl(page, programForm.getByRole("button", { name: "Save private program" }), testInfo.project.name);
  const programResponse = await programPromise;
  expect(programResponse.status()).toBe(201);
  const programBody = await (await request.get("/api/v1/wallet/rewards")).json();
  const program = programBody.programs.find((candidate) => candidate.membershipId === privateId);
  expect(program).toBeTruthy();
  expect(program.status).toBe("confirmed");
  const programCard = page.locator(".wallet-card-list").first().locator(".wallet-card-row").filter({ hasText: program.programName });
  await expect(programCard).toContainText("•••• " + privateId.slice(-4));
  await expect(programCard).not.toContainText(privateId);
  const balanceForm = await openOwnerEntry(page, 1, testInfo.project.name);
  await balanceForm.locator('[name="programRef"]').selectOption(program.id);
  await balanceForm.getByLabel("Available amount").fill("10000");
  await balanceForm.getByLabel("Pending amount").fill("2500");
  await balanceForm.getByLabel("Balance as of").fill("2026-11-26");
  await balanceForm.getByLabel("Evidence state").selectOption("confirmed");
  await balanceForm.getByLabel("Private evidence ID (from Inbox)").fill(evidenceRef);
  await balanceForm.getByLabel("Source label").fill("Synthetic private balance statement");
  await balanceForm.getByLabel("Evidence as of").fill("2026-11-26");
  await confirmFromPrivate(balanceForm, "Evidence as of", "I checked this exact balance and date against the attached private source.", testInfo.project.name);
  const balancePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/rewards") && response.request().method() === "POST");
  await activateControl(page, balanceForm.getByRole("button", { name: "Save balance snapshot" }), testInfo.project.name);
  expect((await balancePromise).status()).toBe(201);
  await expect(page.locator(".wallet-card-row").filter({ hasText: program.programName }).last()).toContainText("10,000 points");

  const redemptionForm = await openOwnerEntry(page, 2, testInfo.project.name);
  await redemptionForm.locator('[name="programRef"]').selectOption(program.id);
  await redemptionForm.getByLabel("Units redeemed").fill("16000");
  await redemptionForm.getByLabel("Comparable cash price avoided in USD").fill("200.00");
  await redemptionForm.getByLabel("Incremental fees in USD").fill("5.00");
  await redemptionForm.getByLabel("Redemption date").fill("2026-11-24");
  await redemptionForm.getByLabel("Evidence state").selectOption("confirmed");
  await redemptionForm.getByLabel("Private evidence ID (from Inbox)").fill(evidenceRef);
  await redemptionForm.getByLabel("Source label").fill("Synthetic private award receipt");
  await redemptionForm.getByLabel("Evidence as of").fill("2026-11-24");
  await confirmFromPrivate(redemptionForm, "Evidence as of", "I checked the redemption, comparable cash price, fees, and dates against this private evidence.", testInfo.project.name);
  const redemptionPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/rewards") && response.request().method() === "POST");
  await activateControl(page, redemptionForm.getByRole("button", { name: "Save redemption value" }), testInfo.project.name);
  expect((await redemptionPromise).status()).toBe(201);
  const redemption = page.locator(".wallet-card-row").filter({ hasText: program.programName }).filter({ hasText: "Actual cents per point" });
  await expect(redemption).toContainText("1.218750¢");

  const secondProgram = input({
    programName: "Synthetic airline miles " + suffix, category: "airline", unit: "miles", scale: 0, currency: null,
    membershipId: "SyntheticAirline-8842", sourceState: "unknown", sourceEvidenceRef: null, sourceLabel: null,
    sourceAsOf: null, ownerConfirmedSource: false,
  });
  const secondCreate = await request.post("/api/v1/wallet/rewards", { headers: { origin }, data: secondProgram });
  expect(secondCreate.status()).toBe(201);
  const secondRef = secondProgram.recordRef;
  await page.reload();
  const transferForm = await openOwnerEntry(page, 3, testInfo.project.name);
  await transferForm.getByLabel("From program").selectOption(program.id);
  await transferForm.getByLabel("To program").selectOption(secondRef);
  await transferForm.getByLabel("Source units under consideration").fill("12000");
  await transferForm.getByLabel("Owner note").fill("Synthetic transfer check " + suffix);
  const transferPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/rewards") && response.request().method() === "POST");
  await activateControl(page, transferForm.getByRole("button", { name: "Save prepared transfer note" }), testInfo.project.name);
  expect((await transferPromise).status()).toBe(201);
  const transferCard = page.locator(".wallet-card-row").filter({ hasText: "Synthetic transfer check " + suffix });
  await expect(transferCard).toContainText("Prepared · not submitted · inventory only");
  await expect(transferCard).toContainText("Unknown · no fee inferred");
  await expect(transferCard).toContainText("Unknown · no partner ratio");
  const afterTransfer = await (await request.get("/api/v1/wallet/rewards")).json();
  expect(afterTransfer.balances.find((record) => record.balance.programId === program.id).balance.available).toBe("10000");

  const bonusContractRef = randomUUID();
  const purchaseActivityRef = randomUUID();
  const bonusContractResponse = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin },
    data: {
      recordRef: bonusContractRef, clientActionId: randomUUID(), recordType: "bonus_contract",
      data: {
        title: "Synthetic linked reward purchase " + suffix, offerType: "welcome", rewardKind: "cash", rewardValue: "50.00",
        currency: "USD", minimumSpend: "100.00", startsOn: "2026-01-01", endsOn: "2026-12-31", accountRef: null,
        sourceLabel: "Synthetic owner-reviewed issuer offer", sourceEvidenceRef: evidenceRef, sourceAsOf: "2026-11-26", ownerConfirmedTerms: true,
      },
    },
  });
  expect(bonusContractResponse.status()).toBe(201);
  const bonusPurchaseResponse = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin },
    data: {
      recordRef: purchaseActivityRef, clientActionId: randomUUID(), recordType: "bonus_posting",
      data: {
        contractRef: bonusContractRef, kind: "purchase", amount: "155.00", currency: "USD", date: "2026-11-26", posting: "posted",
        eligibility: "confirmed_eligible", sourceLabel: "Synthetic owner-confirmed card statement", sourceEvidenceRef: evidenceRef,
        ownerConfirmedEligibility: true, originalActivityRef: null,
      },
    },
  });
  expect(bonusPurchaseResponse.status()).toBe(201);
  const earningData = {
    eventKind: "purchase_earning", programRef: program.id, originalPurchaseActivityRef: purchaseActivityRef,
    unitsEarned: "310", rateNumeratorSubunits: "2", rateDenominatorMinor: 100, roundingMode: "floor",
    sourceEvidenceRef: evidenceRef, sourceLabel: "Synthetic private reward rate statement", sourceAsOf: "2026-11-26", ownerConfirmedTerms: true,
  };
  const mismatchEarning = await request.post("/api/v1/wallet/rewards", {
    headers: { origin }, data: input({ ...earningData, unitsEarned: "311" }, "reward_event"),
  });
  expect(mismatchEarning.status()).toBe(400);
  expect(await mismatchEarning.json()).toEqual({ error: "reward_earning_terms_mismatch" });
  await page.reload();
  const earningForm = await openOwnerEntry(page, 4, testInfo.project.name);
  await earningForm.getByLabel("Reward program").selectOption(program.id);
  await earningForm.getByLabel("Exact posted purchase").selectOption(purchaseActivityRef);
  await earningForm.getByLabel("Units earned").fill("310");
  await earningForm.getByLabel("Earned subunits per rate period").fill("2");
  await earningForm.getByLabel("Rate period in purchase minor units").fill("100");
  await earningForm.getByLabel("Program rounding rule").selectOption("floor");
  await earningForm.getByLabel("Private evidence ID (from Inbox)").fill(evidenceRef);
  await earningForm.getByLabel("Source label").fill("Synthetic private reward rate statement");
  await earningForm.getByLabel("Evidence as of").fill("2026-11-26");
  await confirmFromPrivate(earningForm, "Evidence as of", "I confirmed this exact earning rate, rounding rule, purchase, and earned units from the cited private evidence.", testInfo.project.name);
  const earningPromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/rewards") && response.request().method() === "POST");
  await activateControl(page, earningForm.getByRole("button", { name: "Save linked purchase earning" }), testInfo.project.name);
  expect((await earningPromise).status()).toBe(201);
  await expect(page.getByText("310 points · exact purchase earning")).toBeVisible();
  const afterEarning = await (await request.get("/api/v1/wallet/rewards")).json();
  expect(afterEarning.earnings.some((row) => row.earning.originalPurchaseActivityRef === purchaseActivityRef && row.earning.unitsEarned === "310")).toBe(true);
  const duplicateEarning = await request.post("/api/v1/wallet/rewards", {
    headers: { origin }, data: input(earningData, "reward_event"),
  });
  expect(duplicateEarning.status(), JSON.stringify(await duplicateEarning.json())).toBe(409);

  const replay = input({
    programName: "Synthetic replay program " + suffix, category: "merchant", unit: "cashback", scale: 2, currency: "USD",
    membershipId: null, sourceState: "unknown", sourceEvidenceRef: null, sourceLabel: null, sourceAsOf: null, ownerConfirmedSource: false,
  });
  const firstWrite = await request.post("/api/v1/wallet/rewards", { headers: { origin }, data: replay });
  const replayWrite = await request.post("/api/v1/wallet/rewards", { headers: { origin }, data: replay });
  expect(firstWrite.status()).toBe(201);
  expect(replayWrite.status()).toBe(201);
  expect((await replayWrite.json()).result.replayed).toBe(true);
  const afterReplay = await (await request.get("/api/v1/wallet/rewards")).json();
  expect(afterReplay.programs.filter((candidate) => candidate.id === replay.recordRef)).toHaveLength(1);

  const foreignContext = await signInShareMember(browser, suffix);
  try {
    const foreignList = await foreignContext.request.get(origin + "/api/v1/wallet/rewards");
    expect(foreignList.status()).toBe(200);
    expect((await foreignList.json()).programs).toEqual([]);
    const foreignBalance = await foreignContext.request.post(origin + "/api/v1/wallet/rewards", {
      headers: { origin }, data: input({
        programRef: program.id, available: "1", pending: null, asOf: "2026-11-26", expiresOn: null,
        status: "unknown", sourceEvidenceRef: null, sourceLabel: null, sourceAsOf: null, ownerConfirmedBalance: false,
      }, "reward_balance"),
    });
    expect(foreignBalance.status()).toBe(404);
    expect((await foreignContext.request.get("/api/v1/wallet/rewards")).status()).toBe(200);
  } finally { await foreignContext.close(); }

  await programCard.scrollIntoViewIfNeeded();
  await page.locator(".wallet-rewards-workspace").screenshot({ path: `evidence/screens/wallet-rewards-${suffix}.png`, animations: "disabled", caret: "hide" });
});
