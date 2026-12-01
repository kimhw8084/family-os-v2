import { activateControl } from "../helpers/activate-control.ts";
import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";


const today = '2026-11-29';

function accountInput(recordRef, suffix) {
  return {
    recordRef, clientActionId: randomUUID(), recordType: "card_account",
    data: { id: recordRef, issuerId: `synthetic-issuer-${suffix}`, productId: `Synthetic closure card ${suffix}`, lifecycle: "active" },
  };
}

function dateAfter(dateOnly, days) {
  const date = new Date(`${dateOnly}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function closureInput(accountRef, reviewRef, clientActionId) {
  return {
    recordRef: reviewRef, clientActionId, accountRef, asOf: today,
    accountTerms: { status: "confirmed", sourceLabel: "Synthetic owner-entered agreement", sourceEvidenceRef: "https://issuer.example/synthetic-terms", asOf: today, ownerConfirmed: true },
    obligations: [], ownerConfirmation: null,
  };
}

function bonusContract(recordRef, accountRef) {
  return {
    recordRef, clientActionId: randomUUID(), recordType: "bonus_contract",
    data: {
      title: "Synthetic account-linked welcome offer", offerType: "welcome", rewardKind: "cash", rewardValue: "750.00",
      currency: "USD", minimumSpend: "1000.00", startsOn: "2026-01-01", endsOn: "2026-12-31", accountRef,
      sourceLabel: "Synthetic issuer offer", sourceEvidenceRef: "https://issuer.example/synthetic-offer",
      sourceAsOf: "2026-01-01", ownerConfirmedTerms: true,
    },
  };
}

function bonusActivity(recordRef, contractRef) {
  return {
    recordRef, clientActionId: randomUUID(), recordType: "bonus_posting",
    data: {
      contractRef, kind: "purchase", amount: "600.00", currency: "USD", date: "2026-11-02", posting: "posted",
      eligibility: "confirmed_eligible", sourceLabel: "Synthetic statement",
      sourceEvidenceRef: "https://issuer.example/synthetic-statement", ownerConfirmedEligibility: true, originalActivityRef: null,
    },
  };
}

test("CX012 / W-T-R217/R226/R233/R234: private closure review preserves refund uncertainty and never closes the account", async ({ page, request, playwright }, testInfo) => {
  test.setTimeout(90_000);
  const suffix = `${testInfo.project.name}-${randomUUID().replace(/[0-9]/g, 'x').slice(0, 8)}`;
  const accountRef = randomUUID();
  const reviewRef = randomUUID();
  const refundRef = randomUUID();
  const linkedRefundRef = randomUUID();
  const contractRef = randomUUID();
  const purchaseActivityRef = randomUUID();
  const clientActionId = randomUUID();
  const accountResponse = await request.post("/api/v1/wallet/records", { headers: { origin }, data: accountInput(accountRef, suffix) });
  expect(accountResponse.status()).toBe(201);
  const refundResponse = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: { recordRef: refundRef, clientActionId: randomUUID(), recordType: "refund_link", data: { id: refundRef, originalPurchaseActivityRef: randomUUID(), effectStatus: "eligibility_unknown", unresolvedMinor: 8_000, currency: "USD" } },
  });
  expect(refundResponse.status()).toBe(201);
  const contractResponse = await request.post("/api/v1/wallet/bonus-progress", { headers: { origin }, data: bonusContract(contractRef, accountRef) });
  expect(contractResponse.status()).toBe(201);
  const purchaseResponse = await request.post("/api/v1/wallet/bonus-progress", { headers: { origin }, data: bonusActivity(purchaseActivityRef, contractRef) });
  expect(purchaseResponse.status()).toBe(201);
  const linkedRefundResponse = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: { recordRef: linkedRefundRef, clientActionId: randomUUID(), recordType: "refund_link", data: {
      id: linkedRefundRef, originalPurchaseActivityRef: purchaseActivityRef, effectStatus: "eligibility_unknown",
      unresolvedMinor: 6_000, currency: "USD", issuerRefundTreatment: "unknown",
    } },
  });
  expect(linkedRefundResponse.status()).toBe(201);

  const initialWorkspace = await request.get("/api/v1/wallet/closure");
  expect(initialWorkspace.status()).toBe(200);
  expect(initialWorkspace.headers()["cache-control"]).toContain("no-store");
  const initialBody = await initialWorkspace.json();
  expect(initialBody).toMatchObject({ sourceCoverage: "unknown", liveIssuerSource: "not_connected", externalAction: "none", accountLifecycleChanged: false });
  expect(initialBody.unmatchedRefunds.map((item) => item.id)).toContain(`refund:${refundRef}`);
  expect(initialBody.unmatchedRefunds.find((item) => item.id === `refund:${refundRef}`).summary).toContain("This refund is not yet linked to its original purchase and card account.");
  const accountReview = initialBody.reviews.find((item) => item.card.recordRef === accountRef);
  expect(accountReview.systemObligations.map((item) => item.id)).toContain(`bonus:${contractRef}`);
  expect(accountReview.systemObligations.find((item) => item.id === `bonus:${contractRef}`).summary).toContain("confirmed spend 60000 minor units");
  expect(accountReview.systemObligations.map((item) => item.id)).toContain(`refund:${linkedRefundRef}`);
  expect(accountReview.systemObligations.find((item) => item.id === `refund:${linkedRefundRef}`).summary).toContain("Confirm its destination and issuer treatment.");

  const crossOrigin = await request.post("/api/v1/wallet/closure", { headers: { origin: "https://attacker.invalid" }, data: closureInput(accountRef, reviewRef, clientActionId) });
  expect(crossOrigin.status()).toBe(403);
  const unsafeEvidence = closureInput(accountRef, randomUUID(), randomUUID());
  unsafeEvidence.accountTerms.sourceEvidenceRef = "http://issuer.example/terms";
  expect((await request.post("/api/v1/wallet/closure", { headers: { origin }, data: unsafeEvidence })).status()).toBe(400);

  const createPayload = closureInput(accountRef, reviewRef, clientActionId);
  const create = await request.post("/api/v1/wallet/closure", { headers: { origin }, data: createPayload });
  expect(create.status()).toBe(201);
  const created = await create.json();
  expect(created).toMatchObject({ readiness: { status: "blocked" }, externalAction: "none", accountLifecycleChanged: false });
  expect(created.readiness.blockers.map((item) => item.id)).toContain("owner-confirmation");
  expect(created.readiness.blockers.map((item) => item.id)).toContain(`refund:${refundRef}`);
  expect(created.readiness.blockers.map((item) => item.id)).toContain(`bonus:${contractRef}`);
  expect(created.readiness.blockers.map((item) => item.id)).toContain(`refund:${linkedRefundRef}`);
  expect(created.readiness.blockers.find((item) => item.id === `refund:${linkedRefundRef}`)).toMatchObject({ status: "unknown", evidenceStatus: "unknown" });
  expect(created.readiness.blockers.find((item) => item.id === `refund:${linkedRefundRef}`).summary).toContain("Confirm its destination and issuer treatment.");

  const replay = await request.post("/api/v1/wallet/closure", { headers: { origin }, data: createPayload });
  expect(replay.status()).toBe(201);
  const replayed = await replay.json();
  expect(replayed.result.replayed).toBe(true);
  expect(replayed.review.ownerConfirmation).toBeNull();
  expect(replayed.readiness.status).toBe("blocked");

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/wallet/closure")).status()).toBe(401);
    expect((await anonymous.get(`/api/v1/wallet/closure/refunds/${refundRef}/followups`)).status()).toBe(401);
    expect((await anonymous.post("/api/v1/wallet/closure", { headers: { origin }, data: closureInput(accountRef, randomUUID(), randomUUID()) })).status()).toBe(401);
  } finally { await anonymous.dispose(); }

  const memberEmail = `closure-${randomUUID()}@example.test`;
  const inviteResponse = await request.post("/api/v1/household/invites", { headers: { origin }, data: { email: memberEmail, role: "member" } });
  expect(inviteResponse.status()).toBe(201);
  const invite = (await inviteResponse.json()).invitation;
  const member = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const signup = await member.post("/api/auth/sign-up/email", { headers: { origin, "content-type": "application/json" }, data: { inviteToken: invite.token, name: "Synthetic Closure Member", email: memberEmail, password: "Synthetic-Closure-Member-001!" } });
    expect(signup.status()).toBe(200);
    expect((await member.get("/api/v1/wallet/closure")).status()).toBe(403);
    expect((await member.post("/api/v1/wallet/closure", { headers: { origin }, data: closureInput(accountRef, randomUUID(), randomUUID()) })).status()).toBe(403);
  } finally { await member.dispose(); }

  await mkdir("evidence/screens", { recursive: true });
  await page.goto("/wallet/closure");
  await expect(page.getByRole("heading", { name: "Closure review", level: 1 })).toBeVisible();
  const form = page.locator("form.wallet-form");
  await form.getByLabel("Card account").selectOption(accountRef);
  await form.getByLabel("Terms state").selectOption("confirmed");
  await form.getByLabel("Source label").fill("Synthetic owner-entered agreement");
  await form.getByLabel("Source URL or clean private artifact reference").fill("https://issuer.example/synthetic-terms");
  await form.getByLabel("Source as of").fill(today);
  const termsConfirmation = form.getByLabel("I reviewed these account-specific terms against the cited source");
  const ownerConfirmation = form.getByLabel(/I reviewed these owner-entered terms and obligations/);
  await activateControl(page, termsConfirmation, testInfo.project.name, "check");
  await expect(termsConfirmation).toBeChecked();
  await activateControl(page, ownerConfirmation, testInfo.project.name, "check");
  await expect(ownerConfirmation).toBeChecked();
  await activateControl(page, form.getByRole("button", { name: "Update closure review" }), testInfo.project.name);
  await expect(page.getByRole("status")).toContainText("Unknown, stale, open, or unresolved obligations still block readiness.");
  await expect(page.locator(".state-chip").filter({ hasText: "Needs review" }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Unmatched refund obligations" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  const gridTrackCount = await page.locator(".closure-workspace").evaluate((element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length);
  expect(gridTrackCount).toBe(testInfo.project.name.includes("mobile") ? 1 : 2);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `evidence/screens/wallet-closure-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.includes("mobile") });

  const finalWorkspace = await request.get("/api/v1/wallet/closure");
  const saved = (await finalWorkspace.json()).reviews.find((entry) => entry.card.recordRef === accountRef);
  expect(saved).toMatchObject({ readiness: { status: "blocked" }, review: { ownerConfirmation: { confirmed: true }, externalAction: "none" } });
  expect(saved.readiness.blockers.map((item) => item.id)).toContain(`refund:${refundRef}`);
  expect(saved.readiness.blockers.map((item) => item.id)).toContain(`bonus:${contractRef}`);
  expect(saved.readiness.blockers.map((item) => item.id)).toContain(`refund:${linkedRefundRef}`);
});

