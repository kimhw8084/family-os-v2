import { getRuntime } from "@/lib/runtime.mjs";
import { createWalletRecord, listWalletRecords } from "@/lib/wallet-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listWalletRecords(await getRuntime(), request); }
  catch { return Response.json({ error: "wallet_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createWalletRecord(await getRuntime(), request); }
  catch { return Response.json({ error: "wallet_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
