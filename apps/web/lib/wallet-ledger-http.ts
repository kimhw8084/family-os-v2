import { createHash } from "node:crypto";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { summarizeLedger, type LedgerEntry } from "@wallet/src/ledger.ts";
import { validateWalletLedgerRecord, type WalletLedgerRecord } from "@wallet/src/ledger-workflow.ts";
import type { WalletPurchasePayment } from "@purchases/payment-allocations.ts";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type Principal = { householdId: string; userId: string; sessionEpoch?: number };
type Stored = { recordRef: string; recordType: string; status: string; version: number; data: Record<string, unknown> };
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const CARDHOLDER_ROLES = new Set(["primary", "joint_owner", "authorized_user", "employee"]);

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
  const typed = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  if (error instanceof UnauthorizedError || (typed?.status === 401 && typed.code === "unauthorized")) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || (typed?.status === 404 && typed.code === "not_found")) return response(404, { error: "not_found" });
  if (error instanceof ConflictError || (typed?.status === 409 && typed.code === "version_conflict")) return response(409, { error: "ledger_record_conflict" });
  if (error instanceof TypeError || error instanceof RangeError) {
    const code = typeof typed?.message === "string" && /^[a-z_]+$/.test(typed.message) ? typed.message : "invalid_ledger_record";
    if (code === "source_evidence_unavailable") return response(422, { error: code });
    return response(400, { error: code });
  }
  return response(422, { error: "ledger_record_rejected" });
}

function assertWriteRequest(runtime: Runtime, request: Request): Response | null {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  return null;
}

