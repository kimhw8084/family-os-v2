import { randomUUID } from "node:crypto";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { transitionAction } from "@platform/actions/index.mjs";
import { catalogBenefitDraftCommands } from "@wallet/src/catalog-benefit-drafts.ts";
import { getCardCatalogMetadata, getCardCatalogProductById } from "@wallet/card-catalog.mjs";
import { ISSUER_BENEFIT_INTELLIGENCE_VERSION, isIssuerBenefitSourceProductRelevant, isIssuerBenefitSourceUrl, issuerBenefitScheduleScope, reconcileCardRewardRateSources } from "@wallet/issuer-benefit-intelligence.mjs";
import { calculateBenefitBalance, validateBenefitDefinition, validateBenefitUse, type WalletBenefitRecord, type WalletBenefitUseRecord } from "@wallet/src/benefit-workflow.ts";
import {
  issuerBenefitCreditCandidates, issuerBenefitCreditMatches, issuerBenefitCreditObservationId, issuerBenefitUseRecordRef,
  issuerBenefitPurchaseCandidates, issuerBenefitPurchaseMatches, issuerBenefitPurchaseUseRecordRef,
  issuerCreditPatternMatches, issuerPurchasePatternMatches, recurringIssuerCreditPatterns, recurringIssuerPurchasePatterns,
  type IssuerBenefitObservation,
} from "@wallet/src/issuer-benefit-candidates.ts";
import { getRouteSession } from "./auth-http";
import { listIssuerObservationHistory } from "./issuer-observation-history.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type Principal = { householdId: string; userId: string; sessionEpoch?: number };
type Stored = { recordRef: string; recordType: string; status: string; version?: number; data: Record<string, unknown> };
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ARTIFACT_REF = UUID;
const ISSUER_BENEFIT_SNAPSHOT_REF = /^familyos:\/\/issuer-benefit-snapshot\/([0-9a-f-]{36})$/i;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

async function bodyWithinLimit(request: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function errorResponse(error: unknown) {
  const typed = error as { status?: unknown; code?: unknown; currentVersion?: unknown; message?: unknown } | null;
  if (error instanceof UnauthorizedError || (typed?.status === 401 && typed.code === "unauthorized")) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || (typed?.status === 404 && typed.code === "not_found")) return response(404, { error: "not_found" });
  if (error instanceof ConflictError || (typed?.status === 409 && typed.code === "version_conflict")) return response(409, { error: "version_conflict" });
  if (error instanceof TypeError || error instanceof RangeError) {
    const code = typeof typed?.message === "string" && /^[a-z_]+$/.test(typed.message) ? typed.message : "invalid_benefit_record";
    if (["source_evidence_unavailable", "issuer_credit_match_unavailable", "issuer_purchase_match_unavailable"].includes(code)) return response(422, { error: code });
    return response(400, { error: code });
  }
  return response(422, { error: "benefit_record_rejected" });
}

function assertWriteRequest(runtime: Runtime, request: Request): Response | null {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  return null;
}

function privateCleanArtifactExists(runtime: Runtime, principal: Principal, reference: string | null): boolean {
  if (!reference) return false;
  const match = ARTIFACT_REF.exec(reference);
  if (!match) return false;
  return Boolean(runtime.db.prepare(`SELECT a.artifact_id
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'`).get(
    match[0], principal.householdId, principal.userId, principal.householdId, principal.userId,
  ));
}

function validDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function sourceDateField(value: unknown): string | null | false {
  if (!value || typeof value !== "object") return false;
  const field = value as Record<string, unknown>;
  if (field.state === "unknown") return null;
  if (field.state !== "observed_unconfirmed" || !validDateOnly(field.value)) return false;
  return field.value;
}

