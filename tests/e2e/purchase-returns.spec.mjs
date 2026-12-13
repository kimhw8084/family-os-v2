import { activateControl } from "../helpers/activate-control.ts";
import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { createEncryptedArtifactStore } from '../../packages/platform/artifacts/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';
import { createArtifactMetadata, createImportBatch } from '../../packages/platform/sources/index.mjs';
import { openDatabase } from '../../packages/platform/db/index.mjs';
import { createPurchaseRepository } from '../../packages/modules/purchases/repository.mjs';
import { createWalletRepository } from '../../packages/modules/wallet/persistence.mjs';
import { validateWalletLedgerRecord } from '../../packages/modules/wallet/src/ledger-workflow.ts';
import { processPendingPurchaseWalletEffects } from '../../packages/modules/purchases/refund-wallet-effects.mjs';

const NOW = '2026-11-26T12:00:00.000Z';
const SYNTHETIC_QR_PAYLOAD = 'FAMILY OS SYNTHETIC TEST CODE — NOT A MERCHANT RETURN AUTHORIZATION';


function makeCleanSyntheticArtifact(db, principal, { mimeType, label }) {
  const unique = randomUUID();
  const contentSha256 = createHash('sha256').update(`${label}:${unique}`).digest('hex');
  const batch = createImportBatch(db, principal, {
    idempotencyKey: `e2e-${unique}`,
    contentSha256,
    inputMime: mimeType,
    inputSizeBytes: 64,
    parserId: 'synthetic.e2e_fixture',
    parserVersion: '1',
    now: NOW,
  });
  const blobRef = `blob:${randomUUID()}`;
  const artifact = createArtifactMetadata(db, principal, {
    importBatchId: batch.importBatchId,
    contentSha256,
    sniffedMimeType: mimeType,
    declaredMimeType: mimeType,
    byteSize: 64,
    receivedAt: NOW,
    capturedAt: NOW,
    encryptedBlobRef: blobRef,
    now: NOW,
  });
  db.prepare(`INSERT INTO encrypted_artifact_blobs
    (blob_ref, artifact_id, household_id, owner_id, idempotency_key, byte_size, file_name, storage_state, stored_at)
    VALUES (?, ?, ?, ?, ?, 64, ?, 'present', ?)`)
    .run(blobRef, artifact.artifactId, principal.householdId, principal.userId,
      `fixture-${artifact.artifactId}`, `blob-${randomUUID()}.json`, NOW);
  db.prepare(`INSERT INTO artifact_scan_evidence
    (scan_id, artifact_id, household_id, owner_id, content_sha256, engine_id, engine_version, signature_version, verdict, detail_code, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'synthetic-e2e', '1', 'fixture-only', 'clean', 'synthetic_fixture_only', ?)`)
    .run(randomUUID(), artifact.artifactId, principal.householdId, principal.userId, contentSha256, NOW);
  db.prepare("UPDATE source_artifacts SET malware_scan_status = 'clean' WHERE artifact_id = ?").run(artifact.artifactId);
  return { ...artifact, batchId: batch.importBatchId };
}

async function seedReturnJourney(projectName, { itemAmountMinor = 2199, bonusPurchaseActivityRef = null, expectedRefundMinor = null, sourceTransactionId = null } = {}) {
  const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
  if (!dataDirectory) throw new Error('The isolated Playwright data directory is required');
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try {
    db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey });
  } finally {
    databaseKey.fill(0);
  }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error('Synthetic owner bootstrap is required before seeding returns');
    const principal = resolvePrincipal(db, membership);
    const orderArtifact = makeCleanSyntheticArtifact(db, principal, { mimeType: 'text/csv', label: 'synthetic-order' });
    const evidenceArtifact = makeCleanSyntheticArtifact(db, principal, { mimeType: 'image/png', label: 'synthetic-return-evidence' });
    const mailEvidenceArtifact = expectedRefundMinor === null ? null
      : makeCleanSyntheticArtifact(db, principal, { mimeType: 'message/rfc822', label: 'synthetic-mail-refund-notice' });
    const repository = createPurchaseRepository(db, payloadCrypto.cryptor);
    const sourceHash = db.prepare('SELECT content_sha256 AS hash FROM source_artifacts WHERE artifact_id = ?').get(orderArtifact.artifactId).hash;
    const itemName = `Synthetic return item ${projectName} ${randomUUID().slice(0, 8)}`;
    const provenance = { sourceId: 'synthetic.e2e_fixture', evidenceId: orderArtifact.artifactId, capturedAt: NOW };
    const observed = (value) => ({ value, status: 'unverified', reason: null, provenance });
    const unknown = (reason) => ({ value: null, status: 'unknown', reason, provenance });
    const review = await repository.createImportReview(principal, {
      importBatchId: orderArtifact.batchId,
      sourceArtifactId: orderArtifact.artifactId,
      normalizedObservations: {
        source: { evidenceId: orderArtifact.artifactId, contentSha256: sourceHash, capturedAt: NOW },
        coverage: { orderHistory: {
          value: null,
          status: 'unknown',
          reason: 'Synthetic test fixture has no live source coverage',
          provenance: { sourceId: 'synthetic.e2e_fixture', evidenceId: orderArtifact.artifactId, capturedAt: NOW },
        } },
      },
      orders: [{
        payload: { sourceOrderId: observed(`SYN-${randomUUID()}`), merchant: unknown('synthetic fixture does not verify merchant identity') },
        items: [{ payload: {
          itemName: observed(itemName),
          amountMinor: observed(itemAmountMinor),
          currency: observed('USD'),
          quantity: 1,
          deliveryDate: unknown('synthetic fixture has no delivery date'),
          returnDeadline: unknown('synthetic fixture has no item-specific deadline'),
          returnEligibility: unknown('synthetic fixture has no item-specific merchant authorization'),
          dropOffEligibility: unknown('synthetic fixture has no authorized return method'),
        } }],
      }],
      now: NOW,
    });
    const [order] = await repository.listOrders(principal, review.reviewRef);
    repository.confirmOrder(principal, { orderRef: order.orderRef, expectedVersion: order.version, clientActionId: `e2e-confirm-${randomUUID()}`, now: NOW });
    const [item] = await repository.listItems(principal, order.orderRef);
    await repository.decideItem(principal, { itemRef: item.itemRef, expectedVersion: item.version, clientActionId: `e2e-return-${randomUUID()}`, state: 'return', now: NOW });
    const [intent] = repository.returnIntents(principal, item.itemRef);
    let refundExpectationRef = null;
    let merchantReturnId = null;
    if (expectedRefundMinor !== null) {
      if (typeof bonusPurchaseActivityRef !== 'string') throw new Error('A synthetic bonus purchase reference is required for this return forecast');
      merchantReturnId = `SYN-RETURN-${randomUUID()}`;
      const returnCase = await repository.createReturnCase(principal, {
        intentRef: intent.intentRef,
        expectedItemVersion: item.version + 1,
        clientActionId: `e2e-case-${randomUUID()}`,
        merchantReturnId,
        methods: [{ methodId: 'owner-mail', name: 'Owner-reported mail', kind: 'mail', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: true }],
        now: NOW,
      });
      const expectation = await repository.createRefundExpectation(principal, {
        caseRef: returnCase.caseRef,
        clientActionId: `e2e-refund-expectation-${randomUUID()}`,
        tenderKind: 'cash_card',
        currency: 'USD',
        expectedGrossMinor: expectedRefundMinor,
        confirmedDeductionMinor: 0,
        merchantReturnId,
        sourceTransactionId,
        originalPurchaseActivityRef: bonusPurchaseActivityRef,
        sourceEvidenceRef: evidenceArtifact.artifactId,
        now: NOW,
      });
      refundExpectationRef = expectation.expectationRef;
    }
    return { itemName, evidenceArtifactId: evidenceArtifact.artifactId, orderArtifactId: orderArtifact.artifactId, mailEvidenceArtifactId: mailEvidenceArtifact?.artifactId ?? null,
      importBatchId: orderArtifact.batchId, itemRef: item.itemRef, intentRef: intent.intentRef, refundExpectationRef, merchantReturnId };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function openRetailerDetails(item, projectName) {
  const toggle = item.getByRole('button', { name: 'Add retailer details' });
  if (await toggle.isVisible()) await activate(toggle, projectName);
}