function privateCleanArtifactExists(runtime: Runtime, principal: Principal, reference: string | null): boolean {
  if (!reference || !UUID.test(reference)) return false;
  return Boolean(runtime.db.prepare(`SELECT a.artifact_id
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    JOIN artifact_scan_evidence s ON s.artifact_id = a.artifact_id
      AND s.household_id = e.household_id AND s.owner_id = e.owner_id
      AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean'
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
    LIMIT 1`).get(reference, principal.householdId, principal.userId, principal.householdId, principal.userId));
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

function loadAllLedgerRecords(runtime: Runtime, principal: Principal): Stored[] {
  const records: Stored[] = [];
  let cursor: string | null = null;
  do {
    const page: { records: Stored[]; nextCursor: string | null } = runtime.walletRepository.listWalletRecordsPage(
      principal, { recordType: "ledger_entry", limit: 200, cursor },
    );
    records.push(...page.records as Stored[]);
    cursor = page.nextCursor;
    if (records.length > 10_000) throw new RangeError("ledger_page_limit_exceeded");
  } while (cursor);
  return records;
}

function loadAllWalletRecords(runtime: Runtime, principal: Principal, recordType: string): Stored[] {
  const records: Stored[] = [];
  let cursor: string | null = null;
  do {
    const page: { records: Stored[]; nextCursor: string | null } = runtime.walletRepository.listWalletRecordsPage(
      principal, { recordType, limit: 200, cursor },
    );
    records.push(...page.records as Stored[]);
    cursor = page.nextCursor;
    if (records.length > 10_000) throw new RangeError("wallet_record_page_limit_exceeded");
  } while (cursor);
  return records;
}

function validDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function resolveOwnerCardholderEvidence(
  runtime: Runtime,
  principal: Principal,
  accountPartyRecords: Stored[],
  accountRef: string,
  memberId: string,
  transactionDate: string | null,
  cleanEvidenceCache: Map<string, boolean>,
) {
  if (!validDateOnly(transactionDate)) return null;
  const matches = accountPartyRecords.filter((record) => {
    const party = record.data;
    return record.status === "active" && party.accountId === accountRef && party.memberId === memberId &&
      CARDHOLDER_ROLES.has(String(party.role)) && validDateOnly(party.validFrom) && party.validFrom <= transactionDate &&
      (party.validTo === null || (validDateOnly(party.validTo) && party.validTo >= transactionDate)) &&
      party.ownerConfirmed === true && party.evidenceState === "confirmed" && typeof party.sourceEvidenceRef === "string";
  });
  if (matches.length !== 1) return null;
  const party = matches[0].data;
  const evidenceRef = party.sourceEvidenceRef as string;
  if (!cleanEvidenceCache.has(evidenceRef)) cleanEvidenceCache.set(evidenceRef, privateCleanArtifactExists(runtime, principal, evidenceRef));
  if (!cleanEvidenceCache.get(evidenceRef)) return null;
  return { role: party.role as string, evidenceRef };
}

function toLedgerEntry(record: Stored): WalletLedgerRecord {
  const data = record.data as unknown as WalletLedgerRecord;
  if (data.id !== record.recordRef) throw new TypeError("stored_ledger_record_invalid");
  return data;
}

export function resolveWalletPurchasePayment(runtime: Runtime, principal: Principal & { role?: string }, ledgerEntryRef: string): WalletPurchasePayment {
  if (!UUID.test(ledgerEntryRef) || principal.role !== "owner") throw new NotFoundError();
  const record = runtime.walletRepository.readWalletRecord(principal, ledgerEntryRef, { access: "full" }) as Stored & { access?: string };
  if (record.access !== "full" || record.recordType !== "ledger_entry" || record.status !== "active") throw new NotFoundError();
  const entry = toLedgerEntry(record);
  const members = memberRows(runtime, principal);
  const memberActive = members.some((member) => member.userId === entry.memberId);
  let accountActive = false;
  if (entry.accountId) {
    try {
      const account = runtime.walletRepository.readWalletRecord(principal, entry.accountId, { access: "full" }) as Stored & { access?: string };
      accountActive = account.access === "full" && account.recordType === "card_account" && account.status === "active" &&
        account.data.lifecycle === "active";
    } catch { accountActive = false; }
  }
  const cardholderEvidence = entry.accountId
    ? resolveOwnerCardholderEvidence(runtime, principal, loadAllWalletRecords(runtime, principal, "account_party"), entry.accountId, entry.memberId, entry.date, new Map())
    : null;
  return {
    ledgerEntryRef: entry.id,
    kind: entry.kind,
    amountMinor: entry.amountMinor,
    currency: entry.currency,
    posting: entry.status,
    accountRef: entry.accountId,
    accountActive,
    memberId: entry.memberId,
    memberActive,
    cardholderRole: cardholderEvidence?.role ?? null,
    cardholderEvidenceRef: cardholderEvidence?.evidenceRef ?? null,
    cardholderEvidenceCurrent: cardholderEvidence !== null,
    date: entry.date,
    ownerConfirmed: entry.ownerConfirmed,
    evidenceState: entry.evidenceState,
    sourceEvidenceRef: entry.sourceEvidenceRef,
    sourceEvidenceCurrent: privateCleanArtifactExists(runtime, principal, entry.sourceEvidenceRef),
    merchantName: entry.merchantName ?? null,
  };
}

export function listWalletPurchasePaymentCandidates(runtime: Runtime, principal: Principal & { role?: string }) {
  if (principal.role !== "owner") return [];
  const members = new Map(memberRows(runtime, principal).map((member) => [member.userId, member.name]));
  const accounts = new Map<string, { issuerId: string; productId: string; lastFour: string | null; active: boolean }>();
  const accountPartyRecords = loadAllWalletRecords(runtime, principal, "account_party");
  const cleanEvidenceCache = new Map<string, boolean>();
  const records = loadAllLedgerRecords(runtime, principal).filter((record) => record.status === "active");
  const candidates = [];
  for (const record of records) {
    const entry = toLedgerEntry(record);
    try {
      if (!entry.accountId || !members.has(entry.memberId) || entry.kind !== "purchase_principal" || entry.status !== "posted" ||
          !entry.ownerConfirmed || entry.evidenceState !== "confirmed" || !privateCleanArtifactExists(runtime, principal, entry.sourceEvidenceRef)) continue;
      const cardholderEvidence = resolveOwnerCardholderEvidence(runtime, principal, accountPartyRecords, entry.accountId, entry.memberId, entry.date, cleanEvidenceCache);
      if (!cardholderEvidence) continue;
      if (!accounts.has(entry.accountId)) {
        const account = runtime.walletRepository.readWalletRecord(principal, entry.accountId, { access: "full" }) as Stored & { access?: string };
        accounts.set(entry.accountId, {
          issuerId: typeof account.data.issuerId === "string" ? account.data.issuerId : "Card",
          productId: typeof account.data.productId === "string" ? account.data.productId : "account",
          lastFour: typeof account.data.lastFour === "string" && /^\d{4}$/.test(account.data.lastFour) ? account.data.lastFour : null,
          active: account.access === "full" && account.recordType === "card_account" && account.status === "active" && account.data.lifecycle === "active",
        });
      }
      const account = accounts.get(entry.accountId)!;
      if (!account.active) continue;
      candidates.push({
        ledgerEntryRef: entry.id,
        accountRef: entry.accountId,
        accountLabel: `${account.issuerId} · ${account.productId}`,
        lastFour: account.lastFour,
        memberId: entry.memberId,
        memberName: members.get(entry.memberId) ?? "Household member",
        cardholderRole: cardholderEvidence.role,
        cardholderEvidenceRef: cardholderEvidence.evidenceRef,
        amountMinor: Math.abs(entry.amountMinor),
        currency: entry.currency,
        date: entry.date,
        merchantName: entry.merchantName ?? null,
      });
    } catch { /* Unqualified or inaccessible Wallet entries remain unavailable for linking. */ }
  }
  return candidates;
}

function summaries(entries: LedgerEntry[]) {
  const currencies = [...new Set(entries.map((entry) => entry.currency))].sort();
  return currencies.map((currency) => ({
    currency,
    summary: summarizeLedger(entries, currency),
    members: [...new Set(entries.filter((entry) => entry.currency === currency).map((entry) => entry.memberId))].sort().map((memberId) => ({
      memberId,
      summary: summarizeLedger(entries.filter((entry) => entry.currency === currency && entry.memberId === memberId), currency),
    })),
  }));
}

export async function listWalletLedger(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const page = pageRequest(new URL(request.url));
    const pageResult = runtime.walletRepository.listWalletRecordsPage(principal, { recordType: "ledger_entry", ...page });
    const all = loadAllLedgerRecords(runtime, principal).filter((record) => record.status === "active").map(toLedgerEntry);
    return response(200, {
      entries: (pageResult.records as Stored[]).filter((record) => record.status === "active"),
      nextCursor: pageResult.nextCursor,
      summaries: summaries(all),
      members: memberRows(runtime, principal),
      viewerUserId: principal.userId,
      sourceCoverage: "owner_entered_only",
      liveSource: "not_connected",
    });
  } catch (error) { return errorResponse(error); }
}

