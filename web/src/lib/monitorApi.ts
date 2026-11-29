import { getFirebaseServices } from './firebase';

export interface DiskPartition {
  mount: string;
  filesystem: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPercent: number;
}

export interface TopConsumer {
  path: string;
  sizeMb: number;
}

export interface VmSnapshot {
  id: string;
  name: string;
  provider: string;
  projectId: string;
  zone: string;
  ip: string;
  os: string;
  cpuPercent: number;
  memoryTotalGb: number;
  memoryUsedGb: number;
  memoryPercent: number;
  uptimeSeconds: number;
  disks: DiskPartition[];
  topConsumers: TopConsumer[];
  maxDiskPercent: number;
  status: 'healthy' | 'warning' | 'critical' | 'emergency' | 'offline';
  lastSeenAt: string;
}

export interface AlertRules {
  diskWarningPercent: number;
  diskCriticalPercent: number;
  diskEmergencyPercent: number;
  memoryCriticalPercent: number;
  cpuCriticalPercent: number;
  offlineTimeoutMinutes: number;
  cooldownMinutes: number;
}

export interface AlertEvent {
  id: string;
  vmId: string;
  vmName: string;
  metric: 'disk' | 'memory' | 'cpu' | 'offline';
  target: string;
  severity: 'warning' | 'critical' | 'emergency' | 'resolved';
  value: number;
  threshold: number;
  message: string;
  details: string;
  acknowledged: boolean;
  createdAt: string;
  acknowledgedAt: string;
}

export interface NotificationChannel {
  id: string;
  name: string;
  type: 'discord' | 'telegram' | 'slack' | 'webhook';
  webhookUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
  enabled: boolean;
  createdAt: string;
}

export interface MonitorDashboardResponse {
  source?: 'neon-postgresql' | 'java-monitor';
  summary: {
    totalVms: number;
    criticalVms: number;
    unackedAlerts: number;
    channelsEnabled: number;
  };
  rules: AlertRules;
  vms: VmSnapshot[];
  alerts: AlertEvent[];
  channels: NotificationChannel[];
}

const URL_KEY = 'paradise_monitor_url_v1';
const API_KEY_STORAGE = 'paradise_monitor_apikey_v1';

export function getMonitorEndpoint(): { url: string; apiKey: string } {
  return {
    url: (localStorage.getItem(URL_KEY) || 'http://localhost:8085').replace(/\/+$/, ''),
    apiKey: localStorage.getItem(API_KEY_STORAGE) || '',
  };
}

export function saveMonitorEndpoint(url: string, apiKey: string): void {
  localStorage.setItem(URL_KEY, url.trim().replace(/\/+$/, '') || 'http://localhost:8085');
  localStorage.setItem(API_KEY_STORAGE, apiKey.trim());
}

async function getCurrentFirebaseToken(): Promise<string | null> {
  try {
    const { auth } = getFirebaseServices();
    if (!auth.currentUser) return null;
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

async function requestJava<T>(path: string, init?: RequestInit): Promise<T> {
  const { url, apiKey } = getMonitorEndpoint();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (apiKey) headers['X-Paradise-Key'] = apiKey;

  const res = await fetch(`${url}${path}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Servidor Java (${res.status}): ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

async function requestNeonVms<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getCurrentFirebaseToken();
  if (!token) throw new Error('Faça login para consultar as VMs na base Neon PostgreSQL.');
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...((init?.headers as Record<string, string>) || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Neon VMs (${res.status}): ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export const monitorApi = {
  /**
   * Busca VMs da base Neon PostgreSQL (`/api/vms`) quando logado na nuvem,
   * com fallback automático para o Servidor Java local (`http://localhost:8085`).
   */
  getDashboard: async (prefer?: 'neon' | 'java'): Promise<MonitorDashboardResponse> => {
    if (prefer === 'java') {
      const data = await requestJava<MonitorDashboardResponse>('/api/v1/dashboard');
      return { ...data, source: 'java-monitor' };
    }
    try {
      const neonData = await requestNeonVms<MonitorDashboardResponse>('/api/vms');
      if (neonData && Array.isArray(neonData.vms)) {
        return { ...neonData, source: 'neon-postgresql' };
      }
    } catch {
      if (prefer === 'neon') throw new Error('Não foi possível ler VMs na base Neon PostgreSQL.');
    }
    const javaData = await requestJava<MonitorDashboardResponse>('/api/v1/dashboard');
    return { ...javaData, source: 'java-monitor' };
  },

  updateRules: (rules: AlertRules) =>
    requestJava<AlertRules>('/api/v1/rules', { method: 'POST', body: JSON.stringify(rules) }),

  saveChannel: (channel: Partial<NotificationChannel>) =>
    requestJava<NotificationChannel>('/api/v1/channels', {
      method: 'POST',
      body: JSON.stringify(channel),
    }),

  deleteChannel: (id: string) =>
    requestJava<{ deleted: boolean }>(`/api/v1/channels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testChannel: (id: string) =>
    requestJava<{ ok: boolean; response?: string; error?: string }>(
      `/api/v1/channels/${encodeURIComponent(id)}/test`,
      { method: 'POST' }
    ),

  acknowledgeAlert: async (id: string, source?: 'neon-postgresql' | 'java-monitor') => {
    if (source === 'neon-postgresql') {
      return requestNeonVms<{ acknowledged: boolean }>(`/api/vms?ack=${encodeURIComponent(id)}`, {
        method: 'POST',
      });
    }
    return requestJava<{ acknowledged: boolean }>(`/api/v1/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
    });
  },

  deleteVm: (id: string) =>
    requestJava<{ deleted: boolean }>(`/api/v1/vms/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  simulateDiskFull: () =>
    requestJava<{ ok: boolean; alertsTriggered: number }>('/api/v1/simulate-disk-full', {
      method: 'POST',
    }),

  pingDatabase: async (host: string, port: number) => {
    try {
      const token = await getCurrentFirebaseToken();
      if (token) {
        const res = await fetch('/api/db-ping', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ host, port }),
        });
        if (res.ok) {
          return (await res.json()) as {
            reachable: boolean;
            host: string;
            port: number;
            latencyMs?: number;
            error?: string;
            checkedAt?: string;
          };
        }
      }
    } catch {
      // Fallback para o servidor Java local
    }
    return requestJava<{
      reachable: boolean;
      host: string;
      port: number;
      latencyMs?: number;
      error?: string;
      checkedAt?: string;
    }>('/api/v1/db/ping', {
      method: 'POST',
      body: JSON.stringify({ host, port }),
    });
  },
};
