"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type RewardUnit = "points" | "miles" | "cashback" | "certificate";
type EvidenceState = "confirmed" | "estimated" | "stale" | "unknown" | "disputed";
type Program = {
  id: string; memberId: string; programName: string; category: string; unit: RewardUnit; scale: number;
  currency: "USD" | null; membershipId: string | null; status: EvidenceState;
  sourceEvidenceRef: string | null; sourceLabel: string | null; sourceAsOf: string | null;
};
type Balance = {
  id: string; programId: string; memberId: string; unit: RewardUnit; available: string | null; pending: string | null;
  scale: number; asOf: string | null; status: EvidenceState; currency: string | null; expiresOn: string | null;
  sourceEvidenceRef: string | null; sourceLabel: string | null;
};
type Redemption = {
  id: string; memberId: string; programId: string; programName: string; unit: "points" | "miles";
  unitsRedeemed: string | null; scale: number; cashAvoidedCents: string | null; incrementalFeesCents: string | null;
  netCents: string | null; redemptionDate: string; status: EvidenceState; sourceEvidenceRef: string | null;
  sourceLabel: string | null; valuation: { status: "known"; centsPerPoint: string } | { status: "unknown"; reason: string };
};
type Transfer = {
  id: string; fromProgramRef: string; toProgramRef: string; amount: string; scale: number; feeMinor: number | null;
  feeState: "owner_reported" | "unknown"; status: "prepared"; planNote: string | null;
};
type EligiblePurchase = { recordRef: string; amountMinor: number; currency: string; date: string; contractRef: string };
type Earning = {
  id: string; programId: string; programName: string; unit: "points" | "miles" | "cashback"; scale: number;
  originalPurchaseActivityRef: string; purchaseAmountMinor: number; currency: "USD"; unitsEarned: string;
  rateNumeratorSubunits: string; rateDenominatorMinor: number; roundingMode: "floor" | "half_up";
  sourceLabel: string; sourceAsOf: string;
};
type RefundAdjustment = {
  id: string; earningRecordRef: string; programId: string; programName: string; unit: "points" | "miles" | "cashback";
  scale: number; originalPurchaseActivityRef: string; postedRefundMinor: number | null; netSpendMinor: number | null;
  originalUnitsEarned: string; adjustmentUnits: string | null; status: "confirmed" | "unknown"; reason: string | null;
};
type Workspace = {
  programs: Program[];
  balances: Array<{ balance: Balance; program: Program | null }>;
  redemptions: Array<{ redemption: Redemption; program: Program | null }>;
  transfers: Array<{ transfer: Transfer; fromProgram: Program | null; toProgram: Program | null }>;
  earnings: Array<{ earning: Earning; program: Program | null }>;
  purchaseRefundAdjustments: Array<{ adjustment: RefundAdjustment; program: Program | null }>;
  eligiblePurchases: EligiblePurchase[];
  nextProgramCursor: string | null;
  nextBalanceCursor: string | null;
  nextRedemptionCursor: string | null;
  nextTransferCursor: string | null;
  sourceCoverage: string;
  liveSource: string;
};
type ListKey = "program" | "balance" | "redemption" | "transfer";
type PendingAction = { fingerprint: string; recordRef: string; clientActionId: string };
const NEXT_CURSOR_KEY: Record<ListKey, "nextProgramCursor" | "nextBalanceCursor" | "nextRedemptionCursor" | "nextTransferCursor"> = {
  program: "nextProgramCursor", balance: "nextBalanceCursor", redemption: "nextRedemptionCursor", transfer: "nextTransferCursor",
};

const EMPTY: Workspace = {
  programs: [], balances: [], redemptions: [], transfers: [], earnings: [], purchaseRefundAdjustments: [], eligiblePurchases: [], nextProgramCursor: null,
  nextBalanceCursor: null, nextRedemptionCursor: null, nextTransferCursor: null,
  sourceCoverage: "unknown", liveSource: "not_connected",
};

