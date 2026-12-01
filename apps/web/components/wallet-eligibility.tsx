"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type PrivateRecord = { recordRef: string; status: string; data: Record<string, unknown> };
type EligibilityResult = {
  status: "eligible" | "ineligible" | "unknown";
  countedApplications: number | null;
  remainingSlots: number | null;
  reason?: string;
  windowStart: string | null;
  windowEnd: string | null;
};
type Assessment = PrivateRecord & { data: Record<string, unknown> & { result?: EligibilityResult; rule?: { issuerId?: string; provenance?: { evidenceRef?: string; asOf?: string } | null }; ruleSourceLabel?: string; issuerId?: string; asOf?: string; ownerReviewRequired?: boolean } };

const statuses = ["approved", "pending", "denied", "withdrawn"] as const;
const roles = ["primary", "joint_owner", "authorized_user", "employee"] as const;

function labelFor(value: string) {
  const labels: Record<string, string> = {
    approved: "Approved", pending: "Pending", denied: "Denied", withdrawn: "Withdrawn",
    primary: "Primary applicant", joint_owner: "Joint owner", authorized_user: "Authorized user", employee: "Employee",
  };
  return labels[value] ?? value.replaceAll("_", " ");
}

function describeResult(result?: EligibilityResult) {
  if (!result) return "Result unavailable";
  if (result.status === "unknown") return `Unknown · ${result.reason ?? "evidence or history coverage is incomplete"}`;
  return `${result.status} for this rule · ${result.countedApplications} counted in ${result.windowStart} through ${result.windowEnd}; ${result.remainingSlots} remaining`;
}

