import Link from "next/link";
import { WalletRenewals } from "@/components/wallet-renewals";

export const dynamic = "force-dynamic";

export default function WalletRenewalsPage() {
  return <>
    <section className="page-heading">
      <div><div className="eyebrow">Wallet · Owner-private</div><h1>Renewal review</h1><p>Compare a cited account fee with actual value from an owner-confirmed full account-year period and record a manual obligations review. No retain, downgrade, closure, or issuer action is automated.</p></div>
      <Link className="button" href="/wallet/eligibility">Eligibility review</Link>
    </section>
    <WalletRenewals />
  </>;
}
