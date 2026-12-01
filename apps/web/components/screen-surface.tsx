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

function Overview({ screen }: { screen: Screen }) {
  const metrics = [
    ["Realized net rewards", "—", "Requires posted evidence"],
    ["Refund principal", "—", "Not household profit"],
    ["Open purchase decisions", "—", "No order source"],
    ["Wallet credits", "—", "Terms not loaded"],
  ];
  return <>
    <dl className="overview-metrics" aria-label="Household overview totals">
      {metrics.map(([label, value, note]) => <div className="overview-metric" key={label}>
        <dt>{label}</dt><dd aria-label={`${label}: unavailable`}><span>{value}</span><small>{note}</small></dd>
      </div>)}
    </dl>
    <div className="overview-workspace">
      <EmptyPanel screen={screen} />
      <section className="return-pipeline" aria-labelledby="return-pipeline-title">
        <div className="return-pipeline-heading"><div><h2 id="return-pipeline-title">Return lifecycle</h2><p>Each step needs its own source evidence.</p></div><Link href="/returns" aria-label="Open returns">Open</Link></div>
        <ol className="return-pipeline-stages">
          <li><span>01</span><div><strong>Item decision</strong><small>No order source</small></div></li>
          <li><span>02</span><div><strong>Merchant authorization</strong><small>No return source</small></div></li>
          <li><span>03</span><div><strong>Package accepted</strong><small>No carrier source</small></div></li>
          <li><span>04</span><div><strong>Refund posted</strong><small>No issuer source</small></div></li>
        </ol>
      </section>
    </div>
  </>;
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
    {screen.path === "/" ? <Overview screen={screen} /> : <div className="grid page-content-grid"><EmptyPanel screen={screen} /></div>}
  </>;
}