export function WalletEligibility() {
  const [applications, setApplications] = useState<PrivateRecord[]>([]);
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/wallet/eligibility", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load private eligibility records.");
      setApplications(body.applications ?? []);
      setAssessments(body.assessments ?? []);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private eligibility records."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function submit(event: FormEvent<HTMLFormElement>, endpoint: string, data: Record<string, unknown>, form: HTMLFormElement, success: string) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ recordRef: crypto.randomUUID(), clientActionId: crypto.randomUUID(), ...data }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "source_reference_invalid" ? "Use a secure HTTPS source without credentials or query data." : "The private eligibility record could not be saved. Check the fields and dates.");
      form.reset();
      setMessage(success);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The private eligibility record could not be saved."); }
    finally { setSaving(false); }
  }

  function addApplication(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      issuerId: String(values.get("issuerId") ?? "").trim(),
      productFamilyId: String(values.get("productFamilyId") ?? "").trim(),
      applicantRole: String(values.get("applicantRole") ?? "primary"),
      status: String(values.get("applicationStatus") ?? "approved"),
      appliedOn: String(values.get("appliedOn") ?? "") || null,
      sourceLabel: String(values.get("applicationSourceLabel") ?? "").trim() || null,
      sourceEvidenceRef: String(values.get("applicationSourceEvidenceRef") ?? "").trim() || null,
      sourceAsOf: String(values.get("applicationSourceAsOf") ?? "") || null,
    };
    void submit(event, "/api/v1/wallet/eligibility/applications", { data }, form, "Application history entry saved privately as an owner assertion.");
  }

  function evaluate(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      asOf: String(values.get("asOf") ?? "") || null,
      rule: {
        issuerId: String(values.get("ruleIssuerId") ?? "").trim(),
        windowMonths: Number(values.get("windowMonths")),
        maximumApplications: Number(values.get("maximumApplications")),
        countsStatuses: values.getAll("countsStatuses").map(String),
        includeWindowStart: values.get("includeWindowStart") === "on",
        includedApplicantRoles: values.getAll("includedApplicantRoles").map(String),
        sourceLabel: String(values.get("ruleSourceLabel") ?? "").trim() || null,
        sourceEvidenceRef: String(values.get("ruleSourceEvidenceRef") ?? "").trim() || null,
        sourceAsOf: String(values.get("ruleSourceAsOf") ?? "") || null,
        effectiveFrom: String(values.get("effectiveFrom") ?? "") || null,
        effectiveTo: String(values.get("effectiveTo") ?? "") || null,
        ownerConfirmedRule: values.get("ownerConfirmedRule") === "on",
      },
      coverage: {
        startsOn: String(values.get("coverageStartsOn") ?? "") || null,
        endsOn: String(values.get("coverageEndsOn") ?? "") || null,
        sourceLabel: String(values.get("coverageSourceLabel") ?? "").trim() || null,
        ownerConfirmedComplete: values.get("ownerConfirmedComplete") === "on",
      },
    };
    void submit(event, "/api/v1/wallet/eligibility/evaluations", data, form, "Eligibility assessment saved privately. This covers only the owner-entered issuer velocity rule; issuer approval remains undetermined.");
  }

  return <div className="grid inbox-layout">
    <section className="card section-card">
      <h2>Issuer velocity review</h2>
      <p>Enter the exact rule and source date, then verify full history coverage. Incomplete evidence stays unknown; this is not an issuer decision.</p>
      <form className="wallet-form wallet-eligibility-form" onSubmit={evaluate}>
        <label>Issuer ID<input name="ruleIssuerId" autoComplete="off" placeholder="issuer-slug" required /></label>
        <label>Evaluate as of<input name="asOf" type="date" required /></label>
        <label>Rule window (calendar months)<input name="windowMonths" type="number" min="1" max="120" defaultValue="24" required /></label>
        <label>Maximum counted applications<input name="maximumApplications" type="number" min="0" max="100" required /></label>
        <label>Rule source label<input name="ruleSourceLabel" autoComplete="off" placeholder="Official issuer terms" /></label>
        <label>Rule source URL<input name="ruleSourceEvidenceRef" type="url" autoComplete="off" placeholder="https://issuer.example/rules" /></label>
        <label>Rule source as of<input name="ruleSourceAsOf" type="date" /></label>
        <label>Rule effective from (if stated)<input name="effectiveFrom" type="date" /></label>
        <label>Rule effective through (if stated)<input name="effectiveTo" type="date" /></label>
        <label>History coverage begins<input name="coverageStartsOn" type="date" /></label>
        <label>History coverage ends<input name="coverageEndsOn" type="date" /></label>
        <label>History coverage source<input name="coverageSourceLabel" autoComplete="off" placeholder="Owner-reviewed records" /></label>
        <label className="bonus-confirmation"><input name="includeWindowStart" type="checkbox" defaultChecked /> Count applications on the exact window start date</label>
        <label className="bonus-confirmation"><input name="ownerConfirmedRule" type="checkbox" /> I reviewed this dated source and confirm this rule applies to the selected issuer and date</label>
        <label className="bonus-confirmation"><input name="ownerConfirmedComplete" type="checkbox" /> I reviewed the member’s history and confirm coverage is complete for the submitted range</label>
        <fieldset className="method-option"><legend>Counted application statuses</legend>{statuses.map((status) => <label className="bonus-confirmation" key={status}><input name="countsStatuses" type="checkbox" value={status} defaultChecked={status !== "withdrawn"} />{labelFor(status)}</label>)}</fieldset>
        <fieldset className="method-option"><legend>Included applicant roles</legend>{roles.map((role) => <label className="bonus-confirmation" key={role}><input name="includedApplicantRoles" type="checkbox" value={role} defaultChecked={role === "primary"} />{labelFor(role)}</label>)}</fieldset>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Evaluating privately…" : "Save eligibility review"}</button>
      </form>
    </section>

    <section className="card section-card">
      <h2>Add an application history entry</h2>
      <p>Enter only your own application history. Leave the date blank when it is unknown; a potentially counted undated entry keeps the result unknown.</p>
      <form className="wallet-form wallet-eligibility-form" onSubmit={addApplication}>
        <label>Issuer ID<input name="issuerId" autoComplete="off" required /></label>
        <label>Product family ID<input name="productFamilyId" autoComplete="off" required /></label>
        <label>Applicant role<select name="applicantRole"><option value="primary">Primary applicant</option><option value="joint_owner">Joint owner</option><option value="authorized_user">Authorized user</option><option value="employee">Employee</option></select></label>
        <label>Application status<select name="applicationStatus"><option value="approved">Approved</option><option value="pending">Pending</option><option value="denied">Denied</option><option value="withdrawn">Withdrawn</option></select></label>
        <label>Applied on (optional)<input name="appliedOn" type="date" /></label>
        <label>Source label (optional)<input name="applicationSourceLabel" autoComplete="off" /></label>
        <label>Source URL (optional)<input name="applicationSourceEvidenceRef" type="url" autoComplete="off" /></label>
        <label>Source as of (optional)<input name="applicationSourceAsOf" type="date" /></label>
        <button className="button" type="submit" disabled={saving}>{saving ? "Saving privately…" : "Save application history"}</button>
      </form>
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Private owner-entered data only. No bank login, issuer connection, prequalification check, or application submission is performed.</span></div>
    </section>

    <section className="card section-card">
      <div className="section-heading"><div><h2>Saved issuer assessments</h2><p>Each assessment is an immutable snapshot of the owner-entered rule and application history.</p></div><button className="button" type="button" onClick={() => void refresh()}>Refresh</button></div>
      {loading ? <p role="status">Loading private assessments…</p> : assessments.length === 0 ? <p className="empty-copy">No assessments saved.</p> : <div className="order-list">{assessments.map((assessment) => <article className="order-card" key={assessment.recordRef}>
        <div className="order-card-heading"><h3>{assessment.data.issuerId ?? assessment.data.rule?.issuerId ?? "Issuer unknown"} · {assessment.data.asOf ?? "date unknown"}</h3><span className="state-chip">{assessment.data.result?.status ?? "unknown"}</span></div>
        <p className="panel-copy">{describeResult(assessment.data.result)}.</p>
        <p className="muted-small">Rule source: {assessment.data.ruleSourceLabel ?? "unknown"} · source as of {assessment.data.rule?.provenance?.asOf ?? "unknown"}{assessment.data.rule?.provenance?.evidenceRef ? <> · <a href={assessment.data.rule.provenance.evidenceRef} target="_blank" rel="noreferrer">Open cited source</a></> : " · citation unknown"}</p>
        <p className="muted-small">Application records in snapshot: {Array.isArray(assessment.data.applicationRefs) ? assessment.data.applicationRefs.length : "unknown"} · saved private · owner review required</p>
      </article>)}</div>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>owner-attested only</strong>. {applications.length} private owner-entered application records are available; external issuer source coverage is not connected.</span></div>
    </section>
  </div>;
}
