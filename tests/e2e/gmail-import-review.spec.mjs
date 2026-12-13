import { activateControl } from "../helpers/activate-control.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { resolvePrincipal } from "../../packages/platform/authz/index.mjs";
import { openDatabase } from "../../packages/platform/db/index.mjs";
import { createPayloadCryptoFromEnvironment } from "../../packages/platform/runtime/payload-crypto.mjs";
import { createEncryptedArtifactStore } from "../../packages/platform/artifacts/index.mjs";
import { createGmailOAuthService, GMAIL_DISCLOSURE_VERSION, GMAIL_READONLY_SCOPE } from "../../packages/platform/connectors/gmail-oauth.mjs";
import { createMicrosoftGraphOAuthService, MICROSOFT_GRAPH_DISCLOSURE_VERSION } from "../../packages/platform/connectors/microsoft-graph-oauth.mjs";
import { createPurchaseRepository } from "../../packages/modules/purchases/repository.mjs";
import { normalizeAmazonGmailCandidate } from "../../packages/platform/importers/index.mjs";

const origin = process.env.FAMILY_OS_ORIGIN || "http://127.0.0.1:3100";
const renderingMode = process.env.FAMILY_OS_E2E_USE_PRODUCTION === "1" ? "production" : "development";
test.describe.configure({ mode: "serial" });

const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
const messageId = "synthetic-family-os-order-message-003";
const carrierMessageId = "synthetic-family-os-carrier-receipt-message-004";
const returnAuthorizationMessageId = "synthetic-family-os-return-authorization-message-005";
const deliveryOrderMessageId = "synthetic-family-os-delivery-order-message-006";
const lampDeliveryMessageId = "synthetic-family-os-lamp-delivery-message-007";
const cableDeliveryMessageId = "synthetic-family-os-cable-delivery-message-008";
const deliveryExceptionMessageId = "synthetic-family-os-delivery-exception-message-009";
const now = "2026-11-27T12:00:00.000Z";
let carrierReceiptImportBatchId = null;
const syntheticOutlookConnectorIds = [];
test.afterEach(async () => {
  for (const connectorId of syntheticOutlookConnectorIds.splice(0)) await revokeSyntheticOutlookSource(connectorId);
});

