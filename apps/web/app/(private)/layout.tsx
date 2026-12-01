import type { ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getRuntime } from "@/lib/runtime.mjs";
import { resolveSessionPrincipal, HouseholdSelectionRequired } from "@platform/auth/session.mjs";
import { NotFoundError, UnauthorizedError } from "@platform/authz/index.mjs";

export const dynamic = "force-dynamic";

export default async function PrivateLayout({ children }: Readonly<{ children: ReactNode }>) {
  let runtimeState;
  try { runtimeState = await getRuntime(); } catch { redirect("/login?state=unavailable"); }
  const requestHeaders = await headers();
  const session = await runtimeState.auth.api.getSession({ headers: new Headers({ cookie: requestHeaders.get("cookie") ?? "" }) });
  if (!session?.user?.id || !session.session?.id) redirect("/login");
  try {
    const principal = resolveSessionPrincipal(runtimeState.db, session);
    const household = runtimeState.db.prepare(`SELECT display_name AS displayName FROM households WHERE household_id = ? AND deleted_at IS NULL`)
      .get(principal.householdId) as { displayName?: string } | undefined;
    if (!household?.displayName) redirect("/setup");
    return <AppShell householdName={household.displayName} memberName={session.user.name || "Member"}>{children}</AppShell>;
  } catch (error) {
    if (error instanceof HouseholdSelectionRequired) redirect("/select-household");
    if (error instanceof NotFoundError) redirect("/setup");
    if (error instanceof UnauthorizedError) redirect("/login?state=expired");
    throw error;
  }
}