function formatExact(value: string | null, scale: number, unit: RewardUnit, currency: string | null) {
  if (value === null) return "Unknown · no balance supplied";
  const [whole, fraction] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimal = fraction ? `.${fraction}` : "";
  if (unit === "cashback") return `${currency ?? "Currency unknown"} ${grouped}${decimal}`;
  const label = unit === "certificate" ? "certificate" : unit;
  return `${grouped}${decimal} ${label}${scale === 0 && value !== "1" ? "" : ""}`;
}

function formatUsdCents(cents: string | null) {
  if (cents === null || !/^-?\d+$/.test(cents)) return "Unknown";
  const amount = BigInt(cents);
  const abs = amount < 0n ? -amount : amount;
  return `USD ${amount < 0n ? "-" : ""}${(abs / 100n).toString()}.${(abs % 100n).toString().padStart(2, "0")}`;
}

function stateLabel(status: EvidenceState) {
  if (status === "confirmed") return "Owner confirmed from private evidence";
  if (status === "stale") return "Stale · not current";
  if (status === "disputed") return "Disputed · quarantined";
  if (status === "estimated") return "Estimated · not confirmed";
  return "Unknown · no source coverage";
}

function maskedMembershipId(value: string | null) {
  if (!value) return "Not recorded";
  return `•••• ${value.slice(-4)}`;
}

function useStableAction() {
  const pending = useRef<PendingAction | null>(null);
  const getAction = (recordType: string, data: Record<string, unknown>) => {
    const fingerprint = JSON.stringify({ recordType, data });
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { fingerprint, recordRef: crypto.randomUUID(), clientActionId: crypto.randomUUID() };
    }
    return { recordRef: pending.current.recordRef, clientActionId: pending.current.clientActionId, recordType, data };
  };
  return { getAction, clear: () => { pending.current = null; } };
}

function evidenceFields(values: FormData) {
  return {
    sourceState: String(values.get("sourceState") ?? "unknown"),
    sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
    sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
    sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
  };
}

