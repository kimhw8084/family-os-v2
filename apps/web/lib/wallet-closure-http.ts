import { randomUUID } from "node:crypto";
import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { bonusProgress, type WalletBonusActivity, type WalletBonusContract } from "@wallet/src/bonus-workflow.ts";
import { closureReadiness, buildClosureReview, CLOSURE_OWNER_CONFIRMATION, type ClosureReview } from "@wallet/src/closure-review.ts";
import type { ClosureObligation } from "@wallet/src/closure.ts";
import { issuerFollowupRequestMatches, issuerRefundFollowupEncryptionContext, validateIssuerRefundFollowup } from "@wallet/issuer-refund-followups.mjs";
import { getRouteSession } from "./auth-http";
import type { getRuntime } from "./runtime.mjs";
import { errorResponse, exactKeys, readBoundedObject, requireActionIds, requireSameOriginAndJson, response, type Principal } from "./wallet-lifecycle-http";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type PrivateRecord = { recordRef: string; recordType: string; status: string; version: number; updatedAt: string; data: Record<string, unknown> };
type PrivateWorkspace = Map<string, PrivateRecord[]>;
type SystemObligation = ClosureObligation & { refundDetails?: {
  relationship: "linked" | "closed" | "unmatched";
  principalMinor: number | null;
  unresolvedMinor: number | null;
  currency: string | null;
  issuerTreatment: string;
  reconciliationState: string;
}; issuerFollowups?: IssuerRefundFollowup[]; issuerFollowupTotal?: number; issuerFollowupHasOlder?: boolean };
type IssuerRefundFollowup = {
  eventRef: string;
  eventDate: string | null;
  eventKind: "contact_attempted" | "issuer_response_received" | "followup_scheduled" | "unavailable";
  channel: "phone" | "secure_message" | "web_portal" | "mail" | "branch" | "other" | "unavailable";
  caseReference: string | null;
  summary: string;
  sourceEvidenceRef: string | null;
  sourceEvidenceUnavailable?: boolean;
  ownerReported: true;
  createdAt: string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INITIAL_ISSUER_FOLLOWUP_PAGE_SIZE = 10;
const ISSUER_FOLLOWUP_PAGE_SIZE = 20;

function privateWorkspace(runtime: Runtime, principal: Principal): PrivateWorkspace {
  const types = ["card_account", "closure_check", "bonus_posting", "bonus_contract", "refund_link"];
  const rows = runtime.db.prepare(`SELECT record_ref AS recordRef, record_type AS recordType, updated_at AS updatedAt
    FROM wallet_records WHERE household_id = ? AND owner_id = ? AND record_type IN (${types.map(() => "?").join(", ")})
    ORDER BY updated_at DESC, record_ref DESC`).all(principal.householdId, principal.userId, ...types) as Array<{ recordRef: string; recordType: string; updatedAt: string }>;
  const workspace = new Map(types.map((type) => [type, [] as PrivateRecord[]]));
  for (const row of rows) workspace.get(row.recordType)!.push({
    ...(runtime.walletRepository.readWalletRecord(principal, row.recordRef, { access: "full" }) as Omit<PrivateRecord, "updatedAt">),
    updatedAt: row.updatedAt,
  });
  return workspace;
}

async function ownerPrincipal(runtime: Runtime, request: Request): Promise<Principal> {
  const session = await getRouteSession(runtime, request);
  const principal = resolveSessionPrincipal(runtime.db, session);
  if (principal.role !== "owner") throw Object.assign(new Error("Owner role required"), { status: 403, code: "owner_role_required" });
  return principal as Principal;
}

function privateArtifactExists(runtime: Runtime, principal: Principal, reference: string | null): boolean {
  if (!reference) return false;
  const match = /^artifact:([0-9a-f-]{36})$/i.exec(reference);
  if (!match) return true; // The domain validator only permits safe HTTPS references here.
  return Boolean(runtime.db.prepare(`SELECT 1
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
    LIMIT 1`).get(match[1], principal.householdId, principal.userId, principal.householdId, principal.userId));
}

function refundObligation(record: PrivateRecord, relationship: "linked" | "closed" | "unmatched"): SystemObligation {
  const data = record.data;
  const resolved = data.closureObligationStatus === "resolved" && data.reconciliationState === "reconciled" &&
    ["confirmed_eligible", "confirmed_ineligible"].includes(String(data.issuerRefundTreatment)) &&
    ["eligibility_confirmed", "eligibility_excluded"].includes(String(data.effectStatus)) && data.unresolvedMinor === 0 &&
    data.evidenceStatus === "owner_asserted_clean";
  const state: ClosureObligation["status"] = resolved ? "resolved" : "unknown";
  const evidenceStatus: ClosureObligation["evidenceStatus"] = resolved ? "confirmed" :
    data.evidenceStatus === "owner_asserted_clean" && Number.isSafeInteger(data.unresolvedMinor) ? "stale" : "unknown";
  const principalMinor = typeof data.returnPrincipalRecoveredMinor === "number" && Number.isSafeInteger(data.returnPrincipalRecoveredMinor) ? data.returnPrincipalRecoveredMinor : null;
  const unresolvedMinor = typeof data.unresolvedMinor === "number" && Number.isSafeInteger(data.unresolvedMinor) ? data.unresolvedMinor : null;
  const currency = typeof data.currency === "string" && /^[A-Z]{3}$/.test(data.currency) ? data.currency : null;
  const issuerTreatment = typeof data.issuerRefundTreatment === "string" ? data.issuerRefundTreatment : "unknown";
  const reconciliationState = typeof data.reconciliationState === "string" ? data.reconciliationState : "unknown";
  return {
    id: `refund:${record.recordRef}`,
    kind: "refund",
    status: state,
    evidenceStatus,
    summary: relationship === "closed"
      ? "A refund remains linked to this closed card. Confirm its destination and issuer treatment; the account stays closed."
      : relationship === "linked"
        ? "A refund remains linked to this card. Confirm its destination and issuer treatment."
        : "This refund is not yet linked to its original purchase and card account.",
    dueOn: null,
    refundDetails: { relationship, principalMinor, unresolvedMinor, currency, issuerTreatment, reconciliationState },
  };
}

function issuerFollowupContext(principal: Principal, refundRecordRef: string, eventRef: string) {
  return issuerRefundFollowupEncryptionContext({
    householdId: principal.householdId,
    ownerId: principal.userId,
    refundRecordRef,
    eventRef,
  });
}

type FollowupRow = { eventRef: string; refundRecordRef: string; clientActionId: string; encryptedPayloadJson: string; createdAt: string };

function openIssuerFollowups(runtime: Runtime, principal: Principal, rows: FollowupRow[]): Map<string, IssuerRefundFollowup[]> {
  const grouped = new Map<string, IssuerRefundFollowup[]>();
  for (const row of rows) {
    let payload: ReturnType<typeof validateIssuerRefundFollowup> | null = null;
    try {
      const decrypted = runtime.payloadCryptor.openJson(JSON.parse(row.encryptedPayloadJson), issuerFollowupContext(principal, row.refundRecordRef, row.eventRef));
      payload = validateIssuerRefundFollowup({ ...decrypted, eventRef: row.eventRef, clientActionId: row.clientActionId });
    } catch { /* A broken key or envelope stays visible as an owner-private integrity problem. */ }
    const artifactId = payload?.sourceEvidenceRef?.slice("artifact:".length) ?? null;
    const evidenceAvailable = Boolean(artifactId && canReadCleanPrivateArtifact(runtime, principal, artifactId));
    const sourceEvidenceRef = evidenceAvailable && payload?.sourceEvidenceRef ? payload.sourceEvidenceRef : null;
    const event: IssuerRefundFollowup = {
      eventRef: row.eventRef,
      eventDate: payload?.eventDate ?? null,
      eventKind: payload?.eventKind ?? "unavailable",
      channel: payload?.channel ?? "unavailable",
      caseReference: payload?.caseReference ?? null,
      summary: payload?.summary ?? "This private follow-up entry could not be opened. Check the encrypted backup and retained key versions.",
      sourceEvidenceRef,
      sourceEvidenceUnavailable: Boolean(artifactId && !evidenceAvailable),
      ownerReported: true,
      createdAt: row.createdAt,
    };
    const list = grouped.get(row.refundRecordRef) ?? [];
    list.push(event);
    grouped.set(row.refundRecordRef, list);
  }
  for (const events of grouped.values()) events.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.eventRef.localeCompare(a.eventRef));
  return grouped;
}

