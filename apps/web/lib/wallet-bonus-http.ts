import { resolveSessionPrincipal } from "@platform/auth/session.mjs";
import { ConflictError, NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";
import { forecastBonusReturnImpact } from "@purchases/cross-module.ts";
import { bonusProgress, validateBonusActivityData, validateBonusContractData, type WalletBonusActivity, type WalletBonusContract } from "@wallet/src/bonus-workflow.ts";
import {
  issuerBonusActivityCandidates, issuerBonusActivityMatches, issuerBonusActivityRecordRef, issuerBonusObservationId,
  issuerBonusRefundCandidates, issuerBonusRefundMatches, type IssuerTransactionObservation,
} from "@wallet/src/issuer-bonus-candidates.ts";
import { getRouteSession } from "./auth-http";
import { listIssuerObservationHistory } from "./issuer-observation-history.mjs";
import type { getRuntime } from "./runtime.mjs";

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type StoredWalletRecord = { recordRef: string; recordType: string; version: number; status: string; data: Record<string, unknown> };
type RefundForecastWorkspace = {
  expectations: Array<{ id: string; originalPurchaseActivityRef?: string | null }>;
  reconciliation: { expectations: Array<{
    expectationId: string;
    currency: string;
    state: string;
    expectedNetMinor: number | null;
    postedNetMinor: number;
    unresolvedMinor: number | null;
  }> };
};
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ARTIFACT_REF = /^artifact:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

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
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function isSafeEvidenceReference(reference: string): boolean {
  if (artifactReferenceId(reference)) return true;
  try {
    const url = new URL(reference);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

function artifactReferenceId(reference: string): string | null {
  const artifact = ARTIFACT_REF.exec(reference);
  if (artifact) return artifact[1];
  return UUID.test(reference) ? reference : null;
}

function normalizeEvidenceReference<T extends { sourceEvidenceRef: string | null }>(value: T): T {
  if (!value.sourceEvidenceRef) return value;
  const artifactId = artifactReferenceId(value.sourceEvidenceRef);
  return artifactId ? { ...value, sourceEvidenceRef: artifactId } : value;
}

function privateCleanArtifactExists(runtime: Runtime, principal: { householdId: string; userId: string }, reference: string): boolean {
  const artifactId = artifactReferenceId(reference);
  if (!artifactId) return isSafeEvidenceReference(reference);
  const row = runtime.db.prepare(`SELECT a.artifact_id
    FROM source_artifacts a JOIN entity_registry e ON e.entity_ref = a.entity_ref
    JOIN encrypted_artifact_blobs b ON b.artifact_id = a.artifact_id
    WHERE a.artifact_id = ? AND e.household_id = ? AND e.owner_id = ? AND e.share_scope = 'private'
      AND e.deleted_at IS NULL AND a.malware_scan_status = 'clean' AND a.retention_state IN ('active', 'retained')
      AND b.household_id = ? AND b.owner_id = ? AND b.storage_state = 'present'
      AND EXISTS (
        SELECT 1 FROM artifact_scan_evidence s
        WHERE s.artifact_id = a.artifact_id AND s.household_id = e.household_id
          AND s.owner_id = e.owner_id AND s.content_sha256 = a.content_sha256 AND s.verdict = 'clean'
      )`).get(
    artifactId, principal.householdId, principal.userId, principal.householdId, principal.userId,
  );
  return Boolean(row);
}

function errorResponse(error: unknown) {
  const code = isRecordData(error) ? error.code : null;
  if (error instanceof UnauthorizedError || code === "unauthorized") return response(401, { error: "authentication_required" });
  if (error instanceof NotFoundError || code === "not_found") return response(404, { error: "not_found" });
  if (error instanceof ConflictError || code === "version_conflict") return response(409, { error: "version_conflict" });
  return response(422, { error: "bonus_record_rejected" });
}

function isRecordData(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function listAllPrivateRecords(runtime: Runtime, principal: { householdId: string; userId: string; sessionEpoch?: number }, recordType: string): StoredWalletRecord[] {
  const rows = runtime.db.prepare(`SELECT record_ref AS recordRef FROM wallet_records
    WHERE household_id = ? AND owner_id = ? AND record_type = ? ORDER BY record_ref`).all(
    principal.householdId, principal.userId, recordType,
  ) as Array<{ recordRef: string }>;
  return rows.map(({ recordRef }) => runtime.walletRepository.readWalletRecord(principal, recordRef, { access: "full" }) as StoredWalletRecord);
}

function storedContract(record: { recordRef: string; data: Record<string, unknown> }): WalletBonusContract {
  if (!isRecordData(record.data) || record.data.recordRef !== record.recordRef || record.data.id !== record.recordRef) throw new TypeError("Invalid stored bonus contract");
  return record.data as unknown as WalletBonusContract;
}

function storedActivity(record: { recordRef: string; data: Record<string, unknown> }): WalletBonusActivity {
  if (!isRecordData(record.data) || record.data.recordRef !== record.recordRef || record.data.sourceIdentity !== record.recordRef) throw new TypeError("Invalid stored bonus activity");
  return record.data as unknown as WalletBonusActivity;
}

export async function listBonusProgress(runtime: Runtime, request: Request) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const contractRows = listAllPrivateRecords(runtime, principal, "bonus_contract").filter((record) => record.status === "active");
    const activityRows = listAllPrivateRecords(runtime, principal, "bonus_posting").filter((record) => record.status === "active");
    const contracts = contractRows
      .map((record) => storedContract(record));
    const activities = activityRows
      .map((record) => ({ ...storedActivity(record), version: record.version }));
    const cards = listAllPrivateRecords(runtime, principal, "card_account");
    let observations: IssuerTransactionObservation[] = [];
    let issuerCoverage: { state: "not_connected" | "unknown" | "no_authorized_observations" | "stored_history_scanned" | "stored_history_truncated"; checkedCount: number; authorizedCount: number; moreAvailable: boolean } = {
      state: "not_connected", checkedCount: 0, authorizedCount: 0, moreAvailable: false,
    };
    try {
      if (runtime.plaidTransactionsService) {
        // Plaid status is owner-only. A household member must not learn whether another
        // member connected an issuer, so a denied status lookup remains not_connected.
        const status = runtime.plaidTransactionsService.listStatuses(principal);
        if (status.connectors.some((connector: { status?: string }) => connector.status === "connected")) {
          const history = listIssuerObservationHistory(runtime.plaidTransactionsService, principal);
          observations = history.observations as IssuerTransactionObservation[];
          const authorizedCount = observations.filter((item) => item.sourceAuthorized === true).length;
          issuerCoverage = {
            state: authorizedCount === 0 ? "no_authorized_observations" : history.truncated ? "stored_history_truncated" : "stored_history_scanned",
            checkedCount: history.scannedCount, authorizedCount, moreAvailable: history.truncated,
          };
        }
      }
    } catch (error) {
      // A non-owner receives no signal about another member's private issuer connection.
      // Other status failures remain explicit instead of being misreported as disconnected.
      if (!(error instanceof NotFoundError)) issuerCoverage = {
        state: "unknown", checkedCount: 0, authorizedCount: 0, moreAvailable: false,
      };
    }
    const contractRefs = new Set(contracts.map((contract) => contract.recordRef));
    const activityByRef = new Map(activities.map((activity) => [activity.recordRef, activity]));
    const refundWorkspace = await runtime.purchaseRepository.refundWorkspace(principal) as RefundForecastWorkspace;
    const reconciliationByRef = new Map(refundWorkspace.reconciliation.expectations.map((entry) => [entry.expectationId, entry]));
    const forecastGroups = new Map<string, Map<string, {
      purchase: WalletBonusActivity;
      expectedNetMinor: number | null;
      postedNetMinor: number | null;
      currency: string | null;
      invalid: boolean;
      count: number;
    }>>();
    for (const expectation of refundWorkspace.expectations) {
      if (typeof expectation.originalPurchaseActivityRef !== "string") continue;
      const purchase = activityByRef.get(expectation.originalPurchaseActivityRef);
      if (!purchase || purchase.kind !== "purchase" || purchase.posting !== "posted" || purchase.eligibility !== "confirmed_eligible" ||
          !purchase.ownerConfirmedEligibility || !contractRefs.has(purchase.contractRef)) continue;
      const reconciliation = reconciliationByRef.get(expectation.id);
      if (!reconciliation) continue;
      let purchaseGroups = forecastGroups.get(purchase.contractRef);
      if (!purchaseGroups) { purchaseGroups = new Map(); forecastGroups.set(purchase.contractRef, purchaseGroups); }
      let group = purchaseGroups.get(purchase.recordRef);
      if (!group) {
        group = { purchase, expectedNetMinor: 0, postedNetMinor: 0, currency: reconciliation.currency, invalid: false, count: 0 };
        purchaseGroups.set(purchase.recordRef, group);
      }
      if (reconciliation.unresolvedMinor === null || reconciliation.unresolvedMinor > 0) group.count += 1;
      if (group.currency !== reconciliation.currency || reconciliation.state === "disputed" || reconciliation.unresolvedMinor === null ||
          reconciliation.expectedNetMinor === null || !Number.isSafeInteger(reconciliation.postedNetMinor) ||
          group.expectedNetMinor === null || group.postedNetMinor === null ||
          !Number.isSafeInteger(group.expectedNetMinor) || !Number.isSafeInteger(group.postedNetMinor)) {
        group.invalid = true;
        group.expectedNetMinor = null;
        group.postedNetMinor = null;
      } else if (!group.invalid) {
        group.expectedNetMinor += reconciliation.expectedNetMinor;
        group.postedNetMinor += reconciliation.postedNetMinor;
      }
    }
    const offers = contracts.map((contract) => {
      const progress = bonusProgress(contract, activities);
      const groups = [...(forecastGroups.get(contract.recordRef)?.values() ?? [])];
      let invalid = groups.some((group) => group.invalid || group.expectedNetMinor === null || group.postedNetMinor === null ||
        group.expectedNetMinor < group.postedNetMinor || group.expectedNetMinor > group.purchase.amountMinor);
      const currencies = new Set(groups.map((group) => group.currency));
      invalid ||= currencies.size > 1;
      let expectedNetRefundMinor = 0;
      let postedNetRefundMinor = 0;
      let purchaseAmountMinor = 0;
      for (const group of groups) {
        if (group.expectedNetMinor === null || group.postedNetMinor === null) continue;
        expectedNetRefundMinor += group.expectedNetMinor;
        postedNetRefundMinor += group.postedNetMinor;
        purchaseAmountMinor += group.purchase.amountMinor;
      }
      invalid ||= !Number.isSafeInteger(expectedNetRefundMinor) || !Number.isSafeInteger(postedNetRefundMinor) || !Number.isSafeInteger(purchaseAmountMinor);
      let returnForecast = null;
      if (groups.length > 0) {
        const currency = [...currencies][0] ?? "";
        returnForecast = invalid ? {
          state: "unknown" as const,
          confirmedSpendMinor: progress.confirmedSpend?.minor ?? null,
          thresholdMinor: progress.threshold?.minor ?? null,
          expectedUnpostedRefundMinor: null,
          spendIfRemainingRefundQualifiesMinor: null,
          shortfallIfRemainingRefundQualifiesMinor: null,
          issuerEligibility: "unknown" as const,
          sourceState: "owner_reported_return_expectation" as const,
          externalActionSuggested: false as const,
          returnBlocked: false as const,
        } : forecastBonusReturnImpact({
          confirmedSpendMinor: progress.confirmedSpend?.minor ?? null,
          thresholdMinor: progress.threshold?.minor ?? null,
          expectedNetRefundMinor,
          postedNetRefundMinor,
          originalPurchaseMinor: purchaseAmountMinor,
          purchaseCurrency: contract.currency,
          refundCurrency: currency,
        });
        if (returnForecast.state === "no_remaining_expectation") returnForecast = null;
        else if (returnForecast) returnForecast = {
          ...returnForecast,
          linkedPurchaseCount: groups.length,
          openReturnCount: groups.reduce((sum, group) => sum + group.count, 0),
        };
      }
      const contractActivities = activities.filter((activity) => activity.contractRef === contract.recordRef);
      const card = cards.find((candidate) => candidate.recordRef === contract.accountRef && candidate.status === "active") ?? null;
      const seenEvidenceRefs = new Set(contractActivities
        .map((activity) => activity.sourceEvidenceRef)
        .filter((reference): reference is string => typeof reference === "string"));
      const issuerActivityCandidates = issuerBonusActivityCandidates({ contract, card, observations, seenEvidenceRefs });
      return { contract, progress, activities: contractActivities, returnForecast, issuerActivityCandidates };
    });
    return response(200, { offers, sourceCoverage: "unknown", liveSource: issuerCoverage.state, issuerCoverage });
  } catch (error) { return errorResponse(error); }
}

export async function createBonusRecord(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    if (!input || Object.keys(input).some((key) => !["recordRef", "clientActionId", "recordType", "data"].includes(key)) ||
        typeof input.recordRef !== "string" || !UUID.test(input.recordRef) || typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) ||
        !["bonus_contract", "bonus_posting"].includes(String(input.recordType)) || !isRecordData(input.data)) {
      return response(400, { error: "invalid_request" });
    }

    const now = new Date().toISOString();
    let recordType: "bonus_contract" | "bonus_posting";
    let data: WalletBonusContract | WalletBonusActivity;
    if (input.recordType === "bonus_contract") {
      data = normalizeEvidenceReference(validateBonusContractData(input.recordRef, input.data, now));
      recordType = "bonus_contract";
      const contract = data as WalletBonusContract;
      if (contract.accountRef) {
        const cards = listAllPrivateRecords(runtime, principal, "card_account");
        if (!cards.some((card) => card.recordRef === contract.accountRef)) return response(404, { error: "not_found" });
      }
      if (contract.sourceEvidenceRef && !isSafeEvidenceReference(contract.sourceEvidenceRef)) return response(422, { error: "source_reference_invalid" });
      if (contract.sourceEvidenceRef && artifactReferenceId(contract.sourceEvidenceRef) &&
          !privateCleanArtifactExists(runtime, principal, contract.sourceEvidenceRef)) {
        return response(422, { error: "source_evidence_unavailable" });
      }
    } else {
      data = normalizeEvidenceReference(validateBonusActivityData(input.recordRef, input.data));
      recordType = "bonus_posting";
      const activity = data as WalletBonusActivity;
      const contracts = listAllPrivateRecords(runtime, principal, "bonus_contract").filter((contract) => contract.status === "active");
      const contractRecord = contracts.find((contract) => contract.recordRef === activity.contractRef);
      if (!contractRecord) return response(404, { error: "not_found" });
      const contract = storedContract(contractRecord);
      const observationRef = issuerBonusObservationId(activity.sourceEvidenceRef);
      if (observationRef) {
        const existing = listAllPrivateRecords(runtime, principal, "bonus_posting")
          .find((record) => record.status === "active" && record.data.contractRef === activity.contractRef && record.data.sourceEvidenceRef === activity.sourceEvidenceRef);
        if (existing) return response(200, { result: { recordRef: existing.recordRef, version: existing.version }, duplicate: true });
        if (!runtime.plaidTransactionsService) return response(422, { error: "issuer_observation_unavailable" });
        let observation: IssuerTransactionObservation | null = null;
        try {
          observation = runtime.plaidTransactionsService.listTransactions(principal, { limit: 1, observationRef }).items[0] as IssuerTransactionObservation | undefined ?? null;
        } catch { return response(422, { error: "issuer_observation_unavailable" }); }
        const cardRows = listAllPrivateRecords(runtime, principal, "card_account");
        const card = cardRows.find((candidate) => candidate.recordRef === contract.accountRef && candidate.status === "active") ?? null;
        if (!observation || !issuerBonusActivityMatches({ contract, card, observation, activity }) ||
            input.recordRef !== issuerBonusActivityRecordRef(contract.recordRef, observationRef)) {
          return response(422, { error: "issuer_observation_does_not_match_offer" });
        }
      } else if (activity.sourceEvidenceRef && !privateCleanArtifactExists(runtime, principal, activity.sourceEvidenceRef)) {
        return response(422, { error: "source_evidence_unavailable" });
      }
      if (activity.kind === "refund" || activity.kind === "reversal") {
        const rows = listAllPrivateRecords(runtime, principal, "bonus_posting").filter((record) => record.status === "active");
        const prior = rows.map((row) => storedActivity(row));
        const original = prior.find((candidate) => candidate.recordRef === activity.originalPurchaseIdentity);
        if (!original || original.contractRef !== activity.contractRef || original.kind !== "purchase" || original.currency !== activity.currency ||
            activity.amountMinor >= 0 || -activity.amountMinor + prior.filter((candidate) =>
              candidate.contractRef === activity.contractRef && candidate.originalPurchaseIdentity === original.recordRef &&
              (candidate.kind === "refund" || candidate.kind === "reversal")
            ).reduce((sum, candidate) => sum + Math.abs(candidate.amountMinor), 0) > original.amountMinor) {
          return response(422, { error: "refund_link_invalid" });
        }
      }
    }

    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef,
      recordType,
      schemaVersion: 1,
      status: "active",
      data: data as unknown as Record<string, unknown>,
      clientActionId: input.clientActionId,
      now,
    });
    return response(201, { result });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_bonus_record" });
    return errorResponse(error);
  }
}

