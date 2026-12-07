export type BonusCatalogCard = {
  recordRef: string;
  status?: string;
  data: Record<string, unknown>;
};

export type BonusCatalogPrefill = {
  key: string;
  cardRef: string;
  productName: string;
  title: string;
  rewardKind: "cash" | "points" | "miles";
  rewardUnitLabel: string;
  rewardValue: string;
  minimumSpend: string;
  windowMonths: number | null;
  description: string;
  catalogAsOf: string | null;
  sourceLabel: string;
  sourceAsOf: string | null;
  sourceEvidenceRef: string | null;
  officialUrl: string;
};

const SNAPSHOT_VERSION = "opencard-db@0.4.2";
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const clean = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean && clean.length <= maxLength ? clean : null;
}

function dateOnly(value: unknown): string | null {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

function positiveDecimal(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const source = String(value);
  const match = /^(0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$/.exec(source);
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor <= 0n) return null;
  return `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}`;
}

function factText(value: unknown): string | null {
  if (typeof value === "string") return cleanText(value, 160);
  if (value && typeof value === "object" && "value" in value) return cleanText((value as { value?: unknown }).value, 160);
  return null;
}

function rewardUnit(value: unknown): { kind: BonusCatalogPrefill["rewardKind"]; label: string } | null {
  const source = cleanText(value, 40);
  if (!source) return null;
  const key = source.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[®™©]/g, "")
    .replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const cashLabels: Record<string, string> = {
    usd: "cash",
    "usd cash back": "cash back",
    "cash back usd": "cash back",
    "usd cash rewards": "cash rewards",
    "cash rewards usd": "cash rewards",
    "cash rewards": "cash rewards",
    "cash bonus": "cash bonus",
    "reward dollars": "Reward Dollars",
    "usd statement credit": "statement credit",
    "statement credit": "statement credit",
  };
  if (Object.hasOwn(cashLabels, key)) return { kind: "cash", label: cashLabels[key] };

  const knownLabels: Record<string, string> = {
    "membership rewards points": "Membership Rewards points",
    "hilton honors bonus points": "Hilton Honors bonus points",
    "marriott bonvoy points": "Marriott Bonvoy points",
    "amtrak guest rewards points": "Amtrak Guest Rewards points",
    "bwr points": "BWR points",
    "hsbc rewards points": "HSBC Rewards points",
    "virgin points": "Virgin points",
    "flying blue miles": "Flying Blue miles",
    "aadvantage miles": "AAdvantage miles",
    "aadvantage bonus miles": "AAdvantage bonus miles",
    lifemiles: "LifeMiles",
  };
  const label = Object.hasOwn(knownLabels, key) ? knownLabels[key] : source.replace(/[_-]+/g, " ");
  if (key === "points" || key.endsWith(" points")) return { kind: "points", label };
  if (key === "miles" || key.endsWith(" miles") || key === "lifemiles") return { kind: "miles", label };
  return null;
}

function safeHttpsUrl(value: unknown): string | null {
  const text = cleanText(value, 400);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}

function safeEvidenceReference(value: string): string | null {
  const url = new URL(value);
  return !url.search && !url.hash ? value : null;
}

export function walletBonusCatalogPrefill(card: BonusCatalogCard): BonusCatalogPrefill | null {
  if (!card || typeof card.recordRef !== "string" || !card.data || typeof card.data !== "object" || Array.isArray(card.data)) return null;
  if (card.status && card.status !== "active") return null;
  const data = card.data;
  if (data.catalogSnapshotVersion !== SNAPSHOT_VERSION || typeof data.catalogSignupBonusHint !== "object" || data.catalogSignupBonusHint === null) return null;
  const productId = cleanText(data.catalogProductId, 100);
  const productName = factText(data.product);
  const officialUrl = safeHttpsUrl(data.catalogOfficialUrl);
  const hint = data.catalogSignupBonusHint as Record<string, unknown>;
  const reward = rewardUnit(hint.unit);
  if (!productId || !productName || !officialUrl || !reward || hint.spendCurrency !== "USD") return null;
  const rewardKind = reward.kind;

  let rewardValue: string | null;
  if (rewardKind === "cash") rewardValue = positiveDecimal(hint.amount);
  else rewardValue = Number.isSafeInteger(hint.amount) && Number(hint.amount) > 0 ? String(hint.amount) : null;
  const minimumSpend = positiveDecimal(hint.spendRequired);
  const description = cleanText(hint.description, 500);
  if (!rewardValue || !minimumSpend || !description) return null;

  const months = Number.isSafeInteger(hint.months) && Number(hint.months) >= 1 && Number(hint.months) <= 24
    ? Number(hint.months) : null;
  const sourceAsOf = dateOnly(hint.asOf);
  const catalogAsOf = sourceAsOf ?? dateOnly(data.catalogLastVerified);
  const rewardUnitLabel = reward.label;
  const compactRewardLabel = rewardUnitLabel.replace(/\bbonus\b/gi, "").replace(/\s+/g, " ").trim();
  const title = ["cash", "points", "miles"].includes(rewardUnitLabel)
    ? `${rewardValue} ${rewardUnitLabel} welcome offer`
    : `${compactRewardLabel} offer`;
  return {
    key: `${card.recordRef}:${productId}:${catalogAsOf ?? "undated"}`,
    cardRef: card.recordRef,
    productName,
    title,
    rewardKind,
    rewardUnitLabel,
    rewardValue,
    minimumSpend,
    windowMonths: months,
    description,
    catalogAsOf,
    sourceLabel: `OpenCard DB ${SNAPSHOT_VERSION}`,
    sourceAsOf,
    sourceEvidenceRef: safeEvidenceReference(officialUrl),
    officialUrl,
  };
}