export function WalletRewards() {
  const [workspace, setWorkspace] = useState<Workspace>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState<ListKey | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const stableAction = useStableAction();
  const programById = useMemo(() => new Map(workspace.programs.map((program) => [program.id, program])), [workspace.programs]);
  const redemptionPrograms = useMemo(() => workspace.programs.filter((program) => program.unit === "points" || program.unit === "miles"), [workspace.programs]);
  const earningPrograms = useMemo(() => workspace.programs.filter((program) => program.status === "confirmed" &&
    (program.unit === "points" || program.unit === "miles" || program.unit === "cashback")), [workspace.programs]);
  const showBalances = workspace.programs.length > 0 || workspace.balances.length > 0 || workspace.nextBalanceCursor !== null;
  const showRedemptions = redemptionPrograms.length > 0 || workspace.redemptions.length > 0 || workspace.nextRedemptionCursor !== null;
  const showTransfers = workspace.programs.length > 1 || workspace.transfers.length > 0 || workspace.nextTransferCursor !== null;
  const showEarnings = earningPrograms.length > 0 || workspace.earnings.length > 0 || workspace.purchaseRefundAdjustments.length > 0;
  const hasAnyRecords = workspace.programs.length > 0 || workspace.balances.length > 0 || workspace.redemptions.length > 0 || workspace.transfers.length > 0 || workspace.earnings.length > 0 || workspace.purchaseRefundAdjustments.length > 0;

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/wallet/rewards?limit=100", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load private reward records.");
      setWorkspace({ ...EMPTY, ...body });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load private reward records."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function loadMore(key: ListKey) {
    const cursorKey = `${key}Cursor` as const;
    const nextKey = NEXT_CURSOR_KEY[key];
    const cursor = workspace[nextKey];
    if (!cursor || loadingMore) return;
    setLoadingMore(key);
    try {
      const query = new URLSearchParams({ limit: "100", [cursorKey]: cursor });
      const response = await fetch(`/api/v1/wallet/rewards?${query}`, { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error("Could not load more private reward records.");
      setWorkspace((current) => ({
        ...current,
        programs: key === "program" ? [...current.programs, ...(body.programs ?? [])] : current.programs,
        balances: key === "balance" ? [...current.balances, ...(body.balances ?? [])] : current.balances,
        redemptions: key === "redemption" ? [...current.redemptions, ...(body.redemptions ?? [])] : current.redemptions,
        earnings: key === "redemption" ? [...current.earnings, ...(body.earnings ?? [])] : current.earnings,
        purchaseRefundAdjustments: key === "redemption" ? [...current.purchaseRefundAdjustments, ...(body.purchaseRefundAdjustments ?? [])] : current.purchaseRefundAdjustments,
        eligiblePurchases: body.eligiblePurchases ?? current.eligiblePurchases,
        transfers: key === "transfer" ? [...current.transfers, ...(body.transfers ?? [])] : current.transfers,
        [nextKey]: body[nextKey] ?? null,
      }));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not load more private reward records."); }
    finally { setLoadingMore(null); }
  }

  async function save(recordType: string, data: Record<string, unknown>, form: HTMLFormElement, success: string) {
    const action = stableAction.getAction(recordType, data);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/wallet/rewards", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
      });
      const body = await response.json();
      if (!response.ok) {
        const messageByError: Record<string, string> = {
          authentication_required: "Sign in to this household before saving a reward record.",
          not_found: "Choose a reward program recorded in your own private wallet.",
          source_evidence_unavailable: "The cited private file is missing, not cleanly scanned, or not accessible to this owner.",
          same_origin_required: "The request origin could not be verified.",
          owner_confirmation_required: "Confirm the exact values against a clean private file, or save them as unknown or estimated.",
          uncertain_balance_must_not_be_numeric: "Unknown or disputed balances cannot contain a numeric amount.",
          redemption_requires_points_or_miles: "Only point and mile programs support cents-per-point comparisons.",
          transfer_programs_invalid: "Choose two different programs owned by this signed-in member.",
          reward_purchase_link_unverified: "Choose an active owner-confirmed posted purchase from the private wallet.",
          reward_earning_exists: "This purchase already has a linked earning for that reward program.",
          reward_earning_terms_mismatch: "The exact reward amount does not match the rate and rounding terms you entered.",
        };
        throw new Error(messageByError[body.error] ?? "The reward record could not be saved. Check its values, dates, and private evidence.");
      }
      form.reset();
      stableAction.clear();
      setMessage(success);
      await refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The reward record could not be saved."); }
    finally { setSaving(false); }
  }

  async function createProgram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const unit = String(values.get("unit") ?? "points") as RewardUnit;
    const data = {
      programName: String(values.get("programName") ?? "").trim(),
      category: String(values.get("category") ?? "other"),
      unit,
      scale: Number(values.get("scale") ?? 0),
      currency: unit === "cashback" ? "USD" : null,
      membershipId: String(values.get("membershipId") ?? "").trim() || null,
      ...evidenceFields(values),
      ownerConfirmedSource: values.get("ownerConfirmedSource") === "on",
    };
    await save("reward_account", data, form, "Reward program saved privately. Source coverage remains unknown.");
  }

  async function createBalance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      programRef: String(values.get("programRef") ?? ""),
      available: String(values.get("available") ?? "").trim() || null,
      pending: String(values.get("pending") ?? "").trim() || null,
      asOf: String(values.get("asOf") ?? "") || null,
      expiresOn: String(values.get("expiresOn") ?? "") || null,
      ...evidenceFields(values),
      status: String(values.get("sourceState") ?? "unknown"),
      ownerConfirmedBalance: values.get("ownerConfirmedBalance") === "on",
    };
    delete (data as Record<string, unknown>).sourceState;
    await save("reward_balance", data, form, "Private balance snapshot saved. It does not imply live sync coverage.");
  }

  async function createRedemption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      programRef: String(values.get("programRef") ?? ""),
      unitsRedeemed: String(values.get("unitsRedeemed") ?? "").trim() || null,
      cashAvoided: String(values.get("cashAvoided") ?? "").trim() || null,
      incrementalFees: String(values.get("incrementalFees") ?? "").trim() || null,
      redemptionDate: String(values.get("redemptionDate") ?? "") || null,
      ...evidenceFields(values),
      status: String(values.get("sourceState") ?? "unknown"),
      ownerConfirmedRedemption: values.get("ownerConfirmedRedemption") === "on",
    };
    delete (data as Record<string, unknown>).sourceState;
    await save("reward_event", data, form, "Redemption record saved. Inventory snapshots remain separate and unchanged.");
  }

  async function createTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      fromProgramRef: String(values.get("fromProgramRef") ?? ""),
      toProgramRef: String(values.get("toProgramRef") ?? ""),
      amount: String(values.get("amount") ?? "").trim(),
      fee: String(values.get("fee") ?? "").trim() || null,
      planNote: String(values.get("planNote") ?? "").trim() || null,
    };
    await save("reward_transfer", data, form, "Transfer plan saved as prepared. No transfer was submitted and no balance changed.");
  }

  async function createPurchaseEarning(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const data = {
      eventKind: "purchase_earning",
      programRef: String(values.get("programRef") ?? ""),
      originalPurchaseActivityRef: String(values.get("originalPurchaseActivityRef") ?? ""),
      unitsEarned: String(values.get("unitsEarned") ?? "").trim(),
      rateNumeratorSubunits: String(values.get("rateNumeratorSubunits") ?? "").trim(),
      rateDenominatorMinor: Number(values.get("rateDenominatorMinor") ?? 0),
      roundingMode: String(values.get("roundingMode") ?? "floor"),
      sourceEvidenceRef: String(values.get("sourceEvidenceRef") ?? "").trim() || null,
      sourceLabel: String(values.get("sourceLabel") ?? "").trim() || null,
      sourceAsOf: String(values.get("sourceAsOf") ?? "") || null,
      ownerConfirmedTerms: values.get("ownerConfirmedTerms") === "on",
    };
    await save("reward_event", data, form, "Exact purchase earning saved. Refund adjustments will follow posted, owner-linked refunds only.");
  }

  const ownerConfirmed = <label className="checkbox-row"><input name="ownerConfirmedSource" type="checkbox" />I checked these exact program details against the attached private source.</label>;
  const sourceEvidenceInputs = <>
    <label>Private evidence ID (from Inbox)<input name="sourceEvidenceRef" autoComplete="off" placeholder="UUID of a clean private file" /></label>
    <label>Source label<input name="sourceLabel" maxLength={120} autoComplete="off" placeholder="Statement or loyalty account record" /></label>
    <label>Evidence as of<input name="sourceAsOf" type="date" /></label>
  </>;
  const sourceStateSelect = <label>Evidence state<select name="sourceState" defaultValue="unknown"><option value="unknown">Unknown</option><option value="estimated">Estimated</option><option value="stale">Stale</option><option value="disputed">Disputed</option><option value="confirmed">Confirmed from private evidence</option></select></label>;
  const programEntry = (summary: string) => <details className="wallet-manual-entry">
    <summary>{summary}</summary>
    <div className="wallet-manual-entry-body">
      <p>Use exact terms from private evidence. Membership IDs are encrypted and shown only in masked form; they are never used to sign in.</p>
      <Link className="button" href="/inbox">Import private evidence</Link>
      <form className="wallet-form" onSubmit={createProgram}>
        <label>Program name<input name="programName" maxLength={120} autoComplete="off" required placeholder="Your bank, airline, hotel, or merchant" /></label>
        <label>Program category<select name="category" defaultValue="bank"><option value="bank">Bank</option><option value="airline">Airline</option><option value="hotel">Hotel</option><option value="merchant">Merchant</option><option value="other">Other</option></select></label>
        <label>Reward unit<select name="unit" defaultValue="points"><option value="points">Points</option><option value="miles">Miles</option><option value="cashback">Cashback in USD</option><option value="certificate">Certificate</option></select></label>
        <label>Exact unit decimals<input name="scale" type="number" min="0" max="12" step="1" defaultValue="0" required /></label>
        <label>Program membership ID<input name="membershipId" type="password" autoComplete="new-password" maxLength={80} placeholder="Optional; hidden after save" /></label>
        {sourceStateSelect}
        {sourceEvidenceInputs}
        <label className="checkbox-row"><input name="ownerConfirmedSource" type="checkbox" />I checked these exact program details against the attached private source.</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted program…" : "Save private program"}</button>
      </form>
    </div>
  </details>;

  return <div className="grid page-content-grid wallet-rewards-workspace">
    <div className="status-line span-12" data-testid="rewards-source-status"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>{workspace.sourceCoverage}</strong> · Live sync: <strong>{workspace.liveSource === "not_connected" ? "not connected" : workspace.liveSource.replaceAll("_", " ")}</strong>.</span><Link href="/integrations">{workspace.liveSource === "not_connected" ? "Connect sources" : "Review sources"}</Link></div>
    <section className="card section-card span-12">
      <div className="section-heading"><div><h2>Reward programs</h2></div>{workspace.programs.length > 0 && <button className="button" type="button" onClick={() => void refresh()} disabled={loading}>Refresh</button>}</div>
      {loading ? <p role="status">Loading private reward programs…</p> : workspace.programs.length === 0 ? <div className="wallet-rewards-next-step" data-testid="reward-program-next-step"><div className="empty-box"><h3 className="empty-title">No reviewed programs</h3><p className="empty-copy">No live rewards feed is available. Save exact terms from private evidence when you have them.</p></div>{programEntry("Add verified reward terms")}</div> : <div className="wallet-card-list">{workspace.programs.map((program) => <article className="wallet-card-row" key={program.id}>
        <div className="wallet-card-title"><strong>{program.programName}</strong><span>{program.category} · {program.unit} · {stateLabel(program.status)}</span></div>
        <dl><div><dt>Member</dt><dd>Signed-in owner</dd></div><div><dt>Membership ID</dt><dd>{maskedMembershipId(program.membershipId)}</dd></div><div><dt>Unit precision</dt><dd>{program.scale} decimal places</dd></div><div><dt>Evidence as of</dt><dd>{program.sourceAsOf ?? "Unknown"}</dd></div></dl>
        <div className="muted-small">Private encrypted record {program.id} · {program.sourceLabel ?? "No source label"}</div>
      </article>)}</div>}
      {workspace.programs.length > 0 && programEntry("Add another verified reward program")}
      {workspace.nextProgramCursor && <button className="button" type="button" onClick={() => void loadMore("program")} disabled={loadingMore !== null}>{loadingMore === "program" ? "Loading…" : `Load more programs · ${workspace.programs.length} shown`}</button>}
    </section>

    {showBalances && <section className="card section-card span-12" data-testid="reward-balances">
      <h2>Reward balances</h2>
      <p>Exact snapshots from private evidence; never live sync.</p>
      {workspace.programs.length === 0 ? <p className="empty-box">Save a program before adding a source-backed balance.</p> : <details className="wallet-manual-entry">
        <summary>Record an owner-reviewed balance</summary>
        <div className="wallet-manual-entry-body">
          <p>Unknown and disputed balances contain no numeric value. Certificates keep an optional source-dated expiry.</p>
          <form className="wallet-form" onSubmit={createBalance}>
        <label>Program<select name="programRef" required defaultValue=""><option value="" disabled>Select a private program</option>{workspace.programs.map((program) => <option key={program.id} value={program.id}>{program.programName} · {program.unit}</option>)}</select></label>
        <label>Available amount<input name="available" inputMode="decimal" autoComplete="off" placeholder="Leave blank when unknown" /></label>
        <label>Pending amount<input name="pending" inputMode="decimal" autoComplete="off" placeholder="Leave blank when unknown" /></label>
        <label>Balance as of<input name="asOf" type="date" /></label>
        <label>Certificate expires on<input name="expiresOn" type="date" /></label>
        {sourceStateSelect}
        {sourceEvidenceInputs}
        <label className="checkbox-row"><input name="ownerConfirmedBalance" type="checkbox" />I checked this exact balance and date against the attached private source.</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving encrypted balance…" : "Save balance snapshot"}</button>
          </form>
        </div>
      </details>}
      <div className="wallet-card-list">{workspace.balances.map(({ balance, program }) => <article className="wallet-card-row" key={balance.id}>
        <div className="wallet-card-title"><strong>{program?.programName ?? "Reward program unavailable"}</strong><span>{stateLabel(balance.status)} · balance as of {balance.asOf ?? "unknown date"}</span></div>
        <dl><div><dt>Available</dt><dd>{balance.unit === "cashback" ? formatExact(balance.available, balance.scale, balance.unit, balance.currency) : formatExact(balance.available, balance.scale, balance.unit, balance.currency)}</dd></div><div><dt>Pending</dt><dd>{formatExact(balance.pending, balance.scale, balance.unit, balance.currency)}</dd></div><div><dt>Expiry</dt><dd>{balance.expiresOn ?? (balance.unit === "certificate" ? "Unknown · no date inferred" : "Not applicable")}</dd></div><div><dt>Membership ID</dt><dd>{maskedMembershipId(program?.membershipId ?? null)}</dd></div></dl>
        <div className="muted-small">Snapshot {balance.id} · {balance.sourceLabel ?? "No source label"}</div>
      </article>)}</div>
      {workspace.nextBalanceCursor && <button className="button" type="button" onClick={() => void loadMore("balance")} disabled={loadingMore !== null}>{loadingMore === "balance" ? "Loading…" : `Load more balances · ${workspace.balances.length} shown`}</button>}
    </section>}

    {showRedemptions && <section className="card section-card span-12" data-testid="reward-redemptions">
      <h2>Reward redemptions</h2>
      <p>Value compares owner-confirmed cash avoided with incremental fees. It is not cash income.</p>
      {redemptionPrograms.length === 0 ? <p className="empty-box">A points or miles program is required before a redemption can be valued.</p> : <details className="wallet-manual-entry">
        <summary>Record a redemption from private evidence</summary>
        <div className="wallet-manual-entry-body">
          <p>Confirmed cents per point uses comparable cash price avoided minus incremental fees, divided by units redeemed. A saved redemption does not change the balance snapshot.</p>
          <form className="wallet-form" onSubmit={createRedemption}>
        <label>Program<select name="programRef" required defaultValue=""><option value="" disabled>Select a point or mile program</option>{redemptionPrograms.map((program) => <option key={program.id} value={program.id}>{program.programName} · {program.unit}</option>)}</select></label>
        <label>Units redeemed<input name="unitsRedeemed" inputMode="decimal" autoComplete="off" required /></label>
        <label>Comparable cash price avoided in USD<input name="cashAvoided" inputMode="decimal" autoComplete="off" required /></label>
        <label>Incremental fees in USD<input name="incrementalFees" inputMode="decimal" autoComplete="off" required /></label>
        <label>Redemption date<input name="redemptionDate" type="date" required /></label>
        {sourceStateSelect}
        {sourceEvidenceInputs}
        <label className="checkbox-row"><input name="ownerConfirmedRedemption" type="checkbox" />I checked the redemption, comparable cash price, fees, and dates against this private evidence.</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving redemption…" : "Save redemption value"}</button>
          </form>
        </div>
      </details>}
      <div className="wallet-card-list">{workspace.redemptions.map(({ redemption, program }) => <article className="wallet-card-row" key={redemption.id}>
        <div className="wallet-card-title"><strong>{program?.programName ?? redemption.programName}</strong><span>{redemption.unitsRedeemed ?? "Unknown units"} {redemption.unit} redeemed · {redemption.redemptionDate} · {stateLabel(redemption.status)}</span></div>
        <dl><div><dt>Cash avoided</dt><dd>{formatUsdCents(redemption.cashAvoidedCents)}</dd></div><div><dt>Incremental fees</dt><dd>{formatUsdCents(redemption.incrementalFeesCents)}</dd></div><div><dt>Net comparison</dt><dd>{formatUsdCents(redemption.netCents)}</dd></div><div><dt>Actual cents per point</dt><dd>{redemption.valuation.status === "known" ? `${redemption.valuation.centsPerPoint}¢` : `Unknown · ${redemption.valuation.reason}`}</dd></div></dl>
        <div className="muted-small">Valuation record {redemption.id} · {redemption.sourceLabel ?? "No source label"}</div>
      </article>)}</div>
      {workspace.nextRedemptionCursor && <button className="button" type="button" onClick={() => void loadMore("redemption")} disabled={loadingMore !== null}>{loadingMore === "redemption" ? "Loading…" : `Load more redemptions · ${workspace.redemptions.length} shown`}</button>}
    </section>}

    {showTransfers && <section className="card section-card span-12" data-testid="reward-transfers">
      <h2>Prepared transfer notes</h2>
      <p>Saved notes do not submit a transfer or change balances. Partner terms require a current authorized source.</p>
      {workspace.programs.length < 2 ? <p className="empty-box">Two private programs are required before preparing a transfer note.</p> : <details className="wallet-manual-entry">
        <summary>Prepare an owner-reviewed transfer note</summary>
        <div className="wallet-manual-entry-body">
          <p>Partner ratio, minimum, fee, bonus, and arrival time remain unknown until supported by a current authorized source.</p>
          <form className="wallet-form" onSubmit={createTransfer}>
        <label>From program<select name="fromProgramRef" required defaultValue=""><option value="" disabled>Select source</option>{workspace.programs.map((program) => <option key={program.id} value={program.id}>{program.programName} · {program.unit}</option>)}</select></label>
        <label>To program<select name="toProgramRef" required defaultValue=""><option value="" disabled>Select destination</option>{workspace.programs.map((program) => <option key={program.id} value={program.id}>{program.programName} · {program.unit}</option>)}</select></label>
        <label>Source units under consideration<input name="amount" inputMode="decimal" autoComplete="off" required /></label>
        <label>Owner-reported fee in USD (optional)<input name="fee" inputMode="decimal" autoComplete="off" placeholder="Blank means fee unknown" /></label>
        <label>Owner note<input name="planNote" maxLength={300} autoComplete="off" /></label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving transfer note…" : "Save prepared transfer note"}</button>
          </form>
        </div>
      </details>}
      <div className="wallet-card-list">{workspace.transfers.map(({ transfer, fromProgram, toProgram }) => <article className="wallet-card-row" key={transfer.id}>
        <div className="wallet-card-title"><strong>{fromProgram?.programName ?? "Source unavailable"} → {toProgram?.programName ?? "Destination unavailable"}</strong><span>Prepared · not submitted · inventory only</span></div>
        <dl><div><dt>Source units</dt><dd>{formatExact(transfer.amount, transfer.scale, fromProgram?.unit ?? "points", fromProgram?.currency ?? null)}</dd></div><div><dt>Fee</dt><dd>{transfer.feeMinor === null ? "Unknown · no fee inferred" : formatUsdCents(String(transfer.feeMinor))}</dd></div><div><dt>Destination amount</dt><dd>Unknown · no partner ratio</dd></div><div><dt>Processing time</dt><dd>Unknown · no source coverage</dd></div></dl>
        <div className="muted-small">Transfer plan {transfer.id} · {transfer.planNote ?? "No owner note"}</div>
      </article>)}</div>
      {workspace.nextTransferCursor && <button className="button" type="button" onClick={() => void loadMore("transfer")} disabled={loadingMore !== null}>{loadingMore === "transfer" ? "Loading…" : `Load more transfer plans · ${workspace.transfers.length} shown`}</button>}
    </section>}

    {showEarnings && <section className="card section-card span-12" data-testid="reward-earnings">
      <h2>Purchase-linked reward earnings</h2>
      <p>Posted refunds adjust the exact earning on net spend; balance snapshots remain unchanged.</p>
      {earningPrograms.length === 0 || workspace.eligiblePurchases.length === 0 ? <p className="empty-box">A confirmed program and eligible posted purchase are required before a sourced earning can be reconciled. Unknown terms stay unknown.</p> : <details className="wallet-manual-entry">
        <summary>Reconcile an owner-reviewed purchase earning</summary>
        <div className="wallet-manual-entry-body">
          <p>Link one posted, owner-confirmed purchase to exact program terms. The entered rate and rounding rule are checked against the earning before it is saved.</p>
          <form className="wallet-form" onSubmit={createPurchaseEarning}>
        <label>Reward program<select name="programRef" required defaultValue=""><option value="" disabled>Select a confirmed program</option>{earningPrograms.map((program) => <option key={program.id} value={program.id}>{program.programName} · {program.unit}</option>)}</select></label>
        <label>Exact posted purchase<select name="originalPurchaseActivityRef" required defaultValue=""><option value="" disabled>Select a confirmed eligible purchase</option>{workspace.eligiblePurchases.map((purchase) => <option key={purchase.recordRef} value={purchase.recordRef}>{formatUsdCents(String(purchase.amountMinor))} · {purchase.date} · {purchase.recordRef}</option>)}</select></label>
        <label>Units earned<input name="unitsEarned" inputMode="decimal" autoComplete="off" required /></label>
        <label>Earned subunits per rate period<input name="rateNumeratorSubunits" inputMode="numeric" autoComplete="off" required /></label>
        <label>Rate period in purchase minor units<input name="rateDenominatorMinor" type="number" min="1" step="1" required placeholder="For example, 100 minor units = USD 1.00" /></label>
        <label>Program rounding rule<select name="roundingMode" defaultValue="floor"><option value="floor">Floor</option><option value="half_up">Half up</option></select></label>
        {sourceEvidenceInputs}
        <label className="checkbox-row"><input name="ownerConfirmedTerms" type="checkbox" />I confirmed this exact earning rate, rounding rule, purchase, and earned units from the cited private evidence.</label>
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving exact earning…" : "Save linked purchase earning"}</button>
          </form>
        </div>
      </details>}
      <div className="wallet-card-list">{workspace.earnings.map(({ earning, program }) => <article className="wallet-card-row" key={earning.id}>
        <div className="wallet-card-title"><strong>{program?.programName ?? earning.programName}</strong><span>{earning.unitsEarned} {earning.unit} · exact purchase earning</span></div>
        <dl><div><dt>Purchase</dt><dd>{formatUsdCents(String(earning.purchaseAmountMinor))} · {earning.originalPurchaseActivityRef}</dd></div><div><dt>Exact rate</dt><dd>{earning.rateNumeratorSubunits} subunits / {earning.rateDenominatorMinor} minor units · {earning.roundingMode}</dd></div><div><dt>Terms source</dt><dd>{earning.sourceLabel} · {earning.sourceAsOf}</dd></div></dl>
        <div className="muted-small">Private earning record {earning.id}</div>
      </article>)}</div>
      <div className="wallet-card-list">{workspace.purchaseRefundAdjustments.map(({ adjustment, program }) => <article className="wallet-card-row" key={adjustment.id}>
        <div className="wallet-card-title"><strong>{program?.programName ?? adjustment.programName}</strong><span>{adjustment.status === "confirmed" ? `Refund adjustment · ${adjustment.adjustmentUnits} ${adjustment.unit}` : "Refund adjustment · unknown"}</span></div>
        <dl><div><dt>Purchase</dt><dd>{adjustment.originalPurchaseActivityRef}</dd></div><div><dt>Posted refund</dt><dd>{adjustment.postedRefundMinor === null ? "Unknown" : formatUsdCents(String(adjustment.postedRefundMinor))}</dd></div><div><dt>Net spend</dt><dd>{adjustment.netSpendMinor === null ? "Unknown" : formatUsdCents(String(adjustment.netSpendMinor))}</dd></div><div><dt>Reason</dt><dd>{adjustment.reason ?? "Exact owner-confirmed terms and clean evidence available"}</dd></div></dl>
        <div className="muted-small">Balance snapshot unchanged · private adjustment {adjustment.id}</div>
      </article>)}</div>
    </section>}

    {!loading && !hasAnyRecords && <p className="muted-small span-12" data-testid="reward-dependent-prerequisites">Save a program to unlock balances, redemptions, transfers, and purchase-linked earnings.</p>}

    {hasAnyRecords && <div className="status-line span-12"><span className="status-mark" aria-hidden="true" /><span>Records are encrypted and private. Family pooling, transfer terms, catalog completeness, automatic earnings, and current issuer/partner values are not inferred.</span></div>}
    {message && <p className="form-message span-12" role="status">{message}</p>}
  </div>;
}