function issuerBenefitSnapshotEvidenceAvailable(
  runtime: Runtime, reference: string, catalogHint: Record<string, unknown> | null, recordData: Record<string, unknown>,
): boolean {
  const ref = ISSUER_BENEFIT_SNAPSHOT_REF.exec(reference)?.[1]?.toLowerCase();
  const productId = catalogHint?.productId;
  const benefitId = catalogHint?.benefitId;
  if (!ref || !catalogHint || typeof productId !== "string" || typeof benefitId !== "string") return false;
  const product = getCardCatalogProductById(productId);
  if (!product || typeof product.issuerId !== "string" || catalogHint.version !== product.catalogSourceId) return false;
  const projectedSource = catalogHint.issuerTerms && typeof catalogHint.issuerTerms === "object"
    ? (catalogHint.issuerTerms as Record<string, unknown>).sources : null;
  if (!Array.isArray(projectedSource) || !projectedSource.some((source) => source && typeof source === "object" &&
      (source as Record<string, unknown>).snapshotRef === ref && (source as Record<string, unknown>).matchedBenefit === true &&
      (source as Record<string, unknown>).freshness === "fresh" && (source as Record<string, unknown>).editionFreshness !== "stale")) return false;
  const snapshot = runtime.db.prepare(`SELECT s.snapshot_id AS snapshotId, s.source_id AS sourceId, s.issuer_id AS issuerId,
      s.product_id AS productId, s.source_url AS sourceUrl, s.content_sha256 AS contentSha256, s.captured_at AS capturedAt,
      s.parser_version AS parserVersion, s.structured_terms_json AS termsJson, st.last_success_at AS lastSuccessAt,
      st.last_content_sha256 AS lastContentSha256, st.last_error_code AS lastErrorCode
    FROM issuer_benefit_term_snapshots s JOIN issuer_benefit_source_state st ON st.source_id = s.source_id
    WHERE s.snapshot_id = ? AND s.issuer_id = ? AND s.product_id = ?`).get(ref, product.issuerId, productId) as {
      snapshotId: string; sourceId: string; issuerId: string; productId: string; sourceUrl: string; contentSha256: string;
      capturedAt: string; parserVersion: string; termsJson: string; lastSuccessAt: string | null;
      lastContentSha256: string | null; lastErrorCode: string | null;
    } | undefined;
  if (!snapshot || snapshot.parserVersion !== ISSUER_BENEFIT_INTELLIGENCE_VERSION ||
      !isIssuerBenefitSourceUrl(snapshot.sourceUrl, product.issuerId) || snapshot.lastErrorCode !== null ||
      snapshot.contentSha256 !== snapshot.lastContentSha256 || !snapshot.lastSuccessAt ||
      !Number.isFinite(Date.parse(snapshot.lastSuccessAt)) || Date.parse(snapshot.lastSuccessAt) < Date.now() - 45 * 86_400_000) return false;
  const latest = runtime.db.prepare(`SELECT snapshot_id AS snapshotId FROM issuer_benefit_term_snapshots
    WHERE source_id = ? ORDER BY captured_at DESC, snapshot_id DESC LIMIT 1`).get(snapshot.sourceId) as { snapshotId: string } | undefined;
  if (latest?.snapshotId !== ref) return false;
  let structured: Record<string, unknown>;
  try { structured = JSON.parse(snapshot.termsJson) as Record<string, unknown>; } catch { return false; }
  const candidates = structured.candidates;
  if (!Array.isArray(candidates)) return false;
  const candidate = candidates.find((item) => item && typeof item === "object" &&
    (item as Record<string, unknown>).benefitId === benefitId && Number((item as Record<string, unknown>).matchedPassageCount) > 0) as Record<string, unknown> | undefined;
  if (!candidate || !candidate.terms || typeof candidate.terms !== "object") return false;
  const terms = candidate.terms as Record<string, unknown>;
  const effectiveFrom = sourceDateField(terms.effectiveFrom);
  const effectiveTo = sourceDateField(terms.effectiveTo);
  const today = new Date().toISOString().slice(0, 10);
  if (effectiveFrom === false || effectiveTo === false || (!effectiveFrom && !effectiveTo) ||
      (effectiveFrom && effectiveFrom > today) || (effectiveTo && effectiveTo < today)) return false;
  if (recordData.sourceAsOf !== snapshot.capturedAt.slice(0, 10)) return false;
  const requestedFrom = recordData.effectiveFrom === "" ? null : recordData.effectiveFrom;
  const requestedTo = recordData.effectiveTo === "" ? null : recordData.effectiveTo;
  if ((effectiveFrom ?? null) !== requestedFrom || (effectiveTo ?? null) !== requestedTo) return false;

  const scheduleField = terms.amountSchedule && typeof terms.amountSchedule === "object" ? terms.amountSchedule as Record<string, unknown> : null;
  if (scheduleField?.state === "stale" || scheduleField?.state === "disputed") return false;
  const schedules = scheduleField?.state === "observed_unconfirmed" && Array.isArray(scheduleField.value) ? scheduleField.value : [];
  const amountMinor = amountMinorFromInput(recordData.cap);
  const requestedCadence = recordData.cadence === "" ? null : recordData.cadence;
  if (amountMinor !== null || requestedCadence !== null) {
    if (schedules.length !== 1 || !schedules[0] || typeof schedules[0] !== "object") return false;
    const schedule = schedules[0] as Record<string, unknown>;
    if (schedule.alternative === true || schedule.currency !== "USD" || !/^\d{1,12}$/.test(String(schedule.amountMinor)) ||
        !["statement_credit", "fee_reimbursement", "closed_loop_cash"].includes(String(schedule.kind)) ||
        issuerBenefitScheduleScope(schedule.scope) !== recordData.scope) return false;
    if (amountMinor !== null && amountMinor !== Number(schedule.amountMinor)) return false;
    if (requestedCadence !== (typeof schedule.cadence === "string" ? schedule.cadence : null)) return false;
  }
  const enrollment = terms.enrollmentRequirement && typeof terms.enrollmentRequirement === "object"
    ? terms.enrollmentRequirement as Record<string, unknown> : null;
  if (enrollment?.state === "stale" || enrollment?.state === "disputed") return false;
  const sourceEnrollment = enrollment?.state === "observed_unconfirmed" ? enrollment.value : "unknown";
  return recordData.enrollmentRequirement === sourceEnrollment;
}

