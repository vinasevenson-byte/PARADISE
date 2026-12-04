import { loadConfig, saveConfig, type ParadiseCliConfig } from './config.js';
import type { AccountProfile, DatabaseConnection, Project, ProjectVaultDoc, UserProfile } from './types.js';

interface FirestoreValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

function fromFirestoreValue(val: FirestoreValue): unknown {
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreDocument(obj: Record<string, unknown>): { fields: Record<string, FirestoreValue> } {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return { fields };
}

function fromFirestoreDocument<T>(doc: { name?: string; fields?: Record<string, FirestoreValue> }): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  if (doc.name && !out.id) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  return out as T;
}

export async function signInWithEmailPassword(
  apiKey: string,
  email: string,
  password: string
): Promise<{ uid: string; email: string; idToken: string; refreshToken: string; expiresIn: number }> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  const data = (await res.json()) as {
    localId?: string;
    email?: string;
    idToken?: string;
    refreshToken?: string;
    expiresIn?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.idToken || !data.localId) {
    throw new Error(`Falha no login Firebase: ${data.error?.message || res.statusText}`);
  }
  return {
    uid: data.localId,
    email: data.email || email,
    idToken: data.idToken,
    refreshToken: data.refreshToken || '',
    expiresIn: Number(data.expiresIn || 3600),
  };
}

// Promise de renovação em andamento, compartilhada entre chamadas concorrentes
let refreshInFlight: Promise<ParadiseCliConfig> | null = null;

function refreshIdToken(config: ParadiseCliConfig): Promise<ParadiseCliConfig> {
  if (!refreshInFlight) {
    refreshInFlight = doRefreshIdToken(config).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function doRefreshIdToken(config: ParadiseCliConfig): Promise<ParadiseCliConfig> {
  if (!config.firebaseApiKey || !config.refreshToken) {
    throw new Error('Sessão expirada. Rode `paradise login` novamente.');
  }

  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(config.refreshToken)}`,
    }
  );

  const data = (await res.json()) as {
    id_token?: string;
    refresh_token?: string;
    expires_in?: string;
    user_id?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.id_token) {
    throw new Error(`Não foi possível renovar a sessão (${data.error?.message || res.status}). Rode \`paradise login\`.`);
  }

  const updated: ParadiseCliConfig = {
    ...config,
    uid: data.user_id || config.uid,
    idToken: data.id_token,
    refreshToken: data.refresh_token || config.refreshToken,
    tokenExpiresAt: Date.now() + Number(data.expires_in || 3600) * 1000 - 60_000,
  };
  await saveConfig(updated);
  return updated;
}

export async function getAuthedClient(): Promise<{
  config: ParadiseCliConfig;
  uid: string;
  projectId: string;
  idToken: string;
}> {
  let config = await loadConfig();
  if (!config.firebaseApiKey || !config.firebaseProjectId) {
    throw new Error(
      'PARADISE CLI ainda não foi configurado. Rode `paradise init` primeiro (veja o comando pronto na aba "Cloud & Outro PC" do Dashboard Web).'
    );
  }
  if (!config.refreshToken || !config.uid) {
    throw new Error('Você não está logado. Rode `paradise login` primeiro.');
  }
  if (!config.idToken || !config.tokenExpiresAt || Date.now() >= config.tokenExpiresAt) {
    config = await refreshIdToken(config);
  }
  return {
    config,
    uid: config.uid!,
    projectId: config.firebaseProjectId!,
    idToken: config.idToken!,
  };
}

