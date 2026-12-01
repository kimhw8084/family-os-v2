import { createHash } from "node:crypto";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import {
  validateRewardBalanceData,
  validateRewardEarningData,
  validateRewardProgramData,
  validateRewardRedemptionData,
  validateRewardTransferData,
  type WalletRewardBalance,
  type WalletRewardProgram,
} from "@wallet/src/reward-workflow.ts";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type Principal = { householdId: string; userId: string; sessionEpoch?: number };
type Stored = { recordRef: string; recordType: string; status: string; data: Record<string, unknown> };
type RecordPage = { records: Stored[]; nextCursor: string | null };
type EligiblePurchase = { recordRef: string; amountMinor: number; currency: string; date: string; contractRef: string };
type WalletRecordType = "bonus_posting" | "reward_account" | "reward_balance" | "reward_event" | "reward_transfer";
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TYPES = new Set<WalletRecordType>(["reward_account", "reward_balance", "reward_event", "reward_transfer"]);

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

function deterministicRewardEarningRef(identity: string): string {
  const bytes = createHash("sha256").update(identity).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function errorResponse(error: unknown) {
  const typed = error as { message?: unknown } | null;
  if (error instanceof UnauthorizedError) return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError) return response(404, { error: "not_found" });
  if (error instanceof ConflictError) return response(409, { error: "version_conflict" });
  if (error instanceof TypeError || error instanceof RangeError) {
    const code = typeof typed?.message === "string" && /^[a-z_]+$/.test(typed.message) ? typed.message : "invalid_reward_record";
    return response(code === "source_evidence_unavailable" ? 422 : 400, { error: code });
  }
  return response(422, { error: "reward_record_rejected" });
}

function pageOptions(url: URL, key: string) {
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? 100 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN;
  const cursor = url.searchParams.get(key);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || (cursor !== null && cursor.length > 1024)) throw new TypeError("page_request_invalid");
  return { limit, cursor };
}

function page(runtime: Runtime, principal: Principal, type: WalletRecordType, url: URL, cursorKey: string) {
  return runtime.walletRepository.listWalletRecordsPage(principal, {
    recordType: type,
    ...pageOptions(url, cursorKey),
  }) as RecordPage;
}

function allRecords(runtime: Runtime, principal: Principal, type: WalletRecordType): Stored[] {
  const records: Stored[] = [];
  let cursor: string | null = null;
  do {
    const result = runtime.walletRepository.listWalletRecordsPage(principal, { recordType: type, limit: 200, cursor }) as RecordPage;
    records.push(...result.records);
    cursor = result.nextCursor;
  } while (cursor);
  return records;
}

function eligiblePurchases(runtime: Runtime, principal: Principal): EligiblePurchase[] {
  return allRecords(runtime, principal, "bonus_posting")
    .filter((record) => record.status === "active" && record.data.recordRef === record.recordRef &&
      record.data.sourceIdentity === record.recordRef && record.data.kind === "purchase" &&
      record.data.posting === "posted" && record.data.eligibility === "confirmed_eligible" &&
      record.data.ownerConfirmedEligibility === true && Number.isSafeInteger(record.data.amountMinor) &&
      (record.data.amountMinor as number) > 0 && record.data.currency === "USD" &&
      typeof record.data.contractRef === "string" && typeof record.data.date === "string")
    .map((record) => ({ recordRef: record.recordRef, amountMinor: record.data.amountMinor as number,
      currency: "USD", date: record.data.date as string, contractRef: record.data.contractRef as string }));
}

