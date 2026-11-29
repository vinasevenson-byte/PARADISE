import { Cloud, Flame, GitBranch, Globe, Triangle } from 'lucide-react';
import type { IntegrationProvider } from '../types';

export function ProviderBadge({
  provider,
  label,
  href,
  size = 'sm',
}: {
  provider: IntegrationProvider;
  label?: string;
  href?: string;
  size?: 'xs' | 'sm';
}) {
  const styles: Record<IntegrationProvider, { bg: string; defaultLabel: string; icon: React.ReactNode }> = {
    github: {
      bg: 'bg-slate-800/90 text-slate-200 border-slate-700 hover:border-slate-500',
      defaultLabel: 'GitHub',
      icon: <GitBranch className="w-3.5 h-3.5" />,
    },
    gitlab: {
      bg: 'bg-orange-950/60 text-orange-300 border-orange-800/60 hover:border-orange-500',
      defaultLabel: 'GitLab',
      icon: <GitBranch className="w-3.5 h-3.5" />,
    },
    vercel: {
      bg: 'bg-zinc-900 text-zinc-100 border-zinc-700 hover:border-zinc-400',
      defaultLabel: 'Vercel',
      icon: <Triangle className="w-3 h-3 fill-current" />,
    },
    firebase: {
      bg: 'bg-amber-950/60 text-amber-300 border-amber-800/60 hover:border-amber-500',
      defaultLabel: 'Firebase',
      icon: <Flame className="w-3.5 h-3.5" />,
    },
    gcp: {
      bg: 'bg-sky-950/60 text-sky-300 border-sky-800/60 hover:border-sky-500',
      defaultLabel: 'GCP',
      icon: <Cloud className="w-3.5 h-3.5" />,
    },
  };

  const s = styles[provider];
  const pad = size === 'xs' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';
  const cls = `inline-flex items-center gap-1.5 rounded-md border font-medium transition-colors ${pad} ${s.bg}`;

  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className={cls}
        title={`Abrir ${label || s.defaultLabel}`}
      >
        {s.icon}
        <span className="truncate max-w-[140px]">{label || s.defaultLabel}</span>
      </a>
    );
  }

  return (
    <span className={cls}>
      {s.icon}
      <span>{label || s.defaultLabel}</span>
    </span>
  );
}

export function LiveUrlBadge({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1.5 rounded-md border border-emerald-800/60 bg-emerald-950/50 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:border-emerald-500 transition-colors"
      title={`Abrir produção: ${url}`}
    >
      <Globe className="w-3.5 h-3.5" />
      <span>Produção</span>
    </a>
  );
}
