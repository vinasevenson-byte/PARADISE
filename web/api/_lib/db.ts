import { neon } from '@neondatabase/serverless';

export function getSql() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL não configurada no ambiente do servidor.');
  }
  return neon(url);
}

let paradiseSchemaReady: Promise<void> | null = null;

/**
 * Garante as tabelas auxiliares do PARADISE no mesmo Neon PostgreSQL do DevCentral,
 * SEM modificar nem quebrar nenhuma tabela existente do DevCentral (`projects`, `sotc_*`, etc.).
 */
export async function ensureParadiseSchema(): Promise<void> {
  if (!paradiseSchemaReady) {
    paradiseSchemaReady = (async () => {
      const sql = getSql();
      await sql`
        CREATE TABLE IF NOT EXISTS paradise_accounts (
          id TEXT PRIMARY KEY,
          owner_uid TEXT NOT NULL,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS paradise_databases (
          id TEXT PRIMARY KEY,
          owner_uid TEXT NOT NULL,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS paradise_vaults (
          project_id TEXT NOT NULL,
          owner_uid TEXT NOT NULL,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (owner_uid, project_id)
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS paradise_user_profiles (
          owner_uid TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS paradise_integrations (
          owner_uid TEXT NOT NULL,
          provider TEXT NOT NULL,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (owner_uid, provider)
        );
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS paradise_project_extras (
          project_id TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `;
    })().catch((err) => {
      paradiseSchemaReady = null;
      throw err;
    });
  }
  await paradiseSchemaReady;
}

function slugify(input: string): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function parseGitUrl(repoUrl: string, source: string, defaultBranch: string, visibility: string, tech: string) {
  if (!repoUrl) return undefined;
  const clean = repoUrl.trim().replace(/\.git$/, '');
  const m = clean.match(/^https?:\/\/([^/]+)\/(.+?)\/([^/]+)$/);
  const isGitLab = clean.toLowerCase().includes('gitlab') || source === 'GitLab';
  const host = m?.[1] || (isGitLab ? 'gitlab.com' : 'github.com');
  const owner = m?.[2] || '';
  const repo = m?.[3] || '';
  return {
    provider: isGitLab ? 'gitlab' : 'github',
    owner: owner || 'repo',
    repo: repo || slugify(clean),
    cloneUrl: `${clean}.git`,
    sshUrl: owner && repo ? `git@${host}:${owner}/${repo}.git` : undefined,
    webUrl: clean,
    defaultBranch: defaultBranch || 'main',
    isPrivate: visibility === 'private',
    language: tech && tech !== 'Outro' ? tech : undefined,
  };
}

/**
 * Converte uma linha da tabela `projects` do DevCentral + metadados extras do PARADISE
 * para o formato unificado `Project` do Dashboard PARADISE.
 */
export function mapDevCentralRowToParadiseProject(
  row: Record<string, unknown>,
  extra?: Record<string, unknown>,
  hasVault = false
): Record<string, unknown> {
  const id = String(row.id);
  const name = String(row.name || 'Sem nome');
  const source = String(row.source || 'GitHub');
  const repoUrl = String(row.repo_url || '');
  const deployUrl = String(row.deploy_url || '');
  const state = String(row.state || 'dev');
  const visibility = String(row.visibility || 'public');
  const defaultBranch = String(row.default_branch || 'main');
  const tech = String(row.tech || '');
  const framework = String(row.framework || '');
  const vercelProjectId = String(row.vercel_project_id || '');
  const vercelAccounts = Array.isArray(row.vercel_accounts)
    ? row.vercel_accounts.map(String)
    : [];
  const tags = Array.isArray(row.tags) ? row.tags.map(String) : [];

  const status =
    state === 'archived' ? 'archived' : state === 'online' || state === 'dev' ? 'active' : 'active';

  const gitFromRow = parseGitUrl(repoUrl, source, defaultBranch, visibility, tech);

  const hasVercel =
    source === 'Vercel' ||
    Boolean(vercelProjectId) ||
    vercelAccounts.length > 0 ||
    deployUrl.includes('vercel.app');

  const vercelFromRow = hasVercel
    ? {
        projectId: vercelProjectId || undefined,
        projectName: name,
        teamSlug: vercelAccounts[0] || undefined,
        dashboardUrl: `https://vercel.com/dashboard?search=${encodeURIComponent(name)}`,
        productionUrl: deployUrl || undefined,
        framework: framework || undefined,
      }
    : undefined;

  const hasFirebaseHosting =
    deployUrl.includes('web.app') || deployUrl.includes('firebaseapp.com');

  const firebaseFromRow = hasFirebaseHosting
    ? {
        projectId: deployUrl.replace(/^https?:\/\//, '').split('.')[0],
        consoleUrl: `https://console.firebase.google.com/project/${deployUrl
          .replace(/^https?:\/\//, '')
          .split('.')[0]}/overview`,
        hostingUrl: deployUrl,
      }
    : undefined;

  const stackSet = new Set<string>();
  if (tech && tech !== 'Outro') stackSet.add(tech);
  if (framework) stackSet.add(framework);
  if (Array.isArray(extra?.stack)) {
    for (const s of extra.stack) stackSet.add(String(s));
  }

  return {
    id,
    name,
    slug: String(extra?.slug || slugify(name) || id),
    description: String(row.description || '') || undefined,
    status: (extra?.status as string) || status,
    favorite: Boolean(row.is_pinned),
    tags: tags.length > 0 ? tags : vercelAccounts.map((a) => `vercel:${a}`),
    stack: Array.from(stackSet),
    accountId: (extra?.accountId as string) || undefined,
    git: extra?.git || gitFromRow,
    vercel: extra?.vercel || vercelFromRow,
    firebase: extra?.firebase || firebaseFromRow,
    gcp: extra?.gcp || undefined,
    setupCommands: (extra?.setupCommands as string[]) || undefined,
    notes: String(row.custom_notes || '') || (extra?.notes as string) || undefined,
    localFolderName: String(row.local_path || '') || (extra?.localFolderName as string) || undefined,
    hasEnvVault: hasVault || Boolean(extra?.hasEnvVault),
    lastOpenedAt: (extra?.lastOpenedAt as string) || undefined,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}
