import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { makeZipArchive } from "../helpers/zip-archive.mjs";
import { activateControl } from "../helpers/activate-control.ts";
import { appendSyntheticArtifact } from "../helpers/import-artifact-fixture.mjs";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("T-PL047-HTTP: authenticated import rejects MIME types without an allowed parser", async ({ page }) => {
  await page.goto("/inbox");
  const bytes = Buffer.from("synthetic unsupported attachment", "utf8");
  const hash = createHash("sha256").update(bytes).digest("hex");
  const rejected = await page.request.post("/api/v1/imports", {
    headers: { origin },
    multipart: {
      idempotencyKey: "unsupported-mime-0001",
      file: { name: "synthetic-note.txt", mimeType: "text/plain", buffer: bytes },
    },
  });
  expect(rejected.status()).toBe(415);
  expect(await rejected.json()).toEqual({ error: "unsupported_content" });
  const inventory = await page.request.get("/api/v1/imports");
  expect(inventory.status()).toBe(200);
  const imports = (await inventory.json()).imports;
  expect(imports.some((item) => item.contentSha256 === hash)).toBe(false);
});

test("T-PL041-SECURITY: private import and retention APIs require a verified session and reject cross-origin writes", async ({ playwright }) => {
  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const read = await anonymous.get("/api/v1/imports");
    expect(read.status()).toBe(401);
    const retention = await anonymous.patch("/api/v1/artifacts/8b2f1c11-b089-42af-99b9-631dfe15cad6/retention", {
      headers: { origin, "content-type": "application/json" }, data: { action: "delete" },
    });
    expect(retention.status()).toBe(401);
    const crossOriginRetention = await anonymous.patch("/api/v1/artifacts/8b2f1c11-b089-42af-99b9-631dfe15cad6/retention", {
      headers: { origin: "https://attacker.invalid", "content-type": "application/json" }, data: { action: "delete" },
    });
    expect(crossOriginRetention.status()).toBe(403);
    expect((await anonymous.get("/api/v1/wallet/records")).status()).toBe(401);
    const write = await anonymous.post("/api/v1/imports", {
      headers: { origin: "https://attacker.invalid", "content-type": "multipart/form-data; boundary=invalid" },
      data: "not parsed because origin is rejected first",
    });
    expect(write.status()).toBe(403);
    const walletWrite = await anonymous.post("/api/v1/wallet/records", {
      headers: { origin: "https://attacker.invalid", "content-type": "application/json" },
      data: { recordRef: "8b2f1c11-b089-42af-99b9-631dfe15cad6", clientActionId: "8b2f1c11-b089-42af-99b9-631dfe15cad6", recordType: "card_account", data: {} },
    });
    expect(walletWrite.status()).toBe(403);
  } finally { await anonymous.dispose(); }
});

