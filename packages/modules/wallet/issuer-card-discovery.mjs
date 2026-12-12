import { matchCardCatalogAccountName } from './card-catalog.mjs';

const OPAQUE_ACCOUNT_REF = /^[a-f0-9]{64}$/;
const MAX_DISCOVERY_ACCOUNT_GROUPS = 25_000;

function cleanAccountMask(value) {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  return digits.length === 4 ? digits : null;
}

/**
 * Group authorized persisted credit observations by opaque provider account,
 * then propose when one exact product label is corroborated only by repeated
 * exact labels or issuer-only labels for that same issuer. This does not
 * establish account ownership or catalog applicability.
 */
export function discoverIssuerCardAccounts(observations, { limit = 20, offset = 0, matchName = matchCardCatalogAccountName } = {}) {
  if (!Array.isArray(observations) || !Number.isInteger(limit) || limit < 1 || limit > MAX_DISCOVERY_ACCOUNT_GROUPS ||
      !Number.isInteger(offset) || offset < 0 || offset > MAX_DISCOVERY_ACCOUNT_GROUPS || typeof matchName !== 'function') {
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
    const exactProduct = productIds.size === 1 ? exact.find((match) => match.product.id === [...productIds][0])?.product : null;
    const nonConflictingIssuerHistory = exactProduct && matches.every((match) =>
      (match?.status === 'candidate' && match?.match === 'normalized_product_name' && match?.product?.id === exactProduct.id) ||
      (match?.status === 'issuer_only' && match?.issuer?.issuerId === exactProduct.issuerId));
    const matchedObservation = exactProduct ? ordered.find((item) => {
      const match = matchName(item.accountName);
      return match?.status === 'candidate' && match?.match === 'normalized_product_name' && match?.product?.id === exactProduct.id;
    }) : null;
    let discovery;
    if (names.length > 0 && exactProduct && nonConflictingIssuerHistory) {
      const match = exact.length === matches.length ? 'normalized_product_name' : 'normalized_product_name_with_issuer_history';
      discovery = { status: 'candidate', match, product: exactProduct,
        reason: match === 'normalized_product_name'
          ? 'Exact product-name match; issuer account ownership and account terms remain unverified.'
          : 'One exact product name is supported by other observed names for the same issuer; ownership and account terms remain unverified.' };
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
    const representative = discovery.status === 'candidate' && matchedObservation ? matchedObservation : latest;
    return {
      issuerAccountRef,
      observationRef: typeof representative.observationRef === 'string' ? representative.observationRef : null,
      accountName: typeof representative.accountName === 'string' && representative.accountName.trim() ? representative.accountName.trim() : 'Account product name unavailable',
      accountMask: cleanAccountMask(representative.accountMask),
      sourceLabel: typeof representative.sourceLabel === 'string' ? representative.sourceLabel : 'Authorized issuer source',
      observedAt: typeof representative.observedAt === 'string' ? representative.observedAt : null,
      observationCount: group.observations.length,
      observedNames: names,
      ...discovery,
    };
  }).sort((left, right) => String(right.observedAt ?? '').localeCompare(String(left.observedAt ?? '')) || left.issuerAccountRef.localeCompare(right.issuerAccountRef));

  const page = accounts.slice(offset, offset + limit);
  const nextOffset = offset + page.length < accounts.length ? offset + page.length : null;

  return Object.freeze({
    accounts: Object.freeze(page),
    totalAccountCount: accounts.length,
    offset,
    nextOffset,
    moreAccounts: nextOffset !== null,
  });
}
