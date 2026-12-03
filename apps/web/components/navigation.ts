export type NavItem = { label: string; href: string; mark: string };
export type NavGroup = { label: string; items: NavItem[] };

export const allNavGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { label: "Overview", href: "/", mark: "⌂" },
      { label: "Actions", href: "/actions", mark: "✓" },
      { label: "Calendar", href: "/calendar", mark: "▦" },
      { label: "Inbox", href: "/inbox", mark: "↓" },
    ],
  },
  {
    label: "Wallet intelligence",
    items: [
      { label: "Cards", href: "/wallet", mark: "▰" },
      { label: "Bonuses", href: "/wallet/bonuses", mark: "✳" },
      { label: "Benefits", href: "/wallet/benefits", mark: "◫" },
      { label: "Eligibility", href: "/wallet/eligibility", mark: "◎" },
      { label: "Renewals", href: "/wallet/renewals", mark: "↻" },
      { label: "Rewards", href: "/wallet/rewards", mark: "◇" },
      { label: "Payments", href: "/wallet/payments", mark: "▤" },
      { label: "Transactions", href: "/wallet/transactions", mark: "≡" },
      { label: "Roadmap", href: "/wallet/roadmap", mark: "↗" },
      { label: "Analytics", href: "/wallet/analytics", mark: "▥" },
    ],
  },
  {
    label: "Purchase intelligence",
    items: [
      { label: "Orders", href: "/orders", mark: "□" },
      { label: "Decisions", href: "/decisions", mark: "◉" },
      { label: "Returns", href: "/returns", mark: "↩" },
      { label: "Trips", href: "/returns/trips", mark: "⌖" },
      { label: "Refunds", href: "/refunds", mark: "$" },
      { label: "Exceptions", href: "/exceptions", mark: "!" },
      { label: "History", href: "/purchases/history", mark: "◷" },
      { label: "Analytics", href: "/purchases/analytics", mark: "▥" },
    ],
  },
  {
    label: "Household",
    items: [
      { label: "Integrations", href: "/integrations", mark: "⌁" },
      { label: "Members & sharing", href: "/household", mark: "♧" },
      { label: "Search", href: "/search", mark: "⌕" },
      { label: "Settings", href: "/settings", mark: "⚙" },
    ],
  },
  {
    label: "More wallet tools",
    items: [
      { label: "Today", href: "/wallet/today", mark: "⌂" },
      { label: "Offers", href: "/wallet/offers", mark: "✦" },
      { label: "Expirations", href: "/wallet/expirations", mark: "◴" },
      { label: "Closure", href: "/wallet/closure", mark: "⊖" },
      { label: "Gift wallet", href: "/wallet/gift-wallet", mark: "▧" },
      { label: "Subscriptions", href: "/wallet/subscriptions", mark: "⟳" },
      { label: "Claims", href: "/wallet/claims", mark: "▣" },
      { label: "Bank bonuses", href: "/wallet/bank-bonuses", mark: "▥" },
      { label: "Offer history", href: "/wallet/offer-history", mark: "◷" },
      { label: "Losses", href: "/wallet/losses", mark: "!" },
      { label: "Concierge", href: "/wallet/concierge", mark: "✧" },
      { label: "Wallet actions", href: "/wallet/actions", mark: "✓" },
      { label: "Wallet sources", href: "/wallet/sources", mark: "⌁" },
      { label: "Wallet settings", href: "/wallet/settings", mark: "⚙" },
    ],
  },
];

const R0_NAVIGATION: Array<{ label: string; paths: string[] }> = [
  { label: "Workspace", paths: ["/", "/actions", "/calendar", "/inbox"] },
  { label: "Wallet", paths: [
    "/wallet", "/wallet/bonuses", "/wallet/benefits", "/wallet/payments", "/wallet/transactions",
    "/wallet/renewals", "/wallet/expirations", "/wallet/closure",
  ] },
  { label: "Purchases", paths: ["/orders", "/decisions", "/returns", "/returns/trips", "/refunds", "/exceptions"] },
  { label: "Household", paths: ["/integrations", "/household", "/settings"] },
];

const R1_NAVIGATION: Array<{ label: string; paths: string[] }> = [
  { label: "Workspace", paths: ["/", "/actions", "/calendar", "/inbox"] },
  { label: "Wallet", paths: [
    "/wallet", "/wallet/bonuses", "/wallet/benefits", "/wallet/eligibility", "/wallet/renewals",
    "/wallet/rewards", "/wallet/payments", "/wallet/transactions", "/wallet/roadmap", "/wallet/analytics",
    "/wallet/today", "/wallet/expirations", "/wallet/closure", "/wallet/losses",
  ] },
  { label: "Purchases", paths: ["/orders", "/decisions", "/returns", "/returns/trips", "/refunds", "/exceptions"] },
  { label: "Household", paths: ["/integrations", "/household", "/settings"] },
];

const allItemsByPath = new Map(allNavGroups.flatMap((group) => group.items.map((item) => [item.href, item] as const)));

function groupsForPaths(paths: Array<{ label: string; paths: string[] }>): NavGroup[] {
  return paths.map((group) => ({
    label: group.label,
    items: group.paths.flatMap((href) => {
      const item = allItemsByPath.get(href);
      return item ? [item] : [];
    }),
  }));
}

// R0 is the only release exposed to a household. Keep the later navigation
// definition available to release qualification without showing it in app UI.
export const navGroupsForRelease = (release: "R0" | "R1"): NavGroup[] =>
  groupsForPaths(release === "R0" ? R0_NAVIGATION : R1_NAVIGATION);

export const navGroups: NavGroup[] = navGroupsForRelease("R0");

/* R2/R3 surfaces stay in the full screen registry and route contracts. */
export const r1NavGroups: NavGroup[] = groupsForPaths(R1_NAVIGATION);

export function navItemForPath(path: string): NavItem | undefined {
  const exact = allNavGroups.flatMap((group) => group.items).find((item) => item.href === path);
  if (exact) return exact;
  return allNavGroups.flatMap((group) => group.items)
    .filter((item) => item.href !== "/" && path.startsWith(`${item.href}/`))
    .sort((left, right) => right.href.length - left.href.length)[0];
}

export function pathTitle(path: string): string {
  const route = navItemForPath(path);
  if (route) return route.label;
  if (path.startsWith("/orders/")) return "Order details";
  if (path.startsWith("/returns/trips/") && path.endsWith("/mode")) return "Return Mode";
  if (path.startsWith("/returns/trips/")) return "Trip details";
  if (path.startsWith("/returns/")) return "Return details";
  if (path.startsWith("/wallet/")) return "Card details";
  if (path.startsWith("/members/")) return "Member";
  return "Family OS";
}

