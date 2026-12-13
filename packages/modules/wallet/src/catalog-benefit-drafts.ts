import { createHash } from "node:crypto";
import { getCardCatalogProductById } from "../card-catalog.mjs";
import { validateBenefitDefinition, type WalletBenefitRecord } from "./benefit-workflow.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RECORD_NAMESPACE = "a2dd1d8a-2b10-5d6e-9a72-0d42d2b1ee05";
const ACTION_NAMESPACE = "640f0dcc-a859-5ad2-9aaf-bbf561fddbf0";

export type CatalogBenefitHint = {
  version: string;
  productId: string;
  benefitId: string;
  title: string;
  description: string;
  category: string | null;
  attribution: "issuer" | "co-brand" | "network" | "community";
  officialUrl: string | null;
  officialUrlWithheld: boolean;
  sourceUrls: string[];
  sourceCount: number;
  sourceOmissionCount: number;
  lastVerified: string | null;
  sourceScopeNote: string | null;
  applicability: "unknown";
  issuerTerms?: {
    version: string;
    state: "source_candidates_unconfirmed" | "no_source_match";
    capturedAt: string;
    sourceAsOf: string | null;
    explicitEffectiveDatesOnly: true;
    applicability: { state: "unknown"; value: null; reason: string };
    sources: Array<{
      url: string; snapshotRef: string; capturedAt: string; sourceAsOf: string | null; sourceAsOfPrecision?: "day" | "month" | "quarter" | null;
      sourceEffectiveFrom?: string | null; mediaType?: string | null;
      sourceAsOfEvidence?: Array<{ sourceUrl: string; capturedAt: string; quote: string | null; snapshotRef?: string }>;
      sourceEffectiveFromEvidence?: Array<{ sourceUrl: string; capturedAt: string; quote: string | null; snapshotRef?: string }>;
      editionFreshness?: "fresh" | "stale" | "unknown";
    }>;
    terms: Record<string, {
      state: "observed_unconfirmed" | "disputed" | "unknown" | "stale";
      value: unknown;
      candidates: unknown[];
      evidence: Array<{ sourceUrl: string; capturedAt: string; quote: string | null; quoteOmitted?: string | null; snapshotRef?: string | null }>;
      reason: string;
    }>;
    coverage: { status: "partial"; matchedSourceCount: number; checkedSourceCount: number; totalKnownBenefitSources: number; note: string };
  };
};

export type CatalogBenefitDraftCommand = {
  recordRef: string;
  clientActionId: string;
  data: WalletBenefitRecord & { catalogHint: CatalogBenefitHint };
};

type ExistingBenefit = Pick<WalletBenefitRecord, "accountId"> & {
  catalogHint?: Pick<CatalogBenefitHint, "productId" | "benefitId" | "version"> | null;
};

function uuidV5(namespace: string, name: string): string {
  const namespaceBytes = Buffer.from(namespace.replaceAll("-", ""), "hex");
  const digest = createHash("sha1").update(namespaceBytes).update(name, "utf8").digest().subarray(0, 16);
  digest[6] = (digest[6]! & 0x0f) | 0x50;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Prepare one private, idempotent unknown-terms review draft for each outline in the
 * exact pinned public product. Catalog text remains a hint; no allowance or applicability
 * is asserted, and benefit matching cannot use the draft until private terms are confirmed.
 */
export function catalogBenefitDraftCommands(input: {
  accountRef: string;
  productId: string;
  allowHeldAccount?: boolean;
  existing?: ExistingBenefit[];
  now?: string;
}): { drafts: CatalogBenefitDraftCommand[]; alreadyPreparedCount: number; unsupportedCount: number } {
  if (!UUID.test(input.accountRef)) throw new TypeError("account_reference_invalid");
  const product = getCardCatalogProductById(input.productId);
  if (!product || (product.status !== "active" && input.allowHeldAccount !== true)) throw new TypeError("catalog_product_unavailable");
  const now = input.now ?? new Date().toISOString();
  const catalogSourceId = product.catalogSourceId;
  const existingKeys = new Set((input.existing ?? [])
    .filter((item) => item.accountId === input.accountRef && item.catalogHint?.version === catalogSourceId && item.catalogHint?.productId === product.id)
    .map((item) => item.catalogHint!.benefitId));
  const seen = new Set<string>();
  const drafts: CatalogBenefitDraftCommand[] = [];
  let alreadyPreparedCount = 0;
  let unsupportedCount = 0;

  for (const hint of product.benefits) {
    if (typeof hint.id !== "string" || !hint.id || typeof hint.title !== "string" ||
        hint.title.length > 120 || typeof hint.description !== "string" || !hint.description) {
      unsupportedCount += 1;
      continue;
    }
    if (seen.has(hint.id)) { unsupportedCount += 1; continue; }
    seen.add(hint.id);
    if (existingKeys.has(hint.id)) { alreadyPreparedCount += 1; continue; }
    const stableName = `${input.accountRef}\u0000${product.id}\u0000${hint.id}`;
    const recordRef = uuidV5(RECORD_NAMESPACE, stableName);
    const clientActionId = uuidV5(ACTION_NAMESPACE, stableName);
    const data = validateBenefitDefinition(recordRef, {
      label: hint.title,
      accountRef: input.accountRef,
      currency: "USD",
      cap: null,
      cadence: null,
      timezone: null,
      anniversaryAnchor: null,
      effectiveFrom: null,
      effectiveTo: null,
      scope: "account",
      enrollmentRequirement: "unknown",
      enrollmentState: "unknown",
      termsState: "unknown",
      sourceEvidenceRef: null,
      sourceLabel: null,
      sourceAsOf: null,
      ownerConfirmedTerms: false,
      ownerConfirmedEnrollment: false,
    }, { now, evidenceAvailable: false });
    const catalogHint: CatalogBenefitHint = {
      version: catalogSourceId,
      productId: input.productId,
      benefitId: hint.id,
      title: hint.title,
      description: hint.description,
      category: hint.category,
      attribution: hint.source,
      officialUrl: product.officialUrl,
      officialUrlWithheld: product.officialUrlWithheld,
      sourceUrls: [...product.sources],
      sourceCount: product.sourceCount,
      sourceOmissionCount: product.sourceOmissionCount,
      lastVerified: product.lastVerified,
      sourceScopeNote: product.sourceScopeNote,
      applicability: "unknown",
    };
    drafts.push({ recordRef, clientActionId, data: { ...data, catalogHint } });
  }

  return { drafts, alreadyPreparedCount, unsupportedCount };
}
