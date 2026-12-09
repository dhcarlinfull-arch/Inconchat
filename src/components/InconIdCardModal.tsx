import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Info, QrCode, ScanLine, Share2, X } from 'lucide-react';
import type { UserProfile } from '../types.ts';
import { AboutInconIdModal } from './AboutInconIdModal.tsx';
import { Avatar } from './Avatar.tsx';
import { QrScannerModal } from './QrScannerModal.tsx';

interface InconIdCardModalProps {
  user: UserProfile;
  onClose: () => void;
  onOpenUserProfile?: (userId: string) => void;
}

export function InconIdCardModal({ user, onClose, onOpenUserProfile }: InconIdCardModalProps) {
  const [copied, setCopied] = useState(false);
  const [sharedNotice, setSharedNotice] = useState<string | null>(null);
  const [qrSvgMarkup, setQrSvgMarkup] = useState<string>('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  const profileShareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?inconid=${encodeURIComponent(user.inconId)}`
      : `INCONCHAT:${user.inconId}`;

  useEffect(() => {
    let active = true;
    QRCode.toString(profileShareUrl, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    })
      .then((svg) => {
        if (active) setQrSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setQrSvgMarkup('');
      });
    return () => {
      active = false;
    };
  }, [profileShareUrl]);

  const shareText = user.username
    ? `Conecte-se comigo no INCONCHAT: ${user.displayName} (@${user.username}) · INCONID ${user.inconId}\n${profileShareUrl}`
    : `Conecte-se comigo no INCONCHAT: ${user.displayName} · INCONID ${user.inconId}\n${profileShareUrl}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(user.inconId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Meu INCONID no INCONCHAT',
          text: shareText,
          url: profileShareUrl,
        });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareText);
      setSharedNotice('Link e INCONID copiados para a área de transferência');
      window.setTimeout(() => setSharedNotice(null), 2200);
    } catch {
      // ignore
    }
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      >
        <motion.div
          initial={{ y: 36, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 24, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          onClick={(e) => e.stopPropagation()}
          className="pb-safe w-full max-w-sm overflow-hidden rounded-t-3xl border border-black/10 bg-[#F2F2F7] p-5 text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
        >
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4" />
              <h2 className="font-display text-base font-bold">QR Code & INCONID</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar cartão"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-col items-center rounded-3xl border border-black/5 bg-white p-6 text-center shadow-sm dark:border-white/[0.08] dark:bg-[#1C1C1E]">
            <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
            <h3 className="mt-3 font-display text-lg font-bold">{user.displayName}</h3>
            <p className="mt-0.5 text-xs text-[#8E8E93]">
              {user.username ? `@${user.username} · ` : ''}
              <span className="font-mono-tabular font-semibold text-black dark:text-white">{user.inconId}</span>
            </p>

            {/* Real Scannable ISO QR Code */}
            <div className="mt-5 overflow-hidden rounded-2xl border border-black/10 bg-white p-3 dark:border-white/15">
              {qrSvgMarkup ? (
                <div
                  className="h-44 w-44 [&>svg]:h-full [&>svg]:w-full"
                  role="img"
                  aria-label={`QR Code oficial do INCONID ${user.inconId}`}
                  dangerouslySetInnerHTML={{ __html: qrSvgMarkup }}
                />
              ) : (
                <div className="flex h-44 w-44 items-center justify-center text-xs text-[#8E8E93]">
                  Gerando QR...
                </div>
              )}
            </div>

            <p className="mt-3 max-w-[250px] text-[11px] leading-relaxed text-[#8E8E93]">
              Ao mirar com a câmera de outro dispositivo ou pelo scanner abaixo, o perfil INCONCHAT é aberto na hora.
            </p>
          </div>

          {sharedNotice && (
            <p className="mt-3 text-center text-xs font-medium text-black dark:text-white">{sharedNotice}</p>
          )}

          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border border-black/10 bg-white text-xs font-semibold text-black hover:bg-black/5 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              <span>{copied ? 'Copiado' : 'Copiar INCONID'}</span>
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-2xl bg-black text-xs font-semibold text-white hover:opacity-90 dark:bg-white dark:text-black"
            >
              <Share2 className="h-4 w-4" />
              <span>Compartilhar</span>
            </button>
          </div>

          {onOpenUserProfile && (
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="mt-2.5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-black/10 bg-white text-xs font-semibold text-black hover:bg-black/5 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
            >
              <ScanLine className="h-4 w-4" />
              <span>Escanear QR Code de contato</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-black/[0.04] text-xs font-semibold text-[#636366] hover:bg-black/[0.07] dark:bg-[#1C1C1E]/80 dark:text-[#AEAEB2] dark:hover:bg-[#2C2C2E]"
          >
            <Info className="h-4 w-4" />
            <span>Sobre o INCONID</span>
          </button>
        </motion.div>
      </motion.div>

      {scannerOpen && onOpenUserProfile && (
        <QrScannerModal
          currentUserId={user.id}
          onResolvedUser={(userId) => {
            setScannerOpen(false);
            onClose();
            onOpenUserProfile(userId);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}

      <AnimatePresence>
        {aboutOpen && (
          <AboutInconIdModal
            inconId={user.inconId}
            onClose={() => setAboutOpen(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}
