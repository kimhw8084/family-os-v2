"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";

type WalletRecord = { recordRef: string; recordType: string; status: string; version: number; data: Record<string, unknown> };
type Member = { userId: string; name: string; role: string };
type Money = { minor: number; currency: string } | null;
type BenefitBalance = {
  status: string; reason: string | null; cap: Money; confirmedUsed: Money; pendingUsed: Money;
  unresolvedUsage: Money; confirmedRemaining: Money; expectedRemainingAfterPending: Money;
};
type Benefit = {
  rule: {
    id: string; label: string; accountId: string; currency: string; capMinor: number | null; cadence: string | null;
    timezone: string | null; anniversaryAnchor: string | null; effectiveFrom: string | null; effectiveTo: string | null;
    scope: string; enrollmentRequirement: string; status: string; sourceEvidenceRef: string | null; sourceLabel: string | null;
  };
  balance: BenefitBalance;
  usageCount: number;
};
type PendingAction = { fingerprint: string; recordRef: string; clientActionId: string };

function usd(minor: number | null | undefined) {
  if (!Number.isSafeInteger(minor)) return "Unknown";
  const value = BigInt(minor!);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "−" : ""}USD ${(absolute / 100n).toString()}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

function factValue(data: Record<string, unknown>, key: string): unknown {
  const value = data[key];
  return value && typeof value === "object" && "value" in value ? (value as { value?: unknown }).value : value;
}

function accountLabel(card: WalletRecord) {
  const product = factValue(card.data, "product") ?? card.data.productId;
  const issuer = factValue(card.data, "issuer") ?? card.data.issuerId;
  return `${typeof issuer === "string" ? issuer : "Issuer unknown"} · ${typeof product === "string" ? product : "Card unknown"}`;
}

function sourceState(status: string) {
  if (status === "confirmed") return "Owner confirmed from private evidence";
  if (status === "estimated") return "Estimated · unverified";
  if (status === "stale") return "Stale · refresh evidence";
  if (status === "disputed") return "Disputed · needs review";
  return "Unknown · no verified terms";
}

async function collectPages<T>(url: string, field: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "200" });
    if (cursor) query.set("cursor", cursor);
    const response = await fetch(`${url}${url.includes("?") ? "&" : "?"}${query}`, { credentials: "same-origin", cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error("Could not load the complete private wallet list.");
    if (Array.isArray(body[field])) items.push(...body[field] as T[]);
    cursor = typeof body.nextCursor === "string" ? body.nextCursor : null;
  } while (cursor);
  return items;
}

function useStableAction() {
  const pending = useRef<PendingAction | null>(null);
  const get = (data: Record<string, unknown>) => {
    const fingerprint = JSON.stringify(data);
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { fingerprint, recordRef: crypto.randomUUID(), clientActionId: crypto.randomUUID() };
    }
    return { recordRef: pending.current.recordRef, clientActionId: pending.current.clientActionId, data };
  };
  return { get, clear: () => { pending.current = null; } };
}

