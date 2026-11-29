import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AccountProfile,
  DatabaseConnection,
  IntegrationDoc,
  IntegrationProvider,
  Project,
  ProjectVaultDoc,
  UserProfile,
} from '../types';

const LOCAL_PREFIX = 'paradise_local_v1_';

function removeUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => removeUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = removeUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(LOCAL_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, data: T): void {
  localStorage.setItem(LOCAL_PREFIX + key, JSON.stringify(data));
}

export interface StorageAdapter {
  mode: 'cloud' | 'local';
  subscribeProjects(cb: (projects: Project[]) => void): Unsubscribe;
  saveProject(project: Project): Promise<void>;
  deleteProject(projectId: string): Promise<void>;

  subscribeAccounts(cb: (accounts: AccountProfile[]) => void): Unsubscribe;
  saveAccount(account: AccountProfile): Promise<void>;
  deleteAccount(accountId: string): Promise<void>;

  subscribeDatabases(cb: (dbs: DatabaseConnection[]) => void): Unsubscribe;
  saveDatabase(dbConn: DatabaseConnection): Promise<void>;
  deleteDatabase(dbId: string): Promise<void>;

  getUserProfile(): Promise<UserProfile | null>;
  saveUserProfile(profile: UserProfile): Promise<void>;

  getProjectVault(projectId: string): Promise<ProjectVaultDoc | null>;
  saveProjectVault(vault: ProjectVaultDoc): Promise<void>;
  deleteProjectVault(projectId: string): Promise<void>;

  listIntegrations(): Promise<IntegrationDoc[]>;
  saveIntegration(integration: IntegrationDoc): Promise<void>;
  deleteIntegration(provider: IntegrationProvider): Promise<void>;
}

/**
 * Cria o adaptador de armazenamento no Cloud Firestore (escopado por users/{uid}/...).
 */
export function createFirestoreStorage(db: Firestore, uid: string): StorageAdapter {
  const userRef = () => doc(db, 'users', uid);
  const projectsCol = () => collection(db, 'users', uid, 'projects');
  const accountsCol = () => collection(db, 'users', uid, 'accounts');
  const databasesCol = () => collection(db, 'users', uid, 'databases');
  const vaultsCol = () => collection(db, 'users', uid, 'vaults');
  const integrationsCol = () => collection(db, 'users', uid, 'integrations');

  return {
    mode: 'cloud',

    subscribeProjects(cb) {
      return onSnapshot(projectsCol(), (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Project), id: d.id }))
          .sort((a, b) => {
            if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
            return (b.updatedAt || '').localeCompare(a.updatedAt || '');
          });
        cb(list);
      });
    },

    async saveProject(project) {
      const clean = removeUndefinedDeep(project);
      await setDoc(doc(projectsCol(), project.id), clean);
    },

    async deleteProject(projectId) {
      await deleteDoc(doc(projectsCol(), projectId));
      await deleteDoc(doc(vaultsCol(), projectId)).catch(() => {});
    },

    subscribeAccounts(cb) {
      return onSnapshot(accountsCol(), (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as AccountProfile), id: d.id }))
          .sort((a, b) => a.label.localeCompare(b.label));
        cb(list);
      });
    },

    async saveAccount(account) {
      const clean = removeUndefinedDeep(account);
      await setDoc(doc(accountsCol(), account.id), clean);
    },

    async deleteAccount(accountId) {
      await deleteDoc(doc(accountsCol(), accountId));
    },

    subscribeDatabases(cb) {
      return onSnapshot(databasesCol(), (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as DatabaseConnection), id: d.id }))
          .sort((a, b) => a.name.localeCompare(b.name));
        cb(list);
      });
    },

    async saveDatabase(dbConn) {
      await setDoc(doc(databasesCol(), dbConn.id), removeUndefinedDeep(dbConn));
    },

    async deleteDatabase(dbId) {
      await deleteDoc(doc(databasesCol(), dbId));
    },

    async getUserProfile() {
      const snap = await getDoc(userRef());
      return snap.exists() ? (snap.data() as UserProfile) : null;
    },

    async saveUserProfile(profile) {
      await setDoc(userRef(), removeUndefinedDeep(profile), { merge: true });
    },

    async getProjectVault(projectId) {
      const snap = await getDoc(doc(vaultsCol(), projectId));
      return snap.exists() ? (snap.data() as ProjectVaultDoc) : null;
    },

    async saveProjectVault(vault) {
      await setDoc(doc(vaultsCol(), vault.projectId), removeUndefinedDeep(vault));
    },

    async deleteProjectVault(projectId) {
      await deleteDoc(doc(vaultsCol(), projectId));
    },

    async listIntegrations() {
      const snap = await getDocs(integrationsCol());
      return snap.docs.map((d) => d.data() as IntegrationDoc);
    },

    async saveIntegration(integration) {
      await setDoc(doc(integrationsCol(), integration.provider), removeUndefinedDeep(integration));
    },

    async deleteIntegration(provider) {
      await deleteDoc(doc(integrationsCol(), provider));
    },
  };
}