async function seedOwnerPrivatePreview() {
  if (!dataDirectory) throw new Error("The isolated Playwright data directory is required");
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const baseImport = () => db.prepare(`SELECT import_batch_id AS importBatchId FROM gmail_message_imports
      WHERE household_id = ? AND owner_id = ? AND source_message_id = ?`).get(principal.householdId, principal.userId, messageId);
    const existingBaseImport = baseImport();
    if (existingBaseImport) {
      carrierReceiptImportBatchId = db.prepare(`SELECT import_batch_id AS importBatchId FROM gmail_message_imports
        WHERE household_id = ? AND owner_id = ? AND source_message_id = ?`).get(principal.householdId, principal.userId, carrierMessageId)?.importBatchId ?? null;
      const returnAuthorizationImport = db.prepare(`SELECT import_batch_id FROM gmail_message_imports
        WHERE household_id = ? AND owner_id = ? AND source_message_id = ?`).get(principal.householdId, principal.userId, returnAuthorizationMessageId);
      const deliveryMessageCount = db.prepare(`SELECT COUNT(*) AS count FROM gmail_message_imports
        WHERE household_id = ? AND owner_id = ? AND source_message_id IN (?, ?, ?, ?)`)
        .get(principal.householdId, principal.userId, deliveryOrderMessageId, lampDeliveryMessageId, cableDeliveryMessageId, deliveryExceptionMessageId).count;
      if (!carrierReceiptImportBatchId || !returnAuthorizationImport || deliveryMessageCount !== 4) throw new Error("A synthetic lifecycle message is missing from the deterministic Gmail baseline");
      return existingBaseImport.importBatchId;
    }
    if (db.prepare("SELECT 1 AS found FROM gmail_message_imports WHERE household_id = ? AND owner_id = ? LIMIT 1").get(principal.householdId, principal.userId)) {
      throw new Error("The deterministic synthetic Gmail baseline message is missing");
    }

    const raw = Buffer.from([
      "From: orders@amazon.com",
      "To: household@example.test",
      "Message-ID: <synthetic-gmail-current-001@amazon.example>",
      "References: <broken..reference@amazon..example>",
      "Subject: Order confirmation 123-1234567-1234567",
      "Date: Wed, 25 Nov 2026 10:00:00 -0600",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Amazon.com order confirmation",
      "Order # 123-1234567-1234567",
      "Order Date: 2026-11-25",
      "Order Total: USD 31.78",
      "Item: Synthetic desk lamp",
      "Quantity: 2",
      "Sold by: Synthetic Home Goods",
      "Fulfilled by: Amazon",
      "Condition: New",
      "Line total: USD 20.00",
      "Delivered on: 2026-11-26",
      "Return by: 2026-12-04",
      "Item: Synthetic power cable",
      "Quantity: 1",
      "ASIN: B087654321",
      "Line total: USD 11.78",
      "Arriving by: 2026-11-30",
      "---------- Forwarded message ---------",
      "From: orders@amazon.example",
      "Subject: Original order confirmation",
      "Message-ID: <synthetic-gmail-original-001@amazon.example>",
    ].join("\r\n"), "utf8").toString("base64url");
    const carrierRaw = Buffer.from([
      "From: receipts@ups.com", "To: household@example.test", "Message-ID: <synthetic-ups-return-004@ups.example>",
      "Subject: UPS return drop-off receipt", "Date: Tue, 24 Nov 2026 14:03:12 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "",
      "Your return package was dropped off.", "Receipt timestamp: 2026-11-24T14:03:12-06:00",
      "Drop-off location: UPS Store #412", "Carrier: UPS", "Tracking number: 1Z999AA10123456784",
      "Order # 123-1234567-1234567",
    ].join("\r\n"), "utf8").toString("base64url");
    const returnAuthorizationRaw = Buffer.from([
      "From: returns@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-return-authorization-005@amazon.example>",
      "Subject: Amazon.com return authorized", "Date: Sat, 28 Nov 2026 10:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com Return authorized",
      "Return authorization date: 2026-11-28", "Return by: 2026-12-08", "Order # 123-1234567-1234567", "ASIN: B087654321",
    ].join("\r\n"), "utf8").toString("base64url");
    const deliveryOrderRaw = Buffer.from([
      "From: orders@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-delivery-order-006@amazon.example>",
      "Subject: Amazon.com order confirmation 456-1234567-1234567", "Date: Wed, 25 Nov 2026 10:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com order confirmation",
      "Order # 456-1234567-1234567", "Order Date: 2026-11-25", "Order Total: USD 31.78",
      "Item: Synthetic desk lamp", "Quantity: 1", "ASIN: B012345678", "Line total: USD 10.00",
      "Item: Synthetic power cable", "Quantity: 1", "ASIN: B087654321", "Line total: USD 11.78",
      "Item: Synthetic phone charger", "Quantity: 1", "Line total: USD 10.00",
    ].join("\r\n"), "utf8").toString("base64url");
    const lampDeliveryRaw = Buffer.from([
      "From: updates@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-lamp-delivery-007@amazon.example>",
      "Subject: Amazon.com delivered 456-1234567-1234567", "Date: Thu, 26 Nov 2026 11:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com",
      "Delivered on: 2026-11-26", "Order # 456-1234567-1234567", "ASIN: B012345678",
    ].join("\r\n"), "utf8").toString("base64url");
    const cableDeliveryRaw = Buffer.from([
      "From: updates@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-cable-delivery-008@amazon.example>",
      "Subject: Amazon.com delivered 456-1234567-1234567", "Date: Fri, 27 Nov 2026 11:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com",
      "Delivered on: 2026-11-27", "Order # 456-1234567-1234567", "ASIN: B087654321",
    ].join("\r\n"), "utf8").toString("base64url");
    const deliveryExceptionRaw = Buffer.from([
      "From: updates@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-delivery-exception-009@amazon.example>",
      "Subject: Amazon.com delivery exception 456-1234567-1234567", "Date: Sat, 28 Nov 2026 11:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com",
      "Delivery exception date: 2026-11-28", "Carrier: UPS", "Tracking number: 1Z-SYNTHETIC-0009",
      "Order # 456-1234567-1234567",
    ].join("\r\n"), "utf8").toString("base64url");
    const fetchImpl = async (input, init = {}) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = init.method ?? "GET";
      if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token" && method === "POST") {
        return Response.json({
          access_token: "synthetic-gmail-access-token-0001",
          refresh_token: "synthetic-gmail-refresh-token-0001",
          token_type: "Bearer",
          expires_in: 3600,
          scope: GMAIL_READONLY_SCOPE,
        });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/profile" && method === "GET") {
        return Response.json({ emailAddress: "synthetic-owner@example.test", historyId: "synthetic-history-001" });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages" && method === "GET") {
        return Response.json({ messages: [
          { id: messageId, threadId: "synthetic-thread-001" },
          { id: carrierMessageId, threadId: "synthetic-thread-004" },
          { id: returnAuthorizationMessageId, threadId: "synthetic-thread-005" },
          { id: deliveryOrderMessageId, threadId: "synthetic-thread-006" },
          { id: lampDeliveryMessageId, threadId: "synthetic-thread-007" },
          { id: cableDeliveryMessageId, threadId: "synthetic-thread-008" },
          { id: deliveryExceptionMessageId, threadId: "synthetic-thread-009" },
        ], resultSizeEstimate: 7 });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${messageId}`) && method === "GET") {
        return Response.json({ id: messageId, threadId: "synthetic-thread-001", internalDate: "1795622400000", sizeEstimate: Buffer.from(raw, "base64url").byteLength, raw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${carrierMessageId}`) && method === "GET") {
        return Response.json({ id: carrierMessageId, threadId: "synthetic-thread-004", internalDate: "1795536000000", sizeEstimate: Buffer.from(carrierRaw, "base64url").byteLength, raw: carrierRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${returnAuthorizationMessageId}`) && method === "GET") {
        return Response.json({ id: returnAuthorizationMessageId, threadId: "synthetic-thread-005", internalDate: "1795888800000", sizeEstimate: Buffer.from(returnAuthorizationRaw, "base64url").byteLength, raw: returnAuthorizationRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${deliveryOrderMessageId}`) && method === "GET") {
        return Response.json({ id: deliveryOrderMessageId, threadId: "synthetic-thread-006", internalDate: "1795622400000", sizeEstimate: Buffer.from(deliveryOrderRaw, "base64url").byteLength, raw: deliveryOrderRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${lampDeliveryMessageId}`) && method === "GET") {
        return Response.json({ id: lampDeliveryMessageId, threadId: "synthetic-thread-007", internalDate: "1795712400000", sizeEstimate: Buffer.from(lampDeliveryRaw, "base64url").byteLength, raw: lampDeliveryRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${cableDeliveryMessageId}`) && method === "GET") {
        return Response.json({ id: cableDeliveryMessageId, threadId: "synthetic-thread-008", internalDate: "1795798800000", sizeEstimate: Buffer.from(cableDeliveryRaw, "base64url").byteLength, raw: cableDeliveryRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${deliveryExceptionMessageId}`) && method === "GET") {
        return Response.json({ id: deliveryExceptionMessageId, threadId: "synthetic-thread-009", internalDate: "1795885200000", sizeEstimate: Buffer.from(deliveryExceptionRaw, "base64url").byteLength, raw: deliveryExceptionRaw });
      }
      throw new Error(`Unexpected synthetic Gmail request: ${method} ${url.origin}${url.pathname}`);
    };
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(dataDirectory, "artifacts"), cryptor: payloadCrypto.cryptor });
    const service = createGmailOAuthService(db, {
      clientConfig: {
        clientId: "synthetic-family-os.apps.googleusercontent.com",
        clientSecret: "synthetic-local-only-client-secret-001",
        redirectUri: `${origin}/api/connectors/google-gmail/callback`,
      },
      cryptor: payloadCrypto.cryptor,
      fetchImpl,
      artifactStore,
      scanArtifact: async (bytes) => ({
        engineId: "synthetic-e2e-scanner",
        engineVersion: "1.0",
        signatureVersion: "synthetic-fixture",
        verdict: bytes.length ? "clean" : "unknown",
        detailCode: bytes.length ? "no_detection" : "scanner_empty_input",
      }),
      expectedOrigin: origin,
    });
    const started = service.startConnect(principal, {
      confirmed: true,
      disclosureVersion: GMAIL_DISCLOSURE_VERSION,
      query: "from:orders@amazon.com OR from:receipts@ups.com",
      automaticEventObservations: true,
      now,
    });
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    if (!state) throw new Error("Synthetic OAuth state was not created");
    await service.handleCallback(principal, {
      state,
      stateCookieValue: started.csrfCookieValue,
      code: "synthetic-authorization-code-0001",
      now,
    });
    const poll = await service.pollOneConnectedAccount({ workerId: `gmail-e2e:${randomUUID()}`, maxMessages: 7, now });
    if (poll.state !== "completed" || poll.processed !== 7 || poll.coverage !== "unknown") {
      throw new Error("Synthetic Gmail poll did not create unknown-coverage order, return, and item delivery previews");
    }
    const seeded = baseImport();
    if (!seeded) throw new Error("The deterministic synthetic Gmail baseline import was not persisted");
    carrierReceiptImportBatchId = db.prepare(`SELECT import_batch_id AS importBatchId FROM gmail_message_imports
      WHERE household_id = ? AND owner_id = ? AND source_message_id = ?`).get(principal.householdId, principal.userId, carrierMessageId)?.importBatchId ?? null;
    const returnAuthorizationImport = db.prepare(`SELECT import_batch_id FROM gmail_message_imports
      WHERE household_id = ? AND owner_id = ? AND source_message_id = ?`).get(principal.householdId, principal.userId, returnAuthorizationMessageId);
    if (!carrierReceiptImportBatchId || !returnAuthorizationImport) throw new Error("Synthetic return evidence was not persisted");
    return seeded.importBatchId;
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function seedAutomaticEventOrderMatch(sourceMessageId = messageId) {
  if (!dataDirectory) throw new Error("The isolated Playwright data directory is required");
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const source = db.prepare(`SELECT m.import_batch_id, m.source_account_id, m.content_sha256,
        e.source_artifact_id, m.source_message_id
      FROM gmail_message_imports m JOIN gmail_automatic_event_observations e ON e.import_batch_id = m.import_batch_id
      WHERE m.household_id = ? AND m.owner_id = ? AND m.source_message_id = ? AND e.state = 'captured_unverified'
      ORDER BY m.created_at LIMIT 1`).get(principal.householdId, principal.userId, sourceMessageId);
    if (!source) throw new Error("The clean synthetic lifecycle event was not retained");
    const reader = createGmailOAuthService(db, { clientConfig: null, cryptor: payloadCrypto.cryptor });
    const preview = reader.readImportPreview(principal, source.import_batch_id).preview;
    const normalized = normalizeAmazonGmailCandidate(preview, {
      sourceId: source.source_account_id,
      evidenceId: source.source_artifact_id,
      contentSha256: source.content_sha256,
      capturedAt: now,
    });
    const purchaseRepository = createPurchaseRepository(db, payloadCrypto.cryptor);
    const existing = db.prepare('SELECT review_ref AS reviewRef FROM purchase_import_reviews WHERE import_batch_id = ?').get(source.import_batch_id);
    const review = existing ?? await purchaseRepository.createImportReview(principal, {
      importBatchId: source.import_batch_id,
      sourceArtifactId: source.source_artifact_id,
      normalizedObservations: normalized.normalizedObservations,
      orders: normalized.orders,
      now,
    });
    const order = db.prepare('SELECT order_ref AS orderRef FROM purchase_orders WHERE review_ref = ? ORDER BY ordinal LIMIT 1').get(review.reviewRef);
    if (!order) throw new Error("The synthetic order review did not create its expected exact-reference order");

    const deliveryOrder = sourceMessageId === deliveryOrderMessageId;
    const rawLines = deliveryOrder ? [
      "From: orders@amazon.com", "To: household@example.test",
      "Subject: Amazon.com order confirmation 456-1234567-1234567", "Date: Wed, 25 Nov 2026 10:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com order confirmation",
      "Order # 456-1234567-1234567", "Order Date: 2026-11-25", "Order Total: USD 31.78",
      "Item: Synthetic desk lamp", "Quantity: 1", "ASIN: B012345678", "Line total: USD 10.00",
      "Item: Synthetic power cable", "Quantity: 1", "ASIN: B087654321", "Line total: USD 11.78",
      "Item: Synthetic phone charger", "Quantity: 1", "Line total: USD 10.00",
    ] : [
      "From: orders@amazon.com", "To: household@example.test",
      "Subject: Order confirmation 123-1234567-1234567", "Date: Wed, 25 Nov 2026 10:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "",
      "Amazon.com order confirmation", "Order # 123-1234567-1234567", "Order Date: 2026-11-25",
      "Order Total: USD 31.78", "Item: Synthetic desk lamp", "Quantity: 2", "Line total: USD 20.00",
      "Delivered on: 2026-11-26", "Return by: 2026-12-04", "Item: Synthetic power cable",
      "Quantity: 1", "ASIN: B087654321", "Line total: USD 11.78", "Arriving by: 2026-11-30",
    ];
    const raw = Buffer.from(rawLines.join("\r\n"), "utf8");
    const encoded = raw.toString("base64url");
    const returnAuthorizationRaw = Buffer.from([
      "From: returns@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-return-authorization-005@amazon.example>",
      "Subject: Amazon.com return authorized", "Date: Sat, 28 Nov 2026 10:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com Return authorized",
      "Return authorization date: 2026-11-28", "Return by: 2026-12-08", "Order # 123-1234567-1234567", "ASIN: B087654321",
    ].join("\r\n"), "utf8");
    const returnAuthorizationEncoded = returnAuthorizationRaw.toString("base64url");
    const lampDeliveryRaw = Buffer.from([
      "From: updates@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-lamp-delivery-007@amazon.example>",
      "Subject: Amazon.com delivered 456-1234567-1234567", "Date: Thu, 26 Nov 2026 11:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com",
      "Delivered on: 2026-11-26", "Order # 456-1234567-1234567", "ASIN: B012345678",
    ].join("\r\n"), "utf8").toString("base64url");
    const cableDeliveryRaw = Buffer.from([
      "From: updates@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-cable-delivery-008@amazon.example>",
      "Subject: Amazon.com delivered 456-1234567-1234567", "Date: Fri, 27 Nov 2026 11:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com",
      "Delivered on: 2026-11-27", "Order # 456-1234567-1234567", "ASIN: B087654321",
    ].join("\r\n"), "utf8").toString("base64url");
    const deliveryExceptionRaw = Buffer.from([
      "From: updates@amazon.com", "To: household@example.test", "Message-ID: <synthetic-amazon-delivery-exception-009@amazon.example>",
      "Subject: Amazon.com delivery exception 456-1234567-1234567", "Date: Sat, 28 Nov 2026 11:00:00 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "", "Amazon.com",
      "Delivery exception date: 2026-11-28", "Carrier: UPS", "Tracking number: 1Z-SYNTHETIC-0009",
      "Order # 456-1234567-1234567",
    ].join("\r\n"), "utf8").toString("base64url");
    const fetchImpl = async (input, init = {}) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages" && (init.method ?? "GET") === "GET") {
        const messages = deliveryOrder ? [
          { id: source.source_message_id, threadId: "synthetic-thread-006" },
          { id: lampDeliveryMessageId, threadId: "synthetic-thread-007" },
          { id: cableDeliveryMessageId, threadId: "synthetic-thread-008" },
          { id: deliveryExceptionMessageId, threadId: "synthetic-thread-009" },
        ] : [
          { id: source.source_message_id, threadId: "synthetic-thread-001" },
          { id: returnAuthorizationMessageId, threadId: "synthetic-thread-005" },
        ];
        return Response.json({ messages, resultSizeEstimate: messages.length });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${source.source_message_id}`) && (init.method ?? "GET") === "GET") {
        return Response.json({ id: source.source_message_id, threadId: deliveryOrder ? "synthetic-thread-006" : "synthetic-thread-001", internalDate: "1795622400000", sizeEstimate: raw.byteLength, raw: encoded });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${returnAuthorizationMessageId}`) && (init.method ?? "GET") === "GET") {
        return Response.json({ id: returnAuthorizationMessageId, threadId: "synthetic-thread-005", internalDate: "1795888800000", sizeEstimate: returnAuthorizationRaw.byteLength, raw: returnAuthorizationEncoded });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${lampDeliveryMessageId}`) && (init.method ?? "GET") === "GET") {
        return Response.json({ id: lampDeliveryMessageId, threadId: "synthetic-thread-007", internalDate: "1795712400000", sizeEstimate: Buffer.from(lampDeliveryRaw, "base64url").byteLength, raw: lampDeliveryRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${cableDeliveryMessageId}`) && (init.method ?? "GET") === "GET") {
        return Response.json({ id: cableDeliveryMessageId, threadId: "synthetic-thread-008", internalDate: "1795798800000", sizeEstimate: Buffer.from(cableDeliveryRaw, "base64url").byteLength, raw: cableDeliveryRaw });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname.endsWith(`/messages/${deliveryExceptionMessageId}`) && (init.method ?? "GET") === "GET") {
        return Response.json({ id: deliveryExceptionMessageId, threadId: "synthetic-thread-009", internalDate: "1795885200000", sizeEstimate: Buffer.from(deliveryExceptionRaw, "base64url").byteLength, raw: deliveryExceptionRaw });
      }
      throw new Error(`Unexpected synthetic Gmail correlation request: ${init.method ?? "GET"} ${url.origin}${url.pathname}`);
    };
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(dataDirectory, "artifacts"), cryptor: payloadCrypto.cryptor });
    const worker = createGmailOAuthService(db, {
      clientConfig: {
        clientId: "synthetic-family-os.apps.googleusercontent.com",
        clientSecret: "synthetic-local-only-client-secret-001",
        redirectUri: `${origin}/api/connectors/google-gmail/callback`,
      },
      cryptor: payloadCrypto.cryptor,
      fetchImpl,
      artifactStore,
      purchaseRepository,
      expectedOrigin: origin,
    });
    const poll = await worker.pollOneConnectedAccount({ workerId: `gmail-match:${randomUUID()}`, maxMessages: deliveryOrder ? 4 : 2, now });
    const observation = db.prepare(`SELECT e.correlation_state, e.matched_order_ref, o.review_ref
      FROM gmail_automatic_event_observations e
      LEFT JOIN purchase_orders o ON o.order_ref = e.matched_order_ref
      WHERE e.import_batch_id = ? AND e.household_id = ? AND e.owner_id = ?`)
      .get(source.import_batch_id, principal.householdId, principal.userId);
    if (poll.state !== "completed" || observation.correlation_state !== "matched_unverified" || observation.review_ref !== review.reviewRef) {
      throw new Error("Persistent Gmail worker did not link the exact source order reference");
    }
    const returnImport = !deliveryOrder ? db.prepare(`SELECT i.import_batch_id AS importBatchId, e.correlation_state AS correlationState,
        e.matched_order_ref AS matchedOrderRef
      FROM gmail_message_imports i JOIN gmail_automatic_event_observations e ON e.import_batch_id = i.import_batch_id
      WHERE i.household_id = ? AND i.owner_id = ? AND i.source_message_id = ?`)
      .get(principal.householdId, principal.userId, returnAuthorizationMessageId) : null;
    if (!deliveryOrder && (returnImport?.correlationState !== "matched_unverified" || returnImport.matchedOrderRef !== order.orderRef)) {
      throw new Error("Return authorization event did not correlate to the exact owner-labeled order");
    }
    if (deliveryOrder) {
      const deliveryLinks = db.prepare(`SELECT e.correlation_state AS state, e.matched_order_ref AS orderRef
        FROM gmail_message_imports m JOIN gmail_automatic_event_observations e ON e.import_batch_id = m.import_batch_id
        WHERE m.household_id = ? AND m.owner_id = ? AND m.source_message_id IN (?, ?)`)
        .all(principal.householdId, principal.userId, lampDeliveryMessageId, cableDeliveryMessageId);
      if (deliveryLinks.length !== 2 || deliveryLinks.some((event) => event.state !== "matched_unverified" || event.orderRef !== order.orderRef)) {
        throw new Error("Item delivery events did not correlate to the exact owner-labeled order");
      }
    }
    const linkedOrder = (await purchaseRepository.listOrders(principal, review.reviewRef))[0];
    const authorizationObservation = linkedOrder.lifecycleObservations.find((event) => event.eventType.value === "return");
    const orderReturnCaseCount = db.prepare(`SELECT COUNT(*) AS count FROM purchase_return_cases c
      JOIN purchase_return_intents i ON i.intent_ref = c.intent_ref
      JOIN purchase_order_items item ON item.item_ref = i.item_ref
      WHERE item.order_ref = ? AND c.household_id = ? AND c.owner_id = ?`)
      .get(order.orderRef, principal.householdId, principal.userId).count;
    if ((!deliveryOrder && (authorizationObservation?.returnAuthorizedOn?.value !== "2026-11-28" ||
        authorizationObservation?.returnCompletionDeadline?.value !== "2026-12-08" || authorizationObservation.canonicalEffects !== false)) || orderReturnCaseCount !== 0) {
      throw new Error(`The order timeline did not preserve the separately labeled unverified return dates: ${JSON.stringify(authorizationObservation ?? linkedOrder.lifecycleObservations)}`);
    }
    return { reviewRef: review.reviewRef, importBatchId: source.import_batch_id, sourceMessageId: source.source_message_id, orderRef: order.orderRef };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function seedCrossProviderOutlookReceipt(reviewRef) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const purchaseRepository = createPurchaseRepository(db, payloadCrypto.cryptor);
    const sourceBytes = Buffer.from([
      "From: returns@ups.com", "To: carrier@example.test", "Message-ID: <synthetic-outlook-return-005@example.invalid>",
      "Subject: UPS return drop-off receipt", "Date: Tue, 24 Nov 2026 14:03:12 -0600",
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "",
      "Your return package was dropped off.", "Receipt timestamp: 2026-11-24T14:03:12-06:00",
      "Drop-off location: UPS Store #412", "Carrier: UPS", "Tracking number: 1Z999AA10123456784",
      "Order # 123-1234567-1234567",
    ].join("\r\n"), "utf8");
    const mailboxId = "AAMkSyntheticOutlookReceipt005";
    const deltaUrl = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?%24deltatoken=synthetic-return-cursor";
    const graphClient = {
      async getProfile() { return { accountId: "synthetic-outlook-account-005", mailboxAddress: "carrier@example.test" }; },
      async listInboxDelta() {
        return {
          messages: [{ id: mailboxId, senderAddress: "returns@ups.com", subject: "UPS return drop-off receipt", receivedDateTime: "2026-11-24T20:03:12Z", removed: false }],
          nextPageUrl: null, deltaUrl, coverage: "unknown",
        };
      },
      async getRawMessage(accessToken, messageId) {
        if (!accessToken || messageId !== mailboxId) throw new Error("Unexpected synthetic Outlook message fetch");
        return { id: messageId, bytes: Buffer.from(sourceBytes), sizeBytes: sourceBytes.byteLength, messageTrust: "unverified", coverage: "unknown" };
      },
    };
    const fetchImpl = async (input, init = {}) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.origin !== "https://login.microsoftonline.com" || url.pathname !== "/common/oauth2/v2.0/token" || init.method !== "POST") {
        throw new Error(`Unexpected synthetic Microsoft request: ${init.method ?? "GET"} ${url.origin}${url.pathname}`);
      }
      return Response.json({ token_type: "Bearer", access_token: "synthetic-outlook-access-token-for-e2e", refresh_token: "synthetic-outlook-refresh-token-for-e2e", expires_in: 3600, scope: "Mail.Read User.Read" });
    };
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(dataDirectory, "artifacts"), cryptor: payloadCrypto.cryptor });
    const service = createMicrosoftGraphOAuthService(db, {
      clientConfig: {
        clientId: "11111111-2222-3333-4444-555555555555",
        clientSecret: "synthetic-local-only-microsoft-client-secret",
        redirectUri: `${origin}/api/connectors/microsoft-graph/callback`,
      },
      cryptor: payloadCrypto.cryptor,
      fetchImpl,
      graphClient,
      artifactStore,
      purchaseRepository,
      scanArtifact: async (bytes) => ({
        engineId: "synthetic-e2e-scanner", engineVersion: "1.0", signatureVersion: "synthetic-fixture",
        verdict: bytes.length ? "clean" : "unknown", detailCode: bytes.length ? "no_detection" : "scanner_empty_input",
      }),
      expectedOrigin: new URL(origin).origin,
    });
    const started = service.startConnect(principal, {
      confirmed: true, disclosureVersion: MICROSOFT_GRAPH_DISCLOSURE_VERSION, senderRules: ["ups.com"],
      automaticPurchaseReviews: false, automaticEventObservations: true, now,
    });
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    const connected = await service.handleCallback(principal, {
      state, stateCookieValue: started.csrfCookieValue, code: "synthetic-microsoft-authorization-code-for-e2e", now,
    });
    syntheticOutlookConnectorIds.push(connected.connectorId);
    service.setAmazonAccountMapping(principal, connected.connectorId, {
      confirmed: true, accountLabel: "Household Amazon", now,
    });
    const poll = await service.pollOneConnectedAccount({ workerId: `outlook-e2e:${randomUUID()}`, maxMessages: 5, now });
    const imported = db.prepare(`SELECT i.import_batch_id AS importBatchId FROM outlook_message_imports i
      JOIN outlook_automatic_event_observations e ON e.import_batch_id = i.import_batch_id
      WHERE i.source_account_id = ? AND i.source_message_id = ? AND e.state = 'captured_unverified'`)
      .get(connected.sourceAccountId, mailboxId);
    if (poll.state !== "completed" || !imported) throw new Error("Cross-provider Outlook receipt was not captured");
    const order = (await purchaseRepository.listOrders(principal, reviewRef))[0];
    if (!order?.lifecycleObservations?.some((event) => event.source === "outlook" && event.eventType.value === "drop_off_receipt")) {
      throw new Error("Cross-provider Outlook receipt was not linked to the exact Gmail order reference");
    }
    return { importBatchId: imported.importBatchId, connectorId: connected.connectorId };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function revokeSyntheticOutlookSource(connectorId) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const service = createMicrosoftGraphOAuthService(db, {
      clientConfig: null, cryptor: payloadCrypto.cryptor, expectedOrigin: new URL(origin).origin,
    });
    const result = service.revoke(resolvePrincipal(db, membership), connectorId, {
      confirmed: true, now: "2026-11-28T12:05:00.000Z",
    });
    if (!result.localAccessStopped) throw new Error("Synthetic Outlook teardown did not revoke local access");
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function seedReturnPackageAndRunReceiptWorker(reviewRef) {
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, "family-os.sqlite3"), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error("Synthetic owner bootstrap is required");
    const principal = resolvePrincipal(db, membership);
    const purchaseRepository = createPurchaseRepository(db, payloadCrypto.cryptor);
    const orders = await purchaseRepository.listOrders(principal, reviewRef);
    const order = orders[0];
    if (!order || order.reviewState !== "confirmed") throw new Error("The owner must confirm the imported order before return preparation");
    const [item] = await purchaseRepository.listItems(principal, order.orderRef);
    const decision = await purchaseRepository.decideItem(principal, {
      itemRef: item.itemRef, expectedVersion: item.version, clientActionId: "e2e-receipt-return-decision", state: "return", now,
    });
    const [intent] = purchaseRepository.returnIntents(principal, item.itemRef);
    if (!decision.returnIntentRef || !intent) throw new Error("Owner return intent was not created");
    const reported = await purchaseRepository.createReturnCase(principal, {
      intentRef: intent.intentRef, expectedItemVersion: item.version + 1, clientActionId: "e2e-receipt-return-case",
      methods: [{ methodId: "e2e-ups", name: "Owner-reported UPS", kind: "drop_off", network: "UPS", packageRequired: true, labelRequired: false }], now,
    });
    const selected = await purchaseRepository.selectReturnMethod(principal, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: "e2e-receipt-return-method", methodId: "e2e-ups", now,
    });
    const pkg = await purchaseRepository.createReturnPackage(principal, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: "e2e-receipt-return-package",
      methodId: "e2e-ups", trackingNumber: "1Z000AA10123456784", now,
    });

    const fetchImpl = async (input, init = {}) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = init.method ?? "GET";
      if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token" && method === "POST") {
        return Response.json({ access_token: "synthetic-gmail-refresh-access-0001", refresh_token: "synthetic-gmail-refresh-token-0001", token_type: "Bearer", expires_in: 3600, scope: GMAIL_READONLY_SCOPE });
      }
      if (url.origin === "https://gmail.googleapis.com" && url.pathname === "/gmail/v1/users/me/messages" && method === "GET") {
        return Response.json({ messages: [], resultSizeEstimate: 0 });
      }
      throw new Error(`Unexpected synthetic return-receipt worker request: ${method} ${url.origin}${url.pathname}`);
    };
    const artifactStore = createEncryptedArtifactStore(db, { directory: join(dataDirectory, "artifacts"), cryptor: payloadCrypto.cryptor });
    const worker = createGmailOAuthService(db, {
      clientConfig: {
        clientId: "synthetic-family-os.apps.googleusercontent.com",
        clientSecret: "synthetic-local-only-client-secret-001",
        redirectUri: `${origin}/api/connectors/google-gmail/callback`,
      },
      cryptor: payloadCrypto.cryptor, fetchImpl, artifactStore, purchaseRepository, expectedOrigin: origin,
    });
    const poll = await worker.pollOneConnectedAccount({ workerId: `receipt-match:${randomUUID()}`, maxMessages: 1, now });
    const link = db.prepare(`SELECT e.return_package_correlation_state, e.matched_return_package_ref, e.correlation_state
      FROM gmail_automatic_event_observations e WHERE e.import_batch_id = ? AND e.household_id = ? AND e.owner_id = ?`)
      .get(carrierReceiptImportBatchId, principal.householdId, principal.userId);
    if (poll.state !== "completed" || link.return_package_correlation_state !== "tracking_mismatch" || link.matched_return_package_ref !== pkg.packageRef) {
      throw new Error("Persisted Gmail worker did not flag the exact receipt/package tracking mismatch");
    }
    return { packageRef: pkg.packageRef };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

test("T-PL036-GMAIL-INBOX-01 PR002, PR022, PR028: owner reviews explicit item hints and confirms a private pending purchase review", async ({ page, request }, testInfo) => {
  const importBatchId = await seedOwnerPrivatePreview();
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    Object.defineProperty(window, "__purchaseReviewAttempts", { configurable: true, writable: true, value: 0 });
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof Request ? input.url : input.toString(), window.location.href);
      if (url.pathname.endsWith("/purchase-review") && init?.method === "POST") {
        const browserState = window;
        browserState["__purchaseReviewAttempts"] += 1;
        const attempt = browserState["__purchaseReviewAttempts"];
        const payload = attempt === 1 ? { error: "source_content_not_safe_to_retain" }
          : attempt === 2 ? { error: "local_source_scan_blocked", scanStatus: "failed", detailCode: "scanner_unavailable" }
          : {
          review: { reviewRef: "synthetic-purchase-review-001", reviewState: "pending_review", orderCount: 1, itemCount: 3, duplicate: false },
          counts: { orders: 1, itemRows: 2, units: 3, coverage: "unknown" }, sourceCoverage: "unknown",
          orderState: "pending_review", externalActionsSubmitted: false,
        };
        return new Response(JSON.stringify(payload), { status: attempt <= 2 ? 409 : 201, headers: { "content-type": "application/json" } });
      }
      return nativeFetch(input, init);
    };
  });
  page.on("dialog", (dialog) => dialog.accept());
  const listed = await request.get("/api/v1/connectors/google-gmail/imports?limit=25");
  expect(listed.status()).toBe(200);
  const listBody = await listed.json();
  expect(listBody.coverage).toBe("unknown");
  expect(listBody.imports.length).toBeGreaterThan(0);
  const orderImport = listBody.imports.find((item) => item.importBatchId === importBatchId);
  const carrierImport = listBody.imports.find((item) => item.importBatchId === carrierReceiptImportBatchId);
  expect(orderImport?.providerTimestamp).toBe("2026-11-25T16:00:00.000Z");
  expect(orderImport?.automaticEventObservationState).toBe("captured_unverified");
  expect(carrierImport?.automaticEventObservationState).toBe("captured_unverified");
  expect(JSON.stringify(listBody)).not.toMatch(/sourceMessageId|contentSha256|orders@amazon\.com/);
  const canonicalReviews = await request.get("/api/v1/purchases/reviews");
  expect(canonicalReviews.status()).toBe(200);
  expect((await canonicalReviews.json()).reviews).toEqual([]);

  // The integrations page intentionally keeps several source-health requests
  // active after first paint. Wait for document readiness, then assert the
  // imported-review interaction below instead of the slower window load event.
  await page.goto("/integrations", { waitUntil: "domcontentloaded" });
  const gmailStatus = page.locator(".gmail-status").first();
  await expect(gmailStatus).toBeVisible();
  await expect(gmailStatus.locator("dt")).toContainText(["Last attempt", "Last successful read", "Source coverage"]);
  await expect(gmailStatus.getByTestId("gmail-last-attempt")).toHaveAttribute("datetime", now);
  await expect(gmailStatus.getByTestId("gmail-last-successful-read")).toHaveAttribute("datetime", now);
  await expect(gmailStatus).toContainText("Unknown");
  await gmailStatus.evaluate((element) => {
    const section = element.closest(".section-card");
    if (!section) throw new Error("Gmail status section is required for the freshness capture");
    const top = section.getBoundingClientRect().top + window.scrollY - 76;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  });
  const gmailSection = page.locator(".section-card").filter({ has: gmailStatus }).first();
  await expect(gmailSection.locator(".section-heading h2")).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-source-freshness-${testInfo.project.name}.png`, fullPage: false });
  const card = page.locator(`.import-card[data-import-batch-id="${importBatchId}"]`);
  await expect(card).toBeVisible();
  const receivedDisplay = await page.evaluate((value) => new Date(value).toLocaleString(), orderImport.providerTimestamp);
  const sourceTimes = card.getByTestId("gmail-source-timestamps");
  await expect(sourceTimes).toContainText(`Gmail timestamp ${receivedDisplay}`);
  await expect(sourceTimes).toContainText("Imported");
  await expect(sourceTimes.locator("time").first()).toHaveAttribute("datetime", "2026-11-25T16:00:00.000Z");
  await expect(sourceTimes.locator("time").nth(1)).toHaveAttribute("datetime", orderImport.createdAt);
  await activateControl(page, card.getByRole("button", { name: "Show preview" }), testInfo.project.name);
  const messageIdentifiers = card.getByTestId("gmail-message-identifiers");
  await activateControl(page, messageIdentifiers.locator("summary"), testInfo.project.name);
  await expect(messageIdentifiers).toContainText("<synthetic-gmail-current-001@amazon.example>");
  await expect(messageIdentifiers).toContainText("<synthetic-gmail-original-001@amazon.example>");
  await expect(messageIdentifiers).toContainText("values remain unverified and do not authenticate the sender");
  await expect(messageIdentifiers).toContainText("Incomplete source fields");
  await expect(messageIdentifiers).toContainText("References: 1 invalid value skipped");
  const disclosureChevron = await messageIdentifiers.locator("summary").evaluate((element) => getComputedStyle(element, "::after").content.replaceAll('"', ""));
  expect(disclosureChevron).toBe("⌄");
  await expect.poll(() => messageIdentifiers.locator("summary").evaluate((element) => getComputedStyle(element, "::after").transform))
    .toBe("matrix(-1, 0, 0, -1, 0, 0)");
  const identifierTargetHeight = await messageIdentifiers.locator("summary").evaluate((element) => element.getBoundingClientRect().height);
  if (await page.evaluate(() => window.innerWidth) <= 767) expect(identifierTargetHeight).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: `evidence/screens/gmail-message-identifiers-start-${testInfo.project.name}.png` });
  const forwardedField = messageIdentifiers.locator("dl > div").filter({ hasText: "Forwarded originals" });
  await forwardedField.scrollIntoViewIfNeeded();
  await expect(forwardedField).toBeInViewport();
  const forwardedContentClearsMobileNav = await forwardedField.evaluate((element) => {
    const nav = document.querySelector(".mobile-nav");
    return !nav || getComputedStyle(nav).display === "none" || element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top;
  });
  expect(forwardedContentClearsMobileNav).toBe(true);
  await page.screenshot({ path: `evidence/screens/gmail-message-identifiers-end-${testInfo.project.name}.png` });
  const eventCandidate = page.getByTestId("amazon-event-candidate");
  await expect(eventCandidate).toBeVisible();
  await expect(eventCandidate).toContainText("Delivery · unverified");
  await expect(eventCandidate).toContainText("Unverified · no record changes");
  await expect(card).toContainText("Message evidence retained after a clean local scan.");
  await expect(card).toContainText("Order confirmation · unverified");
  await expect(card).toContainText("123-1234567-1234567");
  await expect(card).toContainText("2026-11-25");
  await expect(card).toContainText("USD 31.78");
  const amazonCandidate = page.getByTestId("amazon-order-candidate");
  await expect(amazonCandidate).toContainText("Order confirmation · unverified");
  await expect(amazonCandidate).toContainText("2 item rows · coverage unknown");
  await expect(amazonCandidate).toContainText("Text hint only; the sender is not authenticated.");
  await expect(amazonCandidate).toContainText("123-1234567-1234567");
  await expect(amazonCandidate.getByTestId("amazon-order-item-1")).toContainText("Synthetic desk lamp");
  await expect(amazonCandidate.getByTestId("amazon-order-item-1")).toContainText("2 × USD 20.00");
  await expect(amazonCandidate.getByTestId("amazon-item-delivered-1")).toHaveText("2026-11-26");
  await expect(amazonCandidate.getByTestId("amazon-item-return-by-1")).toHaveText("2026-12-04");
  await expect(amazonCandidate.getByTestId("amazon-item-delivered-2")).toHaveText("Unknown");
  await expect(amazonCandidate.getByTestId("amazon-item-delivered-2")).toHaveAttribute("title", "Unknown: item specific delivered date not found");
  await expect(amazonCandidate.getByTestId("amazon-item-return-by-2")).toHaveText("Unknown");
  await expect(amazonCandidate.getByTestId("amazon-item-return-by-2")).toHaveAttribute("title", "Unknown: item specific return by date not found");
  await expect(amazonCandidate.getByTestId("amazon-item-return-by-2")).toHaveAttribute("aria-label", "Unknown: item specific return by date not found");
  await expect(amazonCandidate.getByTestId("amazon-order-return-deadline")).toHaveText("Unknown");
  await expect(amazonCandidate.getByTestId("amazon-order-return-deadline")).toHaveAttribute("title", "Unknown: never inferred from email template");
  await expect(amazonCandidate.getByTestId("amazon-order-return-methods")).toHaveText("Unknown");
  await expect(amazonCandidate.getByTestId("amazon-order-return-methods")).toHaveAttribute("title", "Unknown: merchant eligibility not established by email");
  await expect(amazonCandidate).toContainText("Text hint only; the sender is not authenticated.");
  await activateControl(page, card.getByRole("button", { name: "Create purchase review" }), testInfo.project.name);
  await expect(page.locator('.form-message[role="alert"]')).toContainText("sensitive credential or payment data");
  await expect(page.locator('.form-message[role="alert"]')).toContainText("No source artifact or purchase review was created");
  await activateControl(page, card.getByRole("button", { name: "Create purchase review" }), testInfo.project.name);
  await expect(page.locator('.form-message[role="alert"]')).toContainText("local malware scan did not pass");
  await expect(page.locator('.form-message[role="alert"]')).toContainText("use file import");
  await activateControl(page, card.getByRole("button", { name: "Create purchase review" }), testInfo.project.name);
  await expect(page.locator('.form-message[role="status"]')).toContainText("Purchase review created");
  await expect(card.getByRole("link", { name: "Open purchase review in Orders" })).toHaveAttribute("href", "/orders");
  expect(await page.evaluate(() => window["__purchaseReviewAttempts"])).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await page.evaluate(() => {
    const candidate = document.querySelector('[data-testid="amazon-order-candidate"]');
    if (candidate) window.scrollTo(0, Math.max(0, candidate.getBoundingClientRect().top + window.scrollY - 84));
  });
  await page.screenshot({ path: `evidence/screens/gmail-import-review-detail-${testInfo.project.name}.png` });
  const receiptCard = page.locator(`.import-card[data-import-batch-id="${carrierReceiptImportBatchId}"]`);
  await activateControl(page, receiptCard.getByRole("button", { name: "Show preview" }), testInfo.project.name);
  const receiptCandidate = receiptCard.getByTestId("carrier-return-receipt-candidate");
  await expect(receiptCandidate).toBeVisible();
  await expect(receiptCandidate).toContainText("Return drop-off receipt · unverified");
  await expect(receiptCandidate).toContainText("2026-11-24T20:03:12.000Z");
  await expect(receiptCandidate).toContainText("UPS Store #412");
  await expect(receiptCandidate).toContainText("1Z999AA10123456784");
  await expect(receiptCandidate.getByTestId("receipt-return-eligibility")).toHaveText("Unknown");
  await expect(receiptCandidate.getByTestId("receipt-carrier-acceptance")).toHaveText("Unverified");
  const receiptTracking = receiptCandidate.getByText("1Z999AA10123456784", { exact: false });
  await receiptCandidate.evaluate((element) => {
    const topbar = document.querySelector(".topbar");
    const targetTop = (topbar?.getBoundingClientRect().height ?? 0) + 12;
    window.scrollTo({ top: Math.max(0, window.scrollY + element.getBoundingClientRect().top - targetTop), behavior: "instant" });
  });
  await expect(receiptTracking).toBeInViewport();
  expect(await receiptTracking.evaluate((element) => {
    const nav = document.querySelector(".mobile-nav");
    const topbar = document.querySelector(".topbar");
    const clearOfBottomNav = !nav || getComputedStyle(nav).display === "none" || element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top;
    const clearOfTopbar = !topbar || element.getBoundingClientRect().top >= topbar.getBoundingClientRect().bottom;
    return clearOfBottomNav && clearOfTopbar;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: `evidence/screens/gmail-return-receipt-${testInfo.project.name}.png` });
  await page.evaluate(() => {
    const candidate = document.querySelector('[data-testid="amazon-event-candidate"]');
    if (candidate) window.scrollTo(0, Math.max(0, candidate.getBoundingClientRect().top + window.scrollY - 84));
  });
  await expect(eventCandidate).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-import-lifecycle-${testInfo.project.name}.png` });
  await page.screenshot({ path: `evidence/screens/gmail-import-review-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
});

