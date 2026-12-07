import { activateControl } from "../helpers/activate-control.ts";
import { expect, test } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { registerEntity, resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createPayloadCryptoFromEnvironment } from "../../packages/platform/runtime/payload-crypto.mjs";
import { createArtifactMetadata, createImportBatch } from "../../packages/platform/sources/index.mjs";
import { createWalletRepository } from "../../packages/modules/wallet/persistence.mjs";
import { validateBonusActivityData, validateBonusContractData } from "../../packages/modules/wallet/src/bonus-workflow.ts";
import { issuerBonusActivityCandidates, issuerBonusActivityRecordRef, issuerBonusRefundCandidates } from "../../packages/modules/wallet/src/issuer-bonus-candidates.ts";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const testDirectory = process.env.FAMILY_OS_E2E_DATA_DIR!;
test.describe.configure({ mode: "serial" });
test.use({ serviceWorkers: "block" });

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

async function seedPersistedLateIssuerRefund() {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db: any;
  try { db = openDatabase(join(testDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const now = new Date().toISOString();
    const accountName = "Synthetic Bank Rewards Card";
    const providerAccountId = "synthetic-provider-card-account";
    const connectorId = randomUUID();
    const sourceAccountId = randomUUID();
    const sessionRef = randomUUID();
    const consentId = randomUUID();
    const disclosureId = randomUUID();
    const slotNo = Array.from({ length: 10 }, (_, index) => index + 1)
      .find((slot) => !new Set(db.prepare("SELECT slot_no AS slotNo FROM plaid_trial_item_slots").all().map((row: any) => row.slotNo)).has(slot));
    if (!slotNo) throw new Error("synthetic_plaid_trial_slots_exhausted");
    const issuerAccountRef = createHash("sha256").update(`${sourceAccountId}\u0000${providerAccountId}`).digest("hex");

    db.prepare(`INSERT INTO plaid_link_sessions
      (session_ref, household_id, owner_id, encrypted_link_token_json, state, expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`).run(sessionRef, principal.householdId, principal.userId,
      JSON.stringify({ syntheticFixture: true }), new Date(Date.parse(now) + 3_600_000).toISOString(), now, now);
    db.prepare(`INSERT INTO plaid_trial_item_slots (slot_no, session_ref, state, household_id, owner_id, created_at, updated_at)
      VALUES (?, ?, 'reserved', ?, ?, ?, ?)`).run(slotNo, sessionRef, principal.householdId, principal.userId, now, now);
    db.prepare(`INSERT INTO plaid_disclosure_consents
      (disclosure_consent_id, session_ref, household_id, owner_id, disclosure_version, trial_status_owner_verified,
       no_upgrade_owner_confirmed, accepted_at) VALUES (?, ?, ?, ?, 'plaid-transactions-trial-v1', 1, 1, ?)`).run(
      disclosureId, sessionRef, principal.householdId, principal.userId, now);
    registerEntity(db, principal, { entityRef: connectorId, moduleId: "platform", entityType: "source_connector", now });
    const scope = JSON.stringify({ provider: "plaid-transactions", authorizationKind: "owner_oauth", capabilities: ["issuer.transaction.read"] });
    db.prepare(`INSERT INTO consents (consent_id, household_id, user_id, consent_type, resource_ref, scope_json, granted_at, created_at)
      VALUES (?, ?, ?, 'source_connector', ?, ?, ?, ?)`).run(consentId, principal.householdId, principal.userId, connectorId, scope, now, now);
    db.prepare(`INSERT INTO source_connectors (connector_id, entity_ref, provider, authorization_kind, capabilities_json,
      credential_key_ref, permitted_use_ref, cost_minor, status, created_at, updated_at)
      VALUES (?, ?, 'plaid-transactions', 'owner_oauth', ?, NULL, 'plaid_transactions_trial', 0, 'consented', ?, ?)`).run(
      connectorId, connectorId, JSON.stringify(["issuer.transaction.read"]), now, now);
    registerEntity(db, principal, { entityRef: sourceAccountId, moduleId: "platform", entityType: "source_account", now });
    db.prepare(`INSERT INTO source_accounts (source_account_id, entity_ref, connector_id, source_identity, display_hint, enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run(sourceAccountId, sourceAccountId, connectorId, `synthetic-source-${randomUUID()}`, "Plaid · Synthetic Issuer", now, now);
    db.prepare(`INSERT INTO plaid_connector_credentials (connector_id, source_account_id, session_ref, household_id, owner_id,
      encrypted_token_bundle_json, status, trial_slot_no, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?)`).run(
      connectorId, sourceAccountId, sessionRef, principal.householdId, principal.userId, JSON.stringify({ syntheticFixture: true }), slotNo, now, now);
    db.prepare("UPDATE plaid_trial_item_slots SET state = 'consumed', updated_at = ? WHERE slot_no = ?").run(now, slotNo);
    db.prepare("UPDATE plaid_link_sessions SET state = 'completed', encrypted_link_token_json = NULL, updated_at = ? WHERE session_ref = ?").run(now, sessionRef);

    const observations = [
      { observationRef: randomUUID(), amountMinor: 12_345, date: "2026-02-10", name: "AMAZON.COM PURCHASE", merchant: "Amazon.com" },
      { observationRef: randomUUID(), amountMinor: -12_345, date: "2026-03-01", name: "AMAZON.COM REFUND", merchant: " amazon.com " },
    ].map((row) => ({ ...row, merchantName: row.merchant, transactionDate: row.date, issuerAccountRef, accountType: "credit", minorUnitExponent: 2, currency: "USD",
      pending: false, state: "active", sourceAuthorized: true, sourceLabel: "Plaid · Synthetic Issuer", observedAt: now }));
    for (const [index, row] of observations.entries()) {
      const decimal = `${row.amountMinor < 0 ? "-" : ""}${Math.floor(Math.abs(row.amountMinor) / 100)}.${String(Math.abs(row.amountMinor) % 100).padStart(2, "0")}`;
      db.prepare(`INSERT INTO plaid_transaction_observations (
        observation_ref, source_account_id, household_id, owner_id, provider_transaction_id, provider_account_id,
        account_name, account_mask, account_type, account_subtype, amount_minor, amount_source_decimal, minor_unit_exponent,
        currency, transaction_name, merchant_name, transaction_date, authorized_date, pending, pending_transaction_id,
        state, observed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'credit', 'credit card', ?, ?, 2, 'USD', ?, ?, ?, ?, 0, NULL, 'active', ?)`).run(
        row.observationRef, sourceAccountId, principal.householdId, principal.userId, `synthetic-bonus-${index}-${randomUUID()}`,
        providerAccountId, accountName, "••42", row.amountMinor, decimal, row.name, row.merchant, row.date, row.date, now);
    }

    const walletRepository = createWalletRepository(db, payloadCrypto.cryptor);
    const cardRef = randomUUID();
    const contractRef = randomUUID();
    const card = { id: cardRef, lifecycle: "active", issuerAccountRef,
      issuer: { status: "confirmed", value: "Synthetic Bank", provenance: null },
      product: { status: "confirmed", value: "Synthetic Rewards Card", provenance: null } };
    const contract = validateBonusContractData(contractRef, {
      title: `Synthetic post-window refund ${now.slice(0, 10)}`, offerType: "welcome",
      rewardKind: "points", rewardValue: "50000", currency: "USD", minimumSpend: "3000.00",
      startsOn: "2026-02-01", endsOn: "2026-02-28", accountRef: cardRef,
      sourceLabel: "Synthetic owner-reviewed issuer offer", sourceEvidenceRef: "https://issuer.example/synthetic-offer",
      sourceAsOf: "2026-02-01", ownerConfirmedTerms: true,
    }, now);
    walletRepository.createWalletRecord(principal, { recordRef: cardRef, recordType: "card_account", schemaVersion: 1,
      status: "active", data: card, clientActionId: randomUUID(), now });
    walletRepository.createWalletRecord(principal, { recordRef: contractRef, recordType: "bonus_contract", schemaVersion: 1,
      status: "active", data: contract as unknown as Record<string, unknown>, clientActionId: randomUUID(), now });
    const cardLookup = { recordRef: cardRef, status: "active", data: card };
    const [purchase] = issuerBonusActivityCandidates({ contract, card: cardLookup, observations });
    const refundCandidates = purchase ? issuerBonusRefundCandidates({ contract, card: cardLookup, observations, purchases: [purchase] }) : [];
    const [refund] = refundCandidates;
    if (!purchase || !refund) throw new Error("synthetic_bonus_source_match_failed");
    const purchaseRef = issuerBonusActivityRecordRef(contractRef, purchase.observationRef);
    const refundRef = issuerBonusActivityRecordRef(contractRef, refund.observationRef);
    for (const [recordRef, data] of [
      [purchaseRef, validateBonusActivityData(purchaseRef, { contractRef, kind: "purchase", amount: "123.45", currency: "USD",
        date: purchase.date, posting: "posted", eligibility: "confirmed_eligible", sourceLabel: purchase.sourceLabel,
        sourceEvidenceRef: purchase.sourceEvidenceRef, ownerConfirmedEligibility: true, originalActivityRef: null })],
      [refundRef, validateBonusActivityData(refundRef, { contractRef, kind: "refund", amount: "-123.45", currency: "USD",
        date: refund.date, posting: "posted", eligibility: "unknown", sourceLabel: refund.sourceLabel,
        sourceEvidenceRef: refund.sourceEvidenceRef, ownerConfirmedEligibility: false, originalActivityRef: refund.originalActivityRef })],
    ] as const) {
      walletRepository.createWalletRecord(principal, { recordRef, recordType: "bonus_posting", schemaVersion: 1,
        status: "active", data: data as unknown as Record<string, unknown>, clientActionId: randomUUID(), now });
    }
    return { contractRef, purchaseRef, refundRef, purchaseObservationRef: purchase.observationRef,
      refundObservationRef: refund.observationRef, purchaseEvidenceRef: purchase.sourceEvidenceRef,
      refundEvidenceRef: refund.sourceEvidenceRef, sourceAccountId, providerAccountId };
  } finally { db.close(); payloadCrypto.close(); }
}

async function appendConflictingLateIssuerRefund(sourceAccountId: string, providerAccountId: string) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db: any;
  try { db = openDatabase(join(testDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare("SELECT user_id AS userId, household_id AS householdId FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const observationRef = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO plaid_transaction_observations (
      observation_ref, source_account_id, household_id, owner_id, provider_transaction_id, provider_account_id,
      account_name, account_mask, account_type, account_subtype, amount_minor, amount_source_decimal, minor_unit_exponent,
      currency, transaction_name, merchant_name, transaction_date, authorized_date, pending, pending_transaction_id,
      state, observed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Synthetic Bank Rewards Card', '••42', 'credit', 'credit card', -12345, '-123.45', 2,
      'USD', 'AMAZON.COM REFUND', ' Amazon.com ', '2026-03-02', '2026-03-02', 0, NULL, 'active', ?)`).run(
      observationRef, sourceAccountId, principal.householdId, principal.userId, `synthetic-conflicting-refund-${randomUUID()}`,
      providerAccountId, now);
    return observationRef;
  } finally { db.close(); payloadCrypto.close(); }
}

test("W-T-R067/R068/R070/R071/R075, PL010: sourced bonus progress persists privately and stays exact", async ({ browser, playwright, request }, testInfo) => {
  const initial = await request.get("/api/v1/wallet/bonus-progress");
  expect(initial.status()).toBe(200);
  expect(await initial.json()).toMatchObject({ liveSource: "not_connected", issuerCoverage: { state: "not_connected", checkedCount: 0, authorizedCount: 0 } });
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

test("W1 issuer reconciliation: only an explicit decision on an exact-card transaction can be asserted as eligible", async ({ page }, testInfo) => {
  const contractRef = "11111111-1111-4111-8111-111111111111";
  const cardRef = "22222222-2222-4222-8222-222222222222";
  const observationRef = "33333333-3333-4333-8333-333333333333";
  const title = `Synthetic issuer review ${testInfo.project.name}`;
  const candidate = {
    observationRef, amountMinor: 60_000, currency: "USD", date: "2026-11-02", posting: "posted",
    sourceLabel: "Plaid observation · Synthetic bank fixture", merchant: "Synthetic Market", observedAt: "2026-12-05T12:00:00.000Z",
    eligibility: "unknown", basis: "exact_linked_card_and_confirmed_offer_window",
  };
  const contract = {
    recordRef: contractRef, title, offerType: "welcome", reward: { kind: "cash", value: "75000", currency: "USD" },
    accountRef: cardRef, currency: "USD", thresholdMinor: 100_000, startsOn: "2026-01-01", endsOn: "2026-12-31",
    status: "confirmed", provenance: { evidenceRef: "https://issuer.example/synthetic-offer", asOf: "2026-01-01" },
    sourceLabel: "Synthetic issuer terms", sourceEvidenceRef: "https://issuer.example/synthetic-offer", sourceAsOf: "2026-01-01", ownerConfirmedTerms: true,
  };
  let saved: Record<string, any> | null = null;
  await page.route("**/api/v1/wallet/bonus-progress", async (route) => {
    if (route.request().method() === "POST") {
      saved = route.request().postDataJSON();
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ result: { recordRef: saved.recordRef, version: 1 } }) });
      return;
    }
    const activity = saved ? {
      recordRef: saved.recordRef, version: 1, contractRef, kind: "purchase", date: "2026-11-02", amountMinor: 60_000,
      currency: "USD", posting: "posted", eligibility: "confirmed_eligible", originalPurchaseIdentity: null,
      sourceLabel: candidate.sourceLabel, sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, ownerConfirmedEligibility: true,
    } : null;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract, progress: { status: "active", confirmedSpend: { minor: 0, currency: "USD" }, pendingSpend: { minor: 0, currency: "USD" },
        unresolvedActivityMinor: 0, threshold: { minor: 100_000, currency: "USD" }, remainingConfirmed: { minor: 100_000, currency: "USD" },
        explanation: "Confirmed spend includes only posted eligible activity" }, activities: activity ? [activity] : [], returnForecast: null,
        issuerActivityCandidates: activity ? [] : [candidate] }],
      sourceCoverage: "unknown", liveSource: "stored_history_scanned", issuerCoverage: { state: "stored_history_scanned", checkedCount: 1, authorizedCount: 1, moreAvailable: false },
    }) });
  });
  await page.route("**/api/v1/wallet/records?recordType=card_account", async (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ records: [{ recordRef: cardRef, recordType: "card_account", status: "active", version: 1,
      data: { issuer: { value: "Synthetic Bank" }, product: { value: "Synthetic Rewards Card" } } }], nextCursor: null }),
  }));
  try {
    await page.goto("/wallet/bonuses");
    const offer = page.locator(".bonus-offer").filter({ hasText: title });
    await expect(offer.getByText("Synthetic Bank · Synthetic Rewards Card")).toBeVisible();
    const review = offer.locator("details.bonus-issuer-review");
    await review.locator("summary").click();
    await expect(review).toContainText("Eligibility remains unknown");
    const row = review.locator("li").filter({ hasText: candidate.merchant });
    await expect(review.locator(".bonus-issuer-review-footer")).toHaveCount(0);
    await row.getByRole("radio", { name: "Eligible" }).check();
    const saveOneDecision = review.getByRole("button", { name: "Save 1 decision" });
    await expect(saveOneDecision).toBeEnabled();
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(row.getByRole("radio", { name: "Eligible" })).not.toBeChecked();
    await expect(review.locator(".bonus-issuer-review-footer")).toHaveCount(0);
    await expect(page.getByRole("status")).toContainText("Unsaved issuer choices cleared");
    await expect.poll(() => saved).toBeNull();
    await row.getByRole("radio", { name: "Eligible" }).check();
    await expect(review.getByRole("button", { name: "Save 1 decision" })).toBeEnabled();
    await expect.poll(() => saved).toBeNull();
    await saveOneDecision.evaluate((element) => element.scrollIntoView({ block: "center" }));
    if (testInfo.project.name.endsWith("mobile")) {
      const actionBottom = await saveOneDecision.evaluate((element) => element.getBoundingClientRect().bottom);
      const navigationTop = await page.locator(".mobile-nav").evaluate((element) => element.getBoundingClientRect().top);
      expect(actionBottom).toBeLessThanOrEqual(navigationTop - 8);
    }
    await page.screenshot({ path: `evidence/screens/wallet-bonus-issuer-review-open-${testInfo.project.name}.png`, fullPage: false });
    await saveOneDecision.click();
    await expect.poll(() => saved).not.toBeNull();
    expect(saved).toMatchObject({ recordType: "bonus_posting", data: {
      contractRef, kind: "purchase", amount: "600.00", currency: "USD", date: "2026-11-02", posting: "posted",
      eligibility: "confirmed_eligible", sourceLabel: candidate.sourceLabel,
      sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, ownerConfirmedEligibility: true,
    } });
    await expect(page.getByRole("status")).toContainText("Saved 1 decision");
    await expect(offer).toContainText("1 activity record");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: `evidence/screens/wallet-bonus-issuer-review-${testInfo.project.name}.png`, fullPage: testInfo.project.name.endsWith("desktop") });
  } finally { await page.unrouteAll({ behavior: "ignoreErrors" }); }
});

