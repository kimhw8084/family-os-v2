import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { activateControl } from "../helpers/activate-control.ts";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

function ownerApplication(recordRef: string, appliedOn: string | null, issuerId = "synthetic-issuer") {
  return {
    recordRef,
    clientActionId: randomUUID(),
    data: {
      issuerId,
      productFamilyId: "synthetic-travel-family",
      applicantRole: "primary",
      status: "approved",
      appliedOn,
      sourceLabel: "Synthetic owner ledger",
      sourceEvidenceRef: "https://issuer.example/synthetic-history",
      sourceAsOf: "2026-11-20",
    },
  };
}

function velocityAssessment(recordRef: string, issuerId = "synthetic-issuer", overrides: Record<string, unknown> = {}) {
  return {
    recordRef,
    clientActionId: randomUUID(),
    asOf: "2026-11-27",
    rule: {
      issuerId,
      windowMonths: 24,
      maximumApplications: 1,
      countsStatuses: ["approved", "pending"],
      includeWindowStart: true,
      includedApplicantRoles: ["primary"],
      sourceLabel: "Synthetic issuer velocity rule",
      sourceEvidenceRef: "https://issuer.example/synthetic-velocity-rule",
      sourceAsOf: "2026-11-20",
      effectiveFrom: "2025-01-01",
      effectiveTo: null,
      ownerConfirmedRule: true,
    },
    coverage: {
      startsOn: "2024-11-27",
      endsOn: "2026-11-27",
      sourceLabel: "Owner-reviewed synthetic history",
      ownerConfirmedComplete: true,
    },
    ...overrides,
  };
}

