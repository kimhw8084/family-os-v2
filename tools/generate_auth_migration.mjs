import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { getMigrations } from 'better-auth/db/migration';
import { createAuth } from '../packages/platform/auth/index.mjs';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'packages/platform/db/migrations/0002_auth_and_session_scope.sql');
const db = new Database(':memory:');
db.pragma('foreign_keys = ON');
const auth = createAuth(db, {
  origin: 'http://localhost:3000',
  secret: randomBytes(32).toString('base64url'),
});
const plan = await getMigrations(auth.options, { throwOnUnsafe: true });
if (plan.unsafeChanges.length || plan.schemaProblems.length) {
  throw new Error(`Better Auth schema is not safe: ${[...plan.unsafeChanges, ...plan.schemaProblems].join('; ')}`);
}
const generated = (await plan.compileMigrations()).trim();
const migration = `-- Generated from better-auth@1.7.28 and @better-auth/passkey@1.7.28.
-- Regenerate with: npm run auth:schema:update
-- Better Auth account.password is only the Family OS login credential; financial and retailer credentials are not collected.
${generated}

ALTER TABLE household_invites ADD COLUMN intended_email TEXT;
CREATE UNIQUE INDEX one_active_invite_per_email
  ON household_invites(household_id, lower(intended_email))
  WHERE intended_email IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE system_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE session_household_selection (
  session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(household_id) ON DELETE CASCADE,
  session_epoch INTEGER NOT NULL CHECK (session_epoch > 0),
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, user_id)
);
CREATE INDEX session_household_lookup ON session_household_selection(user_id, household_id, session_epoch);
`;

if (process.argv.includes('--write')) {
  writeFileSync(output, migration, { encoding: 'utf8', mode: 0o600 });
  process.stdout.write(`Generated ${output}\n`);
} else {
  let existing;
  try {
    existing = readFileSync(output, 'utf8');
  } catch {
    process.stderr.write('Auth migration is absent; run npm run auth:schema:update\n');
    process.exitCode = 1;
  }
  if (existing !== migration) {
    process.stderr.write('Auth migration differs from the pinned Better Auth schema; review and run npm run auth:schema:update\n');
    process.exitCode = 1;
  } else {
    process.stdout.write('PASS: pinned Better Auth and passkey schema matches migration 0002.\n');
  }
}
db.close();