test("W1 issuer reconciliation: owner-excluded observations do not advance confirmed progress", async ({ page }, testInfo) => {
  const contractRef = "11111111-1111-4111-8111-111111111111";
  const cardRef = "22222222-2222-4222-8222-222222222222";
  const observationRef = "44444444-4444-4444-8444-444444444444";
  const candidate = { observationRef, amountMinor: 10_000, currency: "USD", date: "2026-11-02", posting: "posted",
    sourceLabel: "Plaid observation · Synthetic bank fixture", merchant: "Synthetic Fee", observedAt: "2026-12-05T12:00:00.000Z",
    eligibility: "unknown", basis: "exact_linked_card_and_confirmed_offer_window" };
  const contract = { recordRef: contractRef, title: `Synthetic excluded review ${testInfo.project.name}`, offerType: "welcome",
    reward: { kind: "cash", value: "75000", currency: "USD" }, accountRef: cardRef, currency: "USD", thresholdMinor: 100_000,
    startsOn: "2026-01-01", endsOn: "2026-12-31", status: "confirmed", provenance: { evidenceRef: "https://issuer.example/synthetic-offer", asOf: "2026-01-01" },
    sourceLabel: "Synthetic issuer terms", sourceEvidenceRef: "https://issuer.example/synthetic-offer", sourceAsOf: "2026-01-01", ownerConfirmedTerms: true };
  let saved: Record<string, any> | null = null;
  await page.route("**/api/v1/wallet/bonus-progress", async (route) => {
    if (route.request().method() === "POST") {
      saved = route.request().postDataJSON();
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ result: { recordRef: saved.recordRef, version: 1 } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract, progress: { status: "active", confirmedSpend: { minor: 0, currency: "USD" }, pendingSpend: { minor: 0, currency: "USD" },
        unresolvedActivityMinor: 0, threshold: { minor: 100_000, currency: "USD" }, remainingConfirmed: { minor: 100_000, currency: "USD" }, explanation: "Confirmed spend includes only posted eligible activity" },
        activities: saved ? [{ recordRef: saved.recordRef, version: 1, contractRef, kind: "purchase", date: "2026-11-02", amountMinor: 10_000,
          currency: "USD", posting: "posted", eligibility: "confirmed_ineligible", originalPurchaseIdentity: null, sourceLabel: candidate.sourceLabel,
          sourceEvidenceRef: `familyos://issuer-observation/${observationRef}`, ownerConfirmedEligibility: true }] : [],
        returnForecast: null, issuerActivityCandidates: saved ? [] : [candidate] }], sourceCoverage: "unknown", liveSource: "stored_history_scanned",
      issuerCoverage: { state: "stored_history_scanned", checkedCount: 1, authorizedCount: 1, moreAvailable: false },
    }) });
  });
  await page.route("**/api/v1/wallet/records?recordType=card_account", async (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ records: [{ recordRef: cardRef, recordType: "card_account", status: "active", version: 1, data: { issuer: { value: "Synthetic Bank" }, product: { value: "Synthetic Rewards Card" } } }], nextCursor: null }) }));
  try {
    await page.goto("/wallet/bonuses");
    const offer = page.locator(".bonus-offer").filter({ hasText: contract.title });
    const review = offer.locator("details.bonus-issuer-review");
    await review.locator("summary").click();
    await expect(review).toContainText("bounded scan of locally saved issuer observations");
    await expect(review).toContainText("provider and statement history coverage remain unknown");
    const excludedRow = review.locator("li").filter({ hasText: "Synthetic Fee" });
    await excludedRow.getByRole("radio", { name: "Exclude" }).check();
    await review.getByRole("button", { name: "Save 1 decision" }).click();
    await expect.poll(() => saved).not.toBeNull();
    expect(saved).toMatchObject({ data: { eligibility: "confirmed_ineligible", ownerConfirmedEligibility: true } });
    await expect(page.getByRole("status")).toContainText("Saved 1 decision");
    await expect(offer).toContainText("Confirmed eligible spendUSD 0.00");
    await page.screenshot({ path: `evidence/screens/wallet-bonus-issuer-excluded-${testInfo.project.name}.png`, fullPage: testInfo.project.name.endsWith("desktop") });
  } finally { await page.unrouteAll({ behavior: "ignoreErrors" }); }
});

