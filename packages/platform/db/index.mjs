import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, parse, resolve, sep } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';

const MIGRATION_DIRECTORY = process.env.FAMILY_OS_MIGRATIONS_DIR || join(process.cwd(), 'packages', 'platform', 'db', 'migrations');

function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

function prepareDatabasePath(filename) {
  if (filename === ':memory:') return filename;
  if (typeof filename !== 'string' || filename.trim() === '') {
    throw new TypeError('An explicit database path is required');
  }
  const absolute = resolve(filename);
  const root = parse(absolute).root;
  let existing = root;
  for (const component of dirname(absolute).slice(root.length).split(sep).filter(Boolean)) {
    existing = join(existing, component);
    try {
      if (lstatSync(existing).isSymbolicLink()) throw new Error('Database parent path must not contain symlinks');
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
  }
  mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
  chmodSync(dirname(absolute), 0o700);
  let cursor = root;
  for (const component of absolute.slice(root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    if (cursor === absolute) break;
    try {
      if (lstatSync(cursor).isSymbolicLink()) throw new Error('Database parent path must not contain symlinks');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  try {
    const fileInfo = lstatSync(absolute);
    if (fileInfo.isSymbolicLink()) throw new Error('Database path must not be a symlink');
    if (fileInfo.isFile() && fileInfo.nlink !== 1) throw new Error('Database file must not have external hard links');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return absolute;
}

export function openDatabase(filename, { migrate = true, encryptionKey } = {}) {
  const path = prepareDatabasePath(filename);
  if (path !== ':memory:' && (!Buffer.isBuffer(encryptionKey) || encryptionKey.byteLength !== 32)) {
    throw new TypeError('An explicit 32-byte database encryption key is required for disk databases');
  }
  const db = new Database(path, { timeout: 5000 });
  try {
    if (path !== ':memory:') {
      const rawKey = encryptionKey.toString('hex');
      try {
        db.pragma(`key = 'raw:${rawKey}'`);
        db.prepare('SELECT name FROM sqlite_schema LIMIT 1').get();
      } catch {
        throw new Error('Encrypted database could not be opened; key may be incorrect or the file may be unencrypted');
      }
      chmodSync(path, 0o600);
    }
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('busy_timeout = 5000');
    db.pragma('trusted_schema = OFF');
    db.pragma('secure_delete = ON');
    db.pragma('temp_store = MEMORY');
    if (migrate) runMigrations(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function runMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    migration_id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const files = readdirSync(/*turbopackIgnore: true*/ MIGRATION_DIRECTORY)
    .filter((name) => extname(name) === '.sql')
    .sort();
  for (const name of files) {
    const migrationId = name.slice(0, -4);
    const sql = readFileSync(join(/*turbopackIgnore: true*/ MIGRATION_DIRECTORY, name), 'utf8');
    const checksum = hash(sql);
    const applied = db.prepare('SELECT sha256 FROM schema_migrations WHERE migration_id = ?').get(migrationId);
    if (applied) {
      if (applied.sha256 !== checksum) throw new Error(`Applied migration changed: ${migrationId}`);
      continue;
    }
    const apply = db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (migration_id, sha256, applied_at) VALUES (?, ?, ?)')
        .run(migrationId, checksum, new Date().toISOString());
    });
    apply.immediate();
  }
  return db.prepare('SELECT migration_id, sha256, applied_at FROM schema_migrations ORDER BY migration_id').all();
}

export function databaseHealth(db) {
  const row = db.prepare('PRAGMA quick_check').get();
  return { ok: row?.quick_check === 'ok', detail: row?.quick_check ?? 'unknown' };
}

export function closeDatabase(db) {
  if (db?.open) db.close();
}
