"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Member = { membershipId: string; name: string; role: "owner" | "administrator" | "member" | "read_only"; joinedAt: string | null };
type Invitation = { inviteId: string; intendedEmail: string | null; role: string; createdAt: string; expiresAt: string; acceptedAt: string | null; revokedAt: string | null };
type Household = { householdId: string; displayName: string; timezone: string; locale: string };
type RecordGrant = { grantId: string; membershipId: string; memberName: string; permission: "read_summary" | "read_full" | "write"; grantedAt: string };
type OwnedRecord = { entityRef: string; moduleId: string; entityType: string; shareScope: string; hasApprovedSummary: boolean; version: number; grants: RecordGrant[] };
type HouseholdView = { household: Household; role: Member["role"]; currentMembershipId: string; members: Member[]; invitations: Invitation[]; recordShares: OwnedRecord[] };
type OneTimeInvitation = { inviteId: string; token: string; expiresAt: string; intendedEmail: string; role: string };

function formatDate(value: string | null, timezone: string) {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "Unknown";
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(date); }
  catch { return date.toLocaleString(); }
}

function errorText(code: string) {
  const messages: Record<string, string> = {
    authentication_required: "Sign in again to manage this household.",
    household_selection_required: "Choose the household you want to manage.",
    role_not_permitted: "Your household role cannot perform that action.",
    invalid_invitation: "Enter a valid email address and member role.",
    invitation_unavailable: "An active invitation already exists or the invitation could not be created.",
    invitation_not_found: "That invitation is no longer active.",
    member_not_found: "That member is no longer active in this household.",
    transfer_required: "Choose an active writable member to receive open actions before removing this member.",
    invalid_transfer_member: "Choose an active member who can receive household actions.",
    same_origin_required: "The request was rejected because its origin was not this private application.",
    grant_unavailable: "This record scope could not be granted. Check for an existing active grant and try again.",
  };
  return messages[code] ?? "The household request could not be completed.";
}

