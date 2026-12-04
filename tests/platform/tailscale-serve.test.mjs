import test from 'node:test';
import assert from 'node:assert/strict';
import { configurePrivateTailscaleServe, parseTailscaleServeOrigin, tailscaleStatusHasPublicFunnelRoutes, tailscaleStatusHasRoutes } from '../../packages/platform/deploy/tailscale-serve.mjs';

function fakeTailnet({ serve = null, funnel = null, serveAfter = null } = {}) {
  let configured = false;
  const calls = [];
  const initialServe = serve ?? { Web: {}, AllowFunnel: {} };
  const defaultServeAfter = {
    ...initialServe,
    Web: {
      ...(initialServe.Web ?? {}),
      'family-os.host.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } },
    },
  };
  const spawn = (_command, args) => {
    calls.push([...args]);
    if (args[0] === 'status') return { status: 0, stdout: JSON.stringify({ BackendState: 'Running', Version: '1.92.3', Self: { DNSName: 'family-os.host.tail1234.ts.net.' } }) };
    if (args[0] === 'serve' && args[1] === 'status') {
      const value = configured ? (serveAfter ?? defaultServeAfter) : initialServe;
      return { status: 0, stdout: JSON.stringify(value) };
    }
    if (args[0] === 'funnel' && args[1] === 'status') return { status: 0, stdout: JSON.stringify(configured ? { Web: {}, TCP: {} } : (funnel ?? { Web: {}, TCP: {} })) };
    if (args[0] === 'serve') { configured = true; return { status: 0, stdout: 'Serve configured' }; }
    return { status: 1, stdout: '' };
  };
  return { spawn, calls, configured: () => configured };
}

test('R1-Q6 deployment helper configures only the matching loopback HTTPS tailnet route', async () => {
  const tailnet = fakeTailnet();
  const result = await configurePrivateTailscaleServe({
    origin: 'https://family-os.host.tail1234.ts.net', port: 3000,
    spawn: tailnet.spawn,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:3000/login');
      assert.equal(options.redirect, 'manual');
      return { status: 200 };
    },
  });
  assert.deepEqual(result, { origin: 'https://family-os.host.tail1234.ts.net', localTarget: 'http://127.0.0.1:3000', mode: 'tailnet_only_https', publicFunnel: false });
  assert.equal(tailnet.configured(), true);
  assert.deepEqual(tailnet.calls.find((args) => args[0] === 'serve' && args[1] !== 'status'), [
    'serve', '--bg', '--https=443', 'http://127.0.0.1:3000',
  ]);
  assert.equal(tailnet.calls.some((args) => args[0] === 'funnel' && args[1] !== 'status'), false);
});

test('R1-Q6 deployment helper rejects public, mismatched, and non-loopback origins before configuring a route', async () => {
  const tailnet = fakeTailnet();
  assert.throws(() => parseTailscaleServeOrigin('https://familyos.example.com'), /\.ts\.net/);
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://familyos.example.com', port: 3000, spawn: tailnet.spawn }), /\.ts\.net/);
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, bindHost: '0.0.0.0', spawn: tailnet.spawn }), /127\.0\.0\.1/);
  const mismatch = fakeTailnet();
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://other.host.tail1234.ts.net', port: 3000, spawn: mismatch.spawn }), /does not match this Tailscale node/);
  assert.equal(mismatch.configured(), false);
});

test('R0 deployment helper preserves unrelated tailnet-only Serve routes while adding Family OS on unused 443', async () => {
  const existingRoute = { Handlers: { '/': { Proxy: 'http://127.0.0.1:9000' } } };
  const priorServe = { Web: { 'existing.host.tail1234.ts.net:8443': existingRoute }, TCP: { 'existing.host.tail1234.ts.net:8443': { HTTPS: true } }, AllowFunnel: {} };
  const serve = fakeTailnet({ serve: priorServe });
  await configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: serve.spawn, fetchImpl: async () => ({ status: 200 }) });
  assert.equal(serve.configured(), true);

  const collision = fakeTailnet({ serve: { Web: { 'existing.host.tail1234.ts.net:443': existingRoute } } });
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: collision.spawn }), /listener on HTTPS port 443/);
  assert.equal(collision.configured(), false);

  const funnel = fakeTailnet({ funnel: { Web: {}, AllowFunnel: { 'existing.host.tail1234.ts.net:8443': true } } });
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: funnel.spawn }), /public Tailscale Funnel route/);
  assert.equal(funnel.configured(), false);
});

test('R1-Q6 deployment helper refuses a stopped app and a misconfigured resulting route', async () => {
  const tailnet = fakeTailnet();
  await assert.rejects(configurePrivateTailscaleServe({
    origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: tailnet.spawn,
    fetchImpl: async () => ({ status: 503 }),
  }), /loopback login check/);
  assert.equal(tailnet.configured(), false);

  const wrongRoute = fakeTailnet({ serveAfter: { Web: { 'family-os.host.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3001' } } } } } });
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: wrongRoute.spawn, fetchImpl: async () => ({ status: 200 }) }), /expected loopback reverse proxy/);

  const unrelatedHost = fakeTailnet({ serveAfter: { Web: {
    'family-os.host.tail1234.ts.net:443': { Handlers: { '/': { Text: 'unexpected target' } } },
    'other.host.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } },
  } } });
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: unrelatedHost.spawn, fetchImpl: async () => ({ status: 200 }) }), /expected loopback reverse proxy/);
});

test('R1-Q2/Q6 Tailscale status helper treats an unparseable or active route as nonempty', () => {
  assert.equal(tailscaleStatusHasRoutes({ Web: {}, TCP: {}, AllowFunnel: {} }), false);
  assert.equal(tailscaleStatusHasRoutes({ Web: { 'host.ts.net:443': { Proxy: 'http://127.0.0.1:3000' } } }), true);
  assert.equal(tailscaleStatusHasRoutes({ UnknownRouteType: { destination: 'public' } }), true);
});

test('R0 Funnel qualification distinguishes tailnet-only Serve listings from explicit public exposure', async () => {
  assert.equal(tailscaleStatusHasPublicFunnelRoutes({ Web: { 'host.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } }, TCP: {}, AllowFunnel: {} }), false);
  assert.equal(tailscaleStatusHasPublicFunnelRoutes({ Web: {}, AllowFunnel: {}, Foreground: { 'session-1': { Web: { 'host.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } }, AllowFunnel: {} } } }), false);
  assert.equal(tailscaleStatusHasPublicFunnelRoutes({ Web: {}, AllowFunnel: {}, Foreground: { 'session-1': { Web: {}, AllowFunnel: { 'host.ts.net:8443': true } } } }), true);
  assert.equal(tailscaleStatusHasPublicFunnelRoutes({ Web: {}, AllowFunnel: { 'host.ts.net:8443': true } }), true);
  assert.equal(tailscaleStatusHasPublicFunnelRoutes(null), true);
  const foregroundCollision = fakeTailnet({
    serve: {
      Web: {},
      Foreground: {
        'session-1': {
          Web: { 'host.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:9000' } } } },
        },
      },
    },
  });
  await assert.rejects(configurePrivateTailscaleServe({ origin: 'https://family-os.host.tail1234.ts.net', port: 3000, spawn: foregroundCollision.spawn }), /listener on HTTPS port 443/);
  assert.equal(foregroundCollision.configured(), false);
});
