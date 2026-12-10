import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, KeyRound } from 'lucide-react';
import { apiFetch, setMemoryAuthToken } from '../lib/api.ts';
import { isFirebaseAuthEnabled, signInWithGooglePopup } from '../lib/firebase.ts';
import type { UserProfile, UserSettings } from '../types.ts';
import { BrandLogo } from './BrandLogo.tsx';

interface AuthScreenProps {
  onAuthenticated: (data: { user: UserProfile; settings: UserSettings; recoveryCode?: string }) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [bio, setBio] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<{ configured: boolean; firebase?: boolean; oauth?: boolean }>({
    configured: isFirebaseAuthEnabled(),
    firebase: isFirebaseAuthEnabled(),
  });
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ configured: boolean; firebase?: boolean; oauth?: boolean }>('/api/auth/google/status')
      .then((res) => setGoogleStatus(res))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; ok?: boolean; token?: string; error?: string } | null;
      if (!data || data.type !== 'INCONCHAT_GOOGLE_AUTH') return;
      setGoogleLoading(false);
      if (!data.ok || !data.token) {
        setError(data.error || 'Não foi possível autenticar com o Google.');
        return;
      }
      try {
        setMemoryAuthToken(data.token);
        const me = await apiFetch<{ user: UserProfile; settings: UserSettings }>('/api/auth/me');
        onAuthenticated({ user: me.user, settings: me.settings });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao carregar sessão Google.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onAuthenticated]);

  const handleGoogleSignIn = async () => {
    setError(null);
    setSuccessMsg(null);

    if (isFirebaseAuthEnabled() && googleStatus.firebase !== false) {
      setGoogleLoading(true);
      try {
        const { idToken } = await signInWithGooglePopup();
        const res = await apiFetch<{
          token: string;
          user: UserProfile;
          settings: UserSettings;
        }>('/api/auth/google/firebase', {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        });
        setMemoryAuthToken(res.token);
        onAuthenticated({ user: res.user, settings: res.settings });
      } catch (err) {
        console.error('[AuthScreen] Google Sign-In Error details:', err);
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          setError('Login com Google cancelado.');
        } else if (code === 'auth/popup-blocked') {
          setError('Permita pop-ups no navegador para entrar com o Google.');
        } else if (code === 'auth/network-request-failed') {
          setError('Sem conexão de rede ao autenticar com o Google.');
        } else if (code === 'auth/unauthorized-domain') {
          setError('Domínio ainda não autorizado para login Google neste ambiente. Use seu e-mail e senha — funciona normalmente.');
        } else if (
          code === 'auth/internal-error' ||
          /requested action is invalid/i.test(String((err as Error)?.message || ''))
        ) {
          setError('O login com Google ainda não está liberado para este endereço. Use seu e-mail e senha — funciona normalmente.');
        } else {
          setError(err instanceof Error ? err.message : 'Não foi possível entrar com o Google.');
        }
      } finally {
        setGoogleLoading(false);
      }
      return;
    }

    if (!googleStatus.configured) {
      setError('Login com Google não disponível neste ambiente.');
      return;
    }
    setGoogleLoading(true);
    try {
      const res = await apiFetch<{ url: string }>('/api/auth/google/url');
      const w = 500;
      const h = 640;
      const left = Math.max(0, Math.round((window.screen.width - w) / 2));
      const top = Math.max(0, Math.round((window.screen.height - h) / 2));
      const popup = window.open(
        res.url,
        'inconchat-google-auth',
        `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,status=no`
      );
      if (!popup) {
        setGoogleLoading(false);
        setError('Permita pop-ups no navegador para entrar com o Google.');
      }
    } catch (err) {
      setGoogleLoading(false);
      setError(err instanceof Error ? err.message : 'Não foi possível iniciar login com o Google.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      if (mode === 'reset') {
        await apiFetch('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ identifier, recoveryCode, newPassword }),
        });
        setSuccessMsg('Senha redefinida com sucesso. Entre com sua nova senha.');
        setRecoveryCode('');
        setNewPassword('');
        setPassword('');
        setMode('login');
        return;
      }

      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        mode === 'login'
          ? { identifier, password }
          : { email, displayName, password, bio };
      const res = await apiFetch<{
        token: string;
        recoveryCode?: string;
        user: UserProfile;
        settings: UserSettings;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setMemoryAuthToken(res.token);
      onAuthenticated({ user: res.user, settings: res.settings, recoveryCode: res.recoveryCode });
    } catch (err) {
      console.error('[AuthScreen] Submit Auth Error details:', err);
      setError(err instanceof Error ? err.message : 'Não foi possível concluir a autenticação.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col justify-center bg-black px-5 py-6 text-white">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-5">
          {mode === 'reset' ? (
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.1] bg-[#1C1C1E]">
              <KeyRound className="h-5 w-5 text-white" />
            </div>
          ) : (
            <div className="mb-3">
              <BrandLogo size="md" />
            </div>
          )}
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">INCONCHAT</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#8E8E93]">
            {mode === 'reset'
              ? 'Redefina sua senha utilizando o código único de recuperação gerado para sua conta.'
              : 'Mensagens instantâneas, stories, grupos, transmissão de tela e chamadas WebRTC com identidade INCONID.'}
          </p>
        </div>

        {mode === 'reset' ? (
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
              setSuccessMsg(null);
            }}
            className="mb-5 flex items-center gap-1.5 text-xs font-medium text-[#8E8E93] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Voltar para o login</span>
          </button>
        ) : (
          <div className="mb-6 grid grid-cols-2 rounded-xl bg-[#1C1C1E] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setSuccessMsg(null);
              }}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors ${
                mode === 'login' ? 'bg-white text-black' : 'text-[#8E8E93] hover:text-white'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                setSuccessMsg(null);
              }}
              className={`min-h-[40px] rounded-lg text-sm font-medium transition-colors ${
                mode === 'register' ? 'bg-white text-black' : 'text-[#8E8E93] hover:text-white'
              }`}
            >
              Criar conta
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'reset' ? (
            <>
              <div>
                <label htmlFor="auth-reset-identifier" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">
                  E-mail, INCONID ou @usuário
                </label>
                <input
                  id="auth-reset-identifier"
                  type="text"
                  autoComplete="username"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="nome@exemplo.com, INC-XXXX-XX ou @usuario"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-reset-code" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">Código de recuperação</label>
                <input
                  id="auth-reset-code"
                  type="text"
                  autoComplete="one-time-code"
                  required
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  placeholder="REC-XXXX-XXXX-XXXX"
                  className="font-mono-tabular w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm uppercase text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-reset-password" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">Nova senha</label>
                <input
                  id="auth-reset-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
                />
              </div>
            </>
          ) : mode === 'login' ? (
            <div>
              <label htmlFor="auth-login-identifier" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">
                E-mail, INCONID ou @usuário
              </label>
              <input
                id="auth-login-identifier"
                type="text"
                autoComplete="username"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="nome@exemplo.com, INC-XXXX-XX ou @usuario"
                className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
              />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="auth-register-name" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">Nome de exibição</label>
                <input
                  id="auth-register-name"
                  type="text"
                  autoComplete="name"
                  required
                  minLength={2}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Seu nome"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-register-email" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">E-mail</label>
                <input
                  id="auth-register-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@dominio.com"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-register-bio" className="mb-1.5 block text-xs font-medium text-[#8E8E93]">Biografia (opcional)</label>
                <input
                  id="auth-register-bio"
                  type="text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Disponível no INCONCHAT"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
                />
              </div>
            </>
          )}

          {mode !== 'reset' && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#8E8E93]">Senha</label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setError(null);
                      setSuccessMsg(null);
                    }}
                    className="text-xs font-medium text-white/80 hover:text-white hover:underline"
                  >
                    Esqueci minha senha
                  </button>
                )}
              </div>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 8 caracteres"
                className="w-full rounded-xl border border-white/[0.1] bg-[#101010] px-4 py-3 text-sm text-white placeholder-[#8E8E93]/60 focus:border-white focus:outline-none"
              />
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-xs text-white">
              {successMsg}
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-4 py-3 text-xs text-[#FF6961]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <span>
              {loading
                ? 'Processando...'
                : mode === 'reset'
                  ? 'Redefinir senha'
                  : mode === 'login'
                    ? 'Entrar no INCONCHAT'
                    : 'Gerar INCONID e Criar Conta'}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {mode !== 'reset' && (
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googleLoading}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-white/[0.12] bg-[#141416] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1C1C1E] disabled:opacity-50"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1H12v3.2h5.35c-.25 1.4-1.5 4.1-5.35 4.1-3.22 0-5.85-2.67-5.85-5.95S8.78 6.5 12 6.5c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.68 3.95 14.55 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.19 0 8.64-3.65 8.64-8.79 0-.59-.07-1.05-.14-1.11z"
              />
            </svg>
            <span>{googleLoading ? 'Aguardando Google...' : 'Continuar com Google'}</span>
          </button>
        )}



        <p className="mt-6 text-center text-[11px] font-medium text-[#636366]">
          INCONCHAT · Identidade INCONID · Dono: Rinzler
        </p>
      </div>
    </div>
  );
}
