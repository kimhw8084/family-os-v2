import { getRuntime } from "@/lib/runtime.mjs";
import { createWalletLedgerEntry, listWalletLedger } from "@/lib/wallet-ledger-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listWalletLedger(await getRuntime(), request); }
  catch { return Response.json({ error: "wallet_ledger_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createWalletLedgerEntry(await getRuntime(), request); }
  catch { return Response.json({ error: "wallet_ledger_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
