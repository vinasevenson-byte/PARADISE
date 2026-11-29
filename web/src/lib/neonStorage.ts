import type { User } from 'firebase/auth';
import type {
  AccountProfile,
  DatabaseConnection,
  IntegrationDoc,
  IntegrationProvider,
  Project,
  ProjectVaultDoc,
  UserProfile,
} from '../types';
import type { StorageAdapter } from './storage';

async function apiFetch<T>(user: User, path: string, init?: RequestInit): Promise<T> {
  const token = await user.getIdToken();
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...((init?.headers as Record<string, string>) || {}),
    },
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Resposta inválida do servidor (${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(String(data.error || `Erro HTTP ${res.status}`));
  }
  return data as T;
}

/**
 * Adaptador conectado diretamente ao Neon PostgreSQL do DevCentral / PARADISE via /api/*
 * (protegido por Firebase ID Token RS256 validado no servidor).
 */
export function createNeonApiStorage(
  user: User,
  onError?: (message: string) => void
): StorageAdapter {
  const projectListeners = new Set<(projects: Project[]) => void>();
  const accountListeners = new Set<(accounts: AccountProfile[]) => void>();
  const databaseListeners = new Set<(dbs: DatabaseConnection[]) => void>();

  const refreshProjects = async () => {
    try {
      const res = await apiFetch<{ projects: Project[] }>(user, '/api/projects');
      projectListeners.forEach((cb) => cb(res.projects || []));
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Erro ao carregar projetos do Neon.');
    }
  };

  const refreshAccounts = async () => {
    try {
      const res = await apiFetch<{ accounts: AccountProfile[] }>(user, '/api/accounts');
      accountListeners.forEach((cb) => cb(res.accounts || []));
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Erro ao carregar contas do Neon.');
    }
  };

  const refreshDatabases = async () => {
    try {
      const res = await apiFetch<{ databases: DatabaseConnection[] }>(user, '/api/databases');
      databaseListeners.forEach((cb) => cb(res.databases || []));
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Erro ao carregar bancos do Neon.');
    }
  };

  return {
    mode: 'cloud',

    subscribeProjects(cb) {
      projectListeners.add(cb);
      refreshProjects();
      const timer = setInterval(refreshProjects, 60_000);
      return () => {
        projectListeners.delete(cb);
        clearInterval(timer);
      };
    },

    async saveProject(project) {
      await apiFetch(user, '/api/projects', {
        method: 'POST',
        body: JSON.stringify(project),
      });
      await refreshProjects();
    },

    async deleteProject(projectId) {
      await apiFetch(user, `/api/projects?id=${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      });
      await refreshProjects();
    },

    subscribeAccounts(cb) {
      accountListeners.add(cb);
      refreshAccounts();
      return () => {
        accountListeners.delete(cb);
      };
    },

    async saveAccount(account) {
      await apiFetch(user, '/api/accounts', {
        method: 'POST',
        body: JSON.stringify(account),
      });
      await refreshAccounts();
    },

    async deleteAccount(accountId) {
      await apiFetch(user, `/api/accounts?id=${encodeURIComponent(accountId)}`, {
        method: 'DELETE',
      });
      await refreshAccounts();
    },

    subscribeDatabases(cb) {
      databaseListeners.add(cb);
      refreshDatabases();
      return () => {
        databaseListeners.delete(cb);
      };
    },

    async saveDatabase(dbConn) {
      await apiFetch(user, '/api/databases', {
        method: 'POST',
        body: JSON.stringify(dbConn),
      });
      await refreshDatabases();
    },

    async deleteDatabase(dbId) {
      await apiFetch(user, `/api/databases?id=${encodeURIComponent(dbId)}`, {
        method: 'DELETE',
      });
      await refreshDatabases();
    },

    async getUserProfile() {
      const res = await apiFetch<{ profile: UserProfile | null }>(user, '/api/profile');
      return res.profile || null;
    },

    async saveUserProfile(profile) {
      await apiFetch(user, '/api/profile', {
        method: 'POST',
        body: JSON.stringify(profile),
      });
    },

    async getProjectVault(projectId) {
      const res = await apiFetch<{ vault: ProjectVaultDoc | null }>(
        user,
        `/api/vaults?projectId=${encodeURIComponent(projectId)}`
      );
      return res.vault || null;
    },

    async saveProjectVault(vault) {
      await apiFetch(user, '/api/vaults', {
        method: 'POST',
        body: JSON.stringify(vault),
      });
    },

    async deleteProjectVault(projectId) {
      await apiFetch(user, `/api/vaults?projectId=${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      });
    },

    async listIntegrations() {
      const res = await apiFetch<{ integrations: IntegrationDoc[] }>(user, '/api/integrations');
      return res.integrations || [];
    },

    async saveIntegration(integration) {
      await apiFetch(user, '/api/integrations', {
        method: 'POST',
        body: JSON.stringify(integration),
      });
    },

    async deleteIntegration(provider: IntegrationProvider) {
      await apiFetch(user, `/api/integrations?provider=${encodeURIComponent(provider)}`, {
        method: 'DELETE',
      });
    },
  };
}
