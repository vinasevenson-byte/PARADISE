import { Save, X } from 'lucide-react';
import { useState } from 'react';
import { slugify } from '../lib/commands';
import type { AccountProfile, GitProvider, Project, ProjectStatus } from '../types';

interface ProjectModalProps {
  initial?: Project | null;
  accounts: AccountProfile[];
  onSave: (project: Project) => Promise<void>;
  onClose: () => void;
}

export function ProjectModal({ initial, accounts, onSave, onClose }: ProjectModalProps) {
  const [name, setName] = useState(initial?.name || '');
  const [slug, setSlug] = useState(initial?.slug || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [status, setStatus] = useState<ProjectStatus>(initial?.status || 'active');
  const [accountId, setAccountId] = useState(initial?.accountId || '');
  const [tagsText, setTagsText] = useState((initial?.tags || []).join(', '));
  const [stackText, setStackText] = useState((initial?.stack || []).join(', '));
  const [localFolderName, setLocalFolderName] = useState(initial?.localFolderName || '');
  const [setupCommandsText, setSetupCommandsText] = useState(
    (initial?.setupCommands || []).join('\n')
  );
  const [notes, setNotes] = useState(initial?.notes || '');

  // Git
  const [gitProvider, setGitProvider] = useState<GitProvider>(initial?.git?.provider || 'github');
  const [gitOwner, setGitOwner] = useState(initial?.git?.owner || '');
  const [gitRepo, setGitRepo] = useState(initial?.git?.repo || '');
  const [gitCloneUrl, setGitCloneUrl] = useState(initial?.git?.cloneUrl || '');
  const [gitSshUrl, setGitSshUrl] = useState(initial?.git?.sshUrl || '');
  const [gitWebUrl, setGitWebUrl] = useState(initial?.git?.webUrl || '');
  const [gitBranch, setGitBranch] = useState(initial?.git?.defaultBranch || 'main');
  const [gitPrivate, setGitPrivate] = useState(initial?.git?.isPrivate ?? true);

  // Vercel
  const [vercelName, setVercelName] = useState(initial?.vercel?.projectName || '');
  const [vercelDashboard, setVercelDashboard] = useState(initial?.vercel?.dashboardUrl || '');
  const [vercelProdUrl, setVercelProdUrl] = useState(initial?.vercel?.productionUrl || '');

  // Firebase
  const [firebaseProjectId, setFirebaseProjectId] = useState(initial?.firebase?.projectId || '');
  const [firebaseHostingUrl, setFirebaseHostingUrl] = useState(initial?.firebase?.hostingUrl || '');

  // GCP
  const [gcpProjectId, setGcpProjectId] = useState(initial?.gcp?.projectId || '');
  const [gcpRegion, setGcpRegion] = useState(initial?.gcp?.region || '');
  const [gcpServicesText, setGcpServicesText] = useState((initial?.gcp?.services || []).join(', '));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Auto-preenche owner/repo/ssh/web quando cola uma URL do GitHub ou GitLab
  const handleGitUrlPaste = (url: string) => {
    setGitCloneUrl(url);
    const match = url.trim().match(/^https?:\/\/(github\.com|gitlab\.com)\/([^/]+)\/([^/.]+)(?:\.git)?/i);
    if (match) {
      const host = match[1].toLowerCase();
      const owner = match[2];
      const repo = match[3];
      setGitProvider(host.includes('gitlab') ? 'gitlab' : 'github');
      if (!gitOwner) setGitOwner(owner);
      if (!gitRepo) setGitRepo(repo);
      if (!gitWebUrl) setGitWebUrl(`https://${host}/${owner}/${repo}`);
      if (!gitSshUrl) setGitSshUrl(`git@${host}:${owner}/${repo}.git`);
      if (!name) setName(repo);
      if (!slug) setSlug(slugify(repo));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Informe o nome do projeto.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      const finalSlug = slugify(slug || name) || `projeto-${Date.now()}`;
      const id = initial?.id || `proj-${finalSlug}-${Math.random().toString(36).slice(2, 7)}`;

      const hasGit = Boolean(gitCloneUrl.trim() || (gitOwner.trim() && gitRepo.trim()));
      const host = gitProvider === 'gitlab' ? 'gitlab.com' : 'github.com';
      const resolvedCloneUrl =
        gitCloneUrl.trim() || (hasGit ? `https://${host}/${gitOwner.trim()}/${gitRepo.trim()}.git` : '');
      const resolvedWebUrl =
        gitWebUrl.trim() || resolvedCloneUrl.replace(/\.git$/, '');
      const resolvedSshUrl =
        gitSshUrl.trim() ||
        (gitOwner.trim() && gitRepo.trim() ? `git@${host}:${gitOwner.trim()}/${gitRepo.trim()}.git` : undefined);

      const project: Project = {
        id,
        name: name.trim(),
        slug: finalSlug,
        description: description.trim() || undefined,
        status,
        favorite: initial?.favorite ?? false,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        stack: stackText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        accountId: accountId || undefined,
        localFolderName: localFolderName.trim() || undefined,
        setupCommands: setupCommandsText
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
        notes: notes.trim() || undefined,
        hasEnvVault: initial?.hasEnvVault ?? false,
        git: hasGit
          ? {
              provider: gitProvider,
              owner: gitOwner.trim() || 'repo',
              repo: gitRepo.trim() || finalSlug,
              cloneUrl: resolvedCloneUrl,
              sshUrl: resolvedSshUrl,
              webUrl: resolvedWebUrl,
              defaultBranch: gitBranch.trim() || 'main',
              isPrivate: gitPrivate,
            }
          : undefined,
        vercel: vercelName.trim()
          ? {
              projectId: initial?.vercel?.projectId,
              projectName: vercelName.trim(),
              dashboardUrl:
                vercelDashboard.trim() ||
                `https://vercel.com/dashboard?search=${encodeURIComponent(vercelName.trim())}`,
              productionUrl: vercelProdUrl.trim() || undefined,
            }
          : undefined,
        firebase: firebaseProjectId.trim()
          ? {
              projectId: firebaseProjectId.trim(),
              consoleUrl: `https://console.firebase.google.com/project/${firebaseProjectId.trim()}/overview`,
              hostingUrl: firebaseHostingUrl.trim() || undefined,
            }
          : undefined,
        gcp: gcpProjectId.trim()
          ? {
              projectId: gcpProjectId.trim(),
              consoleUrl: `https://console.cloud.google.com/home/dashboard?project=${gcpProjectId.trim()}`,
              region: gcpRegion.trim() || undefined,
              services: gcpServicesText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : undefined,
        createdAt: initial?.createdAt || now,
        updatedAt: now,
      };

      await onSave(project);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar projeto.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="flex w-full max-w-3xl flex-col rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh]"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 className="text-lg font-semibold text-white">
            {initial ? `Editar Projeto — ${initial.name}` : 'Novo Projeto no Hub'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Informações Gerais */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              1. Identificação
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Nome do Projeto *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!initial && !slug) setSlug(slugify(e.target.value));
                  }}
                  placeholder="Ex: Meu SaaS Financeiro"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  Identificador curto (usado no CLI: paradise clone &lt;nome&gt;)
                </label>
                <input
                  value={slug}
                  onChange={(e) => setSlug(slugify(e.target.value))}
                  placeholder="meu-saas"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="active">Ativo</option>
                  <option value="paused">Pausado</option>
                  <option value="idea">Ideia / Rascunho</option>
                  <option value="archived">Arquivado</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Conta Git / Cloud associada</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">— Nenhuma conta selecionada —</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} ({a.provider}{a.username ? ` · @${a.username}` : ''})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Descrição</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Breve resumo do que este projeto faz..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Stack (separado por vírgula)</label>
                <input
                  value={stackText}
                  onChange={(e) => setStackText(e.target.value)}
                  placeholder="Next.js, TypeScript, Firebase"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Tags (separado por vírgula)</label>
                <input
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="cliente, producao, mobile"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Repositório Git */}
          <section className="space-y-3 border-t border-slate-800 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              2. Repositório Git (GitHub / GitLab)
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Provedor</label>
                <select
                  value={gitProvider}
                  onChange={(e) => setGitProvider(e.target.value as GitProvider)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="github">GitHub</option>
                  <option value="gitlab">GitLab</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-slate-400">
                  URL HTTPS do Repositório (preenche tudo automaticamente)
                </label>
                <input
                  value={gitCloneUrl}
                  onChange={(e) => handleGitUrlPaste(e.target.value)}
                  placeholder="https://github.com/usuario/repositorio.git"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Dono / Organização</label>
                <input
                  value={gitOwner}
                  onChange={(e) => setGitOwner(e.target.value)}
                  placeholder="usuario"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Nome do Repo</label>
                <input
                  value={gitRepo}
                  onChange={(e) => setGitRepo(e.target.value)}
                  placeholder="repositorio"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Branch Padrão</label>
                <input
                  value={gitBranch}
                  onChange={(e) => setGitBranch(e.target.value)}
                  placeholder="main"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">URL SSH (opcional)</label>
                <input
                  value={gitSshUrl}
                  onChange={(e) => setGitSshUrl(e.target.value)}
                  placeholder="git@github.com:usuario/repo.git"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gitPrivate}
                    onChange={(e) => setGitPrivate(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-950 text-indigo-600"
                  />
                  Repositório privado
                </label>
              </div>
            </div>
          </section>

          {/* Cloud & Hosting: Vercel, Firebase, GCP */}
          <section className="space-y-4 border-t border-slate-800 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              3. Infraestrutura & Deploys (Vercel • Firebase • Google Cloud)
            </h3>

            {/* Vercel */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div>
                <label className="mb-1 block text-xs text-slate-400">Vercel — Nome do Projeto</label>
                <input
                  value={vercelName}
                  onChange={(e) => setVercelName(e.target.value)}
                  placeholder="meu-app-vercel"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">URL de Produção</label>
                <input
                  value={vercelProdUrl}
                  onChange={(e) => setVercelProdUrl(e.target.value)}
                  placeholder="https://meu-app.vercel.app"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Link do Dashboard (opcional)</label>
                <input
                  value={vercelDashboard}
                  onChange={(e) => setVercelDashboard(e.target.value)}
                  placeholder="https://vercel.com/..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            {/* Firebase */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-xl border border-amber-900/30 bg-amber-950/10 p-3.5">
              <div>
                <label className="mb-1 block text-xs text-amber-200/80">Firebase — Project ID</label>
                <input
                  value={firebaseProjectId}
                  onChange={(e) => setFirebaseProjectId(e.target.value)}
                  placeholder="meu-projeto-firebase"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-amber-200/80">URL Firebase Hosting (opcional)</label>
                <input
                  value={firebaseHostingUrl}
                  onChange={(e) => setFirebaseHostingUrl(e.target.value)}
                  placeholder="https://meu-projeto.web.app"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            {/* Google Cloud */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-xl border border-sky-900/30 bg-sky-950/10 p-3.5">
              <div>
                <label className="mb-1 block text-xs text-sky-200/80">Google Cloud — Project ID</label>
                <input
                  value={gcpProjectId}
                  onChange={(e) => setGcpProjectId(e.target.value)}
                  placeholder="meu-projeto-gcp"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-sky-200/80">Região (opcional)</label>
                <input
                  value={gcpRegion}
                  onChange={(e) => setGcpRegion(e.target.value)}
                  placeholder="southamerica-east1"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-sky-200/80">Serviços (vírgula)</label>
                <input
                  value={gcpServicesText}
                  onChange={(e) => setGcpServicesText(e.target.value)}
                  placeholder="Cloud Run, BigQuery, GCS"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>
          </section>

          {/* Setup & Notas */}
          <section className="space-y-3 border-t border-slate-800 pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              4. Preparação no Novo PC & Notas
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  Comandos pós-clone (1 por linha)
                </label>
                <textarea
                  rows={3}
                  value={setupCommandsText}
                  onChange={(e) => setSetupCommandsText(e.target.value)}
                  placeholder={'npm install\nnpm run dev'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">Notas rápidas</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex: Precisa de Node 20+, usa banco de dev no Firebase..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                Nome da pasta local (opcional — padrão é o nome do repo)
              </label>
              <input
                value={localFolderName}
                onChange={(e) => setLocalFolderName(e.target.value)}
                placeholder="ex: meu-saas"
                className="w-full max-w-xs rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </section>

          {error && (
            <p className="rounded-lg border border-rose-800/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 bg-slate-950/60 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Salvando...' : 'Salvar Projeto'}
          </button>
        </div>
      </form>
    </div>
  );
}