async function runPurchaseWalletEffects() {
  const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
  if (!dataDirectory) throw new Error('The isolated Playwright data directory is required');
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error('Synthetic owner bootstrap is required before processing wallet effects');
    return await processPendingPurchaseWalletEffects(db, {
      purchaseRepository: createPurchaseRepository(db, payloadCrypto.cryptor),
      walletRepository: createWalletRepository(db, payloadCrypto.cryptor),
    }, { now: NOW });
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function drainPurchaseWalletEffects(maxTicks = 5) {
  let result = null;
  for (let tick = 0; tick < maxTicks; tick += 1) {
    result = await runPurchaseWalletEffects();
    if (result.remaining === 0 || result.processed === 0) break;
  }
  return result;
}

async function seedPendingOrderReview(projectName, { withDuplicateAmazonSource = false, withConfirmedReturnReminder = false, includeProductDetails = false, withPaymentReference = false } = {}) {
  const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
  if (!dataDirectory) throw new Error('The isolated Playwright data directory is required');
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error('Synthetic owner bootstrap is required before seeding an order review');
    const principal = resolvePrincipal(db, membership);
    const artifact = makeCleanSyntheticArtifact(db, principal, { mimeType: 'text/csv', label: 'synthetic-pending-order' });
    const repository = createPurchaseRepository(db, payloadCrypto.cryptor);
    const sourceHash = db.prepare('SELECT content_sha256 AS hash FROM source_artifacts WHERE artifact_id = ?').get(artifact.artifactId).hash;
    const suffix = randomUUID().slice(0, 8);
    const itemName = `Synthetic decision item ${projectName} ${suffix}`;
    const orderId = withDuplicateAmazonSource ? '111-2222222-3333333' : `SYN-DECISION-${suffix}`;
    const provenance = { sourceId: 'synthetic.e2e_fixture', evidenceId: artifact.artifactId, capturedAt: NOW };
    const observed = (value) => ({ value, status: 'unverified', reason: null, provenance });
    const unknown = (reason) => ({ value: null, status: 'unknown', reason, provenance });
    const review = await repository.createImportReview(principal, {
      importBatchId: artifact.batchId,
      sourceArtifactId: artifact.artifactId,
      normalizedObservations: {
        source: { evidenceId: artifact.artifactId, contentSha256: sourceHash, capturedAt: NOW },
        coverage: { status: 'unknown', reason: 'Synthetic fixture does not establish source completeness.' },
      },
      orders: [{
        payload: {
          sourceOrderId: observed(orderId),
          merchantOrderId: observed(orderId),
          merchant: withPaymentReference ? observed('Amazon Marketplace') : unknown('merchant_identity_not_authenticated'),
          retailerAccount: unknown('gmail_source_identity_is_not_verified_as_a_retailer_account'),
          purchaser: unknown('mailbox_owner_does_not_establish_who_placed_the_order'),
          seller: unknown('supported_order_email_does_not_establish_order_seller'),
          paymentReference: withPaymentReference ? observed('Visa •••• 1234') : unknown('payment_reference_not_explicitly_supplied_by_supported_order_email'),
          carrierTrackingReference: unknown('carrier_tracking_reference_is_a_separate_lifecycle_fact'),
          orderDate: withPaymentReference ? observed('2026-11-20') : unknown('synthetic fixture has no order date'),
          orderTotalMinor: observed(3000),
          currency: observed('USD'),
          sourceCoverage: unknown('synthetic fixture does not establish complete order inventory'),
        },
        items: [1, 2].map((unitOrdinal) => ({ payload: {
          sourceLineId: observed(`synthetic-line:${sourceHash.slice(0, 16)}:1`),
          sourceLineOrdinal: observed(1),
          itemName: observed(itemName), amountMinor: observed(1500), currency: observed('USD'),
          sourceQuantity: observed(2), unitOrdinal: observed(unitOrdinal),
          variant: unknown('variant_not_supplied_by_supported_email'),
          seller: includeProductDetails ? observed('Synthetic seller') : unknown('seller_not_supplied_by_supported_email'),
          fulfillmentMethod: includeProductDetails ? observed('Seller fulfilled') : unknown('item_fulfillment_method_not_supplied_by_supported_email'),
          condition: includeProductDetails ? observed('New') : unknown('item_condition_not_supplied_by_supported_email'),
          sku: unknown('sku_not_supplied_by_supported_email'),
          asin: unknown('asin_not_supplied_by_supported_email'),
          deliveryDate: unknown('synthetic fixture has no item-specific delivered date'),
          returnDeadline: withConfirmedReturnReminder && unitOrdinal === 2
            ? { value: '2026-11-29', status: 'confirmed', provenance }
            : unknown('synthetic fixture has no item-specific return deadline'),
          returnEligibility: unknown('synthetic fixture has no merchant eligibility'),
          eligibleReturnMethods: unknown('synthetic fixture has no authorized return method'),
          dropOffEligibility: unknown('synthetic fixture has no authorized drop-off eligibility'),
        } })),
      }],
      now: NOW,
    });
    if (withDuplicateAmazonSource) {
      const forwarded = makeCleanSyntheticArtifact(db, principal, { mimeType: 'message/rfc822', label: 'synthetic-forwarded-amazon-order' });
      const forwardedHash = db.prepare('SELECT content_sha256 AS hash FROM source_artifacts WHERE artifact_id = ?').get(forwarded.artifactId).hash;
      const forwardedProvenance = { sourceId: 'synthetic.e2e_forwarded_fixture', evidenceId: forwarded.artifactId, capturedAt: NOW };
      const forwardedFact = (value) => ({ value, status: 'unverified', reason: null, provenance: forwardedProvenance });
      const forwardedUnknown = (reason) => ({ value: null, status: 'unknown', reason, provenance: forwardedProvenance });
      const duplicate = await repository.createImportReview(principal, {
        importBatchId: forwarded.batchId,
        sourceArtifactId: forwarded.artifactId,
        normalizedObservations: {
          source: { evidenceId: forwarded.artifactId, contentSha256: forwardedHash, capturedAt: NOW },
          coverage: { status: 'unknown', reason: 'Synthetic forwarded source does not establish complete order inventory.' },
        },
        orders: [{
          payload: {
            sourceOrderId: forwardedFact(orderId),
            merchant: forwardedUnknown('synthetic fixture does not authenticate merchant identity'),
            orderDate: forwardedUnknown('synthetic fixture has no order date'),
            orderTotalMinor: forwardedFact(3000),
            currency: forwardedFact('USD'),
            sourceCoverage: forwardedUnknown('synthetic fixture does not establish complete order inventory'),
          },
          items: [],
        }],
        now: NOW,
      });
      if (!duplicate.duplicate || duplicate.reviewRef !== review.reviewRef || duplicate.duplicateOrderCount !== 1) {
        throw new Error('Synthetic forwarded Amazon source must deduplicate to the one owner-scoped order');
      }
    }
    const [seededOrder] = await repository.listOrders(principal, review.reviewRef);
    if (withConfirmedReturnReminder) {
      repository.confirmOrder(principal, { orderRef: seededOrder.orderRef, expectedVersion: seededOrder.version,
        clientActionId: `e2e-reminder-confirm-${randomUUID()}`, now: NOW });
      const scheduled = repository.scheduleDecisionReminders({ now: NOW, limit: 500 });
      if (scheduled.created !== 1) throw new Error('Exact confirmed synthetic date must schedule exactly one owner reminder');
    }
    const seededItems = await repository.listItems(principal, seededOrder.orderRef);
    if (seededItems.length !== 2) throw new Error('Synthetic order fixture must contain exactly two item units');
    return { reviewRef: review.reviewRef, sourceArtifactRef: artifact.artifactId, orderId, itemName, orderRef: seededOrder.orderRef, keepItemRef: seededItems[0].itemRef, targetItemRef: seededItems[1].itemRef };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function seedPaymentCandidate(projectName) {
  const orderFixture = await seedPendingOrderReview(projectName, { withDuplicateAmazonSource: true, withPaymentReference: true });
  const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error('Synthetic owner bootstrap is required before seeding a Wallet payment');
    const principal = resolvePrincipal(db, membership);
    const source = makeCleanSyntheticArtifact(db, principal, { mimeType: 'image/png', label: `synthetic-payment-evidence-${projectName}` });
    const wallet = createWalletRepository(db, payloadCrypto.cryptor);
    const accountRef = randomUUID();
    wallet.createWalletRecord(principal, {
      recordRef: accountRef, recordType: 'card_account', schemaVersion: 1, status: 'active', clientActionId: `e2e-pay-card-${randomUUID()}`, now: NOW,
      data: { issuerId: 'synthetic_issuer', productId: 'synthetic_card', issuerRef: 'synthetic-issuer', productRef: 'synthetic-card', ownerId: principal.userId, lifecycle: 'active', openedOn: '2026-01-01', lastFour: '1234' },
    });
    wallet.createWalletRecord(principal, {
      recordRef: randomUUID(), recordType: 'account_party', schemaVersion: 1, status: 'active', clientActionId: `e2e-pay-party-${randomUUID()}`, now: NOW,
      data: { accountId: accountRef, memberId: principal.userId, role: 'primary', validFrom: '2026-01-01', validTo: null,
        sourceEvidenceRef: source.artifactId, sourceLabel: 'Synthetic owner-confirmed cardholder evidence',
        evidenceState: 'confirmed', ownerConfirmed: true },
    });
    const ledgerEntryRef = randomUUID();
    const ledger = validateWalletLedgerRecord(ledgerEntryRef, {
      accountRef, memberId: principal.userId, kind: 'purchase_principal', amount: '30.00', currency: 'USD', posting: 'posted',
      merchantName: 'Amazon Marketplace',
      date: '2026-11-20', reversalOf: null, sourceEvidenceRef: source.artifactId, sourceLabel: 'Synthetic owner-imported statement',
      sourceAsOf: '2026-11-21', evidenceState: 'confirmed', ownerConfirmed: true,
    }, { now: NOW, evidenceAvailable: true, existingEntries: [], economicKey: `e2e-payment-${projectName}-economic`, sourceIdentity: `e2e-statement-${projectName}` });
    wallet.createWalletRecord(principal, {
      recordRef: ledgerEntryRef, recordType: 'ledger_entry', schemaVersion: 1, status: 'active', data: ledger,
      clientActionId: `e2e-pay-ledger-${randomUUID()}`, now: NOW,
    });
    return { ...orderFixture, ledgerEntryRef };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function preparePaymentRecommendation() {
  const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const membership = db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get();
    if (!membership) throw new Error('Synthetic owner bootstrap is required to prepare the payment review');
    const repository = createPurchaseRepository(db, payloadCrypto.cryptor);
    const wallet = createWalletRepository(db, payloadCrypto.cryptor);
    return await repository.preparePaymentRecommendations(wallet, { now: NOW, limit: 10_000 });
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function seedTripPackage(projectName, { withLabel = false } = {}) {
  const fixture = await seedReturnJourney(projectName);
  const dataDirectory = process.env.FAMILY_OS_E2E_DATA_DIR;
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  let db;
  try { db = openDatabase(join(dataDirectory, 'family-os.sqlite3'), { encryptionKey: databaseKey }); }
  finally { databaseKey.fill(0); }
  try {
    const principal = resolvePrincipal(db, db.prepare(`SELECT user_id AS userId, household_id AS householdId
      FROM household_memberships WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1`).get());
    const repository = createPurchaseRepository(db, payloadCrypto.cryptor);
    let labelArtifactId = null;
    let labelContentSha256 = null;
    let artifactStore = null;
    if (withLabel) {
      artifactStore = createEncryptedArtifactStore(db, {
        directory: join(dataDirectory, 'artifacts'), cryptor: payloadCrypto.cryptor,
      });
      const labelBytes = await QRCode.toBuffer(SYNTHETIC_QR_PAYLOAD, { errorCorrectionLevel: 'M', margin: 4, width: 384 });
      const decodedFixture = PNG.sync.read(labelBytes);
      const decodedQr = jsQR(decodedFixture.data, decodedFixture.width, decodedFixture.height);
      expect(decodedQr?.data).toBe(SYNTHETIC_QR_PAYLOAD);
      labelContentSha256 = createHash('sha256').update(labelBytes).digest('hex');
      try {
        const imported = await artifactStore.store(principal, {
          bytes: labelBytes, idempotencyKey: `e2e-return-mode-${randomUUID()}`,
          importBatchId: fixture.importBatchId, sniffedMimeType: 'image/png', declaredMimeType: 'image/png',
          receivedAt: NOW, capturedAt: NOW, now: NOW,
        });
        labelArtifactId = imported.artifactId;
        await artifactStore.scan(principal, imported.artifactId, async () => ({
          engineId: 'test-fixture', engineVersion: '1', signatureVersion: 'fixture-only',
          verdict: 'clean', detailCode: 'synthetic_fixture_clean',
        }));
      } finally { labelBytes.fill(0); }
    }
    const itemVersion = db.prepare('SELECT version FROM entity_registry WHERE entity_ref = ?').get(fixture.itemRef).version;
    const reported = await repository.createReturnCase(principal, {
      intentRef: fixture.intentRef, expectedItemVersion: itemVersion, clientActionId: `e2e-trip-case-${randomUUID()}`,
      merchantReturnId: `SYN-TRIP-RMA-${randomUUID().slice(0, 8)}`,
      methods: [{ methodId: 'owner-mail', name: 'Synthetic owner-reported mail', kind: 'mail', feeMinor: null, feeCurrency: 'USD', packageRequired: true, labelRequired: withLabel }],
      now: NOW,
    });
    const selected = await repository.selectReturnMethod(principal, {
      caseRef: reported.caseRef, expectedVersion: reported.version, clientActionId: `e2e-trip-method-${randomUUID()}`, methodId: 'owner-mail', now: NOW,
    });
    const pkg = await repository.createReturnPackage(principal, {
      caseRef: reported.caseRef, expectedVersion: selected.version, clientActionId: `e2e-trip-package-${randomUUID()}`,
      methodId: 'owner-mail', ...(labelArtifactId ? { labelArtifactRef: labelArtifactId } : {}), now: NOW,
    });
    let tripRef = null;
    if (withLabel) {
      const planned = await repository.saveReturnTripPlan(principal, {
        clientActionId: `e2e-trip-plan-${randomUUID()}`, packageRefs: [pkg.packageRef], plannedDate: '2026-11-30', currency: 'USD', now: NOW,
      });
      tripRef = planned.tripRef;
      const verifiedArtifact = await repository.returnModeArtifact(principal, tripRef, pkg.packageRef, NOW);
      const verifiedBytes = await artifactStore.read(principal, verifiedArtifact.artifactId);
      verifiedBytes.bytes.fill(0);
    }
    return { ...fixture, packageRef: pkg.packageRef, labelArtifactId, labelContentSha256, tripRef };
  } finally {
    db.close();
    payloadCrypto.close();
  }
}

async function activate(button, projectName) {
  await activateControl(button.page(), button, projectName);
}

test('PR037: owner inbox shows the derived decision date and opens the exact purchase item', async ({ page }, testInfo) => {
  const fixture = await seedPendingOrderReview(testInfo.project.name, { withConfirmedReturnReminder: true });
  await page.goto('/actions');
  const reminder = page.locator('li').filter({ has: page.locator(`a[href="/orders?itemRef=${fixture.targetItemRef}"]`) });
  await expect(reminder.getByRole('heading', { name: 'Decide whether to return this item' })).toBeVisible();
  await expect(reminder.locator('time').nth(0)).toHaveAttribute('datetime', '2026-11-26');
  await expect(reminder.locator('time').nth(0)).toHaveText('Nov 26, 2026');
  await expect(reminder.locator('time').nth(1)).toHaveAttribute('datetime', '2026-11-29');
  await expect(reminder).toContainText('3-day decision buffer');
  await expect(reminder.getByRole('link', { name: 'Review item' })).toBeVisible();
  await page.screenshot({ path: `evidence/screens/return-decision-reminder-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
  await activate(reminder.getByRole('link', { name: 'Review item' }), testInfo.project.name);
  await expect(page).toHaveURL(new RegExp(`/orders\\?itemRef=${fixture.targetItemRef}`));
  await expect(page.locator('.order-item')).toContainText('Return-by date: 2026-11-29');
});

test('Action inbox keeps a failed load distinct from a successful queue and can retry', async ({ page }, testInfo) => {
  let failFirstRead = true;
  await page.route('**/api/v1/actions', async (route) => {
    if (failFirstRead) {
      failFirstRead = false;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'synthetic temporary failure' }) });
      return;
    }
    await route.continue();
  });
  await page.goto('/actions');
  const loadError = page.getByRole('alert').filter({ hasText: 'Actions are temporarily unavailable.' });
  await expect(loadError).toBeVisible();
  await expect(page.getByText('Nothing needs attention yet.')).toHaveCount(0);
  await page.screenshot({ path: `evidence/screens/action-inbox-load-error-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
  await activate(page.getByRole('button', { name: 'Try again' }), testInfo.project.name);
  await expect(page.locator('ol[aria-label="Open household actions"]')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Actions are temporarily unavailable.' })).toHaveCount(0);
});

test('PR126: empty refund workflow shows the exact next step instead of a blocked form', async ({ page }, testInfo) => {
  await page.goto('/refunds');
  const expected = page.locator('#record-expected-refund');
  await expect(expected.getByText('No return case yet.')).toBeVisible();
  await expect(page.getByText('Source coverage: Owner reports only. Mailbox notices are review hints; bank posting and return feeds are not connected.')).toBeVisible();
  await expect(expected.getByRole('link', { name: 'Review orders' })).toHaveAttribute('href', '/orders');
  await expect(expected).toContainText('Choose an exact order item and confirm its return before recording a refund.');
  await expect(expected.locator('form')).toHaveCount(0);
  await expect(page.locator('#report-refund-event')).toHaveCount(0);
  await expect(page.locator('#confirm-refund-allocation')).toHaveCount(0);

  const dimensions = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: window.innerWidth }));
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  if (testInfo.project.name.endsWith('mobile')) {
    const mobileNav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(mobileNav).toBeVisible();
    const overlap = await page.evaluate(() => {
      const action = document.querySelector('#record-expected-refund a[href="/orders"]')?.getBoundingClientRect();
      const navigation = document.querySelector('.mobile-nav')?.getBoundingClientRect();
      return action && navigation ? action.bottom > navigation.top : true;
    });
    expect(overlap).toBe(false);
  }
  await page.screenshot({ path: `evidence/screens/refund-prerequisite-${testInfo.project.name}.png` });
  await expect(page).toHaveScreenshot('refund-prerequisite-empty.png', { animations: 'disabled', caret: 'hide' });
  await activateControl(page, expected.getByRole('link', { name: 'Review orders' }), testInfo.project.name);
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole('heading', { name: 'Orders', exact: true })).toBeVisible();
});

test('T-PL042 / CX001 / CX002: owner reviews purchase provenance and links a confirmed purchase without duplicating Wallet totals', async ({ page, request }, testInfo) => {
  testInfo.setTimeout(60_000);
  const fixture = await seedPaymentCandidate(testInfo.project.name);
  const beforeResponse = await request.get('/api/v1/wallet/ledger');
  expect(beforeResponse.status()).toBe(200);
  const before = await beforeResponse.json();
  await page.goto('/orders');
  const review = page.locator(`.import-card[data-review-ref="${fixture.reviewRef}"]`);
  await activate(review.getByRole('button', { name: 'Open orders' }), testInfo.project.name);
  const order = review.locator('.order-card').filter({ hasText: fixture.orderId });
  await expect(order).toContainText('pending review', { timeout: 15_000 });
  const sources = order.locator('.purchase-source-provenance');
  await expect(sources.locator('summary')).toHaveText('2 evidence sources');
  await activateControl(page, sources.locator('summary'), testInfo.project.name);
  await expect(sources).toContainText('First recorded source');
  await expect(sources).toContainText('Same explicit order reference');
  await sources.evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 96;
    window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  });
  const provenanceScreenshotDirectory = join(process.cwd(), 'evidence', 'screens');
  await mkdir(provenanceScreenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(provenanceScreenshotDirectory, `purchase-source-provenance-${testInfo.project.name}.png`), fullPage: false });
  const confirmResponse = page.waitForResponse((response) => response.url().endsWith(`/api/v1/purchases/orders/${fixture.orderRef}/confirm`));
  await activate(order.getByRole('button', { name: 'Confirm imported order' }), testInfo.project.name);
  expect((await confirmResponse).status()).toBe(200);
  const prepared = await preparePaymentRecommendation();
  expect(prepared.states.unique_exact_match).toBe(1);
  await page.reload();
  const refreshedReview = page.locator(`.import-card[data-review-ref="${fixture.reviewRef}"]`);
  await activate(refreshedReview.getByRole('button', { name: 'Open orders' }), testInfo.project.name);
  const refreshedOrder = refreshedReview.locator('.order-card').filter({ hasText: fixture.orderId });
  await expect(refreshedOrder).toContainText('The background worker prepared one exact card purchase match');
  const refreshedPaymentPanel = refreshedOrder.getByRole('region', { name: 'Payment and card links' });
  await activate(refreshedPaymentPanel.getByRole('button', { name: 'Review prepared match' }), testInfo.project.name);
  await expect(refreshedPaymentPanel).toContainText('The background worker prepared one exact card purchase match');
  await expect(refreshedPaymentPanel).toContainText('USD 30.00');
  await expect(refreshedPaymentPanel).toContainText('Issuer verification: not_connected');
  await expect(refreshedPaymentPanel.getByText('One exact candidate matches the merchant, masked card suffix, amount, currency and order date. Review it and confirm before linking.', { exact: true })).toBeVisible();
  await expect(refreshedPaymentPanel.getByLabel('Posted Wallet purchase')).toHaveValue(fixture.ledgerEntryRef);
  await expect(refreshedPaymentPanel.getByLabel('Allocated amount in minor units')).toHaveValue('3000');
  await expect(refreshedPaymentPanel.getByLabel(/I confirm the current owner-provided cardholder evidence/)).not.toBeChecked();
  const screenshotDirectory = join(process.cwd(), 'evidence', 'screens');
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `purchase-payment-links-worker-prepared-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
  await activateControl(page, refreshedPaymentPanel.getByLabel(/I confirm the current owner-provided cardholder evidence/), testInfo.project.name, 'check');
  const linkResponse = page.waitForResponse((response) => response.url().endsWith(`/api/v1/purchases/orders/${fixture.orderRef}/payments`) && response.request().method() === 'POST');
  await activate(refreshedPaymentPanel.getByRole('button', { name: 'Link payment' }), testInfo.project.name);
  const result = await linkResponse;
  expect(result.status(), await result.text()).toBe(200);
  await expect(refreshedPaymentPanel).toContainText('owner asserted match');
  await expect(refreshedPaymentPanel).toContainText('USD 30.00 · owner asserted');
  await expect(refreshedPaymentPanel.getByText('One exact candidate matches the merchant, masked card suffix, amount, currency and order date. Review it and confirm before linking.')).toHaveCount(0);
  await expect(refreshedPaymentPanel.locator('form.workspace-form')).toHaveCount(0);
  await expect(refreshedPaymentPanel.getByText('The order total is fully allocated. Existing links remain available above.', { exact: true })).toBeVisible();
  await expect(refreshedPaymentPanel.getByRole('button', { name: 'Correct link' })).toBeVisible();
  await expect(page.locator('.form-message')).toContainText('Saved an owner-confirmed link. It did not add a second Wallet ledger entry');
  const afterResponse = await request.get('/api/v1/wallet/ledger');
  expect(afterResponse.status()).toBe(200);
  const after = await afterResponse.json();
  expect(after.entries).toHaveLength(before.entries.length);
  expect(after.summaries).toEqual(before.summaries);
  await page.screenshot({ path: join(screenshotDirectory, `purchase-payment-links-owner-linked-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
});