/** Owner-reviewed eligibility may update an automatic issuer purchase or refund record only. */
export async function updateBonusRefundTreatment(runtime: Runtime, request: Request) {
  if (request.headers.get("origin") !== runtime.settings.origin) return response(403, { error: "same_origin_required" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return response(415, { error: "json_required" });
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    const input = await bodyWithinLimit(request);
    const allowedKeys = ["recordRef", "expectedVersion", "clientActionId", "eligibility", "sourceLabel", "sourceEvidenceRef", "ownerConfirmedEligibility"];
    if (!input || Object.keys(input).some((key) => !allowedKeys.includes(key)) ||
        typeof input.recordRef !== "string" || !UUID.test(input.recordRef) ||
        !Number.isInteger(input.expectedVersion) || (input.expectedVersion as number) < 1 ||
        typeof input.clientActionId !== "string" || !UUID.test(input.clientActionId) ||
        !["unknown", "confirmed_eligible", "confirmed_ineligible"].includes(String(input.eligibility)) ||
        (input.sourceLabel !== null && typeof input.sourceLabel !== "string") ||
        (input.sourceEvidenceRef !== null && typeof input.sourceEvidenceRef !== "string") ||
        typeof input.ownerConfirmedEligibility !== "boolean") {
      return response(400, { error: "invalid_request" });
    }

    const existing = runtime.walletRepository.readWalletRecord(principal, input.recordRef) as StoredWalletRecord;
    if (existing.recordType !== "bonus_posting" || existing.status !== "active") return response(404, { error: "not_found" });
    const current = storedActivity(existing);
    if (current.kind !== "refund" && current.kind !== "purchase") return response(422, { error: "activity_treatment_not_supported" });
    const sourceLabel = typeof input.sourceLabel === "string" ? input.sourceLabel.trim() || null : null;
    const sourceEvidenceRef = typeof input.sourceEvidenceRef === "string" ? input.sourceEvidenceRef.trim() || null : null;
    const ownerConfirmedEligibility = input.ownerConfirmedEligibility;
    let issuerObservationValidated = false;
    if (input.eligibility !== "unknown" && ownerConfirmedEligibility !== true) return response(422, { error: "owner_confirmation_required" });
    if (input.eligibility === "unknown" && ownerConfirmedEligibility) return response(422, { error: "owner_confirmation_required" });

    if (current.kind === "purchase") {
      const observationRef = issuerBonusObservationId(current.sourceEvidenceRef);
      if (!observationRef || !runtime.plaidTransactionsService || input.eligibility === "unknown" || !ownerConfirmedEligibility) {
        return response(422, { error: "issuer_purchase_decision_required" });
      }
      const contractRecord = listAllPrivateRecords(runtime, principal, "bonus_contract")
        .find((record) => record.recordRef === current.contractRef && record.status === "active");
      if (!contractRecord) return response(404, { error: "not_found" });
      const contract = storedContract(contractRecord);
      const card = listAllPrivateRecords(runtime, principal, "card_account")
        .find((record) => record.recordRef === contract.accountRef && record.status === "active") ?? null;
      let observation: IssuerTransactionObservation | null = null;
      try {
        observation = runtime.plaidTransactionsService.listTransactions(principal, { limit: 1, observationRef }).items[0] as IssuerTransactionObservation | undefined ?? null;
      } catch { return response(422, { error: "issuer_observation_unavailable" }); }
      const candidate = observation && issuerBonusActivityCandidates({ contract, card, observations: [observation] })[0];
      if (!candidate || input.recordRef !== issuerBonusActivityRecordRef(contract.recordRef, observationRef) ||
          candidate.amountMinor !== current.amountMinor || candidate.currency !== current.currency ||
          candidate.date !== current.date || candidate.posting !== current.posting ||
          sourceEvidenceRef !== candidate.sourceEvidenceRef) {
        return response(422, { error: "issuer_observation_does_not_match_offer" });
      }
      issuerObservationValidated = true;
    } else if (current.kind === "refund" && issuerBonusObservationId(current.sourceEvidenceRef)) {
      const observationRef = issuerBonusObservationId(current.sourceEvidenceRef)!;
      if (!runtime.plaidTransactionsService || sourceEvidenceRef !== current.sourceEvidenceRef || sourceLabel !== current.sourceLabel) {
        return response(422, { error: "issuer_refund_observation_unavailable" });
      }
      const contractRecord = listAllPrivateRecords(runtime, principal, "bonus_contract")
        .find((record) => record.recordRef === current.contractRef && record.status === "active");
      if (!contractRecord) return response(404, { error: "not_found" });
      const contract = storedContract(contractRecord);
      const card = listAllPrivateRecords(runtime, principal, "card_account")
        .find((record) => record.recordRef === contract.accountRef && record.status === "active") ?? null;
      let history: ReturnType<typeof listIssuerObservationHistory>;
      try { history = listIssuerObservationHistory(runtime.plaidTransactionsService, principal); }
      catch { return response(422, { error: "issuer_observation_unavailable" }); }
      const linkedActivities = listAllPrivateRecords(runtime, principal, "bonus_posting")
        .filter((record) => record.status === "active" && record.data.contractRef === contract.recordRef && record.data.kind === "purchase");
      const linkedRefs = new Set(linkedActivities.map((record) => record.recordRef));
      const alreadyRefundedActivityRefs = new Set(listAllPrivateRecords(runtime, principal, "bonus_posting")
        .filter((record) => record.status === "active" && record.recordRef !== current.recordRef &&
          record.data.contractRef === contract.recordRef && (record.data.kind === "refund" || record.data.kind === "reversal"))
        .map((record) => record.data.originalPurchaseIdentity)
        .filter((recordRef): recordRef is string => typeof recordRef === "string"));
      const purchases = issuerBonusActivityCandidates({ contract, card, observations: history.observations as IssuerTransactionObservation[] })
        .filter((candidate) => linkedRefs.has(issuerBonusActivityRecordRef(contract.recordRef, candidate.observationRef)));
      const refundObservation = history.observations.find((item) => item.observationRef === observationRef);
      if (!refundObservation || !issuerBonusRefundMatches({
        contract, card, observations: history.observations as IssuerTransactionObservation[], purchases,
        alreadyRefundedActivityRefs,
        recordRef: input.recordRef,
        refund: { ...current, sourceEvidenceRef, sourceLabel, originalPurchaseIdentity: current.originalPurchaseIdentity ?? null },
      })) return response(422, { error: "issuer_refund_observation_does_not_match_purchase" });
      issuerObservationValidated = true;
    }

    const validated = normalizeEvidenceReference(validateBonusActivityData(input.recordRef, {
      contractRef: current.contractRef,
      kind: current.kind,
      amount: `${current.amountMinor < 0 ? "-" : ""}${Math.floor(Math.abs(current.amountMinor) / 100)}.${String(Math.abs(current.amountMinor) % 100).padStart(2, "0")}`,
      currency: current.currency,
      date: current.date,
      posting: current.posting,
      eligibility: input.eligibility,
      sourceLabel,
      sourceEvidenceRef,
      ownerConfirmedEligibility,
      originalActivityRef: current.originalPurchaseIdentity,
    }));
    if (sourceEvidenceRef && !isSafeEvidenceReference(sourceEvidenceRef) && !issuerObservationValidated) {
      return response(422, { error: "source_reference_invalid" });
    }
    if (sourceEvidenceRef && artifactReferenceId(sourceEvidenceRef) && !privateCleanArtifactExists(runtime, principal, sourceEvidenceRef)) {
      return response(422, { error: "source_evidence_unavailable" });
    }
    const result = runtime.walletRepository.updateWalletRecord(principal, input.recordRef, {
      expectedVersion: input.expectedVersion as number,
      clientActionId: input.clientActionId,
      data: validated as unknown as Record<string, unknown>,
      status: existing.status,
      now: new Date().toISOString(),
    });
    return response(200, { result });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_bonus_record" });
    return errorResponse(error);
  }
}
