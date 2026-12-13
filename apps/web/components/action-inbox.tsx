"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./action-center.module.css";

type Deadline = { dateKind: "local_date" | "instant" | "unknown"; localDate: string | null; instantUtc: string | null; timezone: string | null; status: string };
type ReturnDecisionReminder = { sourceDate: string; bufferDays: number };
type Action = {
  actionId: string; version: number; title: string; state: string; priority: number;
  ownerId: string; assigneeUserId: string | null; assigneeName: string | null; eventType: string;
  sourceRef: string | null; purchaseItemRef?: string; workflowHref?: string; workflowLabel?: string;
  deadline: Deadline; timingApplicable?: boolean; returnDecisionReminder?: ReturnDecisionReminder; canDelegate: boolean;
  canAcknowledge: boolean; canDefer: boolean; canComplete: boolean;
};
type Member = { userId: string; name: string; role: string };

function readableDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date)
    : value;
}

function dateLabel(deadline: Deadline, reminder?: ReturnDecisionReminder) {
  if (deadline.dateKind === "unknown" || (!deadline.localDate && !deadline.instantUtc)) return "Timing unknown — verify the source";
  const value = deadline.dateKind === "local_date" ? deadline.localDate : deadline.instantUtc;
  if (reminder && deadline.dateKind === "local_date") return `Owner reminder ${value} · ${reminder.bufferDays} days before source return date ${reminder.sourceDate}`;
  return `${value}${deadline.status === "confirmed" ? " · source confirmed" : ` · ${deadline.status}`}`;
}

function ActionTiming({ eventType, deadline, reminder }: { eventType: string; deadline: Deadline; reminder?: ReturnDecisionReminder }) {
  if (eventType === "refund_reversal") return <p className={styles.timing}>Refund reversal · no deadline inferred</p>;
  if (reminder && deadline.dateKind === "local_date" && deadline.localDate) {
    const due = readableDate(deadline.localDate);
    const source = readableDate(reminder.sourceDate);
    const bufferLabel = `${reminder.bufferDays}-day decision buffer`;
    return <p className={styles.timing} aria-label={`Decide by ${due}. Source return date ${source}. ${bufferLabel}.`}>
      <strong>Decide by <time dateTime={deadline.localDate}>{due}</time></strong>
      <span>Source return date <time dateTime={reminder.sourceDate}>{source}</time><span aria-hidden="true"> · </span>{bufferLabel}</span>
    </p>;
  }
  return <p className={styles.timing}>{dateLabel(deadline, reminder)}</p>;
}