test('T-PR011-ITEM-DETAILS-UI-01 / T-PR007/PR008/PR009 plus PR033, PR034, PR035, PR038, PR042, PR044, PR055, PR056, PR057, PR063, PR064: sourced product details and order identity stay distinct while timing tasks surface', async ({ page }, testInfo) => {
  testInfo.setTimeout(60_000);
  const fixture = await seedPendingOrderReview(testInfo.project.name, { includeProductDetails: true });
  await page.goto('/orders');
  const review = page.locator(`.import-card[data-review-ref="${fixture.reviewRef}"]`);
  await expect(review).toContainText('1 order · 2 item units');
  await activate(review.getByRole('button', { name: 'Open orders' }), testInfo.project.name);
  const order = review.locator('.order-card').filter({ hasText: fixture.orderId });
  await expect(order).toContainText('pending review', { timeout: 15_000 });
  await expect(order.getByRole('heading', { name: new RegExp(`Merchant order ${fixture.orderId}`) })).toBeVisible();
  const attribution = order.locator('.purchase-order-attribution');
  await activateControl(page, attribution.locator('summary'), testInfo.project.name);
  await expect(attribution).not.toContainText('Merchant order ID is shown above');
  await expect(attribution).toContainText('Purchaser');
  const purchaserUnknown = attribution.locator('[aria-label="Unknown. Mailbox does not confirm who ordered"]');
  await expect(purchaserUnknown).toHaveText('Unknown');
  await expect(purchaserUnknown).toHaveAttribute('title', 'Mailbox does not confirm who ordered');
  await expect(attribution).toContainText('Seller');
  const sellerUnknown = attribution.locator('[aria-label="Unknown. Seller is not identified"]');
  await expect(sellerUnknown).toHaveText('Unknown');
  await expect(attribution).toContainText('Payment reference');
  await expect(attribution).toContainText('Carrier tracking reference');
  if (testInfo.project.name.endsWith('mobile')) {
    expect(await attribution.locator('summary').evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  await attribution.evaluate((element) => {
    const summary = element.querySelector('summary');
    if (!summary) throw new Error('Attribution disclosure must have a summary');
    window.scrollTo({ top: Math.max(0, summary.getBoundingClientRect().top + window.scrollY - 80), behavior: 'instant' });
  });
  await page.screenshot({ path: `evidence/screens/purchase-order-attribution-${testInfo.project.name}.png`, fullPage: false });
  await activateControl(page, attribution.locator('summary'), testInfo.project.name);
  const confirmResponse = page.waitForResponse((response) => response.url().includes('/api/v1/purchases/orders/') && response.url().endsWith('/confirm'));
  await activate(order.getByRole('button', { name: 'Confirm imported order' }), testInfo.project.name);
  const confirm = await confirmResponse;
  expect(confirm.status()).toBe(200);
  await expect(page.getByRole('status')).toContainText('Saved privately. Family OS did not contact the merchant.');

  await activate(order.getByRole('button', { name: 'Load item units' }), testInfo.project.name);
  const units = order.locator('.order-item');
  await expect(units).toHaveCount(2);
  await expect(units.nth(0).locator('.unit-position')).toHaveText('Unit 1 of 2');
  await expect(units.nth(1).locator('.unit-position')).toHaveText('Unit 2 of 2');
  await expect(units.nth(0)).toContainText(fixture.itemName);
  await expect(units.nth(0)).toContainText('Return-by date: Unknown');
  await expect(units.nth(1)).toContainText('Return-by date: Unknown');
  const identifiers = units.nth(0).locator('.purchase-item-identifiers');
  await activateControl(page, identifiers.locator('summary'), testInfo.project.name);
  await expect(identifiers).toContainText('source line 1');
  await expect(identifiers).toContainText('Variant');
  await expect(identifiers.locator('[aria-label="Unknown. Not included in this message"]')).toHaveCount(3);
  await expect(identifiers).toContainText('Synthetic seller');
  await expect(identifiers).toContainText('Seller fulfilled');
  await expect(identifiers).toContainText('New');
  await expect(identifiers).toContainText('Fulfillment');
  await expect(identifiers).toContainText('Condition');
  await expect(identifiers).toContainText('SKU');
  await expect(identifiers).toContainText('ASIN');
  if (testInfo.project.name.endsWith('mobile')) {
    expect(await identifiers.locator('summary').evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  await identifiers.evaluate((element) => {
    const summary = element.querySelector('summary');
    if (!summary) throw new Error('Item identity disclosure must have a summary');
    window.scrollTo({ top: Math.max(0, summary.getBoundingClientRect().top + window.scrollY - 80), behavior: 'instant' });
  });
  await page.screenshot({ path: `evidence/screens/purchase-item-identifiers-${testInfo.project.name}.png`, fullPage: false });
  await activateControl(page, identifiers.locator('summary'), testInfo.project.name);
  await expect(units.nth(0)).toContainText('No verified deadline');

  const keepResponse = page.waitForResponse((response) => response.url().includes('/api/v1/purchases/items/') && response.request().method() === 'POST');
  await activate(units.nth(0).getByRole('button', { name: 'Mark keep' }), testInfo.project.name);
  expect((await keepResponse).status()).toBe(200);
  await expect(units.nth(0)).toContainText('Current unit choice: keep');
  const returnResponse = page.waitForResponse((response) => response.url().includes('/api/v1/purchases/items/') && response.request().method() === 'POST');
  const decisionReason = 'Wrong color; keep the matching second unit.';
  await activateControl(page, units.nth(1).getByText('Add a private note'), testInfo.project.name);
  await units.nth(1).getByLabel('Decision note').fill(decisionReason);
  await activate(units.nth(1).getByRole('button', { name: 'Mark return' }), testInfo.project.name);
  expect((await returnResponse).status()).toBe(200);
  await expect(units.nth(1)).toContainText('Current unit choice: return');
  await expect(units.nth(1)).toContainText(`Latest owner decision reason: ${decisionReason}`);
  await activate(units.nth(1).getByText('Record exact deadline evidence'), testInfo.project.name);
  const deadlinePanel = units.nth(1).locator('.deadline-evidence-panel');
  await expect(deadlinePanel).toContainText('Source is linked from this imported order.');
  await expect(deadlinePanel.getByLabel('Private source artifact ID')).toHaveCount(0);
  await units.nth(1).getByLabel('Deadline type').selectOption('drop_off_by');
  await units.nth(1).getByLabel('Exact local date').fill('2026-12-02');
  await units.nth(1).getByLabel('Date basis').selectOption('delivery');
  await units.nth(1).getByLabel('Where the date appears').fill('Order details > Return options');
  const deadlineResponse = page.waitForResponse((response) => response.url().includes('/api/v1/purchases/items/') && response.url().endsWith('/deadline'));
  await activate(units.nth(1).getByRole('button', { name: 'Save owner observation' }), testInfo.project.name);
  const deadlineResult = await deadlineResponse;
  expect(deadlineResult.status()).toBe(200);
  const deadlineBody = await deadlineResult.json();
  expect(deadlineBody.result.verification).toBe('owner_asserted');
  expect(deadlineBody.result.evidenceArtifactRef).toBe(fixture.sourceArtifactRef);
  expect(deadlineBody.externalActionSubmitted).toBe(false);
  await expect(page.getByRole('status')).toContainText('It remains unverified');
  await expect(units.nth(1)).toContainText('drop off by: 2026-12-02 · basis delivery · timezone unknown · owner reported, not independently verified');
  await expect(units.nth(1)).toContainText('No verified deadline');
  await units.nth(1).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/purchase-order-decisions-${testInfo.project.name}.png`, fullPage: false });
  await page.goto('/actions');
  await expect(page.locator(`li a[href="/orders?itemRef=${fixture.keepItemRef}"]`)).toHaveCount(0);
  const targetAction = page.locator('li').filter({ has: page.locator(`a[href="/orders?itemRef=${fixture.targetItemRef}"]`) });
  await expect(targetAction.getByRole('heading', { name: 'Review item return timing' })).toBeVisible();
  await expect(targetAction).toContainText('Timing unknown — verify the source');
  await page.screenshot({ path: `evidence/screens/purchase-deadline-review-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
  await activate(targetAction.getByRole('link', { name: 'Review item' }), testInfo.project.name);
  await expect(page).toHaveURL(/\/orders\?itemRef=[0-9a-f-]+/i);
  const targetUnit = page.locator('.order-item').filter({ hasText: 'Current unit choice: return' });
  await expect(targetUnit).toContainText('drop off by: 2026-12-02 · basis delivery · timezone unknown · owner reported, not independently verified');
  await expect(page.locator('.order-item')).toHaveCount(1);
  await page.screenshot({ path: `evidence/screens/purchase-deadline-review-target-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith("mobile") });
});

test('PR029 / PR071: an email date is a visible suggestion while retailer details stay progressive', async ({ page }, testInfo) => {
  const fixture = await seedReturnJourney(testInfo.project.name);
  await page.route('**/api/v1/purchases/returns', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const workspace = await response.json();
    workspace.intents = workspace.intents.map((intent) => intent.intentRef === fixture.intentRef ? {
      ...intent,
      itemObservation: {
        ...intent.itemObservation,
        deliveryDate: { value: null, status: 'unknown', reason: 'item_specific_delivered_date_not_found' },
        returnDeadline: { value: null, status: 'unknown', reason: 'item_specific_return_by_date_not_found' },
        returnEligibility: { value: null, status: 'unknown', reason: 'merchant_item_eligibility_not_established_by_email' },
      },
      returnDateCandidates: [{ kind: 'completion_deadline', date: '2026-12-04', source: 'gmail', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.evidenceArtifactId, capturedAt: NOW, status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_item_unmatched' }],
    } : intent);
    await route.fulfill({ response, json: workspace });
  });

  await page.goto('/returns');
  const item = page.locator('.import-card').filter({ hasText: fixture.itemName });
  await expect(item.getByText('No date confirmed for this item')).toBeVisible();
  await expect(item.getByText('No item deadline found')).toBeVisible();
  await expect(item.getByText('Email does not confirm eligibility')).toBeVisible();
  const details = item.getByRole('button', { name: 'Add retailer details' });
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await expect(item.getByLabel('Merchant return ID, if shown')).not.toBeVisible();
  const suggestion = item.getByRole('button', { name: /Use completion deadline · 2026-12-04 · Gmail · Synthetic mailbox/ });
  await expect(suggestion).toBeVisible();
  await expect(suggestion).toContainText('Order matched; item match unconfirmed · source unverified');
  await expect(suggestion).toHaveAccessibleName(/item match unconfirmed, source unverified/i);
  await page.screenshot({ path: `evidence/screens/pr029-return-summary-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
  await activate(suggestion, testInfo.project.name);
  await expect(item.getByRole('button', { name: 'Close retailer details' })).toHaveAttribute('aria-expanded', 'true');
  await expect(item.getByLabel('Return completion deadline')).toHaveValue('2026-12-04');
  await expect(item.getByLabel('Evidence for completion deadline')).toHaveValue(fixture.evidenceArtifactId);
  await expect(item.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i })).not.toBeChecked();
  const returnByFact = item.locator('dl[aria-label="Return facts"] > div:nth-child(2)');
  await expect(returnByFact).toContainText('Unknown');
  await expect(returnByFact).not.toContainText('2026-12-04');
  await page.screenshot({ path: `evidence/screens/pr029-return-date-suggestion-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
});

test('PR029 / PR071: an exact item-ASIN date prepopulates its evidence without confirming or submitting it', async ({ page }, testInfo) => {
  const fixture = await seedReturnJourney(testInfo.project.name);
  await page.route('**/api/v1/purchases/returns', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const workspace = await response.json();
    workspace.intents = workspace.intents.map((intent) => intent.intentRef === fixture.intentRef ? {
      ...intent,
      returnDateCandidates: [
        { kind: 'completion_deadline', date: '2026-12-04', source: 'gmail', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.evidenceArtifactId, capturedAt: NOW, status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
        { kind: 'completion_deadline', date: '2026-12-04', source: 'outlook', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.orderArtifactId, capturedAt: '2026-11-26T12:00:01.000Z', status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
      ],
    } : intent);
    await route.fulfill({ response, json: workspace });
  });

  await page.goto('/returns');
  const item = page.locator('.import-card').filter({ hasText: fixture.itemName });
  await expect(item.getByRole('button', { name: 'Add retailer details' })).toHaveAttribute('aria-expanded', 'false');
  await activate(item.getByRole('button', { name: 'Add retailer details' }), testInfo.project.name);
  await expect(item.getByLabel('Return completion deadline')).toHaveValue('2026-12-04');
  await expect(item.getByLabel('Evidence for completion deadline')).toHaveValue(fixture.orderArtifactId);
  await expect(item.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i })).not.toBeChecked();
  await expect(item.locator('input[type="date"]')).toHaveCount(2);
  await expect(item.locator('form.workspace-form')).toBeVisible();
  await expect(item.getByRole('button', { name: /Save owner-reported options/ })).toBeVisible();
  await item.getByLabel('Return completion deadline').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `evidence/screens/pr029-return-exact-item-prefill-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
});

test('PR029 / PR071: conflicting exact-item deadline candidates remain unselected', async ({ page }, testInfo) => {
  const fixture = await seedReturnJourney(testInfo.project.name);
  await page.route('**/api/v1/purchases/returns', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const workspace = await response.json();
    workspace.intents = workspace.intents.map((intent) => intent.intentRef === fixture.intentRef ? {
      ...intent,
      returnDateCandidates: [
        { kind: 'completion_deadline', date: '2026-12-04', source: 'gmail', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.evidenceArtifactId, capturedAt: NOW, status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
        { kind: 'completion_deadline', date: '2026-12-05', source: 'outlook', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.evidenceArtifactId, capturedAt: NOW, status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
      ],
    } : intent);
    await route.fulfill({ response, json: workspace });
  });

  await page.goto('/returns');
  const item = page.locator('.import-card').filter({ hasText: fixture.itemName });
  await activate(item.getByRole('button', { name: 'Add retailer details' }), testInfo.project.name);
  await expect(item.getByLabel('Return completion deadline')).toHaveValue('');
  await expect(item.getByLabel('Evidence for completion deadline')).toHaveValue('');
  await expect(item.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i })).toHaveCount(0);
});

test('PR029 / PR071: a refreshed source conflict clears stale prefilled evidence from an edited date draft', async ({ page }, testInfo) => {
  const fixture = await seedReturnJourney(testInfo.project.name);
  let refreshed = false;
  await page.route('**/api/v1/purchases/returns', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const workspace = await response.json();
    workspace.intents = workspace.intents.map((intent) => intent.intentRef === fixture.intentRef ? {
      ...intent,
      returnDateCandidates: refreshed ? [
        { kind: 'completion_deadline', date: '2026-12-04', source: 'gmail', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.evidenceArtifactId, capturedAt: NOW, status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
        { kind: 'completion_deadline', date: '2026-12-05', source: 'outlook', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.orderArtifactId, capturedAt: '2026-12-02T12:00:00.000Z', status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
      ] : [
        { kind: 'completion_deadline', date: '2026-12-04', source: 'gmail', accountLabel: 'Synthetic mailbox', evidenceArtifactRef: fixture.evidenceArtifactId, capturedAt: NOW, status: 'unverified', sourceCoverage: 'unknown', matchScope: 'exact_order_reference_unique_item_asin' },
      ],
    } : intent);
    await route.fulfill({ response, json: workspace });
  });
  await page.goto('/returns');
  const item = page.locator('.import-card').filter({ hasText: fixture.itemName });
  await activate(item.getByRole('button', { name: 'Add retailer details' }), testInfo.project.name);
  await expect(item.getByLabel('Return completion deadline')).toHaveValue('2026-12-04');
  await expect(item.getByLabel('Evidence for completion deadline')).toHaveValue(fixture.evidenceArtifactId);
  await item.getByLabel('Merchant return ID, if shown').fill('SYN-RMA-EDITED-DRAFT');
  const dateReviewCheckbox = item.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i });
  // Emulated iPhone WebKit may lower innerHeight after fill() to model the software keyboard;
  // advance the page scroll before the native checkbox tap to bring its real hit target onscreen.
  await dateReviewCheckbox.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await activateControl(page, dateReviewCheckbox, testInfo.project.name, 'check');

  refreshed = true;
  const refreshedWorkspace = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/returns') && response.request().method() === 'GET');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await refreshedWorkspace;

  await expect(item.getByLabel('Merchant return ID, if shown')).toHaveValue('SYN-RMA-EDITED-DRAFT');
  await expect(item.getByLabel('Return completion deadline')).toHaveValue('');
  await expect(item.getByLabel('Evidence for completion deadline')).toHaveValue('');
  await expect(item.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i })).toHaveCount(0);
});

test('PR067, PR069, PR071, PR109, PR110, PR111, PR113: owner completes a synthetic return package checklist without fabricated eligibility', async ({ page }, testInfo) => {
  const fixture = await seedReturnJourney(testInfo.project.name);
  await page.goto('/returns');
  const item = page.locator('.import-card').filter({ hasText: fixture.itemName });
  await expect(item.locator('dl[aria-label="Return facts"]')).toContainText('Unknown');
  await openRetailerDetails(item, testInfo.project.name);
  await item.getByLabel('Merchant return ID, if shown').fill('SYN-RMA-OWNER-001');
  await item.getByLabel('Return authorization date').fill('2026-11-25');
  await item.getByLabel('Evidence for authorization date').selectOption(fixture.evidenceArtifactId);
  await item.getByLabel('Return completion deadline').fill('2026-12-10');
  await item.getByLabel('Evidence for completion deadline').selectOption(fixture.evidenceArtifactId);
  await activateControl(page, item.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i }), testInfo.project.name, 'check');
  await item.getByLabel('Method name').fill('Synthetic owner-presented mail return');
  await item.getByLabel('Method type').selectOption('mail');
  await item.getByLabel('Package required').selectOption('yes');
  await item.getByLabel('Imported label or QR required').selectOption('yes');
  const saveResponsePromise = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/returns') && response.request().method() === 'POST');
  await activate(item.getByRole('button', { name: 'Save owner-reported options' }), testInfo.project.name);
  const saveResponse = await saveResponsePromise;
  const saveBody = await saveResponse.json();
  expect(saveResponse.status(), JSON.stringify({ request: saveResponse.request().postDataJSON(), response: saveBody })).toBe(200);
  await expect(page.getByRole('status')).toContainText('No merchant action was submitted');
  await expect(item).toContainText('Authorization date: 2026-11-25 · owner_asserted');
  await expect(item).toContainText('Completion deadline: 2026-12-10 · owner_asserted');

  await activate(item.getByRole('button', { name: 'I selected this method' }), testInfo.project.name);
  const evidenceSelector = item.getByLabel('Imported clean label/QR artifact');
  await evidenceSelector.selectOption(fixture.evidenceArtifactId);
  await item.getByLabel('Tracking reference (optional)').fill('SYN-TRACKING-ONLY');
  await activate(item.getByRole('button', { name: 'Create package checklist' }), testInfo.project.name);
  await expect(page.getByRole('status')).toContainText('Package checklist created');
  await activate(item.getByRole('button', { name: 'Record packed' }), testInfo.project.name);
  await activate(item.getByRole('button', { name: 'Record loaded' }), testInfo.project.name);
  await activate(item.getByRole('button', { name: 'Record handed over asserted' }), testInfo.project.name);
  await activate(item.getByRole('button', { name: 'Attach receipt artifact' }), testInfo.project.name);
  await expect(page.getByRole('status')).toContainText('Carrier acceptance remains unknown');
  await expect(item).toContainText('receipt attached');
  await expect(item).toContainText('Carrier acceptance: unknown');
  await expect(page.getByText(/External merchant and carrier actions submitted:\s*no/i)).toBeVisible();
});

