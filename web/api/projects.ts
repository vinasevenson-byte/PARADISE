import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, requireAuthenticatedAdmin, sendJson } from './_lib/auth.js';
import {
  ensureParadiseSchema,
  getSql,
  mapDevCentralRowToParadiseProject,
} from './_lib/db.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const user = await requireAuthenticatedAdmin(req, res);
  if (!user) return;

  try {
    await ensureParadiseSchema();
    const sql = getSql();
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'GET') {
      const [rows, extras, vaults] = await Promise.all([
        sql`
          SELECT * FROM projects
          WHERE COALESCE(is_hidden, false) = false
          ORDER BY is_pinned DESC, COALESCE(last_commit_at, updated_at) DESC, name ASC
        `,
        sql`SELECT project_id, payload FROM paradise_project_extras`,
        sql`SELECT project_id FROM paradise_vaults WHERE owner_uid = ${user.uid}`,
      ]);

      const extraMap = new Map<string, Record<string, unknown>>();
      for (const e of extras) {
        extraMap.set(String(e.project_id), (e.payload as Record<string, unknown>) || {});
      }
      const vaultSet = new Set(vaults.map((v) => String(v.project_id)));

      const projects = rows.map((r) =>
        mapDevCentralRowToParadiseProject(
          r as Record<string, unknown>,
          extraMap.get(String(r.id)),
          vaultSet.has(String(r.id))
        )
      );

      sendJson(res, 200, { projects, source: 'neon-postgresql' });
      return;
    }

    if (method === 'POST' || method === 'PUT') {
      const p = await readJsonBody<Record<string, unknown>>(req);
      const id = String(p.id || '').trim();
      const name = String(p.name || '').trim();
      if (!id || !name) {
        sendJson(res, 400, { error: 'Campos id e name são obrigatórios.' });
        return;
      }

      const git = p.git as Record<string, unknown> | undefined;
      const vercel = p.vercel as Record<string, unknown> | undefined;
      const firebase = p.firebase as Record<string, unknown> | undefined;

      const source =
        git?.provider === 'gitlab'
          ? 'GitLab'
          : git?.provider === 'github'
            ? 'GitHub'
            : vercel
              ? 'Vercel'
              : 'Manual';

      const repoUrl = String(git?.webUrl || git?.cloneUrl || '').replace(/\.git$/, '');
      const deployUrl = String(vercel?.productionUrl || firebase?.hostingUrl || '');
      const state =
        p.status === 'archived' ? 'archived' : deployUrl ? 'online' : 'dev';
      const visibility = git?.isPrivate ? 'private' : 'public';
      const defaultBranch = String(git?.defaultBranch || 'main');
      const stack = Array.isArray(p.stack) ? p.stack.map(String) : [];
      const tech = String(git?.language || stack[0] || 'Outro');
      const tags = Array.isArray(p.tags) ? p.tags.map(String) : [];
      const isPinned = Boolean(p.favorite);
      const notes = String(p.notes || '');
      const localPath = String(p.localFolderName || '');
      const description = String(p.description || '');

      await sql`
        INSERT INTO projects (
          id, name, description, tech, source, repo_url, deploy_url, state,
          visibility, default_branch, is_manual, is_pinned, custom_notes, local_path, tags, updated_at
        ) VALUES (
          ${id}, ${name}, ${description}, ${tech}, ${source}, ${repoUrl}, ${deployUrl}, ${state},
          ${visibility}, ${defaultBranch}, ${true}, ${isPinned}, ${notes}, ${localPath}, ${tags}, NOW()
        )
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          tech = EXCLUDED.tech,
          repo_url = COALESCE(NULLIF(EXCLUDED.repo_url, ''), projects.repo_url),
          deploy_url = COALESCE(NULLIF(EXCLUDED.deploy_url, ''), projects.deploy_url),
          state = EXCLUDED.state,
          visibility = EXCLUDED.visibility,
          default_branch = EXCLUDED.default_branch,
          is_pinned = EXCLUDED.is_pinned,
          custom_notes = EXCLUDED.custom_notes,
          local_path = EXCLUDED.local_path,
          tags = EXCLUDED.tags,
          updated_at = NOW()
      `;

      // Guarda campos ricos específicos do PARADISE (firebase, gcp, setupCommands, accountId, etc.)
      const extraPayload = {
        slug: p.slug,
        status: p.status,
        stack: p.stack,
        accountId: p.accountId,
        git: p.git,
        vercel: p.vercel,
        firebase: p.firebase,
        gcp: p.gcp,
        setupCommands: p.setupCommands,
        notes: p.notes,
        localFolderName: p.localFolderName,
        hasEnvVault: Boolean(p.hasEnvVault),
        lastOpenedAt: p.lastOpenedAt,
      };

      await sql`
        INSERT INTO paradise_project_extras (project_id, payload, updated_at)
        VALUES (${id}, ${JSON.stringify(extraPayload)}::jsonb, NOW())
        ON CONFLICT (project_id) DO UPDATE SET
          payload = EXCLUDED.payload,
          updated_at = NOW()
      `;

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
      // Oculta na tabela projects para não quebrar referências históricas do DevCentral
      await sql`UPDATE projects SET is_hidden = true, updated_at = NOW() WHERE id = ${id}`;
      await sql`DELETE FROM paradise_project_extras WHERE project_id = ${id}`;
      await sql`DELETE FROM paradise_vaults WHERE owner_uid = ${user.uid} AND project_id = ${id}`;
      sendJson(res, 200, { ok: true, deleted: id });
      return;
    }

    sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno ao consultar o Neon PostgreSQL.',
    });
  }
}
