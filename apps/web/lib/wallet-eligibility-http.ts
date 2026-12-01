import { buildVelocityAssessment, validateOwnerApplication } from "@wallet/src/eligibility-workflow.ts";
import {
  errorResponse, exactKeys, listOwnerRecords, ownerContext, readBoundedObject, requireActionIds, requireSameOriginAndJson,
  response, type Runtime, type StoredWalletRecord,
} from "./wallet-lifecycle-http";

export async function listEligibilityData(runtime: Runtime, request: Request) {
  try {
    const principal = await ownerContext(runtime, request);
    const applications = listOwnerRecords(runtime, principal, "application");
    const assessments = listOwnerRecords(runtime, principal, "eligibility_assessment");
    return response(200, {
      applications: applications.filter((record) => record.status === "active" && record.data.entryBasis === "owner_entered").map(publicRecord),
      assessments: assessments.filter((record) => record.status === "active").map(publicRecord),
      liveIssuerSource: "not_connected",
      sourceCoverage: "owner_entered_only",
    });
  } catch (error) { return errorResponse(error, "eligibility_records_unavailable"); }
}

function publicRecord(record: StoredWalletRecord) {
  return { recordRef: record.recordRef, status: record.status, data: record.data };
}

export async function createEligibilityApplication(runtime: Runtime, request: Request) {
  const rejected = requireSameOriginAndJson(runtime, request);
  if (rejected) return rejected;
  try {
    const principal = await ownerContext(runtime, request);
    const input = await readBoundedObject(request);
    if (!input || !exactKeys(input, ["recordRef", "clientActionId", "data"]) || !requireActionIds(input) ||
        !input.data || typeof input.data !== "object" || Array.isArray(input.data)) return response(400, { error: "invalid_request" });
    const data = input.data as Record<string, unknown>;
    if (!exactKeys(data, ["issuerId", "productFamilyId", "applicantRole", "status", "appliedOn", "sourceLabel", "sourceEvidenceRef", "sourceAsOf"])) {
      return response(400, { error: "invalid_request" });
    }
    const now = new Date().toISOString();
    const application = validateOwnerApplication(input.recordRef as string, principal.userId, data, now);
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef as string,
      recordType: "application",
      schemaVersion: 1,
      status: "active",
      data: { ...application, recordedAt: now },
      clientActionId: input.clientActionId as string,
      now,
    });
    return response(201, { result, application: { recordRef: input.recordRef, data: application }, liveSource: "not_connected" });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_application_record" });
    return errorResponse(error, "application_record_rejected");
  }
}

export async function evaluateEligibility(runtime: Runtime, request: Request) {
  const rejected = requireSameOriginAndJson(runtime, request);
  if (rejected) return rejected;
  try {
    const principal = await ownerContext(runtime, request);
    const input = await readBoundedObject(request);
    if (!input || !exactKeys(input, ["recordRef", "clientActionId", "asOf", "rule", "coverage"]) || !requireActionIds(input) ||
        !input.rule || typeof input.rule !== "object" || Array.isArray(input.rule) ||
        !input.coverage || typeof input.coverage !== "object" || Array.isArray(input.coverage)) return response(400, { error: "invalid_request" });
    const rule = input.rule as Record<string, unknown>;
    const coverage = input.coverage as Record<string, unknown>;
    if (!exactKeys(rule, ["issuerId", "windowMonths", "maximumApplications", "countsStatuses", "includeWindowStart", "includedApplicantRoles", "sourceLabel", "sourceEvidenceRef", "sourceAsOf", "effectiveFrom", "effectiveTo", "ownerConfirmedRule"]) ||
        !exactKeys(coverage, ["startsOn", "endsOn", "sourceLabel", "ownerConfirmedComplete"])) return response(400, { error: "invalid_request" });
    const applications = listOwnerRecords(runtime, principal, "application")
      .filter((record) => record.status === "active")
      .map((record) => ({ ...record.data, recordRef: record.recordRef }));
    const now = new Date().toISOString();
    const assessment = buildVelocityAssessment({
      recordRef: input.recordRef as string,
      ownerId: principal.userId,
      now,
      asOf: input.asOf,
      ruleInput: rule,
      coverageInput: coverage,
      applications,
    });
    const result = runtime.walletRepository.createWalletRecord(principal, {
      recordRef: input.recordRef as string,
      recordType: "eligibility_assessment",
      schemaVersion: 1,
      status: "active",
      data: assessment as unknown as Record<string, unknown>,
      clientActionId: input.clientActionId as string,
      now,
    });
    return response(201, { result, assessment, liveIssuerSource: "not_connected" });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return response(400, { error: "invalid_eligibility_assessment" });
    return errorResponse(error, "eligibility_assessment_rejected");
  }
}
