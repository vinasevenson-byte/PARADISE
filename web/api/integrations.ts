import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, requireAuthenticatedAdmin, sendJson } from './_lib/auth.js';
import { ensureParadiseSchema, getSql } from './_lib/db.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const user = await requireAuthenticatedAdmin(req, res);
  if (!user) return;

  try {
    await ensureParadiseSchema();
    const sql = getSql();
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET') {
      const rows = await sql`
        SELECT payload FROM paradise_integrations
        WHERE owner_uid = ${user.uid}
      `;
      sendJson(res, 200, { integrations: rows.map((r) => r.payload) });
      return;
    }

    if (method === 'POST' || method === 'PUT') {
      const body = await readJsonBody<Record<string, unknown>>(req);
      const provider = String(body.provider || '').trim();
      if (!provider) {
        sendJson(res, 400, { error: 'Campo provider obrigatório.' });
        return;
      }
      await sql`
        INSERT INTO paradise_integrations (owner_uid, provider, payload, updated_at)
        VALUES (${user.uid}, ${provider}, ${JSON.stringify(body)}::jsonb, NOW())
        ON CONFLICT (owner_uid, provider) DO UPDATE SET
          payload = EXCLUDED.payload,
          updated_at = NOW()
      `;
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'DELETE') {
      const url = new URL(req.url || '/', 'http://localhost');
      const provider = url.searchParams.get('provider') || '';
      if (!provider) {
        sendJson(res, 400, { error: 'Informe ?provider=...' });
        return;
      }
      await sql`
        DELETE FROM paradise_integrations
        WHERE owner_uid = ${user.uid} AND provider = ${provider}
      `;
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno em integrations.',
    });
  }
}
