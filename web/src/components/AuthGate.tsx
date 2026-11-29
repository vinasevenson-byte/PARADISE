import { Flame, Laptop, Loader2, LogIn } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { ParadiseLogo } from './ParadiseLogo';

export function AuthGate() {
  const { signInGoogle, signInEmail, signUpEmail, enterLocalMode, activeConfig } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInEmail(email, password);
      } else {
        await signUpEmail(email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro no login com Google.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center paradise-grid-bg p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#30283D] bg-[#191821]/95 p-8 shadow-2xl paradise-glow space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <ParadiseLogo size={54} showText={false} />
          <div>
            <span className="font-mono text-[10px] uppercase tracking-[0.28em] text-[#8954D1]">
              PORTAL DE ACESSO
            </span>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-[0.2em] text-[#E8E4EF]">
              PARADISE
            </h1>
            <p className="mt-1 text-xs text-[#948EA3]">
              Além do Código · Seu mundo. Seu código. Suas regras.
            </p>
          </div>
          {activeConfig && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#30283D] bg-[#101016] px-3 py-1 font-mono text-[11px] text-[#34D399]">
              <Flame className="w-3 h-3 text-amber-400" />
              {activeConfig.projectId}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleGoogle}
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#30283D] bg-[#101016] px-4 py-2.5 text-sm font-medium text-[#E8E4EF] hover:border-[#8954D1] hover:bg-[#291B40]/50 disabled:opacity-50 transition-colors"
        >
          <LogIn className="w-4 h-4 text-[#8954D1]" />
          Entrar com Google
        </button>

        <div className="relative flex items-center">
          <div className="flex-grow border-t border-[#30283D]" />
          <span className="mx-3 font-mono text-[10px] uppercase tracking-wider text-[#777383]">
            ou e-mail e senha
          </span>
          <div className="flex-grow border-t border-[#30283D]" />
        </div>

        <form onSubmit={handleEmailAuth} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-[#948EA3]">E-mail</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@email.com"
              className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3.5 py-2.5 text-sm text-[#E8E4EF] placeholder-[#777383] focus:border-[#8954D1] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[#948EA3]">Senha</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-[#30283D] bg-[#101016] px-3.5 py-2.5 text-sm text-[#E8E4EF] placeholder-[#777383] focus:border-[#8954D1] focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-lg border border-[#9F1239]/70 bg-[#9F1239]/20 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#8954D1] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#9B69E0] disabled:opacity-50 transition-colors"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === 'login' ? 'Acessar PARADISE' : 'Criar conta autorizada'}
          </button>
        </form>

        <div className="flex items-center justify-between text-xs text-[#948EA3] pt-1">
          <button
            type="button"
            onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
            className="text-[#8954D1] hover:underline"
          >
            {mode === 'login' ? 'Primeiro acesso? Criar conta' : 'Já tenho conta — Entrar'}
          </button>
          <button
            type="button"
            onClick={enterLocalMode}
            className="inline-flex items-center gap-1 hover:text-[#E8E4EF]"
          >
            <Laptop className="w-3.5 h-3.5" />
            Modo local
          </button>
        </div>
      </div>
    </div>
  );
}
