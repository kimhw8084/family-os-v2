"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

type AuthFormMode = "login" | "setup" | "join";

const copy = {
  login: { eyebrow: "Private household workspace", title: "Sign in", intro: "Use your Family OS account. Household and source access is checked on the server for every request." },
  setup: { eyebrow: "First owner setup", title: "Create your household", intro: "The first owner account is created only with the one-time bootstrap token stored on the private host." },
  join: { eyebrow: "Household invitation", title: "Join a household", intro: "Use the invitation code shared with you. It is checked against the intended household email before an account is created." },
} satisfies Record<AuthFormMode, { eyebrow: string; title: string; intro: string }>;

export function AuthForm({ mode }: { mode: AuthFormMode }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const url = mode === "setup" ? "/api/v1/bootstrap" : mode === "join" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";
    try {
      const response = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const messages: Record<string, string> = {
          already_initialized: "This host already has a first owner account.",
          bootstrap_unavailable: "First-owner setup is not available on this host. Check the private setup instructions.",
          invalid_bootstrap_token: "The bootstrap token is invalid.",
          invalid_invitation: "The invitation code or intended email is invalid or expired.",
          invitation_unavailable: "This invitation was already used, revoked, or expired.",
          authentication_failed: "Email or password is incorrect.",
        };
        setError(messages[result.error] ?? "The request could not be completed. Check the details and try again.");
        return;
      }
      window.location.assign("/");
    } catch {
      setError("Family OS could not be reached. Try again when the private host is available.");
    } finally {
      setPending(false);
    }
  }

  return <main className="auth-page">
    <section className="auth-card" aria-labelledby="auth-title">
      <div className="eyebrow">{copy[mode].eyebrow}</div>
      <h1 id="auth-title">{copy[mode].title}</h1>
      <p>{copy[mode].intro}</p>
      <form className="auth-form" onSubmit={submit}>
        {mode === "setup" && <>
          <label htmlFor="bootstrapToken">One-time bootstrap token</label>
          <input id="bootstrapToken" name="bootstrapToken" type="password" autoComplete="one-time-code" minLength={40} required />
          <label htmlFor="householdName">Household name</label>
          <input id="householdName" name="householdName" autoComplete="organization" maxLength={120} required />
        </>}
        {(mode === "setup" || mode === "join") && <>
          <label htmlFor="name">Your name</label>
          <input id="name" name="name" autoComplete="name" maxLength={120} required />
        </>}
        {mode === "join" && <>
          <label htmlFor="inviteToken">Invitation code</label>
          <input id="inviteToken" name="inviteToken" type="password" autoComplete="off" minLength={32} required />
        </>}
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={14} maxLength={128} required />
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="button button-primary auth-submit" type="submit" disabled={pending}>{pending ? "Working…" : copy[mode].title}</button>
      </form>
      <nav className="auth-links" aria-label="Account options">
        {mode !== "login" && <Link href="/login">Sign in</Link>}
        {mode !== "setup" && <Link href="/setup">First-owner setup</Link>}
        {mode !== "join" && <Link href="/join">Accept a household invitation</Link>}
      </nav>
      <p className="auth-note">Family OS credentials protect this private application. Financial and retailer passwords are never requested or stored here.</p>
    </section>
  </main>;
}
