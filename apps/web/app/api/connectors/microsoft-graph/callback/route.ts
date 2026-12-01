import { getRuntime } from "@/lib/runtime.mjs";
import { completeMicrosoftGraphCallback } from "@/lib/microsoft-graph-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await completeMicrosoftGraphCallback(await getRuntime(), request); }
  catch {
    const headers = new Headers({ "cache-control": "no-store, private", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" });
    const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
    headers.append("set-cookie", `family-os-outlook-oauth-state=; Path=/api/connectors/microsoft-graph/callback; HttpOnly; SameSite=Lax; Max-Age=0; Priority=High${secure}`);
    headers.set("location", new URL("/integrations?outlook=unavailable", new URL(request.url).origin).toString());
    return new Response(null, { status: 303, headers });
  }
}