function listIssuerRefundFollowups(runtime: Runtime, principal: Principal, refundRefs: string[]): Map<string, { events: IssuerRefundFollowup[]; total: number; hasOlder: boolean }> {
  if (!refundRefs.length) return new Map();
  const uniqueRefundRefs = [...new Set(refundRefs)];
  const count = runtime.db.prepare(`SELECT COUNT(*) AS count FROM issuer_refund_followup_events
    WHERE household_id = ? AND owner_id = ? AND refund_record_ref = ?`);
  const page = runtime.db.prepare(`SELECT event_ref AS eventRef, refund_record_ref AS refundRecordRef,
      client_action_id AS clientActionId, encrypted_payload_json AS encryptedPayloadJson, created_at AS createdAt
    FROM issuer_refund_followup_events WHERE household_id = ? AND owner_id = ? AND refund_record_ref = ?
    ORDER BY created_at DESC, event_ref DESC LIMIT ${INITIAL_ISSUER_FOLLOWUP_PAGE_SIZE}`);
  const rows: FollowupRow[] = [];
  const totals = new Map<string, number>();
  for (const refundRef of uniqueRefundRefs) {
    totals.set(refundRef, (count.get(principal.householdId, principal.userId, refundRef) as { count: number }).count);
    rows.push(...page.all(principal.householdId, principal.userId, refundRef) as FollowupRow[]);
  }
  const eventsByRefund = openIssuerFollowups(runtime, principal, rows);
  return new Map(uniqueRefundRefs.map((refundRef) => {
    const events = eventsByRefund.get(refundRef) ?? [];
    const total = totals.get(refundRef) ?? 0;
    return [refundRef, { events, total, hasOlder: total > events.length }];
  }));
}

