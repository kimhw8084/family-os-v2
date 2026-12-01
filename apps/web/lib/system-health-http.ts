import { statfs } from 'node:fs/promises';
import { resolveSessionPrincipal } from '../../../packages/platform/auth/session.mjs';
import { getRouteSession } from './auth-http';
import { readHouseholdSystemHealth } from '../../../packages/platform/runtime/system-health.mjs';
import type { getRuntime } from './runtime.mjs';

type Runtime = Awaited<ReturnType<typeof getRuntime>>;
type FileSystemStats = { bsize: bigint; bavail: bigint; blocks: bigint };
type HealthPrincipal = ReturnType<typeof resolveSessionPrincipal>;
const summarizeHealth = readHouseholdSystemHealth as unknown as (
  db: Runtime['db'], principal: HealthPrincipal, options: { now: string; filesystem: FileSystemStats | null },
) => Record<string, unknown>;

function response(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: {
    'cache-control': 'no-store, private',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  } });
}

export async function getSystemHealth(runtime: Runtime, request: Request, {
  readFilesystem = statfs,
  now = () => new Date().toISOString(),
}: {
  readFilesystem?: (path: string, options: { bigint: true }) => Promise<FileSystemStats>;
  now?: () => string;
} = {}) {
  try {
    const session = await getRouteSession(runtime, request);
    const principal = resolveSessionPrincipal(runtime.db, session);
    if (principal.role !== 'owner') return response(404, { error: 'not_found' });

    let filesystem: FileSystemStats | null = null;
    try { filesystem = await readFilesystem(runtime.settings.dataDirectory, { bigint: true }); }
    catch { /* Missing disk capacity is presented as unknown, never zero. */ }
    return response(200, summarizeHealth(runtime.db, principal, { now: now(), filesystem }));
  } catch (error) {
    const shape = error && typeof error === 'object' ? error as { name?: unknown } : null;
    if (shape?.name === 'UnauthorizedError') return response(401, { error: 'authentication_required' });
    if (shape?.name === 'HouseholdSelectionRequired') return response(409, { error: 'household_selection_required' });
    return response(503, { error: 'system_health_unavailable' });
  }
}
