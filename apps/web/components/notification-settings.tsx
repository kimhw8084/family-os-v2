"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type PushStatus = { configured: boolean; subscriptionCount: number; publicKey: string | null; deliveryNeedsAttention: boolean };

function decodeApplicationServerKey(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = window.atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function responseJson(response: Response) {
  let value: unknown;
  try { value = await response.json(); } catch { value = null; }
  return { response, value: value as Record<string, unknown> | null };
}

export function NotificationSettings() {
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [localSubscription, setLocalSubscription] = useState<PushSubscription | null>(null);
  const [supported, setSupported] = useState(false);
  const [permissionState, setPermissionState] = useState<NotificationPermission | "unsupported">("unsupported");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function refresh() {
    const { response, value } = await responseJson(await fetch("/api/v1/notifications/push", { credentials: "same-origin", cache: "no-store" }));
    if (!response.ok || !value) throw new Error("settings_unavailable");
    setStatus({
      configured: value.configured === true,
      subscriptionCount: Number.isInteger(value.subscriptionCount) ? Number(value.subscriptionCount) : 0,
      publicKey: typeof value.publicKey === "string" ? value.publicKey : null,
      deliveryNeedsAttention: value.deliveryNeedsAttention === true,
    });
  }

  useEffect(() => {
    let mounted = true;
    const browserSupportsPush = window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    setSupported(browserSupportsPush);
    setPermissionState(browserSupportsPush ? Notification.permission : "unsupported");
    void refresh().catch(() => { if (mounted) setMessage("Notification settings are temporarily unavailable. Your in-app Action inbox remains available."); });
    if (browserSupportsPush) {
      void navigator.serviceWorker.ready.then((registration) => registration.pushManager.getSubscription())
        .then((subscription) => { if (mounted) setLocalSubscription(subscription); })
        .catch(() => { if (mounted) setLocalSubscription(null); });
    }
    return () => { mounted = false; };
  }, []);

  async function enable() {
    setPending(true);
    setMessage("");
    let subscription: PushSubscription | null = null;
    let createdThisAttempt = false;
    try {
      if (!supported || !status?.configured || !status.publicKey) throw new Error("push_unavailable");
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      setPermissionState(permission);
      if (permission !== "granted") throw new Error(permission === "denied" ? "permission_denied" : "permission_dismissed");
      const registration = await navigator.serviceWorker.ready;
      subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(status.publicKey),
        });
        createdThisAttempt = true;
      }
      const { response, value } = await responseJson(await fetch("/api/v1/notifications/push", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ consent: true, subscription: subscription.toJSON() }),
      }));
      if (!response.ok) throw new Error(value?.error === "push_not_configured" ? "push_unavailable" : "subscription_save_failed");
      setLocalSubscription(subscription);
      await refresh();
      setMessage("Push is enabled for this browser. Previews stay generic; review details after signing in.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "subscription_save_failed";
      if (reason === "permission_denied") setMessage("Browser notifications are blocked. You can still use the in-app Action inbox and calendar.");
      else if (reason === "permission_dismissed") setMessage("No notification permission was granted. Push stays off; the in-app Action inbox remains available.");
      else if (reason === "push_unavailable") setMessage("Push is not configured for this private installation. The in-app Action inbox and calendar are the free fallback.");
      else setMessage("Push could not be enabled. The in-app Action inbox remains available; retry after checking this browser’s notification settings.");
      if (subscription && createdThisAttempt) {
        try { await subscription.unsubscribe(); } catch { /* A failed opt-in leaves no private data in Family OS. */ }
      }
    } finally { setPending(false); }
  }

  async function disable() {
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/v1/notifications/push", {
        method: "DELETE", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(localSubscription ? { endpoint: localSubscription.endpoint } : {}),
      });
      if (!response.ok) throw new Error("subscription_revoke_failed");
      if (localSubscription) await localSubscription.unsubscribe();
      setLocalSubscription(null);
      await refresh();
      setMessage("Push subscription revoked. The in-app Action inbox remains available.");
    } catch {
      setMessage("This device could not be revoked right now. Retry while signed in; the in-app Action inbox remains available.");
    } finally { setPending(false); }
  }

  return <section className="card section-card span-12" aria-labelledby="push-heading">
    <h2 id="push-heading">Private push notifications</h2>
    <p>Optional deadline reminders use a fixed, generic preview. The encrypted device endpoint and keys stay on this private host; no card, merchant, amount, return code, or household-specific text is sent in the notification.</p>
    <div className="empty-box">
      {!supported && <p className="empty-copy">This browser does not expose the Web Push APIs. Use the in-app Action inbox and calendar instead.</p>}
      {supported && status && !status.configured && <p className="empty-copy">Push is not configured for this private installation. The in-app Action inbox and calendar are the free fallback.</p>}
      {supported && status?.configured && permissionState === "denied" && <p className="empty-copy">Browser notifications are blocked. Enable them in browser settings to use push; the in-app Action inbox and calendar remain available.</p>}
      {status?.deliveryNeedsAttention && <>
        <p className="empty-copy" role="status">Push delivery needs attention. Use the in-app Action inbox and calendar while reconnecting or re-enabling this device.</p>
        <div className="button-row"><Link className="button" href="/actions">Open Action inbox</Link></div>
      </>}
      {status && <p className="empty-copy" aria-live="polite">{status.subscriptionCount === 0 ? "No browser subscriptions are active." : `${status.subscriptionCount} browser subscription${status.subscriptionCount === 1 ? " is" : "s are"} active for your account.`}</p>}
      <div className="button-row">
        {status?.configured && supported && !localSubscription && permissionState !== "denied" && <button className="button button-primary" type="button" onClick={() => void enable()} disabled={pending}>{pending ? "Waiting for browser…" : "Enable push for this device"}</button>}
        {supported && localSubscription && status?.subscriptionCount && <button className="button" type="button" onClick={() => void disable()} disabled={pending}>{pending ? "Updating…" : "Disable push on this device"}</button>}
        {supported && localSubscription && status?.configured && status.subscriptionCount === 0 && permissionState !== "denied" && <button className="button button-primary" type="button" onClick={() => void enable()} disabled={pending}>{pending ? "Waiting for browser…" : "Re-enable push for this device"}</button>}
        {localSubscription && status && status.subscriptionCount === 0 && (!status.configured || permissionState === "denied") && <button className="button" type="button" onClick={() => void disable()} disabled={pending}>Remove local push subscription</button>}
        {!localSubscription && status && status.subscriptionCount > 0 && <button className="button" type="button" onClick={() => void disable()} disabled={pending}>Revoke all push subscriptions</button>}
      </div>
      <p className="empty-copy">Your browser will ask for permission only after you choose Enable. Turning push off revokes the server subscription. Family OS never sends a return, payment, application, transfer, or account action.</p>
      {message && <p role="status" className="status-line">{message}</p>}
    </div>
  </section>;
}
