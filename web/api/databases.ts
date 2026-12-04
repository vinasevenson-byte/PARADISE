import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, requireAuthenticatedAdmin, sendJson, sendServerError } from './_lib/auth.js';
import { ensureParadiseSchema, getSql } from './_lib/db.js';

function getNeonSelfMetadata(): Record<string, unknown> | null {
  const raw = process.env.DATABASE_URL;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const now = new Date().toISOString();
    return {
      id: 'db-neon-devcentral-paradise',
      name: 'Neon PostgreSQL (Base Principal DevCentral / PARADISE)',
      slug: 'neon-paradise-principal',
      engine: 'postgresql',
      environment: 'prod',
      provider: 'neon',
      host: u.hostname,
      port: Number(u.port || 5432),
      databaseName: u.pathname.replace(/^\/+/, '') || 'neondb',
      username: decodeURIComponent(u.username || 'neondb_owner'),
      sslMode: u.searchParams.get('sslmode') || 'require',
      consoleUrl: 'https://console.neon.tech/',
      notes:
        'Banco PostgreSQL principal compartilhado entre DevCentral e PARADISE (42+ projetos e telemetria de VMs). Senha protegida no servidor (DATABASE_URL).',
      createdAt: now,
      updatedAt: now,
    };
  } catch {
    return null;
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const user = await requireAuthenticatedAdmin(req, res);
  if (!user) return;

  try {
    await ensureParadiseSchema();
    const sql = getSql();
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET') {
      const rows = await sql`
        SELECT payload FROM paradise_databases
        WHERE owner_uid = ${user.uid}
        ORDER BY updated_at DESC
      `;
      let databases = rows.map((r) => r.payload as Record<string, unknown>);
      if (databases.length === 0) {
        const selfMeta = getNeonSelfMetadata();
        if (selfMeta) {
          await sql`
            INSERT INTO paradise_databases (id, owner_uid, payload, updated_at)
            VALUES (${String(selfMeta.id)}, ${user.uid}, ${JSON.stringify(selfMeta)}::jsonb, NOW())
            ON CONFLICT (id) DO NOTHING
          `;
          databases = [selfMeta];
        }
      }
      sendJson(res, 200, { databases });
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
        INSERT INTO paradise_databases (id, owner_uid, payload, updated_at)
        VALUES (${id}, ${user.uid}, ${JSON.stringify(body)}::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE SET
          payload = EXCLUDED.payload,
          updated_at = NOW()
        WHERE paradise_databases.owner_uid = EXCLUDED.owner_uid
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
      await sql`DELETE FROM paradise_databases WHERE id = ${id} AND owner_uid = ${user.uid}`;
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    sendServerError(res, err, 'Erro interno em databases.');
  }
}
