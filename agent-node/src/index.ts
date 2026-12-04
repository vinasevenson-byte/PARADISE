#!/usr/bin/env node
import { collectHeartbeat } from './collector.js';

const serverUrl = (process.env.PARADISE_SERVER_URL || 'http://localhost:8085').replace(/\/+$/, '');
const apiKey = process.env.PARADISE_API_KEY || '';
const intervalSec = Math.max(10, Number(process.env.PARADISE_INTERVAL_SECONDS || 60) || 60);
const once = process.argv.includes('--once');
const allowInsecure = process.env.PARADISE_ALLOW_INSECURE === '1';

process.on('unhandledRejection', (reason) => {
  console.error('[PARADISE-AGENT] Promise rejeitada sem tratamento:', reason);
});

/**
 * Exige PARADISE_API_KEY e HTTPS (exceto localhost/127.0.0.1 ou PARADISE_ALLOW_INSECURE=1).
 */
function validateConfig(): void {
  if (!apiKey) {
    throw new Error('PARADISE_API_KEY não definida. Configure a chave do servidor antes de iniciar o agente.');
  }
  let parsed: URL;
  try {
    parsed = new URL(serverUrl);
  } catch {
    throw new Error(`PARADISE_SERVER_URL inválida: ${serverUrl}`);
  }
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !isLocal) {
    if (!allowInsecure) {
      throw new Error(
        `PARADISE_SERVER_URL deve usar https:// (recebido: ${serverUrl}). Para forçar HTTP, defina PARADISE_ALLOW_INSECURE=1.`
      );
    }
    console.warn(`[PARADISE-AGENT] AVISO: enviando a chave sem criptografia para ${serverUrl} (PARADISE_ALLOW_INSECURE=1).`);
  }
}

async function sendOnce(): Promise<void> {
  const payload = await collectHeartbeat();
  const maxDisk = payload.disks.reduce((m, d) => Math.max(m, d.usedPercent), 0);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Paradise-Key': apiKey,
  };

  const res = await fetch(`${serverUrl}/api/v1/heartbeat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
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

async function tick(): Promise<void> {
  try {
    await sendOnce();
  } catch (err) {
    console.error(`[PARADISE-AGENT] Falha ao enviar heartbeat:`, err);
    if (once) process.exit(1);
  }
}

async function main() {
  validateConfig();

  console.log(
    `PARADISE Node.js Agent iniciado -> destino: ${serverUrl} (intervalo: ${
      once ? 'único' : `${intervalSec}s`
    })`
  );

  await tick();
  if (once) return;

  // Agenda o próximo envio somente após o anterior terminar (evita execuções sobrepostas)
  const loop = () => {
    setTimeout(async () => {
      await tick();
      loop();
    }, intervalSec * 1000);
  };
  loop();
}

main().catch((err) => {
  console.error('[PARADISE-AGENT] Erro fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