test("W1 issuer reconciliation: batch review preserves unknowns and safely retries a partial save", async ({ page }, testInfo) => {
  const contractRef = "11111111-1111-4111-8111-111111111111";
  const cardRef = "22222222-2222-4222-8222-222222222222";
  const candidates = [
    { observationRef: "55555555-5555-4555-8555-555555555551", amountMinor: 60000, currency: "USD", date: "2026-11-02", posting: "posted", sourceLabel: "Synthetic source", merchant: "Synthetic One", observedAt: "2026-12-05T12:00:00.000Z", eligibility: "unknown", basis: "exact_linked_card_and_confirmed_offer_window" },
    { observationRef: "55555555-5555-4555-8555-555555555552", amountMinor: 70000, currency: "USD", date: "2026-11-03", posting: "pending", sourceLabel: "Synthetic source", merchant: "Synthetic Two", observedAt: "2026-12-05T12:00:00.000Z", eligibility: "unknown", basis: "exact_linked_card_and_confirmed_offer_window" },
    { observationRef: "55555555-5555-4555-8555-555555555553", amountMinor: 80000, currency: "USD", date: "2026-11-04", posting: "posted", sourceLabel: "Synthetic source", merchant: "Synthetic Three", observedAt: "2026-12-05T12:00:00.000Z", eligibility: "unknown", basis: "exact_linked_card_and_confirmed_offer_window" },
  ];
  const title = `Synthetic issuer batch ${testInfo.project.name}`;
  const contract = { recordRef: contractRef, title, offerType: "welcome", reward: { kind: "cash", value: "75000", currency: "USD" }, accountRef: cardRef,
    currency: "USD", thresholdMinor: 100000, startsOn: "2026-01-01", endsOn: "2026-12-31", status: "confirmed",
    provenance: { evidenceRef: "https://issuer.example/synthetic-offer", asOf: "2026-01-01" }, sourceLabel: "Synthetic terms",
    sourceEvidenceRef: "https://issuer.example/synthetic-offer", sourceAsOf: "2026-01-01", ownerConfirmedTerms: true };
  const saved: Record<string, any>[] = [];
  const attempts: Record<string, any>[] = [];
  const failedRefs = new Set<string>();
  await page.route("**/api/v1/wallet/bonus-progress", async (route) => {
    if (route.request().method() === "POST") {
      const input = route.request().postDataJSON();
      attempts.push(input);
      const ref = input.data.sourceEvidenceRef.split("/").at(-1);
      if (ref === candidates[1].observationRef && !failedRefs.has(ref)) {
        failedRefs.add(ref);
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "temporary_unavailable" }) });
        return;
      }
      saved.push(input);
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ result: { recordRef: input.recordRef, version: 1 } }) });
      return;
    }
    const savedRefs = new Set(saved.map((input) => input.data.sourceEvidenceRef.split("/").at(-1)));
    const activities = saved.map((input) => ({ recordRef: input.recordRef, version: 1, contractRef, kind: "purchase", date: input.data.date,
      amountMinor: Math.round(Number(input.data.amount) * 100), currency: "USD", posting: input.data.posting, eligibility: input.data.eligibility,
      originalPurchaseIdentity: null, sourceLabel: input.data.sourceLabel, sourceEvidenceRef: input.data.sourceEvidenceRef, ownerConfirmedEligibility: true }));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract, progress: { status: "active", confirmedSpend: { minor: 60000, currency: "USD" }, pendingSpend: { minor: 0, currency: "USD" },
        unresolvedActivityMinor: 0, threshold: { minor: 100000, currency: "USD" }, remainingConfirmed: { minor: 40000, currency: "USD" }, explanation: "Synthetic review" }, activities,
        returnForecast: null, issuerActivityCandidates: candidates.filter((candidate) => !savedRefs.has(candidate.observationRef)) }],
      sourceCoverage: "unknown", liveSource: "stored_history_scanned", issuerCoverage: { state: "stored_history_scanned", checkedCount: 3, authorizedCount: 3, moreAvailable: false },
    }) });
  });
  await page.route("**/api/v1/wallet/records?recordType=card_account", async (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ records: [{ recordRef: cardRef, recordType: "card_account", status: "active", version: 1, data: { issuer: { value: "Synthetic Bank" }, product: { value: "Synthetic Card" } } }], nextCursor: null }) }));
  try {
    await page.goto("/wallet/bonuses");
    const offer = page.locator(".bonus-offer").filter({ hasText: title });
    const review = offer.locator("details.bonus-issuer-review");
    await review.locator("summary").click();
    for (const merchant of ["Synthetic One", "Synthetic Two"]) {
      await review.locator("li").filter({ hasText: merchant }).getByRole("radio", { name: merchant === "Synthetic One" ? "Eligible" : "Exclude" }).check();
    }
    await page.screenshot({ path: `evidence/screens/wallet-bonus-issuer-batch-selected-${testInfo.project.name}.png`, fullPage: false });
    const batchSave = review.getByRole("button", { name: "Save 2 decisions" });
    await expect(batchSave).toBeEnabled();
    await expect(review.locator("li").filter({ hasText: "Synthetic Three" }).getByRole("radio", { name: "Eligible" })).not.toBeChecked();
    await batchSave.click();
    await expect(page.getByRole("status")).toContainText("Saved 1 decision. 1 remain selected");
    await expect(review.getByRole("button", { name: "Save 1 decision" })).toBeEnabled();
    await expect(review.locator("li").filter({ hasText: "Synthetic Three" })).toBeVisible();
    await review.getByRole("button", { name: "Save 1 decision" }).click();
    await expect(page.getByRole("status")).toContainText("Saved 1 decision");
    expect(saved).toHaveLength(2);
    expect(attempts).toHaveLength(3);
    expect(attempts[1].recordRef).toBe(attempts[2].recordRef);
    expect(saved.map((input) => input.data.eligibility).sort()).toEqual(["confirmed_eligible", "confirmed_ineligible"]);
    await expect(review.locator("li")).toHaveCount(1);
    await expect(review.locator("li").first()).toContainText("Synthetic Three");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  } finally { await page.unrouteAll({ behavior: "ignoreErrors" }); }
});

