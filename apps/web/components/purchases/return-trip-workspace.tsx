"use client";

import { useCallback, useEffect, useState } from "react";

type PackageOption = { packageRef: string; packageVersion: number; caseRef: string; caseVersion: number; methodId: string; itemName: unknown; state: string };
type Member = { userId: string; name: string };
type Assignment = { packageRef: string; packageVersion: number; caseVersion: number; methodId: string; packageState: string; currentPackageVersion: number; caseState: string; currentCaseVersion: number };
type RouteAssessment = { state: string; search: string; frontierComplete: boolean; feasibleStops: string[]; options: Array<{ stopIds: string[]; assignments: Array<{ packageId: string; methodName: string; locationName: string }> }>; blockers: Array<{ packageId: string; reason: string }>; excludedCandidates: Array<{ packageId: string; locationId: string; methodId: string; reason: string }>; sourceCoverage: string };
type Plan = { tripRef: string; version: number; ownerId: string; canManage: boolean; canOpenMode: boolean; plannedDate: string; currency: string; state: string; assigneeUserId: string | null; assigneeName: string; acknowledgedAt: string | null; packageSnapshots: PackageOption[]; assignments: Assignment[]; stalePackageRefs: string[]; canAcknowledge: boolean; routeAssessment: RouteAssessment | null; externalActionSubmitted: false };
type Workspace = { plans: Plan[]; availablePackages: PackageOption[]; members: Member[]; externalActionsSubmitted: false; sourceCoverage: string };

function displayItemName(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value;
  if (value && typeof value === "object" && "value" in value) {
    const observed = (value as { value?: unknown }).value;
    if (typeof observed === "string" && observed.trim()) return observed;
  }
  return "Unknown item";
}

