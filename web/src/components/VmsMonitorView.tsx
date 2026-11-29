import {
  Activity,
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  HardDrive,
  MemoryStick,
  Plus,
  RefreshCw,
  Send,
  Server,
  ShieldAlert,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  getMonitorEndpoint,
  monitorApi,
  saveMonitorEndpoint,
  type AlertRules,
  type MonitorDashboardResponse,
  type NotificationChannel,
  type VmSnapshot,
} from '../lib/monitorApi';

interface VmsMonitorViewProps {
  onStatusUpdate?: (data: MonitorDashboardResponse | null) => void;
}

function formatUptime(sec: number): string {
  if (!sec || sec <= 0) return '—';
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  if (days > 0) return `${days}d ${hours}h`;
  const mins = Math.floor((sec % 3600) / 60);
  return `${hours}h ${mins}m`;
}

function diskBarColor(pct: number, rules: AlertRules): string {
  if (pct >= rules.diskEmergencyPercent) return 'bg-rose-500';
  if (pct >= rules.diskCriticalPercent) return 'bg-red-500';
  if (pct >= rules.diskWarningPercent) return 'bg-amber-400';
  return 'bg-emerald-500';
}

export function VmsMonitorView({ onStatusUpdate }: VmsMonitorViewProps) {
  const initialEp = getMonitorEndpoint();
  const [serverUrl, setServerUrl] = useState(initialEp.url);
  const [apiKey, setApiKey] = useState(initialEp.apiKey);

  const [data, setData] = useState<MonitorDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showInstallGuide, setShowInstallGuide] = useState(false);

  // Regras
  const [rulesDraft, setRulesDraft] = useState<AlertRules | null>(null);

  // Novo Canal de Notificação
  const [showChannelForm, setShowChannelForm] = useState(false);
  const [chName, setChName] = useState('Meu Discord / Telegram');
  const [chType, setChType] = useState<NotificationChannel['type']>('discord');
  const [chWebhook, setChWebhook] = useState('');
  const [chTgToken, setChTgToken] = useState('');
  const [chTgChatId, setChTgChatId] = useState('');

  const fetchDashboard = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await monitorApi.getDashboard();
      setData(res);
      setRulesDraft((prev) => prev || res.rules);
      setError(null);
      onStatusUpdate?.(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao servidor Java Monitor.'
      );
      onStatusUpdate?.(null);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
    const id = setInterval(() => fetchDashboard(true), 15_000);
    return () => clearInterval(id);
  }, []);

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleSaveEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    saveMonitorEndpoint(serverUrl, apiKey);
    setFeedback('Conexão salva! Atualizando...');
    await fetchDashboard();
  };

  const handleSimulate = async () => {
    try {
      const res = await monitorApi.simulateDiskFull();
      setFeedback(
        `Simulação enviada! ${res.alertsTriggered} alerta(s) de disco cheio (94%) disparados pelo motor Java.`
      );
      await fetchDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro na simulação.');
    }
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rulesDraft) return;
    try {
      const saved = await monitorApi.updateRules(rulesDraft);
      setRulesDraft(saved);
      setFeedback('Regras de alerta de disco/RAM/CPU salvas no servidor Java!');
      await fetchDashboard(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar regras.');
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await monitorApi.saveChannel({
        name: chName.trim(),
        type: chType,
        webhookUrl: chWebhook.trim(),
        telegramBotToken: chTgToken.trim(),
        telegramChatId: chTgChatId.trim(),
        enabled: true,
      });
      setShowChannelForm(false);
      setChWebhook('');
      setChTgToken('');
      setChTgChatId('');
      setFeedback('Canal de alerta cadastrado! Clique em "Testar" para validar.');
      await fetchDashboard(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar canal.');
    }
  };

  const handleTestChannel = async (ch: NotificationChannel) => {
    setFeedback(`Enviando alerta de teste para ${ch.name}...`);
    try {
      const res = await monitorApi.testChannel(ch.id);
      setFeedback(
        res.ok
          ? `Alerta de teste enviado com sucesso para "${ch.name}" (${res.response})!`
          : `Falha ao testar "${ch.name}": ${res.error}`
      );
    } catch (err) {
      setFeedback(`Falha no teste: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const statusBadge = (status: VmSnapshot['status']) => {
    const map: Record<VmSnapshot['status'], { cls: string; label: string }> = {
      healthy: {
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        label: 'Saudável',
      },
      warning: {
        cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
        label: 'Atenção Disco',
      },
      critical: {
        cls: 'bg-red-500/20 text-red-300 border-red-500/50',
        label: 'CRÍTICO',
      },
      emergency: {
        cls: 'bg-rose-600/30 text-rose-200 border-rose-500 animate-pulse',
        label: 'EMERGÊNCIA DISCO',
      },
      offline: {
        cls: 'bg-slate-700/60 text-slate-200 border-slate-500',
        label: 'FORA DO AR',
      },
    };
    const item = map[status] || map.healthy;
    return (
      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${item.cls}`}>
        {item.label}
      </span>
    );
  };

  const cleanupCommands = `# 1. Ver quais pastas estão ocupando mais espaço na VM:
sudo du -xhd 1 / | sort -h
sudo du -xhd 1 /var | sort -h

# 2. Limpar logs antigos do systemd (mantém últimos 3 dias):
sudo journalctl --vacuum-time=3d

# 3. Limpar imagens/containers/cache órfãos do Docker:
docker system prune -af --volumes

# 4. Limpar cache do APT (Ubuntu/Debian):
sudo apt-get clean && sudo apt-get autoremove -y`;

  const agentInstallSnippet = `# Na sua VM do Google Cloud (Linux), rode dentro da pasta agent-node:
npm install && npm run build
bash install-systemd.sh "${serverUrl}" "${apiKey}" "$(hostname)"

# Ou teste um envio único imediato sem instalar serviço:
PARADISE_SERVER_URL="${serverUrl}" PARADISE_API_KEY="${apiKey}" node dist/index.js --once`;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Server className="w-6 h-6 text-rose-400" />
            VMs Cloud & Alertas de Disco Cheio
          </h2>
          <p className="text-xs text-slate-400">
            Backend Java (Monitor & Alert Engine) + Agente Node.js rodando nas suas VMs do Google Cloud com alertas automáticos no Discord, Telegram ou Slack.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowInstallGuide((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/20"
          >
            <Terminal className="w-3.5 h-3.5" />
            Instalar Agente na VM
          </button>
          <button
            onClick={handleSimulate}
            disabled={Boolean(error)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-40"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Simular Disco Cheio (94%)
          </button>
          <button
            onClick={() => fetchDashboard()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* Conexão com o Servidor Java */}
      <form
        onSubmit={handleSaveEndpoint}
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
      >
        <div className="flex-1 min-w-[220px]">
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            URL do Backend Java (`server-java` local ou Google Cloud Run)
          </label>
          <input
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://localhost:8085"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <div className="w-56">
          <label className="mb-1 block text-[11px] font-medium text-slate-400">
            X-Paradise-Key (opcional)
          </label>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Deixe vazio se local"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          Conectar
        </button>
        <div className="flex items-center gap-1.5 pb-2 text-xs">
          <span
            className={`h-2.5 w-2.5 rounded-full ${error ? 'bg-rose-500' : 'bg-emerald-400'}`}
          />
          <span className={error ? 'text-rose-300' : 'text-emerald-300'}>
            {error
              ? 'Desconectado'
              : data?.source === 'neon-postgresql'
                ? 'Base Neon (Google Cloud VM) Ativa'
                : 'Monitor Java Online'}
          </span>
        </div>
      </form>

      {feedback && (
        <div className="rounded-xl border border-emerald-700/50 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-amber-700/50 bg-amber-950/30 p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
            <AlertTriangle className="w-4 h-4" />
            Servidor Java Monitor não alcançado em {serverUrl}
          </div>
          <p className="text-xs text-amber-200/80">{error}</p>
          <p className="text-xs text-slate-300 pt-1">
            Para iniciar o backend Java agora no seu terminal, rode na pasta do PARADISE:
          </p>
          <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
            npm run start:java
          </pre>
        </div>
      )}

      {/* Guia de Instalação do Agente Node.js na VM */}
      {showInstallGuide && (
        <div className="rounded-2xl border border-indigo-500/40 bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              Instalar Agente Node.js na sua VM do Google Cloud (auto-detecção GCP + systemd 24/7)
            </h3>
            <button
              onClick={() => copy('agent-install', agentInstallSnippet)}
              className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
            >
              {copiedId === 'agent-install' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              Copiar comandos
            </button>
          </div>
          <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs text-emerald-300 overflow-x-auto">
            {agentInstallSnippet}
          </pre>
          <p className="text-xs text-slate-400">
            O agente detecta automaticamente Project ID, Zona e IP externo da VM via Metadata Server do Google Cloud, mede todas as partições de disco a cada 60 segundos e, quando o disco passa de 70%, identifica automaticamente qual pasta (<code className="text-amber-300">/var/log</code>, <code className="text-amber-300">/var/lib/docker</code>, etc.) está enchendo o disco!
          </p>
        </div>
      )}

      {data && (
        <>
          {/* Cards de resumo */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <span className="text-[11px] text-slate-400">VMs Monitoradas</span>
              <p className="mt-1 text-2xl font-bold text-white">{data.summary.totalVms}</p>
            </div>
            <div
              className={`rounded-xl border p-4 ${
                data.summary.criticalVms > 0
                  ? 'border-rose-500/60 bg-rose-950/30'
                  : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              <span className="text-[11px] text-slate-400">VMs em Estado Crítico</span>
              <p
                className={`mt-1 text-2xl font-bold ${
                  data.summary.criticalVms > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {data.summary.criticalVms}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <span className="text-[11px] text-slate-400">Alertas Pendentes</span>
              <p
                className={`mt-1 text-2xl font-bold ${
                  data.summary.unackedAlerts > 0 ? 'text-amber-400' : 'text-slate-200'
                }`}
              >
                {data.summary.unackedAlerts}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <span className="text-[11px] text-slate-400">Canais de Notificação</span>
              <p className="mt-1 text-2xl font-bold text-indigo-400">
                {data.summary.channelsEnabled}
              </p>
            </div>
          </div>

          {/* Lista de VMs */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              Servidores & VMs Conectados
            </h3>

            {data.vms.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 py-12 text-center space-y-3">
                <p className="text-sm text-slate-400">
                  Nenhuma VM enviou heartbeat ainda. Rode <code className="text-emerald-300">npm run agent:once</code> para testar com este PC ou clique em <strong>Simular Disco Cheio (94%)</strong>!
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {data.vms.map((vm) => (
                  <div
                    key={vm.id}
                    className={`rounded-2xl border p-5 space-y-4 ${
                      vm.status === 'emergency' || vm.status === 'critical'
                        ? 'border-rose-500/60 bg-rose-950/15'
                        : vm.status === 'warning'
                          ? 'border-amber-500/40 bg-amber-950/10'
                          : 'border-slate-800 bg-slate-900/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-base font-semibold text-white">{vm.name}</h4>
                          {statusBadge(vm.status)}
                        </div>
                        <p className="mt-1 text-xs text-slate-400 font-mono">
                          {vm.provider.toUpperCase()}
                          {vm.projectId ? ` · ${vm.projectId}` : ''}
                          {vm.zone ? ` · ${vm.zone}` : ''}
                          {vm.ip ? ` · ${vm.ip}` : ''}
                        </p>
                      </div>
                      <button
                        onClick={async () => {
                          await monitorApi.deleteVm(vm.id);
                          await fetchDashboard(true);
                        }}
                        title="Remover VM do painel"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Partições de Disco */}
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                        <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
                        Uso de Disco por Partição
                      </div>
                      {vm.disks.map((d) => (
                        <div key={`${vm.id}-${d.mount}`} className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-mono">
                            <span className="text-slate-200">
                              {d.mount}{' '}
                              <span className="text-slate-500">({d.filesystem || 'disk'})</span>
                            </span>
                            <span
                              className={
                                d.usedPercent >= data.rules.diskCriticalPercent
                                  ? 'font-bold text-rose-400'
                                  : d.usedPercent >= data.rules.diskWarningPercent
                                    ? 'font-semibold text-amber-300'
                                    : 'text-emerald-300'
                              }
                            >
                              {d.usedPercent.toFixed(1)}% ({d.freeGb.toFixed(1)} GB livre de{' '}
                              {d.totalGb.toFixed(1)} GB)
                            </span>
                          </div>
                          <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${diskBarColor(
                                d.usedPercent,
                                data.rules
                              )}`}
                              style={{ width: `${Math.min(100, Math.max(2, d.usedPercent))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* CPU, RAM e Uptime */}
                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3 text-xs">
                      <div>
                        <span className="flex items-center gap-1 text-[11px] text-slate-500">
                          <Cpu className="w-3 h-3" /> CPU
                        </span>
                        <p className="mt-0.5 font-mono font-semibold text-slate-200">
                          {vm.cpuPercent.toFixed(1)}%
                        </p>
                      </div>
                      <div>
                        <span className="flex items-center gap-1 text-[11px] text-slate-500">
                          <MemoryStick className="w-3 h-3" /> RAM
                        </span>
                        <p className="mt-0.5 font-mono font-semibold text-slate-200">
                          {vm.memoryPercent.toFixed(1)}% ({vm.memoryUsedGb.toFixed(1)}/
                          {vm.memoryTotalGb.toFixed(1)}G)
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500">Tempo ativo</span>
                        <p className="mt-0.5 font-mono font-semibold text-slate-200">
                          {formatUptime(vm.uptimeSeconds)}
                        </p>
                      </div>
                    </div>

                    {/* Top consumidores de disco */}
                    {vm.topConsumers && vm.topConsumers.length > 0 && (
                      <div className="rounded-xl border border-amber-800/40 bg-amber-950/20 p-3 space-y-1.5">
                        <span className="text-[11px] font-semibold text-amber-300">
                          Pastas consumindo mais disco nesta VM:
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {vm.topConsumers.map((c) => (
                            <span
                              key={c.path}
                              className="rounded-md bg-slate-950/80 border border-amber-800/40 px-2 py-0.5 font-mono text-[11px] text-amber-200"
                            >
                              {c.path}:{' '}
                              {c.sizeMb >= 1024
                                ? `${(c.sizeMb / 1024).toFixed(1)} GB`
                                : `${c.sizeMb.toFixed(0)} MB`}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="text-[11px] text-slate-500 flex justify-between">
                      <span>{vm.os}</span>
                      <span>Último sinal: {new Date(vm.lastSeenAt).toLocaleTimeString('pt-BR')}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Grid inferior: Incidentes + Canais & Regras */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Histórico de Alertas */}
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-400" />
                Histórico de Alertas ({data.alerts.length})
              </h3>

              {data.alerts.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Nenhum alerta disparado até o momento.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {data.alerts.map((evt) => (
                    <div
                      key={evt.id}
                      className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                        evt.severity === 'resolved'
                          ? 'border-emerald-800/40 bg-emerald-950/20'
                          : evt.acknowledged
                            ? 'border-slate-800 bg-slate-950/50 opacity-70'
                            : evt.severity === 'emergency' || evt.severity === 'critical'
                              ? 'border-rose-700/60 bg-rose-950/30'
                              : 'border-amber-700/50 bg-amber-950/20'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-slate-100">{evt.message}</span>
                        {!evt.acknowledged && evt.severity !== 'resolved' && (
                          <button
                            onClick={async () => {
                              await monitorApi.acknowledgeAlert(evt.id, data.source);
                              await fetchDashboard(true);
                            }}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-emerald-300 hover:bg-slate-700"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Ciente
                          </button>
                        )}
                      </div>
                      {evt.details && <p className="text-[11px] text-slate-400">{evt.details}</p>}
                      <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                        <span>
                          {evt.vmName} · {evt.metric.toUpperCase()} ({evt.severity})
                        </span>
                        <span>{new Date(evt.createdAt).toLocaleString('pt-BR')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Canais de Notificação + Regras */}
            <div className="space-y-5">
              {/* Canais (Discord, Telegram, Slack, Webhook) */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Onde Receber Alertas (Telegram / Discord / Slack)
                  </h3>
                  <button
                    onClick={() => setShowChannelForm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Novo Canal
                  </button>
                </div>

                {showChannelForm && (
                  <form
                    onSubmit={handleCreateChannel}
                    className="rounded-xl border border-indigo-500/30 bg-slate-950 p-3.5 space-y-3"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        required
                        value={chName}
                        onChange={(e) => setChName(e.target.value)}
                        placeholder="Nome do canal"
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                      <select
                        value={chType}
                        onChange={(e) => setChType(e.target.value as NotificationChannel['type'])}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="discord">Discord Webhook</option>
                        <option value="telegram">Telegram Bot</option>
                        <option value="slack">Slack Webhook</option>
                        <option value="webhook">Webhook HTTP Genérico</option>
                      </select>
                    </div>

                    {chType === 'telegram' ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          required
                          value={chTgToken}
                          onChange={(e) => setChTgToken(e.target.value)}
                          placeholder="Bot Token (do @BotFather)"
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                        <input
                          required
                          value={chTgChatId}
                          onChange={(e) => setChTgChatId(e.target.value)}
                          placeholder="Chat ID (ex: 123456789)"
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                    ) : (
                      <input
                        required
                        value={chWebhook}
                        onChange={(e) => setChWebhook(e.target.value)}
                        placeholder="https://discord.com/api/webhooks/..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                      />
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowChannelForm(false)}
                        className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-400"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Salvar Canal
                      </button>
                    </div>
                  </form>
                )}

                {data.channels.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Cadastre um Webhook do Discord ou Bot do Telegram para ser avisado no celular assim que o disco da VM passar do limite!
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data.channels.map((ch) => (
                      <div
                        key={ch.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-100">{ch.name}</p>
                          <p className="text-[11px] font-mono text-slate-500 uppercase">
                            {ch.type} · {ch.webhookUrl || ch.telegramChatId}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleTestChannel(ch)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-emerald-300 hover:bg-slate-700"
                          >
                            <Send className="w-3 h-3" />
                            Testar
                          </button>
                          <button
                            onClick={async () => {
                              await monitorApi.deleteChannel(ch.id);
                              await fetchDashboard(true);
                            }}
                            className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Limites de Alerta */}
              {rulesDraft && (
                <form
                  onSubmit={handleSaveRules}
                  className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3"
                >
                  <h3 className="text-sm font-semibold text-white">Limites de Alerta</h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
                    <div>
                      <label className="mb-1 block text-slate-400">Disco Atenção (%)</label>
                      <input
                        type="number"
                        value={rulesDraft.diskWarningPercent}
                        onChange={(e) =>
                          setRulesDraft({ ...rulesDraft, diskWarningPercent: Number(e.target.value) })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">Disco Crítico (%)</label>
                      <input
                        type="number"
                        value={rulesDraft.diskCriticalPercent}
                        onChange={(e) =>
                          setRulesDraft({ ...rulesDraft, diskCriticalPercent: Number(e.target.value) })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">Disco Emergência (%)</label>
                      <input
                        type="number"
                        value={rulesDraft.diskEmergencyPercent}
                        onChange={(e) =>
                          setRulesDraft({
                            ...rulesDraft,
                            diskEmergencyPercent: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">RAM Crítica (%)</label>
                      <input
                        type="number"
                        value={rulesDraft.memoryCriticalPercent}
                        onChange={(e) =>
                          setRulesDraft({
                            ...rulesDraft,
                            memoryCriticalPercent: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">Fora do ar após (min)</label>
                      <input
                        type="number"
                        value={rulesDraft.offlineTimeoutMinutes}
                        onChange={(e) =>
                          setRulesDraft({
                            ...rulesDraft,
                            offlineTimeoutMinutes: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">Intervalo alertas (min)</label>
                      <input
                        type="number"
                        value={rulesDraft.cooldownMinutes}
                        onChange={(e) =>
                          setRulesDraft({ ...rulesDraft, cooldownMinutes: Number(e.target.value) })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      Salvar Limites
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </>
      )}

      {/* Kit de Emergência: Comandos de Limpeza de Disco */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-400" />
            Kit de Emergência — Comandos Rápidos para Liberar Disco na VM Linux
          </h3>
          <button
            onClick={() => copy('cleanup', cleanupCommands)}
            className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
          >
            {copiedId === 'cleanup' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            Copiar comandos
          </button>
        </div>
        <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs text-sky-300 overflow-x-auto">
          {cleanupCommands}
        </pre>
      </div>
    </div>
  );
}