test("W1 issuer automation: posted offer-window spend is pre-recorded and only eligibility needs owner review", async ({ page }, testInfo) => {
  const contractRef = randomUUID();
  const cardRef = randomUUID();
  const observationRef = randomUUID();
  const recordRef = randomUUID();
  const title = `Synthetic automatic spend ${testInfo.project.name}`;
  const sourceEvidenceRef = `familyos://issuer-observation/${observationRef}`;
  const contract = {
    recordRef: contractRef, title, offerType: "welcome", reward: { kind: "cash", value: "75000", currency: "USD" },
    accountRef: cardRef, currency: "USD", thresholdMinor: 100_000, startsOn: "2026-01-01", endsOn: "2026-12-31",
    status: "confirmed", provenance: { evidenceRef: "https://issuer.example/synthetic-offer", asOf: "2026-01-01" },
    sourceLabel: "Synthetic issuer terms", sourceEvidenceRef: "https://issuer.example/synthetic-offer", sourceAsOf: "2026-01-01", ownerConfirmedTerms: true,
  };
  let activity = {
    recordRef, version: 1, contractRef, kind: "purchase", date: "2026-11-02", amountMinor: 60_000,
    currency: "USD", posting: "posted", eligibility: "unknown", originalPurchaseIdentity: null,
    sourceLabel: "Automatically tracked · Synthetic Market", sourceEvidenceRef, ownerConfirmedEligibility: false,
  };
  let updateInput: Record<string, any> | null = null;
  const writes: string[] = [];
  await page.route("**/api/v1/wallet/bonus-progress", async (route) => {
    const method = route.request().method();
    if (method === "PUT") {
      updateInput = route.request().postDataJSON();
      writes.push(method);
      activity = { ...activity, version: 2, eligibility: updateInput.eligibility, ownerConfirmedEligibility: updateInput.ownerConfirmedEligibility };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { recordRef, version: 2 } }) });
      return;
    }
    if (method === "POST") {
      writes.push(method);
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "unexpected_new_record" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract, progress: { status: "active", confirmedSpend: { minor: 0, currency: "USD" }, pendingSpend: { minor: 0, currency: "USD" },
        unresolvedActivityMinor: activity.eligibility === "unknown" ? 60_000 : 0, threshold: { minor: 100_000, currency: "USD" },
        remainingConfirmed: { minor: 100_000, currency: "USD" }, explanation: "Only owner-reviewed eligible spend counts" },
        activities: [activity], returnForecast: null, issuerActivityCandidates: [] }], sourceCoverage: "unknown", liveSource: "stored_history_scanned",
      issuerCoverage: { state: "stored_history_scanned", checkedCount: 1, authorizedCount: 1, moreAvailable: false },
    }) });
  });
  await page.route("**/api/v1/wallet/records?recordType=card_account", async (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ records: [{ recordRef: cardRef, recordType: "card_account", status: "active", version: 1,
      data: { issuer: { value: "Synthetic Bank" }, product: { value: "Synthetic Rewards Card" } } }], nextCursor: null }) }));
  try {
    await page.goto("/wallet/bonuses");
    const offer = page.locator(".bonus-offer").filter({ hasText: title });
    await expect(offer).toContainText("1 activity record");
    await expect(offer).toContainText("USD 600.00");
    const review = offer.locator("details.refund-treatment");
    await expect(review.locator("summary")).toContainText("Review issuer match");
    await review.locator("summary").click();
    await expect(review).toContainText("added automatically");
    const form = review.locator("form.wallet-form");
    await form.locator('[name="eligibility"]').selectOption("confirmed_eligible");
    await form.locator('[name="ownerConfirmedEligibility"]').check();
    await page.screenshot({ path: `evidence/screens/wallet-bonus-auto-tracked-review-${testInfo.project.name}.png` });
    await form.getByRole("button", { name: "Save eligibility" }).click();
    await expect.poll(() => updateInput).not.toBeNull();
    expect(updateInput).toMatchObject({ recordRef, expectedVersion: 1, eligibility: "confirmed_eligible",
      ownerConfirmedEligibility: true, sourceEvidenceRef });
    expect(writes).toEqual(["PUT"], "review updates the automatic record instead of creating another transaction row");
    await expect(page.getByRole("status")).toContainText("only owner-confirmed activity affects the offer total");
    await expect(offer).toContainText("Confirmed eligible spend");
  } finally { await page.unrouteAll({ behavior: "ignoreErrors" }); }
});

