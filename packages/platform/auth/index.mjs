import { betterAuth } from 'better-auth';
import { passkey } from '@better-auth/passkey';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const SESSION_SECONDS = 60 * 60 * 24 * 7;

export function parsePrivateOrigin(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError('FAMILY_OS_ORIGIN must be a valid absolute origin');
  }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new TypeError('FAMILY_OS_ORIGIN must contain only an HTTP(S) origin');
  }
  if (parsed.protocol !== 'https:' && !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new TypeError('Family OS requires HTTPS except on loopback development hosts');
  }
  return parsed.origin;
}

export function validateAuthSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 40 || Buffer.from(secret, 'base64url').length < 32) {
    throw new TypeError('FAMILY_OS_AUTH_SECRET must encode at least 32 random bytes');
  }
  return secret;
}

export function createAuth(db, { origin, secret } = {}) {
  if (!db?.prepare) throw new TypeError('An initialized SQLite database is required');
  const baseURL = parsePrivateOrigin(origin);
  const validatedSecret = validateAuthSecret(secret);
  const secure = new URL(baseURL).protocol === 'https:';
  const rpID = new URL(baseURL).hostname;
  return betterAuth({
    appName: 'Family OS',
    baseURL,
    trustedOrigins: [baseURL],
    database: db,
    secret: validatedSecret,
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      requireEmailVerification: false,
      minPasswordLength: 14,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: SESSION_SECONDS,
      updateAge: 60 * 60 * 12,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 20,
      customRules: {
        '/sign-in/email': { window: 60, max: 20 },
        '/sign-up/email': { window: 60, max: 20 },
        '/sign-in/passkey': { window: 60, max: 20 },
      },
    },
    advanced: {
      useSecureCookies: secure,
      cookiePrefix: 'family-os',
      defaultCookieAttributes: {
        httpOnly: true,
        secure,
        // OAuth providers return through a top-level cross-site GET. Lax still
        // blocks cross-site POSTs while keeping the authenticated session on
        // that callback; provider state, PKCE, and origin checks remain required.
        sameSite: 'lax',
        path: '/',
      },
      database: {
        generateId: 'uuid',
        validateSchema: true,
      },
    },
    plugins: [passkey({ rpID, rpName: 'Family OS', origin: baseURL })],
  });
}

export function authSettingsFromEnvironment(environment = process.env) {
  const origin = parsePrivateOrigin(environment.FAMILY_OS_ORIGIN);
  const secret = validateAuthSecret(environment.FAMILY_OS_AUTH_SECRET);
  return { origin, secret };
}