export function HouseholdWorkspace() {
  const [view, setView] = useState<HouseholdView | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [issued, setIssued] = useState<OneTimeInvitation | null>(null);
  const [transferByMember, setTransferByMember] = useState<Record<string, string>>({});
  const [shareMemberByRecord, setShareMemberByRecord] = useState<Record<string, string>>({});
  const [sharePermissionByRecord, setSharePermissionByRecord] = useState<Record<string, RecordGrant["permission"]>>({});
  const [shareSummaryLabelByRecord, setShareSummaryLabelByRecord] = useState<Record<string, string>>({});
  const [shareConfirmedByRecord, setShareConfirmedByRecord] = useState<Record<string, boolean>>({});

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/household", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "household_unavailable");
      setView(body as HouseholdView);
    } catch (error) { setMessage(errorText(error instanceof Error ? error.message : "household_unavailable")); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending("invite");
    setMessage("");
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      const response = await fetch("/api/v1/household/invites", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: values.email, role: values.role }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "invitation_unavailable");
      setIssued({ ...body.invitation, intendedEmail: body.intendedEmail, role: body.role });
      setMessage("Invitation created. Its code is shown once; share it with the intended household member through a private channel.");
      form.reset();
      await refresh();
    } catch (error) { setMessage(errorText(error instanceof Error ? error.message : "invitation_unavailable")); }
    finally { setPending(""); }
  }

  async function postAction(path: string, body?: Record<string, string>) {
    setPending(path);
    setMessage("");
    try {
      const response = await fetch(path, {
        method: "POST", credentials: "same-origin",
        ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? "household_unavailable");
      setMessage("Household changes saved and access checks refreshed.");
      if (path.endsWith("/revoke")) setIssued(null);
      await refresh();
    } catch (error) { setMessage(errorText(error instanceof Error ? error.message : "household_unavailable")); }
    finally { setPending(""); }
  }

  async function copyInvitation() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setMessage("Invitation code copied. Share it only with the intended email address.");
    } catch { setMessage("Clipboard access is unavailable. Select the one-time code below and share it privately."); }
  }

  async function grantRecord(record: OwnedRecord) {
    const membershipId = shareMemberByRecord[record.entityRef];
    const permission = sharePermissionByRecord[record.entityRef] ?? "read_summary";
    const summaryLabel = shareSummaryLabelByRecord[record.entityRef]?.trim();
    if (!membershipId || !shareConfirmedByRecord[record.entityRef] || (permission === "read_summary" && !summaryLabel)) return;
    setPending(`grant:${record.entityRef}`);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/household/records/${encodeURIComponent(record.entityRef)}/grants`, {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ membershipId, permission, confirmed: true, ...(permission === "read_summary" ? { summary: { label: summaryLabel } } : {}) }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "grant_unavailable");
      setMessage("The selected member now has the confirmed record scope. The grant is auditable and can be revoked here.");
      setShareConfirmedByRecord((current) => ({ ...current, [record.entityRef]: false }));
      await refresh();
    } catch (error) { setMessage(errorText(error instanceof Error ? error.message : "grant_unavailable")); }
    finally { setPending(""); }
  }

  if (loading) return <section className="card section-card"><p role="status">Loading household access…</p></section>;
  if (!view) return <section className="card section-card"><h2>Household access unavailable</h2><p role="status">{message || "Sign in and choose an active household to continue."}</p><button className="button" type="button" onClick={() => void refresh()}>Retry</button></section>;
  const canInvite = view.role === "owner" || view.role === "administrator";
  const owner = view.role === "owner";
  const canShareOwnedRecords = view.role !== "read_only";
  const transferTargets = view.members.filter((member) => member.role !== "read_only");
  const shareTargets = view.members.filter((member) => member.membershipId !== view.currentMembershipId);

  return <div className="grid household-workspace">
    <section className="card section-card">
      <div className="section-heading"><div><h2>{view.household.displayName}</h2><p>Private household · {view.role.replace("_", " ")}</p></div><button className="button" type="button" disabled={Boolean(pending)} onClick={() => void refresh()}>Refresh</button></div>
      <dl className="household-facts"><div><dt>Household time zone</dt><dd>{view.household.timezone}</dd></div><div><dt>Locale</dt><dd>{view.household.locale}</dd></div><div><dt>Active members</dt><dd>{view.members.length}</dd></div></dl>
      <div className="callout"><span aria-hidden="true">i</span><span>Each member signs in with an independent Family OS account. Wallet and purchase records stay private until their owner grants a member a specific scope. Imported files remain private.</span></div>
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>not connected</strong>. Household identity does not authorize a bank, retailer, or mailbox source.</span></div>
    </section>

    <section className="card section-card">
      <h2>Members and access roles</h2>
      <p>Invitation roles, session revocation, and access checks are enforced on the server for this selected household.</p>
      <div className="household-member-list">{view.members.map((member) => <article className="household-member" key={member.membershipId}>
        <div><strong>{member.name}</strong><div className="muted-small">{member.role.replace("_", " ")} · joined {formatDate(member.joinedAt, view.household.timezone)}</div></div>
        {owner && member.role !== "owner" && <div className="member-revoke">
          <label>Transfer open actions to<select aria-label={`Transfer actions from ${member.name}`} value={transferByMember[member.membershipId] ?? ""} onChange={(event) => setTransferByMember((current) => ({ ...current, [member.membershipId]: event.target.value }))}>
            <option value="">Choose only if needed</option>{transferTargets.filter((target) => target.membershipId !== member.membershipId).map((target) => <option key={target.membershipId} value={target.membershipId}>{target.name}</option>)}
          </select></label>
          <button className="button" type="button" disabled={Boolean(pending)} onClick={() => void postAction(`/api/v1/household/members/${encodeURIComponent(member.membershipId)}/revoke`, transferByMember[member.membershipId] ? { transferToMembershipId: transferByMember[member.membershipId] } : {})}>Remove member</button>
        </div>}
      </article>)}</div>
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Removing a member revokes their sessions and grants. Open actions require an owner-selected writable recipient.</span></div>
    </section>

    {canShareOwnedRecords && <section className="card section-card">
      <h2>Private record sharing</h2>
      <p>Only your own wallet and purchase records appear here. Each grant needs your explicit confirmation and is rechecked on every request.</p>
      {view.recordShares.length === 0 ? <p className="empty-copy">You have no shareable wallet or purchase records in this household.</p> : <div className="household-member-list">{view.recordShares.map((record) => <article className="record-share-card" key={record.entityRef}>
        <div className="record-share-heading"><div><strong>{record.moduleId} · {record.entityType.replaceAll("_", " ")}</strong><div className="muted-small">Private by default · version {record.version} · reference <code>{record.entityRef}</code></div></div></div>
        {record.grants.length === 0 ? <p className="muted-small">No active member grants.</p> : <ul className="grant-list">{record.grants.map((grant) => <li key={grant.grantId}><span><strong>{grant.memberName}</strong> · {grant.permission.replaceAll("_", " ")} · granted {formatDate(grant.grantedAt, view.household.timezone)}</span><button className="button" type="button" disabled={Boolean(pending)} onClick={() => void postAction(`/api/v1/household/records/${encodeURIComponent(record.entityRef)}/grants/${encodeURIComponent(grant.grantId)}/revoke`)}>Revoke access</button></li>)}</ul>}
        {shareTargets.length > 0 && <div className="record-share-controls">
          <label>Member<select aria-label={`Member for ${record.entityType} sharing`} value={shareMemberByRecord[record.entityRef] ?? ""} onChange={(event) => setShareMemberByRecord((current) => ({ ...current, [record.entityRef]: event.target.value }))}>
            <option value="">Choose a member</option>{shareTargets.map((member) => <option key={member.membershipId} value={member.membershipId}>{member.name} · {member.role.replace("_", " ")}</option>)}
          </select></label>
          <label>Permission<select aria-label={`Permission for ${record.entityType} sharing`} value={sharePermissionByRecord[record.entityRef] ?? "read_summary"} onChange={(event) => setSharePermissionByRecord((current) => ({ ...current, [record.entityRef]: event.target.value as RecordGrant["permission"] }))}>
            <option value="read_summary">Read owner-approved summary</option><option value="read_full">Read full record</option><option value="write">Read and update record</option>
          </select></label>
          {(sharePermissionByRecord[record.entityRef] ?? "read_summary") === "read_summary" && <label className="approved-summary-label">Approved summary label<input aria-label={`Approved summary label for ${record.entityType}`} value={shareSummaryLabelByRecord[record.entityRef] ?? ""} maxLength={80} autoComplete="off" placeholder="Example: travel card" onChange={(event) => setShareSummaryLabelByRecord((current) => ({ ...current, [record.entityRef]: event.target.value }))} /><span className="muted-small">Only this label is visible under the grant. The owner can change the fields or revoke access here.</span></label>}
          <label className="share-consent"><input type="checkbox" checked={Boolean(shareConfirmedByRecord[record.entityRef])} onChange={(event) => setShareConfirmedByRecord((current) => ({ ...current, [record.entityRef]: event.target.checked }))} /> I authorize this scope for the selected member.</label>
          <button className="button button-primary" type="button" disabled={Boolean(pending) || !shareMemberByRecord[record.entityRef] || !shareConfirmedByRecord[record.entityRef] || ((sharePermissionByRecord[record.entityRef] ?? "read_summary") === "read_summary" && !shareSummaryLabelByRecord[record.entityRef]?.trim())} onClick={() => void grantRecord(record)}>{pending === `grant:${record.entityRef}` ? "Saving scope…" : "Grant selected scope"}</button>
        </div>}
      </article>)}</div>}
      <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source files, credentials, QR codes, and labels are never granted by this screen. Removing a grant invalidates the recipient's future reads.</span></div>
    </section>}

    {canInvite && <section className="card section-card">
      <h2>Invite a household member</h2>
      <p>The invitation is bound to an email address, expires after seven days, and can be accepted once.</p>
      <form className="workspace-form household-invite-form" onSubmit={createInvite}>
        <label htmlFor="invite-email">Intended email</label><input id="invite-email" name="email" type="email" autoComplete="off" maxLength={254} required />
        <label htmlFor="invite-role">Role</label><select id="invite-role" name="role" defaultValue="member"><option value="member">Member</option><option value="read_only">Read only</option>{owner && <option value="administrator">Administrator</option>}</select>
        <button className="button button-primary" type="submit" disabled={Boolean(pending)}>{pending === "invite" ? "Creating invitation…" : "Create one-time invitation"}</button>
      </form>
      {issued && <div className="invitation-code" aria-label="One-time invitation code">
        <div><strong>Share this code once</strong><p>It is not shown again after you leave or refresh this page.</p></div>
        <code>{issued.token}</code>
        <p className="muted-small">For {issued.intendedEmail} · {issued.role.replace("_", " ")} · expires {formatDate(issued.expiresAt, view.household.timezone)}</p>
        <div className="button-row"><button className="button button-primary" type="button" onClick={() => void copyInvitation()}>Copy invitation code</button><button className="button" type="button" onClick={() => setIssued(null)}>Hide code</button></div>
      </div>}
      <h3 className="household-subheading">Invitation status</h3>
      {view.invitations.length === 0 ? <p className="empty-copy">No invitation history is available to this role.</p> : <div className="household-member-list">{view.invitations.map((invite) => {
        const expired = !invite.acceptedAt && !invite.revokedAt && Date.parse(invite.expiresAt) <= Date.now();
        const status = invite.acceptedAt ? "Accepted" : invite.revokedAt ? "Revoked" : expired ? "Expired" : "Awaiting response";
        return <article className="household-member" key={invite.inviteId}>
          <div><strong>{invite.intendedEmail ?? "Intended account"}</strong><div className="muted-small">{invite.role.replace("_", " ")} · {status} · expires {formatDate(invite.expiresAt, view.household.timezone)}</div></div>
          {!invite.acceptedAt && !invite.revokedAt && <button className="button" type="button" disabled={Boolean(pending)} onClick={() => void postAction(`/api/v1/household/invites/${encodeURIComponent(invite.inviteId)}/revoke`)}>Revoke invite</button>}
        </article>;
      })}</div>}
    </section>}

    {message && <p className="form-message household-message" role="status" aria-live="polite">{message}</p>}
  </div>;
}
