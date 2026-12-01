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
    const contentSha256 = createHash("sha256").update("synthetic-ledger-evidence:" + randomUUID()).digest("hex");
    const batch = createImportBatch(db, principal, {
      idempotencyKey: "ledger-e2e-" + randomUUID(), contentSha256, inputMime: "text/plain", inputSizeBytes: 64,
      parserId: "synthetic.e2e_fixture", parserVersion: "1", now,
    });
    const blobRef = "blob:" + randomUUID();
    const artifact = createArtifactMetadata(db, principal, {
      importBatchId: batch.importBatchId, contentSha256, sniffedMimeType: "text/plain", declaredMimeType: "text/plain",
      byteSize: 64, receivedAt: now, capturedAt: now, encryptedBlobRef: blobRef, now,
    });
    db.prepare("INSERT INTO encrypted_artifact_blobs (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at) VALUES (?, ?, ?, ?, ?, 64, ?, 'present', ?)")
      .run(blobRef, artifact.artifactId, principal.householdId, principal.userId, "ledger-" + artifact.artifactId, "blob-" + randomUUID() + ".json", now);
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

function cardRecord(recordRef) {
  const provenance = { sourceId: "synthetic.e2e_fixture", evidenceRef: recordRef, capturedAt: "2026-11-27T12:00:00.000Z", asOf: "2026-11-27", policyVersion: "fixture-v1" };
  const asserted = (value) => ({ status: "owner_asserted", value, provenance, reason: "Synthetic test fixture only" });
  return {
    id: recordRef, sourceNamespace: "synthetic.e2e_fixture", issuerId: "Synthetic issuer", productId: "Synthetic ledger card",
    productVersionId: null, lifecycle: "active", openedOn: null, closedOn: null, lastFour: null,
    issuer: asserted("Synthetic issuer"), product: asserted("Synthetic ledger card"),
    annualFee: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    renewalDate: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    eligibility: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
    bonus: { status: "unknown", value: null, provenance, reason: "Synthetic fixture" },
  };
}

function formatMinor(minor) {
  const value = BigInt(minor);
  const absolute = value < 0n ? -value : value;
  return (value < 0n ? "−" : "") + "USD " + (absolute / 100n).toString() + "." + (absolute % 100n).toString().padStart(2, "0");
}