function readRecord(runtime: Runtime, principal: Principal, reference: string, expectedType: WalletRecordType): Stored | null {
  const row = runtime.db.prepare(`SELECT record_type AS recordType, status FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(
    principal.householdId, principal.userId, reference,
  ) as { recordType: string; status: string } | undefined;
  if (!row || row.recordType !== expectedType || row.status !== "active") return null;
  const record = runtime.walletRepository.readWalletRecord(principal, reference, { access: "full" }) as Stored;
  return record.recordType === expectedType && record.status === "active" ? record : null;
}

function storedProgram(record: Stored): WalletRewardProgram {
  const data = record.data;
  if (record.recordType !== "reward_account" || data.id !== record.recordRef || typeof data.memberId !== "string" ||
      typeof data.programName !== "string" || typeof data.unit !== "string" || !Number.isInteger(data.scale)) {
    throw new TypeError("stored_reward_program_invalid");
  }
  return data as unknown as WalletRewardProgram;
}

function storedBalance(record: Stored): WalletRewardBalance {
  const data = record.data;
  if (record.recordType !== "reward_balance" || data.id !== record.recordRef || typeof data.programId !== "string" ||
      typeof data.unit !== "string" || !Number.isInteger(data.scale)) throw new TypeError("stored_reward_balance_invalid");
  return data as unknown as WalletRewardBalance;
}

function privateCleanArtifactExists(runtime: Runtime, principal: Principal, reference: string | null): boolean {
  if (!reference || !UUID.test(reference)) return false;
  const row = runtime.db.prepare(`SELECT a.artifact_id
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
      AND EXISTS (SELECT 1 FROM artifact_scan_evidence s WHERE s.artifact_id = a.artifact_id
        AND s.household_id = e.household_id AND s.owner_id = e.owner_id AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean')`).get(
    reference, principal.householdId, principal.userId, principal.householdId, principal.userId,
  );
  return Boolean(row);
}

export async function listRewardWorkspace(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const url = new URL(request.url);
    const programPage = page(runtime, principal, "reward_account", url, "programCursor");
    const balancePage = page(runtime, principal, "reward_balance", url, "balanceCursor");
    const redemptionPage = page(runtime, principal, "reward_event", url, "redemptionCursor");
    const transferPage = page(runtime, principal, "reward_transfer", url, "transferCursor");
    const purchaseActivityRecords = eligiblePurchases(runtime, principal);
    const programs = programPage.records.filter((record) => record.status === "active").map((record) => storedProgram(record as Stored));
    const balances = balancePage.records.filter((record) => record.status === "active").map((record) => storedBalance(record as Stored));
    const rewardEvents = redemptionPage.records.filter((record) => record.status === "active").map((record) => record.data);
    const redemptions = rewardEvents.filter((data) => data.eventKind !== "purchase_earning" && data.eventKind !== "purchase_refund_adjustment");
    const earnings = rewardEvents.filter((data) => data.eventKind === "purchase_earning");
    const purchaseRefundAdjustments = rewardEvents.filter((data) => data.eventKind === "purchase_refund_adjustment");
    const transfers = transferPage.records.filter((record) => record.status === "active").map((record) => record.data);
    const neededProgramRefs = new Set([
      ...balances.map((balance) => balance.programId),
      ...rewardEvents.map((rewardEvent) => typeof rewardEvent.programId === "string" ? rewardEvent.programId : ""),
      ...transfers.flatMap((transfer) => [
        typeof transfer.fromProgramRef === "string" ? transfer.fromProgramRef : "",
        typeof transfer.toProgramRef === "string" ? transfer.toProgramRef : "",
      ]),
    ].filter(Boolean));
    const programById = new Map(programs.map((program) => [program.id, program]));
    for (const reference of neededProgramRefs) {
      if (programById.has(reference)) continue;
      const record = readRecord(runtime, principal, reference, "reward_account");
      if (record) programById.set(reference, storedProgram(record));
    }
    return response(200, {
      programs,
      balances: balances.map((balance) => ({ balance, program: programById.get(balance.programId) ?? null })),
      redemptions: redemptions.map((redemption) => ({ redemption, program: programById.get(String(redemption.programId)) ?? null })),
      earnings: earnings.map((earning) => ({ earning, program: programById.get(String(earning.programId)) ?? null })),
      purchaseRefundAdjustments: purchaseRefundAdjustments.map((adjustment) => ({ adjustment, program: programById.get(String(adjustment.programId)) ?? null })),
      transfers: transfers.map((transfer) => ({ transfer, fromProgram: programById.get(String(transfer.fromProgramRef)) ?? null, toProgram: programById.get(String(transfer.toProgramRef)) ?? null })),
      eligiblePurchases: purchaseActivityRecords,
      nextProgramCursor: programPage.nextCursor,
      nextBalanceCursor: balancePage.nextCursor,
      nextRedemptionCursor: redemptionPage.nextCursor,
      nextTransferCursor: transferPage.nextCursor,
      sourceCoverage: "unknown",
      liveSource: "not_connected",
    });
  } catch (error) { return errorResponse(error); }
}