function stored<T extends Stored>(runtime: Runtime, principal: Principal, recordType: string): T[] {
  const rows = runtime.db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_type = ? ORDER BY record_ref`).all(
    principal.householdId, principal.userId, recordType,
  ) as Array<{ recordRef: string }>;
  return rows.map(({ recordRef }) => runtime.walletRepository.readWalletRecord(principal, recordRef, { access: "full" }) as T);
}

function assertStoredRule(value: Stored): WalletBenefitRecord {
  if (value.data.id !== value.recordRef || typeof value.data.accountId !== "string" || !value.data.enrollment || typeof value.data.enrollment !== "object") {
    throw new TypeError("stored_benefit_invalid");
  }
  return value.data as unknown as WalletBenefitRecord;
}

function assertStoredUse(value: Stored): WalletBenefitUseRecord {
  if (value.data.id !== value.recordRef || value.data.eventIdentity !== value.recordRef || typeof value.data.benefitId !== "string") {
    throw new TypeError("stored_benefit_use_invalid");
  }
  return value.data as unknown as WalletBenefitUseRecord;
}

function amountMinorFromInput(value: unknown): number | null {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

function matchesIssuerUseReplay(
  existing: WalletBenefitUseRecord,
  recordRef: string,
  data: Record<string, unknown>,
  expectedRecordRef: string,
): boolean {
  const amountMinor = amountMinorFromInput(data.amount);
  return recordRef === expectedRecordRef && recordRef === existing.id && amountMinor !== null &&
    Number.isSafeInteger(existing.amountMinor) && amountMinor === Math.abs(existing.amountMinor) &&
    data.benefitRef === existing.benefitId && data.date === existing.date && data.posting === existing.posting &&
    data.sourceEvidenceRef === existing.sourceEvidenceRef && data.sourceLabel === existing.sourceLabel &&
    data.sourceAsOf === existing.provenance?.asOf && data.ownerConfirmedUse === true &&
    data.ownerConfirmedSubjectEligibility !== true && (data.subjectMemberId === null || data.subjectMemberId === "" || data.subjectMemberId === undefined) &&
    (data.subjectEligibilityState === "not_applicable" || data.subjectEligibilityState === undefined) &&
    (data.reversalOf === null || data.reversalOf === "" || data.reversalOf === undefined);
}

function pageRequest(url: URL) {
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? 100 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN;
  const cursor = url.searchParams.get("cursor");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || (cursor !== null && cursor.length > 1024)) throw new TypeError("page_request_invalid");
  return { limit, cursor };
}

function validateOwnerBenefitInput(runtime: Runtime, principal: Principal, recordRef: string, recordData: Record<string, unknown>, catalogHint: Record<string, unknown> | null = null) {
  if (typeof recordData.accountRef !== "string" || !UUID.test(recordData.accountRef)) throw new TypeError("account_reference_invalid");
  const accountRow = runtime.db.prepare(`SELECT record_type AS recordType FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(principal.householdId, principal.userId, recordData.accountRef) as { recordType: string } | undefined;
  if (!accountRow || accountRow.recordType !== "card_account") throw new NotFoundError();
  const account = runtime.walletRepository.readWalletRecord(principal, recordData.accountRef);
  if (account.recordType !== "card_account") throw new NotFoundError();
  const sourceEvidenceRef = typeof recordData.sourceEvidenceRef === "string" ? recordData.sourceEvidenceRef : null;
  const isIssuerSnapshot = sourceEvidenceRef ? ISSUER_BENEFIT_SNAPSHOT_REF.test(sourceEvidenceRef) : false;
  const evidenceAvailable = sourceEvidenceRef ? isIssuerSnapshot
    ? issuerBenefitSnapshotEvidenceAvailable(runtime, sourceEvidenceRef, catalogHint, recordData)
    : privateCleanArtifactExists(runtime, principal, sourceEvidenceRef) : false;
  if (sourceEvidenceRef && !evidenceAvailable) throw new TypeError("source_evidence_unavailable");
  let issuerEvidenceAvailable = false;
  let issuerPurchaseEvidenceAvailable = false;
  if (recordData.issuerCreditMatch !== undefined && recordData.issuerCreditMatch !== null) {
    if (!recordData.issuerCreditMatch || typeof recordData.issuerCreditMatch !== "object" || Array.isArray(recordData.issuerCreditMatch) ||
        !runtime.plaidTransactionsService) throw new TypeError("issuer_credit_match_unavailable");
    const match = recordData.issuerCreditMatch as Record<string, unknown>;
    const observationRef = issuerBenefitCreditObservationId(match.sourceEvidenceRef);
    if (!observationRef) throw new TypeError("issuer_credit_match_unavailable");
    try {
      const history = listIssuerObservationHistory(runtime.plaidTransactionsService, principal);
      const pattern = recurringIssuerCreditPatterns(history.observations as IssuerBenefitObservation[])
        .find((candidate) => issuerCreditPatternMatches(candidate, match as NonNullable<WalletBenefitRecord["issuerCreditMatch"]>));
      const cardData = account.data as Record<string, unknown>;
      if (!pattern || pattern.issuerAccountRef !== cardData.issuerAccountRef) throw new TypeError("issuer_credit_match_unavailable");
      issuerEvidenceAvailable = true;
    } catch (error) {
      if (error instanceof TypeError) throw error;
      throw new TypeError("issuer_credit_match_unavailable");
    }
  }
  if (recordData.issuerPurchaseMatch !== undefined && recordData.issuerPurchaseMatch !== null) {
    if (!recordData.issuerPurchaseMatch || typeof recordData.issuerPurchaseMatch !== "object" || Array.isArray(recordData.issuerPurchaseMatch) ||
        !runtime.plaidTransactionsService) throw new TypeError("issuer_purchase_match_unavailable");
    const match = recordData.issuerPurchaseMatch as Record<string, unknown>;
    const observationRef = issuerBenefitCreditObservationId(match.sourceEvidenceRef);
    if (!observationRef) throw new TypeError("issuer_purchase_match_unavailable");
    try {
      const history = listIssuerObservationHistory(runtime.plaidTransactionsService, principal);
      const pattern = recurringIssuerPurchasePatterns(history.observations as IssuerBenefitObservation[])
        .find((candidate) => issuerPurchasePatternMatches(candidate, match as NonNullable<WalletBenefitRecord["issuerPurchaseMatch"]>));
      const cardData = account.data as Record<string, unknown>;
      if (!pattern || pattern.issuerAccountRef !== cardData.issuerAccountRef) throw new TypeError("issuer_purchase_match_unavailable");
      issuerPurchaseEvidenceAvailable = true;
    } catch (error) {
      if (error instanceof TypeError) throw error;
      throw new TypeError("issuer_purchase_match_unavailable");
    }
  }
  return validateBenefitDefinition(recordRef, recordData, {
    now: new Date().toISOString(), evidenceAvailable, issuerEvidenceAvailable, issuerPurchaseEvidenceAvailable,
  });
}