test("CX004/CX030/CX031: private ledger separates categories and recalculates corrections without erasing history", async ({ page, request, playwright, browser }, testInfo) => {
  testInfo.setTimeout(90_000);
  const artifactRef = await makeCleanEvidence();
  const accountRef = randomUUID();
  const account = await request.post("/api/v1/wallet/records", {
    headers: { origin }, data: { recordRef: accountRef, clientActionId: randomUUID(), recordType: "card_account", data: cardRecord(accountRef) },
  });
  expect(account.status()).toBe(201);

  const initial = await request.get("/api/v1/wallet/ledger");
  expect(initial.status()).toBe(200);
  const workspace = await initial.json();
  expect(workspace.sourceCoverage).toBe("owner_entered_only");
  expect(workspace.liveSource).toBe("not_connected");
  expect(initial.headers()["cache-control"]).toContain("no-store");
  const baseline = workspace.summaries.find((summary) => summary.currency === "USD")?.summary ?? {
    realizedNetGainMinor: 0, cashFlowMinor: 0, refundPrincipalMinor: 0,
    noncashCreditMinor: 0, unredeemedEstimateMinor: 0, avoidedLossEstimateMinor: 0,
  };

  const unsafe = await request.post("/api/v1/wallet/ledger", {
    headers: { origin }, data: { clientActionId: randomUUID(), sourceReference: "4111 1111 1111 1111", data: {} },
  });
  expect(unsafe.status()).toBe(400);

  const ownerEvidenceData = {
    accountRef, memberId: workspace.viewerUserId, kind: "purchase_principal", amount: "100.00", currency: "USD",
    posting: "posted", date: "2026-11-20", reversalOf: null, sourceEvidenceRef: artifactRef,
    sourceLabel: "Synthetic private statement event", sourceAsOf: "2026-11-21", evidenceState: "confirmed", ownerConfirmed: true,
  };
  const missingEvidence = await request.post("/api/v1/wallet/ledger", {
    headers: { origin }, data: { clientActionId: randomUUID(), sourceReference: "synthetic-missing-evidence-" + testInfo.project.name, data: { ...ownerEvidenceData, sourceEvidenceRef: null, sourceAsOf: null, ownerConfirmed: false } },
  });
  expect(missingEvidence.status()).toBe(400);
  expect(await missingEvidence.json()).toEqual({ error: "posted_requires_owner_evidence" });

  await page.goto("/wallet/analytics");
  await expect(page.getByRole("heading", { name: "Wallet analytics", level: 1 })).toBeVisible();
  if (workspace.summaries.length === 0) await expect(page.getByRole("heading", { name: "No wallet ledger events" })).toBeVisible();
  else await expect(page.locator(".wallet-card-row").filter({ hasText: "USD ledger" })).toBeVisible();
  const fallback = page.locator(".wallet-manual-entry");
  await expect(fallback).not.toHaveAttribute("open", "");
  const fallbackSummary = fallback.locator("summary");
  const fallbackBounds = await fallbackSummary.boundingBox();
  expect(fallbackBounds?.height ?? 0).toBeGreaterThanOrEqual(44);
  const screenshotDirectory = join("evidence/screens");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `wallet-ledger-overview-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
  await activateControl(page, fallbackSummary, testInfo.project.name);
  await expect(fallback).toHaveAttribute("open", "");
  const form = fallback.locator("form.wallet-form");
  await page.screenshot({ path: join(screenshotDirectory, `wallet-ledger-assisted-entry-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
  await form.getByLabel("Activity type").selectOption("purchase_principal");
  await form.getByLabel("Positive amount in USD").fill("100.00");
  await form.getByLabel("Household member").selectOption(workspace.viewerUserId);
  await form.getByLabel("Card account (optional)").selectOption(accountRef);
  const eventDate = form.getByLabel("Event date (leave blank if unknown)");
  await eventDate.fill("2026-11-20");
  const evidenceDate = form.getByLabel("Evidence as of (optional)");
  await form.getByLabel("Private source transaction reference").fill("synthetic-purchase-source-" + testInfo.project.name);
  await form.getByLabel("Private evidence reference").fill(artifactRef);
  await form.getByLabel("Source label (optional)").fill("Synthetic statement entry");
  await evidenceDate.fill("2026-11-21");
  const postingState = form.getByLabel("Posting state");
  await postingState.selectOption("posted");
  await eventDate.evaluate((element) => element.blur());
  await evidenceDate.evaluate((element) => element.blur());
  await postingState.evaluate((element) => element.blur());
  await page.waitForTimeout(100);
  const confirmation = form.getByLabel("I checked this exact event and date against my private attachment.");
  await confirmation.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(100);
  await activateControl(page, confirmation, testInfo.project.name, "check");
  await expect(confirmation).toBeChecked();
  const saveResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/ledger") && response.request().method() === "POST");
  const saveButton = form.getByRole("button", { name: "Save wallet activity" });
  await activateControl(page, saveButton, testInfo.project.name);
  const saveResponse = await saveResponsePromise;
  const saveBody = await saveResponse.json();
  expect(saveResponse.status(), JSON.stringify(saveBody)).toBe(201);
  await expect(page.getByRole("status")).toContainText("Ledger entry saved privately");

  const post = async (sourceReference, overrides) => request.post("/api/v1/wallet/ledger", {
    headers: { origin }, data: { clientActionId: randomUUID(), sourceReference, data: { ...ownerEvidenceData, ...overrides } },
  });
  const records = [
    ["synthetic-refund-source-" + testInfo.project.name, { kind: "refund_principal", amount: "40.00" }],
    ["synthetic-credit-source-" + testInfo.project.name, { kind: "actual_statement_credit", amount: "5.00" }],
    ["synthetic-fee-source-" + testInfo.project.name, { kind: "annual_fee", amount: "10.00" }],
    ["synthetic-cashback-pending-" + testInfo.project.name, {
      kind: "cashback_inventory", amount: "7.25", posting: "pending", date: null, sourceEvidenceRef: null,
      sourceLabel: null, sourceAsOf: null, evidenceState: "unknown", ownerConfirmed: false,
    }],
    ["synthetic-avoided-loss-" + testInfo.project.name, {
      kind: "avoided_loss_estimate", amount: "22.00", posting: "estimated", date: null, sourceEvidenceRef: null,
      sourceLabel: null, sourceAsOf: null, evidenceState: "estimated", ownerConfirmed: false,
    }],
  ];
  for (const [reference, overrides] of records) {
    const response = await post(reference, overrides);
    expect(response.status(), JSON.stringify(await response.json())).toBe(201);
  }

  const duplicateRef = "synthetic-redemption-source-" + testInfo.project.name;
  const duplicateBase = { clientActionId: randomUUID(), sourceReference: duplicateRef, data: { ...ownerEvidenceData, kind: "realized_redemption", amount: "18.50" } };
  const duplicateFirst = await request.post("/api/v1/wallet/ledger", { headers: { origin }, data: duplicateBase });
  const duplicateRetry = await request.post("/api/v1/wallet/ledger", { headers: { origin }, data: duplicateBase });
  expect(duplicateFirst.status()).toBe(201);
  expect(duplicateRetry.status()).toBe(201);
  expect((await duplicateRetry.json()).result.replayed).toBe(true);
  const conflictingDuplicate = await request.post("/api/v1/wallet/ledger", {
    headers: { origin }, data: { ...duplicateBase, clientActionId: randomUUID(), data: { ...duplicateBase.data, amount: "19.00" } },
  });
  expect(conflictingDuplicate.status()).toBe(409);

  await page.reload();
  const summary = page.locator(".wallet-card-list").first().locator(".wallet-card-row").filter({ hasText: "USD ledger" });
  await expect(summary).toContainText("Realized net gain after fees");
  await expect(summary).toContainText(formatMinor(baseline.realizedNetGainMinor + 1350));
  await expect(summary).toContainText(formatMinor(baseline.cashFlowMinor - 4650));
  await expect(summary).toContainText(`${formatMinor(baseline.refundPrincipalMinor + 4000)} · not profit`);
  await expect(summary).toContainText(`${formatMinor(baseline.avoidedLossEstimateMinor + 2200)} · not realized cash`);
  await expect(summary).toContainText(`${formatMinor(baseline.unredeemedEstimateMinor + 725)} · inventory only`);
  const saved = await (await request.get("/api/v1/wallet/ledger?limit=200")).json();
  expect(saved.entries).toHaveLength(workspace.entries.length + 7);
  expect(JSON.stringify(saved)).not.toContain("synthetic-purchase-source-" + testInfo.project.name);

  const purchaseEntry = saved.entries.find((entry) => entry.data.kind === "purchase_principal" &&
    entry.data.accountId === accountRef && entry.data.amountMinor === -10000);
  expect(purchaseEntry).toBeTruthy();
  const correction = await post("synthetic-purchase-principal-correction-" + testInfo.project.name, {
    kind: "purchase_principal", amount: "10.00", reversalOf: purchaseEntry.recordRef,
  });
  expect(correction.status(), JSON.stringify(await correction.json())).toBe(201);
  await page.reload();
  const correctedSummary = page.locator(".wallet-card-list").first().locator(".wallet-card-row").filter({ hasText: "USD ledger" });
  await expect(correctedSummary).toContainText(formatMinor(baseline.realizedNetGainMinor + 1350));
  await expect(correctedSummary).toContainText(formatMinor(baseline.cashFlowMinor - 3650));
  const corrected = await (await request.get("/api/v1/wallet/ledger?limit=200")).json();
  expect(corrected.entries).toHaveLength(workspace.entries.length + 8);
  expect(corrected.entries.some((entry) => entry.recordRef === purchaseEntry.recordRef)).toBe(true);
  expect(corrected.entries.some((entry) => entry.data.reversalOf === purchaseEntry.recordRef && entry.data.amountMinor === 1000)).toBe(true);
  expect(corrected.summaries[0].summary.realizedNetGainMinor).toBe(baseline.realizedNetGainMinor + 1350);
  expect(corrected.summaries[0].summary.cashFlowMinor).toBe(baseline.cashFlowMinor - 3650);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/wallet/ledger")).status()).toBe(401);
    expect((await anonymous.post("/api/v1/wallet/ledger", {
      headers: { origin }, data: { clientActionId: randomUUID(), sourceReference: "anonymous-ledger-event", data: ownerEvidenceData },
    })).status()).toBe(401);
  } finally { await anonymous.dispose(); }

  const memberContext = await signInShareMember(browser, testInfo.project.name);
  try {
    const memberResponse = await memberContext.request.get(origin + "/api/v1/wallet/ledger");
    expect(memberResponse.status()).toBe(200);
    const memberWorkspace = await memberResponse.json();
    expect(memberWorkspace.entries).toHaveLength(0);
    const deniedAssignment = await memberContext.request.post(origin + "/api/v1/wallet/ledger", {
      headers: { origin }, data: {
        clientActionId: randomUUID(), sourceReference: "member-attempted-owner-event-" + testInfo.project.name,
        data: { ...ownerEvidenceData, memberId: workspace.viewerUserId },
      },
    });
    expect([403, 404]).toContain(deniedAssignment.status());
    expect(JSON.stringify(memberWorkspace)).not.toContain("synthetic-purchase-source-" + testInfo.project.name);
  } finally { await memberContext.close(); }

  await mkdir("evidence/screens", { recursive: true });
  await page.screenshot({ path: join("evidence/screens", "wallet-ledger-correction-" + testInfo.project.name + ".png"), fullPage: !testInfo.project.name.endsWith("mobile") });
});

test("CX004: initial wallet source failure stays distinct from an empty ledger", async ({ page }, testInfo) => {
  testInfo.setTimeout(45_000);
  const interceptLedger = async (route) => {
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "temporary_unavailable" }) });
  };
  await page.route("**/api/v1/wallet/ledger**", interceptLedger);
  try {
    await page.goto("/wallet/analytics");
    await expect(page.getByRole("heading", { name: "Wallet records unavailable" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No wallet ledger events" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry wallet records" })).toBeVisible();
    const screenshotDirectory = join("evidence/screens");
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: join(screenshotDirectory, `wallet-ledger-unavailable-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
  } finally {
    await page.unroute("**/api/v1/wallet/ledger**", interceptLedger);
  }
});

