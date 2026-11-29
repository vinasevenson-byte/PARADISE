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
    const url = new URL(req.url || '/', 'http://localhost');

    if (method === 'GET') {
      const projectId = url.searchParams.get('projectId') || '';
      if (!projectId) {
        sendJson(res, 400, { error: 'Informe ?projectId=...' });
        return;
      }
      const rows = await sql`
        SELECT payload FROM paradise_vaults
        WHERE owner_uid = ${user.uid} AND project_id = ${projectId}
        LIMIT 1
      `;
      sendJson(res, 200, { vault: rows[0]?.payload || null });
      return;
    }

    if (method === 'POST' || method === 'PUT') {
      const body = await readJsonBody<Record<string, unknown>>(req);
      const projectId = String(body.projectId || '').trim();
      if (!projectId) {
        sendJson(res, 400, { error: 'Campo projectId obrigatório.' });
        return;
      }
      await sql`
        INSERT INTO paradise_vaults (project_id, owner_uid, payload, updated_at)
        VALUES (${projectId}, ${user.uid}, ${JSON.stringify(body)}::jsonb, NOW())
        ON CONFLICT (owner_uid, project_id) DO UPDATE SET
          payload = EXCLUDED.payload,
          updated_at = NOW()
      `;
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'DELETE') {
      const projectId = url.searchParams.get('projectId') || '';
      if (!projectId) {
        sendJson(res, 400, { error: 'Informe ?projectId=...' });
        return;
      }
      await sql`
        DELETE FROM paradise_vaults
        WHERE owner_uid = ${user.uid} AND project_id = ${projectId}
      `;
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno em vaults.',
    });
  }
}
