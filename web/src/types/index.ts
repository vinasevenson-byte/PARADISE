export type GitProvider = 'github' | 'gitlab';
export type AccountProvider = 'github' | 'gitlab' | 'vercel' | 'firebase' | 'gcp' | 'other';
export type IntegrationProvider = 'github' | 'gitlab' | 'vercel' | 'firebase' | 'gcp';
export type ProjectStatus = 'active' | 'paused' | 'archived' | 'idea';

export interface EncryptedPayload {
  version: 1;
  iterations: number;
  salt: string;       // base64 (16 bytes)
  iv: string;         // base64 (12 bytes)
  ciphertext: string; // base64 (ciphertext + 16-byte GCM tag)
}

export interface GitLink {
  provider: GitProvider;
  owner: string;
  repo: string;
  cloneUrl: string;
  sshUrl?: string;
  webUrl: string;
  defaultBranch?: string;
  isPrivate?: boolean;
  language?: string;
  lastPushedAt?: string;
}

export interface VercelLink {
  projectId?: string;
  projectName: string;
  teamSlug?: string;
  dashboardUrl: string;
  productionUrl?: string;
  framework?: string;
}

export interface FirebaseLink {
  projectId: string;
  displayName?: string;
  consoleUrl: string;
  hostingUrl?: string;
  databaseEdition?: 'standard' | 'enterprise' | 'none';
}

export interface GcpLink {
  projectId: string;
  projectNumber?: string;
  consoleUrl: string;
  region?: string;
  services?: string[];
}

export interface CustomLink {
  label: string;
  url: string;
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  description?: string;
  status: ProjectStatus;
  favorite: boolean;
  tags: string[];
  stack?: string[];
  accountId?: string;
  git?: GitLink;
  vercel?: VercelLink;
  firebase?: FirebaseLink;
  gcp?: GcpLink;
  customLinks?: CustomLink[];
  setupCommands?: string[];
  notes?: string;
  hasEnvVault: boolean;
  localFolderName?: string;
  lastOpenedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type DatabaseEngine = 'postgresql' | 'mysql' | 'mariadb' | 'mssql' | 'sqlite' | 'other';
export type DatabaseEnvironment = 'prod' | 'staging' | 'dev' | 'local';

export interface DatabaseConnection {
  id: string;
  name: string;
  slug: string;
  engine: DatabaseEngine;
  environment: DatabaseEnvironment;
  provider?: string;         // gcp-cloud-sql | supabase | neon | vm-self-hosted | aws-rds | local
  projectId?: string;        // vínculo com um projeto do hub
  host?: string;
  port?: number;
  databaseName?: string;
  username?: string;
  sslMode?: string;          // require | prefer | disable
  cloudSqlInstance?: string; // projeto:regiao:instancia
  sshJumpHost?: string;      // ex: ubuntu@34.95.x.x
  consoleUrl?: string;
  notes?: string;
  encryptedSecret?: EncryptedPayload; // JSON { password, connectionUrl } cifrado E2EE
  createdAt: string;
  updatedAt: string;
}

export interface AccountProfile {
  id: string;
  label: string;
  provider: AccountProvider;
  username?: string;
  email?: string;
  gitName?: string;
  gitEmail?: string;
  sshHostAlias?: string;
  sshKeyPath?: string;
  notes?: string;
  encryptedToken?: EncryptedPayload;
  createdAt: string;
  updatedAt: string;
}

export interface EnvFileEntry {
  fileName: string; // ex: ".env", ".env.local", ".env.production"
  content: string;
  updatedAt: string;
}

export interface ProjectVaultDoc {
  projectId: string;
  fileNames: string[];
  encryptedPayload: EncryptedPayload;
  updatedAt: string;
}

export interface IntegrationDoc {
  provider: IntegrationProvider;
  baseUrl?: string; // ex: https://gitlab.com ou instância self-hosted
  encryptedToken: EncryptedPayload;
  lastSyncedAt?: string;
  updatedAt: string;
}

export interface UserProfile {
  email?: string;
  displayName?: string;
  defaultWorkspaceDir?: string;
  vaultVersion?: 1;
  vaultSalt?: string;
  vaultVerifier?: EncryptedPayload;
  createdAt: string;
  updatedAt: string;
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export interface SyncCandidate {
  key: string;
  provider: IntegrationProvider;
  name: string;
  slug: string;
  description?: string;
  git?: GitLink;
  vercel?: VercelLink;
  firebase?: FirebaseLink;
  gcp?: GcpLink;
  matchedProjectId?: string;
  selected: boolean;
}
