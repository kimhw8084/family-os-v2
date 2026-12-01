import { getRuntime } from "@/lib/runtime.mjs";
import { completeGmailCallback } from "@/lib/gmail-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try { return await completeGmailCallback(await getRuntime(), request); }
  catch {
    const headers = new Headers({
      "cache-control": "no-store, private",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
    headers.append("set-cookie", `family-os-gmail-oauth-state=; Path=/api/connectors/google-gmail/callback; HttpOnly; SameSite=Lax; Max-Age=0; Priority=High${secure}`);
    return new Response(null, { status: 503, headers });
  }
}
