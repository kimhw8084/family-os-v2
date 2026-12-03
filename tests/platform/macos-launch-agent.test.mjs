import assert from 'node:assert/strict';
import test from 'node:test';
import { isFamilyOSProductionCheckout, renderFamilyOSLaunchAgentPlist } from '../../packages/platform/deploy/macos-launch-agent.mjs';

const base = {
  repoRoot: '/Users/owner/Family OS',
  environmentFile: '/Users/owner/Private/family-os.env',
  nodePath: '/Users/owner/.nvm/versions/node/v26.13.0/bin/node',
};

test('LaunchAgent keeps secrets out of plist and pins only stable paths and restart policy', () => {
  const plist = renderFamilyOSLaunchAgentPlist(base);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(plist, /<key>ThrottleInterval<\/key>\s*<integer>20<\/integer>/);
  assert.match(plist, /<key>FAMILY_OS_ENV_FILE<\/key>\s*<string>\/Users\/owner\/Private\/family-os\.env<\/string>/);
  assert.match(plist, /\/Users\/owner\/Family OS\/scripts\/start-private\.sh/);
  assert.doesNotMatch(plist, /AUTH_SECRET|DATABASE_KEY|PASSPHRASE|client_secret|secret-value/i);
});

test('LaunchAgent XML-escapes path data and rejects relative or NUL-containing paths', () => {
  const plist = renderFamilyOSLaunchAgentPlist({ ...base, repoRoot: '/Users/owner/Research & Home' });
  assert.match(plist, /Research &amp; Home/);
  assert.throws(() => renderFamilyOSLaunchAgentPlist({ ...base, nodePath: 'node' }), /absolute path/);
  assert.throws(() => renderFamilyOSLaunchAgentPlist({ ...base, environmentFile: '/private/owner\0.env' }), /absolute path/);
});

test('production checkout predicate refuses temporary and Codex worktree paths', () => {
  assert.equal(isFamilyOSProductionCheckout('/Users/owner/FamilyOS'), true);
  assert.equal(isFamilyOSProductionCheckout('/Users/owner/.codex/FamilyOS'), false);
  assert.equal(isFamilyOSProductionCheckout('/Users/owner/worktrees/FamilyOS'), false);
  assert.equal(isFamilyOSProductionCheckout('/tmp/FamilyOS'), false);
});
