/**
 * Proof that the admin panel stays on this PC: nothing from admin/ (and no admin RPC key) is in the
 * production build, the site's build settings don't reference admin/, and .env.local is ignored by git.
 * Used by the panel's readiness checklist and by `npm run admin:check` (run it after a build).
 * Node only (fs, git); the checks themselves are pure (isolationFindings) so tests can feed them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** Strings only the admin panel contains: one of them in dist/ means admin code was bundled. */
export const ADMIN_MARKERS = ['lantern-admin-panel', 'LANTERN_ADMIN_LOCAL_ONLY'];

export type FindingStatus = 'pass' | 'warn' | 'fail';
export interface Finding { status: FindingStatus; text: string }

export interface IsolationInput {
  viteConfig: string;
  packageJson: string;
  vercelJson: string;
  vercelIgnore: string | null;
  rootIndexHtml: string;
  /** Files in dist/ (path relative to dist, text for text files), or null when there's no dist/. */
  distFiles: { path: string; text: string | null }[] | null;
  /** Values that must never reach the build (the admin RPC URL, its key). */
  secrets: string[];
  /** `git check-ignore .env.local`; null if git couldn't be asked. */
  envLocalIgnored: boolean | null;
}

const BUILD_SCRIPTS = ['build', 'build:devnet', 'build:preview', 'vercel-build', 'postbuild', 'prebuild'];
const mentionsAdmin = (text: string) => /(^|[^\w-])admin\//.test(text) || /['"]admin['"]/.test(text);

export function isolationFindings(i: IsolationInput): { ok: boolean; distChecked: boolean; findings: Finding[] } {
  const f: Finding[] = [];
  const add = (status: FindingStatus, text: string) => f.push({ status, text });

  add(mentionsAdmin(i.viteConfig) ? 'fail' : 'pass', mentionsAdmin(i.viteConfig)
    ? 'vite.config.ts references admin/: the site build could pick it up.'
    : 'vite.config.ts (the site build) doesn’t reference admin/.');

  let scripts: Record<string, string> = {};
  try {
    scripts = JSON.parse(i.packageJson).scripts ?? {};
  } catch {
    add('fail', 'package.json couldn’t be read.');
  }
  const leaking = BUILD_SCRIPTS.filter((s) => scripts[s] && mentionsAdmin(scripts[s]));
  add(leaking.length ? 'fail' : 'pass', leaking.length
    ? `package.json build scripts reference admin/: ${leaking.join(', ')}.`
    : 'package.json build scripts don’t reference admin/ (only `npm run admin` does).');

  add(mentionsAdmin(i.vercelJson) ? 'fail' : 'pass', mentionsAdmin(i.vercelJson)
    ? 'vercel.json references admin/.'
    : 'vercel.json doesn’t reference admin/ (output is dist/ only).');

  add(mentionsAdmin(i.rootIndexHtml) ? 'fail' : 'pass', mentionsAdmin(i.rootIndexHtml)
    ? 'The site’s index.html references admin/.'
    : 'The site’s index.html doesn’t reference admin/.');

  const ignoresAdmin = !!i.vercelIgnore && i.vercelIgnore.split(/\r?\n/).some((l) => /^\/?admin\/?$/.test(l.trim()));
  add(ignoresAdmin ? 'pass' : 'warn', ignoresAdmin
    ? '.vercelignore keeps admin/ out of Vercel uploads.'
    : '.vercelignore doesn’t list admin/ (Vercel would upload the sources, though it never serves them).');

  if (i.envLocalIgnored === true) add('pass', '.env.local is ignored by git.');
  else if (i.envLocalIgnored === false) add('fail', '.env.local is NOT ignored by git: it could be committed with the RPC key.');
  else add('warn', 'Couldn’t ask git whether .env.local is ignored.');

  const distChecked = i.distFiles != null;
  if (!i.distFiles) add('warn', 'No dist/ to inspect yet: run `npm run build:devnet` (or `npm run build`), then check again.');
  else {
    const adminPaths = i.distFiles.filter((d) => d.path.split(/[\\/]/).some((seg) => /^admin/i.test(seg)));
    add(adminPaths.length ? 'fail' : 'pass', adminPaths.length
      ? `dist/ has admin files: ${adminPaths.slice(0, 5).map((d) => d.path).join(', ')}.`
      : `dist/ has no admin files (${i.distFiles.length} files checked).`);
    const marked = i.distFiles.filter((d) => d.text && ADMIN_MARKERS.some((m) => d.text!.includes(m)));
    add(marked.length ? 'fail' : 'pass', marked.length
      ? `dist/ contains admin panel code: ${marked.slice(0, 5).map((d) => d.path).join(', ')}.`
      : 'No admin panel code in dist/.');
    const secrets = i.secrets.filter((s) => s.length >= 8);
    const leaked = i.distFiles.filter((d) => d.text && secrets.some((s) => d.text!.includes(s)));
    if (!secrets.length) add('pass', 'No admin RPC key set, so none can be in dist/.');
    else add(leaked.length ? 'fail' : 'pass', leaked.length
      ? `The admin RPC URL or key is in dist/: ${leaked.slice(0, 5).map((d) => d.path).join(', ')}.`
      : 'The admin RPC URL and key are nowhere in dist/.');
  }
  return { ok: !f.some((x) => x.status === 'fail'), distChecked, findings: f };
}

/** KEY=VALUE lines of an env file (comments, blank lines and surrounding quotes handled). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** The RPC URL and, separately, its key: neither may appear in the build. */
export function secretsOf(rpcUrl: string | undefined): string[] {
  if (!rpcUrl?.trim()) return [];
  const out = [rpcUrl.trim()];
  try {
    const u = new URL(rpcUrl.trim());
    for (const [k, v] of u.searchParams) if (/key|token/i.test(k) && v) out.push(v);
    // Keys in the path (e.g. QuickNode's /<token>/).
    for (const seg of u.pathname.split('/')) if (seg.length >= 16) out.push(seg);
  } catch { /* not a URL: the raw value is still checked */ }
  return out;
}

const TEXT = /\.(js|mjs|cjs|css|html|json|txt|xml|map|svg|webmanifest)$/i;

function walk(dir: string, base = dir): { path: string; text: string | null }[] {
  const out: { path: string; text: string | null }[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push({ path: path.relative(base, full).split(path.sep).join('/'), text: TEXT.test(e.name) ? fs.readFileSync(full, 'utf8') : null });
  }
  return out;
}

const read = (p: string) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');

/** Reads the repository and asks git, then runs the checks. */
export function checkIsolation(projectRoot: string, secrets: string[]) {
  let envLocalIgnored: boolean | null = null;
  try {
    execFileSync('git', ['check-ignore', '-q', '.env.local'], { cwd: projectRoot, stdio: 'ignore' });
    envLocalIgnored = true;
  } catch (e) {
    envLocalIgnored = (e as { status?: number }).status === 1 ? false : null;
  }
  const dist = path.join(projectRoot, 'dist');
  return isolationFindings({
    viteConfig: read(path.join(projectRoot, 'vite.config.ts')),
    packageJson: read(path.join(projectRoot, 'package.json')),
    vercelJson: read(path.join(projectRoot, 'vercel.json')),
    vercelIgnore: fs.existsSync(path.join(projectRoot, '.vercelignore')) ? read(path.join(projectRoot, '.vercelignore')) : null,
    rootIndexHtml: read(path.join(projectRoot, 'index.html')),
    distFiles: fs.existsSync(dist) ? walk(dist) : null,
    secrets,
    envLocalIgnored,
  });
}
