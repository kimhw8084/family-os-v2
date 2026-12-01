import { defineConfig } from "@playwright/test";
import baseConfig from "./playwright.config";

export default defineConfig({
  ...baseConfig,
  testDir: "./tests/local-e2e",
  outputDir: "evidence/playwright-results/local-scanner",
  reporter: [["list"], ["html", { outputFolder: "evidence/playwright-report/local-scanner", open: "never" }]],
});
