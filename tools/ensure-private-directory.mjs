import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { isAbsolute, join, parse, resolve, sep } from 'node:path';

const input = process.argv[2];
if (typeof input !== 'string' || !isAbsolute(input)) process.exit(2);
const directory = resolve(input);
const root = parse(directory).root;
let cursor = root;
for (const part of directory.slice(root.length).split(sep).filter(Boolean)) {
  cursor = join(cursor, part);
  try { if (lstatSync(cursor).isSymbolicLink()) process.exit(2); }
  catch (error) { if (error.code !== 'ENOENT') process.exit(2); }
}
let created = false;
try { mkdirSync(directory, { mode: 0o700 }); created = true; }
catch (error) { if (error.code !== 'EEXIST') { try { mkdirSync(directory, { recursive: true, mode: 0o700 }); } catch { process.exit(2); } } }
try {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()) process.exit(2);
  if (created) chmodSync(directory, 0o700);
  else if ((stat.mode & 0o777) !== 0o700) process.exit(2);
} catch { process.exit(2); }
