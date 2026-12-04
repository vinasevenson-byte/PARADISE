import { execSync } from 'node:child_process';
import os from 'node:os';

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

export interface HeartbeatPayload {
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
}

const IGNORED_FS = new Set(['tmpfs', 'devtmpfs', 'overlay', 'squashfs', 'udev', 'none', 'efivarfs']);

/**
 * Faz parsing da saída POSIX de `df -Pk` (Linux / macOS / GCP VMs).
 */
export function parseUnixDfOutput(output: string): DiskPartition[] {
  const lines = output.trim().split(/\r?\n/).slice(1);
  const results: DiskPartition[] = [];

  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6) continue;
    const filesystem = parts[0];
    const totalKb = Number(parts[1]);
    const usedKb = Number(parts[2]);
    const availKb = Number(parts[3]);
    const pctStr = parts[4].replace('%', '');
    const mount = parts.slice(5).join(' ');

    if (!Number.isFinite(totalKb) || totalKb <= 0) continue;
    if (IGNORED_FS.has(filesystem) || mount.startsWith('/snap/') || mount.startsWith('/run')) {
      continue;
    }

    const totalGb = totalKb / (1024 * 1024);
    const usedGb = usedKb / (1024 * 1024);
    const freeGb = availKb / (1024 * 1024);
    const usedPercent = Number.isFinite(Number(pctStr))
      ? Number(pctStr)
      : (usedKb / totalKb) * 100;

    results.push({
      mount,
      filesystem,
      totalGb: Math.round(totalGb * 100) / 100,
      usedGb: Math.round(usedGb * 100) / 100,
      freeGb: Math.round(freeGb * 100) / 100,
      usedPercent: Math.round(usedPercent * 100) / 100,
    });
  }

  return results;
}

export function collectDisks(): DiskPartition[] {
  try {
    if (process.platform === 'win32') {
      const ps =
        "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress";
      const out = execSync(`powershell -NoProfile -Command "${ps}"`, {
        encoding: 'utf8',
        timeout: 8000,
      }).trim();
      if (!out) return [];
      const parsed = JSON.parse(out);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .filter((d: { Size?: number }) => d && Number(d.Size) > 0)
        .map((d: { DeviceID: string; Size: number; FreeSpace: number }) => {
          const totalGb = d.Size / 1024 ** 3;
          const freeGb = d.FreeSpace / 1024 ** 3;
          const usedGb = totalGb - freeGb;
          const usedPercent = (usedGb / totalGb) * 100;
          return {
            mount: d.DeviceID,
            filesystem: 'NTFS',
            totalGb: Math.round(totalGb * 100) / 100,
            usedGb: Math.round(usedGb * 100) / 100,
            freeGb: Math.round(freeGb * 100) / 100,
            usedPercent: Math.round(usedPercent * 100) / 100,
          };
        });
    } else {
      const out = execSync('df -Pk', { encoding: 'utf8', timeout: 5000 });
      return parseUnixDfOutput(out);
    }
  } catch {
    return [];
  }
}

/**
 * Em VMs Linux com disco alto (>= 70%), inspeciona os diretórios que mais costumam encher o disco
 * (logs, Docker, tmp, home) para já enviar no alerta a causa provável!
 */
export function collectLinuxTopConsumers(maxDiskPercent: number): TopConsumer[] {
  if (process.platform === 'win32' || maxDiskPercent < 70) return [];
  const targets = ['/var/log', '/var/lib/docker', '/var/cache', '/tmp', '/home', '/opt'];
  const consumers: TopConsumer[] = [];

  for (const dir of targets) {
    try {
      const out = execSync(`du -sm "${dir}" 2>/dev/null || true`, {
        encoding: 'utf8',
        timeout: 5000,
      }).trim();
      const firstToken = out.split(/\s+/)[0];
      const mb = Number(firstToken);
      if (Number.isFinite(mb) && mb > 50) {
        consumers.push({ path: dir, sizeMb: mb });
      }
    } catch {
      // ignora diretórios inacessíveis
    }
  }

  return consumers.sort((a, b) => b.sizeMb - a.sizeMb).slice(0, 5);
}

