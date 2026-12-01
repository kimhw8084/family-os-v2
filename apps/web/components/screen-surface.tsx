import Link from "next/link";
import type { Screen } from "./screen-registry";
import { ImportInbox } from "./import-inbox";
import { PurchaseOrders } from "./purchase-orders";
import { PurchaseReturns } from "./purchase-returns";
import { WalletCards } from "./wallet-cards";
import { HouseholdWorkspace } from "./household-workspace";
import { WalletBonusCenter } from "./wallet-bonus-center";
import { GmailConnector } from "./gmail-connector";
import { MicrosoftGraphConnector } from "./microsoft-graph-connector";
import { WalletBenefits } from "./wallet-benefits";
import { WalletClosureReview } from "./wallet-closure-review";
import { NotificationSettings } from "./notification-settings";
import { WalletLedger } from "./wallet-ledger";
import { SourceCoverage } from "./source-coverage";
import { SystemHealth } from "./system-health";
import { WalletTransactions } from "./wallet-transactions";
import { HouseholdOverview } from "./household-overview";

function EmptyPanel({ screen }: { screen: Screen }) {
  return (
    <section className="empty-panel" aria-labelledby="empty-title">
      <div className="empty-panel-main">
        <div className="empty-copy-block">
          <h2 id="empty-title">{screen.emptyTitle}</h2>
          <p className="empty-copy">{screen.emptyDescription}</p>
        </div>
        {screen.primaryPath && screen.primaryLabel && <div className="button-row"><Link className="button button-primary" href={screen.primaryPath}>{screen.primaryLabel}</Link></div>}
      </div>
      {screen.path === "/" && <div className="status-line"><span className="status-mark" aria-hidden="true" /><span>Source coverage: <strong>not connected</strong>. No household records have been reconciled.</span></div>}
    </section>
  );
}

export function ScreenSurface({ screen }: { screen: Screen }) {
  if (screen.path === "/settings") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <div className="grid page-content-grid"><NotificationSettings /></div>
  </>;
  if (screen.path === "/household") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <HouseholdWorkspace />
  </>;
  if (screen.path === "/inbox") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1>{screen.description && <p>{screen.description}</p>}</div></div>
    <ImportInbox />
  </>;
  if (screen.path === "/orders") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <PurchaseOrders />
  </>;
  if (screen.path === "/returns") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <PurchaseReturns />
  </>;
  if (screen.path === "/wallet") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <WalletCards />
  </>;
  if (screen.path === "/wallet/bonuses") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <WalletBonusCenter />
  </>;
  if (screen.path === "/integrations") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <SystemHealth />
    <GmailConnector />
    <MicrosoftGraphConnector />
    <SourceCoverage />
  </>;
  if (screen.path === "/wallet/benefits") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <WalletBenefits />
  </>;
  if (screen.path === "/wallet/closure") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <WalletClosureReview />
  </>;
  if (screen.path === "/wallet/analytics") return <>
    <div className="page-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div></div>
    <WalletLedger />
  </>;
  if (screen.path === "/wallet/transactions") return <>
    <div className="page-heading wallet-transactions-heading"><div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1></div></div>
    <WalletTransactions />
  </>;
  return <>
    <div className="page-heading">
      <div><div className="eyebrow">{screen.eyebrow}</div><h1>{screen.title}</h1><p>{screen.description}</p></div>
    </div>
    {screen.path === "/" ? <HouseholdOverview /> : <div className="grid page-content-grid"><EmptyPanel screen={screen} /></div>}
  </>;
}
