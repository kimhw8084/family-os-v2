# Encrypted payload and key-file interface

This package encrypts selected application payloads with Node's built-in `node:crypto` AES-256-GCM. It adds no runtime dependency. The version 1 envelope is:

```json
{"version":1,"algorithm":"A256GCM","keyId":"key-2026-01","nonce":"base64url","ciphertext":"base64url","tag":"base64url"}
```

The authenticated additional data binds `version`, `algorithm`, and `keyId` to all five context values: `purpose`, `householdId`, `ownerId`, `recordRef`, and `schemaVersion`. Callers must supply the same complete context to decrypt. Household, owner, record, and purpose values are opaque stable IDs; the schema version is a positive integer. A wrong key or any context mismatch produces the same `PayloadOpenError` without exposing cryptographic details.

## API

- `createKeyFile(absolutePath, { keyId })` explicitly creates one random 32-byte key. It returns `{ keyId, path }`, never the key. It refuses overwrite and is an owner-initiated provisioning operation. It is not called by application startup.
- `loadKeyFile(absolutePath)` returns `{ keyId, key }`. The returned `Buffer` is caller-owned; zero it with `key.fill(0)` when it is no longer needed.
- `loadKeyResolver({ directory, activeKeyId, keyIds })` loads exactly the listed files named `<keyId>.key.json`; it never scans for or guesses keys. Rotation uses a new active key ID while listing retained old IDs for reads.
- `createKeyResolver({ activeKeyId, keys })` validates explicit 32-byte key material. Its `resolveKey(keyId)` method is a bootstrap-only provider that returns a disposable 32-byte copy; keep it in infrastructure code and never pass it to repositories.
- `createPayloadCryptor({ activeKeyId, resolveKey })` returns `{ sealJson(value, context), openJson(envelope, context), sealBytes(bytes, context), openBytes(envelope, context) }`. `resolveKey` must synchronously return a disposable 32-byte `Buffer`/`Uint8Array` for the requested ID, including retained IDs needed for rotation. The cryptor copies and zeroes that callback result after use. Pass these closures to repositories; repositories must not receive the key provider or manipulate key material.
- `sealBytes` accepts only `Buffer` or `Uint8Array`; binary payloads are capped at 32 MiB, so files up to 25 MiB fit. `openBytes` returns an owned `Buffer`; wipe it after use. Binary data uses the same envelope, context binding, key resolver, and rotation rules as JSON.
- `encryptPayload(bytesOrUtf8, resolver, context)` and `decryptPayload(envelopeOrJson, resolver, context)` handle binary or UTF-8 payloads.
- `encryptJsonPayload(value, resolver, context)` and `decryptJsonPayload(envelopeOrJson, resolver, context)` handle JSON values for low-level infrastructure use. Repository code should use `createPayloadCryptor` closures.
- `serializeEnvelope(envelope)` / `parseEnvelope(json)` validate the exact version 1 envelope shape.
- `destroyKeyResolver(resolver)` zeroes the resolver's in-process key buffers during shutdown or key replacement and disables its `resolveKey` provider.

The key-file directory must be absolute, owned by the current POSIX user, and mode `0700`; the key file must be a regular single-link file owned by that user and mode `0600`. Loading and creation reject symlinked path components. Creation makes a missing directory privately but fails if an existing directory has unsafe permissions. The loader requires `O_NOFOLLOW` support and fails closed on platforms where POSIX ownership/mode checks are unavailable. The key file is a plaintext base64 representation of the key protected by these filesystem permissions; it is not an encrypted key vault.

## Integration rules

Provision keys explicitly before starting the application. At startup, load the configured key IDs with `loadKeyResolver`; missing, malformed, unsafe, or unknown keys must prevent encrypted writes. Never derive or fall back to `FAMILY_OS_AUTH_SECRET`, Better Auth secrets, environment secrets, or a newly generated startup key. Do not log plaintext, key material, key-file contents, full envelopes, tags, or ciphertext. Do not put encrypted payloads or their plaintext in event payloads; events should carry only authorized record references and safe version/status fields.

The application runtime accepts `FAMILY_OS_KEY_DIRECTORY`, `FAMILY_OS_ACTIVE_KEY_ID`, `FAMILY_OS_DATABASE_KEY_ID`, and a comma-separated `FAMILY_OS_KEY_IDS`. Create two separate keys explicitly by running `FAMILY_OS_KEY_DIRECTORY=/absolute/private/path FAMILY_OS_KEY_ID=payload-v1 npm run keys:create` and then the same command with `FAMILY_OS_KEY_ID=database-v1`. Set the active/database IDs and `FAMILY_OS_KEY_IDS=payload-v1,database-v1` before starting both web and worker processes. The SQLite key is derived with HKDF from its separate root key ID; changing it requires an explicit database rekey operation. Key creation never runs during application startup.

Encrypt value-bearing fields before SQLite persistence and store the serialized envelope as that field's value. Keep queryable indexes and metadata minimal and nonsensitive. During key rotation, include both current and old key IDs in the resolver until every retained record is re-encrypted and independently verified; remove an old key only after the migration and backup-retention policy permits it.

## Limits

This protects only values passed through this package. It does **not** encrypt SQLite pages, indexes, schema, WAL/journal files, query results, logs, process memory, crash dumps, browser storage, or unwrapped backup files. Decrypted JSON objects and JavaScript strings cannot be reliably zeroed by JavaScript garbage collection. The AES-GCM nonce is a fresh random 96-bit value per envelope; do not reuse a nonce/key pair or re-encrypt by copying an old envelope. JSON payloads are limited to 64 MiB and binary payloads to 32 MiB. Key-file backup, OS disk encryption, account recovery, service installation, key rotation orchestration, and data rewrapping remain deployment responsibilities.
