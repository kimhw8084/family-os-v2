import { getRuntime } from '@/lib/runtime.mjs';
import { getSystemHealth } from '@/lib/system-health-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try { return await getSystemHealth(await getRuntime(), request); }
  catch { return Response.json({ error: 'system_health_unavailable' }, { status: 503, headers: {
    'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  } }); }
}
