import { homedir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { openDatabase } from '../../../packages/platform/db/index.mjs';
import { authSettingsFromEnvironment, createAuth } from '../../../packages/platform/auth/index.mjs';
import { createPayloadCryptoFromEnvironment } from '../../../packages/platform/runtime/payload-crypto.mjs';
import { createWalletRepository } from '../../../packages/modules/wallet/persistence.mjs';
import { createPurchaseRepository } from '../../../packages/modules/purchases/repository.mjs';
import { createEncryptedArtifactStore } from '../../../packages/platform/artifacts/index.mjs';
import { scanWithClamAV } from '../../../packages/platform/artifacts/clamav.mjs';
import { requirePrivateServiceLock } from '../../../packages/platform/runtime/private-service.mjs';
import { createGmailOAuthService } from '../../../packages/platform/connectors/gmail-oauth.mjs';
import { createMicrosoftGraphOAuthService, microsoftOAuthConfigFromEnvironment } from '../../../packages/platform/connectors/microsoft-graph-oauth.mjs';
import { createPlaidTransactionsService, plaidConfigurationFromEnvironment } from '../../../packages/platform/connectors/plaid-transactions.mjs';

const RUNTIME = Symbol.for('family-os.web-runtime');

function runtimeSettings(environment = process.env) {
  const defaultDataDirectory = join(homedir(), '.local', 'share', 'family-os');
  const dataDirectory = resolve(/*turbopackIgnore: true*/ environment.FAMILY_OS_DATA_DIR || defaultDataDirectory);
  const fromCheckout = relative(resolve(/*turbopackIgnore: true*/ process.cwd()), dataDirectory);
  if (!isAbsolute(dataDirectory) || fromCheckout === '' || (!fromCheckout.startsWith('..') && !isAbsolute(fromCheckout))) {
    throw new TypeError('FAMILY_OS_DATA_DIR must be an absolute private directory outside the application checkout');
  }
  const origin = environment.FAMILY_OS_ORIGIN || 'http://localhost:3000';
  const auth = authSettingsFromEnvironment({
    ...environment,
    FAMILY_OS_ORIGIN: origin,
  });
  return { dataDirectory, databasePath: join(dataDirectory, 'family-os.sqlite3'), ...auth };
}

export async function getRuntime() {
  const globalState = globalThis;
  if (!globalState[RUNTIME]) {
    globalState[RUNTIME] = Promise.resolve().then(() => {
      const settings = runtimeSettings();
      if (process.env.NODE_ENV === 'production') requirePrivateServiceLock(settings.dataDirectory, process.env);
      const payloadCrypto = createPayloadCryptoFromEnvironment();
      let db;
      try {
        const databaseKey = payloadCrypto.databaseKey();
        try { db = openDatabase(settings.databasePath, { encryptionKey: databaseKey }); }
        finally { databaseKey.fill(0); }
        const auth = createAuth(db, settings);
        const walletRepository = createWalletRepository(db, payloadCrypto.cryptor);
        const purchaseRepository = createPurchaseRepository(db, payloadCrypto.cryptor);
        const artifactStore = createEncryptedArtifactStore(db, {
          directory: join(settings.dataDirectory, 'artifacts'),
          cryptor: payloadCrypto.cryptor,
        });
        const googleOAuthConfig = {
          clientId: process.env.FAMILY_OS_GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: process.env.FAMILY_OS_GOOGLE_OAUTH_CLIENT_SECRET,
          redirectUri: process.env.FAMILY_OS_GOOGLE_OAUTH_REDIRECT_URI,
        };
        const gmailOAuthService = createGmailOAuthService(db, {
          clientConfig: Object.values(googleOAuthConfig).every((value) => typeof value === 'string' && value.length > 0)
            ? googleOAuthConfig : null,
          cryptor: payloadCrypto.cryptor,
          artifactStore,
          scanArtifact: (bytes) => scanWithClamAV(bytes),
          purchaseRepository,
          expectedOrigin: settings.origin,
        });
        const microsoftConfig = microsoftOAuthConfigFromEnvironment({ ...process.env, FAMILY_OS_ORIGIN: settings.origin });
        const microsoftGraphOAuthService = createMicrosoftGraphOAuthService(db, {
          clientConfig: microsoftConfig,
          cryptor: payloadCrypto.cryptor,
          artifactStore,
          scanArtifact: (bytes) => scanWithClamAV(bytes),
          purchaseRepository,
          expectedOrigin: settings.origin,
        });
        const plaidConfig = plaidConfigurationFromEnvironment({ ...process.env, FAMILY_OS_ORIGIN: settings.origin });
        const plaidTransactionsService = createPlaidTransactionsService(db, {
          clientConfig: plaidConfig,
          cryptor: payloadCrypto.cryptor,
          expectedOrigin: settings.origin,
        });
        return { db, auth, payloadCryptor: payloadCrypto.cryptor, walletRepository, purchaseRepository, artifactStore,
          gmailOAuthService, microsoftGraphOAuthService, plaidTransactionsService, settings, close: payloadCrypto.close };
      } catch (error) {
        db?.close();
        payloadCrypto.close();
        throw error;
      }
    });
  }
  return globalState[RUNTIME];
}

export { runtimeSettings };
