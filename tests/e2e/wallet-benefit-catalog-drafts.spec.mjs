import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { activateControl } from "../helpers/activate-control.ts";
import { resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createPayloadCryptoFromEnvironment } from "../../packages/platform/runtime/payload-crypto.mjs";
import { createArtifactMetadata, createImportBatch } from "../../packages/platform/sources/index.mjs";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
const NOW = "2026-12-06T12:00:00.000Z";
const PRODUCT_ID = "us-amex-blue-cash-everyday";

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
  await expect(page.getByRole("status")).toContainText("account eligibility and the accepted welcome offer remain unknown");
  const cardsResponse = await request.get("/api/v1/wallet/records?recordType=card_account&limit=200");
  expect(cardsResponse.status()).toBe(200);
  const account = (await cardsResponse.json()).records.find((item) => item.data.lastFour === lastFour);
  expect(account?.data.catalogProductId).toBe(PRODUCT_ID);
  expect(account?.data.catalogSourceCount).toBe(2);
  expect(account?.data.catalogSourceOmissionCount).toBe(1);
  const accountRef = account.recordRef;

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
  const outlines = page.locator(".wallet-catalog-outlines");
  await activateControl(page, outlines.locator("summary"), testInfo.project.name);
  const group = page.getByRole("region", { name: new RegExp(product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
  await expect(group).toBeVisible();
  await expect(group).toContainText("9 public benefit descriptions");
  const firstOutline = group.locator("li").filter({ hasText: product.benefits[0].title });
  await activateControl(page, firstOutline.getByRole("button", { name: /Add name to terms form/ }), testInfo.project.name);
  const directForm = page.locator(".wallet-manual-entry").first();
  await expect(directForm).toHaveAttribute("open", "");
  await expect(directForm.locator(":scope > summary")).toHaveText("Review exact terms for catalog outline");
  await expect(directForm).toContainText("Prefilled from public snapshot · USD 7.00 monthly");
  await expect(directForm.getByLabel("Exact allowance in USD (optional)")).toHaveValue("7.00");
  await expect(directForm.getByLabel("Reset cadence")).toHaveValue("monthly");
  await expect(directForm).toContainText("does not confirm your card’s benefit or eligibility");
  await page.screenshot({ path: join("evidence/screens", `wallet-benefit-catalog-suggestion-${testInfo.project.name}.png`), animations: "disabled", caret: "hide" });
  const noPersistedTerms = await (await request.get("/api/v1/wallet/benefits?limit=100")).json();
  expect(noPersistedTerms.benefits).toHaveLength(0);
  const accessibility = await new AxeBuilder({ page }).include(".wallet-catalog-outlines").analyze();
  expect(accessibility.violations, JSON.stringify(accessibility.violations)).toEqual([]);
  const prepare = group.getByRole("button", { name: "Prepare missing reviews" });
  const createDrafts = page.waitForResponse((response) => response.url().endsWith("/api/v1/wallet/benefits/catalog-drafts") && response.request().method() === "POST");
  await activateControl(page, prepare, testInfo.project.name);
  const createDraftsResponse = await createDrafts;
  const createDraftsBody = await createDraftsResponse.json();
  expect(createDraftsResponse.status()).toBe(201);
  expect(createDraftsBody).toMatchObject({
    createdCount: 9, alreadyPreparedCount: 0, unsupportedCount: 0, totalProductBenefits: 9, applicability: "unknown", terms: "unknown",
  });
  await expect(page.getByRole("status")).toContainText("9 private review drafts prepared");
  const firstDraftReview = page.locator(".wallet-benefit-catalog-draft")
    .filter({ hasText: product.benefits[0].title })
    .getByRole("button", { name: "Review exact terms" });
  await expect(firstDraftReview).toBeVisible();
  await activateControl(page, firstDraftReview, testInfo.project.name);
  const form = page.locator(".wallet-manual-entry").first();
  await expect(form).toHaveAttribute("open", "");
  await expect(form.getByLabel("Benefit name")).toHaveValue(product.benefits[0].title);
  await expect(form.getByLabel("Card account")).toHaveValue(accountRef);
  await expect(form.getByLabel("Exact allowance in USD (optional)")).toHaveValue("7.00");
  await expect(form.getByLabel("Reset cadence")).toHaveValue("monthly");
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