function normalizeSourceReference(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("source_reference_invalid");
  const normalized = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > 120 || /(?:password|passcode|credential|secret|token|security code|cvv|cvc)/i.test(normalized) ||
      /(?:\d[ -]?){12,19}/.test(normalized)) throw new TypeError("source_reference_invalid");
  return normalized;
}

function deterministicUuid(namespace: string, value: string): string {
  const bytes = createHash("sha256").update(namespace).update("\0").update(value).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
}

export async function createWalletLedgerEntry(runtime: Runtime, request: Request) {
  const rejected = assertWriteRequest(runtime, request);
  if (rejected) return rejected;
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["clientActionId", "sourceReference", "data"].includes(key)) ||
        typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) || !isObject(input.data)) {
      return response(400, { error: "invalid_request" });
    }
    const sourceReference = normalizeSourceReference(input.sourceReference);
    const data = input.data;
    const membership = runtime.db.prepare(`SELECT role FROM household_memberships
      WHERE household_id = ? AND user_id = ? AND status = 'active'`).get(principal.householdId, principal.userId) as { role: string } | undefined;
    if (!membership) return response(404, { error: "not_found" });
    const members = memberRows(runtime, principal);
    if (typeof data.memberId !== "string" || !members.some((member) => member.userId === data.memberId) ||
        (membership.role !== "owner" && data.memberId !== principal.userId)) return response(404, { error: "not_found" });
    const accountRef = data.accountRef === null || data.accountRef === "" ? null : data.accountRef;
    if (accountRef !== null) {
      if (typeof accountRef !== "string" || !UUID.test(accountRef)) return response(404, { error: "not_found" });
      const account = runtime.db.prepare(`SELECT record_type AS recordType, status FROM wallet_records
        WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(principal.householdId, principal.userId, accountRef) as { recordType: string; status: string } | undefined;
      if (!account || account.recordType !== "card_account" || account.status !== "active") return response(404, { error: "not_found" });
    }
    const sourceEvidenceRef = typeof data.sourceEvidenceRef === "string" ? data.sourceEvidenceRef : null;
    const evidenceAvailable = sourceEvidenceRef ? privateCleanArtifactExists(runtime, principal, sourceEvidenceRef) : false;
    if (sourceEvidenceRef && !evidenceAvailable) return response(422, { error: "source_evidence_unavailable" });
    const sourceKeyHash = createHash("sha256").update(sourceReference).digest("base64url").match(/.{1,6}/g)!.join(":");
    const namespace = principal.householdId + ":" + principal.userId;
    const recordRef = deterministicUuid("family-os-ledger-entry-v1:" + namespace, sourceKeyHash);
    const entries = loadAllLedgerRecords(runtime, principal)
      .filter((record) => record.status === "active").map(toLedgerEntry);
    const existingEntry = entries.find((entry) => entry.id === recordRef);
    const originalRef = data.reversalOf === null || data.reversalOf === "" ? null : data.reversalOf;
    if (originalRef && !entries.some((entry) => entry.id === originalRef && entry.status === "posted")) return response(404, { error: "not_found" });
    const validated = validateWalletLedgerRecord(recordRef, data, {
      now: new Date().toISOString(),
      evidenceAvailable,
      existingEntries: entries.filter((entry) => entry.id !== recordRef),
      economicKey: "owner-economic:" + sourceKeyHash,
      sourceIdentity: "owner-source:" + sourceKeyHash,
    });
    if (existingEntry && JSON.stringify(existingEntry) !== JSON.stringify(validated)) return response(409, { error: "ledger_record_conflict" });
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef, recordType: "ledger_entry", schemaVersion: 1, status: "active",
      data: validated as unknown as Record<string, unknown>, clientActionId: input.clientActionId, now: new Date().toISOString(),
    });
    return response(201, { result });
  } catch (error) { return errorResponse(error); }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

