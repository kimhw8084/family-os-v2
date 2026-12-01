"use client";

import { useEffect, useState, type FormEvent } from "react";

type Household = { householdId: string; displayName: string; role: string };

export function HouseholdSelector() {
  const [households, setHouseholds] = useState<Household[]>([]);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("Loading household access…");
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/v1/session", { credentials: "same-origin", cache: "no-store" }).then(async (response) => {
      if (response.status === 401) { window.location.assign("/login"); return; }
      const result = await response.json();
      if (!response.ok) throw new Error("Household access could not be loaded.");
      if (!active) return;
      const list = result.households as Household[];
      setHouseholds(list);
      if (result.selectedHousehold?.householdId) {
        window.location.assign("/");
        return;
      }
      setSelected(list[0]?.householdId ?? "");
      setMessage(list.length ? "Choose the household for this signed-in session." : "No active household membership is linked to this account.");
    }).catch(() => { if (active) setMessage("Household access could not be loaded. Refresh and try again."); });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/session", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ householdId: selected }),
      });
      if (!response.ok) throw new Error("This account does not have access to that household.");
      window.location.assign("/");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Household selection failed.");
      setPending(false);
    }
  }

  return <main className="auth-page">
    <section className="auth-card" aria-labelledby="household-title">
      <div className="eyebrow">Session scope</div>
      <h1 id="household-title">Choose a household</h1>
      <p>Each session is bound to one verified membership. Your choice is checked again on every server request.</p>
      <form className="auth-form" onSubmit={submit}>
        <label htmlFor="householdId">Household</label>
        <select id="householdId" value={selected} onChange={(event) => setSelected(event.target.value)} required disabled={!households.length}>
          {households.map((household) => <option key={household.householdId} value={household.householdId}>{household.displayName} · {household.role}</option>)}
        </select>
        <p role="status">{message}</p>
        <button className="button button-primary auth-submit" type="submit" disabled={pending || !households.length}>Use this household</button>
      </form>
    </section>
  </main>;
}