export async function detectGcpMetadata(): Promise<{
  provider: string;
  projectId: string;
  zone: string;
  ip: string;
}> {
  const fallback = {
    provider: process.env.VM_PROVIDER || (process.platform === 'win32' ? 'local' : 'gcp'),
    projectId: process.env.GCP_PROJECT_ID || '',
    zone: process.env.GCP_ZONE || '',
    ip: getLocalIp(),
  };

  if (process.platform === 'win32') return fallback;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const headers = { 'Metadata-Flavor': 'Google' };

    const [projRes, zoneRes, ipRes] = await Promise.all([
      fetch('http://metadata.google.internal/computeMetadata/v1/project/project-id', {
        headers,
        signal: controller.signal,
      }),
      fetch('http://metadata.google.internal/computeMetadata/v1/instance/zone', {
        headers,
        signal: controller.signal,
      }),
      fetch(
        'http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip',
        { headers, signal: controller.signal }
      ),
    ]);
    clearTimeout(timer);

    if (projRes.ok) {
      const zoneRaw = zoneRes.ok ? await zoneRes.text() : '';
      return {
        provider: 'gcp',
        projectId: (await projRes.text()).trim(),
        zone: zoneRaw.split('/').pop()?.trim() || '',
        ip: ipRes.ok ? (await ipRes.text()).trim() : fallback.ip,
      };
    }
  } catch {
    // Não está rodando dentro de uma VM do Google Cloud
  }

  return fallback;
}

function getLocalIp(): string {
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) {
        return info.address;
      }
    }
  }
  return '127.0.0.1';
}

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle;
  }
  return { idle, total };
}

export async function estimateCpuPercent(sampleMs = 500): Promise<number> {
  const cores = Math.max(1, os.cpus().length);
  if (process.platform !== 'win32') {
    const load1 = os.loadavg()[0] || 0;
    return Math.min(100, Math.round((load1 / cores) * 10000) / 100);
  }
  // No Windows, os.loadavg() retorna [0,0,0]; medimos a variação dos tempos de CPU entre duas amostras
  const first = cpuTimes();
  await new Promise((resolve) => setTimeout(resolve, sampleMs));
  const second = cpuTimes();
  const idleDelta = second.idle - first.idle;
  const totalDelta = second.total - first.total;
  if (totalDelta <= 0) return 0;
  const pct = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.min(100, Math.max(0, Math.round(pct * 100) / 100));
}

export async function collectHeartbeat(): Promise<HeartbeatPayload> {
  const meta = await detectGcpMetadata();
  const disks = collectDisks();
  const maxDisk = disks.reduce((m, d) => Math.max(m, d.usedPercent), 0);
  const topConsumers = collectLinuxTopConsumers(maxDisk);

  const totalMem = os.totalmem() / 1024 ** 3;
  const freeMem = os.freemem() / 1024 ** 3;
  const usedMem = totalMem - freeMem;
  const memPct = totalMem > 0 ? (usedMem / totalMem) * 100 : 0;

  const vmName = process.env.VM_NAME || os.hostname();
  const vmId =
    process.env.VM_ID ||
    vmName
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');

  return {
    id: vmId,
    name: vmName,
    provider: meta.provider,
    projectId: meta.projectId,
    zone: meta.zone,
    ip: meta.ip,
    os: `${os.type()} ${os.release()}`,
    cpuPercent: await estimateCpuPercent(),
    memoryTotalGb: Math.round(totalMem * 100) / 100,
    memoryUsedGb: Math.round(usedMem * 100) / 100,
    memoryPercent: Math.round(memPct * 100) / 100,
    uptimeSeconds: Math.floor(os.uptime()),
    disks,
    topConsumers,
  };
}
