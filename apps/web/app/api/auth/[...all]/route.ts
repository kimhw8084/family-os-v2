import { getRuntime } from "@/lib/runtime.mjs";
import { handleAuthRequest } from "@/lib/auth-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    return await handleAuthRequest(await getRuntime(), request);
  } catch {
    return Response.json({ error: "authentication_unavailable" }, {
      status: 503,
      headers: { "cache-control": "no-store, private", "x-content-type-options": "nosniff" },
    });
  }
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
