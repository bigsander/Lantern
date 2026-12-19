// The admin panel's local server: read-only RPC proxy rules, .env.local handling, build isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { checkRpcRequest, isLocalOrigin, PUBLIC_MAINNET_RPC, redactUrl, rpcRefusal, upstreamFor } from '../../admin/server/rpcProxy.ts';
import { adminEnv, LEGACY_PROTOCOL_WALLET } from '../../admin/server/env.ts';
import { checkIsolation, isolationFindings, parseEnvFile, secretsOf, type IsolationInput } from '../../admin/server/isolation.ts';
import { PRESALE_SQUADS_MULTISIG, PRESALE_SQUADS_URL, PRESALE_WALLET_ADDRESS } from '../../src/config/presale.ts';

const KEY = '1a2b3c4d-5e6f-7a8b-9c0d-ef1234567890';
const HELIUS = `https://mainnet.helius-rpc.com/?api-key=${KEY}`;

test('proxy: reads pass, anything that could send, sign or spend is refused (in a batch too)', () => {
  assert.deepEqual(checkRpcRequest({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [] }), { ok: true });
  assert.deepEqual(checkRpcRequest([{ method: 'getSlot' }, { method: 'getTransaction' }]), { ok: true });
  for (const method of ['sendTransaction', 'simulateTransaction', 'requestAirdrop', 'sendRawTransaction', 'getLatestBlockhash']) {
    const r = checkRpcRequest({ method });
    assert.equal(r.ok, false, method);
  }
  assert.equal(checkRpcRequest([{ method: 'getSlot' }, { method: 'sendTransaction' }]).ok, false, 'one write refuses the batch');
  assert.equal(checkRpcRequest([]).ok, false);
  assert.equal(checkRpcRequest('getSlot').ok, false);
  const refusal = rpcRefusal([{ id: 7, method: 'sendTransaction' }], 'no') as { id: number; error: { code: number } }[];
  assert.deepEqual([refusal[0].id, refusal[0].error.code], [7, -32601]);
});

test('proxy: only the panel’s own page may call it', () => {
  assert.equal(isLocalOrigin('http://127.0.0.1:4173', 4173), true);
  assert.equal(isLocalOrigin('http://localhost:4173', 4173), true);
  assert.equal(isLocalOrigin(undefined, 4173), true, 'same-origin GET / non-browser');
  assert.equal(isLocalOrigin('https://evil.example', 4173), false);
  assert.equal(isLocalOrigin('http://127.0.0.1:5173', 4173), false, 'not even the site’s own dev server');
});

test('upstream: mainnet https only, placeholders and test networks fall back to the public RPC', () => {
  assert.deepEqual(upstreamFor(HELIUS), { url: HELIUS, host: 'mainnet.helius-rpc.com', configured: true, problem: null });
  for (const [raw, problem] of [
    ['', null],
    ['http://mainnet.helius-rpc.com/?api-key=x', /https/],
    ['https://devnet.helius-rpc.com/?api-key=x', /test network/],
    ['https://mainnet.helius-rpc.com/?api-key=YOUR_HELIUS_API_KEY', /placeholder/],
    ['not a url', /valid URL/],
  ] as const) {
    const u = upstreamFor(raw);
    assert.equal(u.url, PUBLIC_MAINNET_RPC, raw);
    assert.equal(u.configured, false);
    if (problem) assert.match(u.problem!, problem);
    else assert.equal(u.problem, null);
  }
  assert.equal(redactUrl(HELIUS), 'https://mainnet.helius-rpc.com/?api-key=…');
});

test('.env.local: defaults from src/config/presale.ts; the page never gets the RPC URL or key', () => {
  const d = adminEnv({});
  assert.equal(d.public.presaleVault, PRESALE_WALLET_ADDRESS);
  assert.equal(d.public.presaleMultisig, PRESALE_SQUADS_MULTISIG);
  assert.equal(d.public.presaleSquadsUrl, PRESALE_SQUADS_URL);
  assert.equal(d.public.legacyWallet, LEGACY_PROTOCOL_WALLET);
  assert.equal(d.public.treasuryVault, null);
  assert.equal(d.public.rpcConfigured, false);

  const e = adminEnv({ VITE_ADMIN_RPC_URL: HELIUS, VITE_TREASURY_SQUADS_VAULT: '' });
  assert.equal(e.public.rpcConfigured, true);
  assert.equal(e.public.rpcHost, 'mainnet.helius-rpc.com');
  assert.ok(!JSON.stringify(e.public).includes(KEY), 'no key in what the page gets');
  assert.ok(!JSON.stringify(e.public).includes('api-key'));
  assert.deepEqual(e.secrets, [HELIUS, KEY]);
});