test("T-PR004-GMAIL-CORRELATION-02 / T-PR011-ITEM-DETAILS-UI-02 PR004, PR011, PR022, PR028: automatic Gmail review preserves exact item details on the Orders screen", async ({ page }, testInfo) => {
  await seedOwnerPrivatePreview();
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/integrations");
  const mapping = page.getByTestId("gmail-account-mapping");
  await expect(mapping).toBeVisible();
  const mappingSummary = mapping.locator("summary");
  await expect(mappingSummary).toContainText("Amazon account label");
  await expect(mappingSummary).toContainText("Not set");
  await activateControl(page, mappingSummary, testInfo.project.name);
  await expect(mapping.getByText(/your account label.*amazon identity stays unverified/i)).toBeVisible();
  await mapping.getByLabel("Account label").fill("Household Amazon");
  const saveLabel = mapping.getByRole("button", { name: "Save account label" });
  await expect(saveLabel).toBeVisible();
  await saveLabel.scrollIntoViewIfNeeded();
  await activateControl(page, saveLabel, testInfo.project.name);
  const savedStatus = mapping.getByRole("status");
  await expect(savedStatus).toContainText("Exact-reference matching is enabled");
  const updateLabel = mapping.getByRole("button", { name: "Update account label" });
  await expect(updateLabel).toBeVisible();
  await mapping.evaluate((element) => {
    const targetTop = 110;
    window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - targetTop, behavior: "instant" });
  });
  await expect(savedStatus).toBeInViewport();
  await expect(updateLabel).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-account-mapping-feedback-${testInfo.project.name}.png` });
  await page.screenshot({ path: `evidence/screens/gmail-account-mapping-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });

  const match = await seedAutomaticEventOrderMatch();
  const outlookSource = await seedCrossProviderOutlookReceipt(match.reviewRef);
  await page.goto("/integrations");
  const eventCard = page.locator(`.import-card[data-import-batch-id="${match.importBatchId}"]`);
  await expect(eventCard).toBeVisible();
  await expect(eventCard).toContainText("Clean message evidence retained · Household Amazon. Exact order reference match remains unverified.");
  const openMatch = eventCard.getByRole("link", { name: "Open order review" });
  await expect(openMatch).toHaveAttribute("href", `/orders?reviewRef=${match.reviewRef}`);
  await openMatch.scrollIntoViewIfNeeded();
  await expect(openMatch).toBeInViewport();
  await eventCard.screenshot({ path: `evidence/screens/gmail-event-order-match-${testInfo.project.name}.png` });
  await activateControl(page, openMatch, testInfo.project.name);
  await expect(page).toHaveURL(new RegExp(`/orders\\?reviewRef=${match.reviewRef}`));
  await expect(page.locator('.form-message[role="status"]')).toContainText("Opened the private order review");
  await expect(page.locator(".import-card").filter({ hasText: "123-1234567-1234567" })).toContainText("pending review");
  const importedOrder = page.locator(".order-card").filter({ hasText: "123-1234567-1234567" });
  await activateControl(page, importedOrder.getByRole("button", { name: "Load item units" }), testInfo.project.name);
  const importedUnits = importedOrder.locator(".order-item");
  await expect(importedUnits).toHaveCount(3);
  const productDetails = importedUnits.nth(0).locator(".purchase-item-identifiers");
  await activateControl(page, productDetails.locator("summary"), testInfo.project.name);
  await expect(productDetails).toContainText("Synthetic Home Goods · unverified");
  await expect(productDetails).toContainText("Amazon · unverified");
  await expect(productDetails).toContainText("New · unverified");
  await page.screenshot({ path: `evidence/screens/gmail-item-details-${testInfo.project.name}.png` });
  const missingProductDetails = importedUnits.nth(2).locator(".purchase-item-identifiers");
  await activateControl(page, missingProductDetails.locator("summary"), testInfo.project.name);
  await expect(missingProductDetails).toContainText("Fulfillment not included in this message");
  await page.screenshot({ path: `evidence/screens/gmail-item-details-missing-${testInfo.project.name}.png` });
  const lifecycleTimeline = page.getByRole("region", { name: "Automatically matched mailbox updates" });
  await expect(lifecycleTimeline).toBeVisible();
  await expect(lifecycleTimeline).toContainText("Exact order reference · no item-level delivery match · sender unverified");
  await expect(lifecycleTimeline.locator(".purchase-lifecycle-scope")).toHaveText("Email evidence only · no order, return, refund, card or Wallet changes");
  await expect(lifecycleTimeline).toContainText("Delivery update");
  await expect(lifecycleTimeline).toContainText("Drop-off receipt");
  await expect(lifecycleTimeline).toContainText("Return update");
  await expect(lifecycleTimeline).toContainText("Authorization date: Nov 28, 2026");
  await expect(lifecycleTimeline).toContainText("Return by: Dec 8, 2026");
  await expect(lifecycleTimeline).toContainText("UPS Store #412");
  await expect(lifecycleTimeline).toContainText("Nov 26, 2026");
  const returnAuthorization = lifecycleTimeline.locator("li").filter({ hasText: "Authorization date: Nov 28, 2026" });
  await expect(returnAuthorization).toHaveCount(1);
  await activateControl(page, returnAuthorization.locator("summary"), testInfo.project.name);
  await expect(returnAuthorization).toContainText(/Return authorization date: 2026-11-28 · unverified/);
  await expect(returnAuthorization).toContainText(/return completion deadline: 2026-12-08 · unverified/);
  const matchingReceipt = lifecycleTimeline.getByTestId("purchase-lifecycle-matching-observations");
  await expect(matchingReceipt).toHaveCount(1);
  await expect(matchingReceipt).toContainText("2 matching messages · Gmail + Outlook");
  await expect(matchingReceipt.locator(".purchase-lifecycle-event-title strong")).toHaveCount(1);
  await activateControl(page, matchingReceipt.getByText("Review 2 separate source records"), testInfo.project.name);
  await expect(matchingReceipt.locator("[data-testid^='purchase-lifecycle-observation-']")).toHaveCount(2);
  await expect(matchingReceipt).not.toContainText("Return authorization date");
  await expect(matchingReceipt).not.toContainText("return deadline");
  const outlookReceipt = matchingReceipt.locator("[data-testid^='purchase-lifecycle-observation-']").filter({ hasText: "Owner-labeled Outlook mailbox: Household Amazon" });
  await expect(outlookReceipt).toHaveCount(1);
  await expect(outlookReceipt).toContainText(/evidence [a-f0-9]{8} · captured/);
  await expect(lifecycleTimeline).toContainText("Owner-labeled Outlook mailbox: Household Amazon");
  await page.screenshot({ path: `evidence/screens/gmail-event-lifecycle-details-${testInfo.project.name}.png`, fullPage: false });
  const confirmOrder = page.getByRole("button", { name: "Confirm imported order" });
  await expect(confirmOrder).toBeVisible();
  await confirmOrder.scrollIntoViewIfNeeded();
  await expect(confirmOrder).toBeInViewport();
  await expect(page.getByText("Possible exact reference match", { exact: false })).toHaveCount(0);
  await activateControl(page, confirmOrder, testInfo.project.name);
  await expect(page.locator('.form-message[role="status"]')).toContainText("Saved privately. Family OS did not contact the merchant.");
  const returnDecision = importedUnits.nth(2).getByRole("button", { name: "Mark return", exact: true });
  const returnDecisionResponse = page.waitForResponse((response) => response.url().includes("/api/v1/purchases/items/") && response.url().endsWith("/decision") && response.request().method() === "POST");
  await activateControl(page, returnDecision, testInfo.project.name);
  expect((await returnDecisionResponse).status()).toBe(200);
  await page.goto("/returns");
  const suggestedReturn = page.locator(".import-card").filter({ hasText: "Synthetic power cable" });
  await expect(suggestedReturn).toContainText("Exact order + item ASIN match · source unverified");
  const authorizationSuggestion = suggestedReturn.getByRole("button", { name: /Use authorization.*2026-11-28.*Gmail/ });
  const deadlineSuggestion = suggestedReturn.getByRole("button", { name: /Use completion deadline.*2026-12-08.*Gmail/ });
  await expect(authorizationSuggestion).toHaveAccessibleName(/exact item ASIN match, source unverified/i);
  await expect(deadlineSuggestion).toHaveAccessibleName(/exact item ASIN match, source unverified/i);
  await suggestedReturn.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/return-date-exact-asin-${testInfo.project.name}.png`, fullPage: false });
  await activateControl(page, authorizationSuggestion, testInfo.project.name);
  await activateControl(page, deadlineSuggestion, testInfo.project.name);
  await expect(suggestedReturn.getByLabel("Return authorization date")).toHaveValue("2026-11-28");
  await expect(suggestedReturn.getByLabel("Evidence for authorization date")).not.toHaveValue("");
  await expect(suggestedReturn.getByLabel("Return completion deadline")).toHaveValue("2026-12-08");
  await expect(suggestedReturn.getByLabel("Evidence for completion deadline")).not.toHaveValue("");
  await suggestedReturn.getByRole("checkbox", { name: /reviewed each date against its evidence and confirmed it applies to this item/i }).check();
  await suggestedReturn.getByLabel("Method name").fill("Owner verified UPS drop-off");
  await suggestedReturn.getByLabel("Method type").selectOption("drop_off");
  await suggestedReturn.locator(".return-date-fields").evaluate((element) => window.scrollTo({
    top: Math.max(0, window.scrollY + element.getBoundingClientRect().top - 92), behavior: "instant",
  }));
  await page.screenshot({ path: `evidence/screens/return-date-review-${testInfo.project.name}.png`, fullPage: false });
  const saveDateCase = page.waitForResponse((response) => response.url().endsWith("/api/v1/purchases/returns") && response.request().method() === "POST");
  await activateControl(page, suggestedReturn.getByRole("button", { name: "Save owner-reported options" }), testInfo.project.name);
  const savedDateCase = await saveDateCase;
  expect(savedDateCase.status()).toBe(200);
  await expect(page.getByRole("status")).toContainText("Return details and reviewed dates saved as owner assertions");
  await expect(suggestedReturn).toContainText("Authorization date: 2026-11-28 · owner_asserted");
  await expect(suggestedReturn).toContainText("Completion deadline: 2026-12-08 · owner_asserted");
  await seedReturnPackageAndRunReceiptWorker(match.reviewRef);
  await page.goto("/integrations");
  const mismatchCard = page.locator(`.import-card[data-import-batch-id="${carrierReceiptImportBatchId}"]`);
  const mismatchStatus = mismatchCard.getByText(/Receipt tracking differs from the saved package/);
  await expect(mismatchStatus).toBeVisible();
  const resolveReceipt = mismatchCard.getByRole("link", { name: "Resolve in Action inbox" });
  await expect(resolveReceipt).toBeVisible();
  await mismatchCard.screenshot({ path: `evidence/screens/gmail-return-receipt-mismatch-${testInfo.project.name}.png` });
  await activateControl(page, resolveReceipt, testInfo.project.name);
  await expect(page).toHaveURL(/\/actions$/);
  const receiptTask = page.getByRole("heading", { name: "Review return receipt match" });
  await expect(receiptTask).toBeVisible();
  const reviewReturn = page.getByRole("link", { name: "Review return package" });
  await expect(reviewReturn).toBeVisible();
  await page.screenshot({ path: `evidence/screens/gmail-return-receipt-action-${testInfo.project.name}.png` });
  await activateControl(page, reviewReturn, testInfo.project.name);
  await expect(page).toHaveURL(/\/returns$/);
  await expect(page.getByRole("heading", { name: "Open return decisions" })).toBeVisible();
  await expect(page.getByText("Owner-reported UPS", { exact: true })).toBeVisible();
  await page.screenshot({ path: `evidence/screens/gmail-return-receipt-package-${testInfo.project.name}.png` });
  await page.goto(`/orders?reviewRef=${match.reviewRef}`);
  const updatedConfirmOrder = page.getByRole("button", { name: "Confirm imported order" });
  await expect(updatedConfirmOrder).toHaveCount(0);
  await lifecycleTimeline.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 90;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  });
  await expect(lifecycleTimeline).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-event-lifecycle-timeline-${testInfo.project.name}.png` });

  await page.goto("/integrations");
  const savedMapping = page.getByTestId("gmail-account-mapping");
  await activateControl(page, savedMapping.locator("summary"), testInfo.project.name);
  await activateControl(page, savedMapping.getByRole("button", { name: "Remove label" }), testInfo.project.name);
  const removedStatus = savedMapping.getByRole("status");
  await expect(removedStatus).toContainText("Possible order links from this inbox were detached");
  await expect(savedMapping.getByRole("button", { name: "Save account label" })).toBeVisible();
  await savedMapping.evaluate((element) => {
    const targetTop = 110;
    window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - targetTop, behavior: "instant" });
  });
  await expect(removedStatus).toBeInViewport();
  await expect(savedMapping.getByRole("button", { name: "Save account label" })).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-account-mapping-revoked-feedback-${testInfo.project.name}.png` });
  await expect(eventCard).toContainText("No same-account order link yet");
  await page.screenshot({ path: `evidence/screens/gmail-account-mapping-revoked-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
  await page.goto(`/orders?reviewRef=${match.reviewRef}`);
  await expect(page.locator('.form-message[role="status"]')).toContainText("Opened the private order review");
  await expect(page.getByRole("region", { name: "Automatically matched mailbox updates" })).toHaveCount(0);
});