/**
 * Adaptador local (LocalStorage) — permite usar e testar 100% do app imediatamente
 * mesmo antes de conectar o Firebase.
 */
export function createLocalStorageAdapter(): StorageAdapter {
  const projectListeners = new Set<(projects: Project[]) => void>();
  const accountListeners = new Set<(accounts: AccountProfile[]) => void>();
  const databaseListeners = new Set<(dbs: DatabaseConnection[]) => void>();

  const emitDatabases = () => {
    const list = readLocal<DatabaseConnection[]>('databases', []).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    databaseListeners.forEach((cb) => cb(list));
  };

  const emitProjects = () => {
    const list = readLocal<Project[]>('projects', []).sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
    projectListeners.forEach((cb) => cb(list));
  };

  const emitAccounts = () => {
    const list = readLocal<AccountProfile[]>('accounts', []).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
    accountListeners.forEach((cb) => cb(list));
  };

  return {
    mode: 'local',

    subscribeProjects(cb) {
      projectListeners.add(cb);
      emitProjects();
      return () => {
        projectListeners.delete(cb);
      };
    },

    async saveProject(project) {
      const list = readLocal<Project[]>('projects', []);
      const idx = list.findIndex((p) => p.id === project.id);
      const clean = removeUndefinedDeep(project);
      if (idx >= 0) list[idx] = clean;
      else list.push(clean);
      writeLocal('projects', list);
      emitProjects();
    },

    async deleteProject(projectId) {
      const list = readLocal<Project[]>('projects', []).filter((p) => p.id !== projectId);
      writeLocal('projects', list);
      const vaults = readLocal<Record<string, ProjectVaultDoc>>('vaults', {});
      delete vaults[projectId];
      writeLocal('vaults', vaults);
      emitProjects();
    },

    subscribeAccounts(cb) {
      accountListeners.add(cb);
      emitAccounts();
      return () => {
        accountListeners.delete(cb);
      };
    },

    async saveAccount(account) {
      const list = readLocal<AccountProfile[]>('accounts', []);
      const idx = list.findIndex((a) => a.id === account.id);
      const clean = removeUndefinedDeep(account);
      if (idx >= 0) list[idx] = clean;
      else list.push(clean);
      writeLocal('accounts', list);
      emitAccounts();
    },

    async deleteAccount(accountId) {
      const list = readLocal<AccountProfile[]>('accounts', []).filter((a) => a.id !== accountId);
      writeLocal('accounts', list);
      emitAccounts();
    },

    subscribeDatabases(cb) {
      databaseListeners.add(cb);
      emitDatabases();
      return () => {
        databaseListeners.delete(cb);
      };
    },

    async saveDatabase(dbConn) {
      const list = readLocal<DatabaseConnection[]>('databases', []);
      const idx = list.findIndex((d) => d.id === dbConn.id);
      const clean = removeUndefinedDeep(dbConn);
      if (idx >= 0) list[idx] = clean;
      else list.push(clean);
      writeLocal('databases', list);
      emitDatabases();
    },

    async deleteDatabase(dbId) {
      const list = readLocal<DatabaseConnection[]>('databases', []).filter((d) => d.id !== dbId);
      writeLocal('databases', list);
      emitDatabases();
    },

    async getUserProfile() {
      return readLocal<UserProfile | null>('profile', null);
    },

    async saveUserProfile(profile) {
      const existing = readLocal<UserProfile | null>('profile', null);
      writeLocal('profile', removeUndefinedDeep({ ...(existing || {}), ...profile }));
    },

    async getProjectVault(projectId) {
      const vaults = readLocal<Record<string, ProjectVaultDoc>>('vaults', {});
      return vaults[projectId] || null;
    },

    async saveProjectVault(vault) {
      const vaults = readLocal<Record<string, ProjectVaultDoc>>('vaults', {});
      vaults[vault.projectId] = removeUndefinedDeep(vault);
      writeLocal('vaults', vaults);
    },

    async deleteProjectVault(projectId) {
      const vaults = readLocal<Record<string, ProjectVaultDoc>>('vaults', {});
      delete vaults[projectId];
      writeLocal('vaults', vaults);
    },

    async listIntegrations() {
      const map = readLocal<Record<string, IntegrationDoc>>('integrations', {});
      return Object.values(map);
    },

    async saveIntegration(integration) {
      const map = readLocal<Record<string, IntegrationDoc>>('integrations', {});
      map[integration.provider] = removeUndefinedDeep(integration);
      writeLocal('integrations', map);
    },

    async deleteIntegration(provider) {
      const map = readLocal<Record<string, IntegrationDoc>>('integrations', {});
      delete map[provider];
      writeLocal('integrations', map);
    },
  };
}

