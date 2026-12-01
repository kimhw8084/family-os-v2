import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../packages/platform/db/index.mjs';

function temporaryDirectory() {
  return mkdtempSync(join(realpathSync(tmpdir()), 'family-os-db-crypto-'));
}

test('PL086 — database pages and WAL are encrypted, wrong keys fail closed, and unkeyed disk opens are rejected', () => {
  const root = temporaryDirectory();
  const path = join(root, 'family.sqlite3');
  const key = Buffer.alloc(32, 0x72);
  const marker = 'synthetic-secret-db-marker-5a112d';
  let db;
  try {
    assert.throws(() => openDatabase(path), /32-byte database encryption key/);
    db = openDatabase(path, { encryptionKey: key, migrate: false });
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    db.exec('CREATE TABLE protected_values (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    db.prepare('INSERT INTO protected_values (value) VALUES (?)').run(marker);
    const mainFile = readFileSync(path);
    assert.equal(mainFile.includes(Buffer.from(marker)), false);
    const walPath = `${path}-wal`;
    assert.equal(existsSync(walPath), true);
    assert.equal(readFileSync(walPath).includes(Buffer.from(marker)), false);
    db.close();
    db = null;

    assert.throws(() => openDatabase(path, { encryptionKey: Buffer.alloc(32, 0x19), migrate: false }), /key may be incorrect/);
    db = openDatabase(path, { encryptionKey: key, migrate: false });
    assert.equal(db.prepare('SELECT value FROM protected_values').get().value, marker);
  } finally {
    db?.close();
    key.fill(0);
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
});

test('PL086 — in-memory test databases remain isolated test fixtures without pretending to encrypt memory', () => {
  const db = openDatabase(':memory:', { migrate: false });
  try {
    db.exec('CREATE TABLE fixture (value TEXT)');
    db.prepare('INSERT INTO fixture VALUES (?)').run('synthetic');
    assert.equal(db.prepare('SELECT value FROM fixture').get().value, 'synthetic');
  } finally { db.close(); }
});
