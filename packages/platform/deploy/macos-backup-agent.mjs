import { dirname, isAbsolute, resolve } from 'node:path';

export const FAMILY_OS_BACKUP_AGENT_LABEL = 'com.familyos.private.backup';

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

export function renderFamilyOSBackupLaunchAgentPlist({ repoRoot, environmentFile, nodePath, hour = 3, minute = 15 }) {
  const root = absolutePath(repoRoot, 'repoRoot');
  const envFile = absolutePath(environmentFile, 'environmentFile');
  const executable = absolutePath(nodePath, 'nodePath');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new RangeError('Backup schedule must be a valid local hour and minute');
  }
  const program = resolve(root, 'scripts', 'scheduled-backup-private.sh');
  const searchPath = [dirname(executable), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
    .filter((item, index, all) => all.indexOf(item) === index)
    .join(':');
  const strings = (values) => values.map((value) => `<string>${xml(value)}</string>`).join('\n      ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${FAMILY_OS_BACKUP_AGENT_LABEL}</string>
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
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${hour}</integer>
    <key>Minute</key>
    <integer>${minute}</integer>
  </dict>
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
