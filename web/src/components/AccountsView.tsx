import { Check, Copy, Edit3, Plus, Terminal, Trash2, UserCircle2 } from 'lucide-react';
import { useState } from 'react';
import { getSshConfigSnippet, getSshKeygenCommand, slugify } from '../lib/commands';
import type { AccountProfile, AccountProvider } from '../types';

interface AccountsViewProps {
  accounts: AccountProfile[];
  onSaveAccount: (account: AccountProfile) => Promise<void>;
  onDeleteAccount: (id: string) => Promise<void>;
}

export function AccountsView({ accounts, onSaveAccount, onDeleteAccount }: AccountsViewProps) {
  const [editing, setEditing] = useState<AccountProfile | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [label, setLabel] = useState('');
  const [provider, setProvider] = useState<AccountProvider>('github');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [gitName, setGitName] = useState('');
  const [gitEmail, setGitEmail] = useState('');
  const [sshHostAlias, setSshHostAlias] = useState('');
  const [sshKeyPath, setSshKeyPath] = useState('');
  const [notes, setNotes] = useState('');

  const openNew = () => {
    setEditing(null);
    setLabel('');
    setProvider('github');
    setUsername('');
    setEmail('');
    setGitName('');
    setGitEmail('');
    setSshHostAlias('');
    setSshKeyPath('');
    setNotes('');
    setShowForm(true);
  };

  const openEdit = (acc: AccountProfile) => {
    setEditing(acc);
    setLabel(acc.label);
    setProvider(acc.provider);
    setUsername(acc.username || '');
    setEmail(acc.email || '');
    setGitName(acc.gitName || '');
    setGitEmail(acc.gitEmail || '');
    setSshHostAlias(acc.sshHostAlias || '');
    setSshKeyPath(acc.sshKeyPath || '');
    setNotes(acc.notes || '');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    const now = new Date().toISOString();
    const id = editing?.id || `acc-${slugify(label)}-${Math.random().toString(36).slice(2, 6)}`;
    await onSaveAccount({
      id,
      label: label.trim(),
      provider,
      username: username.trim() || undefined,
      email: email.trim() || undefined,
      gitName: gitName.trim() || undefined,
      gitEmail: gitEmail.trim() || undefined,
      sshHostAlias: sshHostAlias.trim() || undefined,
      sshKeyPath: sshKeyPath.trim() || undefined,
      notes: notes.trim() || undefined,
      createdAt: editing?.createdAt || now,
      updatedAt: now,
    });
    setShowForm(false);
  };

  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Contas & Acesso Git / SSH</h2>
          <p className="text-xs text-slate-400">
            Cadastre suas contas (Pessoal, Trabalho, Cliente) para nunca mais confundir qual login ou chave SSH usar ao chegar em outro PC.
          </p>
        </div>
        <button
          onClick={openNew}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          <Plus className="w-4 h-4" />
          Nova Conta
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-indigo-500/40 bg-slate-900 p-5 space-y-4"
        >
          <h3 className="text-sm font-semibold text-white">
            {editing ? `Editar Conta — ${editing.label}` : 'Cadastrar Perfil de Conta'}
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">Nome / Apelido *</label>
              <input
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Ex: GitHub Pessoal"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Provedor</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as AccountProvider)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                <option value="github">GitHub</option>
                <option value="gitlab">GitLab</option>
                <option value="vercel">Vercel</option>
                <option value="firebase">Firebase</option>
                <option value="gcp">Google Cloud</option>
                <option value="other">Outro</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">Usuário / Identificador</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ex: vinicius-dev"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">E-mail da Conta</label>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@email.com"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">git config user.name</label>
              <input
                value={gitName}
                onChange={(e) => setGitName(e.target.value)}
                placeholder="Seu Nome Completo"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">git config user.email</label>
              <input
                value={gitEmail}
                onChange={(e) => setGitEmail(e.target.value)}
                placeholder="voce@email.com"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">
                Alias SSH em ~/.ssh/config (opcional)
              </label>
              <input
                value={sshHostAlias}
                onChange={(e) => setSshHostAlias(e.target.value)}
                placeholder="github-pessoal"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-slate-400">
                Caminho da chave SSH (opcional)
              </label>
              <input
                value={sshKeyPath}
                onChange={(e) => setSshKeyPath(e.target.value)}
                placeholder="~/.ssh/id_ed25519_pessoal"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-400">Notas</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Ex: Conta usada com 2FA no app Authenticator..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Salvar Conta
            </button>
          </div>
        </form>
      )}

      {accounts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 py-14 text-center text-sm text-slate-500">
          Nenhuma conta cadastrada ainda. Clique em "Nova Conta" para organizar seus perfis.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {accounts.map((acc) => {
            const sshSnippet = getSshConfigSnippet(acc);
            const keygenCmd = getSshKeygenCommand(acc);
            const isGit = acc.provider === 'github' || acc.provider === 'gitlab';

            return (
              <div
                key={acc.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
                      <UserCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-white">{acc.label}</h3>
                      <p className="text-xs text-slate-400">
                        <span className="uppercase font-mono text-[11px] text-indigo-300">
                          {acc.provider}
                        </span>
                        {acc.username ? ` • @${acc.username}` : ''}
                        {acc.email ? ` • ${acc.email}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <button
                      onClick={() => openEdit(acc)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onDeleteAccount(acc.id)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {acc.notes && <p className="text-xs text-slate-400">{acc.notes}</p>}

                {isGit && (
                  <div className="space-y-2.5 border-t border-slate-800 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                        Assistente SSH para PC novo
                      </span>
                      <button
                        onClick={() => copy(`keygen-${acc.id}`, keygenCmd)}
                        className="inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:text-indigo-300"
                      >
                        {copiedId === `keygen-${acc.id}` ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Copiar ssh-keygen
                      </button>
                    </div>
                    <pre className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-emerald-300 overflow-x-auto">
                      {keygenCmd}
                    </pre>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-500">Bloco ~/.ssh/config</span>
                      <button
                        onClick={() => copy(`ssh-${acc.id}`, sshSnippet)}
                        className="inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:text-indigo-300"
                      >
                        {copiedId === `ssh-${acc.id}` ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Copiar config SSH
                      </button>
                    </div>
                    <pre className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300 overflow-x-auto">
                      {sshSnippet}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
