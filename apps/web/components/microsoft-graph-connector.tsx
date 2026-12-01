"use client";

import { useCallback, useEffect, useState } from "react";
import styles from "./microsoft-graph-connector.module.css";

type Connector = {
  connectorId: string;
  sourceAccountId: string;
  status: string;
  lastPollAt: string | null;
  lastSuccessfulReadAt: string | null;
  coverage: "unknown";
  providerRevocationStatus: string;
  automaticPurchaseReviews: boolean;
  automaticEventObservations: boolean;
  amazonAccountMapping: { mappingRef: string; amazonAccountLabel: string; state: string; createdAt: string } | null;
  recentEventObservations: Array<{
    importBatchId: string;
    candidateKind: "amazon_message_event_candidate" | "carrier_return_receipt_candidate";
    state: string;
    detailCode: string | null;
    correlationState: string;
    returnPackageCorrelationState: string;
    sourceTrust: "unverified";
    coverage: "unknown";
    canonicalEffects: 0;
    updatedAt: string;
  }>;
  sourceLabel: string;
};

type Snapshot = {
  configured: boolean;
  requestedScope: string;
  connectors: Connector[];
  coverage: "unknown";
};

const DISCLOSURE = "microsoft-graph-mail-read-v2";
const defaultRules: string[] = [];

function formatInstant(value: string | null) {
  if (!value) return "No successful read yet";
  const instant = new Date(value);
  return Number.isFinite(instant.valueOf()) ? `Last inbox read ${instant.toLocaleString()}` : "Read time unavailable";
}

function responseMessage(code: string) {
  const safe: Record<string, string> = {
    microsoft_oauth_not_configured: "Outlook sign-in is not configured on this private installation.",
    outlook_mailbox_already_connected: "This Outlook account is already connected in your private household space.",
    microsoft_reauthorization_required: "Microsoft needs the account holder to reconnect this mailbox.",
    outlook_owner_confirmation_required: "Only an account holder can authorize this source.",
    outlook_event_observation_consent_required: "Reconnect with lifecycle evidence consent before adding an Amazon account label.",
    outlook_source_busy: "Outlook is being checked now. Try again after the current read finishes.",
  };
  return safe[code] ?? "Outlook could not be updated. Try again, or review the connection status.";
}

