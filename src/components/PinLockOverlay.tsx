import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Delete, Lock, LogOut, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';

interface PinLockOverlayProps {
  user: UserProfile;
  onUnlocked: () => void;
  onLogout: () => void;
}

const KEYPAD_ROWS: Array<Array<{ digit: string; sub: string }>> = [
  [
    { digit: '1', sub: '' },
    { digit: '2', sub: 'ABC' },
    { digit: '3', sub: 'DEF' },
  ],
  [
    { digit: '4', sub: 'GHI' },
    { digit: '5', sub: 'JKL' },
    { digit: '6', sub: 'MNO' },
  ],
  [
    { digit: '7', sub: 'PQRS' },
    { digit: '8', sub: 'TUV' },
    { digit: '9', sub: 'WXYZ' },
  ],
];

export function PinLockOverlay({ user, onUnlocked, onLogout }: PinLockOverlayProps) {
  const [pin, setPin] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);

  const triggerHaptic = (ms = 8) => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch {
      // ignore unsupported browsers
    }
  };

  const verifyPin = useCallback(
    async (candidate: string) => {
      if (verifying || candidate.length < 4) return;
      setVerifying(true);
      setError(null);
      try {
        await apiFetch('/api/auth/pin/verify', {
          method: 'POST',
          body: JSON.stringify({ pin: candidate }),
        });
        triggerHaptic(14);
        onUnlocked();
      } catch (err) {
        triggerHaptic(30);
        setError(err instanceof Error ? err.message : 'PIN incorreto.');
        setPin('');
        setShakeKey((k) => k + 1);
      } finally {
        setVerifying(false);
      }
    },
    [onUnlocked, verifying]
  );

  const appendDigit = useCallback(
    (digit: string) => {
      if (verifying) return;
      triggerHaptic(6);
      setError(null);
      setPin((prev) => {
        if (prev.length >= 6) return prev;
        const next = `${prev}${digit}`;
        if (next.length === 6) {
          window.setTimeout(() => void verifyPin(next), 60);
        }
        return next;
      });
    },
    [verifyPin, verifying]
  );

  const removeLastDigit = useCallback(() => {
    if (verifying) return;
    triggerHaptic(5);
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [verifying]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        removeLastDigit();
      } else if (e.key === 'Enter' && pin.length >= 4) {
        void verifyPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appendDigit, pin, removeLastDigit, verifyPin]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Bloqueio por PIN do INCONCHAT"
      className="fixed inset-0 z-[100] overflow-y-auto bg-black/95 text-white backdrop-blur-2xl select-none"
    >
      <div className="pt-safe pb-safe flex min-h-full w-full flex-col items-center justify-center px-6 py-8">
        <div className="mx-auto flex w-full max-w-[300px] flex-col items-center text-center">
          <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.08] shadow-inner">
            <Lock className="h-5 w-5 text-white" />
          </div>
          <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
          <h2 className="mt-3 font-display text-xl font-bold tracking-tight">{user.displayName}</h2>
          <p className="mt-1 text-xs text-[#98989F]">Digite seu PIN de acesso do INCONCHAT</p>

          {/* PIN Dot Indicators */}
          <motion.div
            key={shakeKey}
            animate={shakeKey > 0 ? { x: [-8, 8, -6, 6, -3, 3, 0] } : {}}
            transition={{ duration: 0.32 }}
            aria-label={`${pin.length} dígitos digitados`}
            className="mt-5 flex items-center justify-center gap-3.5"
          >
            {[0, 1, 2, 3, 4, 5].map((idx) => {
              const filled = idx < pin.length;
              const visibleSlot = idx < 4 || pin.length > idx;
              if (!visibleSlot && idx >= 4) {
                return (
                  <span
                    key={idx}
                    className="h-3 w-3 rounded-full border border-white/15 bg-transparent opacity-40"
                  />
                );
              }
              return (
                <span
                  key={idx}
                  className={`h-3.5 w-3.5 rounded-full border transition-all duration-150 ${
                    filled
                      ? 'scale-110 border-white bg-white shadow-[0_0_8px_rgba(255,255,255,0.45)]'
                      : 'border-white/35 bg-transparent'
                  }`}
                />
              );
            })}
          </motion.div>

          <div className="mt-2.5 flex min-h-[20px] items-center justify-center" role="status" aria-live="polite">
            {error ? (
              <p className="text-xs font-semibold text-[#FF6961]">{error}</p>
            ) : verifying ? (
              <p className="text-xs text-[#98989F]">Verificando PIN...</p>
            ) : pin.length >= 4 && pin.length < 6 ? (
              <p className="text-[11px] text-[#30D158]">Toque no botão verde para confirmar</p>
            ) : null}
          </div>

          {/* iOS Translucent Keypad */}
          <div className="mt-4 w-full max-w-[264px] space-y-3.5">
            {KEYPAD_ROWS.map((row, rowIdx) => (
              <div key={rowIdx} className="grid grid-cols-3 place-items-center gap-x-5">
                {row.map((item) => (
                  <button
                    key={item.digit}
                    type="button"
                    disabled={verifying}
                    onClick={() => appendDigit(item.digit)}
                    aria-label={`Dígito ${item.digit}`}
                    className="flex h-[74px] w-[74px] flex-col items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.11] text-center text-white backdrop-blur-xl transition-all hover:bg-white/[0.18] active:scale-92 active:bg-white/[0.28] disabled:opacity-40"
                  >
                    <span className="block w-full text-center font-sans text-[28px] font-normal leading-none tabular-nums">
                      {item.digit}
                    </span>
                    {item.sub && (
                      <span className="mt-1 block w-full pl-[0.14em] text-center text-[9px] font-semibold leading-none tracking-[0.14em] text-white/60">
                        {item.sub}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}

            <div className="grid grid-cols-3 place-items-center gap-x-5">
              {pin.length >= 4 ? (
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void verifyPin(pin)}
                  aria-label="Confirmar PIN"
                  className="flex h-[74px] w-[74px] flex-col items-center justify-center gap-0.5 rounded-full bg-[#34C759] text-center text-white shadow-lg transition-transform active:scale-92 disabled:opacity-40"
                >
                  <Check className="h-5 w-5" strokeWidth={2.5} />
                  <span className="pl-[0.08em] text-[9px] font-semibold uppercase leading-none tracking-[0.08em]">
                    OK
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Sair da conta"
                  className="flex h-[74px] w-[74px] flex-col items-center justify-center gap-1 rounded-full text-center text-xs text-[#98989F] transition-colors hover:text-white"
                >
                  <LogOut className="h-4 w-4" />
                  <span className="text-[10px] leading-none">Sair</span>
                </button>
              )}

              <button
                type="button"
                disabled={verifying}
                onClick={() => appendDigit('0')}
                aria-label="Dígito 0"
                className="flex h-[74px] w-[74px] items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.11] text-center font-sans text-[28px] font-normal leading-none tabular-nums text-white backdrop-blur-xl transition-all hover:bg-white/[0.18] active:scale-92 active:bg-white/[0.28] disabled:opacity-40"
              >
                0
              </button>

              <button
                type="button"
                disabled={verifying || pin.length === 0}
                onClick={removeLastDigit}
                aria-label="Apagar dígito"
                className="flex h-[74px] w-[74px] items-center justify-center rounded-full text-white/80 transition-transform hover:bg-white/10 active:scale-92 disabled:opacity-25"
              >
                <Delete className="h-6 w-6" />
              </button>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-center gap-1.5 text-center text-[11px] text-[#8E8E93]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#30D158]" />
            <span>Proteção local · PIN de 4 a 6 dígitos</span>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