function memberRows(runtime: Runtime, principal: Principal) {
  return runtime.db.prepare(`SELECT m.user_id AS userId, u.name AS name, m.role AS role
    FROM household_memberships m JOIN user u ON u.id = m.user_id
    WHERE m.household_id = ? AND m.status = 'active' ORDER BY u.name, m.user_id`).all(principal.householdId) as Array<{ userId: string; name: string; role: string }>;
}

function productRewardSourceProjection(runtime: Runtime, cards: Stored[], now: string) {
  const projections = [];
  for (const card of cards) {
    const productId = card.data.catalogProductId;
    if (card.data.catalogSnapshotVersion !== getCardCatalogMetadata().version || typeof productId !== "string") continue;
    const product = getCardCatalogProductById(productId);
    if (!product?.rewards || typeof product.id !== "string" || typeof product.issuerId !== "string" || typeof product.name !== "string") continue;
    const relevantProduct = product as unknown as { id: string; issuerId: string; name: string; officialUrl: string | null; rewards: { categories: unknown[] } };
    const rows = runtime.db.prepare(`SELECT s.snapshot_id AS snapshotRef, s.source_id AS sourceId, s.source_url AS sourceUrl,
        s.captured_at AS capturedAt, s.source_as_of AS sourceAsOf, s.structured_terms_json AS termsJson,
        st.last_success_at AS lastSuccessAt, st.last_content_sha256 AS lastContentSha256, s.content_sha256 AS contentSha256
      FROM issuer_benefit_term_snapshots s JOIN issuer_benefit_source_state st ON st.source_id = s.source_id
      WHERE s.product_id = ? ORDER BY s.source_id, s.captured_at DESC LIMIT 100`).all(productId) as Array<{
        snapshotRef: string; sourceId: string; sourceUrl: string; capturedAt: string; sourceAsOf: string | null;
        termsJson: string; lastSuccessAt: string | null; lastContentSha256: string | null; contentSha256: string;
      }>;
    const latestBySource = new Map<string, typeof rows[number]>();
    for (const row of rows) if (!latestBySource.has(row.sourceId)) latestBySource.set(row.sourceId, row);
    const sources = [...latestBySource.values()].flatMap((row) => {
      if (!isIssuerBenefitSourceUrl(row.sourceUrl, relevantProduct.issuerId, relevantProduct.id) ||
          !isIssuerBenefitSourceProductRelevant(relevantProduct, row.sourceUrl)) return [];
      let snapshot: Record<string, unknown>;
      try { snapshot = JSON.parse(row.termsJson) as Record<string, unknown>; } catch { return []; }
      const program = snapshot.cardRewardProgram;
      if (!program || typeof program !== "object" || Array.isArray(program)) return [];
      const checkedAt = row.lastContentSha256 === row.contentSha256 ? row.lastSuccessAt : row.capturedAt;
      const checkedTime = checkedAt ? Date.parse(checkedAt) : NaN;
      const ageDays = Number.isFinite(checkedTime) ? Math.floor((Date.parse(now) - checkedTime) / 86_400_000) : NaN;
      const freshness = Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= 45 ? "fresh"
        : Number.isFinite(ageDays) && ageDays > 45 ? "stale" : "unknown";
      const sourceAsOf = row.sourceAsOf ?? (typeof (snapshot.source as Record<string, unknown> | undefined)?.sourceAsOf === "string"
        ? (snapshot.source as Record<string, unknown>).sourceAsOf as string : null);
      return [{
        sourceId: row.sourceId,
        snapshotRef: row.snapshotRef,
        url: row.sourceUrl,
        capturedAt: row.capturedAt,
        lastCheckedAt: checkedAt,
        fetchFreshness: freshness,
        sourceAsOf,
        sourceEffectiveFrom: (snapshot.source as Record<string, unknown> | undefined)?.sourceEffectiveFrom ?? null,
        editionFreshness: sourceEditionFreshness(sourceAsOf, now),
        program,
      }];
    });
    if (sources.length) projections.push({ cardRef: card.recordRef, productId, productName: product.name, sources,
      reconciliation: reconcileCardRewardRateSources(sources, now.slice(0, 10)) });
  }
  return projections;
}