function firestoreBaseUrl(projectId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

type FirestoreDoc = { name?: string; fields?: Record<string, FirestoreValue> };

/**
 * Lista todos os documentos de uma coleção seguindo `nextPageToken` (paginação do Firestore REST).
 */
async function listCollection<T>(
  collection: string,
  pageSize: number,
  errorLabel: string
): Promise<T[]> {
  const { projectId, uid, idToken } = await getAuthedClient();
  const out: T[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await fetch(`${firestoreBaseUrl(projectId)}/users/${uid}/${collection}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) {
      throw new Error(`Erro ao listar ${errorLabel} (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { documents?: FirestoreDoc[]; nextPageToken?: string };
    for (const d of data.documents || []) {
      out.push(fromFirestoreDocument<T>(d));
    }
    pageToken = data.nextPageToken || undefined;
  } while (pageToken);
  return out;
}

/** Monta a query string `updateMask.fieldPaths=...` para PATCH parcial no Firestore REST. */
function updateMaskQuery(fieldPaths: string[]): string {
  const params = new URLSearchParams();
  for (const f of fieldPaths) params.append('updateMask.fieldPaths', f);
  return params.toString();
}

function pickFields(obj: Record<string, unknown>, fieldPaths: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fieldPaths) {
    if (obj[f] !== undefined) out[f] = obj[f];
  }
  return out;
}

export async function fetchProjects(): Promise<Project[]> {
  const projects = await listCollection<Project>('projects', 200, 'projetos');
  return projects.sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
}

/**
 * Atualiza apenas os campos informados (`fieldPaths`) do projeto via updateMask,
 * sem sobrescrever o restante do documento.
 */
export async function saveProjectCloud(
  projId: string,
  changes: Partial<Project>,
  fieldPaths: Array<keyof Project & string>
): Promise<void> {
  const { projectId, uid, idToken } = await getAuthedClient();
  const body = pickFields(changes as Record<string, unknown>, fieldPaths);
  const res = await fetch(
    `${firestoreBaseUrl(projectId)}/users/${uid}/projects/${encodeURIComponent(projId)}?${updateMaskQuery(fieldPaths)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(toFirestoreDocument(body)),
    }
  );
  if (!res.ok) {
    throw new Error(`Erro ao salvar projeto (${res.status}): ${await res.text()}`);
  }
}

export async function fetchAccounts(): Promise<AccountProfile[]> {
  return listCollection<AccountProfile>('accounts', 100, 'contas');
}

export async function fetchDatabases(): Promise<DatabaseConnection[]> {
  return listCollection<DatabaseConnection>('databases', 100, 'bancos de dados');
}

export async function fetchUserProfile(): Promise<UserProfile | null> {
  const { projectId, uid, idToken } = await getAuthedClient();
  const res = await fetch(`${firestoreBaseUrl(projectId)}/users/${uid}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Erro ao ler perfil (${res.status}): ${await res.text()}`);
  }
  const doc = (await res.json()) as { name?: string; fields?: Record<string, FirestoreValue> };
  return fromFirestoreDocument<UserProfile>(doc);
}

/**
 * Atualiza apenas os campos informados (`fieldPaths`) do perfil em users/{uid} via updateMask.
 * Nunca grava o campo `id` (injetado na leitura a partir do nome do documento).
 */
export async function saveUserProfileCloud(
  changes: Partial<UserProfile>,
  fieldPaths: Array<keyof UserProfile & string>
): Promise<void> {
  const { projectId, uid, idToken } = await getAuthedClient();
  const safePaths = fieldPaths.filter((f) => f !== ('id' as string));
  const body = pickFields(changes as Record<string, unknown>, safePaths);
  const res = await fetch(`${firestoreBaseUrl(projectId)}/users/${uid}?${updateMaskQuery(safePaths)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(toFirestoreDocument(body)),
  });
  if (!res.ok) {
    throw new Error(`Erro ao salvar perfil (${res.status}): ${await res.text()}`);
  }
}

export async function fetchProjectVault(projId: string): Promise<ProjectVaultDoc | null> {
  const { projectId, uid, idToken } = await getAuthedClient();
  const res = await fetch(
    `${firestoreBaseUrl(projectId)}/users/${uid}/vaults/${encodeURIComponent(projId)}`,
    {
      headers: { Authorization: `Bearer ${idToken}` },
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Erro ao ler cofre (${res.status}): ${await res.text()}`);
  }
  const doc = (await res.json()) as { name?: string; fields?: Record<string, FirestoreValue> };
  return fromFirestoreDocument<ProjectVaultDoc>(doc);
}

export async function saveProjectVaultCloud(vault: ProjectVaultDoc): Promise<void> {
  const { projectId, uid, idToken } = await getAuthedClient();
  const res = await fetch(
    `${firestoreBaseUrl(projectId)}/users/${uid}/vaults/${encodeURIComponent(vault.projectId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(toFirestoreDocument(vault as unknown as Record<string, unknown>)),
    }
  );
  if (!res.ok) {
    throw new Error(`Erro ao salvar cofre (${res.status}): ${await res.text()}`);
  }
}