test("W-T-R006/R036/R047/R063/R168/R418/R442/R444/R587: private sourced velocity review and owner-only renewal review", async ({ page, request, playwright }, testInfo) => {
  const cardRef = randomUUID();
  const applicationRef = randomUUID();
  const issuerId = `synthetic-${testInfo.project.name}`;
  const cardTitle = `Synthetic renewal account ${testInfo.project.name}`;
  const cardCreate = await request.post("/api/v1/wallet/records", {
    headers: { origin },
    data: {
      recordRef: cardRef,
      clientActionId: randomUUID(),
      recordType: "card_account",
      data: { id: cardRef, issuerId, productId: cardTitle, lifecycle: "active" },
    },
  });
  expect(cardCreate.status()).toBe(201);

  const appCreate = await request.post("/api/v1/wallet/eligibility/applications", {
    headers: { origin },
    data: ownerApplication(applicationRef, "2024-11-27", issuerId),
  });
  expect(appCreate.status()).toBe(201);
  expect(await appCreate.json()).toMatchObject({ application: { recordRef: applicationRef, data: { memberId: expect.any(String), entryBasis: "owner_entered" } }, liveSource: "not_connected" });

  const spoofedApplication = ownerApplication(randomUUID(), "2025-01-01", issuerId);
  const spoofedMember = await request.post("/api/v1/wallet/eligibility/applications", {
    headers: { origin },
    data: { ...spoofedApplication, data: { ...spoofedApplication.data, memberId: "99999999-9999-4999-8999-999999999999" } },
  });
  expect(spoofedMember.status()).toBe(400);

  const includedBoundary = await request.post("/api/v1/wallet/eligibility/evaluations", {
    headers: { origin }, data: velocityAssessment(randomUUID(), issuerId),
  });
  expect(includedBoundary.status()).toBe(201);
  expect(await includedBoundary.json()).toMatchObject({ assessment: { result: { status: "ineligible", countedApplications: 1, remainingSlots: 0 }, scope: "issuer_velocity_rule_only", ownerReviewRequired: true, externalApproval: "not_determined" }, liveIssuerSource: "not_connected" });

  const excludedBoundary = await request.post("/api/v1/wallet/eligibility/evaluations", {
    headers: { origin },
    data: velocityAssessment(randomUUID(), issuerId, { rule: { ...velocityAssessment(randomUUID(), issuerId).rule, includeWindowStart: false } }),
  });
  expect(excludedBoundary.status()).toBe(201);
  expect(await excludedBoundary.json()).toMatchObject({ assessment: { result: { status: "eligible", countedApplications: 0 } } });

  const incompleteCoverage = await request.post("/api/v1/wallet/eligibility/evaluations", {
    headers: { origin },
    data: velocityAssessment(randomUUID(), issuerId, { coverage: { startsOn: "2025-01-01", endsOn: "2026-11-27", sourceLabel: "Partial owner history", ownerConfirmedComplete: true } }),
  });
  expect(incompleteCoverage.status()).toBe(201);
  expect(await incompleteCoverage.json()).toMatchObject({ assessment: { result: { status: "unknown" } } });

  const annualFee = { status: "confirmed", minor: 9_500, currency: "USD", sourceLabel: "Synthetic statement", sourceEvidenceRef: "https://issuer.example/synthetic-statement", asOf: "2026-11-20", ownerConfirmed: true };
  const renewalReview = await request.post("/api/v1/wallet/renewals", {
    headers: { origin },
    data: {
      recordRef: randomUUID(), clientActionId: randomUUID(), accountRef: cardRef, asOf: "2026-11-27",
      annualFee,
      renewalDate: { status: "confirmed", value: "2026-12-15", sourceLabel: "Synthetic statement", sourceEvidenceRef: "https://issuer.example/synthetic-statement", asOf: "2026-11-20", ownerConfirmed: true },
      realizedValue: { status: "confirmed", minor: 12_238, currency: "USD", sourceLabel: "Synthetic owner-reviewed benefits", sourceEvidenceRef: "https://issuer.example/synthetic-benefits", asOf: "2026-11-20", ownerConfirmed: true, periodStart: "2025-11-27", periodEnd: "2026-11-27", ownerConfirmedAnnualPeriod: true },
      obligations: { status: "reviewed_clear", summary: "Synthetic manual review; no known open obligation.", sourceLabel: "Synthetic account review", sourceEvidenceRef: "https://issuer.example/synthetic-obligations", asOf: "2026-11-27", ownerConfirmed: true },
    },
  });
  expect(renewalReview.status()).toBe(201);
  const renewalBody = await renewalReview.json();
  expect(renewalBody.review).toMatchObject({ annualNetValue: { status: "confirmed", value: { minor: 2_738, currency: "USD" } }, reviewState: "ready_for_owner_review", ownerReviewRequired: true, automatedAction: "none", sourceCoverage: "owner_entered_only" });
  expect(renewalReview.headers()["cache-control"]).toContain("no-store");

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/wallet/eligibility")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/wallet/renewals")).status()).toBe(401);
    expect((await anonymous.post("/api/v1/wallet/eligibility/applications", {
      headers: { origin, "content-type": "application/json" }, data: ownerApplication(randomUUID(), "2025-01-01", issuerId),
    })).status()).toBe(401);
    expect((await anonymous.post("/api/v1/wallet/renewals", {
      headers: { origin, "content-type": "application/json" }, data: { recordRef: randomUUID(), clientActionId: randomUUID() },
    })).status()).toBe(401);
    const crossOrigin = await request.post("/api/v1/wallet/renewals", {
      headers: { origin: "https://attacker.invalid" }, data: { recordRef: randomUUID(), clientActionId: randomUUID() },
    });
    expect(crossOrigin.status()).toBe(403);
  } finally { await anonymous.dispose(); }

  const memberEmail = `eligibility-${randomUUID()}@example.test`;
  const inviteResponse = await request.post("/api/v1/household/invites", {
    headers: { origin }, data: { email: memberEmail, role: "member" },
  });
  expect(inviteResponse.status()).toBe(201);
  const invite = (await inviteResponse.json()).invitation as { token: string };
  const member = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    const signup = await member.post("/api/auth/sign-up/email", {
      headers: { origin, "content-type": "application/json" },
      data: { inviteToken: invite.token, name: "Synthetic Wallet Member", email: memberEmail, password: "Synthetic-Wallet-Member-001!" },
    });
    expect(signup.status()).toBe(200);
    const privateEligibility = await member.get("/api/v1/wallet/eligibility");
    expect(privateEligibility.status()).toBe(200);
    expect(await privateEligibility.json()).toMatchObject({ applications: [], assessments: [], liveIssuerSource: "not_connected" });
    expect((await member.get(`/api/v1/wallet/records/${applicationRef}`)).status()).toBe(404);
    expect((await member.get("/api/v1/wallet/renewals")).status()).toBe(200);
    const foreignReview = await member.post("/api/v1/wallet/renewals", {
      headers: { origin },
      data: {
        recordRef: randomUUID(), clientActionId: randomUUID(), accountRef: cardRef, asOf: "2026-11-27",
        annualFee, renewalDate: { status: "unknown", value: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false },
        realizedValue: { status: "unknown", minor: null, currency: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false },
        obligations: { status: "not_reviewed", summary: null, sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false },
      },
    });
    expect(foreignReview.status()).toBe(404);
  } finally { await member.dispose(); }

  await page.goto("/wallet/eligibility");
  await expect(page.getByRole("heading", { name: "Eligibility review" })).toBeVisible();
  await expect(page.getByText(`${issuerId} · 2026-11-27`, { exact: true }).first()).toBeVisible();
  await expect(page.getByText("ineligible", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: `evidence/screens/wallet-eligibility-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });

  await page.goto("/wallet/renewals");
  await expect(page.getByRole("heading", { name: "Renewal review", exact: true })).toBeVisible();
  const form = page.locator("form.wallet-form");
  const evidenceSections = form.locator("details.renewal-evidence-section");
  await expect(evidenceSections).toHaveCount(4);
  expect(await form.locator("form").count()).toBe(0, "renewal evidence groups are not nested forms");
  for (let index = 0; index < 4; index += 1) {
    const section = evidenceSections.nth(index);
    await expect(section).not.toHaveAttribute("open", "");
    expect(await section.evaluate((element) => getComputedStyle(element).borderRadius)).toBe("0px");
    const summaryHeight = await section.evaluate((element) => element.querySelector("summary")?.getBoundingClientRect().height ?? 0);
    expect(summaryHeight).toBeGreaterThanOrEqual(44);
  }
  if (testInfo.project.name.endsWith("mobile")) {
    const annualFee = evidenceSections.nth(0);
    await activateControl(page, annualFee.locator("summary"), testInfo.project.name);
    const amountInput = form.getByLabel("Exact fee");
    const amount = await amountInput.boundingBox();
    const container = await annualFee.boundingBox();
    expect(amount).not.toBeNull();
    expect(container).not.toBeNull();
    expect(amount!.width).toBeGreaterThan(container!.width * 0.85);
    await activateControl(page, annualFee.locator("summary"), testInfo.project.name);
  }
  await expect(form.getByLabel("Exact fee")).toBeHidden();
  await activateControl(page, evidenceSections.nth(0).locator("summary"), testInfo.project.name);
  await expect(evidenceSections.nth(0)).toHaveAttribute("open", "");
  await expect(form.getByLabel("Exact fee")).toBeVisible();
  await activateControl(page, evidenceSections.nth(0).locator("summary"), testInfo.project.name);
  await activateControl(page, evidenceSections.nth(2).locator("summary"), testInfo.project.name);
  await expect(form.getByLabel("Actual value realized")).toBeVisible();
  await activateControl(page, evidenceSections.nth(2).locator("summary"), testInfo.project.name);
  await form.locator('[name="accountRef"]').selectOption(cardRef);
  await form.locator('[name="reviewAsOf"]').fill("2026-11-27");
  const saveReview = page.getByRole("button", { name: "Save renewal review" });
  if (testInfo.project.name.endsWith("mobile")) {
    const saveAction = await saveReview.boundingBox();
    const formBounds = await form.boundingBox();
    expect(saveAction).not.toBeNull();
    expect(formBounds).not.toBeNull();
    expect(saveAction!.height).toBeGreaterThanOrEqual(44);
    expect(saveAction!.width).toBeGreaterThan(formBounds!.width * 0.85);
  }
  await expect(saveReview).toHaveScreenshot("renewal-save-action.png", { animations: "disabled", caret: "hide", scale: "css" });
  if (testInfo.project.name.startsWith("webkit")) await saveReview.press("Enter"); else await saveReview.click();
  await expect(page.getByRole("status")).toContainText("Renewal review saved privately");
  const incompleteReview = page.locator(".order-card").filter({ hasText: "incomplete" });
  await expect(incompleteReview.first()).toContainText("Unknown");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: `evidence/screens/wallet-renewals-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
});
