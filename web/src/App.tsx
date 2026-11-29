import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Database,
  Flame,
  FolderGit2,
  GitBranch,
  KeyRound,
  Laptop,
  LayoutDashboard,
  LayoutGrid,
  List,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Settings,
  Star,
  Terminal,
  Triangle,
  Unlock,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountsView } from './components/AccountsView';
import { AuthGate } from './components/AuthGate';
import { DataForgeView } from './components/DataForgeView';
import { DeploymentsView } from './components/DeploymentsView';
import { EnvVaultModal } from './components/EnvVaultModal';
import { ParadiseLogo } from './components/ParadiseLogo';
import { ProjectCard } from './components/ProjectCard';
import { ProjectModal } from './components/ProjectModal';
import { QuickCloneModal } from './components/QuickCloneModal';
import { SetupGuideView } from './components/SetupGuideView';
import { SyncCenterModal } from './components/SyncCenterModal';
import { VaultLockModal } from './components/VaultLockModal';
import { VmsMonitorView } from './components/VmsMonitorView';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { VaultProvider, useVault } from './contexts/VaultContext';
import { monitorApi, type MonitorDashboardResponse } from './lib/monitorApi';
import type { AccountProfile, DatabaseConnection, Project } from './types';

type Tab = 'dashboard' | 'projects' | 'favorites' | 'deployments' | 'databases' | 'vms' | 'accounts' | 'setup';
type ProviderFilter = 'all' | 'github' | 'gitlab' | 'vercel' | 'firebase' | 'gcp' | 'env';

interface SystemLogEntry {
  at: string;
  level: 'INFO' | 'SYNC' | 'WARN';
  message: string;
}