function canReadCleanPrivateArtifact(runtime: Runtime, principal: Principal, artifactId: string): boolean {
  return Boolean(runtime.db.prepare(`SELECT 1
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
      AND EXISTS (SELECT 1 FROM artifact_scan_evidence s WHERE s.artifact_id = a.artifact_id
        AND s.household_id = e.household_id AND s.owner_id = e.owner_id
        AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean')
    LIMIT 1`).get(artifactId, principal.householdId, principal.userId, principal.householdId, principal.userId));
}

function attachIssuerFollowups(system: ReturnType<typeof systemWorkspace>, followups: Map<string, { events: IssuerRefundFollowup[]; total: number; hasOlder: boolean }>) {
  for (const obligations of system.obligationsByAccount.values()) {
    for (let index = 0; index < obligations.length; index += 1) {
      const item = obligations[index];
      if (!item.refundDetails || item.refundDetails.relationship !== "closed") continue;
      const refundRecordRef = item.id.slice("refund:".length);
      const page = followups.get(refundRecordRef);
      obligations[index] = { ...item, issuerFollowups: page?.events ?? [], issuerFollowupTotal: page?.total ?? 0, issuerFollowupHasOlder: page?.hasOlder ?? false };
    }
  }
  return system;
}

function systemWorkspace(workspace: PrivateWorkspace, accountRefs: Set<string>) {
  const postings = (workspace.get("bonus_posting") ?? []).filter((record) => record.status === "active");
  const historicalContracts = (workspace.get("bonus_contract") ?? []).filter((record) => ["active", "archived"].includes(record.status));
  const contracts = historicalContracts.filter((record) => record.status === "active");
  const contractsByRef = new Map(historicalContracts.map((contract) => [contract.recordRef, contract]));
  const accountLifecycleByRef = new Map((workspace.get("card_account") ?? [])
    .filter((record) => record.status === "active")
    .map((record) => [record.recordRef, typeof record.data.lifecycle === "string" ? record.data.lifecycle : "unknown"]));
  const accountOfPurchase = new Map<string, string>();
  const activitiesByContract = new Map<string, WalletBonusActivity[]>();
  for (const posting of postings) {
    const contractRef = posting.data.contractRef;
    const contract = typeof contractRef === "string" ? contractsByRef.get(contractRef) : null;
    if (contract && typeof contract.data.accountRef === "string") {
      accountOfPurchase.set(posting.recordRef, contract.data.accountRef);
      const activities = activitiesByContract.get(contract.recordRef) ?? [];
      activities.push(posting.data as unknown as WalletBonusActivity);
      activitiesByContract.set(contract.recordRef, activities);
    }
  }

  const obligationsByAccount = new Map([...accountRefs].map((accountRef) => [accountRef, [] as SystemObligation[]]));
  const unmatchedRefunds: SystemObligation[] = [];
  for (const contract of contracts) {
    const accountRef = contract.data.accountRef;
    if (typeof accountRef !== "string" || !accountRefs.has(accountRef)) continue;
    let progressStatus = "unknown";
    let confirmedSpend = "unknown";
    let unresolvedSpend = "unknown";
    try {
      const progress = bonusProgress(contract.data as unknown as WalletBonusContract, activitiesByContract.get(contract.recordRef) ?? []);
      progressStatus = progress.status;
      confirmedSpend = progress.confirmedSpend ? String(progress.confirmedSpend.minor) : "unknown";
      unresolvedSpend = progress.unresolvedActivityMinor === null ? "unknown" : String(progress.unresolvedActivityMinor);
    } catch { /* Corrupt or incomplete contract evidence stays an explicit blocker. */ }
    obligationsByAccount.get(accountRef)!.push({
      id: `bonus:${contract.recordRef}`,
      kind: "bonus",
      status: "unknown",
      evidenceStatus: "unknown",
      summary: `Owner-entered offer progress ${progressStatus}; confirmed spend ${confirmedSpend} minor units; unresolved activity ${unresolvedSpend} minor units; payout or expiry status unknown.`,
      dueOn: null,
    });
  }

  for (const link of (workspace.get("refund_link") ?? []).filter((record) => record.status === "active")) {
    const original = link.data.originalPurchaseActivityRef;
    const linkedAccount = typeof original === "string" ? accountOfPurchase.get(original) : null;
    if (!linkedAccount || !accountRefs.has(linkedAccount)) {
      unmatchedRefunds.push(refundObligation(link, "unmatched"));
    } else {
      const relationship = accountLifecycleByRef.get(linkedAccount) === "closed" ? "closed" : "linked";
      obligationsByAccount.get(linkedAccount)!.push(refundObligation(link, relationship));
    }
  }

  return {
    obligationsByAccount,
    unmatchedRefunds,
  };
}

