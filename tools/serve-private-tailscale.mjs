import { configurePrivateTailscaleServe } from '../packages/platform/deploy/tailscale-serve.mjs';

const result = await configurePrivateTailscaleServe({
  origin: process.env.FAMILY_OS_ORIGIN,
  port: Number(process.env.FAMILY_OS_PORT || '3000'),
  bindHost: process.env.FAMILY_OS_BIND_HOST || '127.0.0.1',
});
process.stdout.write(`Private HTTPS configured for Family OS at ${result.origin}\n`);
process.stdout.write('The app remains bound to loopback and Tailscale Funnel is not enabled.\n');