export function MicrosoftGraphConnector() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [rules, setRules] = useState<string[]>(defaultRules);
  const [newRule, setNewRule] = useState("");
  const [automatic, setAutomatic] = useState(false);
  const [automaticEvents, setAutomaticEvents] = useState(false);
  const [accountLabels, setAccountLabels] = useState<Record<string, string>>({});
  const [mappingBusyId, setMappingBusyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const activeConnectors = snapshot?.connectors.filter((connector) => ["connected", "pending", "reauthorization_required"].includes(connector.status)) ?? [];

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/connectors/microsoft-graph", { credentials: "same-origin", cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "outlook_connector_unavailable");
      setSnapshot(body as Snapshot);
      setError("");
    } catch (cause) {
      setError(responseMessage(cause instanceof Error ? cause.message : "outlook_connector_unavailable"));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const query = new URLSearchParams(window.location.search);
    const outcome = query.get("outlook");
    if (outcome === "connected") setNotice("Outlook connected. The private worker will begin checking Inbox updates shortly.");
    else if (outcome === "duplicate-mailbox") setNotice("That Outlook account is already connected.");
    else if (outcome === "not-connected") setNotice("Microsoft sign-in was cancelled. No mailbox was connected.");
    else if (outcome === "unavailable") setError("Outlook sign-in did not complete. Your mailbox was not connected.");
  }, [refresh]);

  const connect = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/connectors/microsoft-graph", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmed: true, disclosureVersion: DISCLOSURE, senderRules: rules, automaticPurchaseReviews: automatic, automaticEventObservations: automaticEvents }),
      });
      const body = await response.json();
      if (!response.ok || typeof body?.authorizationUrl !== "string") throw new Error(typeof body?.error === "string" ? body.error : "outlook_connector_unavailable");
      window.location.assign(body.authorizationUrl);
    } catch (cause) {
      setError(responseMessage(cause instanceof Error ? cause.message : "outlook_connector_unavailable"));
      setBusy(false);
    }
  };

  const saveAccountLabel = async (connector: Connector) => {
    const label = (accountLabels[connector.connectorId] ?? connector.amazonAccountMapping?.amazonAccountLabel ?? "").trim();
    if (!label) { setError("Enter a short label for this Outlook mailbox’s Amazon account."); return; }
    if (!window.confirm(`Use “${label}” as this mailbox’s Amazon account label? The same label on another authorized mailbox lets Family OS link exact order references across them. This is your assertion; Amazon identity is not verified.`)) return;
    setMappingBusyId(connector.connectorId); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/connectors/microsoft-graph/amazon-account", {
        method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectorId: connector.connectorId, confirmed: true, accountLabel: label }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "outlook_connector_unavailable");
      setNotice("Amazon account label saved. Exact event links remain unverified.");
      await refresh();
    } catch (cause) {
      setError(responseMessage(cause instanceof Error ? cause.message : "outlook_connector_unavailable"));
    } finally { setMappingBusyId(null); }
  };

  const removeAccountLabel = async (connector: Connector) => {
    if (!window.confirm("Remove this Amazon account label? Possible event links will be detached; retained source evidence remains private.")) return;
    setMappingBusyId(connector.connectorId); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/connectors/microsoft-graph/amazon-account", {
        method: "DELETE", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectorId: connector.connectorId, confirmed: true }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "outlook_connector_unavailable");
      setNotice("Amazon account label removed. Event links were detached.");
      await refresh();
    } catch (cause) {
      setError(responseMessage(cause instanceof Error ? cause.message : "outlook_connector_unavailable"));
    } finally { setMappingBusyId(null); }
  };

  const addRule = () => {
    const candidate = newRule.trim().toLowerCase();
    if (!candidate || candidate.length > 320 || rules.some((rule) => rule.toLowerCase() === candidate)) return;
    setRules((current) => [...current, candidate]);
    setNewRule("");
  };

  const disconnect = async (connectorId: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/v1/connectors/microsoft-graph", {
        method: "DELETE", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ connectorId, confirmed: true }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "outlook_connector_unavailable");
      setNotice(body.providerConsentRemoval === "not_granted"
        ? "The pending sign-in was canceled. No mailbox was connected."
        : "Local access stopped and stored OAuth tokens were erased. Remove Family OS from Microsoft account permissions to revoke provider consent too.");
      await refresh();
    } catch (cause) {
      setError(responseMessage(cause instanceof Error ? cause.message : "outlook_connector_unavailable"));
    } finally { setBusy(false); }
  };

  return <section className={styles.workspace} aria-labelledby="outlook-title" id="outlook-connector" data-testid="outlook-connector">
    <header className={styles.header}>
      <div>
        <p className={styles.kicker}>Purchase source</p>
        <h2 id="outlook-title">Outlook Inbox</h2>
        <p className={styles.intro}>Read order emails as they arrive. Parsed orders stay unverified until a household owner reviews them.</p>
      </div>
      {activeConnectors.some((connector) => connector.status === "connected") && <span className={styles.liveState}><i aria-hidden="true" /> Connected</span>}
    </header>

    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}

    {activeConnectors.map((connector) => <div className={styles.connected} key={connector.connectorId}>
      <div className={styles.connectedMain}>
        <span className={styles.connectedMark} aria-hidden="true" />
        <div><strong>{connector.status === "pending" ? "Authorization pending" : connector.status === "reauthorization_required" ? "Reconnect required" : connector.sourceLabel}</strong>
          <p>{connector.status === "pending" ? "Finish Microsoft sign-in in the tab you opened, or cancel this request." : connector.status === "reauthorization_required" ? "Microsoft requires the account holder to authorize this mailbox again." : `${formatInstant(connector.lastSuccessfulReadAt)} · Coverage unknown`}</p>
        </div>
      </div>
      <div className={styles.connectedMeta}>
          {connector.status === "connected" && <span>{connector.automaticPurchaseReviews ? "Order review on" : "Order review off"} · {connector.automaticEventObservations ? "Event evidence on" : "Event evidence off"}</span>}
        <button className="button" type="button" disabled={busy} onClick={() => void disconnect(connector.connectorId)}>{connector.status === "pending" ? "Cancel" : connector.status === "connected" ? "Disconnect" : "Clear connection"}</button>
      </div>
    </div>)}

    {activeConnectors.filter((connector) => connector.status === "connected").map((connector) => <div className={styles.eventSection} key={`${connector.connectorId}-events`}>
      <div className={styles.eventHeading}><strong>Lifecycle evidence</strong><span>{connector.automaticEventObservations ? "Automatic capture on" : "Off"}</span></div>
      <p className={styles.eventDisclosure}>Order updates and explicit carrier drop-off receipts are retained as encrypted email evidence after a clean scan. Exact links stay unverified; Family OS does not change purchase, return, eligibility, or refund state. Source coverage remains unknown.</p>
      {connector.automaticEventObservations && <div className={styles.mapping}>
        <label htmlFor={`outlook-amazon-label-${connector.connectorId}`}>Amazon account label</label>
        <div className={styles.ruleEditor}>
          <input id={`outlook-amazon-label-${connector.connectorId}`} maxLength={80} autoComplete="off"
            value={accountLabels[connector.connectorId] ?? connector.amazonAccountMapping?.amazonAccountLabel ?? ""}
            onChange={(event) => setAccountLabels((current) => ({ ...current, [connector.connectorId]: event.currentTarget.value }))}
            placeholder="One Amazon account only" />
          <button className="button" type="button" disabled={mappingBusyId === connector.connectorId || busy}
            onClick={() => void saveAccountLabel(connector)}>{mappingBusyId === connector.connectorId ? "Saving…" : connector.amazonAccountMapping?.state === "active" ? "Update label" : "Save label"}</button>
          {connector.amazonAccountMapping?.state === "active" && <button className="button" type="button" disabled={mappingBusyId === connector.connectorId || busy}
            onClick={() => void removeAccountLabel(connector)}>Remove</button>}
        </div>
        <small>{connector.amazonAccountMapping?.state === "active" ? `Owner asserted · ${connector.amazonAccountMapping.amazonAccountLabel} · reuse only for the same Amazon account` : "Reuse a label across mailboxes only for the same Amazon account; shared inboxes stay unmapped."}</small>
      </div>}
      {connector.recentEventObservations.length > 0 && <ul className={styles.eventList} aria-label="Recent Outlook event evidence">
        {connector.recentEventObservations.map((item) => <li key={item.importBatchId}>
          <span><strong>{item.candidateKind === "carrier_return_receipt_candidate" ? "Carrier return receipt" : "Order lifecycle update"}</strong><small>{item.state === "captured_unverified" ? "Retained · unverified" : item.state === "blocked" ? `Not retained · ${item.detailCode ?? "scan blocked"}` : "Paused"}</small></span>
          <span><strong>{item.correlationState.replaceAll("_", " ")}</strong><small>{item.candidateKind === "carrier_return_receipt_candidate" ? item.returnPackageCorrelationState.replaceAll("_", " ") : "Package link not applicable"} · effects off · coverage unknown</small></span>
        </li>)}
      </ul>}
      {connector.automaticEventObservations && connector.recentEventObservations.length === 0 && <p className={styles.eventEmpty}>No supported lifecycle messages captured yet.</p>}
    </div>)}

    {!activeConnectors.some((connector) => connector.status === "connected" || connector.status === "pending") && <div className={styles.setup} data-testid="outlook-setup">
      <div className={styles.permission}>
        <span className={styles.scope}>Mail.Read</span>
        <p>Microsoft grants read access to the mailbox. The first sync checks existing Inbox messages, then follows updates. Family OS inspects sender and time metadata across Inbox to filter; it opens MIME only for matching rules. It never sends or changes mail.</p>
      </div>
      <label className={styles.fieldLabel} htmlFor="outlook-sender-rule">Allowed sender domains or email addresses</label>
      <div className={styles.ruleEditor}>
        <input id="outlook-sender-rule" value={newRule} onChange={(event) => setNewRule(event.target.value)} maxLength={320}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addRule(); } }}
          spellCheck={false} autoComplete="off" placeholder="amazon.com or orders@example.com" aria-describedby="outlook-sender-hint" />
        <button className="button" type="button" disabled={!newRule.trim() || rules.length >= 32} onClick={addRule}>Add</button>
      </div>
      {rules.length > 0 && <ul className={styles.ruleList} aria-label="Allowed sender rules">
        {rules.map((rule) => <li className={styles.ruleChip} key={rule}><span>{rule}</span>
          <button type="button" aria-label={`Remove ${rule}`} onClick={() => setRules((current) => current.filter((value) => value !== rule))}>×</button>
        </li>)}
      </ul>}
      <p className={styles.hint} id="outlook-sender-hint">Add only verified merchant sender domains used by your order emails.</p>
      <label className={styles.consent}>
        <input type="checkbox" checked={automatic} onChange={(event) => setAutomatic(event.target.checked)} />
        <span><strong>Create purchase reviews automatically</strong><small>Order facts remain unverified; suspicious or incomplete evidence is held for review.</small></span>
      </label>
      <label className={styles.consent}>
        <input type="checkbox" checked={automaticEvents} onChange={(event) => setAutomaticEvents(event.currentTarget.checked)} />
        <span><strong>Retain lifecycle email evidence automatically</strong><small>Separate consent · order, shipping, return, refund updates and explicit carrier drop-off receipts. Clean scan required; no purchase or return state changes.</small></span>
      </label>
      <div className={styles.actions}>
        <button className="button button-primary" type="button" disabled={busy || !snapshot?.configured || rules.length === 0} onClick={() => void connect()}>
          {busy ? "Opening Microsoft…" : "Connect Outlook"}
        </button>
        {!snapshot?.configured && <span>OAuth is not configured on this installation.</span>}
        {rules.length === 0 && <span>Add a verified sender rule before connecting.</span>}
      </div>
      <p className={styles.boundary}>Inbox-only polling can miss archived, deleted, or older orders. Coverage stays unknown; card issuer transactions, Amazon return eligibility, labels, and refunds require their own authorized sources.</p>
    </div>}

    <footer className={styles.footer}>
      <span>Owner-authorized · Read-only · Coverage unknown</span>
      <span>Disconnect clears local tokens; Microsoft consent removal is a separate account-holder step.</span>
    </footer>
  </section>;
}
