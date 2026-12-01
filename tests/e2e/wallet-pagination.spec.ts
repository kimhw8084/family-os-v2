import { activateControl } from "../helpers/activate-control.ts";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";


const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";

async function readAllCardPages(request: APIRequestContext) {
  const records: Array<{ recordRef: string; data: Record<string, unknown> }> = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ recordType: "card_account", limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const response = await request.get(`/api/v1/wallet/records?${query}`);
    expect(response.status()).toBe(200);
    const page = await response.json();
    records.push(...page.records);
    cursor = page.nextCursor;
  } while (cursor);
  return records;
}

test("W-T-G06: wallet account screen loads beyond the first private history page", async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  let firstCreatedProduct = "";
  for (let index = 0; index < 101; index += 1) {
    const productId = `Pagination fixture ${testInfo.project.name} ${index}`;
    const response = await request.post("/api/v1/wallet/records", {
      headers: { origin },
      data: {
        recordRef: randomUUID(),
        clientActionId: randomUUID(),
        recordType: "card_account",
        data: { issuerId: "synthetic-pagination", productId, lifecycle: "active" },
      },
    });
    expect(response.status()).toBe(201);
    if (index === 0) {
      firstCreatedProduct = productId;
      // Ensure keyset ordering is stable even if several writes share one clock millisecond.
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  const allRecords = await readAllCardPages(request);
  expect(allRecords.length).toBeGreaterThan(100);
  const targetIndex = allRecords.findIndex((record) => record.data.productId === firstCreatedProduct);
  expect(targetIndex).toBeGreaterThanOrEqual(100);
  expect((await request.get("/api/v1/wallet/records?recordType=card_account&limit=201")).status()).toBe(400);
  expect((await request.get("/api/v1/wallet/records?recordType=card_account&cursor=malformed")).status()).toBe(400);

  await page.goto("/wallet");
  const rows = page.locator(".wallet-card-row");
  await expect(rows).toHaveCount(100);
  const loadMore = page.getByRole("button", { name: "Load more card accounts" });
  await activateControl(page, loadMore, testInfo.project.name);
  await expect(page.getByText(firstCreatedProduct, { exact: true })).toBeVisible();
  await page.screenshot({ path: `evidence/screens/wallet-cards-pagination-${testInfo.project.name}.png` });
});
