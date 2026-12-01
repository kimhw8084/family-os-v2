import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { calculateBenefitBalance, validateBenefitDefinition, validateBenefitUse, type WalletBenefitRecord, type WalletBenefitUseRecord } from "@wallet/src/benefit-workflow.ts";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type Principal = { householdId: string; userId: string; sessionEpoch?: number };
type Stored = { recordRef: string; recordType: string; status: string; data: Record<string, unknown> };
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ARTIFACT_REF = UUID;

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
    if (code === "source_evidence_unavailable") return response(422, { error: code });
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

function pageRequest(url: URL) {
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? 100 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN;
  const cursor = url.searchParams.get("cursor");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || (cursor !== null && cursor.length > 1024)) throw new TypeError("page_request_invalid");
  return { limit, cursor };
}

function memberRows(runtime: Runtime, principal: Principal) {
  return runtime.db.prepare(`SELECT m.user_id AS userId, u.name AS name, m.role AS role
    FROM household_memberships m JOIN user u ON u.id = m.user_id
    WHERE m.household_id = ? AND m.status = 'active' ORDER BY u.name, m.user_id`).all(principal.householdId) as Array<{ userId: string; name: string; role: string }>;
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
    const allUses = stored<Stored>(runtime, principal, "benefit_use")
      .filter((candidate) => candidate.status === "active")
      .map(assertStoredUse);
    const benefits = benefitsPage.records
      .filter((item: Stored) => item.status === "active")
      .map((item: Stored) => {
        const rule = assertStoredRule(item);
        const uses = allUses.filter((use) => use.benefitId === rule.id);
        const balance = calculateBenefitBalance(rule, uses, new Date().toISOString(), memberId);
        return { rule, balance, usageCount: uses.length };
      });
    return response(200, { benefits, members, selectedMemberId: memberId, nextCursor: benefitsPage.nextCursor, sourceCoverage: "unknown" });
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
    if (typeof recordData.accountRef !== "string" || !UUID.test(recordData.accountRef)) return response(400, { error: "account_reference_invalid" });
    const accountRow = runtime.db.prepare(`SELECT record_type AS recordType FROM wallet_records
      WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(principal.householdId, principal.userId, recordData.accountRef) as { recordType: string } | undefined;
    if (!accountRow || accountRow.recordType !== "card_account") return response(404, { error: "not_found" });
    const account = runtime.walletRepository.readWalletRecord(principal, recordData.accountRef);
    if (account.recordType !== "card_account") return response(404, { error: "not_found" });
    const sourceEvidenceRef = typeof recordData.sourceEvidenceRef === "string" ? recordData.sourceEvidenceRef : null;
    const evidenceAvailable = sourceEvidenceRef ? privateCleanArtifactExists(runtime, principal, sourceEvidenceRef) : false;
    if (sourceEvidenceRef && !evidenceAvailable) return response(422, { error: "source_evidence_unavailable" });
    const data = validateBenefitDefinition(input.recordRef, recordData, { now: new Date().toISOString(), evidenceAvailable });
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef, recordType: "benefit", schemaVersion: 1, status: "active",
      data: data as unknown as Record<string, unknown>, clientActionId: input.clientActionId, now: new Date().toISOString(),
    });
    return response(201, { result });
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
    const sourceEvidenceRef = typeof recordData.sourceEvidenceRef === "string" ? recordData.sourceEvidenceRef : null;
    const evidenceAvailable = sourceEvidenceRef ? privateCleanArtifactExists(runtime, principal, sourceEvidenceRef) : false;
    if (sourceEvidenceRef && !evidenceAvailable) return response(422, { error: "source_evidence_unavailable" });
    const existingUses = stored<Stored>(runtime, principal, "benefit_use")
      .filter((use) => use.status === "active")
      .map(assertStoredUse);
    const data = validateBenefitUse(input.recordRef, recordData, rule, {
      now: new Date().toISOString(), evidenceAvailable, existingUses,
    });
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef, recordType: "benefit_use", schemaVersion: 1, status: "active",
      data: data as unknown as Record<string, unknown>, clientActionId: input.clientActionId, now: new Date().toISOString(),
    });
    return response(201, { result });
  } catch (error) { return errorResponse(error); }
}
