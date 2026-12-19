// `npm run admin:check`: after a build, proves nothing from the admin panel reached the site.
// Checks dist/, vite.config.ts, the build scripts, vercel.json, .vercelignore and that git ignores
// .env.local; reads VITE_ADMIN_RPC_URL from .env.local only to make sure its key isn't in dist/.
import fs from 'node:fs';
import path from 'node:path';
import { checkIsolation, parseEnvFile, secretsOf } from './isolation.ts';

const root = path.resolve(import.meta.dirname, '..', '..');
const envFile = path.join(root, '.env.local');
const env = fs.existsSync(envFile) ? parseEnvFile(fs.readFileSync(envFile, 'utf8')) : {};
const report = checkIsolation(root, secretsOf(env.VITE_ADMIN_RPC_URL ?? process.env.VITE_ADMIN_RPC_URL));

const mark = { pass: '✓', warn: '!', fail: '✖' } as const;
console.log('Admin panel isolation');
for (const f of report.findings) console.log(`  ${mark[f.status]} ${f.text}`);
console.log(report.ok ? '\nOK: the admin panel is local-only.' : '\nFAILED: see ✖ above.');
process.exit(report.ok ? 0 : 1);
