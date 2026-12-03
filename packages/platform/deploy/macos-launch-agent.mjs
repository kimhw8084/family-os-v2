import { dirname, isAbsolute, resolve, sep } from 'node:path';

export const FAMILY_OS_LAUNCH_AGENT_LABEL = 'com.familyos.private';

function xml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function absolutePath(value, label) {
  if (typeof value !== 'string' || value.includes('\0') || !isAbsolute(value)) {
    throw new TypeError(`${label} must be an absolute path`);
  }
  return resolve(value);
}

export function renderFamilyOSLaunchAgentPlist({ repoRoot, environmentFile, nodePath }) {
  const root = absolutePath(repoRoot, 'repoRoot');
  const envFile = absolutePath(environmentFile, 'environmentFile');
  const executable = absolutePath(nodePath, 'nodePath');
  const program = resolve(root, 'scripts', 'start-private.sh');
  const searchPath = [dirname(executable), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
    .filter((item, index, all) => all.indexOf(item) === index)
    .join(':');
  const strings = (values) => values.map((value) => `<string>${xml(value)}</string>`).join('\n      ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${FAMILY_OS_LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
      ${strings(['/bin/bash', program])}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>FAMILY_OS_ENV_FILE</key>
    <string>${xml(envFile)}</string>
    <key>PATH</key>
    <string>${xml(searchPath)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>20</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>/dev/null</string>
  <key>StandardErrorPath</key>
  <string>/dev/null</string>
</dict>
</plist>
`;
}

export function isFamilyOSProductionCheckout(repoRoot) {
  const root = resolve(absolutePath(repoRoot, 'repoRoot'));
  const pathParts = root.split(sep).filter(Boolean);
  return !pathParts.includes('.codex') && !pathParts.includes('worktrees') && !pathParts.includes('tmp');
}
