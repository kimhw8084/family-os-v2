import { expect, test, type Playwright } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("PL002, PL006, PL010, PL013: owner creates and revokes a one-time email-bound invitation", async ({ page, request, playwright }) => {
  const email = `household-${randomUUID()}@example.test`;
  await page.goto("/household");
  await expect(page.getByRole("heading", { name: "Household and sharing" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Members and access roles" })).toBeVisible();
  await page.getByLabel("Intended email").fill(email);
  await page.getByLabel("Role").selectOption("read_only");
  await page.getByLabel("Intended email").press("Enter");
  await expect(page.getByRole("status")).toContainText("Invitation created");
  const code = page.locator(".invitation-code code");
  await expect(code).toBeVisible();
  const token = (await code.textContent())?.trim() ?? "";
  expect(token.length).toBeGreaterThanOrEqual(32);

  const householdResponse = await request.get("/api/v1/household");
  expect(householdResponse.status()).toBe(200);
  const householdBody = await householdResponse.json();
  const invitation = householdBody.invitations.find((item: { intendedEmail: string }) => item.intendedEmail === email);
  expect(invitation).toMatchObject({ intendedEmail: email, role: "read_only", acceptedAt: null, revokedAt: null });
  expect(JSON.stringify(householdBody)).not.toContain(token);

  const anonymous = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  try {
    expect((await anonymous.get("/api/v1/household")).status()).toBe(401);
    const crossOrigin = await anonymous.post("/api/v1/household/invites", {
      headers: { origin: "https://attacker.invalid", "content-type": "application/json" },
      data: { email: "attacker@example.test", role: "member" },
    });
    expect(crossOrigin.status()).toBe(403);
  } finally { await anonymous.dispose(); }

  const row = page.locator(".household-member").filter({ hasText: email });
  const revoke = row.getByRole("button", { name: "Revoke invite" });
  await revoke.focus();
  await revoke.press("Space");
  await expect(row).toContainText("Revoked");
  const replay = await request.post("/api/auth/sign-up/email", {
    headers: { origin, "content-type": "application/json" },
    data: { inviteToken: token, name: "Rejected Replay", email, password: "Synthetic-Replay-Password-001!" },
  });
  expect(replay.status()).toBe(400);
  expect(await replay.json()).toEqual({ error: "invalid_invitation" });
});

test("PL006, PL007, PL008, PL010: owner grants and revokes an explicit record scope for one active household member", async ({ page, request, playwright }, testInfo) => {
  const product = `Synthetic Share Card ${testInfo.project.name}`;
  await page.goto("/wallet");
  await page.getByLabel("Issuer").fill("Synthetic Bank");
  await page.getByLabel("Product").fill(product);
  const save = page.getByRole("button", { name: "Save private card" });
  if (testInfo.project.name.startsWith("webkit")) await save.press("Enter"); else await save.click();
  await expect(page.getByRole("status")).toContainText("saved privately as an owner assertion");
  const card = page.locator(".wallet-card-row").filter({ hasText: product });
  const cardReferenceText = await card.locator(".muted-small").textContent();
  const recordRef = cardReferenceText?.match(/Record ([0-9a-f-]{36})/)?.[1];
  expect(recordRef).toBeTruthy();

  const householdResponse = await request.get("/api/v1/household");
  expect(householdResponse.status()).toBe(200);
  const household = await householdResponse.json();
  const shareTarget = household.members.find((member: { name: string; role: string }) => member.name === `Synthetic Share Target ${testInfo.project.name}` && member.role === "member");
  expect(shareTarget).toBeTruthy();
  expect(household.recordShares.some((record: { entityRef: string }) => record.entityRef === recordRef)).toBe(true);

  await page.goto("/household");
  const record = page.locator(".record-share-card").filter({ hasText: recordRef! });
  await expect(record).toBeVisible();
  await record.locator('select[aria-label^="Member for"]').selectOption(shareTarget.membershipId);
  await record.locator('select[aria-label^="Permission for"]').selectOption("read_summary");
  await record.getByLabel("Approved summary label for wallet_record").fill("Travel account");
  const consent = record.getByLabel("I authorize this scope for the selected member.");
  await consent.focus();
  await consent.press("Space");
  const grant = record.getByRole("button", { name: "Grant selected scope" });
  if (testInfo.project.name.startsWith("webkit")) await grant.press("Enter"); else await grant.click();
  await expect(page.getByRole("status")).toContainText("The selected member now has the confirmed record scope.");
  await expect(record).toContainText(shareTarget.name);
  await expect(record).toContainText("read summary");

  const memberClient = await playwright.request.newContext({ baseURL: origin });
  try {
    const memberSignIn = await memberClient.post("/api/auth/sign-in/email", {
      headers: { origin, "content-type": "application/json" },
      data: { email: `share-${testInfo.project.name}@familyos.test`, password: "Synthetic-Share-Target-Password-001!" },
    });
    expect(memberSignIn.status()).toBe(200);
    const memberSession = await memberClient.get("/api/v1/session");
    expect(await memberSession.json()).toMatchObject({ selectedHousehold: { role: "member", displayName: "Synthetic Home" } });
    const memberHousehold = await memberClient.get("/api/v1/household");
    expect(memberHousehold.status()).toBe(200);
    expect((await memberHousehold.json()).members.some((member: { membershipId: string }) => member.membershipId === shareTarget.membershipId)).toBe(true);
    const safeSummary = await memberClient.get(`/api/v1/wallet/records/${encodeURIComponent(recordRef!)}?access=summary`);
    const safeSummaryBody = await safeSummary.json();
    expect(safeSummary.status(), JSON.stringify(safeSummaryBody)).toBe(200);
    expect(safeSummaryBody.record).toMatchObject({ access: "summary", summary: { label: "Travel account" } });
    const fullRecord = await memberClient.get(`/api/v1/wallet/records/${encodeURIComponent(recordRef!)}?access=full`);
    expect(fullRecord.status()).toBe(404);

    const revoke = record.getByRole("button", { name: "Revoke access" });
    if (testInfo.project.name.startsWith("webkit")) await revoke.press("Enter"); else await revoke.click();
    await expect(page.getByRole("status")).toContainText("access checks refreshed");
    await expect(record).toContainText("No active member grants");
    expect((await memberClient.get(`/api/v1/wallet/records/${encodeURIComponent(recordRef!)}?access=summary`)).status()).toBe(404);
  } finally { await memberClient.dispose(); }

  const directGrant = await request.post(`/api/v1/household/records/${encodeURIComponent(recordRef!)}/grants`, {
    headers: { origin, "content-type": "application/json" },
    data: { membershipId: shareTarget.membershipId, permission: "read_full", confirmed: false },
  });
  expect(directGrant.status()).toBe(400);
  expect(await directGrant.json()).toEqual({ error: "explicit_owner_confirmation_required" });
});
