import assert from 'node:assert/strict';
import test from 'node:test';
import { renderFamilyOSBackupLaunchAgentPlist } from '../../packages/platform/deploy/macos-backup-agent.mjs';

const base = {
  repoRoot: '/Users/owner/Family OS',
  environmentFile: '/Users/owner/Private/family-os.env',
  nodePath: '/Users/owner/.nvm/versions/node/v26.13.0/bin/node',
};

test('scheduled backup plist holds only the owner env-file path and runs daily without starting on install', () => {
  const plist = renderFamilyOSBackupLaunchAgentPlist(base);
  assert.match(plist, /<key>StartCalendarInterval<\/key>\s*<dict>[\s\S]*?<key>Hour<\/key>\s*<integer>3<\/integer>[\s\S]*?<key>Minute<\/key>\s*<integer>15<\/integer>/);
  assert.doesNotMatch(plist, /<key>RunAtLoad<\/key>|<key>KeepAlive<\/key>/);
  assert.match(plist, /<key>FAMILY_OS_ENV_FILE<\/key>\s*<string>\/Users\/owner\/Private\/family-os\.env<\/string>/);
  assert.doesNotMatch(plist, /AUTH_SECRET|DATABASE_KEY|PASSPHRASE|client_secret|secret-value/i);
  assert.match(plist, /scheduled-backup-private\.sh/);
});

test('scheduled backup plist escapes paths and rejects invalid schedule times', () => {
  const plist = renderFamilyOSBackupLaunchAgentPlist({ ...base, repoRoot: '/Users/owner/Research & Home', hour: 0, minute: 0 });
  assert.match(plist, /Research &amp; Home/);
  assert.throws(() => renderFamilyOSBackupLaunchAgentPlist({ ...base, hour: 24 }), /valid local hour and minute/);
  assert.throws(() => renderFamilyOSBackupLaunchAgentPlist({ ...base, minute: 60 }), /valid local hour and minute/);
  assert.throws(() => renderFamilyOSBackupLaunchAgentPlist({ ...base, environmentFile: 'relative.env' }), /absolute path/);
});