test('PR071: a stale return form reports conflicting dates as unapplied and shows the saved dates', async ({ page }, testInfo) => {
  const fixture = await seedReturnJourney(testInfo.project.name);
  const stalePage = await page.context().newPage();
  try {
    await page.goto('/returns');
    await stalePage.goto('/returns');
    const savedItem = page.locator('.import-card').filter({ hasText: fixture.itemName });
    const staleItem = stalePage.locator('.import-card').filter({ hasText: fixture.itemName });

    await openRetailerDetails(savedItem, testInfo.project.name);
    await openRetailerDetails(staleItem, testInfo.project.name);

    await savedItem.getByLabel('Return authorization date').fill('2026-11-25');
    await savedItem.getByLabel('Evidence for authorization date').selectOption(fixture.evidenceArtifactId);
    await activateControl(page, savedItem.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i }), testInfo.project.name, 'check');
    await savedItem.getByLabel('Method name').fill('Synthetic owner-presented mail return');
    const firstSave = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/returns') && response.request().method() === 'POST');
    await activate(savedItem.getByRole('button', { name: 'Save owner-reported options' }), testInfo.project.name);
    expect((await (await firstSave).json()).result.duplicate).toBe(false);
    await expect(savedItem).toContainText('Authorization date: 2026-11-25 · owner_asserted');

    await staleItem.getByLabel('Return authorization date').fill('2026-11-26');
    await staleItem.getByLabel('Evidence for authorization date').selectOption(fixture.evidenceArtifactId);
    await activateControl(stalePage, staleItem.getByRole('checkbox', { name: /reviewed each date against its evidence and confirmed it applies to this item/i }), testInfo.project.name, 'check');
    await staleItem.getByLabel('Method name').fill('Synthetic owner-presented mail return');
    const duplicateResponse = stalePage.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/returns') && response.request().method() === 'POST');
    await activate(staleItem.getByRole('button', { name: 'Save owner-reported options' }), testInfo.project.name);
    const duplicateBody = await (await duplicateResponse).json();
    expect(duplicateBody.result).toMatchObject({ duplicate: true, outcome: 'conflict', datesApplied: false });
    await expect(stalePage.getByRole('status')).toContainText('Your requested dates or evidence were not applied');
    await expect(staleItem).toContainText('Authorization date: 2026-11-25 · owner_asserted');
    await expect(staleItem).not.toContainText('2026-11-26 · owner_asserted');
    await stalePage.evaluate(() => window.scrollTo(0, 0));
    await stalePage.screenshot({ path: `evidence/screens/pr071-stale-return-form-${testInfo.project.name}.png`, fullPage: false });
    await staleItem.getByText(/Authorization date: 2026-11-25/).scrollIntoViewIfNeeded();
    await stalePage.screenshot({ path: `evidence/screens/pr071-saved-return-date-${testInfo.project.name}.png`, fullPage: false });
  } finally {
    await stalePage.close();
  }
});

