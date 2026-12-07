import { matchCardCatalogAccountName } from './card-catalog.mjs';

const OPAQUE_ACCOUNT_REF = /^[a-f0-9]{64}$/;

function cleanAccountMask(value) {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  return digits.length === 4 ? digits : null;
}

/**
 * Group authorized persisted credit observations by opaque provider account,
 * then propose only when all observed product names uniquely match the same
 * exact catalog product. This does not establish account ownership or catalog
 * applicability.
 */
export function discoverIssuerCardAccounts(observations, { limit = 20, matchName = matchCardCatalogAccountName } = {}) {
  if (!Array.isArray(observations) || !Number.isInteger(limit) || limit < 1 || limit > 100 || typeof matchName !== 'function') {
    throw new TypeError('issuer_card_discovery_input_invalid');
  }
  const groups = new Map();
  for (const item of observations) {
    if (item?.sourceAuthorized !== true || item?.accountType !== 'credit' || item?.state !== 'active' ||
        !OPAQUE_ACCOUNT_REF.test(item.issuerAccountRef ?? '')) continue;
    let group = groups.get(item.issuerAccountRef);
    if (!group) {
      group = { names: new Set(), observations: [] };
      groups.set(item.issuerAccountRef, group);
    }
    if (typeof item.accountName === 'string' && item.accountName.trim()) group.names.add(item.accountName.trim());
    group.observations.push(item);
  }

  const accounts = [...groups.entries()].map(([issuerAccountRef, group]) => {
    const ordered = [...group.observations].sort((left, right) =>
      String(right.observedAt ?? '').localeCompare(String(left.observedAt ?? '')) ||
      String(right.observationRef ?? '').localeCompare(String(left.observationRef ?? '')));
    const latest = ordered[0];
    const names = [...group.names];
    const matches = names.map((name) => matchName(name));
    const exact = matches.filter((match) => match?.status === 'candidate' && match?.match === 'normalized_product_name' && match?.product);
    const productIds = new Set(exact.map((match) => match.product.id));
    let discovery;
    if (names.length > 0 && exact.length === matches.length && productIds.size === 1) {
      discovery = { status: 'candidate', match: 'normalized_product_name', product: exact[0].product,
        reason: 'Exact product-name match; issuer account ownership and account terms remain unverified.' };
    } else if (productIds.size > 1 || (exact.length > 0 && exact.length !== matches.length)) {
      discovery = { status: 'ambiguous', match: null, product: null,
        reason: 'Observed account names do not resolve to one exact product.' };
    } else {
      const unresolved = matches.find((match) => match?.status !== 'candidate') ?? matches[0];
      discovery = names.length === 0
        ? { status: 'unknown', match: null, product: null, reason: 'The source did not provide a product name.' }
        : { status: unresolved?.status ?? 'unknown', match: null, product: null,
          reason: unresolved?.reason ?? 'The product name does not uniquely match the public catalog.' };
    }
    return {
      issuerAccountRef,
      observationRef: typeof latest.observationRef === 'string' ? latest.observationRef : null,
      accountName: typeof latest.accountName === 'string' && latest.accountName.trim() ? latest.accountName.trim() : 'Account product name unavailable',
      accountMask: cleanAccountMask(latest.accountMask),
      sourceLabel: typeof latest.sourceLabel === 'string' ? latest.sourceLabel : 'Authorized issuer source',
      observedAt: typeof latest.observedAt === 'string' ? latest.observedAt : null,
      observationCount: group.observations.length,
      observedNames: names,
      ...discovery,
    };
  }).sort((left, right) => String(right.observedAt ?? '').localeCompare(String(left.observedAt ?? '')) || left.issuerAccountRef.localeCompare(right.issuerAccountRef));

  return Object.freeze({
    accounts: Object.freeze(accounts.slice(0, limit)),
    totalAccountCount: accounts.length,
    moreAccounts: accounts.length > limit,
  });
}