test("W1 issuer automation: exact posted refund is pre-linked and only issuer treatment needs owner review", async ({ page }, testInfo) => {
  const contractRef = randomUUID();
  const cardRef = randomUUID();
  const purchaseRef = randomUUID();
  const refundRef = randomUUID();
  const refundObservationRef = randomUUID();
  const title = `Synthetic automatically linked refund ${testInfo.project.name}`;
  const purchaseEvidence = `familyos://issuer-observation/${randomUUID()}`;
  const refundEvidence = `familyos://issuer-observation/${refundObservationRef}`;
  const contract = {
    recordRef: contractRef, title, offerType: "welcome", reward: { kind: "cash", value: "75000", currency: "USD" },
    accountRef: cardRef, currency: "USD", thresholdMinor: 100_000, startsOn: "2026-01-01", endsOn: "2026-12-31",
    status: "confirmed", provenance: { evidenceRef: "https://issuer.example/synthetic-offer", asOf: "2026-01-01" },
    sourceLabel: "Synthetic issuer terms", sourceEvidenceRef: "https://issuer.example/synthetic-offer", sourceAsOf: "2026-01-01", ownerConfirmedTerms: true,
  };
  const purchaseActivity = {
    recordRef: purchaseRef, version: 1, contractRef, kind: "purchase", date: "2026-11-20", amountMinor: 7_500,
    currency: "USD", posting: "posted", eligibility: "confirmed_eligible", originalPurchaseIdentity: null,
    sourceLabel: "Automatically tracked · Amazon.com", sourceEvidenceRef: purchaseEvidence, ownerConfirmedEligibility: true,
  };
  let refundActivity = {
    recordRef: refundRef, version: 1, contractRef, kind: "refund", date: "2026-12-02", amountMinor: -7_500,
    currency: "USD", posting: "posted", eligibility: "unknown", originalPurchaseIdentity: purchaseRef,
    sourceLabel: "Automatically matched refund · Amazon.com", sourceEvidenceRef: refundEvidence, ownerConfirmedEligibility: false,
  };
  let updateInput: Record<string, any> | null = null;
  const writes: string[] = [];
  await page.route("**/api/v1/wallet/bonus-progress", async (route) => {
    const method = route.request().method();
    if (method === "PUT") {
      updateInput = route.request().postDataJSON();
      writes.push(method);
      refundActivity = { ...refundActivity, version: 2, eligibility: updateInput.eligibility, ownerConfirmedEligibility: updateInput.ownerConfirmedEligibility };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { recordRef: refundRef, version: 2 } }) });
      return;
    }
    if (method === "POST") {
      writes.push(method);
      await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "unexpected_new_record" }) });
      return;
    }
    const reviewed = refundActivity.eligibility === "confirmed_eligible";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      offers: [{ contract, progress: { status: "active", confirmedSpend: { minor: reviewed ? 0 : 7_500, currency: "USD" },
        pendingSpend: { minor: 0, currency: "USD" }, unresolvedActivityMinor: reviewed ? 0 : 7_500,
        threshold: { minor: 100_000, currency: "USD" }, remainingConfirmed: { minor: 100_000, currency: "USD" },
        explanation: "Only owner-reviewed issuer refund treatment changes confirmed bonus spend" },
        activities: [purchaseActivity, refundActivity], returnForecast: null, issuerActivityCandidates: [] }],
      sourceCoverage: "unknown", liveSource: "stored_history_scanned",
      issuerCoverage: { state: "stored_history_scanned", checkedCount: 2, authorizedCount: 2, moreAvailable: false },
    }) });
  });
  await page.route("**/api/v1/wallet/records?recordType=card_account", async (route) => route.fulfill({ status: 200,
    contentType: "application/json", body: JSON.stringify({ records: [{ recordRef: cardRef, recordType: "card_account", status: "active", version: 1,
      data: { issuer: { value: "Synthetic Bank" }, product: { value: "Synthetic Rewards Card" } } }], nextCursor: null }) }));
  try {
    await page.goto("/wallet/bonuses");
    const offer = page.locator(".bonus-offer").filter({ hasText: title });
    await expect(offer).toContainText("USD 75.00");
    await expect(offer).toContainText("Unresolved activityUSD 75.00");
    const review = offer.locator("details.refund-treatment");
    await expect(review.locator("summary")).toContainText("Review refund treatment");
    await review.locator("summary").click();
    await expect(review).toContainText("A known treatment changes confirmed spend only after owner review");
    const form = review.locator("form.wallet-form");
    await expect(form.getByText("Linked issuer source")).toBeVisible();
    await expect(form.getByText("Matched automatically; source details stay attached.")).toBeVisible();
    await expect(form.locator('label').filter({ hasText: "Issuer source label" })).toHaveCount(0);
    await expect(form.locator('label').filter({ hasText: "Source URL or clean private artifact reference" })).toHaveCount(0);
    await expect(form.locator('[name="sourceEvidenceRef"]')).toHaveAttribute("type", "hidden");
    await form.locator('[name="eligibility"]').selectOption("confirmed_eligible");
    await form.locator('[name="ownerConfirmedEligibility"]').check();
    await page.screenshot({ path: `evidence/screens/wallet-bonus-auto-refund-review-${testInfo.project.name}.png` });
    await form.getByRole("button", { name: "Save refund review" }).click();
    await expect.poll(() => updateInput).not.toBeNull();
    expect(updateInput).toMatchObject({ recordRef: refundRef, expectedVersion: 1, eligibility: "confirmed_eligible",
      ownerConfirmedEligibility: true, sourceEvidenceRef: refundEvidence, sourceLabel: refundActivity.sourceLabel });
    expect(writes).toEqual(["PUT"], "the owner reviews the automatically linked record instead of re-entering its refund amount or purchase link");
    await expect(page.getByRole("status")).toContainText("Refund treatment saved as an owner assertion");
    await page.reload();
    await expect(offer).toContainText("Confirmed eligible spend");
    await expect(offer).toContainText("USD 0.00");
  } finally { await page.unrouteAll({ behavior: "ignoreErrors" }); }
});

