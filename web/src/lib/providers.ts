import type { IntegrationProvider, Project, SyncCandidate } from '../types';
import { slugify } from './commands';

function matchExistingProject(
  name: string,
  slug: string,
  gitFullName: string | undefined,
  existing: Project[]
): string | undefined {
  const lowerSlug = slug.toLowerCase();
  const lowerName = name.toLowerCase();

  for (const p of existing) {
    if (gitFullName && p.git) {
      const existingFull = `${p.git.owner}/${p.git.repo}`.toLowerCase();
      if (existingFull === gitFullName.toLowerCase()) return p.id;
    }
    if (p.slug.toLowerCase() === lowerSlug) return p.id;
    if (p.name.toLowerCase() === lowerName) return p.id;
    if (p.git?.repo.toLowerCase() === lowerSlug) return p.id;
  }
  return undefined;
}

/**
 * Busca todos os repositórios do usuário autenticado no GitHub (públicos e privados).
 */
export async function fetchGitHubRepos(
  token: string,
  existingProjects: Project[]
): Promise<SyncCandidate[]> {
  const results: SyncCandidate[] = [];
  let page = 1;

  while (page <= 5) {
    const res = await fetch(
      `https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${token.trim()}`,
          Accept: 'application/vnd.github+json',
        },
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`GitHub API (${res.status}): ${errText.slice(0, 200)}`);
    }

    const repos = (await res.json()) as Array<{
      id: number;
      name: string;
      full_name: string;
      owner: { login: string };
      description: string | null;
      clone_url: string;
      ssh_url: string;
      html_url: string;
      default_branch: string;
      private: boolean;
      language: string | null;
      pushed_at: string | null;
    }>;

    if (repos.length === 0) break;

    for (const r of repos) {
      const slug = slugify(r.name);
      results.push({
        key: `github:${r.full_name}`,
        provider: 'github',
        name: r.name,
        slug,
        description: r.description || undefined,
        git: {
          provider: 'github',
          owner: r.owner.login,
          repo: r.name,
          cloneUrl: r.clone_url,
          sshUrl: r.ssh_url,
          webUrl: r.html_url,
          defaultBranch: r.default_branch,
          isPrivate: r.private,
          language: r.language || undefined,
          lastPushedAt: r.pushed_at || undefined,
        },
        matchedProjectId: matchExistingProject(r.name, slug, r.full_name, existingProjects),
        selected: true,
      });
    }

    if (repos.length < 100) break;
    page++;
  }

  return results;
}

/**
 * Busca todos os projetos do usuário no GitLab (gitlab.com ou instância self-hosted).
 */
export async function fetchGitLabProjects(
  token: string,
  existingProjects: Project[],
  baseUrl = 'https://gitlab.com'
): Promise<SyncCandidate[]> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const results: SyncCandidate[] = [];
  let page = 1;

  while (page <= 5) {
    const res = await fetch(
      `${cleanBase}/api/v4/projects?membership=true&simple=false&order_by=last_activity_at&per_page=100&page=${page}`,
      {
        headers: {
          'PRIVATE-TOKEN': token.trim(),
        },
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`GitLab API (${res.status}): ${errText.slice(0, 200)}`);
    }

    const projects = (await res.json()) as Array<{
      id: number;
      name: string;
      path: string;
      path_with_namespace: string;
      namespace: { full_path: string };
      description: string | null;
      http_url_to_repo: string;
      ssh_url_to_repo: string;
      web_url: string;
      default_branch: string | null;
      visibility: string;
      last_activity_at: string | null;
    }>;

    if (projects.length === 0) break;

    for (const p of projects) {
      const slug = slugify(p.path || p.name);
      results.push({
        key: `gitlab:${p.path_with_namespace}`,
        provider: 'gitlab',
        name: p.name,
        slug,
        description: p.description || undefined,
        git: {
          provider: 'gitlab',
          owner: p.namespace?.full_path || '',
          repo: p.path,
          cloneUrl: p.http_url_to_repo,
          sshUrl: p.ssh_url_to_repo,
          webUrl: p.web_url,
          defaultBranch: p.default_branch || 'main',
          isPrivate: p.visibility !== 'public',
          lastPushedAt: p.last_activity_at || undefined,
        },
        matchedProjectId: matchExistingProject(p.name, slug, p.path_with_namespace, existingProjects),
        selected: true,
      });
    }

    if (projects.length < 100) break;
    page++;
  }

  return results;
}

/**
 * Busca projetos da conta/time na Vercel via API v9.
 */