test("T-PR029-DELIVERY-01: unique mailbox item matches show separate unverified dates without starting clocks", async ({ page }, testInfo) => {
  await seedOwnerPrivatePreview();
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/integrations");
  const mapping = page.getByTestId("gmail-account-mapping");
  await expect(mapping).toBeVisible();
  await activateControl(page, mapping.locator("summary"), testInfo.project.name);
  const accountLabel = mapping.getByLabel("Account label");
  if (await accountLabel.inputValue() !== "Household Amazon") {
    await accountLabel.fill("Household Amazon");
    const saveLabel = mapping.getByRole("button", { name: /^(?:Save|Update) account label$/ });
    await activateControl(page, saveLabel, testInfo.project.name);
    await expect(mapping.getByRole("status")).toContainText("Exact-reference matching is enabled");
  } else {
    await expect(mapping.locator("summary")).toContainText("Household Amazon");
  }

  const match = await seedAutomaticEventOrderMatch(deliveryOrderMessageId);
  await page.goto(`/orders?reviewRef=${match.reviewRef}`);
  await expect(page.locator('.form-message[role="status"]')).toContainText("Opened the private order review");
  const importedOrder = page.locator(".order-card").filter({ hasText: "456-1234567-1234567" });
  await activateControl(page, importedOrder.getByRole("button", { name: "Load item units" }), testInfo.project.name);
  const units = importedOrder.locator(".order-item");
  await expect(units).toHaveCount(3);

  const lamp = units.nth(0);
  const cable = units.nth(1);
  const charger = units.nth(2);
  await expect(lamp).toContainText("delivered: Unknown");
  await expect(lamp).toContainText("Return-by date: Unknown");
  const lampCandidate = lamp.locator("[data-testid^='item-delivery-candidate-']");
  const cableCandidate = cable.locator("[data-testid^='item-delivery-candidate-']");
  await expect(lampCandidate).toContainText("Possible delivery · Nov 26, 2026");
  await expect(lampCandidate).toContainText("Gmail · unverified · no return clock");
  await expect(cableCandidate).toContainText("Possible delivery · Nov 27, 2026");
  await expect(cableCandidate).toContainText("Gmail · unverified · no return clock");
  await expect(charger).toContainText("delivered: Unknown");
  await expect(charger).toContainText("Return-by date: Unknown");
  await expect(charger.locator("[data-testid^='item-delivery-candidate-']")).toHaveCount(0);
  const lifecycleRegion = page.getByRole("region", { name: "Automatically matched mailbox updates" });
  await expect(lifecycleRegion).toContainText("2 of 3 item units have delivery messages · coverage unknown");
  await expect(lifecycleRegion).toContainText("Delivery issue reported");
  await expect(lifecycleRegion).toContainText("Nov 28, 2026");
  await lifecycleRegion.evaluate((element) => {
    const topbar = document.querySelector(".topbar");
    const clearTop = (topbar?.getBoundingClientRect().height ?? 0) + 12;
    window.scrollTo({ top: Math.max(0, window.scrollY + element.getBoundingClientRect().top - clearTop), behavior: "instant" });
  });
  await expect(lifecycleRegion).toBeInViewport();
  expect(await lifecycleRegion.evaluate((element) => {
    const topbar = document.querySelector(".topbar");
    return element.getBoundingClientRect().top >= (topbar?.getBoundingClientRect().height ?? 0) + 8;
  })).toBe(true);
  await page.screenshot({ path: `evidence/screens/pr027-delivery-exception-${testInfo.project.name}.png` });
  await expect(page.getByRole("button", { name: "Confirm imported order" })).toBeVisible();
  await lampCandidate.evaluate((element) => {
    const topbar = document.querySelector(".topbar");
    const targetTop = (topbar?.getBoundingClientRect().height ?? 0) + 12;
    window.scrollTo({ top: Math.max(0, window.scrollY + element.getBoundingClientRect().top - targetTop), behavior: "instant" });
  });
  await expect(lampCandidate).toBeInViewport();
  expect(await lampCandidate.evaluate((element) => {
    const nav = document.querySelector(".mobile-nav");
    return !nav || getComputedStyle(nav).display === "none" || element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top;
  })).toBe(true);
  await page.screenshot({ path: `evidence/screens/pr029-delivery-item-match-${testInfo.project.name}.png` });

  await activateControl(page, page.getByRole("button", { name: "Confirm imported order" }), testInfo.project.name);
  const returnDecision = lamp.getByRole("button", { name: "Mark return", exact: true });
  const decisionResponse = page.waitForResponse((response) => response.url().includes("/api/v1/purchases/items/") && response.url().endsWith("/decision") && response.request().method() === "POST");
  await activateControl(page, returnDecision, testInfo.project.name);
  expect((await decisionResponse).status()).toBe(200);
  await expect(lamp).toContainText("Current unit choice: return");
  await expect(cable).not.toContainText("Current unit choice: return");
  await expect(charger).not.toContainText("Current unit choice: return");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await lamp.evaluate((element) => {
    const topbar = document.querySelector(".topbar");
    const targetTop = (topbar?.getBoundingClientRect().height ?? 0) + 12;
    window.scrollTo({ top: Math.max(0, window.scrollY + element.getBoundingClientRect().top - targetTop), behavior: "instant" });
  });
  await page.screenshot({ path: `evidence/screens/pr029-delivery-item-return-decision-${testInfo.project.name}.png` });

  await page.goto("/returns");
  const returnItem = page.locator(".import-card")
    .filter({ hasText: "Synthetic desk lamp" })
    .filter({ hasText: "No date confirmed for this item" });
  await expect(returnItem).toContainText("Synthetic desk lamp");
  await expect(returnItem).toContainText("No item deadline found");
  await expect(returnItem).toContainText("Email does not confirm eligibility");
  await expect(returnItem).not.toContainText("item_specific_delivered_date_not_found");
  await returnItem.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/pr029-return-unknown-reasons-${testInfo.project.name}.png`, fullPage: false });
});

test("T-PL038-GMAIL-AUTO-03: a recoverable ingestion state explains automatic retry without requesting routine re-entry", async ({ page }, testInfo) => {
  const fixedNow = new Date("2026-11-29T15:00:00.000Z");
  await page.clock.install({ time: fixedNow });
  const importBatchId = await seedOwnerPrivatePreview();
  const retryAt = new Date(fixedNow.getTime() + 2 * 60 * 1000);
  await page.route((url) => url.pathname === "/api/v1/connectors/google-gmail/imports" && url.searchParams.get("limit") === "25", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const targetIndex = body.imports?.findIndex((item) => item.importBatchId === importBatchId) ?? -1;
    if (targetIndex >= 0) {
      body.imports[targetIndex] = {
        ...body.imports[targetIndex],
        automaticPurchaseReviewState: "blocked",
        automaticPurchaseReviewRetryCount: 1,
        automaticPurchaseReviewNextRetryAt: retryAt.toISOString(),
        automaticEventObservationState: null,
        eventOrderCorrelationState: "not_checked",
        matchedPurchaseReviewRef: null,
        amazonAccountLabel: null,
      };
    } else throw new Error("The deterministic synthetic Gmail baseline import was not present in the rendered source response");
    await route.fulfill({ response, body: JSON.stringify(body) });
  });

  await page.goto("/integrations");
  const recovery = page.getByRole("status").filter({ hasText: "Retry queued" }).first();
  await expect(recovery).toBeVisible();
  await expect(recovery).toContainText("1/6");
  const formattedRetryAt = await page.evaluate((value) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)), retryAt.toISOString());
  await expect(recovery).toContainText(formattedRetryAt);
  const card = page.locator(`.import-card[data-import-batch-id="${importBatchId}"]`);
  await expect(card.locator(".state-chip")).toHaveCount(0);
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  if (viewportWidth <= 767) {
    const mobileTargets = [page.getByRole("link", { name: "Action inbox", exact: true }), card.getByRole("button", { name: "Show preview" })];
    for (const target of mobileTargets) {
      await expect(target).toBeVisible();
      const height = await target.evaluate((element) => element.getBoundingClientRect().height);
      expect(height).toBeGreaterThanOrEqual(44);
    }
  }
  const retrySummary = card.locator(".import-card-summary");
  await retrySummary.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 100;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  });
  await expect(retrySummary).toBeInViewport();
  await expect(retrySummary.getByText("Matching email")).toBeVisible();
  await expect(retrySummary.locator("[role=status]")).toContainText("Retry queued");
  await activateControl(page, card.getByRole("button", { name: "Show preview" }), testInfo.project.name);
  await expect(card.getByRole("button", { name: "Create purchase review" })).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Open purchase review in Orders" }).or(card.getByText("No action needed while the automatic retry is queued."))).toBeVisible();
  const lastItem = card.locator(".order-card").last();
  await lastItem.scrollIntoViewIfNeeded();
  const itemClearsMobileNavigation = await lastItem.evaluate((element) => {
    const nav = document.querySelector(".mobile-nav");
    return !nav || getComputedStyle(nav).display === "none" || element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top;
  });
  expect(itemClearsMobileNavigation).toBe(true);
  await recovery.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(recovery).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-automatic-retry-${testInfo.project.name}.png` });
});

