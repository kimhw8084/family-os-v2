import { spawnSync } from 'node:child_process';

const TAILSCALE_MINIMUM = [1, 52, 0];

function runTailscale(args, { command = 'tailscale', spawn = spawnSync } = {}) {
  const result = spawn(command, args, { encoding: 'utf8', timeout: 15_000, maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new Error(`Tailscale ${args[0]} command failed`);
  }
  return String(result.stdout ?? '');
}

function parseJsonCommand(args, options) {
  const output = runTailscale(args, options).trim();
  try { return JSON.parse(output || '{}'); }
  catch { throw new Error(`Tailscale ${args.slice(0, 2).join(' ')} returned invalid JSON`); }
}

function compareVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
  if (!match) throw new Error('Tailscale version could not be verified');
  const actual = match.slice(1).map(Number);
  for (let index = 0; index < TAILSCALE_MINIMUM.length; index += 1) {
    if (actual[index] !== TAILSCALE_MINIMUM[index]) return actual[index] > TAILSCALE_MINIMUM[index];
  }
  return true;
}

function hasRoutes(value) {
  if (Array.isArray(value)) return value.some(hasRoutes);
  if (!value || typeof value !== 'object') return value !== undefined && value !== null && value !== false && value !== '';
  return Object.entries(value).some(([key, item]) => {
    if (['Web', 'TCP', 'Services', 'web', 'tcp', 'services', 'AllowFunnel', 'allowFunnel'].includes(key)) return hasRoutes(item);
    // Unknown nonempty fields may describe a listener in a newer CLI; fail closed.
    return hasRoutes(item);
  });
}

function hostFromOrigin(origin) {
  let parsed;
  try { parsed = new URL(origin); }
  catch { throw new TypeError('FAMILY_OS_ORIGIN must be a valid HTTPS tailnet origin'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.pathname !== '/' || parsed.search || parsed.hash ||
      !parsed.hostname.endsWith('.ts.net')) {
    throw new TypeError('FAMILY_OS_ORIGIN must be the HTTPS .ts.net origin served by this Tailscale node');
  }
  return parsed.hostname.toLowerCase();
}

function currentTailnetHost(status) {
  const raw = status?.Self?.DNSName;
  if (status?.BackendState !== 'Running' || typeof raw !== 'string') throw new Error('Tailscale must be connected before private HTTPS can be configured');
  const host = raw.replace(/\.$/, '').toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/.test(host)) {
    throw new Error('Tailscale node DNS name is not a valid .ts.net hostname');
  }
  if (!compareVersion(status.Version)) throw new Error('Tailscale CLI 1.52.0 or newer is required');
  return host;
}

function validateLocalSettings({ origin, port, bindHost }) {
  const host = hostFromOrigin(origin);
  if (bindHost !== '127.0.0.1') throw new TypeError('Tailscale Serve requires Family OS to bind only to 127.0.0.1');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new TypeError('FAMILY_OS_PORT must be a valid unprivileged TCP port');
  return host;
}

function servesExpectedLoopback(status, host, port) {
  const web = status?.Web;
  const expected = web?.[`${host}:443`];
  const handlers = expected?.Handlers;
  return Boolean(web && Object.keys(web).length === 1 && expected && handlers && Object.keys(handlers).length === 1 &&
    handlers['/']?.Proxy === `http://127.0.0.1:${port}`);
}

/** Configure an owner-invoked, tailnet-only HTTPS reverse proxy; never configures public Funnel. */
export async function configurePrivateTailscaleServe({
  origin,
  port,
  bindHost = '127.0.0.1',
  command = 'tailscale',
  spawn = spawnSync,
  fetchImpl = globalThis.fetch,
} = {}) {
  const expectedHost = validateLocalSettings({ origin, port, bindHost });
  const runOptions = { command, spawn };
  const network = parseJsonCommand(['status', '--json'], runOptions);
  if (currentTailnetHost(network) !== expectedHost) throw new Error('FAMILY_OS_ORIGIN does not match this Tailscale node');

  const existingServe = parseJsonCommand(['serve', 'status', '--json'], runOptions);
  if (hasRoutes(existingServe)) throw new Error('Existing Tailscale Serve routes were left unchanged; review them before configuring Family OS');
  const existingFunnel = parseJsonCommand(['funnel', 'status', '--json'], runOptions);
  if (hasRoutes(existingFunnel)) throw new Error('Existing Tailscale Funnel routes were left unchanged; disable/review them before configuring Family OS');

  if (typeof fetchImpl !== 'function') throw new TypeError('A local HTTP check is required before configuring HTTPS');
  let localResponse;
  try {
    localResponse = await fetchImpl(`http://127.0.0.1:${port}/login`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error('Family OS must be running on loopback before configuring private HTTPS');
  }
  if (localResponse.status !== 200) throw new Error('Family OS loopback login check did not return HTTP 200');

  runTailscale(['serve', '--bg', '--https=443', `http://127.0.0.1:${port}`], runOptions);
  const activeServe = parseJsonCommand(['serve', 'status', '--json'], runOptions);
  if (!servesExpectedLoopback(activeServe, expectedHost, port)) {
    throw new Error('Tailscale Serve did not report the expected loopback reverse proxy; inspect `tailscale serve status` before making further changes');
  }
  const activeFunnel = parseJsonCommand(['funnel', 'status', '--json'], runOptions);
  if (hasRoutes(activeFunnel)) throw new Error('A public Funnel route appeared; review the Tailscale configuration immediately');
  return { origin, localTarget: `http://127.0.0.1:${port}`, mode: 'tailnet_only_https', publicFunnel: false };
}

export { hasRoutes as tailscaleStatusHasRoutes, hostFromOrigin as parseTailscaleServeOrigin };
