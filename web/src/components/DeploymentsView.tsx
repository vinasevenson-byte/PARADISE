import { Cloud, ExternalLink, Flame, Globe, Triangle } from 'lucide-react';
import type { Project } from '../types';

export function DeploymentsView({ projects }: { projects: Project[] }) {
  const deployed = projects.filter(
    (p) => Boolean(p.vercel || p.firebase || p.gcp)
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <span className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#8954D1]">
          DEPLOYMENTS & CLOUD
        </span>
        <h2 className="mt-0.5 font-display text-2xl font-bold text-[#E8E4EF]">
          Aplicações & Ambientes Publicados
        </h2>
        <p className="text-xs text-[#948EA3]">
          Acesso direto às URLs de produção e consoles da Vercel, Firebase Hosting e Google Cloud vinculados aos seus projetos.
        </p>
      </div>

      {deployed.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#30283D] py-14 text-center text-sm text-[#948EA3]">
          Nenhum projeto com Vercel, Firebase ou Google Cloud vinculado ainda. Use "Sincronizar APIs" ou edite um projeto.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[#30283D] bg-[#191821]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#30283D] bg-[#101016] font-mono text-[11px] uppercase tracking-wider text-[#948EA3]">
              <tr>
                <th className="px-4 py-3">Projeto</th>
                <th className="px-4 py-3">Plataformas</th>
                <th className="px-4 py-3">URL Produção</th>
                <th className="px-4 py-3 text-right">Consoles</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#30283D]/60">
              {deployed.map((p) => {
                const liveUrl = p.vercel?.productionUrl || p.firebase?.hostingUrl;
                return (
                  <tr key={p.id} className="hover:bg-[#291B40]/30 transition-colors">
                    <td className="px-4 py-3.5">
                      <p className="font-semibold text-[#E8E4EF]">{p.name}</p>
                      <p className="font-mono text-[11px] text-[#777383]">{p.slug}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1.5">
                        {p.vercel && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#30283D] bg-[#101016] px-2 py-0.5 text-[11px] text-[#E8E4EF]">
                            <Triangle className="w-2.5 h-2.5 fill-current" /> Vercel
                          </span>
                        )}
                        {p.firebase && (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-700/50 bg-amber-950/40 px-2 py-0.5 text-[11px] text-amber-300">
                            <Flame className="w-3 h-3" /> Firebase
                          </span>
                        )}
                        {p.gcp && (
                          <span className="inline-flex items-center gap-1 rounded border border-sky-700/50 bg-sky-950/40 px-2 py-0.5 text-[11px] text-sky-300">
                            <Cloud className="w-3 h-3" /> GCP
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      {liveUrl ? (
                        <a
                          href={liveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 font-mono text-[#34D399] hover:underline"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          {liveUrl.replace(/^https?:\/\//, '')}
                        </a>
                      ) : (
                        <span className="text-[#777383]">não disponível</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        {p.vercel && (
                          <a
                            href={p.vercel.dashboardUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1 text-[11px] text-[#E8E4EF] hover:border-[#8954D1]"
                          >
                            Vercel <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {p.firebase && (
                          <a
                            href={p.firebase.consoleUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1 text-[11px] text-amber-300 hover:border-amber-500"
                          >
                            Firebase <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {p.gcp && (
                          <a
                            href={p.gcp.consoleUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-[#30283D] bg-[#101016] px-2.5 py-1 text-[11px] text-sky-300 hover:border-sky-500"
                          >
                            GCP <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
