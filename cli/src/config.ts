import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface ParadiseCliConfig {
  firebaseApiKey?: string;
  firebaseProjectId?: string;
  monitorServerUrl?: string;
  monitorApiKey?: string;
  workspaceDir: string;
  email?: string;
  uid?: string;
  idToken?: string;
  refreshToken?: string;
  tokenExpiresAt?: number;
}

export function getConfigDir(): string {
  return path.join(os.homedir(), '.paradise');
}

export function getConfigPath(): string {
  return path.join(getConfigDir(), 'config.json');
}

export function getDefaultWorkspaceDir(): string {
  return path.join(os.homedir(), 'Projetos');
}

export async function loadConfig(): Promise<ParadiseCliConfig> {
  try {
    const raw = await fs.readFile(getConfigPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<ParadiseCliConfig>;
    return {
      ...parsed,
      // Aplicado depois do spread para que workspaceDir vazio caia no padrão
      workspaceDir: parsed.workspaceDir || getDefaultWorkspaceDir(),
    };
  } catch {
    return {
      workspaceDir: getDefaultWorkspaceDir(),
    };
  }
}

export async function saveConfig(config: ParadiseCliConfig): Promise<void> {
  const dir = getConfigDir();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700).catch(() => undefined);
  const filePath = getConfigPath();
  // Escrita atômica: grava em arquivo temporário e renomeia por cima do original
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmpPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(tmpPath, 0o600).catch(() => undefined);
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
  await fs.chmod(filePath, 0o600).catch(() => undefined);
}