test("T-PL041/PL-INGEST-E2E: source lifecycle is tactile, immutable, owner scoped, and retryable on desktop and mobile", async ({ page }, testInfo) => {
  await page.goto("/inbox");
  const bytes = Buffer.from(`order_id,item_name,amount,currency\nSYN-RETENTION-${testInfo.project.name},Synthetic retention fixture,4.25,USD\n`, "utf8");
  await activateControl(page, page.getByText("One-time archive backfill", { exact: true }), testInfo.project.name);
  await page.locator("#order-file").setInputFiles({ name: "synthetic-retention.csv", mimeType: "text/csv", buffer: bytes });
  const upload = page.waitForResponse((response) => response.url().endsWith("/api/v1/imports") && response.request().method() === "POST");
  await activateControl(page, page.getByRole("button", { name: "Upload private order file" }), testInfo.project.name);
  const uploaded = await upload;
  expect(uploaded.status()).toBe(201);
  const receipt = await uploaded.json();
  expect(receipt).toMatchObject({ sourceCoverage: "unknown", status: "failed" });

  const row = page.locator(".import-card").filter({ hasText: receipt.contentSha256.slice(0, 8) });
  const controls = row.locator(".source-retention");
  const disclosure = controls.getByText("Source file and retention");
  await activateControl(page, disclosure, testInfo.project.name);
  await expect(controls).toContainText("Active");
  if (testInfo.project.name.endsWith("mobile")) {
    for (const locator of [disclosure, controls.getByRole("button", { name: "Retain source" })]) {
      const box = await locator.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  }

  const retainedResponse = page.waitForResponse((response) => response.url().includes(`/api/v1/artifacts/${receipt.artifactId}/retention`) && response.request().method() === "PATCH");
  await activateControl(page, controls.getByRole("button", { name: "Retain source" }), testInfo.project.name);
  expect((await retainedResponse).status()).toBe(200);
  await expect(controls).toContainText("Retained");
  await expect(controls.locator(".source-retention-feedback")).toContainText("marked retained");

  await activateControl(page, controls.getByRole("button", { name: "Return to active" }), testInfo.project.name);
  await expect(controls).toContainText("Active");
  await activateControl(page, controls.getByRole("button", { name: "Remove source file" }), testInfo.project.name);
  await expect(controls.getByRole("group", { name: "Confirm source removal" })).toBeVisible();
  const deletedResponse = page.waitForResponse((response) => response.url().includes(`/api/v1/artifacts/${receipt.artifactId}/retention`) && response.request().method() === "PATCH");
  await activateControl(page, controls.getByRole("button", { name: "Confirm removal" }), testInfo.project.name);
  const deleted = await deletedResponse;
  expect(deleted.status()).toBe(200);
  expect(await deleted.json()).toMatchObject({ retentionState: "owner_deleted", storageState: "deleted" });
  await expect(controls).toContainText("Removed");
  await expect(row.getByRole("button", { name: /scan/i })).toHaveCount(0);
  await expect(controls.locator(".source-retention-feedback")).toContainText("older backups still contain encrypted copies");

  const activateAfterDelete = await page.request.patch(`/api/v1/artifacts/${receipt.artifactId}/retention`, {
    headers: { origin, "content-type": "application/json" }, data: { action: "activate" },
  });
  expect(activateAfterDelete.status()).toBe(409);
  const sourceHash = row.locator(".import-hash");
  await expect(sourceHash.locator(".import-hash-full")).toBeHidden();
  await activateControl(page, sourceHash.locator("summary"), testInfo.project.name);
  await expect(sourceHash.locator(".import-hash-full")).toHaveText(receipt.contentSha256);
  await page.screenshot({ path: `evidence/screens/source-retention-${testInfo.project.name}.png` });
});

test("W-PERSIST-001, PL086: owner can save a private masked card summary through the encrypted wallet repository", async ({ page }, testInfo) => {
  const product = `Synthetic Travel Card ${testInfo.project.name}`;
  await page.goto("/wallet");
  await page.getByLabel("Issuer").fill("Synthetic Bank");
  await page.getByLabel("Product").fill(product);
  await page.getByLabel("Last four digits (optional)").fill("7812");
  await page.getByLabel("Annual fee in USD (optional)").fill("95.00");
  const save = page.getByRole("button", { name: "Save private card" });
  await activateControl(page, save, testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("saved privately as an owner assertion");
  const card = page.locator(".wallet-card-row").filter({ hasText: product });
  await expect(card).toContainText("Synthetic Bank");
  await expect(card).toContainText("···· 7812");
  await expect(card).toContainText("USD 95.00");
  await expect(card).toContainText("Unknown · source rules and application coverage unavailable");
});

test("PL086, PR022: authorized CSV upload persists privately and remains blocked without an available scanner", async ({ page }, testInfo) => {
  await page.goto("/inbox");
  const orderId = `SYN-ORDER-IMPORT-${testInfo.project.name}`;
  const bytes = Buffer.from(`order_id,item_name,amount,currency\n${orderId},Synthetic privacy fixture,12.34,USD\n`, "utf8");
  await activateControl(page, page.getByText("One-time archive backfill", { exact: true }), testInfo.project.name);
  await page.locator("#order-file").setInputFiles({ name: "synthetic-orders.csv", mimeType: "text/csv", buffer: bytes });
  const uploaded = page.waitForResponse((response) => response.url().endsWith("/api/v1/imports") && response.request().method() === "POST");
  const uploadButton = page.getByRole("button", { name: "Upload private order file" });
  await activateControl(page, uploadButton, testInfo.project.name);
  const uploadResponse = await uploaded;
  expect(uploadResponse.status()).toBe(201);
  const receipt = await uploadResponse.json();
  expect(receipt).toMatchObject({ status: "failed", scanDetailCode: "scanner_unavailable", sourceCoverage: "unknown" });
  await expect(page.getByRole("status")).toContainText("File is encrypted and blocked");
  const row = page.locator(".import-card").filter({ hasText: receipt.contentSha256.slice(0, 8) });
  await expect(row.getByText("failed", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Retry local scan" })).toBeVisible();
  const retry = row.getByRole("button", { name: "Retry local scan" });
  await activateControl(page, retry, testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("remains blocked");
  await expect(row.getByText(orderId)).toHaveCount(0);
  const secondArtifact = await appendSyntheticArtifact(receipt.importBatchId);
  const historyResponse = await page.request.get("/api/v1/imports");
  expect(historyResponse.ok()).toBeTruthy();
  const rows = (await historyResponse.json()).imports;
  const batchRows = rows.filter((item) => item.importBatchId === receipt.importBatchId);
  expect(batchRows, "multiple evidence artifacts must not duplicate archive history entries").toHaveLength(1);
  expect(batchRows[0].artifactId).toBe(secondArtifact.artifactId);
  await page.goto("/orders");
  await expect(page.getByText(orderId, { exact: true })).toHaveCount(0);
});

test("PR005, PL047, PL109: Amazon order archive upload remains private until clean scan and mobile recovery control meets touch target", async ({ page }, testInfo) => {
  await page.goto("/inbox");
  const orderId = `123-1234567-${testInfo.project.name.startsWith("webkit") ? "1234567" : "7654321"}`;
  const archive = makeZipArchive([{ name: "Retail.OrderHistory.1.json", body: JSON.stringify([{ OrderId: orderId, ItemName: "Synthetic archive privacy fixture", Quantity: 1 }]) }]);
  await activateControl(page, page.getByText("One-time archive backfill", { exact: true }), testInfo.project.name);
  await page.locator("#order-file").setInputFiles({ name: "Your Shopping History.zip", mimeType: "application/zip", buffer: archive });
  const uploaded = page.waitForResponse((response) => response.url().endsWith("/api/v1/imports") && response.request().method() === "POST");
  const uploadButton = page.getByRole("button", { name: "Upload private order file" });
  await activateControl(page, uploadButton, testInfo.project.name);
  const uploadResponse = await uploaded;
  expect(uploadResponse.status()).toBe(201);
  const receipt = await uploadResponse.json();
  expect(receipt).toMatchObject({ status: "failed", scanDetailCode: "scanner_unavailable", sourceCoverage: "unknown" });
  const row = page.locator(".import-card").filter({ hasText: receipt.contentSha256.slice(0, 8) });
  await expect(row).toContainText("Amazon order archive");
  const retry = row.getByRole("button", { name: "Retry local scan" });
  await expect(retry).toBeVisible();
  const fingerprint = row.locator(".import-hash");
  const hashDisclosure = fingerprint.locator("summary");
  await expect(hashDisclosure).toContainText("SHA-256");
  await expect(hashDisclosure).toContainText(receipt.contentSha256.slice(0, 8));
  await expect(hashDisclosure).toContainText(receipt.contentSha256.slice(-6));
  await expect(hashDisclosure).toContainText("Show full hash");
  await expect(fingerprint.locator(".import-hash-full")).toBeHidden();
  if (testInfo.project.name.endsWith("mobile")) {
    const target = await retry.boundingBox();
    expect(target?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(target?.height ?? 0).toBeGreaterThanOrEqual(44);
    const provenanceTarget = await hashDisclosure.boundingBox();
    expect(provenanceTarget?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(provenanceTarget?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await activateControl(page, hashDisclosure, testInfo.project.name);
  await expect(fingerprint.locator(".import-hash-full")).toHaveText(receipt.contentSha256);
  await expect(hashDisclosure).toContainText("Hide full hash");
  await activateControl(page, hashDisclosure, testInfo.project.name);
  await expect(fingerprint.locator(".import-hash-full")).toBeHidden();
  await expect(row.getByText(orderId, { exact: true })).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/amazon-export-upload-${testInfo.project.name}.png` });
  await page.goto("/orders");
  await expect(page.getByText(orderId, { exact: true })).toHaveCount(0);
});
