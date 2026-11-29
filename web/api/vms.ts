import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireAuthenticatedAdmin, sendJson } from './_lib/auth.js';
import { getSql } from './_lib/db.js';

function parsePercent(val: unknown): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const n = Number(val.replace('%', '').trim());
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * Lê as VMs reais (`sotc_vm_snapshots`) e alertas reais (`sotc_alerts`) diretamente do
 * banco Neon PostgreSQL compartilhado com o DevCentral / SOTC!
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const user = await requireAuthenticatedAdmin(req, res);
  if (!user) return;

  try {
    const sql = getSql();
    const method = (req.method || 'GET').toUpperCase();

    if (method === 'POST') {
      const url = new URL(req.url || '/', 'http://localhost');
      const ackId = url.searchParams.get('ack');
      if (ackId && /^\d+$/.test(ackId)) {
        await sql`UPDATE sotc_alerts SET resolved = true WHERE id = ${Number(ackId)}`;
        sendJson(res, 200, { acknowledged: true });
        return;
      }
      sendJson(res, 400, { error: 'Ação inválida.' });
      return;
    }

    const [vmRows, alertRows] = await Promise.all([
      sql`SELECT ssh, name, cloud, payload, updated_at FROM sotc_vm_snapshots ORDER BY updated_at DESC`.catch(
        () => []
      ),
      sql`SELECT id, vm_ssh, metric, value, severity, message, resolved, created_at FROM sotc_alerts ORDER BY id DESC LIMIT 40`.catch(
        () => []
      ),
    ]);

    const nowMs = Date.now();
    const rules = {
      diskWarningPercent: 75,
      diskCriticalPercent: 85,
      diskEmergencyPercent: 92,
      memoryCriticalPercent: 90,
      cpuCriticalPercent: 95,
      offlineTimeoutMinutes: 5,
      cooldownMinutes: 15,
    };

    const vms = vmRows.map((row) => {
      const p = (row.payload as Record<string, unknown>) || {};
      const diskPct = parsePercent(p.disk_pct);
      const diskTotalGb = Number(p.disk_total_gb || 0);
      const diskUsedGb = Number(p.disk_used_gb || 0);
      const diskFreeGb = Math.max(0, Math.round((diskTotalGb - diskUsedGb) * 100) / 100);
      const ramTotalGb = Math.round((Number(p.ram_total_mb || 0) / 1024) * 100) / 100;
      const ramUsedGb = Math.round((Number(p.ram_used_mb || 0) / 1024) * 100) / 100;
      const ramPct = parsePercent(p.ram_pct);
      const cpuPct = parsePercent(p.cpu_pct);
      const lastSeenIso = row.updated_at
        ? new Date(String(row.updated_at)).toISOString()
        : new Date().toISOString();
      const minutesSilent = (nowMs - new Date(lastSeenIso).getTime()) / 60_000;

      let status: 'healthy' | 'warning' | 'critical' | 'emergency' | 'offline' = 'healthy';
      if (minutesSilent > rules.offlineTimeoutMinutes) status = 'offline';
      else if (diskPct >= rules.diskEmergencyPercent) status = 'emergency';
      else if (diskPct >= rules.diskCriticalPercent || ramPct >= rules.memoryCriticalPercent)
        status = 'critical';
      else if (diskPct >= rules.diskWarningPercent) status = 'warning';

      return {
        id: String(row.ssh || row.name),
        name: String(row.name || row.ssh),
        provider: String(row.cloud || 'Google Cloud'),
        projectId: String(p.project || ''),
        zone: String(p.zone || ''),
        ip: String(p.ip || p.ssh || ''),
        os: `Linux (${p.cores || '?'} vCPU · Load ${p.load1 || '0'})`,
        cpuPercent: cpuPct,
        memoryTotalGb: ramTotalGb,
        memoryUsedGb: ramUsedGb,
        memoryPercent: ramPct,
        uptimeSeconds: Number(p.uptime || 0),
        disks: [
          {
            mount: String(p.folder || '/'),
            filesystem: 'disk',
            totalGb: diskTotalGb,
            usedGb: diskUsedGb,
            freeGb: diskFreeGb,
            usedPercent: diskPct,
          },
        ],
        topConsumers: [],
        maxDiskPercent: diskPct,
        status,
        lastSeenAt: lastSeenIso,
      };
    });

    const alerts = alertRows.map((a) => {
      const rawSev = String(a.severity || 'WARNING').toLowerCase();
      const severity = a.resolved
        ? 'resolved'
        : rawSev.includes('emerg')
          ? 'emergency'
          : rawSev.includes('crit')
            ? 'critical'
            : 'warning';
      return {
        id: String(a.id),
        vmId: String(a.vm_ssh || ''),
        vmName: String(a.vm_ssh || ''),
        metric: String(a.metric || 'disk').toLowerCase().includes('disc')
          ? 'disk'
          : String(a.metric || '').toLowerCase().includes('ram')
            ? 'memory'
            : 'cpu',
        target: String(a.metric || '/'),
        severity,
        value: parsePercent(a.value),
        threshold: 0,
        message: String(a.message || `${a.metric}: ${a.value}`),
        details: `Fonte: Neon PostgreSQL (sotc_alerts) · Valor: ${a.value}`,
        acknowledged: Boolean(a.resolved),
        createdAt: a.created_at
          ? new Date(String(a.created_at)).toISOString()
          : new Date().toISOString(),
        acknowledgedAt: '',
      };
    });

    const criticalVms = vms.filter((v) =>
      ['critical', 'emergency', 'offline'].includes(v.status)
    ).length;
    const unackedAlerts = alerts.filter((a) => !a.acknowledged && a.severity !== 'resolved').length;

    sendJson(res, 200, {
      source: 'neon-postgresql',
      summary: {
        totalVms: vms.length,
        criticalVms,
        unackedAlerts,
        channelsEnabled: 0,
      },
      rules,
      vms,
      alerts,
      channels: [],
    });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro ao ler VMs no Neon PostgreSQL.',
    });
  }
}
