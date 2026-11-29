import {
  Check,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  Flame,
  Laptop,
  Terminal,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import { exportLocalSnapshot } from '../lib/storage';
import type { FirebaseWebConfig, Project, AccountProfile } from '../types';

export function SetupGuideView() {
  const {
    activeConfig,
    firebaseConfigured,
    isLocalMode,
    user,
    configureFirebase,
    disconnectFirebaseConfig,
    migrateLocalDataToCloud,
    storage,
  } = useAuth();
  const { profile, updateWorkspaceDir } = useVault();

  const [apiKey, setApiKey] = useState(activeConfig?.apiKey || '');
  const [authDomain, setAuthDomain] = useState(activeConfig?.authDomain || '');
  const [projectId, setProjectId] = useState(activeConfig?.projectId || '');
  const [storageBucket, setStorageBucket] = useState(activeConfig?.storageBucket || '');
  const [messagingSenderId, setMessagingSenderId] = useState(
    activeConfig?.messagingSenderId || ''
  );
  const [appId, setAppId] = useState(activeConfig?.appId || '');
  const [jsonPaste, setJsonPaste] = useState('');
  const [workspaceDir, setWorkspaceDir] = useState(
    profile?.defaultWorkspaceDir || 'D:\\PROJETOS'
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  // Aceita colar o objeto firebaseConfig direto do console do Firebase
  const handleSmartPaste = (raw: string) => {
    setJsonPaste(raw);
    const extract = (key: string) => {
      const m = raw.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
      return m?.[1] || '';
    };
    const k = extract('apiKey');
    const d = extract('authDomain');
    const p = extract('projectId');
    const b = extract('storageBucket');
    const s = extract('messagingSenderId');
    const a = extract('appId');
    if (k) setApiKey(k);
    if (d) setAuthDomain(d);
    if (p) setProjectId(p);
    if (b) setStorageBucket(b);
    if (s) setMessagingSenderId(s);
    if (a) setAppId(a);
  };

  const handleSaveFirebase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey || !authDomain || !projectId || !appId) {
      setFeedback('Preencha pelo menos apiKey, authDomain, projectId e appId.');
      return;
    }
    const cfg: FirebaseWebConfig = {
      apiKey: apiKey.trim(),
      authDomain: authDomain.trim(),
      projectId: projectId.trim(),
      storageBucket: storageBucket.trim() || undefined,
      messagingSenderId: messagingSenderId.trim() || undefined,
      appId: appId.trim(),
    };
    await configureFirebase(cfg);
    setFeedback('Firebase conectado! Faça login para sincronizar entre todos os seus computadores.');
  };

  const handleMigrate = async () => {
    try {
      const res = await migrateLocalDataToCloud();
      setFeedback(
        `Migração concluída: ${res.projects} projetos, ${res.accounts} contas e ${res.vaults} cofres enviados para o Firestore!`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao migrar.');
    }
  };

  const handleExportJson = () => {
    const snap = exportLocalSnapshot();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `paradise-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text) as {
        projects?: Project[];
        accounts?: AccountProfile[];
      };
      let count = 0;
      for (const acc of data.accounts || []) {
        await storage.saveAccount(acc);
      }
      for (const proj of data.projects || []) {
        await storage.saveProject(proj);
        count++;
      }
      setFeedback(`Backup importado com sucesso (${count} projetos).`);
    } catch {
      setFeedback('Arquivo JSON inválido.');
    }
  };

  const cliInitCommand = activeConfig
    ? `paradise init --api-key "${activeConfig.apiKey}" --project-id "${activeConfig.projectId}" --workspace "${workspaceDir}"`
    : `paradise init --api-key "<SEU_FIREBASE_API_KEY>" --project-id "<SEU_FIREBASE_PROJECT_ID>" --workspace "${workspaceDir}"`;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-semibold text-white">
          Configuração na Nuvem (Firebase) & Outro Computador
        </h2>
        <p className="text-xs text-slate-400">
          Conecte seu projeto Firebase gratuito para sincronizar projetos, contas e cofres .env em tempo real entre o trabalho, casa e notebook.
        </p>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-700/50 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Status atual */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <Cloud className="w-4 h-4 text-indigo-400" />
            Modo Atual
          </div>
          <p className="mt-1.5 text-sm font-semibold text-white">
            {storage.mode === 'cloud'
              ? `Sincronizado na Nuvem (${activeConfig?.projectId})`
              : 'Modo Local (Navegador)'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {user
              ? `Logado como ${user.email || user.displayName}`
              : 'Conecte o Firebase abaixo para acessar de qualquer PC.'}
          </p>
          {storage.mode === 'cloud' && (
            <button
              onClick={handleMigrate}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-emerald-700/60 bg-emerald-950/50 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:border-emerald-500"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              Enviar dados locais antigos para a Nuvem
            </button>
          )}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <Laptop className="w-4 h-4 text-emerald-400" />
            Pasta Padrão de Projetos
          </div>
          <div className="flex gap-2">
            <input
              value={workspaceDir}
              onChange={(e) => setWorkspaceDir(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
            <button
              onClick={async () => {
                await updateWorkspaceDir(workspaceDir);
                setFeedback('Pasta padrão salva!');
              }}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
            >
              Salvar
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Usada nos scripts de PowerShell e no CLI para clonar seus repositórios organizados.
          </p>
        </div>
      </div>

      {/* Formulário de Conexão Firebase */}
      <form
        onSubmit={handleSaveFirebase}
        className="rounded-2xl border border-amber-800/30 bg-slate-900/70 p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flame className="w-5 h-5 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">
              Conectar Firebase (Auth + Firestore + Hosting)
            </h3>
          </div>
          {firebaseConfigured && !isLocalMode && (
            <button
              type="button"
              onClick={disconnectFirebaseConfig}
              className="text-xs text-rose-400 hover:underline"
            >
              Desconectar Firebase
            </button>
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs text-slate-400">
            Cole aqui o bloco <code className="text-amber-300">firebaseConfig</code> do Firebase Console (preenche tudo automaticamente)
          </label>
          <textarea
            rows={4}
            value={jsonPaste}
            onChange={(e) => handleSmartPaste(e.target.value)}
            placeholder={'const firebaseConfig = {\n  apiKey: "AIza...",\n  authDomain: "meu-hub.firebaseapp.com",\n  projectId: "meu-hub",\n  appId: "1:123:web:abc"\n};'}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-amber-200 placeholder-slate-600 focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-slate-400">apiKey *</label>
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">authDomain *</label>
            <input
              value={authDomain}
              onChange={(e) => setAuthDomain(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">projectId *</label>
            <input
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">appId *</label>
            <input
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="rounded-xl bg-amber-600 px-5 py-2 text-xs font-semibold text-white hover:bg-amber-500"
          >
            Salvar e Conectar Firebase
          </button>
        </div>
      </form>

      {/* Guia do CLI em outro PC */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Terminal className="w-5 h-5 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">
            Como usar o CLI PARADISE no computador de casa
          </h3>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          No computador novo (casa, notebook, etc.), instale o CLI uma única vez e autentique com sua conta Firebase (Email/Senha). Depois você baixa qualquer projeto e restaura o <code className="text-emerald-300">.env</code> em segundos!
        </p>

        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
              <span>1. Configurar o CLI neste computador:</span>
              <button
                onClick={() => copy('cli-init', cliInitCommand)}
                className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
              >
                {copiedId === 'cli-init' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                Copiar
              </button>
            </div>
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300 overflow-x-auto">
              {cliInitCommand}
            </pre>
          </div>

          <div>
            <span className="mb-1 block text-xs text-slate-400">
              2. Comandos do dia a dia ao chegar em casa:
            </span>
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-sky-300 overflow-x-auto">
{`paradise login                   # Faz login na sua conta Firebase
paradise doctor                  # Verifica Git, SSH, Node, gh, gcloud, firebase
paradise list                    # Lista todos os seus projetos e status local
paradise clone <slug> --env --code   # Clona, restaura .env e abre no VS Code
paradise sync                    # Atualiza (git pull) todos os projetos clonados
paradise open <slug> --vercel    # Abre o painel da Vercel/Firebase/GCP/GitHub
paradise env push <slug>         # Sobe seu .env local criptografado pro cofre`}
            </pre>
          </div>
        </div>
      </div>

      {/* Backup / Exportação Manual */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div>
          <h4 className="text-xs font-semibold text-slate-200">Backup Portátil (JSON)</h4>
          <p className="text-[11px] text-slate-500">
            Exporte ou importe seu catálogo local a qualquer momento.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar JSON
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs text-slate-200 hover:bg-slate-700">
            <Upload className="w-3.5 h-3.5" />
            Importar JSON
            <input type="file" accept=".json" onChange={handleImportJson} className="hidden" />
          </label>
        </div>
      </div>
    </div>
  );
}
