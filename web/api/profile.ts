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
        SELECT payload FROM paradise_user_profiles
        WHERE owner_uid = ${user.uid}
        LIMIT 1
      `;
      sendJson(res, 200, { profile: rows[0]?.payload || null });
      return;
    }

    if (method === 'POST' || method === 'PUT') {
      const body = await readJsonBody<Record<string, unknown>>(req);
      const existing = await sql`
        SELECT payload FROM paradise_user_profiles
        WHERE owner_uid = ${user.uid}
        LIMIT 1
      `;
      const merged = {
        ...((existing[0]?.payload as Record<string, unknown>) || {}),
        ...body,
        updatedAt: new Date().toISOString(),
      };
      await sql`
        INSERT INTO paradise_user_profiles (owner_uid, payload, updated_at)
        VALUES (${user.uid}, ${JSON.stringify(merged)}::jsonb, NOW())
        ON CONFLICT (owner_uid) DO UPDATE SET
          payload = EXCLUDED.payload,
          updated_at = NOW()
      `;
      sendJson(res, 200, { ok: true, profile: merged });
      return;
    }

    sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno em profile.',
    });
  }
}