function defaultReview(recordRef: string, accountRef: string, now: string): ClosureReview {
  return buildClosureReview({
    recordRef, accountRef, now, asOf: now.slice(0, 10),
    accountTerms: { status: "unknown", sourceLabel: null, sourceEvidenceRef: null, asOf: null, ownerConfirmed: false },
    obligations: [], ownerConfirmation: null,
  });
}

function responseReview(review: ClosureReview, systemObligations: SystemObligation[], unmatchedRefunds: SystemObligation[]) {
  return { review, readiness: closureReadiness(review, [...systemObligations, ...unmatchedRefunds]), systemObligations };
}

function apiError(error: unknown, rejected: string) {
  const typed = error as { status?: unknown; code?: unknown } | null;
  if (typed?.status === 403 && typed.code === "owner_role_required") return response(403, { error: "owner_role_required" });
  return errorResponse(error, rejected);
}

export async function listClosureWorkspace(runtime: Runtime, request: Request) {
  try {
    const principal = await ownerPrincipal(runtime, request);
    const records = privateWorkspace(runtime, principal);
    const cards = (records.get("card_account") ?? []).filter((record) => record.status === "active");
    const allReviews = (records.get("closure_check") ?? [])
      .filter((record) => record.status === "active" && typeof record.data.accountRef === "string");
    const reviewByAccount = new Map<string, PrivateRecord>();
    for (const review of allReviews) if (typeof review.data.accountRef === "string" && !reviewByAccount.has(review.data.accountRef)) reviewByAccount.set(review.data.accountRef, review);
    const systemBase = systemWorkspace(records, new Set(cards.map((card) => card.recordRef)));
    const closedRefundRefs = [...systemBase.obligationsByAccount.values()].flat()
      .filter((item) => item.refundDetails?.relationship === "closed" && item.status !== "resolved")
      .map((item) => item.id.slice("refund:".length));
    const followupsByRefund = listIssuerRefundFollowups(runtime, principal, closedRefundRefs);
    const system = attachIssuerFollowups(systemBase, followupsByRefund);
    const reviews = cards.map((card) => {
      const saved = reviewByAccount.get(card.recordRef) ?? null;
      const review = saved ? { ...saved.data, recordRef: saved.recordRef, version: saved.version } as unknown as ClosureReview : defaultReview("00000000-0000-4000-8000-000000000000", card.recordRef, new Date().toISOString());
      const projected = responseReview(review, system.obligationsByAccount.get(card.recordRef) ?? [], system.unmatchedRefunds);
      return {
        card: publicCard(card),
        savedRecordRef: saved?.recordRef ?? null,
        version: saved?.version ?? null,
        ...projected,
      };
    });
    return response(200, {
      cards: cards.map(publicCard),
      reviews,
      unmatchedRefunds: system.unmatchedRefunds,
      sourceCoverage: "unknown",
      ownerEnteredTerms: "only",
      liveIssuerSource: "not_connected",
      externalAction: "none",
      accountLifecycleChanged: false,
    });
  } catch (error) { return apiError(error, "closure_records_unavailable"); }
}

