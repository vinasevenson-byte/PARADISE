import net from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, requireAuthenticatedAdmin, sendJson } from './_lib/auth.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const user = await requireAuthenticatedAdmin(req, res);
  if (!user) return;

  if ((req.method || 'GET').toUpperCase() !== 'POST') {
    sendJson(res, 405, { error: 'Use POST.' });
    return;
  }

  try {
    const body = await readJsonBody<{ host?: string; port?: number }>(req);
    const host = String(body.host || '').trim();
    const port = Number(body.port || 5432);

    if (!host || host.length > 255 || !/^[a-zA-Z0-9._:-]+$/.test(host)) {
      sendJson(res, 400, { reachable: false, error: 'Servidor inválido.' });
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      sendJson(res, 400, { reachable: false, error: 'Porta inválida.' });
      return;
    }

    const start = Date.now();
    const result = await new Promise<{ reachable: boolean; latencyMs: number; error?: string }>(
      (resolve) => {
        const socket = new net.Socket();
        let settled = false;
        const done = (reachable: boolean, error?: string) => {
          if (settled) return;
          settled = true;
          socket.destroy();
          resolve({ reachable, latencyMs: Math.max(1, Date.now() - start), error });
        };
        socket.setTimeout(3500);
        socket.once('connect', () => done(true));
        socket.once('timeout', () => done(false, 'Tempo limite esgotado (3.5s)'));
        socket.once('error', (err) => done(false, err.message));
        socket.connect(port, host);
      }
    );

    sendJson(res, 200, {
      ...result,
      host,
      port,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    sendJson(res, 400, {
      reachable: false,
      error: err instanceof Error ? err.message : 'Erro ao testar conexão.',
    });
  }
}