test("T-PL038-GMAIL-AUTO-07: an automatically created pending order review is directly reachable from the import summary", async ({ page }, testInfo) => {
  const importBatchId = await seedOwnerPrivatePreview();
  const reviewRef = "synthetic-automatic-review-0001";
  await page.route((url) => url.pathname === "/api/v1/connectors/google-gmail/imports" && url.searchParams.get("limit") === "25", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const targetIndex = body.imports?.findIndex((item) => item.importBatchId === importBatchId) ?? -1;
    if (targetIndex >= 0) {
      body.imports[targetIndex] = {
        ...body.imports[targetIndex],
        automaticPurchaseReviewState: "created_pending_review",
        purchaseReviewRef: reviewRef,
        automaticEventObservationState: null,
        eventOrderCorrelationState: "not_checked",
        matchedPurchaseReviewRef: null,
        amazonAccountLabel: null,
      };
    } else throw new Error("The deterministic synthetic Gmail baseline import was not present in the rendered source response");
    await route.fulfill({ response, body: JSON.stringify(body) });
  });

  await page.goto("/integrations");
  const card = page.locator(`.import-card[data-import-batch-id="${importBatchId}"]`);
  const reviewStatus = card.locator(".import-card-summary > .gmail-automation-state").filter({ hasText: "Private order review created automatically" });
  await expect(reviewStatus).toBeVisible();
  const reviewLink = card.getByRole("link", { name: "Review order" });
  await expect(reviewLink).toHaveAttribute("href", `/orders?reviewRef=${reviewRef}`);
  await expect(reviewLink).toBeVisible();
  if (await page.evaluate(() => window.innerWidth <= 767)) {
    expect(await reviewLink.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  const summary = card.locator(".import-card-summary");
  await summary.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 100;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  });
  await expect(summary).toBeInViewport();
  await expect(reviewLink).toBeInViewport();
  await page.screenshot({ path: `evidence/screens/gmail-automatic-review-direct-link-${testInfo.project.name}.png` });
});

