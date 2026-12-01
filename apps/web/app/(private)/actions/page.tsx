import { ActionInbox } from "@/components/action-inbox";

export const dynamic = "force-dynamic";

export default function ActionsPage() {
  return <>
    <div className="page-heading"><div><div className="eyebrow">Household workflow</div><h1>Actions</h1><p>Wallet and purchase work, ordered by priority and timing.</p></div></div>
    <ActionInbox />
  </>;
}
