import {
  Check,
  Copy,
  Download,
  FileKey2,
  Lock,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useVault } from '../contexts/VaultContext';
import type { EnvFileEntry, Project } from '../types';
import { VaultLockModal } from './VaultLockModal';

interface EnvVaultModalProps {
  project: Project;
  onClose: () => void;
  onVaultStatusChange: (project: Project, hasEnvVault: boolean) => Promise<void>;
}

export function EnvVaultModal({
  project,
  onClose,
  onVaultStatusChange,
}: EnvVaultModalProps) {
  const { storage } = useAuth();
  const { isUnlocked, encrypt, decrypt } = useVault();
  const [files, setFiles] = useState<EnvFileEntry[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [newFileName, setNewFileName] = useState('.env.local');
  const [addingFile, setAddingFile] = useState(false);

  useEffect(() => {
    if (!isUnlocked) return;
    let active = true;
    setLoading(true);
    setError(null);

    storage
      .getProjectVault(project.id)
      .then(async (doc) => {
        if (!active) return;
        if (!doc) {
          setFiles([
            {
              fileName: '.env',
              content: '# Cole suas variáveis de ambiente aqui\n# Exemplo:\n# API_KEY=\n',
              updatedAt: new Date().toISOString(),
            },
          ]);
          return;
        }
        const json = await decrypt(doc.encryptedPayload);
        const parsed = JSON.parse(json) as { files: EnvFileEntry[] };
        setFiles(parsed.files || []);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Erro ao descriptografar cofre.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isUnlocked, project.id, storage, decrypt]);

  if (!isUnlocked) {
    return <VaultLockModal onClose={onClose} />;
  }

  const activeFile = files[activeIndex];

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const cleaned = files.filter((f) => f.fileName.trim().length > 0);
      if (cleaned.length === 0) {
        await storage.deleteProjectVault(project.id);
        await onVaultStatusChange(project, false);
        onClose();
        return;
      }

      const now = new Date().toISOString();
      const payload = await encrypt(JSON.stringify({ files: cleaned }));
      await storage.saveProjectVault({
        projectId: project.id,
        fileNames: cleaned.map((f) => f.fileName),
        encryptedPayload: payload,
        updatedAt: now,
      });
      await onVaultStatusChange(project, true);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar cofre criptografado.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddFile = () => {
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    if (files.some((f) => f.fileName === trimmed)) {
      setError(`Já existe um arquivo chamado ${trimmed}.`);
      return;
    }
    const next = [...files, { fileName: trimmed, content: '', updatedAt: new Date().toISOString() }];
    setFiles(next);
    setActiveIndex(next.length - 1);
    setAddingFile(false);
    setNewFileName('.env.production');
    setError(null);
  };

  const handleRemoveFile = (idx: number) => {
    const next = files.filter((_, i) => i !== idx);
    setFiles(next);
    setActiveIndex(Math.max(0, idx - 1));
  };

  const handleDownloadFile = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex w-full max-w-3xl flex-col rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden max-h-[88vh]">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <FileKey2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Cofre .env — {project.name}</h2>
              <p className="text-xs text-slate-400">
                Criptografado com AES-256-GCM antes de salvar • CLI:{' '}
                <code className="text-emerald-400">paradise env pull {project.slug}</code>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Descriptografando cofre localmente...
            </div>
          ) : (
            <>
              {/* Abas de arquivos .env */}
              <div className="flex flex-wrap items-center gap-2">
                {files.map((file, idx) => (
                  <div
                    key={file.fileName}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-mono cursor-pointer transition-colors ${
                      idx === activeIndex
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
                    }`}
                    onClick={() => setActiveIndex(idx)}
                  >
                    <span>{file.fileName}</span>
                    {files.length > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveFile(idx);
                        }}
                        className="ml-1 text-slate-500 hover:text-rose-400"
                        title="Remover arquivo"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}

                {addingFile ? (
                  <div className="inline-flex items-center gap-1">
                    <input
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleAddFile()}
                      placeholder=".env.local"
                      className="w-36 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddFile}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white"
                    >
                      OK
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingFile(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:border-slate-500 hover:text-slate-200"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Novo arquivo
                  </button>
                )}
              </div>

              {activeFile ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-slate-400">
                      Editando <strong className="text-slate-200">{activeFile.fileName}</strong>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                      >
                        {copied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copied ? 'Copiado' : 'Copiar'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadFile}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar {activeFile.fileName}
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={12}
                    spellCheck={false}
                    value={activeFile.content}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFiles((prev) =>
                        prev.map((f, i) =>
                          i === activeIndex
                            ? { ...f, content: val, updatedAt: new Date().toISOString() }
                            : f
                        )
                      );
                    }}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-200 focus:border-emerald-500 focus:outline-none"
                    placeholder="KEY=VALUE"
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-500">
                  Nenhum arquivo .env no cofre deste projeto. Clique em "Novo arquivo" para adicionar.
                </div>
              )}

              {error && (
                <p className="rounded-lg border border-rose-800/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
                  {error}
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-950/60 px-6 py-3.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <Lock className="w-3.5 h-3.5 text-emerald-500" />
            Zero-knowledge: cifrado antes de sair do navegador
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Criptografando e salvando...' : 'Salvar Criptografado'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