test("T-PL054-COVERAGE-02: compare archive inventory without routine date or order entry", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register: () => Promise.resolve(undefined) },
    });
  });
  await seedOwnerPrivatePreview();
  const sourceAccountId = "00000000-0000-4000-8000-000000000001";
  const inventoryArtifactId = "00000000-0000-4000-8000-000000000002";
  const missingOrderId = "222-3333333-4444444";
  const unresolvedOrderId = "333-4444444-5555555";
  const report = {
    coverageRef: "00000000-0000-4000-8000-000000000003", sourceAccountId, inventoryArtifactId,
    startDate: "2026-11-25", endDate: "2026-11-28", expectedCount: 3, importedCount: 2,
    missingCount: 1, unexpectedCount: 0, unresolvedOrderCount: 1,
    inventoryState: "gaps", sourceCoverage: "unknown", createdAt: "2026-11-29T12:00:00.000Z",
    details: {
      missingOrderIds: [missingOrderId], unexpectedOrderIds: [], unresolvedOrderIds: [unresolvedOrderId],
      unresolvedImportedCount: 0, unresolvedExpectedCount: 0,
    },
  };
  let saved = false;
  let workspaceState = "empty";
  let submitted = null;
  await page.route("**/api/v1/purchases/coverage", async (route) => {
    if (route.request().method() === "POST") {
      submitted = route.request().postData() ?? "";
      saved = true;
      await route.fulfill({ status: 201, json: report });
      return;
    }
    await route.fulfill({ json: workspaceState === "empty" ? {
      sources: [], archives: [], reports: [], sourceCoverage: "unknown",
    } : {
      sources: [{ sourceAccountId, amazonAccountLabel: "Household Amazon" }],
      archives: [{ artifactId: inventoryArtifactId, capturedAt: "2026-11-28T12:00:00.000Z", parsedCount: 3, importBatchId: "00000000-0000-4000-8000-000000000004" }],
      reports: saved ? [report] : [], sourceCoverage: "unknown",
    } });
  });
  await page.route(`**/api/v1/purchases/coverage/${report.coverageRef}`, async (route) => {
    await route.fulfill({ json: report });
  });

  await page.goto("/integrations");
  const offOrigin = await page.request.post("/api/v1/purchases/coverage", {
    headers: { origin: "https://outside.invalid", "content-type": "application/json" },
    data: {},
  });
  expect(offOrigin.status()).toBe(403);
  let coverage = page.getByRole("region", { name: "Cross-check an Amazon archive" });
  await expect(coverage).toBeVisible();
  await expect(coverage).toContainText("A match never proves complete retailer history.");
  await expect(coverage.locator("form")).toHaveCount(0);
  await expect(coverage.getByRole("link", { name: "Review Gmail setup" })).toHaveAttribute("href", "/integrations#gmail-connector");
  await expect(coverage.getByRole("link", { name: "Import Amazon archive" })).toHaveAttribute("href", "/inbox");
  const issuerSync = coverage.getByRole("link", { name: "Review issuer sync" });
  await expect(issuerSync).toHaveAttribute("href", "/wallet/transactions");
  await expect(coverage).toContainText("Held-card inventory, benefit terms and complete source coverage remain unknown.");
  if (await page.evaluate(() => window.innerWidth <= 767)) {
    for (const link of [coverage.getByRole("link", { name: "Review Gmail setup" }), coverage.getByRole("link", { name: "Import Amazon archive" }), issuerSync]) {
      expect(await link.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
  }
  await activateControl(page, issuerSync, testInfo.project.name);
  await expect(page).toHaveURL(/\/wallet\/transactions$/);
  await expect(page.getByRole("heading", { name: "Automatic issuer sync", level: 2 })).toBeVisible();
  await expect(page.getByText("Issuer sync not configured")).toBeVisible();
  await page.goto("/integrations");
  coverage = page.getByRole("region", { name: "Cross-check an Amazon archive" });
  await activateControl(page, coverage.getByRole("link", { name: "Review Gmail setup" }), testInfo.project.name);
  await expect(page).toHaveURL(/\/integrations#gmail-connector$/);
  await expect(page.locator("#gmail-connector")).toBeInViewport();
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Import inbox" })).toBeVisible();
  workspaceState = "ready";
  await page.goto("/integrations");
  coverage = page.getByRole("region", { name: "Cross-check an Amazon archive" });
  await expect(coverage.getByRole("combobox", { name: "Amazon account" })).toHaveValue(sourceAccountId);
  await expect(coverage.getByRole("combobox", { name: "Imported archive" })).toHaveValue(inventoryArtifactId);
  await expect(coverage.locator('input[type="text"], input[type="date"]')).toHaveCount(0);
  await expect(coverage.getByLabel("This archive belongs to the selected Amazon account")).not.toBeChecked();
  expect(await page.evaluate(() => {
    const confirmation = document.querySelector(".source-coverage-confirm");
    const action = document.querySelector(".source-coverage-submit");
    return Boolean(confirmation && action && (confirmation.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING));
  })).toBe(true);
  const compare = coverage.getByRole("button", { name: "Compare orders" });
  await expect(compare).toBeDisabled();
  await activateControl(page, coverage.getByLabel("This archive belongs to the selected Amazon account"), testInfo.project.name, "check");
  await expect(compare).toBeEnabled();
  await compare.scrollIntoViewIfNeeded();
  const scrollBeforeSave = await page.evaluate(() => window.scrollY);
  await activateControl(page, compare, testInfo.project.name);
  const submittedBody = JSON.parse(submitted);
  expect(submittedBody).toMatchObject({ sourceAccountId, inventoryArtifactId, sameAmazonAccountConfirmed: true });
  expect(submittedBody).not.toHaveProperty("expectedOrders");
  expect(submittedBody).not.toHaveProperty("startDate");
  await expect(coverage.getByRole("status").filter({ hasText: "Comparison saved and added below." })).toBeVisible();
  await expect(coverage.getByLabel("This archive belongs to the selected Amazon account")).toBeChecked();
  await expect(compare).toBeEnabled();
  await expect(coverage.getByRole("status").filter({ hasText: "Comparison saved and added below." })).toBeVisible();
  await expect(coverage).toContainText("1 missing");
  await expect(coverage).toContainText("1 unresolved");
  await expect(coverage.getByText(missingOrderId)).toBeVisible();
  await expect(coverage.getByText(unresolvedOrderId)).toBeVisible();
  await expect(coverage.getByLabel("In archive, not observed in Gmail")).toBeVisible();
  await expect(coverage.getByRole("button", { name: "Hide differences" })).toHaveAttribute("aria-expanded", "true");
  await expect(coverage).toContainText("A match never proves complete retailer history.");
  await expect(coverage.locator(".source-coverage-footnote")).toHaveCount(0);
  const savedReport = coverage.locator(`#source-coverage-report-${report.coverageRef}`);
  const reportSummary = savedReport.locator(".source-coverage-report-main");
  await expect(reportSummary).toBeInViewport();
  await expect(savedReport).toHaveCount(1);
  const scrollAfterSave = await page.evaluate(() => window.scrollY);
  expect(scrollAfterSave).toBeGreaterThan(scrollBeforeSave);
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  if (viewportWidth <= 767) {
    expect(await compare.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    const overflowing = await coverage.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflowing).toBe(false);
    const summaryBounds = await reportSummary.boundingBox();
    const chromeBounds = await Promise.all([
      page.locator(".topbar").boundingBox(),
      page.locator(".mobile-nav").boundingBox(),
    ]);
    expect(summaryBounds).not.toBeNull();
    expect(summaryBounds.y).toBeGreaterThanOrEqual((chromeBounds[0]?.y ?? 0) + (chromeBounds[0]?.height ?? 0));
    expect(summaryBounds.y + summaryBounds.height).toBeLessThanOrEqual(chromeBounds[1]?.y ?? Number.POSITIVE_INFINITY);
  }
  await expect(savedReport).toBeInViewport();
  // The report is captured after a form submission that leaves the mouse at
  // the submit control. Auto-scroll can place that same pointer over a result
  // row on phones, so move to the inert page gutter before visual evidence.
  await page.mouse.move(1, 1);
  await page.screenshot({ path: `evidence/screens/purchase-source-coverage-${testInfo.project.name}.png`, fullPage: false });
  const differences = coverage.locator(".source-coverage-differences");
  await differences.scrollIntoViewIfNeeded();
  if (viewportWidth <= 767) {
    const nav = page.locator(".mobile-nav");
    const contentAboveNavigation = await differences.evaluate((element) => {
      const navigation = document.querySelector(".mobile-nav");
      return !navigation || element.getBoundingClientRect().bottom <= navigation.getBoundingClientRect().top;
    });
    expect(contentAboveNavigation).toBe(true);
  }
  await expect(differences).toBeInViewport();
  // Keep the image contract on the neutral post-save surface; keyboard focus
  // is verified by the Enter submission path above and remains visible in use.
  await compare.evaluate((element) => element.blur());
  await page.screenshot({ path: `evidence/screens/purchase-source-coverage-differences-${testInfo.project.name}.png`, fullPage: false });
  // Anchor each crop to an integer viewport origin; long-page scroll offsets
  // otherwise round fractional element bounds differently between browsers.
  const positionForVisualCapture = async (locator) => {
    await locator.evaluate((element) => {
      const top = Math.round(element.getBoundingClientRect().top + window.scrollY - 96);
      window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
    });
    await expect(locator).toBeInViewport();
  };
  const coverageForm = coverage.locator(".source-coverage-form");
  await positionForVisualCapture(coverageForm);
  // Native select/checkbox rendering and font antialiasing drift slightly by browser build;
  // keep this tolerance local to these three controls-heavy captures, not the visual suite.
  const coverageVisualOptions = { animations: "disabled", caret: "hide", maxDiffPixelRatio: 0.05 };
  await expect(coverageForm).toHaveScreenshot(`purchase-source-coverage-form-${renderingMode}.png`, coverageVisualOptions);
  await positionForVisualCapture(reportSummary);
  const captureWidth = page.viewportSize().width;
  await expect(page).toHaveScreenshot(`purchase-source-coverage-summary-${renderingMode}.png`, {
    ...coverageVisualOptions, clip: { x: 0, y: 96, width: captureWidth, height: viewportWidth <= 767 ? 84 : 112 },
  });
  const differenceList = coverage.locator(".source-coverage-differences");
  await positionForVisualCapture(differenceList);
  await expect(page).toHaveScreenshot(`purchase-source-coverage-differences-${renderingMode}.png`, {
    ...coverageVisualOptions, clip: { x: 0, y: 96, width: captureWidth, height: viewportWidth <= 767 ? 232 : 112 },
  });
  await activateControl(page, coverage.getByRole("button", { name: "Hide differences" }), testInfo.project.name);
  await expect(coverage.getByText(missingOrderId)).toHaveCount(0);
});

test("T-PL035-SOURCE-REGISTER-02 PL035: owner can inspect source authority, scope, cost and coverage in one private disclosure", async ({ page }, testInfo) => {
  await seedOwnerPrivatePreview();
  await page.goto("/integrations");
  const register = page.getByTestId("gmail-source-register").first();
  await expect(register).toBeVisible();
  const summary = register.locator("summary");
  await expect(summary).toContainText("Source register");
  await activateControl(page, summary, testInfo.project.name);
  const sourceRows = register.locator("dl > div");
  await expect(sourceRows).toHaveCount(7);
  await expect(sourceRows.nth(0)).toContainText("Household owner");
  await expect(sourceRows.nth(1)).toContainText("Account-holder-approved Google OAuth · read-only");
  await expect(sourceRows.nth(2)).toContainText("Active");
  await expect(sourceRows.nth(3)).toContainText("Selected order and lifecycle email");
  await expect(sourceRows.nth(4)).toContainText("Order confirmation mail");
  await expect(sourceRows.nth(5)).toContainText("No paid API or service dependency recorded");
  await expect(sourceRows.nth(6)).toContainText("Unknown · a successful read covers only the selected search");
  await expect(register).not.toContainText(/orders@amazon|@gmail\.com|encrypted_token_bundle|source_identity/i);
  await register.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 94;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  });
  await expect(summary).toBeInViewport();
  if (await page.evaluate(() => window.innerWidth <= 767)) {
    expect(await summary.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  }
  await page.screenshot({ path: `evidence/screens/gmail-source-register-${testInfo.project.name}.png`, fullPage: false });
});