export function ActionInbox() {
  const [actions, setActions] = useState<Action[]>([]);
  const [delegateMembers, setDelegateMembers] = useState<Member[]>([]);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [assigneeById, setAssigneeById] = useState<Record<string, string>>({});
  const [confirmedById, setConfirmedById] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const showRefresh = !loading && !loadError && (actions.length > 0 || message.length > 0);

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/v1/actions", { cache: "no-store", credentials: "same-origin" });
      const result = await response.json();
      if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to view household actions." : "Actions are temporarily unavailable.");
      setActions(Array.isArray(result.actions) ? result.actions : []);
      setDelegateMembers(Array.isArray(result.delegateMembers) ? result.delegateMembers : []);
      setMessage(result.projectionPending ? "Some action changes are still being projected. Refresh to see the latest state." : "");
    } catch (error) {
      setActions([]);
      setLoadError(error instanceof Error ? error.message : "Actions are temporarily unavailable.");
      setMessage("");
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, []);

  async function apply(action: Action, command: string, extra: Record<string, unknown> = {}) {
    setPendingId(action.actionId);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/actions/${encodeURIComponent(action.actionId)}/transition`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: action.version, clientActionId: crypto.randomUUID(), command, ...extra }),
      });
      if (response.status === 409) {
        setMessage("This action changed elsewhere. The latest state has been loaded.");
        await load();
        return;
      }
      if (!response.ok) {
        setMessage(response.status === 404 ? "This action is no longer available to your account." : "The action could not be updated.");
        await load();
        return;
      }
      await load();
    } catch {
      setMessage("The action could not be updated. Check the current state and try again.");
    } finally { setPendingId(null); }
  }

  return <section className={styles.inbox} aria-labelledby="actions-title" aria-busy={loading}>
    <div className="section-heading">
      <div><h2 id="actions-title">Needs attention</h2>{actions.length > 0 && !loadError && <p className="panel-copy">Review evidence or choose the next step.</p>}</div>
      {showRefresh && <button className="button" type="button" onClick={() => void load()}>Refresh</button>}
    </div>
    {message && <p className={styles.notice} role="status">{message}</p>}
    {loading ? <p className={styles.empty} role="status">Loading actions…</p> : loadError ? <div className={styles.loadError} role="alert">
      <p>{loadError}</p><button className="button" type="button" onClick={() => void load()}>Try again</button>
    </div> : actions.length === 0 ? <div className={styles.emptyState} data-testid="actions-empty-state">
      <p>No open actions right now. Connect a source to surface supported work automatically.</p>
      <div className={styles.emptyActions}><Link className="button button-primary" href="/integrations">Connect a source</Link><Link href="/inbox">Import a file</Link></div>
    </div> :
      <ol className={styles.list} aria-label="Open household actions">
        {actions.map((action) => <li className={styles.action} key={action.actionId}>
          <div className={styles.actionHeader}>
            <div><h3>{action.title}</h3><p className={styles.meta}>{action.state.replaceAll("_", " ")}{action.ownerId === action.assigneeUserId ? " · Yours" : action.assigneeName ? ` · ${action.assigneeName}` : " · Unassigned"}</p></div>
          </div>
          {action.timingApplicable !== false && <ActionTiming eventType={action.eventType} deadline={action.deadline} reminder={action.returnDecisionReminder} />}
          <div className={styles.controls}>
            {action.workflowHref && <a className="button button-primary" href={action.workflowHref}>{action.workflowLabel ?? "Review"}</a>}
            {!action.workflowHref && action.purchaseItemRef && <a className="button button-primary" href={`/orders?itemRef=${encodeURIComponent(action.purchaseItemRef)}`}>Review item</a>}
            {action.canAcknowledge && <button className={action.workflowHref || action.purchaseItemRef ? "button" : "button button-primary"} type="button" onClick={() => void apply(action, "accept")} disabled={pendingId === action.actionId}>Acknowledge</button>}
          </div>
          {(action.canDefer || action.canComplete || action.canDelegate) && <details className={styles.moreActions}>
            <summary>More actions</summary>
            <div className={styles.moreActionsBody}>
              {action.canDefer && <>
              <label className={styles.inlineField}>Defer reason
                <select value={reasonById[action.actionId] ?? "needs_review"} onChange={(event) => setReasonById((current) => ({ ...current, [action.actionId]: event.target.value }))}>
                  <option value="waiting_for_evidence">Waiting for evidence</option>
                  <option value="owner_scheduled">Scheduled by owner</option>
                  <option value="availability">Availability</option>
                  <option value="needs_review">Needs review</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <button className="button" type="button" onClick={() => void apply(action, "defer", { reasonCode: reasonById[action.actionId] ?? "needs_review" })} disabled={pendingId === action.actionId}>Defer</button>
            </>}
            {action.canComplete && <button className="button" type="button" onClick={() => void apply(action, "complete")} disabled={pendingId === action.actionId}>Mark done (human assertion)</button>}
              {action.canDelegate && <div className={styles.delegate}>
            <label className={styles.inlineField}>Assign to
              <select value={assigneeById[action.actionId] ?? ""} onChange={(event) => setAssigneeById((current) => ({ ...current, [action.actionId]: event.target.value }))}>
                <option value="">Choose a household member</option>
                {delegateMembers.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
              </select>
            </label>
            <label className={styles.shareConfirm}><input type="checkbox" checked={confirmedById[action.actionId] ?? false} onChange={(event) => setConfirmedById((current) => ({ ...current, [action.actionId]: event.target.checked }))} /> Share this task’s metadata with the assignee</label>
            <button className="button" type="button" disabled={pendingId === action.actionId || !assigneeById[action.actionId] || !confirmedById[action.actionId]} onClick={() => void apply(action, "delegate", { assigneeUserId: assigneeById[action.actionId], confirmedShareTask: true })}>Delegate</button>
              </div>}
            </div>
          </details>}
        </li>)}
      </ol>}
    {actions.length > 0 && !loadError && <p className="status-line"><span className="status-mark" aria-hidden="true" /><span>Private until a task is shared. No merchant or bank action is submitted.</span></p>}
  </section>;
}