function sourceEditionFreshness(sourceAsOf: string | null, now: string): "fresh" | "stale" | "unknown" {
  if (typeof sourceAsOf !== "string") return "unknown";
  const target = Date.parse(now);
  if (!Number.isFinite(target)) return "unknown";
  let earliest: number;
  let latest: number;
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(sourceAsOf);
  if (month) {
    earliest = Date.UTC(Number(month[1]), Number(month[2]) - 1, 1);
    latest = Math.min(Date.UTC(Number(month[1]), Number(month[2]), 1) - 1, target);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(sourceAsOf)) {
    earliest = Date.parse(`${sourceAsOf}T00:00:00.000Z`);
    latest = earliest;
    if (!Number.isFinite(earliest) || new Date(earliest).toISOString().slice(0, 10) !== sourceAsOf) return "unknown";
  } else return "unknown";
  if (!Number.isFinite(earliest) || !Number.isFinite(latest) || latest < earliest) return "unknown";
  const maximumAgeDays = Math.floor((target - earliest) / 86_400_000);
  const minimumAgeDays = Math.floor((target - latest) / 86_400_000);
  if (minimumAgeDays > 45) return "stale";
  return maximumAgeDays <= 45 ? "fresh" : "unknown";
}

export async function listBenefitWorkspace(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const url = new URL(request.url);
    const page = pageRequest(url);
    const memberId = url.searchParams.get("memberId");
    const members = memberRows(runtime, principal);
    if (memberId && !members.some((member) => member.userId === memberId)) return response(404, { error: "not_found" });
    const benefitsPage = runtime.walletRepository.listWalletRecordsPage(principal, { recordType: "benefit", ...page });
    const cards = stored<Stored>(runtime, principal, "card_account").filter((item) => item.status === "active");
    const allUses = stored<Stored>(runtime, principal, "benefit_use")
      .filter((candidate) => candidate.status === "active")
      .map(assertStoredUse);
    let issuerObservations: IssuerBenefitObservation[] = [];
    let issuerCoverage: { state: "not_connected" | "no_authorized_observations" | "stored_history_scanned" | "stored_history_truncated" | "unavailable"; checkedCount: number; authorizedCount: number; moreAvailable: boolean } = {
      state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false,
    };
    try {
      if (runtime.plaidTransactionsService) {
        const history = listIssuerObservationHistory(runtime.plaidTransactionsService, principal);
        issuerObservations = history.observations as IssuerBenefitObservation[];
        const authorizedCount = issuerObservations.filter((item) => item.sourceAuthorized === true).length;
        issuerCoverage = {
          state: authorizedCount === 0 ? "no_authorized_observations" : history.truncated ? "stored_history_truncated" : "stored_history_scanned",
          checkedCount: history.scannedCount, authorizedCount, moreAvailable: history.truncated,
        };
      }
    } catch {
      issuerCoverage = { state: "unavailable", checkedCount: 0, authorizedCount: 0, moreAvailable: false };
    }
    const recurringCredits = recurringIssuerCreditPatterns(issuerObservations);
    const recurringPurchases = recurringIssuerPurchasePatterns(issuerObservations);
    const cardIssuerRewards = productRewardSourceProjection(runtime, cards, new Date().toISOString());
    const benefits: Array<{ rule: WalletBenefitRecord; version: number; balance: ReturnType<typeof calculateBenefitBalance>; usageCount: number }> = benefitsPage.records
      .filter((item: Stored) => item.status === "active")
      .map((item: Stored) => {
        const rule = assertStoredRule(item);
        const uses = allUses.filter((use) => use.benefitId === rule.id);
        const balance = calculateBenefitBalance(rule, uses, new Date().toISOString(), memberId);
        return { rule, version: item.version, balance, usageCount: uses.length };
      });
    for (const item of benefits) {
      const rawHint = (item.rule as unknown as Record<string, unknown>).catalogHint;
      if (!rawHint || typeof rawHint !== "object" || Array.isArray(rawHint)) continue;
      const hint = rawHint as Record<string, unknown>;
      const rawTerms = hint.issuerTerms;
      const productId = typeof hint.productId === "string" ? hint.productId : null;
      if (!productId || !rawTerms || typeof rawTerms !== "object" || Array.isArray(rawTerms)) continue;
      const latest = runtime.db.prepare(`SELECT MAX(last_success_at) AS lastCheckedAt
        FROM issuer_benefit_source_state WHERE product_id = ?`).get(productId) as { lastCheckedAt: string | null };
      (item.rule as unknown as Record<string, unknown>).catalogHint = {
        ...hint,
        issuerTerms: { ...(rawTerms as Record<string, unknown>), lastCheckedAt: latest?.lastCheckedAt ?? null },
      };
    }
    const allBenefitRules = stored<Stored>(runtime, principal, "benefit")
      .filter((item) => item.status === "active")
      .map(assertStoredRule);
    const seenEvidenceRefs = new Set(allUses.map((use) => use.sourceEvidenceRef)
      .filter((value): value is string => typeof value === "string"));
    const proposed = allBenefitRules.flatMap((rule) => {
      const card = cards.find((item) => item.recordRef === rule.accountId) ?? null;
      return issuerBenefitCreditCandidates({ rule, card, observations: issuerObservations, seenEvidenceRefs });
    });
    const byObservation = new Map<string, typeof proposed>();
    for (const candidate of proposed) {
      const entries = byObservation.get(candidate.observationRef) ?? [];
      entries.push(candidate);
      byObservation.set(candidate.observationRef, entries);
    }
    const issuerUseCandidates = [...byObservation.values()].filter((entries) => entries.length === 1).map((entries) => ({
      ...entries[0], recordRef: issuerBenefitUseRecordRef(entries[0].benefitRef, entries[0].observationRef),
    }));
    const issuerUseExceptions = [...byObservation.values()].filter((entries) => entries.length > 1).map((entries) => ({
      observationRef: entries[0].observationRef,
      descriptor: entries[0].descriptor,
      date: entries[0].date,
      amountMinor: entries[0].amountMinor,
      benefitLabels: entries.map((entry) => entry.benefitLabel),
      reason: "This exact credit description matches more than one benefit; no use was attributed.",
    }));
    const proposedPurchases = allBenefitRules.flatMap((rule) => {
      const card = cards.find((item) => item.recordRef === rule.accountId) ?? null;
      return issuerBenefitPurchaseCandidates({ rule, card, observations: issuerObservations, seenEvidenceRefs });
    });
    const purchaseByObservation = new Map<string, typeof proposedPurchases>();
    for (const candidate of proposedPurchases) {
      const entries = purchaseByObservation.get(candidate.observationRef) ?? [];
      entries.push(candidate);
      purchaseByObservation.set(candidate.observationRef, entries);
    }
    const issuerPurchaseCandidates = [...purchaseByObservation.values()].filter((entries) => entries.length === 1).map((entries) => ({
      ...entries[0], recordRef: issuerBenefitPurchaseUseRecordRef(entries[0].benefitRef, entries[0].observationRef),
    }));
    const issuerPurchaseExceptions = [...purchaseByObservation.values()].filter((entries) => entries.length > 1).map((entries) => ({
      observationRef: entries[0].observationRef,
      descriptor: entries[0].descriptor,
      date: entries[0].date,
      amountMinor: entries[0].amountMinor,
      benefitLabels: entries.map((entry) => entry.benefitLabel),
      reason: "This exact purchase description matches more than one benefit; no use was attributed.",
    }));
    return response(200, {
      benefits, members, selectedMemberId: memberId, nextCursor: benefitsPage.nextCursor, sourceCoverage: "unknown",
      issuerCoverage, recurringCredits, recurringPurchases, issuerUseCandidates, issuerUseExceptions,
      issuerPurchaseCandidates, issuerPurchaseExceptions, cardIssuerRewards,
    });
  } catch (error) { return errorResponse(error); }
}