export function ReturnTripWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace>({ plans: [], availablePackages: [], members: [], externalActionsSubmitted: false, sourceCoverage: "unknown" });
  const [plannedDate, setPlannedDate] = useState("");
  const [currency, setCurrency] = useState("");
  const [selectedPackageRefs, setSelectedPackageRefs] = useState<string[]>([]);
  const [assigneeUserId, setAssigneeUserId] = useState("");
  const [shareConfirmed, setShareConfirmed] = useState(false);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/purchases/trips", { credentials: "same-origin", cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error("Could not load private return trip plans.");
      setWorkspace(data);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private return trip plans."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  function togglePackage(packageRef: string) {
    setSelectedPackageRefs((current) => current.includes(packageRef) ? current.filter((id) => id !== packageRef) : [...current, packageRef]);
  }

  async function post(url: string, body: Record<string, unknown>, busyKey: string, success: string) {
    setBusy(busyKey); setMessage("");
    try {
      const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error === "version_conflict" ? "This plan changed. Reload and review it before updating." : "This private trip step could not be saved.");
      setMessage(success);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "This private trip step could not be saved."); }
    finally { setBusy(""); }
  }

  const canShare = assigneeUserId !== "";

  return <div className="grid inbox-layout">
    <header className="page-heading">
      <div><div className="eyebrow">Purchases · Private</div><h1>Return trips</h1><p>Plan household handoffs for owner-reported return packages. Verified feasibility remains unknown unless every required source fact is present.</p></div>
    </header>
    <section className="card section-card">
      <h2>Return trip planning</h2>
      <p>Save an owner schedule for active return packages and optionally grant one household member access to acknowledge it. Family OS does not submit returns, create labels, track location, or claim a route is feasible without exact evidence.</p>
      <div className="callout"><span aria-hidden="true">i</span><span><strong>Feasibility remains evidence-bound.</strong> The current return records contain owner-reported methods and unknown item drop-off deadlines. A stop appears as feasible only when current merchant authorization, method, item deadline, location eligibility, opening hours, and route evidence all qualify. None are inferred here.</span></div>
      {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}

      <form className="workspace-form" onSubmit={(event) => {
        event.preventDefault();
        if (!plannedDate || !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) { setMessage("Choose the exact date you intend to make the trip."); return; }
        if (!/^[A-Z]{3}$/.test(currency)) { setMessage("Enter an explicit three-letter currency code."); return; }
        if (selectedPackageRefs.length < 1 || selectedPackageRefs.length > 20) { setMessage("Select one to twenty active package checklists."); return; }
        if (canShare && !shareConfirmed) { setMessage("Confirm that this plan may be shared with the selected household member."); return; }
        void post("/api/v1/purchases/trips", {
          clientActionId: crypto.randomUUID(), packageRefs: selectedPackageRefs, plannedDate, currency,
          assigneeUserId: assigneeUserId || null, shareConfirmed,
        }, "create", "Trip plan saved. Verified feasible stops remain separate from owner-entered schedule details.");
      }}>
        <strong>Save an owner trip plan</strong>
        <label>Planned date<input type="date" required value={plannedDate} onChange={(event) => setPlannedDate(event.target.value)} /></label>
        <label>Trip currency<input inputMode="text" autoCapitalize="characters" maxLength={3} required value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} placeholder="Enter an explicit code, such as USD" /></label>
        <fieldset className="method-option">
          <legend>Choose active return packages</legend>
          {loading ? <p>Loading package checklists…</p> : workspace.availablePackages.length === 0 ? <p className="muted-small">No unassigned, pre-handoff package checklists are ready to schedule. Start from Returns after recording a current owner-reported merchant method.</p> : workspace.availablePackages.map((item) => <label className="order-item" key={item.packageRef}>
            <span><input type="checkbox" checked={selectedPackageRefs.includes(item.packageRef)} onChange={() => togglePackage(item.packageRef)} /> {displayItemName(item.itemName)} · {item.state.replaceAll("_", " ")}</span>
            <span className="muted-small">package {item.packageRef.slice(0, 8)} · method {item.methodId}</span>
          </label>)}
        </fieldset>
        <label>Assign one household member (optional)<select value={assigneeUserId} onChange={(event) => { setAssigneeUserId(event.target.value); setShareConfirmed(false); }}><option value="">Keep this plan private to me</option>{workspace.members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
        {canShare && <label><input type="checkbox" checked={shareConfirmed} onChange={(event) => setShareConfirmed(event.target.checked)} /> I approve sharing this trip plan and its selected item names with this member so they can acknowledge the assignment.</label>}
        <button className="button button-primary" type="submit" disabled={busy === "create" || loading}>{busy === "create" ? "Saving plan…" : "Save trip plan"}</button>
      </form>

      <h3>Saved plans</h3>
      {loading ? <p role="status">Loading saved plans…</p> : workspace.plans.length === 0 ? <div className="empty-box"><h4 className="empty-title">No saved return trips</h4><p className="empty-copy">Create an owner schedule after a return package is ready. Stop feasibility will remain unknown unless exact evidence is available.</p><a className="button" href="/returns">Open returns</a></div> : <div className="import-list">{workspace.plans.map((plan) => <article className="import-card" key={plan.tripRef}>
        <div className="import-card-header"><div><strong>{plan.plannedDate} · {plan.packageSnapshots.length} package{plan.packageSnapshots.length === 1 ? "" : "s"}</strong><div className="muted-small">trip {plan.tripRef.slice(0, 8)} · {plan.currency} · assigned to {plan.assigneeName}</div></div><span className="state-chip">{plan.state}</span></div>
        <p className="muted-small">{plan.packageSnapshots.map((item) => displayItemName(item.itemName)).join(" · ")}</p>
        <p className="muted-small">Assignment acknowledgement: {plan.acknowledgedAt ? "recorded" : plan.assigneeUserId ? "waiting for assignee" : "not assigned"}. This is a household planning record, not proof of a merchant or carrier action.</p>
        {plan.stalePackageRefs.length > 0 && <p className="callout"><span aria-hidden="true">i</span><span>Package or return details changed after this plan was saved. Review the current returns before using this plan.</span></p>}
        {plan.routeAssessment && <div className="order-card">
          <strong>Verified route feasibility</strong>
          {plan.routeAssessment.feasibleStops.length > 0 ? <p>Evidence-backed stops: {plan.routeAssessment.feasibleStops.join(", ")}</p> : <p className="muted-small">No feasible stops. The current data does not prove a current merchant authorization, exact ship/drop-off deadline, or location/method/date eligibility. Unknown remains unknown.</p>}
          {plan.routeAssessment.blockers.length > 0 && <ul>{plan.routeAssessment.blockers.flatMap((blocker) => blocker.reason.split(";")).map((reason, index) => <li key={`${index}-${reason}`}>{reason.replaceAll("_", " ")}</li>)}</ul>}
          {plan.routeAssessment.excludedCandidates.length > 0 && <p className="muted-small">Unverified candidates excluded: {plan.routeAssessment.excludedCandidates.length}</p>}
          <p className="muted-small">Search: {plan.routeAssessment.search} · frontier complete: {plan.routeAssessment.frontierComplete ? "yes" : "no"} · source coverage: {plan.routeAssessment.sourceCoverage}</p>
        </div>}
        <div className="button-row">
          {plan.canOpenMode && plan.packageSnapshots.map((item) => <a className="button" key={item.packageRef} href={`/returns/trips/${encodeURIComponent(plan.tripRef)}/mode?packageRef=${encodeURIComponent(item.packageRef)}`}>Open Return Mode · {displayItemName(item.itemName)}</a>)}
          {plan.canAcknowledge && <button className="button button-primary" type="button" disabled={busy === plan.tripRef} onClick={() => void post(`/api/v1/purchases/trips/${encodeURIComponent(plan.tripRef)}/acknowledge`, { expectedVersion: plan.version, clientActionId: crypto.randomUUID() }, plan.tripRef, "Trip assignment acknowledged. Merchant and carrier actions still require the assigned member.")}>Acknowledge assignment</button>}
          {plan.canManage && plan.state === "planned" && <button className="button" type="button" disabled={busy === plan.tripRef} onClick={() => void post(`/api/v1/purchases/trips/${encodeURIComponent(plan.tripRef)}`, { expectedVersion: plan.version, clientActionId: crypto.randomUUID(), nextState: "completed" }, plan.tripRef, "Trip marked complete as an owner report. No merchant action was submitted.")}>Mark trip completed</button>}
          {plan.canManage && plan.state === "planned" && <button className="button" type="button" disabled={busy === plan.tripRef} onClick={() => void post(`/api/v1/purchases/trips/${encodeURIComponent(plan.tripRef)}`, { expectedVersion: plan.version, clientActionId: crypto.randomUUID(), nextState: "cancelled" }, plan.tripRef, "Trip plan cancelled and its package assignments released.")}>Cancel plan</button>}
        </div>
      </article>)}</div>}
      <p className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. External merchant actions submitted: <strong>no</strong>.</span></p>
    </section>
    <section className="card section-card">
      <h2>Return Mode</h2>
      <p>Return Mode opens one original owner-imported label or QR at a time through a private, no-store endpoint. It never creates replacement codes and is available only while the package assignment, owner-reported method, and clean private artifact remain current.</p>
      <p className="muted-small">The merchant expiration cannot be independently read from the attached record here; if the source shows a validity deadline, verify it before presenting the original.</p>
      <a className="button" href="/returns">Review package evidence</a>
    </section>
  </div>;
}

