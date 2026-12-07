import { expect, test } from "@playwright/test";

// These API responses are route-intercepted below. Blocking the PWA service
// worker keeps WebKit from taking the later item fetch outside Playwright's
// page routing after the worker claims control.
test.use({ serviceWorkers: "block" });

const reviewRef = "7e47e965-6ac3-4695-ae13-9e694c23ad20";
const orderRef = "a590aa9b-9f9c-447f-b099-a1bbfd27e0b6";
const itemRef = "188185de-5265-46d2-8720-871c6094128a";

function fact<T>(value: T | null, status = value === null ? "unknown" : "unverified") {
  return { value, status, ...(value === null ? { reason: "synthetic_fact_not_supplied" } : {}) };
}

const review = {
  reviewRef,
  reviewState: "pending_review",
  orderCount: 1,
  itemCount: 1,
  automaticallyObservedOrderCount: 1,
  ownerConfirmationRequiredCount: 0,
  unknownFactCount: 4,
  staleFactCount: 0,
  importBatchId: "synthetic-batch-automatic-observation",
  sourceArtifactId: "synthetic-clean-mail-artifact",
  version: 1,
};

const order = {
  orderRef,
  version: 1,
  ordinal: 0,
  reviewState: "pending_review",
  automaticSourceKind: "gmail_amazon_order_confirmation_v1",
  automaticSourceObservedAt: "2026-12-01T12:00:00.000Z",
  ownerConfirmationRequired: false,
  observation: {
    sourceOrderId: fact("123-1234567-1234567"),
    merchantOrderId: fact("123-1234567-1234567"),
    orderDate: fact("2026-11-25"),
    orderTotalMinor: fact(1234),
    currency: fact("USD"),
    merchant: fact("Amazon.com"),
    sourceCoverage: fact(null),
  },
  sourceCount: 1,
  sourceEvidence: [{ artifactId: "synthetic-clean-mail-artifact", matchState: "primary", capturedAt: "2026-12-01T12:00:00.000Z" }],
  lifecycleObservations: [],
};

const item = {
  itemRef,
  version: 1,
  ordinal: 0,
  decisionState: "undecided",
  decidedAt: null,
  observation: {
    itemName: fact("Synthetic kettle"),
    amountMinor: fact(1234),
    currency: fact("USD"),
    deliveryDate: fact(null),
    returnDeadline: fact("2026-12-08"),
    returnEligibility: fact(null),
    sourceQuantity: fact(1),
    unitOrdinal: fact(1),
  },
  deadlineClaims: [],
  deliveryCandidates: [],
};

test("A1 observation: supported orders arrive without a redundant confirmation, while the owner controls item decisions", async ({ page }, testInfo) => {
  let decisionSaved = false;
  let itemRequestHandled = false;
  let selectedDecision = "undecided";
  await page.route("**/api/v1/purchases/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/purchases/reviews") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reviews: [review], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${reviewRef}`) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ review, orders: [order], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${reviewRef}/orders/${orderRef}/items`) {
      itemRequestHandled = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [{ ...item, decisionState: selectedDecision }], hasMore: false, nextCursor: null }) });
      return;
    }
    await route.continue();
  });
  await page.route(`**/api/v1/purchases/items/${itemRef}/decision`, async (route) => {
    decisionSaved = true;
    selectedDecision = "return";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      result: { itemRef, decisionState: "return", version: 2, returnIntentRef: "synthetic-return-intent" },
    }) });
  });

  await page.goto(`/orders?reviewRef=${reviewRef}`);
  const record = page.locator(`[data-review-ref="${reviewRef}"]`);
  await expect(record).toContainText("1 added automatically");
  await expect(record.getByRole("button", { name: "Close orders" })).toBeVisible();
  await expect(record.getByText("Automatically added · source facts unverified")).toBeVisible();
  await expect(record.getByRole("button", { name: "Confirm imported order" })).toHaveCount(0);
  await record.getByRole("button", { name: "Load item units" }).click();
  await expect.poll(() => itemRequestHandled).toBe(true);
  await expect(record.getByText("Synthetic kettle")).toBeVisible();
  await expect(record).toContainText("Return-by date: 2026-12-08");
  await expect(record).toContainText("eligibility: Unknown");
  await record.getByRole("button", { name: "Mark return" }).click();
  await expect.poll(() => decisionSaved).toBe(true);
  await expect(page.getByRole("status")).toContainText("Saved privately");
  await expect(record).toContainText("Current unit choice: return");
  await expect(record.getByRole("button", { name: "Set return" })).toBeVisible();

  const viewportWidth = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  expect(viewportWidth.document).toBeLessThanOrEqual(viewportWidth.viewport + 1);
  await page.screenshot({
    path: `evidence/screens/purchase-automatic-observation-${testInfo.project.name}.png`,
    fullPage: testInfo.project.name.endsWith("desktop"),
  });
});

