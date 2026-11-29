import {
  Activity,
  Check,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';
import { useVault } from '../contexts/VaultContext';
import { slugify } from '../lib/commands';
import { monitorApi } from '../lib/monitorApi';
import type {
  DatabaseConnection,
  DatabaseEngine,
  DatabaseEnvironment,
  Project,
} from '../types';
import { VaultLockModal } from './VaultLockModal';

interface DataForgeViewProps {
  databases: DatabaseConnection[];
  projects: Project[];
  onSaveDatabase: (db: DatabaseConnection) => Promise<void>;
  onDeleteDatabase: (id: string) => Promise<void>;
  onLog?: (msg: string) => void;
}

const DEFAULT_PORTS: Record<DatabaseEngine, number> = {
  postgresql: 5432,
  mysql: 3306,
  mariadb: 3306,
  mssql: 1433,
  sqlite: 0,
  other: 5432,
};

const ENGINE_LABELS: Record<DatabaseEngine, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  mssql: 'SQL Server',
  sqlite: 'SQLite',
  other: 'SQL / Outro',
};

function buildConnectionUri(db: DatabaseConnection, password = '<SENHA>'): string {
  const user = encodeURIComponent(db.username || 'postgres');
  const pass = password === '<SENHA>' ? '<SENHA>' : encodeURIComponent(password);
  const host = db.host || 'localhost';
  const port = db.port || DEFAULT_PORTS[db.engine];
  const name = db.databaseName || 'postgres';

  if (db.engine === 'postgresql') {
    const ssl = db.sslMode ? `?sslmode=${db.sslMode}` : '';
    return `postgresql://${user}:${pass}@${host}:${port}/${name}${ssl}`;
  }
  if (db.engine === 'mysql' || db.engine === 'mariadb') {
    return `mysql://${user}:${pass}@${host}:${port}/${name}`;
  }
  if (db.engine === 'mssql') {
    return `sqlserver://${host}:${port};database=${name};user=${db.username || 'sa'};password=${pass};encrypt=true`;
  }
  if (db.engine === 'sqlite') {
    return `sqlite:///${db.databaseName || 'database.db'}`;
  }
  return `${db.engine}://${user}:${pass}@${host}:${port}/${name}`;
}

function buildCliCommand(db: DatabaseConnection): string {
  const host = db.host || 'localhost';
  const port = db.port || DEFAULT_PORTS[db.engine];
  const user = db.username || 'postgres';
  const name = db.databaseName || 'postgres';

  if (db.engine === 'postgresql') {
    const ssl = db.sslMode ? ` PGSSLMODE=${db.sslMode}` : '';
    return `${ssl ? `${ssl.trim()} ` : ''}psql -h ${host} -p ${port} -U ${user} -d ${name}`;
  }
  if (db.engine === 'mysql' || db.engine === 'mariadb') {
    return `mysql -h ${host} -P ${port} -u ${user} -p ${name}`;
  }
  if (db.engine === 'mssql') {
    return `sqlcmd -S ${host},${port} -U ${user} -d ${name}`;
  }
  if (db.engine === 'sqlite') {
    return `sqlite3 "${db.databaseName || 'database.db'}"`;
  }
  return buildConnectionUri(db);
}

function buildBackupCommand(db: DatabaseConnection): string {
  const host = db.host || 'localhost';
  const port = db.port || DEFAULT_PORTS[db.engine];
  const user = db.username || 'postgres';
  const name = db.databaseName || 'postgres';
  const stamp = new Date().toISOString().slice(0, 10);

  if (db.engine === 'postgresql') {
    return `pg_dump -h ${host} -p ${port} -U ${user} -d ${name} -F c -f backup-${db.slug}-${stamp}.dump`;
  }
  if (db.engine === 'mysql' || db.engine === 'mariadb') {
    return `mysqldump -h ${host} -P ${port} -u ${user} -p ${name} > backup-${db.slug}-${stamp}.sql`;
  }
  return `# Backup para ${db.name}`;
}