test('PR098 / PR101 / PR103: a private trip plan keeps unknown route eligibility visible and opens one package in Return Mode', async ({ page }, testInfo) => {
  const fixture = await seedTripPackage(testInfo.project.name);
  await page.goto('/returns/trips');
  const plannedDate = page.getByLabel('Planned date');
  await plannedDate.fill('2026-11-30');
  await expect(plannedDate).toHaveValue('2026-11-30');
  await page.getByLabel('Trip currency').fill('USD');
  await activateControl(page, page.getByRole('checkbox', { name: new RegExp(fixture.itemName) }), testInfo.project.name, 'check');
  await activate(page.getByRole('button', { name: 'Save trip plan' }), testInfo.project.name);
  await expect(page.getByRole('status')).toContainText('Trip plan saved');
  const trip = page.locator('.import-card').filter({ hasText: fixture.itemName });
  await expect(trip.getByText('Verified route feasibility')).toBeVisible();
  await expect(trip.getByText('No feasible stops. The current data does not prove a current merchant authorization, exact ship/drop-off deadline, or location/method/date eligibility. Unknown remains unknown.')).toBeVisible();
  await expect(trip.getByRole('link', { name: new RegExp(`Open Return Mode · ${fixture.itemName}`) })).toBeVisible();
  await activate(trip.getByRole('link', { name: new RegExp(`Open Return Mode · ${fixture.itemName}`) }), testInfo.project.name);
  await expect(page.getByRole('heading', { name: 'Return Mode' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('No current owner-imported clean label or QR is attached');
  await expect(page.locator('img')).toHaveCount(0);
  const evidenceRecovery = page.getByTestId('return-mode-recovery');
  await expect(evidenceRecovery).toHaveAccessibleName('Add or review original return evidence');
  await expect(evidenceRecovery).toHaveAttribute('href', `/returns#return-package-${fixture.packageRef}`);
  await expect(page.getByText(/Merchant or carrier action: none submitted/)).toBeVisible();
  const screenshotDirectory = join(process.cwd(), 'evidence', 'screens');
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `purchase-return-mode-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
  await activate(evidenceRecovery, testInfo.project.name);
  await expect(page).toHaveURL(new RegExp(`/returns#return-package-${fixture.packageRef}$`));
  await expect(page.getByRole('heading', { name: 'Import private evidence' })).toBeVisible();
  await expect(page.locator(`#return-package-${fixture.packageRef}`)).toBeInViewport();
  await page.screenshot({ path: join(screenshotDirectory, `purchase-return-package-recovery-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
});

test('PR101 / PR104: Return Mode displays only the exact clean owner-imported artifact through its private original-byte endpoint', async ({ page }, testInfo) => {
  const fixture = await seedTripPackage(testInfo.project.name, { withLabel: true });
  await page.goto('/returns/trips');
  const trip = page.locator('.import-card').filter({ hasText: fixture.itemName });
  const responsePromise = page.waitForResponse((response) => response.url().endsWith('/mode'));
  const artifactResponsePromise = page.waitForResponse((response) => response.url().endsWith('/artifact'));
  await activate(trip.getByRole('link', { name: new RegExp(`Open Return Mode · ${fixture.itemName}`) }), testInfo.project.name);
  const modeResponse = await responsePromise;
  const modeBody = await modeResponse.json();
  expect(modeResponse.status(), JSON.stringify(modeBody)).toBe(200);
  expect(modeBody).toMatchObject({
    mimeType: 'image/png', sourceState: 'owner_imported_clean_private_artifact',
    authorizationState: 'owner_reported', merchantActionsSubmitted: false, expiryState: 'unknown',
  });
  const image = page.getByRole('img', { name: 'Original owner-imported merchant return label or QR' });
  const backToTrip = page.getByRole('link', { name: 'Back to trip' });
  await expect(backToTrip).toBeInViewport();
  await expect(image).toBeVisible();
  const artifactResponse = await artifactResponsePromise;
  expect(artifactResponse.status()).toBe(200);
  expect(artifactResponse.headers()['content-type']).toBe('image/png');
  expect(artifactResponse.headers()['cache-control']).toContain('no-store');
  await expect(image).toHaveJSProperty('naturalWidth', 384);
  const originalBytes = Buffer.from(await artifactResponse.body());
  expect(createHash('sha256').update(originalBytes).digest('hex')).toBe(fixture.labelContentSha256);
  const decodedOriginal = PNG.sync.read(originalBytes);
  expect(jsQR(decodedOriginal.data, decodedOriginal.width, decodedOriginal.height)?.data).toBe(SYNTHETIC_QR_PAYLOAD);
  originalBytes.fill(0);
  const screenshotDirectory = join(process.cwd(), 'evidence', 'screens');
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `purchase-return-synthetic-qr-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.includes('mobile') });
  await expect(page).toHaveScreenshot('return-mode-synthetic-qr.png', {
    animations: 'disabled', caret: 'hide', fullPage: !testInfo.project.name.includes('mobile'),
  });
});

test('CX006 / CX007 / CX008: an exact open return forecasts bonus impact without changing confirmed spend or blocking the return', async ({ page, request }, testInfo) => {
  const contractRef = randomUUID();
  const purchaseRef = randomUUID();
  const offerTitle = `Synthetic conditional return forecast ${testInfo.project.name}`;
  const contractResponse = await request.post('/api/v1/wallet/bonus-progress', {
    headers: { origin: process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100' },
    data: {
      recordRef: contractRef,
      clientActionId: randomUUID(),
      recordType: 'bonus_contract',
      data: {
        title: offerTitle, offerType: 'welcome', rewardKind: 'cash', rewardValue: '750.00', currency: 'USD',
        minimumSpend: '6000.00', startsOn: '2026-01-01', endsOn: '2026-12-31', accountRef: null,
        sourceLabel: 'Synthetic issuer offer', sourceEvidenceRef: 'https://issuer.example/synthetic-offer',
        sourceAsOf: '2026-01-01', ownerConfirmedTerms: true,
      },
    },
  });
  expect(contractResponse.status()).toBe(201);
  const purchaseResponse = await request.post('/api/v1/wallet/bonus-progress', {
    headers: { origin: process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100' },
    data: {
      recordRef: purchaseRef,
      clientActionId: randomUUID(),
      recordType: 'bonus_posting',
      data: {
        contractRef, kind: 'purchase', amount: '6150.00', currency: 'USD', date: '2026-11-20',
        posting: 'posted', eligibility: 'confirmed_eligible', sourceLabel: 'Synthetic issuer statement',
        sourceEvidenceRef: 'https://issuer.example/synthetic-statement', ownerConfirmedEligibility: true,
        originalActivityRef: null,
      },
    },
  });
  expect(purchaseResponse.status()).toBe(201);

  const fixture = await seedReturnJourney(testInfo.project.name, {
    itemAmountMinor: 35000, bonusPurchaseActivityRef: purchaseRef, expectedRefundMinor: 35000,
  });
  expect(fixture.refundExpectationRef).toBeTruthy();

  const bonusResponse = await request.get('/api/v1/wallet/bonus-progress');
  expect(bonusResponse.status()).toBe(200);
  const bonusBody = await bonusResponse.json();
  const offer = bonusBody.offers.find((entry) => entry.contract.recordRef === contractRef);
  expect(offer.progress).toMatchObject({
    confirmedSpend: { minor: 615000, currency: 'USD' },
    remainingConfirmed: { minor: 0, currency: 'USD' },
  });
  expect(offer.returnForecast).toMatchObject({
    state: 'conditional', confirmedSpendMinor: 615000, thresholdMinor: 600000,
    expectedUnpostedRefundMinor: 35000, spendIfRemainingRefundQualifiesMinor: 580000,
    shortfallIfRemainingRefundQualifiesMinor: 20000, issuerEligibility: 'unknown',
    externalActionSuggested: false, returnBlocked: false, linkedPurchaseCount: 1, openReturnCount: 1,
  });

  const returnResponse = await request.get('/api/v1/purchases/returns');
  expect(returnResponse.status()).toBe(200);
  const returnBody = await returnResponse.json();
  expect(returnBody.externalActionsSubmitted).toBe(false);
  expect(returnBody.intents.some((intent) => intent.intentRef === fixture.intentRef && intent.desiredOutcome === 'refund')).toBe(true);
  const refundResponse = await request.get('/api/v1/purchases/refunds');
  expect(refundResponse.status()).toBe(200);
  const refundBody = await refundResponse.json();
  expect(refundBody.expectations.some((expectation) => expectation.id === fixture.refundExpectationRef &&
    expectation.originalPurchaseActivityRef === purchaseRef && expectation.expectedGrossMinor === 35000)).toBe(true);

  await page.goto('/wallet/bonuses');
  const offerCard = page.locator('.bonus-offer').filter({ hasText: offerTitle });
  await expect(offerCard).toContainText('Confirmed eligible spend');
  await expect(offerCard).toContainText('USD 6150.00');
  await expect(offerCard).toContainText('Conditional bonus shortfall alert');
  await expect(offerCard).toContainText('USD 350.00');
  await expect(offerCard).toContainText('USD 5800.00');
  await expect(offerCard).toContainText('USD 200.00 remaining to the confirmed threshold');
  await expect(offerCard).toContainText('issuer eligibility is unknown');
  await expect(offerCard).toContainText('The return remains available');
  await expect(offerCard).toContainText('No additional spending is suggested');

  const screenshotDirectory = join(process.cwd(), 'evidence', 'screens');
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `bonus-return-forecast-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
});

test('CX038 / CX040: refund projection reverses with bonus restoration and reopened payment and item actions', async ({ page, request }, testInfo) => {
  const origin = process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100';
  const contractRef = randomUUID();
  const purchaseRef = randomUUID();
  const offerTitle = `Synthetic end-to-end return bonus ${testInfo.project.name}`;
  const contractResponse = await request.post('/api/v1/wallet/bonus-progress', {
    headers: { origin },
    data: {
      recordRef: contractRef, clientActionId: randomUUID(), recordType: 'bonus_contract',
      data: {
        title: offerTitle, offerType: 'welcome', rewardKind: 'cash', rewardValue: '750.00', currency: 'USD',
        minimumSpend: '6000.00', startsOn: '2026-01-01', endsOn: '2026-12-31', accountRef: null,
        sourceLabel: 'Synthetic issuer offer', sourceEvidenceRef: 'https://issuer.example/synthetic-offer',
        sourceAsOf: '2026-01-01', ownerConfirmedTerms: true,
      },
    },
  });
  expect(contractResponse.status()).toBe(201);
  const purchaseResponse = await request.post('/api/v1/wallet/bonus-progress', {
    headers: { origin },
    data: {
      recordRef: purchaseRef, clientActionId: randomUUID(), recordType: 'bonus_posting',
      data: {
        contractRef, kind: 'purchase', amount: '6150.00', currency: 'USD', date: '2026-11-20', posting: 'posted',
        eligibility: 'confirmed_eligible', sourceLabel: 'Synthetic issuer statement',
        sourceEvidenceRef: 'https://issuer.example/synthetic-statement', ownerConfirmedEligibility: true, originalActivityRef: null,
      },
    },
  });
  expect(purchaseResponse.status()).toBe(201);

  const fixture = await seedReturnJourney(testInfo.project.name, {
    itemAmountMinor: 35000, bonusPurchaseActivityRef: purchaseRef, expectedRefundMinor: 35000,
  });
  expect(fixture.refundExpectationRef).toBeTruthy();

  let mailboxSignalAvailable = true;
  const mailboxSignal = {
    expectationRef: fixture.refundExpectationRef,
    caseRef: 'synthetic-e2e-return-case',
    orderReference: '111-2222222-3333333',
    source: 'gmail', sourceLabel: 'Synthetic owner-authorized Gmail fixture',
    evidenceArtifactRef: fixture.mailEvidenceArtifactId, evidenceArtifactCount: 1,
    capturedAt: NOW, refundAmountMinor: 1234, currency: 'USD', eventDate: '2026-11-28',
    sourceTrust: 'unverified', canonicalEffects: false, canPrefill: true, blockedReason: null,
  };
  await page.route('**/api/v1/purchases/refunds', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.mailboxRefundSignals = mailboxSignalAvailable ? [mailboxSignal] : [];
    return route.fulfill({ response, body: JSON.stringify(body) });
  });
  await page.route('**/api/v1/purchases/refunds/observations', async (route) => {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON();
      if (input.kind === 'merchant_issued') {
        expect(input).toMatchObject({
          expectationRef: fixture.refundExpectationRef, kind: 'merchant_issued',
          amountMinor: 1234, currency: 'USD', occurredOn: '2026-11-28',
          sourceEvidenceRef: fixture.mailEvidenceArtifactId,
        });
        mailboxSignalAvailable = false;
      }
    }
    return route.continue();
  });

  await page.goto('/refunds');
  const expectationSection = page.locator('#record-expected-refund');
  await expect(expectationSection.locator('#new-refund-expectation-form')).toHaveCount(0);
  await expect(expectationSection.locator('.refund-expectation-summary > div').filter({ hasText: fixture.refundExpectationRef.slice(0, 8) }).getByText('USD 350.00', { exact: true })).toBeVisible();
  await activate(expectationSection.getByRole('button', { name: 'Add expected refund' }), testInfo.project.name);
  await expect(expectationSection.locator('#new-refund-expectation-form')).toBeVisible();
  await activate(expectationSection.getByRole('button', { name: 'Close form' }), testInfo.project.name);
  await expect(expectationSection.locator('#new-refund-expectation-form')).toHaveCount(0);
  const reportForm = page.locator('#report-refund-event form.workspace-form');
  const mailboxNotice = page.getByRole('button', { name: 'Use notice' });
  await expect(mailboxNotice).toBeVisible();
  if (testInfo.project.name.endsWith('mobile')) {
    const dimensions = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: window.innerWidth }));
    expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
    await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeVisible();
    expect((await mailboxNotice.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: `evidence/screens/refund-mailbox-signal-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
  if (testInfo.project.name.endsWith('mobile')) await activate(mailboxNotice, testInfo.project.name);
  else { await mailboxNotice.focus(); await page.keyboard.press('Enter'); }
  await expect(page.getByRole('status')).toContainText('Saving records a merchant claim, not a bank posting.');
  await expect(reportForm.getByLabel('Refund expectation')).toHaveValue(fixture.refundExpectationRef);
  await expect(reportForm.getByLabel('Event kind')).toHaveValue('Merchant issued · notice only');
  await expect(reportForm.locator('input[type="hidden"][name="kind"]')).toHaveValue('merchant_issued');
  await expect(reportForm.getByLabel('Amount')).toHaveValue('12.34');
  await expect(reportForm.getByLabel('Currency (ISO 4217)')).toHaveValue('USD');
  await expect(reportForm.getByLabel('Occurrence date')).toHaveValue('2026-11-28');
  await expect(reportForm.getByLabel('Private source evidence')).toHaveValue(fixture.mailEvidenceArtifactId);
  await expect(reportForm.getByLabel('Event kind')).toHaveValue('Merchant issued · notice only');
  await expect(reportForm.getByLabel('Timezone for date-only value')).toHaveCount(0);
  await expect(reportForm.getByLabel('Source transaction reference, if known')).toHaveCount(0);
  await expect(reportForm.getByRole('button', { name: 'Record merchant notice' })).toBeEnabled();
  await page.screenshot({ path: `evidence/screens/refund-mailbox-review-${testInfo.project.name}.png`, fullPage: !testInfo.project.name.endsWith('mobile') });
  const merchantNoticeResponse = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/refunds/observations') && response.request().method() === 'POST');
  await activate(reportForm.getByRole('button', { name: 'Record merchant notice' }), testInfo.project.name);
  expect((await merchantNoticeResponse).status()).toBe(200);
  await expect(page.getByRole('status')).toContainText('Recorded as a merchant notice. It does not confirm that funds reached an account.');
  const afterMerchantNotice = await (await request.get('/api/v1/purchases/refunds')).json();
  const merchantNotice = afterMerchantNotice.observations.find((row) => row.expectationRef === fixture.refundExpectationRef && row.kind === 'merchant_issued');
  expect(merchantNotice).toMatchObject({ amountMinor: 1234, currency: 'USD', occurredOn: '2026-11-28' });
  expect(afterMerchantNotice.reconciliation.expectations.find((row) => row.expectationId === fixture.refundExpectationRef).postedNetMinor).toBe(0);

  await reportForm.getByLabel('Refund expectation').selectOption(fixture.refundExpectationRef);
  await reportForm.getByLabel('Event kind').selectOption('financial_posted');
  await reportForm.getByLabel('Amount').fill('350.00');
  await reportForm.getByLabel('Currency (ISO 4217)').fill('USD');
  await reportForm.getByLabel('Occurrence date').fill('2026-11-25');
  await reportForm.getByLabel('Source ID, if known').fill('synthetic-bank-export');
  await reportForm.getByLabel('Source account reference, if known').fill('synthetic-account-1');
  await reportForm.getByLabel('Source transaction reference, if known').fill(`synthetic-refund-${testInfo.project.name}`);
  await reportForm.getByLabel('Merchant return reference').fill(fixture.merchantReturnId);
  await reportForm.getByLabel('Private source evidence').selectOption(fixture.evidenceArtifactId);
  const observationResponse = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/refunds/observations') && response.request().method() === 'POST');
  await activate(reportForm.getByRole('button', { name: 'Save refund event' }), testInfo.project.name);
  expect((await observationResponse).status()).toBe(200);

  const afterReport = await (await request.get('/api/v1/purchases/refunds')).json();
  const observation = afterReport.observations.find((row) => row.expectationRef === fixture.refundExpectationRef && row.kind === 'financial_posted');
  expect(observation).toMatchObject({ amountMinor: 35000, currency: 'USD', occurredOn: '2026-11-25' });
  const invalidOverAllocation = await request.post('/api/v1/purchases/refunds/allocations', {
    headers: { origin },
    data: {
      expectationRef: fixture.refundExpectationRef, observationRef: observation.id, expectedVersion: observation.recordVersion,
      clientActionId: randomUUID(), amountMinor: 35001, currency: 'USD', matchBasis: 'owner_confirmed',
      confirmedByOwner: true, evidenceArtifactRef: fixture.evidenceArtifactId,
    },
  });
  expect(invalidOverAllocation.status()).toBe(422);

  const allocationForm = page.locator('#confirm-refund-allocation form.workspace-form');
  await allocationForm.locator('select[name="expectationRef"]').selectOption(fixture.refundExpectationRef);
  await allocationForm.locator('select[name="observationRef"]').selectOption(observation.id);
  await allocationForm.getByLabel('Allocation amount').fill('350.00');
  await allocationForm.getByLabel('Currency (ISO 4217)').fill('USD');
  await allocationForm.getByLabel('Match basis').selectOption('owner_confirmed');
  await allocationForm.getByLabel('Proof of allocation').selectOption(fixture.evidenceArtifactId);
  await activateControl(page, allocationForm.getByLabel('I reviewed the evidence and confirm this amount belongs to this refund expectation.'), testInfo.project.name, 'check');
  const allocationResponse = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/refunds/allocations') && response.request().method() === 'POST');
  await activate(allocationForm.getByRole('button', { name: 'Confirm allocation' }), testInfo.project.name);
  expect((await allocationResponse).status()).toBe(200);
  await expect(page.getByRole('status')).toContainText('No merchant or issuer action was submitted');

  const refundWorkspace = await (await request.get('/api/v1/purchases/refunds')).json();
  expect(refundWorkspace.reconciliation.expectations.find((row) => row.expectationId === fixture.refundExpectationRef)).toMatchObject({
    state: 'reconciled', expectedNetMinor: 35000, postedNetMinor: 35000, unresolvedMinor: 0,
  });
  const workerResult = await drainPurchaseWalletEffects();
  expect(workerResult.deadLettered).toBe(0);
  expect(workerResult.remaining).toBe(0);

  const linkedBonus = await request.get('/api/v1/wallet/bonus-progress');
  expect(linkedBonus.status()).toBe(200);
  const linkedBody = await linkedBonus.json();
  const offer = linkedBody.offers.find((entry) => entry.contract.recordRef === contractRef);
  expect(offer.progress).toMatchObject({
    confirmedSpend: { minor: 615000, currency: 'USD' },
    unresolvedActivityMinor: 35000,
    remainingConfirmed: { minor: 0, currency: 'USD' },
  });
  expect(offer.returnForecast).toBeNull();
  expect(offer.activities).toEqual(expect.arrayContaining([expect.objectContaining({
    contractRef, kind: 'refund', amountMinor: -35000, currency: 'USD', posting: 'posted',
    eligibility: 'unknown', originalPurchaseIdentity: purchaseRef,
  })]));

  await page.goto('/wallet/bonuses');
  const offerCard = page.locator('.bonus-offer').filter({ hasText: offerTitle });
  await expect(offerCard).toContainText('USD 6150.00');
  await expect(offerCard).toContainText('USD 350.00');
  const treatment = offerCard.locator('details.refund-treatment');
  await activate(treatment.locator('summary'), testInfo.project.name);
  const treatmentForm = treatment.locator('form.wallet-form');
  await treatmentForm.locator('[name="eligibility"]').selectOption('confirmed_eligible');
  await treatmentForm.locator('[name="sourceLabel"]').fill('Synthetic owner-reviewed issuer terms');
  await treatmentForm.locator('[name="sourceEvidenceRef"]').fill(`artifact:${fixture.evidenceArtifactId}`);
  await activateControl(page, treatmentForm.locator('[name="ownerConfirmedEligibility"]'), testInfo.project.name, 'check');
  const treatmentResponse = page.waitForResponse((response) => response.url().endsWith('/api/v1/wallet/bonus-progress') && response.request().method() === 'PUT');
  await activate(treatmentForm.getByRole('button', { name: 'Save refund review' }), testInfo.project.name);
  expect((await treatmentResponse).status()).toBe(200);
  await expect(page.locator('p.form-message[role="status"]')).toContainText('Refund treatment saved as an owner assertion');
  await expect(offerCard).toContainText('USD 5800.00');
  await expect(offerCard).toContainText('USD 200.00');
  await expect(offerCard).toContainText('source coverage unknown');

  const reviewedWorkerResult = await drainPurchaseWalletEffects();
  expect(reviewedWorkerResult.deadLettered).toBe(0);
  expect(reviewedWorkerResult.remaining).toBe(0);

  const finalBonus = await (await request.get('/api/v1/wallet/bonus-progress')).json();
  const finalOffer = finalBonus.offers.find((entry) => entry.contract.recordRef === contractRef);
  expect(finalOffer.progress).toMatchObject({
    confirmedSpend: { minor: 580000, currency: 'USD' },
    remainingConfirmed: { minor: 20000, currency: 'USD' },
  });
  expect(finalOffer.activities).toEqual(expect.arrayContaining([expect.objectContaining({
    contractRef, kind: 'refund', amountMinor: -35000, currency: 'USD', posting: 'posted',
    eligibility: 'confirmed_eligible', ownerConfirmedEligibility: true, originalPurchaseIdentity: purchaseRef,
  })]));
  expect(finalOffer.returnForecast).toBeNull();

  const reversalResponse = await request.post('/api/v1/purchases/refunds/observations', {
    headers: { origin },
    data: {
      expectationRef: fixture.refundExpectationRef, clientActionId: randomUUID(), kind: 'reversed', amountMinor: 35000,
      currency: 'USD', occurredOn: '2026-11-28', merchantReturnId: fixture.merchantReturnId,
      reversalOfObservationRef: observation.id, sourceEvidenceRef: fixture.evidenceArtifactId,
    },
  });
  expect(reversalResponse.status()).toBe(200);
  expect((await reversalResponse.json()).externalActionsSubmitted).toBe(false);
  const reversalWorker = await drainPurchaseWalletEffects();
  expect(reversalWorker.deadLettered).toBe(0);
  const reversalActionsResponse = await request.get('/api/v1/actions');
  expect(reversalActionsResponse.status()).toBe(200);
  const reversalActions = (await reversalActionsResponse.json()).actions.filter((action) => action.eventType === 'refund_reversal');
  expect(reversalActions).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: 'Reconcile reversed refund', workflowHref: '/refunds', deadline: expect.objectContaining({ dateKind: 'unknown', status: 'unknown' }) }),
    expect.objectContaining({ title: 'Review item after refund reversal', purchaseItemRef: fixture.itemRef,
      workflowHref: `/orders?itemRef=${fixture.itemRef}`, deadline: expect.objectContaining({ dateKind: 'unknown', status: 'unknown' }) }),
  ]));
  const restoredBonus = await (await request.get('/api/v1/wallet/bonus-progress')).json();
  const restoredOffer = restoredBonus.offers.find((entry) => entry.contract.recordRef === contractRef);
  expect(restoredOffer.progress).toMatchObject({
    confirmedSpend: { minor: 615000, currency: 'USD' },
    unresolvedActivityMinor: 0,
    remainingConfirmed: { minor: 0, currency: 'USD' },
  });

  await page.goto('/actions');
  await expect(page.getByRole('heading', { name: 'Needs attention', exact: true })).toBeVisible();
  const paymentFollowup = page.getByRole('listitem').filter({ hasText: 'Reconcile reversed refund' });
  const returnFollowup = page.getByRole('listitem').filter({ hasText: 'Review item after refund reversal' });
  await expect(paymentFollowup).toContainText('Refund reversal · no deadline inferred');
  await expect(paymentFollowup.getByRole('link', { name: 'Review refund' })).toHaveAttribute('href', '/refunds');
  const reviewItemLink = returnFollowup.getByRole('link', { name: 'Review item' });
  await expect(reviewItemLink).toHaveAttribute('href', `/orders?itemRef=${fixture.itemRef}`);
  if (await page.evaluate(() => window.innerWidth) <= 767) {
    expect(await reviewItemLink.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: join(process.cwd(), 'evidence', 'screens', `cx040-refund-reversal-actions-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith('mobile') });
  await activate(paymentFollowup.getByRole('link', { name: 'Review refund' }), testInfo.project.name);
  await expect(page).toHaveURL(/\/refunds$/);
  await page.goto('/actions');
  await activate(page.getByRole('listitem').filter({ hasText: 'Review item after refund reversal' }).getByRole('link', { name: 'Review item' }), testInfo.project.name);
  await expect(page).toHaveURL(new RegExp(`/orders\\?itemRef=${fixture.itemRef}$`));

  const screenshotDirectory = join(process.cwd(), 'evidence', 'screens');
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({ path: join(screenshotDirectory, `cx038-purchase-refund-bonus-${testInfo.project.name}.png`), fullPage: !testInfo.project.name.endsWith("mobile") });
});

test('A1 refund matching prefills only a unique exact source and amount; owner still confirms the evidence', async ({ page, request }, testInfo) => {
  const source = (suffix) => `synthetic-refund-${testInfo.project.name}-${suffix}`;
  const seedExpected = (suffix, sourceTransactionId) => seedReturnJourney(testInfo.project.name, {
    itemAmountMinor: 1234,
    bonusPurchaseActivityRef: `synthetic-wallet-purchase-${randomUUID()}`,
    expectedRefundMinor: 1234,
    sourceTransactionId,
  });
  const wrongAmount = await seedExpected('wrong-amount', source('wrong-amount'));
  const ambiguousFirst = await seedExpected('ambiguous-first', source('ambiguous'));
  const ambiguousSecond = await seedExpected('ambiguous-second', source('ambiguous'));
  const unique = await seedExpected('unique', source('unique'));
  const reportPosted = async (expectationRef, sourceTransactionId, amountMinor, evidenceArtifactRef) => {
    const response = await request.post('/api/v1/purchases/refunds/observations', {
      headers: { origin: process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100' },
      data: {
        expectationRef, clientActionId: randomUUID(), kind: 'financial_posted', amountMinor, currency: 'USD',
        occurredOn: '2026-11-28', sourceId: 'synthetic-bank', sourceAccountId: 'checking-fixture',
        sourceTransactionId, sourceEvidenceRef: evidenceArtifactRef,
      },
    });
    expect(response.status()).toBe(200);
    return (await response.json()).result.observationRef;
  };
  const wrongObservationRef = await reportPosted(wrongAmount.refundExpectationRef, source('wrong-amount'), 1235, wrongAmount.evidenceArtifactId);
  const ambiguousObservationRef = await reportPosted(ambiguousFirst.refundExpectationRef, source('ambiguous'), 1234, ambiguousFirst.evidenceArtifactId);
  const uniqueObservationRef = await reportPosted(unique.refundExpectationRef, source('unique'), 1234, unique.evidenceArtifactId);

  const workspace = await (await request.get('/api/v1/purchases/refunds')).json();
  expect(workspace.matches).toEqual(expect.arrayContaining([
    expect.objectContaining({ expectationId: wrongAmount.refundExpectationRef, observationId: wrongObservationRef, confidence: 'exact_reference' }),
    expect.objectContaining({ expectationId: ambiguousFirst.refundExpectationRef, observationId: ambiguousObservationRef, confidence: 'exact_reference' }),
    expect.objectContaining({ expectationId: ambiguousSecond.refundExpectationRef, observationId: ambiguousObservationRef, confidence: 'exact_reference' }),
    expect.objectContaining({ expectationId: unique.refundExpectationRef, observationId: uniqueObservationRef, confidence: 'exact_reference' }),
  ]));
  await page.goto('/refunds');
  const wrongRow = page.locator('.step').filter({ hasText: wrongAmount.refundExpectationRef.slice(0, 8) });
  const ambiguousFirstRow = page.locator('.step').filter({ hasText: ambiguousFirst.refundExpectationRef.slice(0, 8) });
  const ambiguousSecondRow = page.locator('.step').filter({ hasText: ambiguousSecond.refundExpectationRef.slice(0, 8) });
  const uniqueRow = page.locator('.step').filter({ hasText: unique.refundExpectationRef.slice(0, 8) });
  await expect(wrongRow.getByRole('button', { name: `Review suggested allocation for refund ${wrongAmount.refundExpectationRef.slice(0, 8)}` })).toHaveCount(0);
  await expect(ambiguousFirstRow.getByRole('button', { name: `Review suggested allocation for refund ${ambiguousFirst.refundExpectationRef.slice(0, 8)}` })).toHaveCount(0);
  await expect(ambiguousSecondRow.getByRole('button', { name: `Review suggested allocation for refund ${ambiguousSecond.refundExpectationRef.slice(0, 8)}` })).toHaveCount(0);
  const exactReview = uniqueRow.getByRole('button', { name: `Review suggested allocation for refund ${unique.refundExpectationRef.slice(0, 8)}` });
  await expect(exactReview).toBeVisible();
  await expect(exactReview).toHaveText('Review');
  await expect(exactReview).toHaveAttribute('aria-label', `Review suggested allocation for refund ${unique.refundExpectationRef.slice(0, 8)}`);
  const reviewButtonSize = await exactReview.evaluate((element) => ({ height: element.getBoundingClientRect().height, width: element.getBoundingClientRect().width, scrollWidth: element.scrollWidth }));
  expect(reviewButtonSize.height).toBeGreaterThanOrEqual(testInfo.project.name.endsWith('mobile') ? 44 : 36);
  expect(reviewButtonSize.scrollWidth).toBeLessThanOrEqual(reviewButtonSize.width + 1);
  await exactReview.click();
  const form = page.locator('#confirm-refund-allocation form.workspace-form');
  await expect(form.locator('[name="expectationRef"]')).toHaveValue(unique.refundExpectationRef);
  await expect(form.locator('[name="observationRef"]')).toHaveValue(uniqueObservationRef);
  await expect(form.locator('[name="amount"]')).toHaveValue('12.34');
  await expect(form.locator('[name="currency"]')).toHaveValue('USD');
  await expect(form.locator('[name="matchBasis"]')).toHaveValue('exact_source_reference');
  await expect(form.locator('[name="evidenceArtifactRef"]')).toHaveValue('');
  await expect(form.locator('[name="confirmedByOwner"]')).not.toBeChecked();
  await expect(form).toContainText('Select clean evidence and confirm the match yourself');
  await page.screenshot({ path: 'evidence/screens/refund-exact-reference-prefill-' + testInfo.project.name + '.png', fullPage: !testInfo.project.name.endsWith('mobile') });

  await form.locator('[name="evidenceArtifactRef"]').selectOption(unique.evidenceArtifactId);
  await form.locator('[name="confirmedByOwner"]').check();
  const allocationResponse = page.waitForResponse((response) => response.url().endsWith('/api/v1/purchases/refunds/allocations') && response.request().method() === 'POST');
  await form.getByRole('button', { name: 'Confirm suggested allocation' }).click();
  expect((await allocationResponse).status()).toBe(200);
  await expect(page.getByRole('status').last()).toContainText('Refund allocation confirmed from the selected evidence');
  const persisted = await (await request.get('/api/v1/purchases/refunds')).json();
  expect(persisted.allocations).toEqual(expect.arrayContaining([
    expect.objectContaining({ expectationId: unique.refundExpectationRef, observationId: uniqueObservationRef, amountMinor: 1234, currency: 'USD' }),
  ]));
  expect(persisted.externalActionsSubmitted).toBe(false);
});