function DashboardShell() {
  const {
    user,
    loading,
    firebaseConfigured,
    isLocalMode,
    backendKind,
    backendError,
    storage,
    exitLocalMode,
    logout,
  } = useAuth();
  const { isUnlocked, lockVault } = useVault();

  const [tab, setTab] = useState<Tab>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [sortBy, setSortBy] = useState<'updated' | 'name'>('updated');

  const [projects, setProjects] = useState<Project[]>([]);
  const [accounts, setAccounts] = useState<AccountProfile[]>([]);
  const [databases, setDatabases] = useState<DatabaseConnection[]>([]);
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');

  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [cloneProject, setCloneProject] = useState<Project | null>(null);
  const [vaultProject, setVaultProject] = useState<Project | null>(null);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [showVaultLockModal, setShowVaultLockModal] = useState(false);
  const [monitorData, setMonitorData] = useState<MonitorDashboardResponse | null>(null);
  const [logs, setLogs] = useState<SystemLogEntry[]>([
    {
      at: new Date().toLocaleTimeString('pt-BR'),
      level: 'INFO',
      message: 'PARADISE inicializado. Pronto para acessar seus projetos, bancos SQL e VMs.',
    },
  ]);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const pushLog = useCallback((message: string, level: SystemLogEntry['level'] = 'INFO') => {
    setLogs((prev) => [
      { at: new Date().toLocaleTimeString('pt-BR'), level, message },
      ...prev.slice(0, 14),
    ]);
  }, []);

  useEffect(() => {
    const unsubProjects = storage.subscribeProjects(setProjects);
    const unsubAccounts = storage.subscribeAccounts(setAccounts);
    const unsubDatabases = storage.subscribeDatabases(setDatabases);
    return () => {
      unsubProjects();
      unsubAccounts();
      unsubDatabases();
    };
  }, [storage]);

  // Polling silencioso do backend Java para mostrar banner de alerta crítico de disco cheio em qualquer aba
  useEffect(() => {
    const poll = () => {
      monitorApi
        .getDashboard()
        .then(setMonitorData)
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 30_000);
    return () => clearInterval(timer);
  }, []);

  // Atalho Ctrl+K para focar na busca
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const accountsMap = useMemo(() => {
    const m = new Map<string, AccountProfile>();
    accounts.forEach((a) => m.set(a.id, a));
    return m;
  }, [accounts]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (tab === 'favorites' && !p.favorite) return false;
      if (providerFilter === 'github' && p.git?.provider !== 'github') return false;
      if (providerFilter === 'gitlab' && p.git?.provider !== 'gitlab') return false;
      if (providerFilter === 'vercel' && !p.vercel) return false;
      if (providerFilter === 'firebase' && !p.firebase) return false;
      if (providerFilter === 'gcp' && !p.gcp) return false;
      if (providerFilter === 'env' && !p.hasEnvVault) return false;

      if (accountFilter !== 'all' && p.accountId !== accountFilter) return false;

      if (!q) return true;
      const haystack = [
        p.name,
        p.slug,
        p.description || '',
        p.git?.owner || '',
        p.git?.repo || '',
        p.vercel?.projectName || '',
        p.firebase?.projectId || '',
        p.gcp?.projectId || '',
        ...(p.tags || []),
        ...(p.stack || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    return list;
  }, [projects, tab, providerFilter, accountFilter, search, sortBy]);

  const resumeProjects = useMemo(() => {
    return [...projects]
      .sort((a, b) => (b.lastOpenedAt || b.updatedAt || '').localeCompare(a.lastOpenedAt || a.updatedAt || ''))
      .slice(0, 3);
  }, [projects]);

  const stats = useMemo(
    () => ({
      total: projects.length,
      favorites: projects.filter((p) => p.favorite).length,
      databases: databases.length,
      vms: monitorData?.summary.totalVms ?? 0,
      vaults: projects.filter((p) => p.hasEnvVault).length,
    }),
    [projects, databases, monitorData]
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center paradise-grid-bg text-[#948EA3] font-mono text-xs">
        Inicializando PARADISE...
      </div>
    );
  }

  if (firebaseConfigured && !user && !isLocalMode) {
    return <AuthGate />;
  }

  const markProjectOpened = async (proj: Project) => {
    const now = new Date().toISOString();
    await storage.saveProject({ ...proj, lastOpenedAt: now, updatedAt: proj.updatedAt || now });
  };

  const handleOpenClone = (proj: Project) => {
    setCloneProject(proj);
    markProjectOpened(proj).catch(() => {});
    pushLog(`Acesso de clonagem aberto para "${proj.name}".`);
  };

  const handleSaveProject = async (proj: Project) => {
    await storage.saveProject(proj);
    pushLog(`Projeto "${proj.name}" salvo no catálogo.`);
  };

  const handleDeleteProject = async (proj: Project) => {
    if (!window.confirm(`Excluir "${proj.name}" do catálogo PARADISE? (Não exclui no GitHub/GitLab)`)) {
      return;
    }
    await storage.deleteProject(proj.id);
    pushLog(`Projeto "${proj.name}" removido do catálogo.`, 'WARN');
  };

  const handleToggleFavorite = async (proj: Project) => {
    await storage.saveProject({
      ...proj,
      favorite: !proj.favorite,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleImportComplete = async (imported: Project[]) => {
    for (const p of imported) {
      await storage.saveProject(p);
    }
    pushLog(`${imported.length} projeto(s) sincronizado(s) via API.`, 'SYNC');
  };

  const handleVaultStatusChange = async (proj: Project, hasEnvVault: boolean) => {
    await storage.saveProject({
      ...proj,
      hasEnvVault,
      updatedAt: new Date().toISOString(),
    });
    pushLog(`Cofre .env atualizado para "${proj.name}".`);
  };

  const jumpToProvider = (prov: ProviderFilter) => {
    setProviderFilter(prov);
    setTab('projects');
  };

  const navBtn = (
    active: boolean,
    onClick: () => void,
    icon: React.ReactNode,
    label: string,
    badge?: React.ReactNode
  ) => (
    <button
      onClick={onClick}
      title={sidebarCollapsed ? label : undefined}
      className={`flex w-full items-center ${
        sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
      } rounded-xl py-2 text-[13px] font-medium transition-colors ${
        active
          ? 'bg-[#291B40] text-[#E8E4EF] border border-[#8954D1]/50'
          : 'text-[#948EA3] border border-transparent hover:bg-[#191821] hover:text-[#E8E4EF]'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        {icon}
        {!sidebarCollapsed && <span className="truncate">{label}</span>}
      </span>
      {!sidebarCollapsed && badge}
    </button>
  );

  const tabTitles: Record<Tab, string> = {
    dashboard: 'Painel Central',
    projects: 'Cofre de Projetos',
    favorites: 'Favoritos',
    deployments: 'Publicações',
    databases: 'Bancos de Dados — SQL & PostgreSQL',
    vms: 'VMs & Alertas de Disco',
    accounts: 'Contas & SSH',
    setup: 'Configurações & Nuvem',
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row paradise-grid-bg text-[#E8E4EF]">
      {/* Sidebar Obsidian (#101016) */}
      <aside
        className={`${
          sidebarCollapsed ? 'lg:w-[74px]' : 'lg:w-[248px]'
        } shrink-0 border-b lg:border-b-0 lg:border-r border-[#30283D] bg-[#101016]/95 flex flex-col justify-between p-3.5 transition-all duration-200`}
      >
        <div className="space-y-5">
          {/* Brand + Recolher */}
          <div className="flex items-center justify-between gap-2 px-0.5">
            <ParadiseLogo size={34} compact={sidebarCollapsed} />
            <button
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
              className="hidden lg:inline-flex rounded-lg border border-[#30283D] bg-[#191821] p-1 text-[#948EA3] hover:text-[#E8E4EF]"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronLeft className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* ESPAÇO DE TRABALHO */}
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-2.5 pb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#777383]">
                Espaço de Trabalho
              </p>
            )}
            {navBtn(
              tab === 'dashboard',
              () => setTab('dashboard'),
              <LayoutDashboard className="w-4 h-4 shrink-0 text-[#8954D1]" />,
              'Painel Central'
            )}
            {navBtn(
              tab === 'projects',
              () => {
                setProviderFilter('all');
                setTab('projects');
              },
              <FolderGit2 className="w-4 h-4 shrink-0" />,
              'Meus Projetos',
              <span className="rounded bg-[#191821] border border-[#30283D] px-1.5 py-0.5 font-mono text-[10px] text-[#948EA3]">
                {projects.length}
              </span>
            )}
            {navBtn(
              tab === 'favorites',
              () => setTab('favorites'),
              <Star className="w-4 h-4 shrink-0 text-amber-400" />,
              'Favoritos',
              <span className="rounded bg-[#191821] border border-[#30283D] px-1.5 py-0.5 font-mono text-[10px] text-[#948EA3]">
                {stats.favorites}
              </span>
            )}
            {navBtn(
              tab === 'deployments',
              () => setTab('deployments'),
              <Rocket className="w-4 h-4 shrink-0" />,
              'Publicações'
            )}
          </div>

          {/* INFRAESTRUTURA & DADOS */}
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-2.5 pb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#777383]">
                Infraestrutura & Dados
              </p>
            )}
            {navBtn(
              tab === 'databases',
              () => setTab('databases'),
              <Database className="w-4 h-4 shrink-0 text-[#34D399]" />,
              'Bancos SQL & Postgres',
              <span className="rounded bg-[#191821] border border-[#30283D] px-1.5 py-0.5 font-mono text-[10px] text-[#34D399]">
                {databases.length}
              </span>
            )}
            {navBtn(
              tab === 'vms',
              () => setTab('vms'),
              <Server className="w-4 h-4 shrink-0 text-rose-400" />,
              'VMs & Alertas',
              monitorData && monitorData.summary.unackedAlerts > 0 ? (
                <span className="rounded bg-[#9F1239] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white animate-pulse">
                  {monitorData.summary.unackedAlerts}
                </span>
              ) : (
                <span className="rounded bg-[#191821] border border-[#30283D] px-1.5 py-0.5 font-mono text-[10px] text-[#948EA3]">
                  {stats.vms}
                </span>
              )
            )}
          </div>

          {/* CONEXÕES */}
          {!sidebarCollapsed && (
            <div className="space-y-1">
              <p className="px-2.5 pb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#777383]">
                Conexões
              </p>
              <div className="grid grid-cols-2 gap-1.5 px-1">
                <button
                  onClick={() => jumpToProvider('github')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-[11px] text-[#E8E4EF] hover:border-[#8954D1]"
                >
                  <GitBranch className="w-3 h-3 text-[#948EA3]" /> GitHub
                </button>
                <button
                  onClick={() => jumpToProvider('gitlab')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-[11px] text-[#E8E4EF] hover:border-[#8954D1]"
                >
                  <GitBranch className="w-3 h-3 text-orange-400" /> GitLab
                </button>
                <button
                  onClick={() => jumpToProvider('vercel')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-[11px] text-[#E8E4EF] hover:border-[#8954D1]"
                >
                  <Triangle className="w-2.5 h-2.5 fill-current" /> Vercel
                </button>
                <button
                  onClick={() => jumpToProvider('firebase')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-[11px] text-[#E8E4EF] hover:border-[#8954D1]"
                >
                  <Flame className="w-3 h-3 text-amber-400" /> Firebase
                </button>
                <button
                  onClick={() => jumpToProvider('gcp')}
                  className="col-span-2 flex items-center gap-1.5 rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-[11px] text-[#E8E4EF] hover:border-[#8954D1]"
                >
                  <Cloud className="w-3 h-3 text-sky-400" /> Google Cloud (GCP)
                </button>
              </div>
            </div>
          )}

          {/* SISTEMA */}
          <div className="space-y-1">
            {!sidebarCollapsed && (
              <p className="px-2.5 pb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-[#777383]">
                Sistema
              </p>
            )}
            {navBtn(
              tab === 'accounts',
              () => setTab('accounts'),
              <Users className="w-4 h-4 shrink-0" />,
              'Contas & SSH'
            )}
            {navBtn(
              tab === 'setup',
              () => setTab('setup'),
              <Settings className="w-4 h-4 shrink-0" />,
              'Configurações & Nuvem'
            )}
          </div>
        </div>

        {/* Rodapé: Cofre E2EE + Status Cloud */}
        <div className="mt-5 space-y-2 border-t border-[#30283D] pt-3.5">
          <button
            onClick={() => (isUnlocked ? lockVault() : setShowVaultLockModal(true))}
            className={`flex w-full items-center justify-center gap-2 rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors ${
              isUnlocked
                ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399]'
                : 'border-[#30283D] bg-[#191821] text-[#948EA3] hover:border-[#8954D1] hover:text-[#E8E4EF]'
            }`}
            title="Cofre E2EE (AES-256-GCM)"
          >
            {isUnlocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {!sidebarCollapsed && <span>{isUnlocked ? 'Cofre Aberto' : 'Desbloquear Cofre'}</span>}
          </button>

          {!sidebarCollapsed && (
            <div className="rounded-xl border border-[#30283D] bg-[#191821] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium">
                {backendKind === 'neon' ? (
                  <>
                    <Database className="w-3.5 h-3.5 text-[#34D399]" />
                    <span className="text-[#34D399] truncate">Neon PostgreSQL Ativo</span>
                  </>
                ) : backendKind === 'firestore' ? (
                  <>
                    <Cloud className="w-3.5 h-3.5 text-[#34D399]" />
                    <span className="text-[#34D399] truncate">Nuvem Firebase Ativa</span>
                  </>
                ) : (
                  <>
                    <Laptop className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-amber-300">Modo Local (Demo)</span>
                  </>
                )}
              </div>
              {user ? (
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#948EA3]">
                  <span className="truncate">{user.email || user.displayName}</span>
                  <button onClick={logout} title="Sair" className="hover:text-rose-400">
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : firebaseConfigured ? (
                <button
                  onClick={exitLocalMode}
                  className="w-full rounded-lg bg-[#8954D1] py-1 text-[11px] font-semibold text-white hover:bg-[#9B69E0]"
                >
                  Login na Nuvem
                </button>
              ) : (
                <button
                  onClick={() => setTab('setup')}
                  className="w-full rounded-lg border border-[#30283D] bg-[#101016] py-1 text-[11px] text-[#948EA3] hover:border-[#8954D1] hover:text-[#E8E4EF]"
                >
                  Conectar Firebase →
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Área Principal com Header de 64px */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 shrink-0 border-b border-[#30283D] bg-[#101016]/90 backdrop-blur-md px-5 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="font-display text-base font-semibold text-[#E8E4EF] truncate">
              {tabTitles[tab]}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 flex-1 max-w-xl justify-end">
            <div className="relative hidden sm:block flex-1 max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#777383]" />
              <input
                ref={searchInputRef}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (tab !== 'projects' && tab !== 'favorites') setTab('projects');
                }}
                placeholder="Buscar projetos... (Ctrl+K)"
                className="w-full rounded-xl border border-[#30283D] bg-[#191821] pl-9 pr-3 py-1.5 text-xs text-[#E8E4EF] placeholder-[#777383] focus:border-[#8954D1] focus:outline-none"
              />
            </div>

            <button
              onClick={() => setShowSyncModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#30283D] bg-[#191821] px-3 py-1.5 text-xs font-medium text-[#E8E4EF] hover:border-[#8954D1] transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#8954D1]" />
              <span className="hidden md:inline">Sincronizar</span>
            </button>

            <button
              onClick={() => {
                setEditingProject(null);
                setShowProjectModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#8954D1] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#9B69E0] transition-colors paradise-glow"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo Projeto</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-5 lg:p-8 overflow-y-auto">
          {/* Aviso de conexão com a Base Neon (ex: DATABASE_URL faltando na Vercel) */}
          {backendError && backendKind === 'neon' && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-amber-950/35 px-4 py-3 text-xs text-amber-100">
              <div>
                <strong>Atenção na conexão com o Neon PostgreSQL:</strong> {backendError}
              </div>
              <button
                onClick={() => setTab('setup')}
                className="rounded-lg border border-amber-500/50 bg-amber-900/40 px-3 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-900/70"
              >
                Ver Configurações
              </button>
            </div>
          )}

          {/* Banner Global de Alerta Crítico (Blood Crimson #9F1239) */}
          {monitorData && monitorData.summary.criticalVms > 0 && tab !== 'vms' && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9F1239] bg-[#9F1239]/25 px-4 py-3 text-xs text-rose-100 shadow-lg">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 animate-pulse" />
                <div>
                  <strong className="text-rose-100">
                    ALERTA CRÍTICO: {monitorData.summary.criticalVms} VM(s) com disco cheio ou offline!
                  </strong>
                  <p className="text-rose-200/85">
                    {monitorData.alerts.find((a) => !a.acknowledged && a.severity !== 'resolved')
                      ?.message || 'Verifique imediatamente no painel VMs & Alertas.'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setTab('vms')}
                className="rounded-xl bg-[#9F1239] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Abrir VMs & Alertas →
              </button>
            </div>
          )}

          {/* COMMAND CENTER — Dashboard */}
          {tab === 'dashboard' && (
            <div className="space-y-6 max-w-7xl mx-auto">
              {/* Hero Dark Cyber / Gothic Tech */}
              <section className="relative overflow-hidden rounded-2xl border border-[#30283D] bg-gradient-to-br from-[#191821] via-[#14121E] to-[#101016] p-6 lg:p-8 paradise-glow">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-2">
                    <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-[#8954D1]">
                      ACESSE SEU UNIVERSO
                    </span>
                    <h2 className="font-display text-3xl font-bold tracking-tight text-[#E8E4EF]">
                      PARADISE.{' '}
                      <span className="text-[#948EA3] font-normal">
                        Seu código. Seu universo. Sem fronteiras.
                      </span>
                    </h2>
                    <p className="text-xs font-mono text-[#777383]">
                      SEU MUNDO. SEU CÓDIGO. SUAS REGRAS. — GitHub · GitLab · Vercel · Firebase · Google Cloud · SQL/PostgreSQL · VMs
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setTab('databases')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#34D399]/40 bg-[#34D399]/10 px-3.5 py-2 text-xs font-semibold text-[#34D399] hover:bg-[#34D399]/20"
                    >
                      <Database className="w-3.5 h-3.5" />
                      Bancos SQL / Postgres
                    </button>
                    <button
                      onClick={() => setTab('vms')}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#30283D] bg-[#101016] px-3.5 py-2 text-xs font-semibold text-[#E8E4EF] hover:border-[#8954D1]"
                    >
                      <Server className="w-3.5 h-3.5 text-rose-400" />
                      Saúde das VMs
                    </button>
                  </div>
                </div>
              </section>

              {/* Indicadores Reais */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <button
                  onClick={() => setTab('projects')}
                  className="paradise-card rounded-xl p-4 text-left"
                >
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#948EA3]">
                    Projetos Cadastrados
                  </span>
                  <p className="mt-1 font-display text-2xl font-bold text-[#E8E4EF]">
                    {stats.total}
                  </p>
                </button>
                <button
                  onClick={() => setTab('databases')}
                  className="paradise-card rounded-xl p-4 text-left"
                >
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#948EA3]">
                    Bancos SQL / Postgres
                  </span>
                  <p className="mt-1 font-display text-2xl font-bold text-[#34D399]">
                    {stats.databases}
                  </p>
                </button>
                <button
                  onClick={() => setTab('vms')}
                  className="paradise-card rounded-xl p-4 text-left"
                >
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#948EA3]">
                    VMs Monitoradas
                  </span>
                  <p className="mt-1 font-display text-2xl font-bold text-[#8954D1]">
                    {stats.vms}
                  </p>
                </button>
                <div className="paradise-card rounded-xl p-4">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#948EA3] flex items-center gap-1">
                    <KeyRound className="w-3 h-3 text-[#34D399]" /> Cofres .env E2EE
                  </span>
                  <p className="mt-1 font-display text-2xl font-bold text-amber-300">
                    {stats.vaults}
                  </p>
                </div>
              </div>

              {/* Continuar desenvolvimento */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold uppercase tracking-wider text-[#948EA3]">
                    Continuar desenvolvimento
                  </h3>
                  <button
                    onClick={() => setTab('projects')}
                    className="text-xs text-[#8954D1] hover:underline"
                  >
                    Ver todos os projetos →
                  </button>
                </div>

                {resumeProjects.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#30283D] py-12 text-center text-xs text-[#948EA3]">
                    Nenhum projeto cadastrado ainda. Importe do GitHub/GitLab ou crie manualmente.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {resumeProjects.map((project) => (
                      <ProjectCard
                        key={project.id}
                        project={project}
                        account={project.accountId ? accountsMap.get(project.accountId) : undefined}
                        onToggleFavorite={handleToggleFavorite}
                        onEdit={(p) => {
                          setEditingProject(p);
                          setShowProjectModal(true);
                        }}
                        onDelete={handleDeleteProject}
                        onOpenClone={handleOpenClone}
                        onOpenVault={setVaultProject}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* SYSTEM LOG real */}
              <section className="rounded-2xl border border-[#30283D] bg-[#101016] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#948EA3] flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5 text-[#8954D1]" />
                    Registro do Sistema
                  </span>
                  <span className="font-mono text-[10px] text-[#777383]">
                    {storage.mode === 'cloud' ? 'nuvem:firestore' : 'armazenamento:local'}
                  </span>
                </div>
                <div className="space-y-1 font-mono text-[11px] max-h-36 overflow-y-auto">
                  {logs.map((entry, idx) => (
                    <div key={`${entry.at}-${idx}`} className="flex gap-2">
                      <span className="text-[#777383] shrink-0">[{entry.at}]</span>
                      <span
                        className={
                          entry.level === 'WARN'
                            ? 'text-amber-400 shrink-0'
                            : entry.level === 'SYNC'
                              ? 'text-[#34D399] shrink-0'
                              : 'text-[#8954D1] shrink-0'
                        }
                      >
                        [{entry.level}]
                      </span>
                      <span className="text-[#E8E4EF]/90">{entry.message}</span>
                    </div>
                  ))}
                  <div className="text-[#8954D1] pt-1">paradise@workspace:~$ _</div>
                </div>
              </section>
            </div>
          )}

          {/* THE VAULT / FAVORITOS */}
          {(tab === 'projects' || tab === 'favorites') && (
            <div className="space-y-5 max-w-7xl mx-auto">
              {/* Filtros & Alternador Grade/Lista */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['all', `Todos (${projects.length})`],
                      ['github', 'GitHub'],
                      ['gitlab', 'GitLab'],
                      ['vercel', 'Vercel'],
                      ['firebase', 'Firebase'],
                      ['gcp', 'Google Cloud'],
                      ['env', 'Com .env'],
                    ] as Array<[ProviderFilter, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setProviderFilter(id)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        providerFilter === id
                          ? 'border-[#8954D1] bg-[#291B40] text-[#E8E4EF]'
                          : 'border-[#30283D] bg-[#191821] text-[#948EA3] hover:text-[#E8E4EF]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  {accounts.length > 0 && (
                    <select
                      value={accountFilter}
                      onChange={(e) => setAccountFilter(e.target.value)}
                      className="rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-xs text-[#E8E4EF]"
                    >
                      <option value="all">Todas as contas</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as 'updated' | 'name')}
                    className="rounded-lg border border-[#30283D] bg-[#191821] px-2.5 py-1.5 text-xs text-[#E8E4EF]"
                  >
                    <option value="updated">Mais recentes</option>
                    <option value="name">Nome (A-Z)</option>
                  </select>

                  <div className="inline-flex rounded-lg border border-[#30283D] bg-[#101016] p-0.5">
                    <button
                      onClick={() => setViewMode('grid')}
                      title="Visualização em grade"
                      className={`rounded-md p-1.5 ${
                        viewMode === 'grid' ? 'bg-[#291B40] text-[#E8E4EF]' : 'text-[#777383]'
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setViewMode('list')}
                      title="Visualização em lista"
                      className={`rounded-md p-1.5 ${
                        viewMode === 'list' ? 'bg-[#291B40] text-[#E8E4EF]' : 'text-[#777383]'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {filteredProjects.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#30283D] py-16 text-center space-y-3">
                  <p className="text-sm text-[#948EA3]">
                    Nenhum projeto encontrado para esse filtro.
                  </p>
                  <button
                    onClick={() => setShowSyncModal(true)}
                    className="rounded-xl bg-[#8954D1] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9B69E0]"
                  >
                    Sincronizar APIs Agora
                  </button>
                </div>
              ) : viewMode === 'list' ? (
                <div className="space-y-2.5">
                  {filteredProjects.map((project) => (
                    <ProjectCard
                      key={project.id}
                      project={project}
                      viewMode="list"
                      account={project.accountId ? accountsMap.get(project.accountId) : undefined}
                      onToggleFavorite={handleToggleFavorite}
                      onEdit={(p) => {
                        setEditingProject(p);
                        setShowProjectModal(true);
                      }}
                      onDelete={handleDeleteProject}
                      onOpenClone={handleOpenClone}
                      onOpenVault={setVaultProject}
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {filteredProjects.map((project) => (
                    <ProjectCard
                      key={project.id}
                      project={project}
                      account={project.accountId ? accountsMap.get(project.accountId) : undefined}
                      onToggleFavorite={handleToggleFavorite}
                      onEdit={(p) => {
                        setEditingProject(p);
                        setShowProjectModal(true);
                      }}
                      onDelete={handleDeleteProject}
                      onOpenClone={handleOpenClone}
                      onOpenVault={setVaultProject}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'deployments' && <DeploymentsView projects={projects} />}

          {tab === 'databases' && (
            <DataForgeView
              databases={databases}
              projects={projects}
              onSaveDatabase={(dbConn) => storage.saveDatabase(dbConn)}
              onDeleteDatabase={(id) => storage.deleteDatabase(id)}
              onLog={(msg) => pushLog(msg)}
            />
          )}

          {tab === 'vms' && <VmsMonitorView onStatusUpdate={setMonitorData} />}

          {tab === 'accounts' && (
            <div className="max-w-6xl mx-auto">
              <AccountsView
                accounts={accounts}
                onSaveAccount={(acc) => storage.saveAccount(acc)}
                onDeleteAccount={(id) => storage.deleteAccount(id)}
              />
            </div>
          )}

          {tab === 'setup' && (
            <div className="max-w-5xl mx-auto">
              <SetupGuideView />
            </div>
          )}
        </main>
      </div>

      {/* Modais */}
      {showProjectModal && (
        <ProjectModal
          initial={editingProject}
          accounts={accounts}
          onSave={handleSaveProject}
          onClose={() => setShowProjectModal(false)}
        />
      )}

      {cloneProject && (
        <QuickCloneModal
          project={cloneProject}
          account={cloneProject.accountId ? accountsMap.get(cloneProject.accountId) : undefined}
          onClose={() => setCloneProject(null)}
        />
      )}

      {vaultProject && (
        <EnvVaultModal
          project={vaultProject}
          onClose={() => setVaultProject(null)}
          onVaultStatusChange={handleVaultStatusChange}
        />
      )}

      {showSyncModal && (
        <SyncCenterModal
          existingProjects={projects}
          accounts={accounts}
          onImportComplete={handleImportComplete}
          onClose={() => setShowSyncModal(false)}
        />
      )}

      {showVaultLockModal && <VaultLockModal onClose={() => setShowVaultLockModal(false)} />}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <VaultProvider>
        <DashboardShell />
      </VaultProvider>
    </AuthProvider>
  );
}
