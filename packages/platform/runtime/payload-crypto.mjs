import { resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { hkdfSync } from 'node:crypto';
import { createPayloadCryptor, destroyKeyResolver, loadKeyResolver } from '../crypto/index.mjs';

function required(environment, name) {
  const value = environment[name];
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`${name} is required for private payload storage`);
  return value.trim();
}

export function payloadCryptoSettingsFromEnvironment(environment = process.env) {
  const directory = required(environment, 'FAMILY_OS_KEY_DIRECTORY');
  if (!directory.startsWith('/')) throw new TypeError('FAMILY_OS_KEY_DIRECTORY must be an absolute path');
  const activeKeyId = required(environment, 'FAMILY_OS_ACTIVE_KEY_ID');
  const databaseKeyId = required(environment, 'FAMILY_OS_DATABASE_KEY_ID');
  const keyIds = required(environment, 'FAMILY_OS_KEY_IDS').split(',').map((id) => id.trim());
  if (keyIds.some((id) => !id) || new Set(keyIds).size !== keyIds.length ||
      !keyIds.includes(activeKeyId) || !keyIds.includes(databaseKeyId) || activeKeyId === databaseKeyId) {
    throw new TypeError('FAMILY_OS_KEY_IDS must list distinct payload and database key IDs');
  }
  return Object.freeze({ directory: resolve(directory), activeKeyId, databaseKeyId, keyIds: Object.freeze(keyIds) });
}

/** Load only explicitly configured keys. Missing or unsafe key files fail startup. */
export function createPayloadCryptoFromEnvironment(environment = process.env) {
  const settings = payloadCryptoSettingsFromEnvironment(environment);
  const resolver = loadKeyResolver(settings);
  const cryptor = createPayloadCryptor({
    activeKeyId: resolver.activeKeyId,
    resolveKey: (keyId) => resolver.resolveKey(keyId),
  });
  let closed = false;
  return Object.freeze({
    cryptor,
    settings,
    databaseKey() {
      const sourceKey = resolver.resolveKey(settings.databaseKeyId);
      try {
        return Buffer.from(hkdfSync('sha256', sourceKey, 'family-os-v2-key-separation', `sqlite3mc-sqleet-v1:${settings.databaseKeyId}`, 32));
      } finally {
        sourceKey.fill(0);
      }
    },
    close() {
      if (closed) return false;
      closed = true;
      return destroyKeyResolver(resolver);
    },
  });
}
