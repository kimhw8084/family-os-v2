import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { createEncryptedArtifactStore } from '../../packages/platform/artifacts/index.mjs';
import { openDatabase } from '../../packages/platform/db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';

export async function appendSyntheticArtifact(importBatchId) {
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
    if (!membership) throw new Error('Synthetic owner bootstrap is required');
    const principal = resolvePrincipal(db, membership);
    const now = new Date().toISOString();
    const bytes = Buffer.from('synthetic second evidence artifact; not an order record', 'utf8');
    const store = createEncryptedArtifactStore(db, { directory: join(dataDirectory, 'artifacts'), cryptor: payloadCrypto.cryptor });
    return await store.store(principal, {
      bytes,
      importBatchId,
      idempotencyKey: `multi-artifact-${randomUUID()}`,
      sniffedMimeType: 'text/csv',
      receivedAt: now,
      capturedAt: new Date(Date.parse(now) + 1000).toISOString(),
      now,
    });
  } finally {
    db.close();
    payloadCrypto.close();
  }
}
