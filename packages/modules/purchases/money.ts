import type { CurrencyCode, Money } from "./types.ts";

const ISO_CURRENCY = /^[A-Z]{3}$/;

export function currencyCode(value: string): CurrencyCode {
  if (!ISO_CURRENCY.test(value)) throw new RangeError(`Invalid ISO currency code: ${value}`);
  return value as CurrencyCode;
}

export function assertMinor(value: number, label = "minor units"): number {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be a safe integer`);
  return value;
}

export function assertMoney(value: Money): Money {
  currencyCode(value.currency);
  assertMinor(value.minor);
  return value;
}

export function addMoney(a: Money, b: Money): Money {
  assertMoney(a);
  assertMoney(b);
  if (a.currency !== b.currency) throw new RangeError("Cannot add different currencies without an evidenced FX rate");
  return { minor: assertMinor(a.minor + b.minor), currency: a.currency };
}

export interface AllocationWeight {
  id: string;
  weightMinor: number | null;
}

export interface AllocatedAmount {
  id: string;
  amountMinor: number | null;
  reason?: "amount_unknown" | "basis_unknown";
}

/** Exact largest-remainder allocation, with stable ID tie-breaking. */
export function allocateLargestRemainder(amountMinor: number, weights: AllocationWeight[]): AllocatedAmount[] {
  assertMinor(amountMinor, "amount");
  if (amountMinor < 0) throw new RangeError("Allocation amount must be nonnegative");
  if (weights.length === 0) return [];
  if (new Set(weights.map((x) => x.id)).size !== weights.length) throw new Error("Allocation IDs must be unique");
  if (weights.some((x) => x.weightMinor == null || !Number.isSafeInteger(x.weightMinor) || x.weightMinor < 0)) {
    return weights.map(({ id }) => ({ id, amountMinor: null, reason: "basis_unknown" }));
  }
  const total = weights.reduce((sum, x) => sum + BigInt(x.weightMinor!), 0n);
  if (total === 0n) throw new RangeError("Allocation weights must have a positive sum");

  const numerator = BigInt(amountMinor);
  const rows = weights.map(({ id, weightMinor }) => {
    const product = numerator * BigInt(weightMinor!);
    return { id, floor: product / total, remainder: product % total };
  });
  let centsLeft = numerator - rows.reduce((sum, row) => sum + row.floor, 0n);
  const winners = [...rows].sort((a, b) => a.remainder === b.remainder
    ? a.id.localeCompare(b.id)
    : a.remainder > b.remainder ? -1 : 1);
  for (let index = 0; centsLeft > 0n; index += 1, centsLeft -= 1n) winners[index % winners.length].floor += 1n;
  return rows.map((row) => ({ id: row.id, amountMinor: Number(row.floor) }));
}

export function allocateLineAmountToUnits(lineAmountMinor: number | null, unitIds: string[]): AllocatedAmount[] {
  if (lineAmountMinor == null) return unitIds.map((id) => ({ id, amountMinor: null, reason: "amount_unknown" }));
  assertMinor(lineAmountMinor, "line amount");
  if (lineAmountMinor < 0) throw new RangeError("Line amount must be nonnegative");
  return allocateLargestRemainder(lineAmountMinor, unitIds.map((id) => ({ id, weightMinor: 1 })));
}

export function allocateOrderLevelCost(
  amountMinor: number | null,
  lines: Array<{ id: string; itemAmountMinor: number | null }>,
): AllocatedAmount[] {
  if (amountMinor == null) return lines.map(({ id }) => ({ id, amountMinor: null, reason: "amount_unknown" }));
  return allocateLargestRemainder(amountMinor, lines.map(({ id, itemAmountMinor: weightMinor }) => ({ id, weightMinor })));
}

export function sumMinor(values: Array<number | null>): number | null {
  if (values.some((value) => value == null)) return null;
  return values.reduce<number>((total, value) => assertMinor(total + value!), 0);
}