export async function createRewardRecord(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["recordRef", "clientActionId", "recordType", "data"].includes(key)) ||
        typeof input.recordRef !== "string" || !UUID.test(input.recordRef) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) ||
        typeof input.recordType !== "string" || !TYPES.has(input.recordType as WalletRecordType) || !isObject(input.data)) {
      return response(400, { error: "invalid_request" });
    }
    const now = new Date().toISOString();
    const dataInput = input.data;
    let storedRecordRef = input.recordRef as string;
    let recordType: WalletRecordType;
    let data: Record<string, unknown>;
    const evidenceAvailable = privateCleanArtifactExists(runtime, principal, typeof dataInput.sourceEvidenceRef === "string" ? dataInput.sourceEvidenceRef : null);

    if (input.recordType === "reward_account") {
      const program = validateRewardProgramData(input.recordRef, principal.userId, dataInput, { now, evidenceAvailable });
      recordType = "reward_account";
      data = program as unknown as Record<string, unknown>;
    } else if (input.recordType === "reward_balance") {
      const reference = typeof dataInput.programRef === "string" ? dataInput.programRef : "";
      const record = readRecord(runtime, principal, reference, "reward_account");
      if (!record) return response(404, { error: "not_found" });
      const program = storedProgram(record);
      const balance = validateRewardBalanceData(input.recordRef, program, dataInput, { now, evidenceAvailable });
      recordType = "reward_balance";
      data = balance as unknown as Record<string, unknown>;
    } else if (input.recordType === "reward_event") {
      const reference = typeof dataInput.programRef === "string" ? dataInput.programRef : "";
      const record = readRecord(runtime, principal, reference, "reward_account");
      if (!record) return response(404, { error: "not_found" });
      const program = storedProgram(record);
      recordType = "reward_event";
      if (dataInput.eventKind === "purchase_earning") {
        if (program.memberId !== principal.userId) return response(404, { error: "not_found" });
        const purchaseRef = typeof dataInput.originalPurchaseActivityRef === "string" ? dataInput.originalPurchaseActivityRef : "";
        const purchaseRecord = readRecord(runtime, principal, purchaseRef, "bonus_posting");
        const purchase = purchaseRecord?.data;
        if (!purchase || purchase.recordRef !== purchaseRef || purchase.kind !== "purchase" || purchase.posting !== "posted" ||
            purchase.eligibility !== "confirmed_eligible" || purchase.ownerConfirmedEligibility !== true ||
            typeof purchase.amountMinor !== "number" || !Number.isSafeInteger(purchase.amountMinor) || purchase.amountMinor <= 0 || purchase.currency !== "USD") return response(422, { error: "reward_purchase_link_unverified" });
        storedRecordRef = deterministicRewardEarningRef(
          `family-os:purchase-reward-earning:${principal.householdId}:${principal.userId}:${program.id}:${purchaseRef}`,
        );
        const canonicalExists = runtime.db.prepare(`SELECT 1 FROM wallet_records
          WHERE household_id = ? AND owner_id = ? AND record_type = 'reward_event' AND record_ref = ?`).get(
          principal.householdId, principal.userId, storedRecordRef,
        );
        if (canonicalExists) {
          const replayReceipt = runtime.db.prepare(`SELECT entity_ref AS entityRef FROM command_receipts
            WHERE household_id = ? AND actor_user_id = ? AND client_action_id = ?`).get(
            principal.householdId, principal.userId, input.clientActionId,
          ) as { entityRef: string } | undefined;
          if (replayReceipt?.entityRef !== storedRecordRef) return response(409, { error: "reward_earning_exists" });
        }
        for (const current of allRecords(runtime, principal, "reward_event")) {
          if (current.status !== "active") continue;
          if (current.data.eventKind === "purchase_earning" && current.data.programId === program.id &&
              current.data.originalPurchaseActivityRef === purchaseRef && current.recordRef !== storedRecordRef) return response(409, { error: "reward_earning_exists" });
        }
        const earning = validateRewardEarningData(storedRecordRef, program, {
          recordRef: purchaseRef, amountMinor: purchase.amountMinor as number, currency: purchase.currency,
        }, dataInput, { now, evidenceAvailable });
        data = earning as unknown as Record<string, unknown>;
      } else {
        const redemption = validateRewardRedemptionData(input.recordRef, program, dataInput, { now, evidenceAvailable });
        data = redemption as unknown as Record<string, unknown>;
      }
    } else {
      const fromReference = typeof dataInput.fromProgramRef === "string" ? dataInput.fromProgramRef : "";
      const toReference = typeof dataInput.toProgramRef === "string" ? dataInput.toProgramRef : "";
      const fromRecord = readRecord(runtime, principal, fromReference, "reward_account");
      const toRecord = readRecord(runtime, principal, toReference, "reward_account");
      if (!fromRecord || !toRecord) return response(404, { error: "not_found" });
      const transfer = validateRewardTransferData(input.recordRef, storedProgram(fromRecord), storedProgram(toRecord), dataInput);
      recordType = "reward_transfer";
      data = transfer as unknown as Record<string, unknown>;
    }

    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: storedRecordRef, recordType, schemaVersion: 1, status: "active", data,
      clientActionId: input.clientActionId, now,
    });
    return response(201, { result });
  } catch (error) { return errorResponse(error); }
}