test('CX013 / PR139: closed-card refund stays unresolved and owner can persist issuer follow-up history', async ({ page, request, playwright }, testInfo) => {
  test.setTimeout(120_000);
  const accountRef = randomUUID();
  const contractRef = randomUUID();
  const purchaseRef = randomUUID();
  const refundRef = randomUUID();
  const accountCreate = await request.post('/api/v1/wallet/records', {
    headers: { origin },
    data: {
      recordRef: accountRef, clientActionId: randomUUID(), recordType: 'card_account',
      data: { id: accountRef, issuerId: 'synthetic-issuer', productId: `Synthetic closed product ${testInfo.project.name}`, lifecycle: 'closed' },
    },
  });
  expect(accountCreate.status()).toBe(201);
  const accountRead = await request.get(`/api/v1/wallet/records/${accountRef}`);
  const accountRecord = (await accountRead.json()).record;
  const accountUpdate = await request.patch(`/api/v1/wallet/records/${accountRef}`, {
    headers: { origin },
    data: {
      expectedVersion: accountRecord.version, clientActionId: randomUUID(),
      data: { ...accountRecord.data, productId: `Synthetic changed product ${testInfo.project.name}`, lifecycle: 'closed' },
    },
  });
  expect(accountUpdate.status()).toBe(200);

  const contractCreate = await request.post('/api/v1/wallet/bonus-progress', {
    headers: { origin }, data: bonusContract(contractRef, accountRef),
  });
  expect(contractCreate.status()).toBe(201);
  const purchaseCreate = await request.post('/api/v1/wallet/bonus-progress', {
    headers: { origin }, data: bonusActivity(purchaseRef, contractRef),
  });
  expect(purchaseCreate.status()).toBe(201);
  const contractRead = await request.get(`/api/v1/wallet/records/${contractRef}`);
  const contractRecord = (await contractRead.json()).record;
  const archiveContract = await request.patch(`/api/v1/wallet/records/${contractRef}`, {
    headers: { origin },
    data: { expectedVersion: contractRecord.version, clientActionId: randomUUID(), data: contractRecord.data, status: 'archived' },
  });
  expect(archiveContract.status()).toBe(200);
  const refundCreate = await request.post('/api/v1/wallet/records', {
    headers: { origin },
    data: { recordRef: refundRef, clientActionId: randomUUID(), recordType: 'refund_link', data: {
      id: refundRef, originalPurchaseActivityRef: purchaseRef, effectStatus: 'eligibility_unknown',
      returnPrincipalRecoveredMinor: 1_500, incrementalGainMinor: 0, unresolvedMinor: 2_000,
      reconciliationState: 'partial', closureObligationStatus: 'open', issuerRefundTreatment: 'unknown', currency: 'USD',
    } },
  });
  expect(refundCreate.status()).toBe(201);

  const workspaceResponse = await request.get('/api/v1/wallet/closure');
  const workspace = await workspaceResponse.json();
  expect(workspaceResponse.status(), JSON.stringify(workspace)).toBe(200);
  expect(workspace).toMatchObject({ externalAction: 'none', accountLifecycleChanged: false });
  const accountReview = workspace.reviews.find((entry) => entry.card.recordRef === accountRef);
  expect(accountReview.card.data).toMatchObject({ product: `Synthetic changed product ${testInfo.project.name}`, lifecycle: 'closed' });
  expect(accountReview.systemObligations.map((item) => item.id)).toContain(`refund:${refundRef}`);
  const closedRefund = accountReview.systemObligations.find((item) => item.id === `refund:${refundRef}`);
  expect(closedRefund).toMatchObject({ status: 'unknown', evidenceStatus: 'unknown' });
  expect(closedRefund.summary).toContain('linked to this closed card');
  expect(closedRefund.refundDetails).toEqual({
    relationship: 'closed', principalMinor: 1_500, unresolvedMinor: 2_000, currency: 'USD',
    issuerTreatment: 'unknown', reconciliationState: 'partial',
  });
  const finalAccount = (await (await request.get(`/api/v1/wallet/records/${accountRef}`)).json()).record;
  expect(finalAccount.data).toMatchObject({ lifecycle: 'closed', productId: `Synthetic changed product ${testInfo.project.name}` });

  await page.goto('/wallet/closure', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Closure review', level: 1 })).toBeVisible();
  const accountSelector = page.getByLabel('Card account');
  await accountSelector.selectOption(accountRef);
  await page.getByTestId('closure-account-lifecycle').evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expect(page.getByTestId('closure-account-lifecycle')).toHaveText('closed');
  const refundObligation = page.getByTestId('closure-refund-obligation');
  await expect(refundObligation).toHaveCount(1);
  await expect(refundObligation).toContainText('Late refund · closed account');
  await expect(refundObligation).toContainText('$15.00');
  await expect(refundObligation).toContainText('$20.00');
  await expect(refundObligation).toContainText('Issuer treatment not confirmed');
  await expect(refundObligation).toContainText('Account remains closed');
  const followupSummary = refundObligation.locator('summary');
  await followupSummary.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await activateControl(page, followupSummary, testInfo.project.name);
  const followupForm = refundObligation.locator('form.issuer-refund-followup-form');
  await followupForm.getByLabel('Update').selectOption('contact_attempted');
  await followupForm.getByLabel('Channel').selectOption('phone');
  await followupForm.locator('input[type="date"]').fill(today);
  await followupForm.getByLabel(/Issuer case reference/).fill('CASE-4028');
  await followupForm.getByLabel('Short note').fill('Issuer confirmed the account is closed and is checking the refund route.');
  const followupRequestPromise = page.waitForRequest((candidate) => candidate.url().includes(`/wallet/closure/refunds/${refundRef}/followups`) && candidate.method() === 'POST');
  const followupResponsePromise = page.waitForResponse((candidate) => candidate.url().includes(`/wallet/closure/refunds/${refundRef}/followups`) && candidate.request().method() === 'POST');
  await activateControl(page, followupForm.getByRole('button', { name: 'Save follow-up' }), testInfo.project.name);
  const followupRequest = await followupRequestPromise;
  const followupPayload = JSON.parse(followupRequest.postData());
  const followupResponse = await followupResponsePromise;
  const followupResponseBody = await followupResponse.json();
  expect(followupResponse.status(), JSON.stringify(followupResponseBody)).toBe(201);
  expect(followupResponseBody).toMatchObject({ replayed: false, externalActionSubmitted: false, cardAccountRef: accountRef });
  await expect(refundObligation).toContainText('Contact attempt');
  await expect(refundObligation).toContainText('Owner-reported, not issuer-verified');
  await expect(refundObligation).toContainText('CASE-4028');
  await expect(refundObligation).toContainText('Owner-reported history · no issuer contact, refund resolution, or card changes.');
  await expect(followupForm).toHaveCount(0);
  await expect(refundObligation.getByRole('button', { name: 'Add update' })).toBeVisible();
  const replayFollowup = await request.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, { headers: { origin }, data: followupPayload });
  expect(replayFollowup.status()).toBe(200);
  expect(await replayFollowup.json()).toMatchObject({ replayed: true, externalActionSubmitted: false });
  const plannedFollowup = { ...followupPayload, eventRef: randomUUID(), clientActionId: randomUUID(), eventDate: dateAfter(today, 7),
    eventKind: 'followup_scheduled', channel: 'web_portal', caseReference: 'PLAN-4029', summary: 'Check the issuer portal next week.' };
  const competingRequests = await Promise.all([
    request.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, { headers: { origin }, data: plannedFollowup }),
    request.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, { headers: { origin }, data: plannedFollowup }),
  ]);
  expect(competingRequests.map((result) => result.status()).sort()).toEqual([200, 201]);
  for (const result of competingRequests) expect(await result.json()).toMatchObject({ externalActionSubmitted: false });
  const latestWorkspace = await request.get('/api/v1/wallet/closure');
  const latestBody = await latestWorkspace.json();
  const latestFollowups = latestBody.reviews.find((entry) => entry.card.recordRef === accountRef).systemObligations
    .find((item) => item.id === `refund:${refundRef}`).issuerFollowups;
  expect(latestFollowups).toHaveLength(2);
  await activateControl(page, page.getByRole('button', { name: 'Refresh' }), testInfo.project.name);
  await expect(refundObligation.locator('summary')).toContainText('Issuer follow-up · 2 of 2 entries');
  await expect(refundObligation).toContainText('Future plan');
  await expect(refundObligation).toContainText('Check the issuer portal next week.');
  expect((await request.get('/api/v1/wallet/records/' + refundRef)).status()).toBe(200);
  const afterFollowup = await request.get('/api/v1/wallet/closure');
  expect(afterFollowup.status()).toBe(200);
  const { getRuntime } = await import('../../apps/web/lib/runtime.mjs');
  const testRuntime = await getRuntime();
  try {
    const columns = testRuntime.db.prepare(`PRAGMA table_info(issuer_refund_followup_events)`).all().map((column) => column.name);
    for (const privateColumn of ['event_date', 'event_kind', 'channel', 'card_account_ref', 'source_evidence_ref']) expect(columns).not.toContain(privateColumn);
    const storedEvents = testRuntime.db.prepare(`SELECT event_ref AS eventRef, encrypted_payload_json AS encryptedPayloadJson
      FROM issuer_refund_followup_events WHERE refund_record_ref = ? ORDER BY created_at, event_ref`).all(refundRef);
    expect(storedEvents).toHaveLength(2);
    for (const storedEvent of storedEvents) {
      for (const privateValue of ['CASE-4028', 'PLAN-4029', 'Issuer confirmed the account is closed', 'Check the issuer portal next week.', today, 'contact_attempted', 'followup_scheduled', 'phone', 'web_portal']) {
        expect(storedEvent.encryptedPayloadJson).not.toContain(privateValue);
      }
      const storedEnvelope = JSON.parse(storedEvent.encryptedPayloadJson);
      expect(storedEnvelope).toMatchObject({ algorithm: 'A256GCM' });
      for (const privateField of ['caseReference', 'eventDate', 'eventKind', 'channel', 'sourceEvidenceRef', 'summary']) expect(storedEnvelope).not.toHaveProperty(privateField);
    }
    expect(() => testRuntime.db.prepare(`UPDATE issuer_refund_followup_events SET created_at = created_at WHERE event_ref = ?`).run(storedEvents[0].eventRef)).toThrow();
    expect(() => testRuntime.db.prepare(`DELETE FROM issuer_refund_followup_events WHERE event_ref = ?`).run(storedEvents[0].eventRef)).toThrow();
    const auditEvents = testRuntime.db.prepare(`SELECT details_json AS detailsJson FROM audit_events
      WHERE action = 'wallet.issuer_refund_followup_recorded' AND entity_ref = ?`).all(refundRef);
    expect(auditEvents).toHaveLength(2);
    expect(auditEvents.map((event) => event.detailsJson)).toEqual(['{}', '{}']);
    const { issuerRefundFollowupEncryptionContext } = await import('../../packages/modules/wallet/issuer-refund-followups.mjs');
    const refundScope = testRuntime.db.prepare(`SELECT household_id AS householdId, owner_id AS ownerId
      FROM entity_registry WHERE entity_ref = ?`).get(refundRef);
    expect(refundScope).toBeTruthy();
    const addOlderEvent = testRuntime.db.prepare(`INSERT INTO issuer_refund_followup_events
      (event_ref, household_id, owner_id, refund_record_ref, client_action_id, encrypted_payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const addOlderHistory = testRuntime.db.transaction(() => {
      for (let index = 1; index <= 51; index += 1) {
        const eventRef = randomUUID();
        const clientActionId = randomUUID();
        const payload = testRuntime.payloadCryptor.sealJson({ eventDate: '2026-10-01', eventKind: 'contact_attempted', channel: 'other',
          sourceEvidenceRef: null, caseReference: null, summary: `Synthetic older follow-up event ${index}` },
        issuerRefundFollowupEncryptionContext({ ...refundScope, refundRecordRef: refundRef, eventRef }));
        addOlderEvent.run(eventRef, refundScope.householdId, refundScope.ownerId, refundRef, clientActionId, JSON.stringify(payload), '2026-10-01T00:00:00.000Z');
      }
    });
    addOlderHistory.immediate();
  } finally {
    testRuntime.db.close();
    testRuntime.close();
  }
  const afterFollowupBody = await afterFollowup.json();
  expect(afterFollowupBody).toMatchObject({ externalAction: 'none', accountLifecycleChanged: false });
  const afterFollowupReview = afterFollowupBody.reviews.find((entry) => entry.card.recordRef === accountRef);
  const persistedObligation = afterFollowupReview.systemObligations.find((item) => item.id === `refund:${refundRef}`);
  expect(persistedObligation).toMatchObject({ status: 'unknown', refundDetails: { unresolvedMinor: 2_000, relationship: 'closed' } });
  expect(persistedObligation.issuerFollowups).toHaveLength(2);
  expect(new Set(persistedObligation.issuerFollowups.map((event) => event.eventKind))).toEqual(new Set(['contact_attempted', 'followup_scheduled']));
  expect(persistedObligation.issuerFollowups.find((event) => event.eventKind === 'followup_scheduled')).toMatchObject({ eventDate: plannedFollowup.eventDate, ownerReported: true });
  const unchangedAccount = (await (await request.get(`/api/v1/wallet/records/${accountRef}`)).json()).record;
  expect(unchangedAccount.data).toMatchObject({ lifecycle: 'closed', productId: `Synthetic changed product ${testInfo.project.name}` });
  const staleEvidence = await request.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, {
    headers: { origin },
    data: { ...followupPayload, eventRef: randomUUID(), clientActionId: randomUUID(), sourceEvidenceRef: `artifact:${randomUUID()}` },
  });
  expect(staleEvidence.status()).toBe(422);
  const leakedSecret = await request.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, {
    headers: { origin }, data: { ...followupPayload, eventRef: randomUUID(), clientActionId: randomUUID(), summary: 'Issuer password is hunter2' },
  });
  expect(leakedSecret.status()).toBe(400);
  for (const summary of ['Issuer gave me a login code: 123456', 'Account: 1234567890']) {
    const privateDetail = await request.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, {
      headers: { origin }, data: { ...followupPayload, eventRef: randomUUID(), clientActionId: randomUUID(), summary },
    });
    expect(privateDetail.status()).toBe(400);
  }
  const unlinkedFollowup = await request.post(`/api/v1/wallet/closure/refunds/${randomUUID()}/followups`, { headers: { origin }, data: { ...followupPayload, eventRef: randomUUID(), clientActionId: randomUUID() } });
  expect(unlinkedFollowup.status()).toBe(404);
  const memberEmail = `refund-followup-${randomUUID()}@example.test`;
  const inviteResponse = await request.post('/api/v1/household/invites', { headers: { origin }, data: { email: memberEmail, role: 'member' } });
  expect(inviteResponse.status()).toBe(201);
  const invite = (await inviteResponse.json()).invitation;
  const member = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const signup = await member.post('/api/auth/sign-up/email', { headers: { origin, 'content-type': 'application/json' }, data: { inviteToken: invite.token, name: 'Synthetic Refund Follow-up Member', email: memberEmail, password: 'Synthetic-Refund-Followup-001!' } });
    expect(signup.status()).toBe(200);
    const memberAttempt = await member.post(`/api/v1/wallet/closure/refunds/${refundRef}/followups`, { headers: { origin }, data: { ...followupPayload, eventRef: randomUUID(), clientActionId: randomUUID() } });
    expect(memberAttempt.status()).toBe(403);
    expect((await member.get(`/api/v1/wallet/closure/refunds/${refundRef}/followups`)).status()).toBe(403);
    expect((await member.get('/api/v1/wallet/closure')).status()).toBe(403);
  } finally { await member.dispose(); }
  await refundObligation.evaluate((element) => {
    const top = window.scrollY + element.getBoundingClientRect().top;
    window.scrollTo({ top: Math.max(0, top - 72), behavior: 'instant' });
  });
  if (testInfo.project.name.includes('mobile')) {
    await refundObligation.locator('.issuer-followup-boundary').evaluate((boundary) => {
      const navigation = document.querySelector('.mobile-nav');
      if (!navigation) throw new Error('Mobile navigation is missing');
      const clearance = boundary.getBoundingClientRect().bottom - navigation.getBoundingClientRect().top + 8;
      if (clearance > 0) window.scrollBy({ top: clearance, behavior: 'instant' });
    });
    const boundaryClearsNavigation = await refundObligation.locator('.issuer-followup-boundary').evaluate((boundary) => {
      const navigation = document.querySelector('.mobile-nav');
      return Boolean(navigation && boundary.getBoundingClientRect().bottom <= navigation.getBoundingClientRect().top);
    });
    expect(boundaryClearsNavigation).toBe(true);
  }
  await page.screenshot({ path: `evidence/screens/pr139-closed-card-followup-${testInfo.project.name}.png` });
  await expect(page.getByTestId('closure-readiness-blocker-list')).not.toContainText('refund');
  if (testInfo.project.name.startsWith('chromium')) {
    await expect(refundObligation).toHaveScreenshot('pr139-closed-card-refund-followup.png', { animations: 'disabled' });
  }
  if (testInfo.project.name.includes('mobile')) {
    await page.getByRole('heading', { name: 'Current readiness' }).evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await mkdir('evidence/screens', { recursive: true });
  await page.screenshot({ path: `evidence/screens/cx013-closed-card-refund-${testInfo.project.name}.png` });
  const longHistoryResponse = await request.get('/api/v1/wallet/closure');
  const longHistoryBody = await longHistoryResponse.json();
  const longHistoryObligation = longHistoryBody.reviews.find((entry) => entry.card.recordRef === accountRef)
    .systemObligations.find((item) => item.id === `refund:${refundRef}`);
  expect(longHistoryObligation.issuerFollowups).toHaveLength(10);
  expect(longHistoryObligation).toMatchObject({ issuerFollowupTotal: 53, issuerFollowupHasOlder: true });
  const historyFirstPage = await request.get(`/api/v1/wallet/closure/refunds/${refundRef}/followups`);
  expect(historyFirstPage.status()).toBe(200);
  const historyFirstBody = await historyFirstPage.json();
  expect(historyFirstBody).toMatchObject({ total: 53, hasOlder: true, sourceCoverage: 'unknown' });
  expect(historyFirstBody.events).toHaveLength(20);
  expect(historyFirstBody.nextBefore).toBe(historyFirstBody.events.at(-1).eventRef);
  const historySecondPage = await request.get(`/api/v1/wallet/closure/refunds/${refundRef}/followups?before=${historyFirstBody.nextBefore}`);
  expect(historySecondPage.status()).toBe(200);
  const historySecondBody = await historySecondPage.json();
  expect(historySecondBody.events).toHaveLength(20);
  expect(historySecondBody.events.some((item) => historyFirstBody.events.some((first) => first.eventRef === item.eventRef))).toBe(false);
  expect((await request.get(`/api/v1/wallet/closure/refunds/${refundRef}/followups?before=not-a-cursor`)).status()).toBe(400);
  await activateControl(page, page.getByRole('button', { name: 'Refresh' }), testInfo.project.name);
  await expect(refundObligation.locator('summary')).toContainText('Issuer follow-up · 10 of 53 entries');
  await expect(refundObligation.locator('.issuer-refund-followup-list > li')).toHaveCount(10);
  await page.screenshot({ path: `evidence/screens/pr139-long-history-${testInfo.project.name}.png` });
  for (const expectedVisible of [30, 50, 53]) {
    await activateControl(page, refundObligation.getByRole('button', { name: /Load earlier updates/ }), testInfo.project.name);
    await expect(refundObligation.locator('.issuer-refund-followup-list > li')).toHaveCount(expectedVisible);
  }
  await expect(refundObligation.locator('summary')).toContainText('Issuer follow-up · 53 of 53 entries');
  await expect(refundObligation.getByRole('button', { name: /Load earlier updates/ })).toHaveCount(0);
  const pagedRefs = await refundObligation.locator('.issuer-refund-followup-list > li').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-event-ref')));
  expect(new Set(pagedRefs).size).toBe(53);
  await followupSummary.evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.screenshot({ path: `evidence/screens/pr139-long-history-loaded-${testInfo.project.name}.png` });
  await activateControl(page, refundObligation.getByRole('button', { name: 'Add update' }), testInfo.project.name);
  await expect(refundObligation.locator('form.issuer-refund-followup-form')).toBeVisible();
  const editor = refundObligation.locator('form.issuer-refund-followup-form');
  await editor.evaluate((element) => {
    const top = window.scrollY + element.getBoundingClientRect().top;
    window.scrollTo({ top: Math.max(0, top - 72), behavior: 'instant' });
  });
  await expect(editor.getByLabel('Update')).toHaveValue('contact_attempted');
  await expect(editor.getByLabel('Channel')).toHaveValue('phone');
  await expect(editor.getByLabel(/Issuer case reference/)).toHaveValue('');
  await expect(editor.getByLabel('Short note')).toHaveValue('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: `evidence/screens/pr139-add-followup-${testInfo.project.name}.png` });
  if (testInfo.project.name.startsWith('chromium')) {
    await expect(editor).toHaveScreenshot('pr139-followup-editor.png', { animations: 'disabled' });
  }
  await editor.getByLabel('Update').selectOption('followup_scheduled');
  await expect(editor).toContainText('A planned date is a note only; Family OS will not remind you.');
  await expect(refundObligation.getByText('Follow-up saved privately.')).toHaveCount(0);
});