export function WalletBenefits() {
  const [benefits, setBenefits] = useState<Benefit[]>([]);
  const [uses, setUses] = useState<WalletRecord[]>([]);
  const [cards, setCards] = useState<WalletRecord[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [benefitCursor, setBenefitCursor] = useState<string | null>(null);
  const [usesCursor, setUsesCursor] = useState<string | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [selectedBenefitId, setSelectedBenefitId] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const stableBenefit = useStableAction();
  const stableUse = useStableAction();
  const benefitById = useMemo(() => new Map(benefits.map((item) => [item.rule.id, item.rule.label])), [benefits]);

  async function refresh() {
    setLoading(true);
    setMessage("");
    try {
      const benefitQuery = new URLSearchParams({ limit: "100" });
      if (selectedMemberId) benefitQuery.set("memberId", selectedMemberId);
      const [benefitResponse, usesResponse, cardRecords] = await Promise.all([
        fetch(`/api/v1/wallet/benefits?${benefitQuery}`, { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/v1/wallet/benefits/usage?limit=100", { credentials: "same-origin", cache: "no-store" }),
        collectPages<WalletRecord>("/api/v1/wallet/records?recordType=card_account", "records"),
      ]);
      const benefitBody = await benefitResponse.json();
      const usesBody = await usesResponse.json();
      if (!benefitResponse.ok || !usesResponse.ok) throw new Error("Could not load private benefit records.");
      setBenefits(benefitBody.benefits ?? []);
      setMembers(benefitBody.members ?? []);
      setBenefitCursor(benefitBody.nextCursor ?? null);
      setUses(usesBody.uses ?? []);
      setUsesCursor(usesBody.nextCursor ?? null);
      setCards(cardRecords);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private benefit records."); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, [selectedMemberId]);

  async function loadMore(field: "benefits" | "uses") {
    const cursor = field === "benefits" ? benefitCursor : usesCursor;
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMessage("");
    try {
      const url = new URL(field === "benefits" ? "/api/v1/wallet/benefits" : "/api/v1/wallet/benefits/usage", window.location.origin);
      url.searchParams.set("limit", "100");
      url.searchParams.set("cursor", cursor);
      if (field === "benefits" && selectedMemberId) url.searchParams.set("memberId", selectedMemberId);
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load the next private page.");
      if (field === "benefits") {
        setBenefits((current) => [...current, ...(body.benefits ?? [])]);
        setBenefitCursor(body.nextCursor ?? null);
      } else {
        setUses((current) => [...current, ...(body.uses ?? [])]);
        setUsesCursor(body.nextCursor ?? null);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load the next private page."); }
    finally { setLoadingMore(false); }
  }

  async function createBenefit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      label: String(values.get("label") ?? "").trim(),
      accountRef: String(values.get("accountRef") ?? ""),
      currency: "USD",
      cap: String(values.get("cap") ?? "").trim(),
      cadence: String(values.get("cadence") ?? "") || null,
      timezone: String(values.get("timezone") ?? "").trim() || null,
      anniversaryAnchor: String(values.get("anniversaryAnchor") ?? "") || null,
      effectiveFrom: String(values.get("effectiveFrom") ?? "") || null,
      effectiveTo: String(values.get("effectiveTo") ?? "") || null,
      scope: String(values.get("scope") ?? "account"),
      enrollmentRequirement: String(values.get("enrollmentRequirement") ?? "unknown"),
      enrollmentState: String(values.get("enrollmentState") ?? "unknown"),
      termsState: String(values.get("termsState") ?? "unknown"),
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      ownerConfirmedTerms: values.get("ownerConfirmedTerms") === "on",
      ownerConfirmedEnrollment: values.get("ownerConfirmedEnrollment") === "on",
    };
    const action = stableBenefit.get(data);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/benefits", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "source_evidence_unavailable" ? "Only your private clean-scanned attachment can support owner-confirmed terms." :
        body.error === "not_found" ? "Choose a card account stored in your private wallet." : "The benefit record could not be saved. Check its amount, dates, cadence, and source.");
      form.reset();
      stableBenefit.clear();
      await refresh();
      setMessage("Benefit terms saved privately. A balance appears only after exact terms, timezone, enrollment, and evidence are confirmed.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The benefit record could not be saved."); }
    finally { setSaving(false); }
  }

  async function createUse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const benefitRef = String(values.get("benefitRef") ?? "");
    const selected = benefits.find((item) => item.rule.id === benefitRef)?.rule;
    const data = {
      benefitRef,
      amount: String(values.get("amount") ?? "").trim(),
      date: String(values.get("date") ?? "") || null,
      subjectMemberId: selected?.scope === "eligible_party" ? String(values.get("subjectMemberId") ?? "") || null : null,
      subjectEligibilityState: selected?.scope === "eligible_party" ? String(values.get("subjectEligibilityState") ?? "unknown") : "not_applicable",
      posting: String(values.get("posting") ?? "pending"),
      evidenceState: String(values.get("evidenceState") ?? "unknown"),
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      ownerConfirmedUse: values.get("ownerConfirmedUse") === "on",
      ownerConfirmedSubjectEligibility: selected?.scope === "eligible_party" && values.get("ownerConfirmedUse") === "on",
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      reversalOf: String(values.get("reversalOf") ?? "") || null,
    };
    const action = stableUse.get(data);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/benefits/usage", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error === "source_evidence_unavailable" ? "Only your private clean-scanned attachment can confirm this use." :
        body.error === "reversal_requires_owner_evidence" ? "An issuer credit reversal needs a posted date and your confirmation against a private clean-scanned statement." :
          body.error === "reversal_amount_exceeds_remaining" ? "This reversal exceeds the remaining amount of the original posted credit." :
            body.error === "reversal_original_invalid" ? "Choose an exact posted credit for the same benefit, member and allowance period." :
              body.error === "not_found" ? "Choose one of your private benefit records and an active household member." : "The usage event could not be saved. Check its amount, date, and evidence.");
      form.reset();
      setSelectedBenefitId("");
      stableUse.clear();
      await refresh();
      setMessage("Benefit use or issuer credit reversal saved privately. Unverified activity remains pending and is not subtracted from confirmed value.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "The usage event could not be saved."); }
    finally { setSaving(false); }
  }

  const eligiblePartySelected = benefits.find((item) => item.rule.id === selectedBenefitId)?.rule.scope === "eligible_party";
  const reversibleUses = uses.flatMap((use) => {
    const data = use.data;
    if (use.status !== "active" || data.benefitId !== selectedBenefitId || data.posting !== "posted" || data.evidence !== "confirmed" || data.reversalOf) return [];
    const amount = Number.isSafeInteger(data.amountMinor) ? data.amountMinor as number : 0;
    const reversed = uses.filter((candidate) => candidate.status === "active" && candidate.data.reversalOf === use.recordRef && candidate.data.posting === "posted")
      .reduce((sum, candidate) => sum + (Number.isSafeInteger(candidate.data.amountMinor) ? Math.abs(candidate.data.amountMinor as number) : 0), 0);
    const remainingMinor = amount - reversed;
    return remainingMinor > 0 ? [{ ...use, remainingMinor }] : [];
  });

  return <div className="grid inbox-layout wallet-benefits-workspace">
    <div className="status-line span-12"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>unknown</strong> · issuer benefit feed: not connected · issuer catalog coverage: unknown. Terms and usage are not being synced. <Link className="wallet-source-link" href="/integrations">Review data sources</Link></span></div>
    <section className="card section-card">
      <h2>Owner-assisted fallback</h2>
      <p>Use this only for a benefit missing from imported evidence.</p>
      {cards.length === 0 ? <div className="empty-box wallet-benefit-empty"><h3 className="empty-title">Add a card first</h3><p className="empty-copy">Benefit terms attach to an owner-private card account.</p><Link className="button button-primary" href="/wallet">Open cards</Link></div> : <details className="wallet-manual-entry">
        <summary>Add exact card benefit terms</summary>
        <div className="wallet-manual-entry-body">
          <p>Unknown cadence, timezone, enrollment, or evidence keeps the allowance unknown. Supported money is USD; attach a private file through Inbox before confirming terms.</p>
          <form className="wallet-form" onSubmit={createBenefit}>
        <label>Benefit name<input name="label" maxLength={120} autoComplete="off" required /></label>
        <label>Card account<select name="accountRef" required defaultValue=""><option value="" disabled>Select a private card</option>{cards.map((card) => <option key={card.recordRef} value={card.recordRef}>{accountLabel(card)}</option>)}</select></label>
        <label>Exact allowance in USD (optional)<input name="cap" inputMode="decimal" placeholder="100.00" autoComplete="off" /></label>
        <label>Reset cadence<select name="cadence" defaultValue=""><option value="">Unknown</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="semiannual">Semiannual</option><option value="calendar_annual">Calendar annual</option><option value="anniversary">Account anniversary</option></select></label>
        <label>Issuer or account timezone<input name="timezone" placeholder="America/Chicago" autoComplete="off" /></label>
        <label>Anniversary anchor (optional)<input name="anniversaryAnchor" type="date" /></label>
        <label>Effective from (optional)<input name="effectiveFrom" type="date" /></label>
        <label>Effective through (optional)<input name="effectiveTo" type="date" /></label>
        <label>Benefit scope<select name="scope" defaultValue="account"><option value="account">Whole account</option><option value="eligible_party">One eligible member</option></select></label>
        <label>Enrollment requirement<select name="enrollmentRequirement" defaultValue="unknown"><option value="unknown">Unknown</option><option value="required">Enrollment required</option><option value="not_required">No enrollment required</option></select></label>
        <label>Current enrollment (if required)<select name="enrollmentState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="enrolled">Enrolled</option><option value="not_enrolled">Not enrolled</option></select></label>
        <label>Terms source state<select name="termsState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
        <label>Private evidence reference<input name="sourceEvidenceRef" placeholder="Private attachment ID" autoComplete="off" /></label>
        <label>Source label (optional)<input name="sourceLabel" maxLength={120} autoComplete="off" /></label>
        <label>Evidence as of (optional)<input name="sourceAsOf" type="date" /></label>
        <label className="checkbox-row"><input name="ownerConfirmedTerms" type="checkbox" />I checked these exact terms against my private attachment.</label>
        <label className="checkbox-row"><input name="ownerConfirmedEnrollment" type="checkbox" />I checked the enrollment requirement and account state against the same source.</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted terms…" : "Save private benefit"}</button>
          </form>
        </div>
      </details>}
    </section>

    <section className="card section-card">
      <div className="section-heading"><div><h2>Benefit allowances</h2><p>Balance logic runs on the server using exact integer cents and the recorded timezone.</p></div><button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button></div>
      {benefits.some(({ rule }) => rule.scope === "eligible_party") && <label className="member-view-select">Member view<select value={selectedMemberId} onChange={(event) => setSelectedMemberId(event.target.value)}><option value="">Choose member only for party-specific benefits</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>}
      {loading ? <p role="status">Loading private benefits…</p> : benefits.length === 0 ? <div className="empty-box wallet-benefit-empty"><h3 className="empty-title">No benefit records</h3><p className="empty-copy">Add exact terms above to calculate a balance.</p></div> : <div className="wallet-card-list">{benefits.map(({ rule, balance, usageCount }) => <article className="wallet-card-row" key={rule.id}>
        <div className="wallet-card-title"><strong>{rule.label}</strong><span>{accountLabel(cards.find((card) => card.recordRef === rule.accountId) ?? { recordRef: rule.accountId, recordType: "card_account", status: "active", version: 1, data: {} })}</span></div>
        <dl><div><dt>Terms</dt><dd>{sourceState(rule.status)}</dd></div><div><dt>Allowance</dt><dd>{rule.capMinor === null ? "Unknown · no exact cap supplied" : usd(rule.capMinor)}</dd></div><div><dt>Reset</dt><dd>{rule.cadence ? `${rule.cadence.replaceAll("_", " ")} · ${rule.timezone ?? "timezone unknown"}` : "Unknown · no cadence inferred"}</dd></div><div><dt>Confirmed remaining</dt><dd>{balance.confirmedRemaining ? usd(balance.confirmedRemaining.minor) : `Unknown · ${balance.reason ?? "terms need review"}`}</dd></div><div><dt>Pending / unresolved use</dt><dd>{balance.pendingUsed ? usd(balance.pendingUsed.minor) : "Unknown"} / {balance.unresolvedUsage ? usd(balance.unresolvedUsage.minor) : "Unknown"}</dd></div></dl>
        <div className="muted-small">{usageCount} private use record{usageCount === 1 ? "" : "s"} · scope {rule.scope.replaceAll("_", " ")} · {rule.sourceLabel ?? "No source label"}</div>
      </article>)}</div>}
      {benefitCursor && <button className="button" type="button" onClick={() => void loadMore("benefits")} disabled={loadingMore}>Load more benefits</button>}
    </section>

    {benefits.length > 0 && <section className="card section-card">
      <h2>Record benefit use</h2>
      <p>Owner-reported use stays pending until it is matched to clean private evidence; no issuer credit is assumed.</p>
      {benefits.length === 0 ? <p className="empty-box">Save a benefit before recording use.</p> : <details className="wallet-manual-entry">
        <summary>Record or reverse a benefit use</summary>
        <div className="wallet-manual-entry-body">
          <form className="wallet-form" onSubmit={createUse}>
        <label>Benefit<select name="benefitRef" required value={selectedBenefitId} onChange={(event) => setSelectedBenefitId(event.target.value)}><option value="" disabled>Select a benefit</option>{benefits.map(({ rule }) => <option key={rule.id} value={rule.id}>{rule.label}</option>)}</select></label>
        <label>Positive amount in USD<input name="amount" inputMode="decimal" placeholder="12.34" autoComplete="off" required /><span className="muted-small">Reversals are stored as negative uses and restore the matching allowance.</span></label>
        <label>Use date (optional)<input name="date" type="date" /></label>
        <label>Posting state<select name="posting" defaultValue="pending"><option value="pending">Pending</option><option value="posted">Posted</option></select></label>
        <label>Evidence state<select name="evidenceState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
        <label>Reverses a posted issuer credit (optional)<select name="reversalOf" defaultValue=""><option value="">No reversal link</option>{reversibleUses.map((use) => <option key={use.recordRef} value={use.recordRef}>{benefitById.get(selectedBenefitId) ?? "Benefit"} · remaining {usd(use.remainingMinor)} · {String(use.data.date ?? "date unknown")}</option>)}</select></label>
        {eligiblePartySelected && <>
          <label>Selected member (eligibility unverified)<select name="subjectMemberId" required defaultValue=""><option value="" disabled>Select member</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
          <label>Member eligibility evidence<select name="subjectEligibilityState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option></select></label>
        </>}
        <label>Private evidence reference<input name="sourceEvidenceRef" placeholder="Private attachment ID" autoComplete="off" /></label>
        <label>Source label (optional)<input name="sourceLabel" maxLength={120} autoComplete="off" /></label>
        <label>Evidence as of (optional)<input name="sourceAsOf" type="date" /></label>
        <label className="checkbox-row"><input name="ownerConfirmedUse" type="checkbox" />{eligiblePartySelected ? "I confirmed this exact use and the selected member's eligibility against my private attachment." : "I confirmed this exact use against my private attachment."}</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted use…" : "Save benefit use"}</button>
          </form>
          <p>Record an issuer credit reversal only when a private statement or other clean evidence shows the credit was reversed. A merchant purchase refund alone does not prove issuer treatment and will not automatically change this allowance.</p>
        </div>
      </details>}
    </section>}

    <section className="card section-card">
      <h2>Benefit use history</h2>
      {uses.length === 0 ? <div className="empty-box"><p className="empty-copy">No private use events yet.</p></div> : <div className="wallet-card-list">{uses.map((use) => {
        const data = use.data;
        const benefitRef = typeof data.benefitId === "string" ? data.benefitId : "";
        const amountMinor = Number.isSafeInteger(data.amountMinor) ? data.amountMinor as number : null;
        return <article className="wallet-card-row" key={use.recordRef}><div className="wallet-card-title"><strong>{benefitById.get(benefitRef) ?? "Benefit record"}</strong><span>{typeof data.date === "string" ? data.date : "Date unknown · no date inferred"}</span></div><dl><div><dt>Amount</dt><dd>{usd(amountMinor)}</dd></div><div><dt>Posting</dt><dd>{String(data.posting ?? "unknown")}</dd></div><div><dt>Evidence</dt><dd>{sourceState(String(data.evidence ?? "unknown"))}</dd></div>{data.subjectEligibilityState !== "not_applicable" && <div><dt>Member eligibility</dt><dd>{sourceState(String(data.subjectEligibilityState ?? "unknown"))}</dd></div>}</dl><div className="muted-small">Event {use.recordRef} · owner-private encrypted record</div>{typeof data.reversalOf === "string" && <div className="muted-small">Reverses issuer credit event {data.reversalOf}; original event remains in history.</div>}</article>;
      })}</div>}
      {usesCursor && <button className="button" type="button" onClick={() => void loadMore("uses")} disabled={loadingMore}>Load more usage history</button>}
    </section>
    {message && <p className="form-message" role="status" aria-live="polite">{message}</p>}
  </div>;
}
