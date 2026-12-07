import { defineConfig, devices } from "@playwright/test";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const baseURL = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const testDataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR || path.join(realpathSync(tmpdir()), "family-os-v2-playwright");
const storageStatePath = process.env.FAMILY_OS_E2E_STORAGE_STATE || path.join(testDataDirectory, "storage-state.json");
const testSecret = process.env.FAMILY_OS_AUTH_SECRET || "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const artifactTag = (process.env.FAMILY_OS_E2E_ARTIFACT_TAG || "default").replace(/[^a-z0-9_-]/gi, "_");
const scannerPath = process.env.FAMILY_OS_CLAMSCAN_PATH?.trim() || path.join(testDataDirectory, "missing-test-scanner");
const useProductionBuild = process.env.FAMILY_OS_E2E_USE_PRODUCTION === "1";
const syntheticGoogleOAuth = process.env.FAMILY_OS_E2E_SYNTHETIC_GOOGLE_OAUTH === "1";

process.env.FAMILY_OS_DATA_DIR = testDataDirectory;
process.env.FAMILY_OS_ORIGIN = baseURL;
process.env.FAMILY_OS_AUTH_SECRET = testSecret;
process.env.FAMILY_OS_E2E_DATA_DIR = testDataDirectory;
process.env.FAMILY_OS_E2E_STORAGE_STATE = storageStatePath;

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.mjs",
  // Each spec file owns one isolated encrypted synthetic database. Keep tests
  // inside that file sequential so mutations cannot race or inherit state.
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: `evidence/playwright-report/${artifactTag}`, open: "never" }]],
  outputDir: `evidence/playwright-results/${artifactTag}`,
  use: {
    baseURL,
    storageState: storageStatePath,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "chromium-desktop", use: { ...devices["Desktop Chrome"], browserName: "chromium" } },
    { name: "webkit-desktop", use: { ...devices["Desktop Safari"], browserName: "webkit" } },
    { name: "chromium-mobile", use: { ...devices["iPhone 13"], browserName: "chromium" } },
    { name: "webkit-mobile", use: { ...devices["iPhone 13"], browserName: "webkit" } },
  ],
  webServer: {
    command: useProductionBuild
      ? `node tools/start-e2e-production.mjs ${new URL(baseURL).port}`
      : `npm run dev -- --hostname 127.0.0.1 --port ${new URL(baseURL).port}`,
    env: {
      FAMILY_OS_DATA_DIR: testDataDirectory,
      FAMILY_OS_ORIGIN: baseURL,
      FAMILY_OS_AUTH_SECRET: testSecret,
      FAMILY_OS_KEY_DIRECTORY: path.join(testDataDirectory, 'key-ring'),
      FAMILY_OS_ACTIVE_KEY_ID: 'e2e-v1',
      FAMILY_OS_DATABASE_KEY_ID: 'e2e-db-v1',
      FAMILY_OS_KEY_IDS: 'e2e-v1,e2e-db-v1',
      FAMILY_OS_CLAMSCAN_PATH: scannerPath,
      FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID: syntheticGoogleOAuth ? 'familyos-local-test.apps.googleusercontent.com' : process.env.FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID || '',
      FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET: syntheticGoogleOAuth ? 'not-a-real-provider-secret-for-tests' : process.env.FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET || '',
      FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI: syntheticGoogleOAuth
        ? `${baseURL}/api/connectors/google-gmail/callback`
        : process.env.FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI || '',
      FAMILY_OS_MICROSOFT_OAUTH_CLIENT_ID: '',
      FAMILY_OS_MICROSOFT_OAUTH_CLIENT_SECRET: '',
      FAMILY_OS_MICROSOFT_OAUTH_REDIRECT_URI: '',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    url: new URL("/login", baseURL).toString(),
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