export async function fetchVercelProjects(
  token: string,
  existingProjects: Project[],
  teamId?: string
): Promise<SyncCandidate[]> {
  const qs = teamId ? `?limit=100&teamId=${encodeURIComponent(teamId)}` : '?limit=100';
  const res = await fetch(`https://api.vercel.com/v9/projects${qs}`, {
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Vercel API (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    projects: Array<{
      id: string;
      name: string;
      framework?: string | null;
      link?: { type?: string; org?: string; repo?: string };
      latestDeployments?: Array<{ alias?: string[]; url?: string }>;
      targets?: { production?: { alias?: string[]; url?: string } };
    }>;
  };

  return (data.projects || []).map((p) => {
    const slug = slugify(p.name);
    const linkedFull = p.link?.org && p.link?.repo ? `${p.link.org}/${p.link.repo}` : undefined;
    const prodAlias =
      p.targets?.production?.alias?.[0] ||
      p.latestDeployments?.[0]?.alias?.[0] ||
      p.targets?.production?.url;
    const prodUrl = prodAlias
      ? prodAlias.startsWith('http')
        ? prodAlias
        : `https://${prodAlias}`
      : undefined;

    return {
      key: `vercel:${p.id}`,
      provider: 'vercel' as const,
      name: p.name,
      slug,
      vercel: {
        projectId: p.id,
        projectName: p.name,
        dashboardUrl: `https://vercel.com/dashboard?search=${encodeURIComponent(p.name)}`,
        productionUrl: prodUrl,
        framework: p.framework || undefined,
      },
      matchedProjectId: matchExistingProject(p.name, slug, linkedFull, existingProjects),
      selected: true,
    };
  });
}

/**
 * Busca projetos do Firebase via Firebase Management REST API usando OAuth Access Token
 * (pode ser gerado via `gcloud auth print-access-token` ou `firebase login:ci` / OAuth).
 */
export async function fetchFirebaseProjects(
  accessToken: string,
  existingProjects: Project[]
): Promise<SyncCandidate[]> {
  const res = await fetch('https://firebase.googleapis.com/v1beta1/projects?pageSize=100', {
    headers: {
      Authorization: `Bearer ${accessToken.trim()}`,
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firebase API (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    results?: Array<{
      projectId: string;
      projectNumber?: string;
      displayName?: string;
      resources?: { hostingSite?: string };
    }>;
  };

  return (data.results || []).map((p) => {
    const display = p.displayName || p.projectId;
    const slug = slugify(p.projectId);
    const hostingSite = p.resources?.hostingSite || p.projectId;

    return {
      key: `firebase:${p.projectId}`,
      provider: 'firebase' as const,
      name: display,
      slug,
      firebase: {
        projectId: p.projectId,
        displayName: display,
        consoleUrl: `https://console.firebase.google.com/project/${p.projectId}/overview`,
        hostingUrl: `https://${hostingSite}.web.app`,
      },
      gcp: {
        projectId: p.projectId,
        projectNumber: p.projectNumber,
        consoleUrl: `https://console.cloud.google.com/home/dashboard?project=${p.projectId}`,
      },
      matchedProjectId: matchExistingProject(display, slug, undefined, existingProjects),
      selected: true,
    };
  });
}

/**
 * Busca projetos do Google Cloud via Cloud Resource Manager REST API usando OAuth Access Token.
 */
export async function fetchGcpProjects(
  accessToken: string,
  existingProjects: Project[]
): Promise<SyncCandidate[]> {
  const res = await fetch(
    'https://cloudresourcemanager.googleapis.com/v1/projects?filter=lifecycleState:ACTIVE&pageSize=100',
    {
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
      },
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Cloud API (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    projects?: Array<{
      projectId: string;
      projectNumber?: string;
      name?: string;
    }>;
  };

  return (data.projects || []).map((p) => {
    const display = p.name || p.projectId;
    const slug = slugify(p.projectId);

    return {
      key: `gcp:${p.projectId}`,
      provider: 'gcp' as const,
      name: display,
      slug,
      gcp: {
        projectId: p.projectId,
        projectNumber: p.projectNumber,
        consoleUrl: `https://console.cloud.google.com/home/dashboard?project=${p.projectId}`,
      },
      matchedProjectId: matchExistingProject(display, slug, undefined, existingProjects),
      selected: true,
    };
  });
}

export const PROVIDER_META: Record<
  IntegrationProvider,
  {
    name: string;
    tokenLabel: string;
    tokenPlaceholder: string;
    helpUrl: string;
    helpHint: string;
  }
> = {
  github: {
    name: 'GitHub',
    tokenLabel: 'Personal Access Token (classic ou fine-grained)',
    tokenPlaceholder: 'ghp_... ou github_pat_...',
    helpUrl: 'https://github.com/settings/tokens',
    helpHint: 'Permissão recomendada: repo (read) para listar repositórios públicos e privados.',
  },
  gitlab: {
    name: 'GitLab',
    tokenLabel: 'Personal Access Token',
    tokenPlaceholder: 'glpat-...',
    helpUrl: 'https://gitlab.com/-/user_settings/personal_access_tokens',
    helpHint: 'Escopo recomendado: read_api para listar seus projetos.',
  },
  vercel: {
    name: 'Vercel',
    tokenLabel: 'Vercel Access Token',
    tokenPlaceholder: 'Token gerado em Account Settings > Tokens',
    helpUrl: 'https://vercel.com/account/tokens',
    helpHint: 'Cria um token somente leitura para listar seus projetos e URLs de produção.',
  },
  firebase: {
    name: 'Firebase',
    tokenLabel: 'Google OAuth Access Token',
    tokenPlaceholder: 'ya29.... (rode: gcloud auth print-access-token)',
    helpUrl: 'https://console.firebase.google.com/',
    helpHint: 'Obtenha em 1 segundo no terminal com `gcloud auth print-access-token` ou use `paradise import firebase` no CLI.',
  },
  gcp: {
    name: 'Google Cloud (GCP)',
    tokenLabel: 'Google OAuth Access Token',
    tokenPlaceholder: 'ya29.... (rode: gcloud auth print-access-token)',
    helpUrl: 'https://console.cloud.google.com/',
    helpHint: 'Obtenha no terminal com `gcloud auth print-access-token` ou importe via `paradise import gcp` no CLI.',
  },
};