export async function listBenefitUsage(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const page = pageRequest(new URL(request.url));
    const result = runtime.walletRepository.listWalletRecordsPage(principal, { recordType: "benefit_use", ...page });
    return response(200, { uses: result.records.filter((item: Stored) => item.status === "active"), nextCursor: result.nextCursor });
  } catch (error) { return errorResponse(error); }
}

export async function createBenefitRecord(runtime: Runtime, request: Request) {
  const rejection = assertWriteRequest(runtime, request);
  if (rejection) return rejection;
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["recordRef", "clientActionId", "data"].includes(key)) ||
        typeof input.recordRef !== "string" || !UUID.test(input.recordRef) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId)) {
      return response(400, { error: "invalid_request" });
    }
    if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) return response(400, { error: "invalid_request" });
    const recordData = input.data as Record<string, unknown>;
    const data = validateOwnerBenefitInput(runtime, principal, input.recordRef, recordData);
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: data as unknown as Record<string, unknown>, clientActionId: input.clientActionId, now: new Date().toISOString(),
    });
    return response(201, { result });
  } catch (error) { return errorResponse(error); }
}

export async function updateCatalogBenefitDraft(runtime: Runtime, request: Request, recordRef: string) {
  const rejection = assertWriteRequest(runtime, request);
  if (rejection) return rejection;
  if (!UUID.test(recordRef)) return response(400, { error: "invalid_request" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["expectedVersion", "clientActionId", "data"].includes(key)) ||
        !Number.isInteger(input.expectedVersion) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) ||
        !input.data || typeof input.data !== "object" || Array.isArray(input.data)) return response(400, { error: "invalid_request" });
    const current = runtime.walletRepository.readWalletRecord(principal, recordRef) as Stored;
    if (current.recordType !== "benefit" || current.status !== "active" || !current.data.catalogHint ||
        typeof current.data.catalogHint !== "object" || Array.isArray(current.data.catalogHint)) {
      return response(404, { error: "not_found" });
    }
    const recordData = input.data as Record<string, unknown>;
    if (recordData.accountRef !== current.data.accountId) return response(409, { error: "benefit_account_immutable" });
    const data = validateOwnerBenefitInput(runtime, principal, recordRef, recordData, current.data.catalogHint as Record<string, unknown>);
    const now = new Date().toISOString();
    let issuerReviewCompleted = false;
    const commit = runtime.db.transaction(() => {
      const result = runtime.walletRepository.updateWalletRecord(principal, recordRef, {
        expectedVersion: input.expectedVersion as number,
        clientActionId: input.clientActionId,
        data: { ...data, catalogHint: current.data.catalogHint },
        status: "active",
        now,
      });
      if (data.ownerConfirmedTerms === true && typeof data.sourceEvidenceRef === "string" &&
          ISSUER_BENEFIT_SNAPSHOT_REF.test(data.sourceEvidenceRef)) {
        const review = runtime.db.prepare(`SELECT a.action_id AS actionId, e.version
          FROM actions a JOIN entity_registry e ON e.entity_ref = a.entity_ref
          WHERE a.subject_ref = ? AND a.kind = 'wallet.issuer_terms_review' AND e.household_id = ? AND e.owner_id = ?
            AND e.deleted_at IS NULL AND a.state IN ('proposed', 'open', 'acknowledged', 'deferred', 'ready_for_owner')
          ORDER BY a.created_at LIMIT 1`).get(recordRef, principal.householdId, principal.userId) as { actionId: string; version: number } | undefined;
        if (review) {
          transitionAction(runtime.db, principal, review.actionId, {
            expectedVersion: review.version, clientActionId: randomUUID(), command: "complete", now,
          });
          issuerReviewCompleted = true;
        }
      }
      return result;
    });
    const result = commit.immediate();
    return response(200, { result, issuerReviewCompleted });
  } catch (error) { return errorResponse(error); }
}