export function ReturnMode({ tripRef, packageRef }: { tripRef: string; packageRef: string | null }) {
  const [source, setSource] = useState<{ mimeType: string; artifactUrl: string; expiryState: string; validUntil: string | null; authorizationState: string } | null>(null);
  const [message, setMessage] = useState("Checking private package evidence…");
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, [tripRef, packageRef]);

  useEffect(() => {
    if (!packageRef) { setMessage("Choose one package from the saved trip to open Return Mode."); setBusy(false); return; }
    let current = true;
    void fetch(`/api/v1/purchases/trips/${encodeURIComponent(tripRef)}/packages/${encodeURIComponent(packageRef)}/mode`, { credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer" })
      .then(async (response) => {
        if (!response.ok) throw new Error("No current owner-imported clean label or QR is attached to this active package and trip.");
        return response.json();
      })
      .then((data) => { if (current) { setSource(data); setMessage(""); } })
      .catch((error) => { if (current) setMessage(error instanceof Error ? error.message : "The private return material is unavailable."); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [tripRef, packageRef]);

  const artifactUrl = source?.artifactUrl;
  const isImage = source?.mimeType === "image/png" || source?.mimeType === "image/jpeg";
  return <section className="return-mode" aria-labelledby="return-mode-title">
    <a className="return-mode-back" href="/returns/trips">← <span>Back to trip</span></a>
    <div className="return-mode-content">
      <p className="return-mode-kicker">Private owner import <span aria-hidden="true">·</span> one package</p>
      <h1 id="return-mode-title">Return Mode</h1>
      <p className="return-mode-authorization"><strong>Merchant or carrier action: none submitted.</strong> Authorization is owner-reported.</p>
      <p className="return-mode-expiry">{source?.expiryState === "owner_asserted_unexpired" && source.validUntil ? `Owner-entered expiry: ${source.validUntil}.` : "Merchant expiry is unknown."} Check the original source before use.</p>
      {busy ? <p className="return-mode-state" role="status" aria-live="polite">{message}</p> : artifactUrl && isImage ? <img className="return-mode-artifact" src={artifactUrl} alt="Original owner-imported merchant return label or QR" referrerPolicy="no-referrer" /> : artifactUrl && source?.mimeType === "application/pdf" ? <div className="return-mode-document"><p>The original imported PDF is privately available.</p><a className="button button-primary" href={artifactUrl} referrerPolicy="no-referrer">Open original PDF</a></div> : <p className="return-mode-state" role="status" aria-live="polite">{message}</p>}
      {!busy && !source && <a className="button return-mode-recovery" data-testid="return-mode-recovery" href={packageRef ? `/returns#return-package-${encodeURIComponent(packageRef)}` : "/returns/trips"}>{packageRef ? "Add or review original return evidence" : "Choose a saved trip"}</a>}
      {artifactUrl && isImage && <p className="return-mode-note">Original imported clean-scanned image. This screen does not confirm merchant authorization or drop-off eligibility.</p>}
      <p className="return-mode-coverage"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong>. Only the currently authorized private artifact is shown.</span></p>
    </div>
  </section>;
}
