import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('R1-Q5 migration recovery: a failed migration rolls back its DDL and data and can be safely retried', async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'family-os-migration-recovery-'));
  const migrations = join(root, 'migrations');
  mkdirSync(migrations, { mode: 0o700 });
  const originalMigrationDirectory = process.env.FAMILY_OS_MIGRATIONS_DIR;
  process.env.FAMILY_OS_MIGRATIONS_DIR = migrations;
  writeFileSync(join(migrations, '0001_baseline.sql'), [
    'CREATE TABLE preserved_values (id TEXT PRIMARY KEY, value TEXT NOT NULL);',
    "INSERT INTO preserved_values (id, value) VALUES ('baseline-001', 'synthetic-before-upgrade');",
  ].join('\n'), { mode: 0o600, flag: 'wx' });
  const failedMigrationPath = join(migrations, '0002_interrupted_upgrade.sql');
  writeFileSync(failedMigrationPath, [
    'CREATE TABLE partial_values (id TEXT PRIMARY KEY);',
    "INSERT INTO preserved_values (id, value) VALUES ('partial-001', 'must-roll-back');",
    "INSERT INTO missing_target (value) VALUES ('forces-migration-failure');",
  ].join('\n'), { mode: 0o600, flag: 'wx' });

  let db;
  try {
    const { openDatabase, runMigrations } = await import('../../packages/platform/db/index.mjs');
    db = openDatabase(':memory:', { migrate: false });
    assert.throws(() => runMigrations(db), /no such table: missing_target/);

    assert.deepEqual(db.prepare('SELECT id, value FROM preserved_values ORDER BY id').all(), [
      { id: 'baseline-001', value: 'synthetic-before-upgrade' },
    ], 'preexisting data and migration writes share the migration transaction');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type = 'table' AND name = 'partial_values'").get().count, 0,
      'DDL executed before the migration error is rolled back');
    assert.deepEqual(db.prepare('SELECT migration_id FROM schema_migrations ORDER BY migration_id').all(), [
      { migration_id: '0001_baseline' },
    ], 'failed migration has no applied-version marker');

    writeFileSync(failedMigrationPath, [
      'CREATE TABLE partial_values (id TEXT PRIMARY KEY);',
      "INSERT INTO preserved_values (id, value) VALUES ('upgrade-001', 'synthetic-after-upgrade');",
    ].join('\n'));
    const applied = runMigrations(db);
    assert.deepEqual(applied.map((migration) => migration.migration_id), ['0001_baseline', '0002_interrupted_upgrade']);
    assert.deepEqual(db.prepare('SELECT id, value FROM preserved_values ORDER BY id').all(), [
      { id: 'baseline-001', value: 'synthetic-before-upgrade' },
      { id: 'upgrade-001', value: 'synthetic-after-upgrade' },
    ], 'retry applies the repaired migration once without replaying partial writes');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db?.close();
    if (originalMigrationDirectory === undefined) delete process.env.FAMILY_OS_MIGRATIONS_DIR;
    else process.env.FAMILY_OS_MIGRATIONS_DIR = originalMigrationDirectory;
    rmSync(root, { recursive: true, force: true });
  }
});