test("W1 issuer refund route: real encrypted records accept authorized internal evidence, reduce post-window spend, and reject new conflicts", async ({ request }, testInfo) => {
  const source = await seedPersistedLateIssuerRefund();
  const before = await request.get("/api/v1/wallet/bonus-progress");
  expect(before.status()).toBe(200);
  const initialOffer = (await before.json()).offers.find((offer: { contract: { recordRef: string } }) => offer.contract.recordRef === source.contractRef);
  expect(initialOffer.progress).toMatchObject({
    confirmedSpend: { minor: 12_345, currency: "USD" },
    unresolvedActivityMinor: 12_345,
  });
  expect(initialOffer.activities.find((item: { recordRef: string }) => item.recordRef === source.refundRef)).toMatchObject({
    kind: "refund", date: "2026-03-01", eligibility: "unknown", sourceEvidenceRef: source.refundEvidenceRef,
    originalPurchaseIdentity: source.purchaseRef,
  });
  const initialRefund = initialOffer.activities.find((item: { recordRef: string }) => item.recordRef === source.refundRef);
  expect(initialRefund.version).toBeGreaterThanOrEqual(1);

  const body = { recordRef: source.refundRef, expectedVersion: initialRefund.version, clientActionId: randomUUID(), eligibility: "confirmed_eligible",
    sourceLabel: "Plaid observation · Plaid · Synthetic Issuer", sourceEvidenceRef: source.refundEvidenceRef,
    ownerConfirmedEligibility: true };
  const save = await request.put("/api/v1/wallet/bonus-progress", { headers: { origin }, data: body });
  expect(save.status(), await save.text()).toBe(200);
  const after = await request.get("/api/v1/wallet/bonus-progress");
  expect(after.status()).toBe(200);
  const reviewedOffer = (await after.json()).offers.find((offer: { contract: { recordRef: string } }) => offer.contract.recordRef === source.contractRef);
  expect(reviewedOffer.progress).toMatchObject({ confirmedSpend: { minor: 0, currency: "USD" }, unresolvedActivityMinor: 0 });
  expect(reviewedOffer.activities.find((item: { recordRef: string }) => item.recordRef === source.refundRef)).toMatchObject({
    version: initialRefund.version + 1, eligibility: "confirmed_eligible", ownerConfirmedEligibility: true,
  });

  await appendConflictingLateIssuerRefund(source.sourceAccountId, source.providerAccountId);
  const staleReview = await request.put("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: { ...body, expectedVersion: 2, clientActionId: randomUUID(), eligibility: "confirmed_ineligible" },
  });
  expect(staleReview.status()).toBe(422);
  expect(await staleReview.json()).toEqual({ error: "issuer_refund_observation_does_not_match_purchase" });
  const preserved = await request.get("/api/v1/wallet/bonus-progress");
  const preservedOffer = (await preserved.json()).offers.find((offer: { contract: { recordRef: string } }) => offer.contract.recordRef === source.contractRef);
  expect(preservedOffer.activities.find((item: { recordRef: string }) => item.recordRef === source.refundRef)).toMatchObject({
    version: initialRefund.version + 1, eligibility: "confirmed_eligible",
  });
  expect(testInfo.project.name).toMatch(/^(chromium|webkit)-(desktop|mobile)$/);
});