export async function createCatalogBenefitDrafts(runtime: Runtime, request: Request) {
  const rejection = assertWriteRequest(runtime, request);
  if (rejection) return rejection;
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => key !== "accountRef") || typeof input.accountRef !== "string" || !UUID.test(input.accountRef)) {
      return response(400, { error: "invalid_request" });
    }
    const card = runtime.walletRepository.readWalletRecord(principal, input.accountRef);
    if (card.recordType !== "card_account" || card.status !== "active") return response(404, { error: "not_found" });
    const catalogVersion = getCardCatalogMetadata().version;
    if (card.data.catalogSnapshotVersion !== catalogVersion || typeof card.data.catalogProductId !== "string") {
      return response(409, { error: "current_catalog_product_required" });
    }
    const existing = stored<Stored>(runtime, principal, "benefit").map((item) => {
      const raw = item.data.catalogHint;
      const hint = raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
      const productId = typeof hint?.productId === "string" ? hint.productId : null;
      const product = productId ? getCardCatalogProductById(productId) : null;
      return {
        accountId: String(item.data.accountId ?? ""),
        catalogHint: product && typeof productId === "string" && hint && hint.version === product.catalogSourceId && typeof hint.benefitId === "string"
          ? { version: String(product.catalogSourceId), productId, benefitId: hint.benefitId }
          : null,
      };
    });
    const result = catalogBenefitDraftCommands({
      accountRef: input.accountRef,
      productId: card.data.catalogProductId,
      existing,
    });
    for (const draft of result.drafts) {
      runtime.walletRepository.createWalletRecord(principal, {
        recordRef: draft.recordRef,
        recordType: "benefit",
        schemaVersion: 1,
        status: "active",
        data: draft.data as unknown as Record<string, unknown>,
        clientActionId: draft.clientActionId,
        now: new Date().toISOString(),
      });
    }
    return response(result.drafts.length > 0 ? 201 : 200, {
      createdCount: result.drafts.length,
      alreadyPreparedCount: result.alreadyPreparedCount,
      unsupportedCount: result.unsupportedCount,
      totalProductBenefits: result.drafts.length + result.alreadyPreparedCount + result.unsupportedCount,
      applicability: "unknown",
      terms: "unknown",
    });
  } catch (error) { return errorResponse(error); }
}

