import { notFound } from "next/navigation";
import { WalletRewards } from "@/components/wallet-rewards";
import { screenForPath } from "@/components/screen-registry";

export default function RewardsPage() {
  const screen = screenForPath("/wallet/rewards");
  if (!screen) notFound();
  return <>
    <div className="page-heading">
      <div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div>
    </div>
    <WalletRewards />
  </>;
}
