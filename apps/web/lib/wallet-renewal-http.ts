import { buildRenewalReview, matchesPrivateIssuerFeeReview } from "@wallet/src/renewal-workflow.ts";
import {
  errorResponse, exactKeys, listOwnerRecords, ownerContext, readBoundedObject, requireActionIds, requireSameOriginAndJson,
  response, type Runtime, type StoredWalletRecord,
} from "./wallet-lifecycle-http";

function publicRecord(record: StoredWalletRecord) {
  return { recordRef: record.recordRef, status: record.status, data: record.data };
}

export async function listRenewalData(runtime: Runtime, request: Request) {
  try {
    const principal = await ownerContext(runtime, request);
    const cards = listOwnerRecords(runtime, principal, "card_account").filter((record) => record.status === "active");
    const accountRefs = new Set(cards.map((card) => card.recordRef));
    const reviews = listOwnerRecords(runtime, principal, "renewal_review")
      .filter((record) => record.status === "active" && typeof record.data.accountRef === "string" && accountRefs.has(record.data.accountRef));
    return response(200, {
      cards: cards.map(publicRecord),
      reviews: reviews.map(publicRecord),
      sourceCoverage: "owner_entered_only",
      liveIssuerSource: "not_connected",
      externalAction: "none",
    });
  } catch (error) { return errorResponse(error, "renewal_records_unavailable"); }
}

function exactNested(input: unknown, allowed: string[]) {
  return Boolean(input && typeof input === "object" && !Array.isArray(input) && exactKeys(input as Record<string, unknown>, allowed));
}

export async function createRenewalReview(runtime: Runtime, request: Request) {
  const rejected = requireSameOriginAndJson(runtime, request);
  if (rejected) return rejected;
  try {
    const principal = await ownerContext(runtime, request);
    const input = await readBoundedObject(request);
    if (!input || !exactKeys(input, ["recordRef", "clientActionId", "accountRef", "asOf", "annualFee", "renewalDate", "realizedValue", "obligations"]) ||
        !requireActionIds(input) || typeof input.accountRef !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.accountRef) ||
        !exactNested(input.annualFee, ["status", "minor", "currency", "sourceLabel", "sourceEvidenceRef", "asOf", "ownerConfirmed"]) ||
        !exactNested(input.renewalDate, ["status", "value", "sourceLabel", "sourceEvidenceRef", "asOf", "ownerConfirmed"]) ||
        !exactNested(input.realizedValue, ["status", "minor", "currency", "sourceLabel", "sourceEvidenceRef", "asOf", "ownerConfirmed", "periodStart", "periodEnd", "ownerConfirmedAnnualPeriod"]) ||
        !exactNested(input.obligations, ["status", "summary", "sourceLabel", "sourceEvidenceRef", "asOf", "ownerConfirmed"])) {
      return response(400, { error: "invalid_request" });
    }
    const cards = listOwnerRecords(runtime, principal, "card_account").filter((card) => card.status === "active");
    if (!cards.some((card) => card.recordRef === input.accountRef)) return response(404, { error: "not_found" });
    const annualFee = input.annualFee as Record<string, unknown>;
    const issuerReference = typeof annualFee.sourceEvidenceRef === "string"
      ? /^familyos:\/\/issuer-observation\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(annualFee.sourceEvidenceRef)
      : null;
    if (issuerReference) {
      const observation = runtime.plaidTransactionsService?.listTransactions(principal, { limit: 1, observationRef: issuerReference[1] }).items[0];
      if (!matchesPrivateIssuerFeeReview(annualFee, observation ?? null)) return response(422, { error: "issuer_observation_does_not_match_fee_review" });
    } else if (typeof annualFee.sourceEvidenceRef === "string" && annualFee.sourceEvidenceRef.startsWith("familyos://issuer-observation/")) {
      return response(400, { error: "invalid_issuer_observation_reference" });
    }
    const now = new Date().toISOString();
    const review = buildRenewalReview({
      recordRef: input.recordRef as string,
      accountRef: input.accountRef,
      now,
      asOf: input.asOf,
      annualFee: input.annualFee,
      renewalDate: input.renewalDate,
      realizedValue: input.realizedValue,
      obligations: input.obligations,
    });
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef as string,
      recordType: "renewal_review",
      schemaVersion: 1,
      status: "active",
      data: review as unknown as Record<string, unknown>,
      clientActionId: input.clientActionId as string,
      now,
    });
    return response(201, { result, review, externalAction: "none" });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_renewal_review" });
    return errorResponse(error, "renewal_review_rejected");
  }
}
