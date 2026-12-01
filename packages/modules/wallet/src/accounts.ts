export type PartyRole = "primary" | "joint_owner" | "authorized_user" | "employee";
export type AccountState = "discovered" | "pending_review" | "active" | "locked" | "suspended" | "closure_review" | "closed";

export interface WalletAccount {
  id: string;
  householdId: string;
  ownerId: string;
  sourceNamespace: string;
  sourceAccountId: string | null;
  issuerId: string;
  productId: string;
  productVersionId: string | null;
  lifecycle: AccountState;
  openedOn: string | null;
  closedOn: string | null;
  lastFour: string | null;
}

export interface AccountParty {
  accountId: string;
  memberId: string;
  role: PartyRole;
  validFrom: string;
  validTo: string | null;
}

export interface PhysicalCard {
  id: string;
  accountId: string;
  cardholderId: string;
  lastFour: string | null;
  state: "active" | "replaced" | "lost" | "closed";
  replacedByCardId: string | null;
}

export function normalizeLastFour(value: string | null | undefined): string | null {
  if (value == null || value === "") return null;
  if (!/^\d{4}$/.test(value)) throw new Error("Only a four-digit masked identifier may be stored");
  return value;
}

export function canonicalAccountKey(account: WalletAccount): string | null {
  if (!account.sourceAccountId) return null;
  if (!account.sourceNamespace) throw new Error("Source namespace is required");
  return `${account.householdId}:${account.sourceNamespace}:${account.sourceAccountId}`;
}

/** Deduplicate only on a namespaced source account identity; never on last four digits. */
export function findDuplicateAccountIds(accounts: WalletAccount[]): Array<{ key: string; accountIds: string[] }> {
  const byKey = new Map<string, string[]>();
  for (const account of accounts) {
    const key = canonicalAccountKey(account);
    if (!key) continue;
    const values = byKey.get(key) ?? [];
    values.push(account.id);
    byKey.set(key, values);
  }
  return [...byKey.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([key, ids]) => ({ key, accountIds: [...ids].sort() }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

export function uniqueAccountCount(accounts: WalletAccount[]): number {
  const identifiers = new Set<string>();
  let unlinked = 0;
  for (const account of accounts) {
    const key = canonicalAccountKey(account);
    if (key) identifiers.add(key);
    else unlinked += 1;
  }
  return identifiers.size + unlinked;
}

export function partiesForAccount(accountId: string, parties: AccountParty[]): AccountParty[] {
  const seen = new Set<string>();
  return parties.filter((party) => {
    if (party.accountId !== accountId) return false;
    const key = `${party.memberId}:${party.role}:${party.validFrom}:${party.validTo ?? "open"}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.memberId.localeCompare(b.memberId) || a.role.localeCompare(b.role));
}

