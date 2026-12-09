import { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Fingerprint, QrCode, ShieldCheck, UserCheck, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo.tsx';

interface AboutInconIdModalProps {
  inconId?: string;
  imageUrl?: string;
  onClose: () => void;
}

export function AboutInconIdModal({
  inconId,
  imageUrl = '/assets/inconid-about.png',
  onClose,
}: AboutInconIdModalProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!inconId) return;
    try {
      await navigator.clipboard.writeText(inconId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <motion.div
        initial={{ y: 36, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 24, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
        onClick={(e) => e.stopPropagation()}
        className="pb-safe flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-black/10 bg-[#F2F2F7] text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Fingerprint className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
            <h2 className="font-display text-base font-bold">Sobre o INCONID</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Dedicated Visual Frame for Custom INCONID Image */}
          <div className="relative overflow-hidden rounded-2xl border border-black/10 bg-black text-white dark:border-white/10">
            {!imgFailed ? (
              <div className="relative h-48 w-full">
                <img
                  src={imageUrl}
                  alt="Identidade INCONID"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                <div className="absolute bottom-3 left-4 right-4">
                  <p className="font-display text-lg font-bold tracking-tight text-white">Identidade INCONID</p>
                  <p className="text-xs text-white/80">Sua chave única de conexão privada no INCONCHAT</p>
                </div>
              </div>
            ) : (
              <div className="flex h-48 flex-col justify-between bg-gradient-to-br from-[#141418] via-[#0B0B0F] to-[#1D2430] p-5">
                <div className="flex items-center justify-between">
                  <BrandLogo size="sm" />
                  <span className="font-mono-tabular text-xs font-semibold text-white/75">
                    {inconId || 'INC-XXXX-XX'}
                  </span>
                </div>
                <div>
                  <p className="font-display text-lg font-bold tracking-tight text-white">Identidade INCONID · INCONCHAT</p>
                  <p className="mt-1 text-xs leading-relaxed text-white/75">
                    Identificador criptográfico pessoal para conversar sem expor telefone ou e-mail. Dono: Rinzler.
                  </p>
                </div>
              </div>
            )}
          </div>

          {inconId && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-black/5 bg-white px-4 py-3 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[#8E8E93]">Seu INCONID pessoal</p>
                <p className="font-mono-tabular truncate text-sm font-bold">{inconId}</p>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-black px-3 text-xs font-semibold text-white dark:bg-white dark:text-black"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
          )}

          <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            <div className="flex items-start gap-3 p-4">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">Privacidade sem número de telefone</p>
                <p className="mt-0.5 text-xs leading-relaxed text-[#8E8E93]">
                  Compartilhe apenas seu código INCONID (INC-XXXX-XX) ou seu @usuário para se conectar sem revelar seu e-mail ou número pessoal.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-4">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#34C759]/12 text-[#18A862] dark:bg-[#34C759]/15 dark:text-[#34C759]">
                <QrCode className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">Verificação instantânea por QR Code</p>
                <p className="mt-0.5 text-xs leading-relaxed text-[#8E8E93]">
                  Cada INCONID possui um QR Code exclusivo que abre diretamente o seu perfil autenticado ao ser escaneado.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-4">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#5856D6]/12 text-[#5856D6] dark:bg-[#5E5CE6]/15 dark:text-[#5E5CE6]">
                <UserCheck className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">Controle de visibilidade</p>
                <p className="mt-0.5 text-xs leading-relaxed text-[#8E8E93]">
                  Mesmo com busca pública desativada em Privacidade, quem possui o seu INCONID exato ainda consegue localizar você quando permitido.
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] w-full rounded-2xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
          >
            Entendi
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
