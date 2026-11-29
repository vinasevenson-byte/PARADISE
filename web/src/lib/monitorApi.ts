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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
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

export const monitorApi = {
  getDashboard: () => request<MonitorDashboardResponse>('/api/v1/dashboard'),
  updateRules: (rules: AlertRules) =>
    request<AlertRules>('/api/v1/rules', { method: 'POST', body: JSON.stringify(rules) }),
  saveChannel: (channel: Partial<NotificationChannel>) =>
    request<NotificationChannel>('/api/v1/channels', {
      method: 'POST',
      body: JSON.stringify(channel),
    }),
  deleteChannel: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/channels/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  testChannel: (id: string) =>
    request<{ ok: boolean; response?: string; error?: string }>(
      `/api/v1/channels/${encodeURIComponent(id)}/test`,
      { method: 'POST' }
    ),
  acknowledgeAlert: (id: string) =>
    request<{ acknowledged: boolean }>(`/api/v1/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
    }),
  deleteVm: (id: string) =>
    request<{ deleted: boolean }>(`/api/v1/vms/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  simulateDiskFull: () =>
    request<{ ok: boolean; alertsTriggered: number }>('/api/v1/simulate-disk-full', {
      method: 'POST',
    }),
  pingDatabase: (host: string, port: number) =>
    request<{
      reachable: boolean;
      host: string;
      port: number;
      latencyMs?: number;
      error?: string;
      checkedAt?: string;
    }>('/api/v1/db/ping', {
      method: 'POST',
      body: JSON.stringify({ host, port }),
    }),
};
