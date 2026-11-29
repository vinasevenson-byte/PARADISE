import { Check, Code2, Copy, Terminal, X } from 'lucide-react';
import { useState } from 'react';
import {
  getBashBootstrapScript,
  getCloneCommand,
  getPowerShellBootstrapScript,
  getVsCodeCloneUri,
} from '../lib/commands';
import { useVault } from '../contexts/VaultContext';
import type { AccountProfile, Project } from '../types';

interface QuickCloneModalProps {
  project: Project;
  account?: AccountProfile;
  onClose: () => void;
}

export function QuickCloneModal({ project, account, onClose }: QuickCloneModalProps) {
  const { profile } = useVault();
  const [protocol, setProtocol] = useState<'https' | 'ssh'>(account?.sshHostAlias ? 'ssh' : 'https');
  const [shell, setShell] = useState<'powershell' | 'bash'>('powershell');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const workspaceDir = profile?.defaultWorkspaceDir || '$HOME\\Projetos';
  const cloneCmd = getCloneCommand(project, protocol, account);
  const cliCmd = `paradise clone ${project.slug}${project.hasEnvVault ? ' --env' : ''} --code`;
  const vscodeUri = getVsCodeCloneUri(project);
  const bootstrapScript =
    shell === 'powershell'
      ? getPowerShellBootstrapScript(project, protocol, account, workspaceDir)
      : getBashBootstrapScript(project, protocol, account);

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Baixar & Abrir — {project.name}</h2>
            <p className="text-xs text-slate-400">
              Escolha a forma mais rápida para começar a programar neste computador.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-5 p-6 max-h-[80vh] overflow-y-auto">
          {/* Ação 1: Abrir direto no VS Code */}
          {vscodeUri && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
              <div>
                <p className="text-sm font-medium text-indigo-200">Abrir direto no VS Code</p>
                <p className="text-xs text-indigo-300/75">
                  Dispara o clonador nativo do VS Code instalado neste computador.
                </p>
              </div>
              <a
                href={vscodeUri}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition-colors"
              >
                <Code2 className="w-4 h-4" />
                Clonar no VS Code
              </a>
            </div>
          )}

          {/* Ação 2: CLI PARADISE */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                1 Comando com o CLI PARADISE (Recomendado)
              </label>
              <button
                onClick={() => copy('cli', cliCmd)}
                className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
              >
                {copiedId === 'cli' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'cli' ? 'Copiado!' : 'Copiar'}
              </button>
            </div>
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300 overflow-x-auto">
              {cliCmd}
            </pre>
            <p className="mt-1 text-[11px] text-slate-500">
              Clona o repo, configura git user/email da conta, restaura o .env do cofre e abre o VS Code.
            </p>
          </div>

          {/* Ação 3: Git Clone simples (HTTPS / SSH) */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Git Clone Direto
                </span>
                <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    onClick={() => setProtocol('https')}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      protocol === 'https' ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    HTTPS
                  </button>
                  <button
                    onClick={() => setProtocol('ssh')}
                    disabled={!project.git?.sshUrl}
                    className={`rounded-md px-2 py-0.5 font-medium disabled:opacity-40 ${
                      protocol === 'ssh' ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    SSH {account?.sshHostAlias ? `(${account.sshHostAlias})` : ''}
                  </button>
                </div>
              </div>
              <button
                onClick={() => copy('git', cloneCmd)}
                className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
              >
                {copiedId === 'git' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedId === 'git' ? 'Copiado!' : 'Copiar'}
              </button>
            </div>
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200 overflow-x-auto">
              {cloneCmd}
            </pre>
          </div>

          {/* Ação 4: Script completo PowerShell / Bash */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Script Completo (Clonar + Configurar Git + Instalar + VS Code)
                </span>
                <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    onClick={() => setShell('powershell')}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      shell === 'powershell' ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    PowerShell
                  </button>
                  <button
                    onClick={() => setShell('bash')}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      shell === 'bash' ? 'bg-slate-800 text-white' : 'text-slate-400'
                    }`}
                  >
                    Bash/Zsh
                  </button>
                </div>
              </div>
              <button
                onClick={() => copy('script', bootstrapScript)}
                className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300"
              >
                {copiedId === 'script' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === 'script' ? 'Copiado!' : 'Copiar script'}
              </button>
            </div>
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-xs text-sky-300 overflow-x-auto whitespace-pre-wrap">
              {bootstrapScript}
            </pre>
          </div>

          {account && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
              <strong className="text-slate-200">Conta vinculada:</strong> {account.label}
              {account.gitEmail ? ` • Git Email: ${account.gitEmail}` : ''}
              {account.sshHostAlias ? ` • Alias SSH: ${account.sshHostAlias}` : ''}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
