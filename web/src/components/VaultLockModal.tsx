import { Lock, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { useVault } from '../contexts/VaultContext';

interface VaultLockModalProps {
  onClose: () => void;
  onUnlocked?: () => void;
}

export function VaultLockModal({ onClose, onUnlocked }: VaultLockModalProps) {
  const { isInitialized, setupVault, unlockVault } = useVault();
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!isInitialized) {
        if (passphrase.length < 8) {
          setError('Use pelo menos 8 caracteres para a sua Senha Mestra.');
          return;
        }
        if (passphrase !== confirm) {
          setError('As senhas não conferem.');
          return;
        }
        await setupVault(passphrase);
        onUnlocked?.();
        onClose();
      } else {
        const ok = await unlockVault(passphrase);
        if (!ok) {
          setError('Senha Mestra incorreta.');
          return;
        }
        onUnlocked?.();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao abrir cofre.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              {isInitialized ? <Lock className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {isInitialized ? 'Desbloquear Cofre E2EE' : 'Criar Senha Mestra do Cofre'}
              </h2>
              <p className="text-xs text-slate-400">Criptografia AES-256-GCM ponta-a-ponta</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div className="rounded-xl border border-emerald-800/40 bg-emerald-950/30 p-3 text-xs text-emerald-200/90 leading-relaxed">
            {isInitialized
              ? 'Sua Senha Mestra descriptografa seus arquivos .env e tokens localmente no navegador. Ela nunca é enviada ao servidor.'
              : 'Crie uma Senha Mestra forte. Ela criptografa seus arquivos .env e tokens no navegador antes de ir para o Firestore. Guarde-a bem — não é possível recuperá-la se esquecer!'}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Senha Mestra</label>
            <input
              type="password"
              autoFocus
              required
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Digite sua senha mestra..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {!isInitialized && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Confirmar Senha Mestra
              </label>
              <input
                type="password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repita a senha mestra..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-rose-800/60 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {busy ? 'Processando...' : isInitialized ? 'Desbloquear Cofre' : 'Ativar Cofre E2EE'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
