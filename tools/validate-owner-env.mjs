import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const filename = process.argv[2];
if (typeof filename !== 'string' || !isAbsolute(filename)) process.exit(2);
const path = resolve(filename);
const rel = relative(root, path);
if (rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))) process.exit(2);
const volume = parse(path).root;
let cursor = volume;
for (const part of path.slice(volume.length).split(sep).filter(Boolean)) {
  cursor = join(cursor, part);
  try { if (lstatSync(cursor).isSymbolicLink()) process.exit(2); }
  catch (error) { if (error.code !== 'ENOENT') process.exit(2); }
}
try {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o600) process.exit(2);
} catch { process.exit(2); }
