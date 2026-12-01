const base = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.55,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function IconShape({ href }: { href: string }) {
  switch (href) {
    case "/": return <><path d="m2.7 8.4 7.3-5.7 7.3 5.7" /><path d="M4.9 7.2v9h10.2v-9M8 16.2v-5h4v5" /></>;
    case "/actions":
    case "/wallet/actions": return <><rect x="3" y="3" width="14" height="14" rx="2.2" /><path d="m6.2 8.1 1.4 1.4 2.2-2.4M11.5 8h2.4M6.2 12.3l1.4 1.4 2.2-2.4M11.5 12.2h2.4" /></>;
    case "/calendar":
    case "/wallet/calendar": return <><rect x="3" y="4.4" width="14" height="12.3" rx="2" /><path d="M6.5 2.7v3.4M13.5 2.7v3.4M3.4 8h13.2M6.6 10.8h2M11.4 10.8h2M6.6 13.7h2" /></>;
    case "/inbox": return <><path d="M3 4h14v11.8H3z" /><path d="M3.4 10.5h3.1l1.3 2h4.4l1.3-2h3.1" /></>;
    case "/wallet": return <><rect x="2.5" y="4.2" width="15" height="11.6" rx="2" /><path d="M2.8 7.6h14.4M5.4 12.1h3" /></>;
    case "/wallet/bonuses": return <><path d="M10 2.8v14.4M2.8 10h14.4" /><path d="M5.1 5.1a6.9 6.9 0 0 1 9.8 9.8M14.9 5.1a6.9 6.9 0 0 0-9.8 9.8" /></>;
    case "/wallet/benefits":
    case "/wallet/gift-wallet": return <><path d="M3 8h14v8.8H3zM2.5 5.2h15v3h-15zM10 5.2v11.6" /><path d="M10 5.1C7.1 5.1 5.4 4.4 5.4 3.5c0-.7.5-1.1 1.1-1.1C8.1 2.4 9.2 3.5 10 5.1ZM10 5.1c2.9 0 4.6-.7 4.6-1.6 0-.7-.5-1.1-1.1-1.1-1.6 0-2.7 1.1-3.5 2.7Z" /></>;
    case "/wallet/eligibility": return <><circle cx="10" cy="10" r="7.1" /><path d="m6.7 10.1 2.1 2.1 4.6-4.8" /></>;
    case "/wallet/renewals":
    case "/wallet/subscriptions": return <><path d="M16.3 7.7A6.8 6.8 0 0 0 4.4 5.2L3 6.6" /><path d="M3.1 3.8v2.9H6M3.7 12.3a6.8 6.8 0 0 0 11.9 2.5l1.4-1.4" /><path d="M16.9 16.2v-2.9H14" /></>;
    case "/wallet/rewards": return <><path d="m10 2.8 2 4.3 4.7.6-3.4 3.3.8 4.8-4.1-2.3-4.1 2.3.8-4.8-3.4-3.3 4.7-.6z" /></>;
    case "/wallet/payments": return <><path d="M5 2.8h10v14.4l-2.5-1.6-2.5 1.6-2.5-1.6L5 17.2z" /><path d="M7.5 7h5M7.5 10h5M7.5 13h2.5" /></>;
    case "/wallet/transactions": return <><path d="M4 4.5h12M4 8h12M4 11.5h12M4 15h7" /><circle cx="2.6" cy="4.5" r=".35" fill="currentColor" /><circle cx="2.6" cy="8" r=".35" fill="currentColor" /><circle cx="2.6" cy="11.5" r=".35" fill="currentColor" /><circle cx="2.6" cy="15" r=".35" fill="currentColor" /></>;
    case "/wallet/roadmap": return <><path d="M3 15.8 7.2 4.2l5.6 8.6L17 4.2" /><circle cx="3" cy="15.8" r="1.2" /><circle cx="17" cy="4.2" r="1.2" /><circle cx="12.8" cy="12.8" r="1.2" /></>;
    case "/wallet/analytics":
    case "/purchases/analytics": return <><path d="M3.2 16.5V9.8h3.2v6.7M8.4 16.5V5.5h3.2v11M13.6 16.5V3.5h3.2v13" /><path d="M2.5 17.2h15" /></>;
    case "/orders": return <><path d="m10 2.8 6.6 3.7v7L10 17.2l-6.6-3.7v-7z" /><path d="m3.7 6.7 6.3 3.6 6.3-3.6M10 10.3v6.5M6.8 4.6l6.4 3.7" /></>;
    case "/decisions": return <><path d="M4 4.5h12M4 8h8M4 11.5h6M4 15h7" /><path d="m13 13.8 1.4 1.4 2.7-3" /></>;
    case "/returns": return <><path d="M7.4 5.5 3 9.9l4.4 4.4" /><path d="M3.4 9.9h8.4a4.8 4.8 0 0 1 4.8 4.8v.5" /></>;
    case "/returns/trips": return <><path d="M4 15.5c2.4-4 3.5-7.7 6-7.7 2 0 2.7 3.4 6 3.4" /><circle cx="4" cy="15.5" r="1.4" /><circle cx="10" cy="7.8" r="1.4" /><circle cx="16" cy="11.2" r="1.4" /></>;
    case "/refunds": return <><circle cx="10" cy="10" r="7.1" /><path d="M12.5 7.4c-.4-.7-1.1-1-2.2-1-1.3 0-2.2.7-2.2 1.7 0 2.7 4.7 1.2 4.7 4 0 1.1-.9 1.9-2.4 1.9-1.1 0-2-.4-2.5-1.2M10 4.9v10.2" /></>;
    case "/exceptions":
    case "/wallet/losses": return <><path d="M10 3 17.2 16H2.8z" /><path d="M10 7.2v4.1M10 13.6v.1" /></>;
    case "/purchases/history":
    case "/wallet/expirations":
    case "/wallet/offer-history": return <><circle cx="10" cy="10" r="7.1" /><path d="M10 5.8v4.6l3 1.8" /></>;
    case "/integrations":
    case "/wallet/sources": return <><path d="M7 5.2 5.1 3.3a3.1 3.1 0 0 0-4.4 4.4L3 10M13 14.8l1.9 1.9a3.1 3.1 0 0 0 4.4-4.4L17 10" transform="translate(1 0) scale(.9)" /><path d="m7 13 6-6" /></>;
    case "/household": return <><circle cx="7.2" cy="7" r="2.5" /><circle cx="14.2" cy="8" r="2" /><path d="M2.8 16.8v-1.1a4.4 4.4 0 0 1 8.8 0v1.1M12 13.5a3.6 3.6 0 0 1 5.2 3.2" /></>;
    case "/search": return <><circle cx="8.7" cy="8.7" r="5.4" /><path d="m12.7 12.7 4.5 4.5" /></>;
    case "/settings":
    case "/wallet/settings": return <><path d="M3 5h14M3 10h14M3 15h14" /><circle cx="7" cy="5" r="1.6" fill="var(--surface)" /><circle cx="12.5" cy="10" r="1.6" fill="var(--surface)" /><circle cx="8.5" cy="15" r="1.6" fill="var(--surface)" /></>;
    case "/wallet/today": return <><rect x="3" y="4.2" width="14" height="12.3" rx="2" /><path d="M6.5 2.7v3.1M13.5 2.7v3.1M3.5 8h13M10 10.3v2.4l1.7 1" /></>;
    case "/wallet/offers": return <><path d="M3.1 9.1 9 3.2h7.7v7.7l-5.9 5.9z" /><circle cx="13.5" cy="6.5" r="1" /></>;
    case "/wallet/closure": return <><path d="M3.4 3.5h13.2v13H3.4z" /><path d="M6.2 7h7.6M6.2 10h7.6M6.2 13h4.2" /></>;
    case "/wallet/claims": return <><path d="m10 2.8 6 2.2v4.7c0 3.1-2 5.5-6 7.5-4-2-6-4.4-6-7.5V5z" /><path d="m7.2 9.9 1.8 1.8 3.8-4" /></>;
    case "/wallet/bank-bonuses": return <><path d="m2.8 7 7.2-4.2L17.2 7zM4.2 8.4v6.5M7.5 8.4v6.5M12.5 8.4v6.5M15.8 8.4v6.5M2.8 16.3h14.4" /></>;
    case "/wallet/concierge": return <><path d="m10 2.8 1.4 5.8 5.8 1.4-5.8 1.4-1.4 5.8-1.4-5.8-5.8-1.4 5.8-1.4z" /><path d="m15.8 2.8.6 2.2 2.2.6-2.2.6-.6 2.2-.6-2.2-2.2-.6 2.2-.6z" /></>;
    default: return <><circle cx="10" cy="10" r="6.8" /><path d="M10 6.5v7M6.5 10h7" /></>;
  }
}

export function NavigationIcon({ href, className = "nav-mark" }: { href: string; className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" aria-hidden="true" focusable="false" {...base}><IconShape href={href} /></svg>;
}

export function MoreIcon({ className = "nav-mark" }: { className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" aria-hidden="true" focusable="false" {...base}><circle cx="4" cy="10" r=".7" fill="currentColor" stroke="none" /><circle cx="10" cy="10" r=".7" fill="currentColor" stroke="none" /><circle cx="16" cy="10" r=".7" fill="currentColor" stroke="none" /></svg>;
}