export async function listIssuerRefundFollowupPage(runtime: Runtime, request: Request, refundRecordRef: string) {
  if (!UUID.test(refundRecordRef)) return response(404, { error: "not_found" });
  try {
    const principal = await ownerPrincipal(runtime, request);
    const records = privateWorkspace(runtime, principal);
    const cards = (records.get("card_account") ?? []).filter((record) => record.status === "active");
    const system = systemWorkspace(records, new Set(cards.map((card) => card.recordRef)));
    const obligation = [...system.obligationsByAccount.values()].flat().find((item) =>
      item.id === `refund:${refundRecordRef}` && item.refundDetails?.relationship === "closed" && item.status !== "resolved");
    if (!obligation) return response(404, { error: "not_found" });

    const url = new URL(request.url);
    const before = url.searchParams.get("before");
    if (url.searchParams.size > (before === null ? 0 : 1) || (before !== null && !UUID.test(before))) {
      return response(400, { error: "invalid_cursor" });
    }
    const total = (runtime.db.prepare(`SELECT COUNT(*) AS count FROM issuer_refund_followup_events
      WHERE household_id = ? AND owner_id = ? AND refund_record_ref = ?`)
      .get(principal.householdId, principal.userId, refundRecordRef) as { count: number }).count;
    let rows: FollowupRow[];
    if (before === null) {
      rows = runtime.db.prepare(`SELECT event_ref AS eventRef, refund_record_ref AS refundRecordRef,
          client_action_id AS clientActionId, encrypted_payload_json AS encryptedPayloadJson, created_at AS createdAt
        FROM issuer_refund_followup_events WHERE household_id = ? AND owner_id = ? AND refund_record_ref = ?
        ORDER BY created_at DESC, event_ref DESC LIMIT ${ISSUER_FOLLOWUP_PAGE_SIZE}`)
        .all(principal.householdId, principal.userId, refundRecordRef) as FollowupRow[];
    } else {
      const cursor = runtime.db.prepare(`SELECT created_at AS createdAt FROM issuer_refund_followup_events
        WHERE household_id = ? AND owner_id = ? AND refund_record_ref = ? AND event_ref = ?`)
        .get(principal.householdId, principal.userId, refundRecordRef, before) as { createdAt: string } | undefined;
      if (!cursor) return response(404, { error: "not_found" });
      rows = runtime.db.prepare(`SELECT event_ref AS eventRef, refund_record_ref AS refundRecordRef,
          client_action_id AS clientActionId, encrypted_payload_json AS encryptedPayloadJson, created_at AS createdAt
        FROM issuer_refund_followup_events WHERE household_id = ? AND owner_id = ? AND refund_record_ref = ?
          AND (created_at < ? OR (created_at = ? AND event_ref < ?))
        ORDER BY created_at DESC, event_ref DESC LIMIT ${ISSUER_FOLLOWUP_PAGE_SIZE + 1}`)
        .all(principal.householdId, principal.userId, refundRecordRef, cursor.createdAt, cursor.createdAt, before) as FollowupRow[];
    }
    const hasOlder = before === null ? total > rows.length : rows.length > ISSUER_FOLLOWUP_PAGE_SIZE;
    const pageRows = rows.slice(0, ISSUER_FOLLOWUP_PAGE_SIZE);
    const events = openIssuerFollowups(runtime, principal, pageRows).get(refundRecordRef) ?? [];
    return response(200, { events, total, hasOlder, nextBefore: hasOlder ? events.at(-1)?.eventRef ?? null : null, sourceCoverage: "unknown" });
  } catch (error) { return apiError(error, "issuer_followup_history_unavailable"); }
}

