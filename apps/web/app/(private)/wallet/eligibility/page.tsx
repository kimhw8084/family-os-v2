import Link from "next/link";
import { WalletEligibility } from "@/components/wallet-eligibility";

export const dynamic = "force-dynamic";

export default function WalletEligibilityPage() {
  return <>
    <section className="page-heading">
      <div><div className="eyebrow">Wallet · Owner-private</div><h1>Eligibility review</h1><p>Review a dated issuer rule against the member’s recorded applications.</p></div>
      <Link className="button" href="/wallet/renewals">Renewal review</Link>
    </section>
    <WalletEligibility />
  </>;
}
