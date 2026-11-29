#!/usr/bin/env node
import { collectHeartbeat } from './collector.js';

const serverUrl = (process.env.PARADISE_SERVER_URL || 'http://localhost:8085').replace(/\/+$/, '');
const apiKey = process.env.PARADISE_API_KEY || '';
const intervalSec = Math.max(10, Number(process.env.PARADISE_INTERVAL_SECONDS || 60));
const once = process.argv.includes('--once');

async function sendOnce(): Promise<void> {
  const payload = await collectHeartbeat();
  const maxDisk = payload.disks.reduce((m, d) => Math.max(m, d.usedPercent), 0);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers['X-Paradise-Key'] = apiKey;
  }

  const res = await fetch(`${serverUrl}/api/v1/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }

  const data = (await res.json()) as { vm?: { status?: string }; alertsTriggered?: number };
  console.log(
    `[${new Date().toISOString()}] Heartbeat enviado (${payload.name}) | Disco max: ${maxDisk.toFixed(
      1
    )}% | RAM: ${payload.memoryPercent.toFixed(1)}% | Status: ${
      data.vm?.status || 'ok'
    } | Alertas: ${data.alertsTriggered || 0}`
  );
}

async function main() {
  console.log(
    `PARADISE Node.js Agent iniciado -> destino: ${serverUrl} (intervalo: ${
      once ? 'único' : `${intervalSec}s`
    })`
  );

  try {
    await sendOnce();
  } catch (err) {
    console.error(`[PARADISE-AGENT] Falha ao enviar heartbeat:`, err);
    if (once) process.exit(1);
  }

  if (once) return;

  setInterval(() => {
    sendOnce().catch((err) => {
      console.error(`[PARADISE-AGENT] Falha ao enviar heartbeat:`, err);
    });
  }, intervalSec * 1000);
}

main();