test('.env.local: bad addresses fall back with a warning; anything that looks like a private key is rejected', () => {
  const bad = adminEnv({ VITE_PRESALE_VAULT: 'nope', VITE_PRESALE_SQUADS_URL: 'https://evil.example/squads' });
  assert.equal(bad.public.presaleVault, PRESALE_WALLET_ADDRESS);
  assert.equal(bad.public.presaleSquadsUrl, PRESALE_SQUADS_URL);
  assert.equal(bad.public.problems.length, 2);
  const base58Key = '5'.repeat(88);
  const secret = adminEnv({ VITE_LEGACY_PROTOCOL_WALLET: base58Key, VITE_TREASURY_SQUADS_VAULT: Array(12).fill('word').join(' ') });
  assert.equal(secret.public.legacyWallet, LEGACY_PROTOCOL_WALLET, 'never used');
  assert.equal(secret.public.treasuryVault, null);
  assert.equal(secret.public.problems.filter((p) => /private key or seed phrase/.test(p)).length, 2);
  assert.ok(!JSON.stringify(secret.public).includes(base58Key));
});

test('env file parsing and the secrets to look for in dist/', () => {
  assert.deepEqual(parseEnvFile('# c\nA=1\n export B = "two words" \nC=\'x=y\'\n\nbad line\n'), { A: '1', B: 'two words', C: 'x=y' });
  assert.deepEqual(secretsOf(HELIUS), [HELIUS, KEY]);
  const token = 'abcdef0123456789abcdef'; // fake
  assert.deepEqual(secretsOf(`https://x.quiknode.pro/${token}/`), [`https://x.quiknode.pro/${token}/`, token]);
  assert.deepEqual(secretsOf(''), []);
});

const clean: IsolationInput = {
  viteConfig: "export default defineConfig({ server: { port: 5173 } });",
  packageJson: JSON.stringify({ scripts: { build: 'tsc --noEmit && vite build', admin: 'vite --config admin/vite.config.ts' } }),
  vercelJson: JSON.stringify({ outputDirectory: 'dist' }),
  vercelIgnore: 'node_modules\nadmin/\n',
  rootIndexHtml: '<script type="module" src="/src/main.tsx"></script>',
  distFiles: [{ path: 'index.html', text: '<div id="root"></div>' }, { path: 'assets/index-abc.js', text: 'console.log(1)' }],
  secrets: [KEY],
  envLocalIgnored: true,
};

test('isolation: a clean build passes; each way admin/ could leak fails', () => {
  const ok = isolationFindings(clean);
  assert.equal(ok.ok, true, ok.findings.map((f) => f.text).join('\n'));
  assert.equal(ok.distChecked, true);
  const fails = (over: Partial<IsolationInput>) => isolationFindings({ ...clean, ...over }).ok === false;
  assert.ok(fails({ viteConfig: "build: { rollupOptions: { input: ['index.html', 'admin/index.html'] } }" }));
  assert.ok(fails({ packageJson: JSON.stringify({ scripts: { build: 'vite build && cp -r admin/ dist/' } }) }));
  assert.ok(fails({ vercelJson: JSON.stringify({ functions: { 'api/*.ts': { includeFiles: 'admin/**' } } }) }));
  assert.ok(fails({ distFiles: [{ path: 'admin/index.html', text: '' }] }));
  assert.ok(fails({ distFiles: [{ path: 'assets/x.js', text: 'const LANTERN_ADMIN_LOCAL_ONLY = true' }] }));
  assert.ok(fails({ distFiles: [{ path: 'assets/x.js', text: `fetch("https://mainnet.helius-rpc.com/?api-key=${KEY}")` }] }));
  assert.ok(fails({ envLocalIgnored: false }));
  const noDist = isolationFindings({ ...clean, distFiles: null });
  assert.deepEqual([noDist.ok, noDist.distChecked], [true, false]);
  assert.equal(isolationFindings({ ...clean, vercelIgnore: null }).findings.find((f) => /vercelignore/.test(f.text))?.status, 'warn');
});

test('isolation of this repository: build settings never reference admin/, .env.local is git-ignored', () => {
  const root = path.resolve(import.meta.dirname, '..', '..');
  const r = checkIsolation(root, []);
  const fails = r.findings.filter((f) => f.status === 'fail');
  assert.deepEqual(fails, [], fails.map((f) => f.text).join('\n'));
  assert.ok(r.findings.some((f) => f.status === 'pass' && /\.env\.local is ignored by git/.test(f.text)));
});
