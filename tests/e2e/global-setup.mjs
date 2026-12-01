import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAuth } from '../../packages/platform/auth/index.mjs';
import { issueInvite } from '../../packages/platform/household/index.mjs';
import { resolvePrincipal } from '../../packages/platform/authz/index.mjs';
import { openDatabase } from '../../packages/platform/db/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../packages/platform/runtime/payload-crypto.mjs';

const NOW = '2026-11-26T12:00:00.000Z';
const OWNER_EMAIL = 'owner@familyos.test';
const OWNER_PASSWORD = 'Synthetic-Local-Only-Password-001!';
const ORIGIN = process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100';
const SECRET = process.env.FAMILY_OS_AUTH_SECRET || 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const DATA_DIRECTORY = process.env.FAMILY_OS_E2E_DATA_DIR || join(realpathSync(tmpdir()), 'family-os-v2-playwright');

function writePrivate(path, content) {
  writeFileSync(path, content, { mode: 0o600, flag: 'w' });
  chmodSync(path, 0o600);
}

async function setupRequest(label, url, init) {
  try { return await fetch(url, init); }
  catch (error) {
    const target = new URL(url);
    throw new Error(`Playwright ${label} request failed at ${target.origin}${target.pathname}`, { cause: error });
  }
}

export default async function globalSetup() {
  const dataDirectory = resolve(DATA_DIRECTORY);
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  chmodSync(dataDirectory, 0o700);
  const databasePath = join(dataDirectory, 'family-os.sqlite3');
  const bootstrapToken = 'synthetic-e2e-bootstrap-token-40chars-value-0001';
  const bootstrapPath = join(dataDirectory, 'bootstrap.token');
  writePrivate(bootstrapPath, bootstrapToken);
  const bootstrapResponse = await setupRequest('bootstrap', `${ORIGIN}/api/v1/bootstrap`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({
      bootstrapToken,
      name: 'Synthetic Owner',
      email: OWNER_EMAIL,
      password: OWNER_PASSWORD,
      householdName: 'Synthetic Home',
    }),
  });
  if (!bootstrapResponse.ok) {
    const failure = await bootstrapResponse.clone().json().catch(() => null);
    const safeCode = typeof failure?.error === 'string' ? ` (${failure.error})` : '';
    throw new Error(`Synthetic first-owner bootstrap failed with ${bootstrapResponse.status}${safeCode}`);
  }
  const cookieHeaders = bootstrapResponse.headers.getSetCookie();
  const cookie = cookieHeaders.map((value) => value.split(';', 1)[0]).join('; ');
  const payloadCrypto = createPayloadCryptoFromEnvironment();
  const databaseKey = payloadCrypto.databaseKey();
  const db = openDatabase(databasePath, { encryptionKey: databaseKey });
  databaseKey.fill(0);
  try {
    const auth = createAuth(db, { origin: ORIGIN, secret: SECRET });
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    if (!session?.user?.id || !session.session?.id) throw new Error('Synthetic owner session was not created');
    const household = db.prepare(`SELECT household_id AS householdId FROM household_memberships WHERE user_id = ? AND role = 'owner' AND status = 'active' LIMIT 1`)
      .get(session.user.id);
    if (!household?.householdId) throw new Error('Synthetic bootstrap did not create an active owner membership');
    const principal = resolvePrincipal(db, { userId: session.user.id, householdId: household.householdId });
    const invitationTokens = {};
    const bonusInvitationTokens = {};
    for (const project of ['chromium-desktop', 'webkit-desktop', 'chromium-mobile', 'webkit-mobile']) {
      const email = `member-${project}@familyos.test`;
      const invite = issueInvite(db, principal, {
        intendedEmail: email,
        role: 'member',
        expiresAt: new Date(Date.parse(NOW) + 7 * 86_400_000).toISOString(),
        now: NOW,
      });
      invitationTokens[project] = { email, token: invite.token };
      const shareEmail = `share-${project}@familyos.test`;
      const shareInvite = issueInvite(db, principal, {
        intendedEmail: shareEmail,
        role: 'member',
        expiresAt: new Date(Date.parse(NOW) + 7 * 86_400_000).toISOString(),
        now: NOW,
      });
      const bonusEmail = `bonus-member-${project}@familyos.test`;
      const bonusInvite = issueInvite(db, principal, {
        intendedEmail: bonusEmail,
        role: 'member',
        expiresAt: new Date(Date.parse(NOW) + 7 * 86_400_000).toISOString(),
        now: NOW,
      });
      const acceptedShareMember = await setupRequest('member signup', `${ORIGIN}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ inviteToken: shareInvite.token, name: `Synthetic Share Target ${project}`, email: shareEmail, password: 'Synthetic-Share-Target-Password-001!' }),
      });
      if (acceptedShareMember.status !== 200) throw new Error(`Synthetic share target setup failed with ${acceptedShareMember.status}`);
      bonusInvitationTokens[project] = { email: bonusEmail, token: bonusInvite.token };
    }
    writePrivate(join(dataDirectory, 'invite.tokens.json'), JSON.stringify(invitationTokens));
    writePrivate(join(dataDirectory, 'bonus-invite.tokens.json'), JSON.stringify(bonusInvitationTokens));
    writePrivate(bootstrapPath, bootstrapToken);

    const expiresAt = session.session.expiresAt instanceof Date ? session.session.expiresAt.getTime() / 1000 : Date.parse(session.session.expiresAt) / 1000;
    const cookies = cookieHeaders.map((value) => {
      const pair = value.split(';', 1)[0];
      const split = pair.indexOf('=');
      return {
        name: pair.slice(0, split), value: pair.slice(split + 1), domain: '127.0.0.1', path: '/',
        expires: expiresAt, httpOnly: /httponly/i.test(value), secure: /;\s*secure/i.test(value), sameSite: 'Strict',
      };
    });
    const storageStatePath = process.env.FAMILY_OS_E2E_STORAGE_STATE;
    if (!storageStatePath) throw new Error('Playwright private storage state path is not configured');
    writePrivate(storageStatePath, JSON.stringify({ cookies, origins: [] }));
  } finally {
    db.close();
    payloadCrypto.close();
  }
}