test("A1 partial observation: missing amount and date stay explicit while item decisions remain usable", async ({ page }, testInfo) => {
  const partialReviewRef = "b7709783-546c-44d1-a6e0-1c90f7f30a37";
  const partialOrderRef = "729d9535-4f31-4984-8e36-a275efcc5761";
  const partialItemRef = "b41608a9-c2b2-4fe4-b437-1e1c004121e3";
  const partialReview = { ...review, reviewRef: partialReviewRef, itemCount: 2, unknownFactCount: 24 };
  const partialOrder = {
    ...order,
    orderRef: partialOrderRef,
    observation: {
      ...order.observation,
      orderDate: fact(null),
      orderTotalMinor: fact(null),
      currency: fact(null),
    },
  };
  const partialItems = [1, 2].map((unitOrdinal) => ({
    ...item,
    itemRef: `${partialItemRef.slice(0, -1)}${unitOrdinal}`,
    observation: {
      ...item.observation,
      itemName: fact("Synthetic storage bin"),
      amountMinor: fact(null),
      currency: fact(null),
      deliveryDate: fact(null),
      returnDeadline: fact(null),
      sourceQuantity: fact(2),
      unitOrdinal: fact(unitOrdinal),
    },
  }));
  const selectedDecisions = new Map<string, string>();
  let decisionSaved = false;
  await page.route("**/api/v1/purchases/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/purchases/reviews") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reviews: [partialReview], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${partialReviewRef}`) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ review: partialReview, orders: [partialOrder], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${partialReviewRef}/orders/${partialOrderRef}/items`) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: partialItems.map((row) => ({ ...row, decisionState: selectedDecisions.get(row.itemRef) ?? "undecided" })), hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/items/${partialItems[0].itemRef}/decision`) {
      const selectedDecision = String(route.request().postDataJSON().state);
      selectedDecisions.set(partialItems[0].itemRef, selectedDecision);
      decisionSaved = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { itemRef: partialItems[0].itemRef, decisionState: selectedDecision, version: 2 } }) });
      return;
    }
    await route.continue();
  });

  await page.goto(`/orders?reviewRef=${partialReviewRef}`);
  const record = page.locator(`[data-review-ref="${partialReviewRef}"]`);
  await expect(page.getByText("Exact order and item details are saved as unverified. Missing date or price stays unknown; conflicts need review.")).toBeVisible();
  await expect(record.getByRole("button", { name: "Confirm imported order" })).toHaveCount(0);
  await expect(record).toContainText("Merchant order 123-1234567-1234567");
  await expect(record).toContainText("Unknown");
  await record.getByRole("button", { name: "Load item units" }).click();
  await expect(record.getByText("Synthetic storage bin").first()).toBeVisible();
  await expect(record).toContainText("Unknown amount · delivered: Unknown");
  await expect(record).toContainText("Return-by date: Unknown · eligibility: Unknown");
  await expect(record.getByText("Unit 1 of 2")).toBeVisible();
  await record.getByRole("button", { name: "Mark keep" }).first().click();
  await expect.poll(() => decisionSaved).toBe(true);
  await expect(record.locator(".order-item").nth(0)).toContainText("Current unit choice: keep");
  await expect(record.locator(".order-item").nth(1)).toContainText("Current unit choice: undecided");

  const viewportWidth = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  expect(viewportWidth.document).toBeLessThanOrEqual(viewportWidth.viewport + 1);
  await page.screenshot({
    path: `evidence/screens/purchase-partial-automatic-observation-${testInfo.project.name}.png`,
    fullPage: testInfo.project.name.endsWith("desktop"),
  });
});

test("A1 exception queue: filters owner-confirmation work across the source-backed server queue", async ({ page }, testInfo) => {
  const exceptionRef = "c4e240ae-c70f-46c5-8a25-2c1d2be2b011";
  const exceptionReview = {
    ...review,
    reviewRef: exceptionRef,
    automaticallyObservedOrderCount: 0,
    ownerConfirmationRequiredCount: 1,
    unknownFactCount: 11,
  };
  const queues: string[] = [];
  await page.route("**/api/v1/purchases/reviews**", async (route) => {
    const url = new URL(route.request().url());
    const requestedQueue = url.searchParams.get("queue") ?? "all";
    queues.push(requestedQueue);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ reviews: requestedQueue === "exceptions" ? [exceptionReview] : [exceptionReview, review], queue: requestedQueue, hasMore: false, nextCursor: null }),
    });
  });

  await page.goto("/orders");
  await expect(page.locator(`[data-review-ref="${reviewRef}"]`)).toBeVisible();
  await expect(page.locator(`[data-review-ref="${exceptionRef}"]`)).toBeVisible();
  await page.getByRole("button", { name: "Needs attention" }).click();
  await expect.poll(() => queues.at(-1)).toBe("exceptions");
  await expect(page).toHaveURL(/queue=exceptions/);
  await expect(page.locator(`[data-review-ref="${exceptionRef}"]`)).toBeVisible();
  await expect(page.locator(`[data-review-ref="${reviewRef}"]`)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Needs attention" })).toHaveAttribute("aria-pressed", "true");

  const viewportWidth = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  expect(viewportWidth.document).toBeLessThanOrEqual(viewportWidth.viewport + 1);
  await page.screenshot({ path: `evidence/screens/purchase-exception-queue-${testInfo.project.name}.png`, fullPage: testInfo.project.name.endsWith("desktop") });

  await page.getByRole("button", { name: "All orders" }).click();
  await expect.poll(() => queues.at(-1)).toBe("all");
  await expect(page.locator(`[data-review-ref="${reviewRef}"]`)).toBeVisible();
  await expect(page.locator(`[data-review-ref="${exceptionRef}"]`)).toBeVisible();
  await page.screenshot({ path: `evidence/screens/purchase-all-review-queue-${testInfo.project.name}.png`, fullPage: testInfo.project.name.endsWith("desktop") });
});

test("A1 safety: rejected automatic orders remain readable but expose no item-decision controls", async ({ page }) => {
  const rejectedReview = { ...review, reviewState: "reviewed_with_rejections" };
  const rejectedOrder = { ...order, reviewState: "rejected" };
  await page.route("**/api/v1/purchases/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/purchases/reviews") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reviews: [rejectedReview], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${reviewRef}`) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ review: rejectedReview, orders: [rejectedOrder], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${reviewRef}/orders/${orderRef}/items`) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [item], hasMore: false, nextCursor: null }) });
      return;
    }
    await route.continue();
  });

  await page.goto(`/orders?reviewRef=${reviewRef}`);
  const record = page.locator(`[data-review-ref="${reviewRef}"]`);
  await expect(record.getByText("Rejected by owner · source facts unverified")).toBeVisible();
  await record.getByRole("button", { name: "Load item units" }).click();
  await expect(record.getByText("Synthetic kettle")).toBeVisible();
  await expect(record.getByRole("button", { name: /Mark (keep|return|exchange)|Set (keep|return|exchange)/ })).toHaveCount(0);
});

test("A1 exception: sparse confirmations remain reviewable without invented item choices", async ({ page }, testInfo) => {
  const sparseReviewRef = "c4e240ae-c70f-46c5-8a25-2c1d2be2b011";
  const sparseOrderRef = "8e6f5683-81db-4a13-8d46-86af595526a1";
  const sparseReview = {
    ...review,
    reviewRef: sparseReviewRef,
    orderCount: 1,
    itemCount: 0,
    automaticallyObservedOrderCount: 0,
    ownerConfirmationRequiredCount: 1,
    unknownFactCount: 11,
  };
  const sparseOrder = {
    ...order,
    orderRef: sparseOrderRef,
    automaticSourceKind: null,
    automaticSourceObservedAt: null,
    ownerConfirmationRequired: true,
    observation: {
      ...order.observation,
      sourceOrderId: fact(null),
      merchantOrderId: fact(null),
      orderDate: fact(null),
      orderTotalMinor: fact(null),
      currency: fact(null),
    },
  };
  let itemRequestHandled = false;
  await page.route("**/api/v1/purchases/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/purchases/reviews") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reviews: [sparseReview], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${sparseReviewRef}`) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ review: sparseReview, orders: [sparseOrder], hasMore: false, nextCursor: null }) });
      return;
    }
    if (url.pathname === `/api/v1/purchases/reviews/${sparseReviewRef}/orders/${sparseOrderRef}/items`) {
      itemRequestHandled = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [], hasMore: false, nextCursor: null }) });
      return;
    }
    await route.continue();
  });

  await page.goto(`/orders?reviewRef=${sparseReviewRef}`);
  const record = page.locator(`[data-review-ref="${sparseReviewRef}"]`);
  await expect(record).toContainText("1 order · 0 item units");
  await expect(record.getByRole("button", { name: "Confirm imported order" })).toBeVisible();
  await expect(record).toContainText("Merchant order Unknown");
  await record.getByRole("button", { name: "Load item units" }).click();
  await expect.poll(() => itemRequestHandled).toBe(true);
  await expect(record.getByTestId(`purchase-order-no-items-${sparseOrderRef}`)).toContainText("Keep/return choices remain unavailable");
  await expect(record.getByRole("button", { name: /Mark (keep|return|exchange)|Set (keep|return|exchange)/ })).toHaveCount(0);

  const viewportWidth = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
  expect(viewportWidth.document).toBeLessThanOrEqual(viewportWidth.viewport + 1);
  await page.screenshot({
    path: `evidence/screens/purchase-sparse-exception-${testInfo.project.name}.png`,
    fullPage: testInfo.project.name.endsWith("desktop"),
  });
});
