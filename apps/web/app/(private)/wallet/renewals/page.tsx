import Link from "next/link";
import { WalletRenewals } from "@/components/wallet-renewals";

export const dynamic = "force-dynamic";

export default function WalletRenewalsPage() {
  return <>
    <section className="page-heading">
      <div><div className="eyebrow">Wallet · Owner-private</div><h1>Renewal review</h1><p>Verify fees, renewal dates, realized value and obligations. Keep, downgrade and closure decisions remain yours.<Link className="page-heading-inline-link" href="/wallet/eligibility">Eligibility review</Link></p></div>
    </section>
    <WalletRenewals />
  </>;
}