export async function appendIssuerRefundFollowup(runtime: Runtime, request: Request, refundRecordRef: string) {
  const rejection = requireSameOriginAndJson(runtime, request);
  if (rejection) return rejection;
  if (!UUID.test(refundRecordRef)) return response(404, { error: "not_found" });
  try {
    const principal = await ownerPrincipal(runtime, request);
    const input = await readBoundedObject(request, 16 * 1024);
    if (!input || !exactKeys(input, ["eventRef", "clientActionId", "eventDate", "eventKind", "channel", "caseReference", "summary", "sourceEvidenceRef"])) {
      return response(400, { error: "invalid_request" });
    }
    let followup: ReturnType<typeof validateIssuerRefundFollowup>;
    try { followup = validateIssuerRefundFollowup(input); }
    catch { return response(400, { error: "invalid_followup_event" }); }

    const result = runtime.db.transaction(() => {
      const membership = runtime.db.prepare(`SELECT role, session_epoch AS sessionEpoch
        FROM household_memberships WHERE household_id = ? AND user_id = ? AND status = 'active'`)
        .get(principal.householdId, principal.userId) as { role: string; sessionEpoch: number } | undefined;
      if (!membership || (principal.sessionEpoch !== undefined && membership.sessionEpoch !== principal.sessionEpoch)) {
        return { status: 401, body: { error: "authentication_required" } };
      }
      if (membership.role !== "owner") return { status: 403, body: { error: "owner_role_required" } };

      const prior = runtime.db.prepare(`SELECT event_ref AS eventRef, refund_record_ref AS refundRecordRef,
          client_action_id AS clientActionId, encrypted_payload_json AS encryptedPayloadJson
        FROM issuer_refund_followup_events WHERE household_id = ? AND owner_id = ? AND client_action_id = ?`)
        .get(principal.householdId, principal.userId, followup.clientActionId) as {
          eventRef: string; refundRecordRef: string; clientActionId: string; encryptedPayloadJson: string;
        } | undefined;
      if (prior) {
        if (prior.refundRecordRef !== refundRecordRef || prior.eventRef !== followup.eventRef) {
          return { status: 409, body: { error: "idempotency_conflict" } };
        }
        try {
          const previousPayload = runtime.payloadCryptor.openJson(JSON.parse(prior.encryptedPayloadJson), issuerFollowupContext(principal, refundRecordRef, followup.eventRef));
          const previous = validateIssuerRefundFollowup({ ...previousPayload, eventRef: prior.eventRef, clientActionId: prior.clientActionId });
          return issuerFollowupRequestMatches(previous, followup)
            ? { status: 200, body: { eventRef: prior.eventRef, replayed: true, externalActionSubmitted: false } }
            : { status: 409, body: { error: "idempotency_conflict" } };
        } catch { return { status: 503, body: { error: "followup_record_unavailable" } }; }
      }
      const priorEvent = runtime.db.prepare(`SELECT client_action_id AS clientActionId
        FROM issuer_refund_followup_events WHERE event_ref = ?`).get(followup.eventRef);
      if (priorEvent) return { status: 409, body: { error: "idempotency_conflict" } };

      const records = privateWorkspace(runtime, principal);
      const cards = (records.get("card_account") ?? []).filter((record) => record.status === "active");
      const system = systemWorkspace(records, new Set(cards.map((card) => card.recordRef)));
      let closedCardRef: string | null = null;
      let closedRefund: SystemObligation | null = null;
      for (const [accountRef, obligations] of system.obligationsByAccount) {
        const candidate = obligations.find((obligation) => obligation.id === `refund:${refundRecordRef}` && obligation.refundDetails?.relationship === "closed");
        if (candidate) { closedCardRef = accountRef; closedRefund = candidate; break; }
      }
      if (!closedCardRef || !closedRefund) return { status: 404, body: { error: "not_found" } };
      if (closedRefund.status === "resolved" || closedRefund.refundDetails?.unresolvedMinor === 0) {
        return { status: 409, body: { error: "refund_already_reconciled" } };
      }
      if (followup.sourceEvidenceRef) {
        const artifactId = followup.sourceEvidenceRef.slice("artifact:".length);
        if (!canReadCleanPrivateArtifact(runtime, principal, artifactId)) {
          return { status: 422, body: { error: "source_evidence_unavailable" } };
        }
      }
      const encryptedPayloadJson = JSON.stringify(runtime.payloadCryptor.sealJson({
        eventDate: followup.eventDate,
        eventKind: followup.eventKind,
        channel: followup.channel,
        sourceEvidenceRef: followup.sourceEvidenceRef,
        caseReference: followup.caseReference,
        summary: followup.summary,
      }, issuerFollowupContext(principal, refundRecordRef, followup.eventRef)));
      const now = new Date().toISOString();
      runtime.db.prepare(`INSERT INTO issuer_refund_followup_events
        (event_ref, household_id, owner_id, refund_record_ref, client_action_id, encrypted_payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(followup.eventRef, principal.householdId, principal.userId, refundRecordRef, followup.clientActionId, encryptedPayloadJson, now);
      runtime.db.prepare(`INSERT INTO audit_events
        (audit_id, household_id, actor_user_id, action, entity_ref, after_version, evidence_ref, details_json, created_at)
        VALUES (?, ?, ?, 'wallet.issuer_refund_followup_recorded', ?, 1, NULL, '{}', ?)`)
        .run(randomUUID(), principal.householdId, principal.userId, refundRecordRef, now);
      return { status: 201, body: { eventRef: followup.eventRef, cardAccountRef: closedCardRef, replayed: false, externalActionSubmitted: false } };
    }).immediate();
    return response(result.status, result.body);
  } catch (error) {
    return apiError(error, "issuer_refund_followup_rejected");
  }
}

function publicCard(record: PrivateRecord) {
  const fact = (key: string) => {
    const value = record.data[key];
    if (value && typeof value === "object" && "value" in value) return (value as { value?: unknown }).value;
    return value;
  };
  const lifecycle = ["discovered", "pending_review", "active", "locked", "suspended", "closure_review", "closed"].includes(String(record.data.lifecycle))
    ? record.data.lifecycle : "unknown";
  return { recordRef: record.recordRef, status: record.status, data: { issuer: fact("issuer") ?? record.data.issuerId ?? null, product: fact("product") ?? record.data.productId ?? null, lifecycle } };
}

export async function saveClosureReview(runtime: Runtime, request: Request) {
  const rejection = requireSameOriginAndJson(runtime, request);
  if (rejection) return rejection;
  try {
    const principal = await ownerPrincipal(runtime, request);
    const input = await readBoundedObject(request);
    if (!input || !exactKeys(input, ["recordRef", "clientActionId", "expectedVersion", "accountRef", "asOf", "accountTerms", "obligations", "ownerConfirmation"]) ||
        !requireActionIds(input) || typeof input.accountRef !== "string" || !UUID.test(input.accountRef) ||
        (input.expectedVersion !== undefined && (!Number.isInteger(input.expectedVersion) || Number(input.expectedVersion) < 1)) ||
        (input.expectedVersion !== undefined && input.expectedVersion === null)) return response(400, { error: "invalid_request" });

    const records = privateWorkspace(runtime, principal);
    const cards = (records.get("card_account") ?? []).filter((record) => record.status === "active");
    if (!cards.some((card) => card.recordRef === input.accountRef)) return response(404, { error: "not_found" });
    const now = new Date().toISOString();
    let review: ClosureReview;
    try {
      review = buildClosureReview({
        recordRef: input.recordRef as string,
        accountRef: input.accountRef,
        now,
        asOf: input.asOf,
        accountTerms: input.accountTerms,
        obligations: input.obligations,
        ownerConfirmation: input.ownerConfirmation,
      });
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_closure_review" });
      throw error;
    }
    const sourceRefs = [review.accountTerms.sourceEvidenceRef, ...review.obligations.map((item) => item.sourceEvidenceRef)];
    if (sourceRefs.some((reference) => reference && !privateArtifactExists(runtime, principal, reference))) return response(422, { error: "source_evidence_unavailable" });

    const data = { ...review, ownerConfirmation: review.ownerConfirmation ? { ...review.ownerConfirmation, confirmedAt: now } : null } as unknown as Record<string, unknown>;
    const system = systemWorkspace(records, new Set(cards.map((card) => card.recordRef)));
    const systemObligations = system.obligationsByAccount.get(input.accountRef) ?? [];
    const readiness = closureReadiness(review, [...systemObligations, ...system.unmatchedRefunds]);
    if (input.expectedVersion === undefined) {
      const result = runtime.walletRepository.createWalletRecord(principal, {
        recordRef: input.recordRef as string, recordType: "closure_check", schemaVersion: 1, status: "active", data,
        clientActionId: input.clientActionId as string, now,
      });
      const persisted = result.replayed ? runtime.walletRepository.readWalletRecord(principal, input.recordRef as string, { access: "full" }) as PrivateRecord : null;
      const persistedReview = persisted ? { ...persisted.data, recordRef: persisted.recordRef } as unknown as ClosureReview : data as unknown as ClosureReview;
      return response(201, { result, review: persistedReview, readiness: closureReadiness(persistedReview, [...systemObligations, ...system.unmatchedRefunds]), systemObligations, externalAction: "none", accountLifecycleChanged: false });
    }
    const existingRow = runtime.db.prepare(`SELECT record_type AS recordType FROM wallet_records
      WHERE household_id = ? AND owner_id = ? AND record_ref = ?`).get(principal.householdId, principal.userId, input.recordRef) as { recordType: string } | undefined;
    if (!existingRow || existingRow.recordType !== "closure_check") return response(404, { error: "not_found" });
    const prior = runtime.walletRepository.readWalletRecord(principal, input.recordRef as string, { access: "full" }) as PrivateRecord;
    if (prior.data.accountRef !== input.accountRef) return response(404, { error: "not_found" });
    const result = runtime.walletRepository.updateWalletRecord(principal, input.recordRef as string, {
      expectedVersion: input.expectedVersion as number, clientActionId: input.clientActionId as string, data, now,
    });
    return response(200, { result, review: data, readiness, systemObligations, externalAction: "none", accountLifecycleChanged: false });
  } catch (error) {
    return apiError(error, "closure_review_rejected");
  }
}
