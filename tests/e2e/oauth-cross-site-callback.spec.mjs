import { expect, test } from "@playwright/test";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

test("Gmail OAuth callback survives a real cross-site redirect only with its session and one-time Lax state", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto(`${origin}/login`);
  await page.getByLabel("Email").fill("owner@familyos.test");
  await page.getByLabel("Password").fill("Synthetic-Local-Only-Password-001!");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${origin}/`);

  const statusResponse = await page.request.get(`${origin}/api/v1/connectors/google-gmail`);
  expect(statusResponse.status()).toBe(200);
  const status = await statusResponse.json();
  expect(status.configured).toBe(true);

  const beginOAuth = async () => {
    const started = await page.evaluate(async (disclosureVersion) => {
      const response = await fetch("/api/v1/connectors/google-gmail", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true, disclosureVersion, query: "from:amazon.com" }),
      });
      return { status: response.status, body: await response.json() };
    }, status.disclosureVersion);
    expect(started.status).toBe(200);
    const state = new URL(started.body.authorizationUrl).searchParams.get("state");
    expect(state).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    const stateCookie = (await context.cookies(`${origin}/api/connectors/google-gmail/callback`))
      .find((cookie) => cookie.name === "family-os-gmail-oauth-state");
    expect(stateCookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    return state;
  };

  let callbackUrl = "";
  await page.route("https://accounts.google.com/**", (route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: `<script>location.replace(${JSON.stringify(callbackUrl)})</script>`,
  }));
  const returnFromProvider = async (state) => {
    callbackUrl = `${origin}/api/connectors/google-gmail/callback?state=${state}&error=access_denied`;
    await page.goto("https://accounts.google.com/o/oauth2/v2/auth");
  };

  const sessionCookie = (await context.cookies(origin)).find((cookie) => cookie.name === "family-os.session_token");
  expect(sessionCookie).toBeTruthy();
  const strictState = await beginOAuth();
  await context.addCookies([{
    name: sessionCookie.name,
    value: sessionCookie.value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: false,
    sameSite: "Strict",
  }]);
  await returnFromProvider(strictState);
  await expect(page).toHaveURL(`${origin}/login`);

  await context.addCookies([{
    name: sessionCookie.name,
    value: sessionCookie.value,
    domain: "127.0.0.1",
    path: "/",
    httpOnly: true,
    secure: false,
    sameSite: "Lax",
  }]);
  await page.goto(origin);
  await expect(page).toHaveURL(`${origin}/`);
  const laxState = await beginOAuth();
  await returnFromProvider(laxState);
  await expect(page).toHaveURL(`${origin}/integrations?gmail=not-connected`);

  await context.addCookies([{
    name: "family-os-gmail-oauth-state",
    value: laxState,
    domain: "127.0.0.1",
    path: "/api/connectors/google-gmail/callback",
    httpOnly: true,
    secure: false,
    sameSite: "Lax",
  }]);
  await returnFromProvider(laxState);
  await expect(page).toHaveURL(`${origin}/integrations?gmail=unavailable`);
});
