export type DateOnly = string;

export type Cadence = "monthly" | "quarterly" | "semiannual" | "calendar_annual" | "anniversary";

export interface Period {
  start: DateOnly;
  end: DateOnly;
  key: string;
  timezone: string;
  basis: "calendar" | "account_anniversary";
}

function parseDateOnly(value: DateOnly): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error(`Invalid ISO date-only value: ${value}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`Invalid calendar date: ${value}`);
  }
  return { year, month, day };
}

function dateOnly(year: number, month: number, day: number): DateOnly {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDays(value: DateOnly, count: number): DateOnly {
  const { year, month, day } = parseDateOnly(value);
  const d = new Date(Date.UTC(year, month - 1, day + count));
  return dateOnly(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function anniversary(year: number, anchor: DateOnly): DateOnly {
  const { month, day } = parseDateOnly(anchor);
  return dateOnly(year, month, Math.min(day, daysInMonth(year, month)));
}

export function isDateOnly(value: string): value is DateOnly {
  try {
    parseDateOnly(value);
    return true;
  } catch {
    return false;
  }
}

export function compareDates(left: DateOnly, right: DateOnly): number {
  parseDateOnly(left);
  parseDateOnly(right);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function subtractCalendarMonths(value: DateOnly, count: number): DateOnly {
  if (!Number.isInteger(count) || count < 0) throw new Error("Month count must be a non-negative integer");
  const { year, month, day } = parseDateOnly(value);
  const zeroBased = year * 12 + month - 1 - count;
  const targetYear = Math.floor(zeroBased / 12);
  const targetMonth = ((zeroBased % 12) + 12) % 12 + 1;
  return dateOnly(targetYear, targetMonth, Math.min(day, daysInMonth(targetYear, targetMonth)));
}

export function benefitPeriod(input: {
  asOf: DateOnly;
  cadence: Cadence | null;
  timezone: string | null;
  anchor?: DateOnly | null;
}): { status: "known"; period: Period } | { status: "unknown"; reason: string } {
  const { year, month } = parseDateOnly(input.asOf);
  if (!input.cadence) return { status: "unknown", reason: "Benefit reset cadence has not been verified" };
  if (!input.timezone) return { status: "unknown", reason: "Issuer or account timezone is unknown" };
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: input.timezone }).format(new Date(0));
  } catch {
    return { status: "unknown", reason: "Timezone is not a valid IANA timezone" };
  }
  if (input.cadence === "anniversary") {
    if (!input.anchor) return { status: "unknown", reason: "Account anniversary date is required" };
    parseDateOnly(input.anchor);
    const thisYear = anniversary(year, input.anchor);
    const start = compareDates(input.asOf, thisYear) >= 0 ? thisYear : anniversary(year - 1, input.anchor);
    const startYear = parseDateOnly(start).year;
    const end = addDays(anniversary(startYear + 1, input.anchor), -1);
    return { status: "known", period: { start, end, key: `anniversary:${start}`, timezone: input.timezone, basis: "account_anniversary" } };
  }
  const startMonth = input.cadence === "monthly" ? month
    : input.cadence === "quarterly" ? Math.floor((month - 1) / 3) * 3 + 1
      : input.cadence === "semiannual" ? (month <= 6 ? 1 : 7) : 1;
  const endMonth = input.cadence === "monthly" ? startMonth
    : input.cadence === "quarterly" ? startMonth + 2
      : input.cadence === "semiannual" ? startMonth + 5 : 12;
  const start = dateOnly(year, startMonth, 1);
  const end = dateOnly(year, endMonth, daysInMonth(year, endMonth));
  const key = input.cadence === "monthly" ? `${year}-${String(month).padStart(2, "0")}`
    : input.cadence === "quarterly" ? `${year}-Q${Math.floor((month - 1) / 3) + 1}`
      : input.cadence === "semiannual" ? `${year}-H${month <= 6 ? 1 : 2}` : `${year}`;
  return { status: "known", period: { start, end, key, timezone: input.timezone, basis: "calendar" } };
}

