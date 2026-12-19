/**
 * A local JSON-RPC server for tests, so the real web3.js clients (and their response checks) run
 * against canned answers. `handler(method, params)` returns `{ result }` or `{ error: { code, message } }`;
 * every call is recorded in `calls`.
 */
import http from 'node:http';

export async function stubRpc(handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = async ({ id, method, params = [] }) => {
      calls.push({ method, params });
      const r = (await handler(method, params)) ?? { error: { code: -32601, message: `stub RPC: no answer for ${method}` } };
      return 'error' in r ? { jsonrpc: '2.0', id, error: r.error } : { jsonrpc: '2.0', id, result: r.result };
    };
    const request = JSON.parse(body);
    const out = Array.isArray(request) ? await Promise.all(request.map(answer)) : await answer(request);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
