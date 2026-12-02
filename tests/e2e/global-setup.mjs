import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const OWNER_EMAIL = 'owner@familyos.test';
const OWNER_PASSWORD = 'Synthetic-Local-Only-Password-001!';
const ORIGIN = process.env.FAMILY_OS_ORIGIN || 'http://127.0.0.1:3100';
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

  // Keep setup on the same application connection used by the test server. Directly
  // opening the encrypted SQLite file here can leave the server's WAL snapshot stale
  // and make the following Better Auth signup fail with SQLITE_BUSY_SNAPSHOT.
  const invitationTokens = {};
  const bonusInvitationTokens = {};
  for (const project of ['chromium-desktop', 'webkit-desktop', 'chromium-mobile', 'webkit-mobile']) {
    const memberEmail = `member-${project}@familyos.test`;
    const shareEmail = `share-${project}@familyos.test`;
    const bonusEmail = `bonus-member-${project}@familyos.test`;
    const createInvite = async (email) => {
      const response = await setupRequest('synthetic member invitation', `${ORIGIN}/api/v1/household/invites`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ email, role: 'member' }),
      });
      if (response.status !== 201) throw new Error(`Synthetic member invitation failed with ${response.status}`);
      const body = await response.json();
      if (body?.intendedEmail !== email || typeof body?.invitation?.token !== 'string') throw new Error('Synthetic invitation response was incomplete');
      return body.invitation.token;
    };
    const memberToken = await createInvite(memberEmail);
    const shareToken = await createInvite(shareEmail);
    const bonusToken = await createInvite(bonusEmail);
    invitationTokens[project] = { email: memberEmail, token: memberToken };
    bonusInvitationTokens[project] = { email: bonusEmail, token: bonusToken };
    const acceptedShareMember = await setupRequest('member signup', `${ORIGIN}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ inviteToken: shareToken, name: `Synthetic Share Target ${project}`, email: shareEmail, password: 'Synthetic-Share-Target-Password-001!' }),
    });
    if (acceptedShareMember.status !== 200) throw new Error(`Synthetic share target setup failed with ${acceptedShareMember.status}`);
  }
  writePrivate(join(dataDirectory, 'invite.tokens.json'), JSON.stringify(invitationTokens));
  writePrivate(join(dataDirectory, 'bonus-invite.tokens.json'), JSON.stringify(bonusInvitationTokens));
  writePrivate(bootstrapPath, bootstrapToken);

  const cookies = cookieHeaders.map((value) => {
    const pair = value.split(';', 1)[0];
    const split = pair.indexOf('=');
    const maxAge = /;\s*max-age=(\d+)/i.exec(value)?.[1];
    const expiresAttribute = /;\s*expires=([^;]+)/i.exec(value)?.[1];
    const expires = maxAge !== undefined
      ? Math.floor(Date.now() / 1000) + Number(maxAge)
      : expiresAttribute ? Date.parse(expiresAttribute) / 1000 : -1;
    const sameSiteValue = /;\s*samesite=(strict|lax|none)/i.exec(value)?.[1]?.toLowerCase();
    return {
      name: pair.slice(0, split), value: pair.slice(split + 1), domain: '127.0.0.1', path: '/',
      expires, httpOnly: /;\s*httponly/i.test(value), secure: /;\s*secure/i.test(value),
      sameSite: sameSiteValue ? sameSiteValue[0].toUpperCase() + sameSiteValue.slice(1) : 'Lax',
    };
  });
  if (!cookies.some((item) => item.name === 'family-os.session_token' && item.value.length > 0)) {
    throw new Error('Synthetic owner session cookie was not issued');
  }
  const storageStatePath = process.env.FAMILY_OS_E2E_STORAGE_STATE;
  if (!storageStatePath) throw new Error('Playwright private storage state path is not configured');
  writePrivate(storageStatePath, JSON.stringify({ cookies, origins: [] }));
}
