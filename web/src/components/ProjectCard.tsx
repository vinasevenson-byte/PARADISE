import {
  Check,
  Copy,
  Download,
  Edit3,
  KeyRound,
  Lock,
  Star,
  Terminal,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { useState } from 'react';
import { getCloneCommand } from '../lib/commands';
import type { AccountProfile, Project } from '../types';
import { LiveUrlBadge, ProviderBadge } from './ProviderIcons';

interface ProjectCardProps {
  project: Project;
  account?: AccountProfile;
  viewMode?: 'grid' | 'list';
  onToggleFavorite: (project: Project) => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onOpenClone: (project: Project) => void;
  onOpenVault: (project: Project) => void;
}

export function ProjectCard({
  project,
  account,
  viewMode = 'grid',
  onToggleFavorite,
  onEdit,
  onDelete,
  onOpenClone,
  onOpenVault,
}: ProjectCardProps) {
  const [copiedClone, setCopiedClone] = useState(false);

  const liveUrl = project.vercel?.productionUrl || project.firebase?.hostingUrl;

  const handleQuickCopyClone = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const cmd = getCloneCommand(project, account?.sshHostAlias ? 'ssh' : 'https', account);
    if (!cmd) return;
    await navigator.clipboard.writeText(cmd);
    setCopiedClone(true);
    setTimeout(() => setCopiedClone(false), 1800);
  };

  const statusColors: Record<Project['status'], string> = {
    active: 'bg-[#34D399]/10 text-[#34D399] border-[#34D399]/30',
    paused: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    archived: 'bg-[#101016] text-[#948EA3] border-[#30283D]',
    idea: 'bg-[#291B40] text-purple-200 border-[#8954D1]/40',
  };

  const statusLabel: Record<Project['status'], string> = {
    active: 'Ativo',
    paused: 'Pausado',
    archived: 'Arquivado',
    idea: 'Ideia',
  };

  if (viewMode === 'list') {
    return (
      <div className="paradise-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => onToggleFavorite(project)}
              className={project.favorite ? 'text-amber-400' : 'text-[#777383] hover:text-[#E8E4EF]'}
            >
              <Star className={`w-3.5 h-3.5 ${project.favorite ? 'fill-current' : ''}`} />
            </button>
            <h3 className="font-display text-sm font-semibold text-[#E8E4EF] truncate">
              {project.name}
            </h3>
            {project.git?.isPrivate && <Lock className="w-3 h-3 text-[#777383]" />}
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusColors[project.status]}`}
            >
              {statusLabel[project.status]}
            </span>
            <span className="font-mono text-[11px] text-[#777383] truncate">
              {project.git ? `${project.git.owner}/${project.git.repo}` : `/${project.slug}`}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {project.git && (
              <ProviderBadge provider={project.git.provider} size="xs" href={project.git.webUrl} />
            )}
            {project.vercel && (
              <ProviderBadge provider="vercel" size="xs" href={project.vercel.dashboardUrl} />
            )}
            {project.firebase && (
              <ProviderBadge provider="firebase" size="xs" href={project.firebase.consoleUrl} />
            )}
            {project.gcp && (
              <ProviderBadge provider="gcp" size="xs" href={project.gcp.consoleUrl} />
            )}
            {liveUrl && <LiveUrlBadge url={liveUrl} />}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => onOpenClone(project)}
            disabled={!project.git}
            className="inline-flex items-center gap-1 rounded-lg bg-[#8954D1] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#9B69E0] disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Clonar
          </button>
          <button
            onClick={() => onOpenVault(project)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs ${
              project.hasEnvVault
                ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399]'
                : 'border-[#30283D] bg-[#101016] text-[#948EA3]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            .env
          </button>
          <button
            onClick={() => onEdit(project)}
            className="rounded-lg p-1.5 text-[#948EA3] hover:bg-[#291B40] hover:text-[#E8E4EF]"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onDelete(project)}
            className="rounded-lg p-1.5 text-[#777383] hover:bg-[#9F1239]/25 hover:text-rose-300"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="paradise-card group relative flex flex-col justify-between rounded-xl p-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-display text-base font-semibold text-[#E8E4EF]">
                {project.name}
              </h3>
              {project.git?.isPrivate && (
                <span title="Repositório privado" className="text-[#948EA3]">
                  <Lock className="w-3.5 h-3.5" />
                </span>
              )}
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusColors[project.status]}`}
              >
                {statusLabel[project.status]}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-xs text-[#948EA3] truncate">
              {project.git ? `${project.git.owner}/${project.git.repo}` : `/${project.slug}`}
            </p>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              onClick={() => onToggleFavorite(project)}
              title={project.favorite ? 'Remover dos favoritos' : 'Favoritar projeto'}
              className={`rounded-lg p-1.5 transition-colors ${
                project.favorite
                  ? 'text-amber-400 hover:bg-amber-500/10'
                  : 'text-[#777383] hover:bg-[#291B40] hover:text-[#E8E4EF]'
              }`}
            >
              <Star className={`w-4 h-4 ${project.favorite ? 'fill-current' : ''}`} />
            </button>
            <button
              onClick={() => onEdit(project)}
              title="Editar projeto"
              className="rounded-lg p-1.5 text-[#948EA3] hover:bg-[#291B40] hover:text-[#E8E4EF] transition-colors"
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              onClick={() => onDelete(project)}
              title="Excluir projeto"
              className="rounded-lg p-1.5 text-[#777383] hover:bg-[#9F1239]/25 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {project.description && (
          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#948EA3]">
            {project.description}
          </p>
        )}

        {account && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-[#30283D] bg-[#101016] px-2 py-1 text-[11px] text-[#E8E4EF]">
            <UserCircle2 className="w-3.5 h-3.5 text-[#8954D1]" />
            <span>{account.label}</span>
            {account.username && <span className="text-[#777383]">(@{account.username})</span>}
          </div>
        )}

        <div className="mt-3 flex flex-wrap gap-1.5">
          {project.git && (
            <ProviderBadge
              provider={project.git.provider}
              label={project.git.provider === 'github' ? 'GitHub' : 'GitLab'}
              href={project.git.webUrl}
            />
          )}
          {project.vercel && (
            <ProviderBadge provider="vercel" label="Vercel" href={project.vercel.dashboardUrl} />
          )}
          {project.firebase && (
            <ProviderBadge
              provider="firebase"
              label="Firebase"
              href={project.firebase.consoleUrl}
            />
          )}
          {project.gcp && (
            <ProviderBadge provider="gcp" label="GCP" href={project.gcp.consoleUrl} />
          )}
          {liveUrl && <LiveUrlBadge url={liveUrl} />}
        </div>

        {((project.stack && project.stack.length > 0) || project.tags.length > 0) && (
          <div className="mt-3 flex flex-wrap gap-1">
            {project.stack?.slice(0, 4).map((tech) => (
              <span
                key={`stack-${tech}`}
                className="rounded bg-[#291B40] px-1.5 py-0.5 text-[10px] font-medium text-purple-200"
              >
                {tech}
              </span>
            ))}
            {project.tags.slice(0, 3).map((tag) => (
              <span
                key={`tag-${tag}`}
                className="rounded bg-[#101016] border border-[#30283D]/70 px-1.5 py-0.5 text-[10px] text-[#948EA3]"
              >
                #{tag}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center gap-2 border-t border-[#30283D]/70 pt-3">
        <button
          onClick={() => onOpenClone(project)}
          disabled={!project.git}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#8954D1] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#9B69E0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Baixar / VS Code</span>
        </button>

        {project.git && (
          <button
            onClick={handleQuickCopyClone}
            title="Copiar comando git clone"
            className="flex items-center justify-center gap-1 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1.5 text-xs text-[#E8E4EF] hover:border-[#8954D1] transition-colors"
          >
            {copiedClone ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#34D399]" />
                <span className="text-[#34D399]">Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Clonar</span>
              </>
            )}
          </button>
        )}

        <button
          onClick={() => onOpenVault(project)}
          title="Cofre criptografado de arquivos .env"
          className={`flex items-center justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            project.hasEnvVault
              ? 'border-[#34D399]/50 bg-[#34D399]/10 text-[#34D399] hover:border-[#34D399]'
              : 'border-[#30283D] bg-[#101016] text-[#948EA3] hover:border-[#8954D1] hover:text-[#E8E4EF]'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5" />
          <span>.env</span>
        </button>
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] text-[#777383] font-mono">
        <span className="inline-flex items-center gap-1 truncate">
          <Terminal className="w-3 h-3 text-[#8954D1]/70" />
          paradise clone {project.slug}
        </span>
      </div>
    </div>
  );
}
