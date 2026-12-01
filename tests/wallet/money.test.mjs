import test from "node:test";
import assert from "node:assert/strict";
import { addMoney, allocateLargestRemainder, formatMajorAmount, money, parseMajorAmount, subtractMoney } from "../../packages/modules/wallet/src/money.ts";

test("wallet money accepts exact decimal strings and formats minor units without floating point", () => {
  assert.deepEqual(parseMajorAmount("123.45", "USD"), { minor: 12345, currency: "USD" });
  assert.equal(formatMajorAmount(money(-7, "USD")), "-0.07");
  assert.throws(() => parseMajorAmount("0.001", "USD"), /fractional digits/);
  assert.throws(() => addMoney(money(100, "USD"), money(100, "CAD")), /Currency mismatch/);
  assert.equal(subtractMoney(money(300, "USD"), money(100, "USD")).minor, 200);
  assert.throws(() => addMoney({ minor: 0.5, currency: "USD" }, { minor: 0.5, currency: "USD" }), /safe integer/);
  assert.throws(() => addMoney(money(Number.MAX_SAFE_INTEGER, "USD"), money(1, "USD")), /safe integer/);
});

test("wallet stable weighted allocation sums exact cents and breaks ties by stable key", () => {
  assert.deepEqual(allocateLargestRemainder(100, [{ key: "b", weight: 1 }, { key: "a", weight: 1 }, { key: "c", weight: 1 }]), [
    { key: "a", minor: 34 }, { key: "b", minor: 33 }, { key: "c", minor: 33 },
  ]);
  assert.deepEqual(allocateLargestRemainder(-100, [{ key: "a", weight: 1 }, { key: "b", weight: 1 }]), [{ key: "a", minor: -50 }, { key: "b", minor: -50 }]);
  assert.throws(() => allocateLargestRemainder(1, [{ key: "a", weight: 0 }]), /positive/);
});

test("wallet allocation tie-breaking and output order use locale-independent code-unit order", () => {
  const result = allocateLargestRemainder(2, [
    { key: "é", weight: 1 },
    { key: "a", weight: 1 },
    { key: "A", weight: 1 },
  ]);
  assert.deepEqual(result, [
    { key: "A", minor: 1 },
    { key: "a", minor: 1 },
    { key: "é", minor: 0 },
  ]);
});

