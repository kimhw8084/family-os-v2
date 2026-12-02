"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import styles from "./action-calendar.module.css";

type CalendarEvent = {
  id: string; ownerId: string; assigneeUserId: string | null; assigneeName: string | null;
  eventType: string; title: string; state: string; priority: number; dateKind: "local_date" | "instant" | "unknown";
  dateStatus: string; localDate: string | null; instantUtc: string | null; timezone: string | null;
  calendarDate: string | null; sourceRef: string | null; conflict: boolean;
};
type Member = { userId: string; name: string; role: string };
type Filters = { from: string; to: string; ownerId: string; type: string; sourceRef: string };
const EMPTY_FILTERS: Filters = { from: "", to: "", ownerId: "", type: "", sourceRef: "" };

function formatDate(event: CalendarEvent, fallbackTimezone: string) {
  if (event.dateKind === "unknown" || !event.calendarDate) return "Timing unknown — verify the source";
  if (event.dateKind === "local_date") return `${event.localDate} · local date`;
  if (!event.instantUtc) return "Timing unknown — verify the source";
  try {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium", timeStyle: "short", timeZone: event.timezone || fallbackTimezone,
    }).format(new Date(event.instantUtc));
  } catch { return "Timing unknown — verify the source"; }
}

export function ActionCalendar() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [owners, setOwners] = useState<Member[]>([]);
  const [timezone, setTimezone] = useState("UTC");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [projectionPending, setProjectionPending] = useState(false);

  async function load(nextFilters = filters) {
    setLoading(true);
    setMessage("");
    const query = new URLSearchParams();
    if (nextFilters.from) query.set("from", nextFilters.from);
    if (nextFilters.to) query.set("to", nextFilters.to);
    if (nextFilters.ownerId) query.set("ownerId", nextFilters.ownerId);
    if (nextFilters.type) query.set("type", nextFilters.type);
    if (nextFilters.sourceRef) query.set("sourceRef", nextFilters.sourceRef);
    try {
      const response = await fetch(`/api/v1/calendar${query.size ? `?${query}` : ""}`, { cache: "no-store", credentials: "same-origin" });
      const result = await response.json();
      if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to view the household calendar." : "Calendar entries are temporarily unavailable.");
      setEvents(Array.isArray(result.events) ? result.events : []);
      setOwners(Array.isArray(result.owners) ? result.owners : []);
      setTimezone(typeof result.timezone === "string" ? result.timezone : "UTC");
      setProjectionPending(result.projectionPending === true);
    } catch (error) {
      setEvents([]);
      setMessage(error instanceof Error ? error.message : "Calendar entries are temporarily unavailable.");
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(EMPTY_FILTERS); }, []);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load(filters);
  }

  const grouped = useMemo(() => {
    const groups = new Map<string, CalendarEvent[]>();
    for (const item of events) {
      const key = item.calendarDate ?? "unknown";
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return [...groups.entries()].sort(([a], [b]) => (a === "unknown" ? 1 : b === "unknown" ? -1 : a.localeCompare(b)));
  }, [events]);
  const eventTypes = [...new Set(events.map((item) => item.eventType))].sort();
  const sources = [...new Set(events.map((item) => item.sourceRef).filter((value): value is string => Boolean(value)))].sort();
  const ownerName = (userId: string) => owners.find((owner) => owner.userId === userId)?.name ?? "Household member";

  return <section className="card panel" aria-labelledby="calendar-title">
    <div className="section-heading">
      <div><h2 id="calendar-title">Household calendar</h2><p className="panel-copy">Dates are source-backed or explicitly marked unknown, stale, estimated, or conflicting.</p></div>
      <button className="button" type="button" onClick={() => void load(filters)} disabled={loading}>Refresh</button>
    </div>
    <form className={styles.filters} onSubmit={applyFilters} aria-label="Filter household calendar">
      <label>From<input type="date" value={filters.from} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} /></label>
      <label>Through<input type="date" value={filters.to} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} /></label>
      <label>Owner<select value={filters.ownerId} onChange={(event) => setFilters((current) => ({ ...current, ownerId: event.target.value }))}>
        <option value="">All household members</option>{owners.map((owner) => <option key={owner.userId} value={owner.userId}>{owner.name}</option>)}
      </select></label>
      <label>Type<select value={filters.type} onChange={(event) => setFilters((current) => ({ ...current, type: event.target.value }))}>
        <option value="">All types</option>{eventTypes.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ")}</option>)}
      </select></label>
      <label>Source<select value={filters.sourceRef} onChange={(event) => setFilters((current) => ({ ...current, sourceRef: event.target.value }))}>
        <option value="">All accessible sources</option>{sources.map((source) => <option key={source} value={source}>Source {source.slice(0, 8)}</option>)}
      </select></label>
      <button className="button button-primary" type="submit" disabled={loading}>Apply filters</button>
    </form>
    {message && <p className={styles.notice} role="status">{message}</p>}
    {projectionPending && <p className={styles.notice} role="status">Some action changes are still being projected. Refresh to see the latest state.</p>}
    {loading ? <p className={styles.empty}>Loading calendar…</p> : grouped.length === 0 ? <p className={styles.empty}>No calendar entries match these filters.</p> :
      <div className={styles.groups}>
        {grouped.map(([date, items]) => <section key={date} className={styles.day} aria-labelledby={`day-${date}`}>
          <h3 id={`day-${date}`}>{date === "unknown" ? "Date unknown" : date}</h3>
          <ol className={styles.list}>
            {items.map((item) => <li key={item.id} className={styles.event}>
              <div className={styles.actionHeader}>
                <div><h4>{item.title}</h4><p className={styles.meta}>{formatDate(item, timezone)}</p></div>
                <span className={styles.eventType}>{item.eventType.replaceAll("_", " ")}</span>
              </div>
              <p className={styles.meta}>Owner: {ownerName(item.ownerId)} · Status: {item.state.replaceAll("_", " ")}{item.assigneeName ? ` · Assignee: ${item.assigneeName}` : ""}</p>
              {item.dateStatus !== "confirmed" && item.dateKind !== "unknown" && <p className={styles.caveat}>Date status: {item.dateStatus}</p>}
              {item.conflict && <p className={styles.conflict} role="alert">Conflicting source deadlines. Review the facts; no date was rescheduled.</p>}
            </li>)}
          </ol>
        </section>)}
      </div>}
    <p className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>owner-visible records only</strong>. Calendar ordering uses the displayed household timezone ({timezone}). Private calendar titles, evidence, financial amounts and merchant details are not shown.</span></p>
  </section>;
}
