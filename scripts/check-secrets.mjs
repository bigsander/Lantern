// Before a push: scans every file git would send (tracked + new, minus .gitignore) for secrets.
//
//   npm run check:secrets              files git would push now
//   npm run check:secrets -- --history also every file version already in this repo's history
//
// Finds, under any file name:
//   - Solana keypairs: a JSON array of 64 numbers or a base58 string whose first half derives the
//     second half (checked with ed25519, so signatures and hashes don't count);
//   - PEM private keys; RPC URLs with an API key or token in them (Helius, QuickNode, Alchemy…);
//   - .env files other than the committed, secret-free ones.
// Exits 1 if anything is found. Needs only Node and git.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';

// .env.local.example: the admin panel's template (placeholders only; its contents are still scanned below).
const ALLOWED_ENV = new Set(['.env.example', '.env.preview', '.env.devnet', '.env.local.example']);
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|so|wasm|zip|gz|pdf)$/i;
const MAX_BYTES = 5_000_000;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/* ── ed25519: does the first half of these 64 bytes derive the second half? ── */
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
function isKeypair(bytes) {
  if (bytes.length !== 64) return false;
  try {
    const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, bytes.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
    const pub = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
    return pub.equals(bytes.subarray(32));
  } catch {
    return false;
  }
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58(s) {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const out = [];
  while (n > 0n) {
    out.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== '1') break;
    out.unshift(0);
  }
  return Buffer.from(out);
}

const RULES = [
  {
    what: 'Solana keypair (JSON array)',
    find: (text) => [...text.matchAll(/\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/g)].filter((m) => isKeypair(Buffer.from(JSON.parse(m[0])))),
  },
  {
    what: 'Solana secret key (base58)',
    find: (text) => [...text.matchAll(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{85,90}(?![1-9A-HJ-NP-Za-km-z])/g)].filter((m) => {
      const b = base58(m[0]);
      return b && isKeypair(b);
    }),
  },
  { what: 'PEM private key', find: (text) => [...text.matchAll(/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g)] },
  {
    what: 'RPC URL with an API key or token',
    find: (text) => [
      ...text.matchAll(/[?&](?:api[-_]?key|token|access[-_]?token)=(?!<|\$\{|\.\.\.|YOUR|your|xxx)[A-Za-z0-9_-]{16,}/g),
      ...text.matchAll(/\.quiknode\.pro\/(?!<|\$\{|YOUR|your)[A-Za-z0-9]{16,}/g),
      ...text.matchAll(/alchemy\.com\/v2\/(?!<|\$\{|YOUR|your|demo)[A-Za-z0-9_-]{16,}/g),
    ],
  },
];

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function scan(label, buf, findings) {
  if (buf.length > MAX_BYTES || buf.includes(0)) return;
  const text = buf.toString('utf8');
  for (const rule of RULES) for (const m of rule.find(text)) findings.push(`${label}:${lineOf(text, m.index)}  ${rule.what}`);
}

const findings = [];
const pushFiles = git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean);
for (const file of pushFiles) {
  const base = file.split('/').pop();
  if (/^\.env(\.|$)/.test(base) && !ALLOWED_ENV.has(base)) findings.push(`${file}  env file (only ${[...ALLOWED_ENV].join(', ')} may be committed)`);
  if (BINARY.test(file) || !fs.existsSync(file)) continue;
  scan(file, fs.readFileSync(file), findings);
}

let blobs = 0;
if (process.argv.includes('--history')) {
  const seen = new Set();
  for (const line of git('rev-list', '--objects', '--all').split('\n')) {
    const [sha, ...path] = line.split(' ');
    const name = path.join(' ');
    if (!sha || !name || seen.has(sha) || BINARY.test(name)) continue;
    seen.add(sha);
    if (git('cat-file', '-t', sha).trim() !== 'blob') continue;
    blobs++;
    scan(`history ${sha.slice(0, 8)} ${name}`, execFileSync('git', ['cat-file', 'blob', sha], { maxBuffer: 256 * 1024 * 1024 }), findings);
  }
}

if (findings.length) {
  console.error(`Secrets found. Remove them (and rotate any key that was ever pushed) before pushing:\n  ${findings.join('\n  ')}`);
  process.exit(1);
}
console.log(`No secrets in the ${pushFiles.length} files git would push${blobs ? ` or in ${blobs} file versions in history` : ''}.`);
