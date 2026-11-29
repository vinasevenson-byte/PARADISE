import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import {
  fetchFirebaseProjects,
  fetchGcpProjects,
  fetchGitHubRepos,
  fetchGitLabProjects,
  fetchVercelProjects,
  PROVIDER_META,
} from '../lib/providers';
import type {
  AccountProfile,
  IntegrationDoc,
  IntegrationProvider,
  Project,
  SyncCandidate,
} from '../types';
import { VaultLockModal } from './VaultLockModal';

interface SyncCenterModalProps {
  existingProjects: Project[];
  accounts: AccountProfile[];
  onImportComplete: (projects: Project[]) => Promise<void>;
  onClose: () => void;
}

const PROVIDERS: IntegrationProvider[] = ['github', 'gitlab', 'vercel', 'firebase', 'gcp'];

export function SyncCenterModal({
  existingProjects,
  accounts,
  onImportComplete,
  onClose,
}: SyncCenterModalProps) {
  const { storage } = useAuth();
  const { isUnlocked, encrypt, decrypt } = useVault();

  const [provider, setProvider] = useState<IntegrationProvider>('github');
  const [token, setToken] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://gitlab.com');
  const [teamId, setTeamId] = useState('');
  const [assignAccountId, setAssignAccountId] = useState('');
  const [saveTokenEncrypted, setSaveTokenEncrypted] = useState(true);
  const [savedIntegrations, setSavedIntegrations] = useState<IntegrationDoc[]>([]);
  const [showVaultPrompt, setShowVaultPrompt] = useState(false);

  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<SyncCandidate[]>([]);
  const [filterText, setFilterText] = useState('');

  useEffect(() => {
    storage.listIntegrations().then(setSavedIntegrations).catch(() => {});
  }, [storage]);

  // Carrega token salvo se cofre estiver desbloqueado
  useEffect(() => {
    setCandidates([]);
    setError(null);
    const saved = savedIntegrations.find((i) => i.provider === provider);
    if (saved?.baseUrl) setBaseUrl(saved.baseUrl);
    if (saved && isUnlocked) {
      decrypt(saved.encryptedToken)
        .then((plain) => setToken(plain))
        .catch(() => setToken(''));
    } else {
      setToken('');
    }
  }, [provider, savedIntegrations, isUnlocked, decrypt]);

  const meta = PROVIDER_META[provider];
  const hasSavedToken = savedIntegrations.some((i) => i.provider === provider);

  const handleFetch = async () => {
    if (!token.trim()) {
      setError(`Cole o token do ${meta.name} para buscar seus projetos.`);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      let fetched: SyncCandidate[] = [];
      if (provider === 'github') {
        fetched = await fetchGitHubRepos(token, existingProjects);
      } else if (provider === 'gitlab') {
        fetched = await fetchGitLabProjects(token, existingProjects, baseUrl || 'https://gitlab.com');
      } else if (provider === 'vercel') {
        fetched = await fetchVercelProjects(token, existingProjects, teamId || undefined);
      } else if (provider === 'firebase') {
        fetched = await fetchFirebaseProjects(token, existingProjects);
      } else if (provider === 'gcp') {
        fetched = await fetchGcpProjects(token, existingProjects);
      }

      if (saveTokenEncrypted && isUnlocked) {
        const encryptedToken = await encrypt(token.trim());
        const now = new Date().toISOString();
        const doc: IntegrationDoc = {
          provider,
          baseUrl: provider === 'gitlab' ? baseUrl.trim() || 'https://gitlab.com' : undefined,
          encryptedToken,
          lastSyncedAt: now,
          updatedAt: now,
        };
        await storage.saveIntegration(doc);
        const list = await storage.listIntegrations();
        setSavedIntegrations(list);
      }

      setCandidates(fetched);
      if (fetched.length === 0) {
        setError(`Nenhum projeto encontrado na conta ${meta.name}.`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar API. Verifique o token e permissões.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleImport = async () => {
    const selected = candidates.filter((c) => c.selected);
    if (selected.length === 0) return;

    setImporting(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      const toSave: Project[] = [];

      for (const c of selected) {
        const existing = c.matchedProjectId
          ? existingProjects.find((p) => p.id === c.matchedProjectId)
          : undefined;

        if (existing) {
          // Mescla os dados do novo provedor no projeto já existente!
          toSave.push({
            ...existing,
            description: existing.description || c.description,
            accountId: existing.accountId || assignAccountId || undefined,
            git: c.git ? { ...(existing.git || {}), ...c.git } : existing.git,
            vercel: c.vercel ? { ...(existing.vercel || {}), ...c.vercel } : existing.vercel,
            firebase: c.firebase
              ? { ...(existing.firebase || {}), ...c.firebase }
              : existing.firebase,
            gcp: c.gcp ? { ...(existing.gcp || {}), ...c.gcp } : existing.gcp,
            updatedAt: now,
          });
        } else {
          toSave.push({
            id: `proj-${c.slug}-${Math.random().toString(36).slice(2, 7)}`,
            name: c.name,
            slug: c.slug,
            description: c.description,
            status: 'active',
            favorite: false,
            tags: [c.provider],
            stack: c.git?.language ? [c.git.language] : c.vercel?.framework ? [c.vercel.framework] : [],
            accountId: assignAccountId || undefined,
            git: c.git,
            vercel: c.vercel,
            firebase: c.firebase,
            gcp: c.gcp,
            hasEnvVault: false,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      await onImportComplete(toSave);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar projetos.');
    } finally {
      setImporting(false);
    }
  };

  const visibleCandidates = candidates.filter((c) =>
    `${c.name} ${c.slug} ${c.description || ''}`.toLowerCase().includes(filterText.toLowerCase())
  );
  const selectedCount = candidates.filter((c) => c.selected).length;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
        <div className="flex w-full max-w-4xl flex-col rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh]">
          <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Sincronização Automática de Plataformas
              </h2>
              <p className="text-xs text-slate-400">
                Importe seus repositórios e projetos diretamente do GitHub, GitLab, Vercel, Firebase e Google Cloud. Projetos com mesmo nome são vinculados automaticamente!
              </p>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Seletor de provedor */}
            <div className="flex flex-wrap gap-2">
              {PROVIDERS.map((p) => {
                const isSaved = savedIntegrations.some((i) => i.provider === p);
                return (
                  <button
                    key={p}
                    onClick={() => setProvider(p)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                      provider === p
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-200'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                    }`}
                  >
                    <span>{PROVIDER_META[p].name}</span>
                    {isSaved && (
                      <span
                        title="Token salvo criptografado no cofre"
                        className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Formulário de conexão */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-200">{meta.tokenLabel}</label>
                <a
                  href={meta.helpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
                >
                  Gerar / abrir painel
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {hasSavedToken && !isUnlocked && (
                <div className="flex items-center justify-between rounded-lg border border-emerald-800/50 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
                  <span>Você tem um token salvo no Cofre E2EE para {meta.name}.</span>
                  <button
                    type="button"
                    onClick={() => setShowVaultPrompt(true)}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                  >
                    <KeyRound className="w-3 h-3" />
                    Desbloquear Cofre
                  </button>
                </div>
              )}

              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={meta.tokenPlaceholder}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />

              <p className="text-[11px] text-slate-500">{meta.helpHint}</p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {provider === 'gitlab' && (
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      URL do GitLab (padrão: https://gitlab.com)
                    </label>
                    <input
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                )}

                {provider === 'vercel' && (
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      ID da Equipe (opcional — deixe vazio para conta pessoal)
                    </label>
                    <input
                      value={teamId}
                      onChange={(e) => setTeamId(e.target.value)}
                      placeholder="team_..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs text-slate-400">
                    Associar à Conta (opcional)
                  </label>
                  <select
                    value={assignAccountId}
                    onChange={(e) => setAssignAccountId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  >
                    <option value="">— Não alterar / nenhuma —</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.provider})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveTokenEncrypted}
                    onChange={(e) => setSaveTokenEncrypted(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-indigo-600"
                  />
                  Salvar token criptografado no Cofre E2EE{' '}
                  {!isUnlocked && (
                    <button
                      type="button"
                      onClick={() => setShowVaultPrompt(true)}
                      className="text-emerald-400 underline"
                    >
                      (desbloquear)
                    </button>
                  )}
                </label>

                <button
                  type="button"
                  onClick={handleFetch}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  {loading ? 'Buscando projetos...' : `Buscar projetos no ${meta.name}`}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-800/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-300">
                {error}
              </div>
            )}

            {/* Lista de resultados encontrados */}
            {candidates.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-slate-300">
                      {candidates.length} encontrados • {selectedCount} selecionados
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCandidates((prev) => prev.map((c) => ({ ...c, selected: true })))
                      }
                      className="text-xs text-indigo-400 hover:underline"
                    >
                      Marcar todos
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCandidates((prev) => prev.map((c) => ({ ...c, selected: false })))
                      }
                      className="text-xs text-slate-400 hover:underline"
                    >
                      Desmarcar todos
                    </button>
                  </div>
                  <input
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="Filtrar encontrados..."
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-800 divide-y divide-slate-800/70">
                  {visibleCandidates.map((c) => (
                    <label
                      key={c.key}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-800/40 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={c.selected}
                          onChange={() =>
                            setCandidates((prev) =>
                              prev.map((item) =>
                                item.key === c.key ? { ...item, selected: !item.selected } : item
                              )
                            )
                          }
                          className="rounded border-slate-600 bg-slate-950 text-indigo-600"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-slate-100">
                              {c.name}
                            </span>
                            {c.git?.isPrivate && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                privado
                              </span>
                            )}
                          </div>
                          <p className="truncate text-xs text-slate-500">
                            {c.git
                              ? `${c.git.owner}/${c.git.repo}`
                              : c.vercel?.productionUrl ||
                                c.firebase?.projectId ||
                                c.gcp?.projectId}
                          </p>
                        </div>
                      </div>

                      {c.matchedProjectId ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-700/50 bg-emerald-950/40 px-2.5 py-0.5 text-[11px] text-emerald-300">
                          <Link2 className="w-3 h-3" />
                          Vincular ao existente
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-indigo-700/50 bg-indigo-950/40 px-2.5 py-0.5 text-[11px] text-indigo-300">
                          Novo projeto
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-6 py-4">
            <span className="text-xs text-slate-500">
              Dica: importe primeiro GitHub/GitLab e depois Vercel/Firebase/GCP para vincular tudo no mesmo cartão.
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Fechar
              </button>
              {candidates.length > 0 && (
                <button
                  type="button"
                  onClick={handleImport}
                  disabled={importing || selectedCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {importing ? 'Importando...' : `Importar / Vincular (${selectedCount})`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {showVaultPrompt && <VaultLockModal onClose={() => setShowVaultPrompt(false)} />}
    </>
  );
}
