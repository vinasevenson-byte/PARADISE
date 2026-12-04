import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, requireAuthenticatedAdmin, sendJson, sendServerError } from './_lib/auth.js';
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
        SELECT payload FROM paradise_accounts
        WHERE owner_uid = ${user.uid}
        ORDER BY updated_at DESC
      `;
      sendJson(res, 200, { accounts: rows.map((r) => r.payload) });
      return;
    }

    if (method === 'POST' || method === 'PUT') {
      const body = await readJsonBody<Record<string, unknown>>(req);
      const id = String(body.id || '').trim();
      if (!id) {
        sendJson(res, 400, { error: 'Campo id obrigatório.' });
        return;
      }
      const saved = await sql`
        INSERT INTO paradise_accounts (id, owner_uid, payload, updated_at)
        VALUES (${id}, ${user.uid}, ${JSON.stringify(body)}::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE SET
          payload = EXCLUDED.payload,
          updated_at = NOW()
        WHERE paradise_accounts.owner_uid = EXCLUDED.owner_uid
        RETURNING id
      `;
      if (saved.length === 0) {
        sendJson(res, 409, { error: 'Já existe um registro com este id pertencente a outro usuário.' });
        return;
      }
      sendJson(res, 200, { ok: true, id });
      return;
    }

    if (method === 'DELETE') {
      const url = new URL(req.url || '/', 'http://localhost');
      const id = url.searchParams.get('id') || '';
      if (!id) {
        sendJson(res, 400, { error: 'Informe ?id=...' });
        return;
      }
      await sql`DELETE FROM paradise_accounts WHERE id = ${id} AND owner_uid = ${user.uid}`;
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    sendServerError(res, err, 'Erro interno em accounts.');
  }
}
