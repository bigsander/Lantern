/**
 * The admin panel's two local endpoints, served by its Vite dev server on 127.0.0.1 only:
 *   POST /__rpc               read-only JSON-RPC, forwarded to the mainnet RPC (the key stays here)
 *   GET  /__admin/isolation   the build-isolation checks (admin/server/isolation.ts)
 */
import type { Connect, Plugin } from 'vite';
import type { ServerResponse } from 'node:http';
import { checkIsolation } from './isolation.ts';
import { checkRpcRequest, isLocalOrigin, redactUrl, rpcRefusal, type Upstream } from './rpcProxy.ts';

const MAX_BODY = 1_000_000;
const TIMEOUT_MS = 30_000;

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
};

function readBody(req: Connect.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Request too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function adminServer(o: { upstream: Upstream; projectRoot: string; port: number; secrets: string[] }): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const url = (req.url ?? '').split('?')[0];
    if (url !== '/__rpc' && !url.startsWith('/__admin/')) return next();
    if (!isLocalOrigin(req.headers.origin, o.port)) return send(res, 403, { error: 'Only the local admin panel may call this.' });

    if (url === '/__admin/isolation' && req.method === 'GET') {
      try {
        return send(res, 200, checkIsolation(o.projectRoot, o.secrets));
      } catch (e) {
        return send(res, 500, { error: (e as Error).message });
      }
    }

    if (url === '/__rpc' && req.method === 'POST') {
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'JSON-RPC requests must be application/json.' });
      (async () => {
        let body: unknown;
        try {
          body = JSON.parse(await readBody(req));
        } catch (e) {
          return send(res, 400, { error: (e as Error).message || 'Invalid JSON.' });
        }
        const check = checkRpcRequest(body);
        if (!check.ok) return send(res, 200, rpcRefusal(body, check.error));
        try {
          const upstream = await fetch(o.upstream.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          res.statusCode = upstream.status;
          const retryAfter = upstream.headers.get('retry-after');
          if (retryAfter) res.setHeader('retry-after', retryAfter);
          res.setHeader('content-type', upstream.headers.get('content-type') ?? 'application/json');
          res.setHeader('cache-control', 'no-store');
          res.end(await upstream.text());
        } catch (e) {
          const cause = (e as { cause?: { code?: string; message?: string } }).cause;
          const why = [(e as Error).message, cause?.code ?? cause?.message].filter(Boolean).join(': ');
          console.warn(`[admin] RPC ${o.upstream.host} failed: ${redactUrl(why)}`);
          send(res, 502, { error: `The RPC (${o.upstream.host}) didn’t answer: ${redactUrl(why)}` });
        }
      })().catch(next);
      return;
    }
    send(res, 404, { error: 'Not found.' });
  };
  return { name: 'lantern-admin-local', configureServer: (server) => void server.middlewares.use(middleware) };
}
