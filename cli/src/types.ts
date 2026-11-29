export interface EncryptedPayload {
  version: 1;
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface GitLink {
  provider: 'github' | 'gitlab';
  owner: string;
  repo: string;
  cloneUrl: string;
  sshUrl?: string;
  webUrl: string;
  defaultBranch?: string;
  isPrivate?: boolean;
  language?: string;
}

export interface VercelLink {
  projectId?: string;
  projectName: string;
  dashboardUrl: string;
  productionUrl?: string;
  framework?: string;
}

export interface FirebaseLink {
  projectId: string;
  displayName?: string;
  consoleUrl: string;
  hostingUrl?: string;
}

export interface GcpLink {
  projectId: string;
  projectNumber?: string;
  consoleUrl: string;
  region?: string;
  services?: string[];
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  description?: string;
  status: 'active' | 'paused' | 'archived' | 'idea';
  favorite: boolean;
  tags: string[];
  stack?: string[];
  accountId?: string;
  git?: GitLink;
  vercel?: VercelLink;
  firebase?: FirebaseLink;
  gcp?: GcpLink;
  setupCommands?: string[];
  notes?: string;
  hasEnvVault: boolean;
  localFolderName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountProfile {
  id: string;
  label: string;
  provider: 'github' | 'gitlab' | 'vercel' | 'firebase' | 'gcp' | 'other';
  username?: string;
  email?: string;
  gitName?: string;
  gitEmail?: string;
  sshHostAlias?: string;
  sshKeyPath?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EnvFileEntry {
  fileName: string;
  content: string;
  updatedAt: string;
}

export interface ProjectVaultDoc {
  projectId: string;
  fileNames: string[];
  encryptedPayload: EncryptedPayload;
  updatedAt: string;
}

export interface UserProfile {
  email?: string;
  displayName?: string;
  defaultWorkspaceDir?: string;
  vaultVersion?: 1;
  vaultVerifier?: EncryptedPayload;
  createdAt: string;
  updatedAt: string;
}

export interface DatabaseConnection {
  id: string;
  name: string;
  slug: string;
  engine: 'postgresql' | 'mysql' | 'mariadb' | 'mssql' | 'sqlite' | 'other';
  environment: 'prod' | 'staging' | 'dev' | 'local';
  provider?: string;
  projectId?: string;
  host?: string;
  port?: number;
  databaseName?: string;
  username?: string;
  sslMode?: string;
  cloudSqlInstance?: string;
  sshJumpHost?: string;
  consoleUrl?: string;
  notes?: string;
  encryptedSecret?: EncryptedPayload;
  createdAt: string;
  updatedAt: string;
}
