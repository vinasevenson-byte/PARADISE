import net from 'node:net';
import { lookup } from 'node:dns/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, requireAuthenticatedAdmin, sendJson } from './_lib/auth.js';

const ALLOWED_PORTS = new Set([1433, 1521, 3306, 5432, 5433, 6379, 6432, 27017]);

/** Bloqueia loopback, redes privadas, link-local (metadata 169.254.169.254), CGNAT e multicast. */
function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isBlockedAddress(v6.slice(7));
  return (
    v6 === '::' || v6 === '::1' ||
    v6.startsWith('fc') || v6.startsWith('fd') ||
    v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb') ||
    v6.startsWith('ff')
  );
}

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
    if (!Number.isInteger(port) || !ALLOWED_PORTS.has(port)) {
      sendJson(res, 400, {
        reachable: false,
        error: `Porta não permitida. Use uma porta de banco: ${[...ALLOWED_PORTS].join(', ')}.`,
      });
      return;
    }

    let address: string;
    try {
      address = (await lookup(host)).address;
    } catch {
      sendJson(res, 200, { reachable: false, latencyMs: 0, error: 'Não foi possível resolver o host.', host, port });
      return;
    }
    if (isBlockedAddress(address)) {
      sendJson(res, 400, { reachable: false, error: 'Endereços internos/privados não podem ser testados.' });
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
        socket.connect(port, address);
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
      error: err instanceof SyntaxError ? 'JSON inválido.' : 'Erro ao testar conexão.',
    });
  }
}
