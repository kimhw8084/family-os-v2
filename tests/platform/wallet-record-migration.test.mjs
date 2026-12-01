import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationRoot = resolve(fileURLToPath(new URL('../../packages/platform/db/migrations/', import.meta.url)));

test('0015 upgrades populated encrypted wallet history without breaking owner-bound reads', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'family-os-wallet-0015-'));
  const migrations = join(directory, 'migrations');
  const originalMigrationDirectory = process.env.FAMILY_OS_MIGRATIONS_DIR;
  const { mkdirSync } = await import('node:fs');
  mkdirSync(migrations, { mode: 0o700 });
  for (const name of readdirSync(migrationRoot).filter((entry) => /^00(?:0[1-9]|1[0-4])_.*\.sql$/.test(entry))) {
    copyFileSync(join(migrationRoot, name), join(migrations, name));
  }
  process.env.FAMILY_OS_MIGRATIONS_DIR = migrations;
  try {
    const [{ openDatabase, runMigrations }, { resolvePrincipal }, { createHousehold }, { createWalletRepository }, { createKeyResolver, createPayloadCryptor, destroyKeyResolver }] = await Promise.all([
      import('../../packages/platform/db/index.mjs'),
      import('../../packages/platform/authz/index.mjs'),
      import('../../packages/platform/household/index.mjs'),
      import('../../packages/modules/wallet/persistence.mjs'),
      import('../../packages/platform/crypto/index.mjs'),
    ]);
    const db = openDatabase(':memory:');
    const now = '2026-11-27T12:00:00.000Z';
    const household = createHousehold(db, { ownerUserId: 'upgrade-owner-001', displayName: 'Synthetic Upgrade Home', now });
    const owner = resolvePrincipal(db, { userId: 'upgrade-owner-001', householdId: household.householdId });
      const foreignHousehold = createHousehold(db, { ownerUserId: 'upgrade-other-owner-001', displayName: 'Other Synthetic Home', now });
      const foreignOwner = resolvePrincipal(db, { userId: 'upgrade-other-owner-001', householdId: foreignHousehold.householdId });
    const keyResolver = createKeyResolver({ activeKeyId: 'wallet-migration-v1', keys: { 'wallet-migration-v1': Buffer.alloc(32, 0x52) } });
    try {
      const repository = createWalletRepository(db, createPayloadCryptor({ activeKeyId: keyResolver.activeKeyId, resolveKey: (keyId) => keyResolver.resolveKey(keyId) }));
      const oldData = { id: 'wallet-existing-card-001', issuerId: 'synthetic-issuer', productId: 'Existing encrypted card', lifecycle: 'active', annualFeeMinor: 9_500 };
      repository.createWalletRecord(owner, {
        recordRef: 'wallet-existing-card-001', recordType: 'card_account', schemaVersion: 1, status: 'active', data: oldData,
        clientActionId: 'wallet-existing-create-001', now,
      });
      const originalRevisionCount = db.prepare('SELECT COUNT(*) AS count FROM wallet_record_revisions WHERE record_ref = ?').get('wallet-existing-card-001').count;
      assert.equal(originalRevisionCount, 1);

      copyFileSync(join(migrationRoot, '0015_wallet_renewal_reviews.sql'), join(migrations, '0015_wallet_renewal_reviews.sql'));
      const applied = runMigrations(db);
      assert.equal(applied.at(-1).migration_id, '0015_wallet_renewal_reviews');
      assert.deepEqual(repository.readWalletRecord(owner, 'wallet-existing-card-001').data, oldData);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM wallet_record_revisions WHERE record_ref = ?').get('wallet-existing-card-001').count, 1);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.throws(() => repository.readWalletRecord(foreignOwner, 'wallet-existing-card-001'), { status: 404, code: 'not_found' });

      const renewal = { id: 'wallet-review-001', accountRef: 'wallet-existing-card-001', annualFeeMinor: 9_500, automation: 'none' };
      repository.createWalletRecord(owner, {
        recordRef: 'wallet-review-001', recordType: 'renewal_review', schemaVersion: 1, status: 'active', data: renewal,
        clientActionId: 'wallet-renewal-create-001', now,
      });
      assert.deepEqual(repository.readWalletRecord(owner, 'wallet-review-001').data, renewal);
      assert.throws(() => db.prepare('UPDATE wallet_record_revisions SET status = ? WHERE record_ref = ?').run('archived', 'wallet-review-001'), /append-only/);
      assert.throws(() => db.prepare('DELETE FROM wallet_records WHERE record_ref = ?').run('wallet-review-001'), /cannot be deleted/);
    } finally {
      destroyKeyResolver(keyResolver);
      db.close();
    }
  } finally {
    if (originalMigrationDirectory === undefined) delete process.env.FAMILY_OS_MIGRATIONS_DIR;
    else process.env.FAMILY_OS_MIGRATIONS_DIR = originalMigrationDirectory;
    rmSync(directory, { recursive: true, force: true });
  }
});