export function DataForgeView({
  databases,
  projects,
  onSaveDatabase,
  onDeleteDatabase,
  onLog,
}: DataForgeViewProps) {
  const { isUnlocked, encrypt, decrypt } = useVault();

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<DatabaseConnection | null>(null);
  const [showVaultPrompt, setShowVaultPrompt] = useState(false);
  const [filterEngine, setFilterEngine] = useState<'all' | DatabaseEngine>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, { password?: string; customUrl?: string }>>({});
  const [pingStatus, setPingStatus] = useState<
    Record<string, { loading?: boolean; reachable?: boolean; latencyMs?: number; error?: string }>
  >({});

  // Form states
  const [name, setName] = useState('');
  const [engine, setEngine] = useState<DatabaseEngine>('postgresql');
  const [environment, setEnvironment] = useState<DatabaseEnvironment>('prod');
  const [provider, setProvider] = useState('gcp-cloud-sql');
  const [projectId, setProjectId] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState<number>(5432);
  const [databaseName, setDatabaseName] = useState('');
  const [username, setUsername] = useState('postgres');
  const [sslMode, setSslMode] = useState('require');
  const [cloudSqlInstance, setCloudSqlInstance] = useState('');
  const [sshJumpHost, setSshJumpHost] = useState('');
  const [consoleUrl, setConsoleUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [customUriPaste, setCustomUriPaste] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const openNew = () => {
    setEditing(null);
    setName('');
    setEngine('postgresql');
    setEnvironment('prod');
    setProvider('gcp-cloud-sql');
    setProjectId('');
    setHost('');
    setPort(5432);
    setDatabaseName('');
    setUsername('postgres');
    setSslMode('require');
    setCloudSqlInstance('');
    setSshJumpHost('');
    setConsoleUrl('');
    setNotes('');
    setPasswordInput('');
    setCustomUriPaste('');
    setFormError(null);
    setShowForm(true);
  };

  const openEdit = (db: DatabaseConnection) => {
    setEditing(db);
    setName(db.name);
    setEngine(db.engine);
    setEnvironment(db.environment);
    setProvider(db.provider || 'gcp-cloud-sql');
    setProjectId(db.projectId || '');
    setHost(db.host || '');
    setPort(db.port || DEFAULT_PORTS[db.engine]);
    setDatabaseName(db.databaseName || '');
    setUsername(db.username || '');
    setSslMode(db.sslMode || 'require');
    setCloudSqlInstance(db.cloudSqlInstance || '');
    setSshJumpHost(db.sshJumpHost || '');
    setConsoleUrl(db.consoleUrl || '');
    setNotes(db.notes || '');
    setPasswordInput('');
    setCustomUriPaste('');
    setFormError(null);
    setShowForm(true);
  };

  // Auto-preenche host, porta, usuário, senha e banco ao colar uma URL postgresql:// ou mysql://
  const handleUriSmartPaste = (raw: string) => {
    setCustomUriPaste(raw);
    try {
      const normalized = raw.trim().replace(/^postgres:\/\//, 'postgresql://');
      const u = new URL(normalized);
      if (u.protocol.startsWith('postgres')) setEngine('postgresql');
      else if (u.protocol.startsWith('mysql')) setEngine('mysql');
      if (u.hostname) setHost(u.hostname);
      if (u.port) setPort(Number(u.port));
      if (u.username) setUsername(decodeURIComponent(u.username));
      if (u.password) setPasswordInput(decodeURIComponent(u.password));
      const dbPath = u.pathname.replace(/^\/+/, '');
      if (dbPath) setDatabaseName(dbPath);
      const ssl = u.searchParams.get('sslmode');
      if (ssl) setSslMode(ssl);
      if (!name && dbPath) setName(`${dbPath} (${u.hostname})`);
    } catch {
      // ignora enquanto o usuário ainda digita
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Informe um nome para o banco de dados.');
      return;
    }

    let encryptedSecret = editing?.encryptedSecret;
    if (passwordInput.trim()) {
      if (!isUnlocked) {
        setFormError('Desbloqueie o Cofre E2EE antes de salvar uma senha criptografada (ou deixe a senha em branco para salvar só os metadados).');
        setShowVaultPrompt(true);
        return;
      }
      encryptedSecret = await encrypt(
        JSON.stringify({
          password: passwordInput.trim(),
          customUrl: customUriPaste.trim() || undefined,
        })
      );
    }

    const now = new Date().toISOString();
    const slug = slugify(editing?.slug || name) || `db-${Date.now()}`;
    const id = editing?.id || `db-${slug}-${Math.random().toString(36).slice(2, 6)}`;

    await onSaveDatabase({
      id,
      name: name.trim(),
      slug,
      engine,
      environment,
      provider: provider.trim() || undefined,
      projectId: projectId || undefined,
      host: host.trim() || undefined,
      port: port > 0 ? port : undefined,
      databaseName: databaseName.trim() || undefined,
      username: username.trim() || undefined,
      sslMode: sslMode.trim() || undefined,
      cloudSqlInstance: cloudSqlInstance.trim() || undefined,
      sshJumpHost: sshJumpHost.trim() || undefined,
      consoleUrl: consoleUrl.trim() || undefined,
      notes: notes.trim() || undefined,
      encryptedSecret,
      createdAt: editing?.createdAt || now,
      updatedAt: now,
    });

    onLog?.(`[DATA FORGE] Banco "${name.trim()}" (${ENGINE_LABELS[engine]}) salvo.`);
    setShowForm(false);
  };

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleRevealSecret = async (db: DatabaseConnection) => {
    if (revealedSecrets[db.id]) {
      setRevealedSecrets((prev) => {
        const next = { ...prev };
        delete next[db.id];
        return next;
      });
      return;
    }
    if (!db.encryptedSecret) return;
    if (!isUnlocked) {
      setShowVaultPrompt(true);
      return;
    }
    try {
      const plain = await decrypt(db.encryptedSecret);
      const parsed = JSON.parse(plain) as { password?: string; customUrl?: string };
      setRevealedSecrets((prev) => ({ ...prev, [db.id]: parsed }));
    } catch {
      setShowVaultPrompt(true);
    }
  };

  const handleCopyRealUri = async (db: DatabaseConnection) => {
    let pass = '<SENHA>';
    if (db.encryptedSecret) {
      if (!isUnlocked) {
        setShowVaultPrompt(true);
        return;
      }
      const plain = await decrypt(db.encryptedSecret);
      const parsed = JSON.parse(plain) as { password?: string; customUrl?: string };
      if (parsed.customUrl) {
        await copy(`uri-${db.id}`, parsed.customUrl);
        return;
      }
      if (parsed.password) pass = parsed.password;
    }
    await copy(`uri-${db.id}`, buildConnectionUri(db, pass));
  };

  const handlePing = async (db: DatabaseConnection) => {
    if (!db.host) return;
    const p = db.port || DEFAULT_PORTS[db.engine];
    setPingStatus((prev) => ({ ...prev, [db.id]: { loading: true } }));
    try {
      const res = await monitorApi.pingDatabase(db.host, p);
      setPingStatus((prev) => ({
        ...prev,
        [db.id]: {
          loading: false,
          reachable: res.reachable,
          latencyMs: res.latencyMs,
          error: res.error,
        },
      }));
      onLog?.(
        res.reachable
          ? `[DATA FORGE] ${db.name} (${db.host}:${p}) ONLINE em ${res.latencyMs}ms.`
          : `[DATA FORGE] ${db.name} (${db.host}:${p}) INACESSÍVEL: ${res.error}`
      );
    } catch (err) {
      setPingStatus((prev) => ({
        ...prev,
        [db.id]: {
          loading: false,
          reachable: false,
          error:
            err instanceof Error
              ? err.message
              : 'Inicie o servidor Java (`npm run start:java`) para testar TCP.',
        },
      }));
    }
  };

  const filtered = databases.filter((d) => filterEngine === 'all' || d.engine === filterEngine);
  const projectsMap = new Map(projects.map((p) => [p.id, p]));

  const envBadge: Record<DatabaseEnvironment, string> = {
    prod: 'border-[#9F1239]/70 bg-[#9F1239]/20 text-rose-200',
    staging: 'border-amber-600/50 bg-amber-950/40 text-amber-300',
    dev: 'border-[#8954D1]/50 bg-[#291B40] text-purple-200',
    local: 'border-[#30283D] bg-[#101016] text-[#948EA3]',
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#8954D1]">
            CENTRAL DE DADOS
          </span>
          <h2 className="mt-0.5 font-display text-2xl font-bold text-[#E8E4EF] flex items-center gap-2.5">
            <Database className="w-6 h-6 text-[#8954D1]" />
            Bancos de Dados — SQL & PostgreSQL
          </h2>
          <p className="text-xs text-[#948EA3]">
            Centralize acessos PostgreSQL, MySQL, MariaDB, SQL Server, Cloud SQL e Supabase com senhas cifradas E2EE, teste TCP real via Java e comandos prontos (`psql`, `pg_dump`, túnel SSH e `cloud-sql-proxy`).
          </p>
        </div>
        <button
          onClick={openNew}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#8954D1] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#9B69E0] transition-colors paradise-glow"
        >
          <Plus className="w-4 h-4" />
          Novo Banco SQL / Postgres
        </button>
      </div>

      {/* Filtros por Engine */}
      <div className="flex flex-wrap gap-1.5">
        {(['all', 'postgresql', 'mysql', 'mariadb', 'mssql', 'sqlite'] as const).map((eng) => (
          <button
            key={eng}
            onClick={() => setFilterEngine(eng)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              filterEngine === eng
                ? 'border-[#8954D1] bg-[#291B40] text-[#E8E4EF]'
                : 'border-[#30283D] bg-[#191821] text-[#948EA3] hover:text-[#E8E4EF]'
            }`}
          >
            {eng === 'all' ? `Todos (${databases.length})` : ENGINE_LABELS[eng]}
          </button>
        ))}
      </div>

      {/* Formulário de Cadastro/Edição */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-[#8954D1]/50 bg-[#191821] p-5 space-y-4"
        >
          <h3 className="font-display text-sm font-semibold text-[#E8E4EF]">
            {editing ? `Editar Banco — ${editing.name}` : 'Cadastrar Conexão SQL / PostgreSQL'}
          </h3>

          <div>
            <label className="mb-1 block text-xs text-[#948EA3]">
              Colar String de Conexão (opcional — preenche servidor, porta, usuário, banco e senha automaticamente)
            </label>
            <input
              type="password"
              value={customUriPaste}
              onChange={(e) => handleUriSmartPaste(e.target.value)}
              placeholder="postgresql://postgres:senha@34.95.x.x:5432/meu_banco?sslmode=require"
              className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3.5 py-2 font-mono text-xs text-[#34D399] focus:border-[#8954D1] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Nome da Conexão *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Postgres Produção GCP"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Motor do Banco</label>
              <select
                value={engine}
                onChange={(e) => {
                  const next = e.target.value as DatabaseEngine;
                  setEngine(next);
                  setPort(DEFAULT_PORTS[next]);
                  if (next === 'postgresql' && username === 'root') setUsername('postgres');
                  if ((next === 'mysql' || next === 'mariadb') && username === 'postgres') setUsername('root');
                }}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
              >
                <option value="postgresql">PostgreSQL</option>
                <option value="mysql">MySQL</option>
                <option value="mariadb">MariaDB</option>
                <option value="mssql">SQL Server</option>
                <option value="sqlite">SQLite</option>
                <option value="other">Outro SQL</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Ambiente</label>
              <select
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as DatabaseEnvironment)}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
              >
                <option value="prod">Produção</option>
                <option value="staging">Homologação</option>
                <option value="dev">Desenvolvimento</option>
                <option value="local">Local</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Provedor</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
              >
                <option value="gcp-cloud-sql">Google Cloud SQL</option>
                <option value="vm-self-hosted">VM Própria (GCP / VPS)</option>
                <option value="supabase">Supabase (PostgreSQL)</option>
                <option value="neon">Neon (PostgreSQL)</option>
                <option value="aws-rds">AWS RDS</option>
                <option value="local">Localhost / Docker</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Projeto Vinculado</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
              >
                <option value="">— Nenhum projeto —</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Modo SSL</label>
              <select
                value={sslMode}
                onChange={(e) => setSslMode(e.target.value)}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              >
                <option value="require">require</option>
                <option value="prefer">prefer</option>
                <option value="verify-full">verify-full</option>
                <option value="disable">disable</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Servidor / IP</label>
              <input
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="34.95.x.x ou db.projeto.supabase.co"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Porta</label>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Nome do Banco</label>
              <input
                value={databaseName}
                onChange={(e) => setDatabaseName(e.target.value)}
                placeholder="postgres"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">Usuário</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="postgres"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#34D399] flex items-center gap-1">
                <Lock className="w-3 h-3" /> Senha (salva cifrada E2EE)
              </label>
              <input
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                placeholder={editing?.encryptedSecret ? 'Deixe vazio para manter atual' : 'Opcional — protegida por AES-256-GCM'}
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">
                Instância Cloud SQL (opcional)
              </label>
              <input
                value={cloudSqlInstance}
                onChange={(e) => setCloudSqlInstance(e.target.value)}
                placeholder="meu-projeto:southamerica-east1:pg-prod"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#948EA3]">
                Túnel SSH / Servidor Ponte (opcional)
              </label>
              <input
                value={sshJumpHost}
                onChange={(e) => setSshJumpHost(e.target.value)}
                placeholder="ubuntu@34.95.120.42"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 font-mono text-xs text-[#E8E4EF]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-[#948EA3]">
                URL do Console / Admin (Cloud SQL, Supabase, pgAdmin...)
              </label>
              <input
                value={consoleUrl}
                onChange={(e) => setConsoleUrl(e.target.value)}
                placeholder="https://console.cloud.google.com/sql/instances"
                className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#948EA3]">Notas</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Precisa liberar IP no firewall do GCP ou usar túnel SSH..."
              className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3 py-2 text-xs text-[#E8E4EF]"
            />
          </div>

          {formError && (
            <p className="rounded-lg border border-[#9F1239]/60 bg-[#9F1239]/20 px-3 py-2 text-xs text-rose-200">
              {formError}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-[#30283D] px-4 py-2 text-xs text-[#948EA3] hover:text-[#E8E4EF]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#8954D1] px-5 py-2 text-xs font-semibold text-white hover:bg-[#9B69E0]"
            >
              Salvar Conexão
            </button>
          </div>
        </form>
      )}

      {/* Lista de Bancos */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#30283D] py-14 text-center space-y-3">
          <Database className="w-8 h-8 text-[#8954D1]/60 mx-auto" />
          <p className="text-sm text-[#948EA3]">
            Nenhum banco SQL/PostgreSQL cadastrado ainda. Cadastre seus bancos do Google Cloud SQL, VM, Supabase ou Neon para acessar de qualquer PC!
          </p>
          <button
            onClick={openNew}
            className="rounded-xl bg-[#8954D1] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9B69E0]"
          >
            Cadastrar Primeiro Banco
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((db) => {
            const linkedProj = db.projectId ? projectsMap.get(db.projectId) : undefined;
            const ping = pingStatus[db.id];
            const revealed = revealedSecrets[db.id];
            const cliCmd = buildCliCommand(db);
            const dumpCmd = buildBackupCommand(db);
            const sshTunnelCmd = db.sshJumpHost
              ? `ssh -L ${db.port || 5432}:127.0.0.1:${db.port || 5432} ${db.sshJumpHost} -N`
              : null;
            const cloudSqlProxyCmd = db.cloudSqlInstance
              ? `cloud-sql-proxy --port ${db.port || 5432} ${db.cloudSqlInstance}`
              : null;

            return (
              <div key={db.id} className="paradise-card rounded-2xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-display text-base font-semibold text-[#E8E4EF]">
                        {db.name}
                      </h3>
                      <span className="rounded-md border border-[#8954D1]/40 bg-[#291B40] px-2 py-0.5 font-mono text-[10px] font-semibold text-purple-200">
                        {ENGINE_LABELS[db.engine]}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase ${envBadge[db.environment]}`}
                      >
                        {db.environment}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-[#948EA3]">
                      {db.host ? `${db.host}:${db.port || DEFAULT_PORTS[db.engine]}` : 'sem host'}
                      {db.databaseName ? ` / ${db.databaseName}` : ''}
                      {db.username ? ` · user: ${db.username}` : ''}
                    </p>
                    {linkedProj && (
                      <p className="mt-1 text-[11px] text-[#8954D1]">
                        Projeto vinculado: <span className="font-medium">{linkedProj.name}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    {db.consoleUrl && (
                      <a
                        href={db.consoleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir Console do Banco"
                        className="rounded-lg p-1.5 text-[#948EA3] hover:bg-[#291B40] hover:text-[#E8E4EF]"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                    <button
                      onClick={() => openEdit(db)}
                      title="Editar"
                      className="rounded-lg p-1.5 text-[#948EA3] hover:bg-[#291B40] hover:text-[#E8E4EF]"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onDeleteDatabase(db.id)}
                      title="Excluir"
                      className="rounded-lg p-1.5 text-[#948EA3] hover:bg-[#9F1239]/25 hover:text-rose-300"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Status de Teste TCP Real (via Backend Java) */}
                {ping && (
                  <div
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-mono ${
                      ping.loading
                        ? 'border-[#30283D] bg-[#101016] text-[#948EA3]'
                        : ping.reachable
                          ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
                          : 'border-[#9F1239]/60 bg-[#9F1239]/20 text-rose-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {ping.loading ? (
                        <Activity className="w-3.5 h-3.5 animate-spin" />
                      ) : ping.reachable ? (
                        <Wifi className="w-3.5 h-3.5" />
                      ) : (
                        <WifiOff className="w-3.5 h-3.5" />
                      )}
                      {ping.loading
                        ? 'Testando porta TCP via Backend Java...'
                        : ping.reachable
                          ? `PORTA ABERTA / ONLINE (${ping.latencyMs}ms)`
                          : `INACESSÍVEL: ${ping.error}`}
                    </span>
                  </div>
                )}

                {/* Connection String */}
                <div className="rounded-xl border border-[#30283D] bg-[#101016] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#948EA3]">
                    <span className="inline-flex items-center gap-1">
                      <KeyRound className="w-3 h-3 text-[#34D399]" />
                      String de Conexão {db.encryptedSecret ? '(senha no Cofre E2EE)' : '(sem senha salva)'}
                    </span>
                    <div className="flex items-center gap-2">
                      {db.encryptedSecret && (
                        <button
                          onClick={() => handleRevealSecret(db)}
                          className="inline-flex items-center gap-1 text-[#948EA3] hover:text-[#E8E4EF]"
                        >
                          {revealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                          {revealed ? 'Ocultar' : 'Revelar'}
                        </button>
                      )}
                      <button
                        onClick={() => handleCopyRealUri(db)}
                        className="inline-flex items-center gap-1 text-[#8954D1] hover:text-purple-300"
                      >
                        {copiedId === `uri-${db.id}` ? (
                          <Check className="w-3 h-3 text-[#34D399]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedId === `uri-${db.id}` ? 'Copiada!' : 'Copiar URL'}
                      </button>
                    </div>
                  </div>
                  <code className="block truncate font-mono text-[11px] text-[#E8E4EF]">
                    {revealed?.customUrl ||
                      buildConnectionUri(db, revealed?.password || '••••••••')}
                  </code>
                </div>

                {/* Comandos Rápidos: psql/mysql, pg_dump, Túnel SSH, Cloud SQL Proxy */}
                <div className="flex flex-wrap gap-2">
                  {db.host && (
                    <button
                      onClick={() => handlePing(db)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#34D399]/40 bg-[#34D399]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#34D399] hover:bg-[#34D399]/20"
                    >
                      <Activity className="w-3.5 h-3.5" />
                      Testar TCP
                    </button>
                  )}

                  <button
                    onClick={() => copy(`cli-${db.id}`, cliCmd)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1.5 text-[11px] font-mono text-[#E8E4EF] hover:border-[#8954D1]"
                  >
                    {copiedId === `cli-${db.id}` ? (
                      <Check className="w-3 h-3 text-[#34D399]" />
                    ) : (
                      <Terminal className="w-3 h-3 text-[#8954D1]" />
                    )}
                    {db.engine === 'postgresql' ? 'psql' : db.engine === 'mysql' || db.engine === 'mariadb' ? 'mysql' : 'CLI SQL'}
                  </button>

                  {(db.engine === 'postgresql' || db.engine === 'mysql' || db.engine === 'mariadb') && (
                    <button
                      onClick={() => copy(`dump-${db.id}`, dumpCmd)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1.5 text-[11px] font-mono text-[#948EA3] hover:border-[#8954D1] hover:text-[#E8E4EF]"
                    >
                      {copiedId === `dump-${db.id}` ? (
                        <Check className="w-3 h-3 text-[#34D399]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {db.engine === 'postgresql' ? 'pg_dump' : 'mysqldump'}
                    </button>
                  )}

                  {sshTunnelCmd && (
                    <button
                      onClick={() => copy(`ssh-${db.id}`, sshTunnelCmd)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1.5 text-[11px] font-mono text-amber-300 hover:border-amber-500"
                    >
                      {copiedId === `ssh-${db.id}` ? (
                        <Check className="w-3 h-3 text-[#34D399]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      Túnel SSH
                    </button>
                  )}

                  {cloudSqlProxyCmd && (
                    <button
                      onClick={() => copy(`proxy-${db.id}`, cloudSqlProxyCmd)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1.5 text-[11px] font-mono text-sky-300 hover:border-sky-500"
                    >
                      {copiedId === `proxy-${db.id}` ? (
                        <Check className="w-3 h-3 text-[#34D399]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      Cloud SQL Proxy
                    </button>
                  )}
                </div>

                {db.notes && <p className="text-[11px] text-[#948EA3]">{db.notes}</p>}

                <div className="border-t border-[#30283D]/70 pt-2.5 font-mono text-[11px] text-[#777383]">
                  paradise db connect {db.slug}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showVaultPrompt && <VaultLockModal onClose={() => setShowVaultPrompt(false)} />}
    </div>
  );
}
