# ADR: versioned encrypted payloads with explicit local keys

**Status:** Accepted for the encrypted-payload foundation. Runtime persistence integration remains pending.

## Decision

Use Node built-in AES-256-GCM for selected sensitive values. Every encrypted value uses the exact versioned envelope `{ version, algorithm, keyId, nonce, ciphertext, tag }`, a fresh 12-byte nonce, and a 16-byte authentication tag. Additional authenticated data binds the envelope version/algorithm/key ID to the exact context `{ purpose, householdId, ownerId, recordRef, schemaVersion }`. Values with the wrong record context or key fail closed with a generic authentication error.

Provision a random 32-byte key through explicit `createKeyFile` invocation. Load only named key IDs from owner-only POSIX files using `loadKeyResolver`. Rotation selects a new active key ID while retaining listed old keys for decryption; `openJson` and `openBytes` ask the key resolver for the envelope's `keyId`, and this package does not silently discover keys or rewrap rows. Infrastructure builds `createPayloadCryptor({ activeKeyId, resolveKey })`, then passes repositories its `sealJson(value, context)`, `openJson(envelope, context)`, `sealBytes(bytes, context)`, and `openBytes(envelope, context)` closures. Binary methods accept only Buffer/Uint8Array and enforce a 32 MiB cap (at least 25 MiB evidence files are supported). The key-provider callback returns a disposable 32-byte copy which the cryptor wipes; repository code never receives or manipulates raw keys. Missing or unsafe key material is a startup/configuration failure. There is no Better Auth secret fallback and no automatic startup key generation.

## Rationale

AES-GCM provides confidentiality plus integrity in a well-supported Node primitive without adding a mandatory dependency. AAD prevents ciphertext from being moved between household, owner, record, purpose, or schema contexts. Explicit key IDs allow staged rotation without weakening unknown-key handling. File ownership, private modes, no-follow open, and single-link checks reduce accidental exposure and common path substitution risks for a single-host installation.

## Consequences and limits

- Callers must identify and encrypt sensitive value fields before persistence. Repositories must use only the four cryptor closures. An encrypted payload envelope must not be copied into logs, events, search indexes, or notification text.
- Local key files contain plaintext key material encoded as base64 and rely on POSIX owner-only permissions plus the host's disk encryption. This is not a hardware-backed key vault.
- This does not encrypt SQLite pages, indexes, WAL/journal files, runtime memory, logs, browser state, or unwrapped backups. It is not a substitute for full-disk encryption.
- JavaScript strings and decrypted objects cannot be reliably zeroed; only owned `Buffer` copies and resolver key buffers are explicitly zeroed.
- Key creation and keyring loading currently require POSIX UID/mode support and `O_NOFOLLOW`. Unsupported hosts fail closed.
- Application runtime startup is not wired to this resolver in this change. The next persistence integration must load an explicitly provisioned keyring and block sensitive writes if it is absent; it must not create a key at startup.
