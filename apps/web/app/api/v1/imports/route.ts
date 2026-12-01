import { getRuntime } from "@/lib/runtime.mjs";
import { createImport, listImports } from "@/lib/import-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await listImports(await getRuntime(), request); }
  catch { return Response.json({ error: "imports_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}

export async function POST(request: Request) {
  try { return await createImport(await getRuntime(), request); }
  catch { return Response.json({ error: "imports_unavailable" }, { status: 503, headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" } }); }
}