test("bonus load failure stays distinct from an empty feed and marks retained data stale", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ storageState: process.env.FAMILY_OS_E2E_STORAGE_STATE!, serviceWorkers: "block" });
  const page = await context.newPage();
  const routePattern = "**/api/v1/wallet/bonus-progress";
  const unavailable = { status: 503, contentType: "application/json", body: JSON.stringify({ error: "bonus_unavailable" }) };
  let failedInitialReads = 0;
  await page.route(routePattern, async (route) => {
    if (route.request().method() === "GET" && failedInitialReads < 2) {
      failedInitialReads += 1;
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

test("owner cannot qualify a manually entered purchase as issuer-linked eligibility", async ({ request }, testInfo) => {
  const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
  const contractRef = randomUUID();
  const title = `Synthetic manual activity guard ${testInfo.project.name}`;
  const contract = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: bonusContract(contractRef, title, "1000.00"),
  });
  expect(contract.status()).toBe(201);
  const activityRef = randomUUID();
  const purchase = await request.post("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: bonusActivity(activityRef, contractRef, {
      eligibility: "unknown", sourceLabel: "Owner-entered statement", sourceEvidenceRef: "https://issuer.example/statement",
      ownerConfirmedEligibility: false,
    }),
  });
  expect(purchase.status()).toBe(201);
  const rejected = await request.put("/api/v1/wallet/bonus-progress", {
    headers: { origin }, data: {
      recordRef: activityRef, expectedVersion: 1, clientActionId: randomUUID(), eligibility: "confirmed_eligible",
      sourceLabel: "Owner-selected source", sourceEvidenceRef: "https://issuer.example/statement", ownerConfirmedEligibility: true,
    },
  });
  expect(rejected.status()).toBe(422);
  expect(await rejected.json()).toEqual({ error: "issuer_purchase_decision_required" });
  const progress = await request.get("/api/v1/wallet/bonus-progress");
  const offer = (await progress.json()).offers.find((candidate: { contract: { recordRef: string } }) => candidate.contract.recordRef === contractRef);
  expect(offer.progress).toMatchObject({ confirmedSpend: { minor: 0, currency: "USD" }, unresolvedActivityMinor: 60_000 });
});