export function exportLocalSnapshot(): {
  projects: Project[];
  accounts: AccountProfile[];
  databases: DatabaseConnection[];
  profile: UserProfile | null;
  vaults: Record<string, ProjectVaultDoc>;
  integrations: Record<string, IntegrationDoc>;
} {
  return {
    projects: readLocal<Project[]>('projects', []),
    accounts: readLocal<AccountProfile[]>('accounts', []),
    databases: readLocal<DatabaseConnection[]>('databases', []),
    profile: readLocal<UserProfile | null>('profile', null),
    vaults: readLocal<Record<string, ProjectVaultDoc>>('vaults', {}),
    integrations: readLocal<Record<string, IntegrationDoc>>('integrations', {}),
  };
}

export function seedLocalDemoData(): void {
  const existing = readLocal<Project[]>('projects', []);
  if (existing.length > 0) return;

  const now = new Date().toISOString();
  const demoAccount: AccountProfile = {
    id: 'acc-github-pessoal',
    label: 'GitHub Pessoal',
    provider: 'github',
    username: 'seu-usuario',
    email: 'voce@email.com',
    gitName: 'Seu Nome',
    gitEmail: 'voce@email.com',
    sshHostAlias: 'github-pessoal',
    sshKeyPath: '~/.ssh/id_ed25519_pessoal',
    notes: 'Conta principal para projetos pessoais e freelancers.',
    createdAt: now,
    updatedAt: now,
  };

  const demoProjects: Project[] = [
    {
      id: 'proj-paradise',
      name: 'PARADISE Hub',
      slug: 'paradise',
      description: 'Hub centralizado de projetos, repositórios e cofre criptografado de .env.',
      status: 'active',
      favorite: true,
      tags: ['produtividade', 'devops', 'pessoal'],
      stack: ['React', 'TypeScript', 'Firebase', 'Node CLI'],
      accountId: demoAccount.id,
      git: {
        provider: 'github',
        owner: 'seu-usuario',
        repo: 'paradise',
        cloneUrl: 'https://github.com/seu-usuario/paradise.git',
        sshUrl: 'git@github.com:seu-usuario/paradise.git',
        webUrl: 'https://github.com/seu-usuario/paradise',
        defaultBranch: 'main',
        isPrivate: true,
        language: 'TypeScript',
      },
      firebase: {
        projectId: 'paradise-hub',
        consoleUrl: 'https://console.firebase.google.com/project/paradise-hub/overview',
        hostingUrl: 'https://paradise-hub.web.app',
        databaseEdition: 'standard',
      },
      gcp: {
        projectId: 'paradise-hub',
        consoleUrl: 'https://console.cloud.google.com/home/dashboard?project=paradise-hub',
        region: 'southamerica-east1',
        services: ['Firestore', 'Firebase Auth', 'Firebase Hosting'],
      },
      setupCommands: ['npm install', 'npm run build'],
      notes: 'Exemplo demonstrativo — edite, apague ou clique em "Sincronizar APIs" para importar seus projetos reais!',
      hasEnvVault: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  writeLocal('accounts', [demoAccount]);
  writeLocal('projects', demoProjects);
}