export async function createBenefitUsage(runtime: Runtime, request: Request) {
  const rejection = assertWriteRequest(runtime, request);
  if (rejection) return rejection;
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["recordRef", "clientActionId", "data"].includes(key)) ||
        typeof input.recordRef !== "string" || !UUID.test(input.recordRef) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId)) {
      return response(400, { error: "invalid_request" });
    }
    if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) return response(400, { error: "invalid_request" });
    const recordData = input.data as Record<string, unknown>;
    if (typeof recordData.benefitRef !== "string" || !UUID.test(recordData.benefitRef)) return response(400, { error: "benefit_reference_invalid" });
    const benefitRow = runtime.db.prepare(`SELECT record_type AS recordType, status FROM wallet_records
      WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(principal.householdId, principal.userId, recordData.benefitRef) as { recordType: string; status: string } | undefined;
    if (!benefitRow || benefitRow.recordType !== "benefit" || benefitRow.status !== "active") return response(404, { error: "not_found" });
    const storedBenefit = runtime.walletRepository.readWalletRecord(principal, recordData.benefitRef) as Stored;
    if (storedBenefit.recordType !== "benefit" || storedBenefit.status !== "active") return response(404, { error: "not_found" });
    const rule = assertStoredRule(storedBenefit);
    if (rule.scope === "eligible_party") {
      const activeMember = memberRows(runtime, principal).some((member) => member.userId === recordData.subjectMemberId);
      if (!activeMember) return response(404, { error: "not_found" });
    }
    const existingUses = stored<Stored>(runtime, principal, "benefit_use")
      .filter((use) => use.status === "active")
      .map(assertStoredUse);
    const sourceEvidenceRef = typeof recordData.sourceEvidenceRef === "string" ? recordData.sourceEvidenceRef : null;
    const issuerObservationRef = issuerBenefitCreditObservationId(sourceEvidenceRef);
    let issuerObservation: IssuerBenefitObservation | null = null;
    let issuerCard: Stored | null = null;
    let issuerEvidenceAvailable = false;
    let issuerUseKind: "credit" | "purchase" | null = null;
    if (issuerObservationRef) {
      if (!runtime.plaidTransactionsService) return response(422, { error: "issuer_observation_unavailable" });
      try {
        issuerObservation = runtime.plaidTransactionsService.listTransactions(principal, {
          limit: 1, observationRef: issuerObservationRef,
        }).items[0] as IssuerBenefitObservation | undefined ?? null;
      } catch { return response(422, { error: "issuer_observation_unavailable" }); }
      const cardRecord = runtime.walletRepository.readWalletRecord(principal, rule.accountId) as Stored | null;
      issuerCard = cardRecord && cardRecord.recordType === "card_account" && cardRecord.status === "active" ? cardRecord : null;
      if (!issuerObservation || !issuerCard) return response(422, { error: "issuer_observation_unavailable" });
      const alreadyUsed = existingUses.find((use) => use.sourceEvidenceRef === sourceEvidenceRef);
      if (alreadyUsed) {
        const expectedRecordRef = (issuerObservation.amountMinor ?? 0) < 0
          ? issuerBenefitUseRecordRef(rule.id, issuerObservationRef)
          : issuerBenefitPurchaseUseRecordRef(rule.id, issuerObservationRef);
        if (matchesIssuerUseReplay(alreadyUsed, input.recordRef, recordData, expectedRecordRef)) {
          return response(200, { duplicate: true, result: { recordRef: alreadyUsed.id } });
        }
        return response(409, { error: "issuer_transaction_replay_conflict" });
      }
      const allCards = stored<Stored>(runtime, principal, "card_account").filter((item) => item.status === "active");
      const allBenefitRules = stored<Stored>(runtime, principal, "benefit")
        .filter((item) => item.status === "active")
        .map(assertStoredRule);
      if ((issuerObservation.amountMinor ?? 0) < 0) {
        if (!issuerBenefitCreditCandidates({ rule, card: issuerCard, observations: [issuerObservation] }).length) {
          return response(422, { error: "issuer_credit_observation_does_not_match" });
        }
        const matches = allBenefitRules.flatMap((candidateRule) => {
          const candidateCard = allCards.find((candidate) => candidate.recordRef === candidateRule.accountId) ?? null;
          const seenEvidenceRefs = new Set(existingUses.filter((use) => use.benefitId === candidateRule.id)
            .map((use) => use.sourceEvidenceRef).filter((value): value is string => typeof value === "string"));
          return issuerBenefitCreditCandidates({ rule: candidateRule, card: candidateCard, observations: [issuerObservation!], seenEvidenceRefs });
        });
        if (matches.length !== 1 || matches[0].benefitRef !== rule.id) return response(422, { error: "issuer_credit_match_ambiguous" });
        if (recordData.ownerConfirmedUse !== true || input.recordRef !== issuerBenefitUseRecordRef(rule.id, issuerObservationRef)) {
          return response(422, { error: "issuer_credit_confirmation_required" });
        }
        issuerUseKind = "credit";
      } else if ((issuerObservation.amountMinor ?? 0) > 0) {
        if (!issuerBenefitPurchaseCandidates({ rule, card: issuerCard, observations: [issuerObservation] }).length) {
          return response(422, { error: "issuer_purchase_observation_does_not_match" });
        }
        const matches = allBenefitRules.flatMap((candidateRule) => {
          const candidateCard = allCards.find((candidate) => candidate.recordRef === candidateRule.accountId) ?? null;
          const seenEvidenceRefs = new Set(existingUses.filter((use) => use.benefitId === candidateRule.id)
            .map((use) => use.sourceEvidenceRef).filter((value): value is string => typeof value === "string"));
          return issuerBenefitPurchaseCandidates({ rule: candidateRule, card: candidateCard, observations: [issuerObservation!], seenEvidenceRefs });
        });
        if (matches.length !== 1 || matches[0].benefitRef !== rule.id) return response(422, { error: "issuer_purchase_match_ambiguous" });
        if (recordData.ownerConfirmedUse !== true || input.recordRef !== issuerBenefitPurchaseUseRecordRef(rule.id, issuerObservationRef)) {
          return response(422, { error: "issuer_purchase_confirmation_required" });
        }
        issuerUseKind = "purchase";
      } else {
        return response(422, { error: "issuer_observation_does_not_match" });
      }
      issuerEvidenceAvailable = true;
    } else {
      const evidenceAvailable = sourceEvidenceRef ? privateCleanArtifactExists(runtime, principal, sourceEvidenceRef) : false;
      if (sourceEvidenceRef && !evidenceAvailable) return response(422, { error: "source_evidence_unavailable" });
      issuerEvidenceAvailable = evidenceAvailable;
    }
    const data = validateBenefitUse(input.recordRef, recordData, rule, {
      now: new Date().toISOString(), evidenceAvailable: issuerEvidenceAvailable, existingUses,
    });
    if (issuerObservationRef && issuerObservation && issuerCard && issuerUseKind === "credit" && !issuerBenefitCreditMatches({
      rule, card: issuerCard, observation: issuerObservation,
      use: { ...data, ownerConfirmedUse: recordData.ownerConfirmedUse === true },
    })) return response(422, { error: "issuer_credit_observation_does_not_match" });
    if (issuerObservationRef && issuerObservation && issuerCard && issuerUseKind === "purchase" && !issuerBenefitPurchaseMatches({
      rule, card: issuerCard, observation: issuerObservation,
      use: { ...data, ownerConfirmedUse: recordData.ownerConfirmedUse === true },
    })) return response(422, { error: "issuer_purchase_use_does_not_match" });
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef, recordType: "benefit_use", schemaVersion: 1, status: "active",
      data: data as unknown as Record<string, unknown>, clientActionId: input.clientActionId, now: new Date().toISOString(),
    });
    return response(201, { result });
  } catch (error) { return errorResponse(error); }
}
