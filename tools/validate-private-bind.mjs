import { isIP } from 'node:net';

const input = process.argv[2];
if (typeof input !== 'string') process.exit(2);
const family = isIP(input);
let safe = input === 'localhost';
if (family === 4) {
  const [a, b] = input.split('.').map(Number);
  safe = a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
} else if (family === 6) {
  const lower = input.toLowerCase();
  safe = lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
}
if (!safe || input === '0.0.0.0' || input === '::') process.exit(2);
