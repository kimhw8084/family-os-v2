import { expect, test, type APIRequestContext, type Playwright } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const testDirectory = process.env.FAMILY_OS_E2E_DATA_DIR!;
const ownerEmail = "owner@familyos.test";
const ownerPassword = "Synthetic-Local-Only-Password-001!";

async function emptyApiContext(playwright: Playwright): Promise<APIRequestContext> {
  return playwright.request.newContext({
    baseURL: origin,
    storageState: { cookies: [], origins: [] },
  });
}

test("PL003, PL010: private pages redirect unauthenticated requests to sign-in", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/wallet/benefits`);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  } finally { await context.close(); }
});

test("PL001: first-owner setup is private, understandable, and rejects a wrong bootstrap token", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/setup`);
    await expect(page.getByRole("heading", { name: "Create your household" })).toBeVisible();
    await expect(page.getByText(/one-time bootstrap token stored on the private host/i)).toBeVisible();
    const token = page.getByLabel("One-time bootstrap token");
    const password = page.getByLabel("Password");
    await expect(token).toBeVisible();
    await expect(page.getByLabel("Household name")).toBeVisible();
    await expect(page.getByLabel("Your name")).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    expect(await token.getAttribute("type")).toBe("password");
    expect(await token.getAttribute("autocomplete")).toBe("one-time-code");
    expect(await password.getAttribute("type")).toBe("password");
    await expect(page.getByText(/financial and retailer passwords are never requested/i)).toBeVisible();

    const screenshotDirectory = resolve("evidence/screens");
    await mkdir(screenshotDirectory, { recursive: true });
    await page.screenshot({ path: join(screenshotDirectory, `pl001-first-owner-setup-${testInfo.project.name}.png`), fullPage: true });

    await token.fill("invalid-synthetic-bootstrap-token-0000000000000000000000");
    await page.getByLabel("Household name").fill("Synthetic Setup Test");
    await page.getByLabel("Your name").fill("Synthetic Owner");
    await page.getByLabel("Email").fill("first-owner@example.test");
    await password.fill("Synthetic-Only-Password-001!");
    const rejectedRequest = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/v1/bootstrap" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create your household" }).click();
    expect((await rejectedRequest).status()).toBe(403);
    await expect(page.locator("p.auth-error[role='alert']")).toHaveText("The bootstrap token is invalid.");
    await expect(page).toHaveURL(`${origin}/setup`);
    expect(await context.cookies(origin)).toEqual([]);
  } finally { await context.close(); }
});

test("PL001, PL003: first-owner bootstrap creates a persistent owner-scoped household session", async ({ request }) => {
  const response = await request.get("/api/v1/session");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    selectedHousehold: { displayName: "Synthetic Home", role: "owner" },
    households: [{ displayName: "Synthetic Home", role: "owner" }],
    selectionRequired: false,
  });
});

test("PL003, PL010: sign-in sets an HttpOnly session cookie without returning a session token", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/login`);
    await page.getByLabel("Email").fill(ownerEmail);
    await page.getByLabel("Password").fill(ownerPassword);
    if (testInfo.project.name.startsWith("webkit")) await page.getByLabel("Password").press("Enter");
    else await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(`${origin}/`);
    await expect(page.getByRole("heading", { name: "Household overview" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Signed in as Synthetic Owner · Synthetic Home" })).toBeVisible();
    const cookies = await context.cookies(origin);
    const sessionCookie = cookies.find((cookie) => cookie.name === "family-os.session_token");
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Strict");
    expect(await page.evaluate(() => document.cookie)).not.toContain("session_token");
    const sessionResponse = await page.request.get(`${origin}/api/auth/get-session`);
    expect(await sessionResponse.json()).toEqual({ authenticated: true });
    const signOutStatus = await page.evaluate(async () => (await fetch("/api/auth/sign-out", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}",
    })).status);
    expect(signOutStatus).toBe(200);
    await page.goto(`${origin}/`);
    await expect(page).toHaveURL(/\/login$/);
  } finally { await context.close(); }
});

test("PL002, PL010: invite email binding, one-time acceptance, and session scoping are enforced", async ({ playwright }, testInfo) => {
  const context = await emptyApiContext(playwright);
  try {
    const invitation = JSON.parse(await readFile(`${testDirectory}/invite.tokens.json`, "utf8"))[testInfo.project.name] as { email: string; token: string };
    const inviteToken = invitation.token;
    const rejected = await context.post("/api/auth/sign-up/email", {
      headers: { origin, "content-type": "application/json" },
      data: { inviteToken, name: "Wrong Recipient", email: "wrong@familyos.test", password: "Synthetic-Other-Password-001!" },
    });
    expect(rejected.status()).toBe(400);
    expect(rejected.headers()["set-cookie"]).toBeUndefined();

    const accepted = await context.post("/api/auth/sign-up/email", {
      headers: { origin, "content-type": "application/json" },
      data: { inviteToken, name: "Synthetic Member", email: invitation.email, password: "Synthetic-Member-Password-001!" },
    });
    expect(accepted.status()).toBe(200);
    const body = await accepted.json();
    expect(JSON.stringify(body)).not.toMatch(/session_token|"token"/i);
    const cookieHeader = accepted.headers()["set-cookie"];
    expect(cookieHeader).toContain("HttpOnly");
    const selected = await context.get("/api/v1/session");
    expect(await selected.json()).toMatchObject({ selectedHousehold: { displayName: "Synthetic Home", role: "member" } });
  } finally { await context.dispose(); }
});

test("PL002, PL003: signup cannot be used as an open registration endpoint", async ({ playwright }) => {
  const context = await emptyApiContext(playwright);
  try {
    const response = await context.post("/api/auth/sign-up/email", {
      headers: { origin, "content-type": "application/json" },
      data: { name: "Uninvited", email: "uninvited@familyos.test", password: "Synthetic-Uninvited-Password-001!" },
    });
    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_invitation" });
    expect(response.headers()["set-cookie"]).toBeUndefined();
  } finally { await context.dispose(); }
});

test("PL010: unsafe auth and household writes reject cross-origin requests", async ({ request }) => {
  const auth = await request.post("/api/auth/sign-in/email", {
    headers: { origin: "https://attacker.invalid", "content-type": "application/json" },
    data: { email: ownerEmail, password: ownerPassword },
  });
  expect(auth.status()).toBe(403);
  const scope = await request.post("/api/v1/session", {
    headers: { origin: "https://attacker.invalid", "content-type": "application/json" },
    data: { householdId: "other-household" },
  });
  expect(scope.status()).toBe(403);
});

test("PL010: oversized household selection bodies are rejected before JSON parsing", async ({ request }) => {
  const response = await request.post("/api/v1/session", {
    headers: { origin, "content-type": "application/json" },
    data: JSON.stringify({ householdId: "x".repeat(8192) }),
  });
  expect(response.status()).toBe(413);
  expect(await response.json()).toEqual({ error: "request_too_large" });
});

test("PL001: a one-time bootstrap token cannot initialize an already configured household", async ({ request }) => {
  const token = (await readFile(`${testDirectory}/bootstrap.token`, "utf8")).trim();
  const response = await request.post("/api/v1/bootstrap", {
    headers: { origin, "content-type": "application/json" },
    data: { bootstrapToken: token, name: "Second Owner", email: "second@familyos.test", password: "Synthetic-Second-Password-001!", householdName: "Second Home" },
  });
  expect(response.status()).toBe(409);
  expect(await response.json()).toEqual({ error: "already_initialized" });
});
