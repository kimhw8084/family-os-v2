export interface Money {
  minor: number;
  currency: string;
}

export interface WeightedKey {
  key: string;
  weight: bigint | number;
}

/** Compare strings by ECMAScript UTF-16 code-unit order, independent of locale. */
function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertCurrency(currency: string): void {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be an uppercase ISO-4217 code");
}

export function money(minor: number, currency: string): Money {
  assertCurrency(currency);
  if (!Number.isSafeInteger(minor)) throw new Error("Money must be a safe integer number of minor units");
  return { minor, currency };
}

export function addMinorUnits(left: number, right: number): number {
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) throw new Error("Money must use safe integer minor units");
  const result = left + right;
  if (!Number.isSafeInteger(result)) throw new Error("Minor-unit total exceeds the safe integer range");
  return result;
}

export function parseMajorAmount(value: string, currency: string, scale = 2): Money {
  assertCurrency(currency);
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) throw new Error("Unsupported currency scale");
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) throw new Error("Amount must be a plain decimal string");
  const fraction = match[3] ?? "";
  if (fraction.length > scale) throw new Error("Amount has more fractional digits than its currency scale");
  const factor = 10n ** BigInt(scale);
  const fractionValue = BigInt((fraction + "0".repeat(scale)).slice(0, scale) || "0");
  const absolute = BigInt(match[2]) * factor + fractionValue;
  const signed = match[1] === "-" ? -absolute : absolute;
  const asNumber = Number(signed);
  if (!Number.isSafeInteger(asNumber)) throw new Error("Amount exceeds safe integer range");
  return money(asNumber, currency);
}

export function addMoney(left: Money, right: Money): Money {
  assertSameCurrency(left, right);
  return money(addMinorUnits(left.minor, right.minor), left.currency);
}

export function subtractMoney(left: Money, right: Money): Money {
  assertSameCurrency(left, right);
  if (!Number.isSafeInteger(right.minor)) throw new Error("Money must use safe integer minor units");
  return money(addMinorUnits(left.minor, -right.minor), left.currency);
}

export function assertSameCurrency(left: Money, right: Money): void {
  if (left.currency !== right.currency) throw new Error(`Currency mismatch: ${left.currency} and ${right.currency}`);
}

export function formatMajorAmount(value: Money, scale = 2): string {
  if (!Number.isSafeInteger(value.minor)) throw new Error("Money must be a safe integer number of minor units");
  if (!Number.isInteger(scale) || scale < 0 || scale > 6) throw new Error("Unsupported currency scale");
  const factor = 10n ** BigInt(scale);
  const signed = BigInt(value.minor);
  const abs = signed < 0n ? -signed : signed;
  const major = abs / factor;
  const fraction = (abs % factor).toString().padStart(scale, "0");
  return `${signed < 0n ? "-" : ""}${major}${scale ? `.${fraction}` : ""}`;
}

/** Allocate signed minor units by integer weights; ties resolve by stable key. */
export function allocateLargestRemainder(totalMinor: number, entries: WeightedKey[]): Array<{ key: string; minor: number }> {
  if (!Number.isSafeInteger(totalMinor)) throw new Error("Allocation total must be safe integer minor units");
  if (entries.length === 0) {
    if (totalMinor !== 0) throw new Error("Cannot allocate a non-zero amount without recipients");
    return [];
  }
  const keys = new Set<string>();
  const normalized = entries.map(({ key, weight }) => {
    if (!key || keys.has(key)) throw new Error("Allocation keys must be non-empty and unique");
    keys.add(key);
    const normalizedWeight = typeof weight === "bigint" ? weight : Number.isSafeInteger(weight) ? BigInt(weight) : -1n;
    if (normalizedWeight < 0n) throw new Error("Allocation weights must be non-negative integers");
    return { key, weight: normalizedWeight };
  });
  const weightTotal = normalized.reduce((sum, entry) => sum + entry.weight, 0n);
  if (weightTotal === 0n) throw new Error("At least one allocation weight must be positive");
  const signedTotal = BigInt(totalMinor);
  const sign = signedTotal < 0n ? -1n : 1n;
  const magnitude = signedTotal < 0n ? -signedTotal : signedTotal;
  const allocations = normalized.map(({ key, weight }) => {
    const numerator = magnitude * weight;
    return { key, amount: numerator / weightTotal, remainder: numerator % weightTotal };
  });
  let left = magnitude - allocations.reduce((sum, item) => sum + item.amount, 0n);
  const ranked = [...allocations].sort((a, b) => a.remainder === b.remainder
    ? compareCodeUnits(a.key, b.key)
    : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; left > 0n; i += 1, left -= 1n) ranked[i].amount += 1n;
  return allocations
    .map(({ key, amount }) => ({ key, minor: Number(amount * sign) }))
    .sort((a, b) => compareCodeUnits(a.key, b.key));
}

