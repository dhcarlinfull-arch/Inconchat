import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Clock,
  Flag,
  Loader2,
  MessageCircle,
  Phone,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatLastSeen } from '../lib/format.ts';
import { isVideoMedia, useAuthorizedMediaUrl } from '../lib/media.ts';
import type { UserProfile } from '../types.ts';
import { AnimatedProfileBanner } from './AnimatedProfileBanner.tsx';
import { Avatar } from './Avatar.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

interface UserProfileModalProps {
  userId: string;
  currentUserId: string;
  onClose: () => void;
  onStartChat: (userId: string) => void;
  onStartCall: (peer: UserProfile, type: 'audio' | 'video') => void;
  onChanged: () => void;
}

interface ProfileResponse {
  user: UserProfile;
  isContact: boolean;
  isBlocked: boolean;
  requestStatus: 'none' | 'sent' | 'received';
  requestId: string | null;
}

export function UserProfileModal({
  userId,
  currentUserId,
  onClose,
  onStartChat,
  onStartCall,
  onChanged,
}: UserProfileModalProps) {
  const [data, setData] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Spam ou abuso');
  const [reportDetails, setReportDetails] = useState('');
  const { resolvedUrl: resolvedAvatarUrl, mimeType: avatarMimeType } = useAuthorizedMediaUrl(data?.user.avatarUrl);
  const { resolvedUrl: resolvedBannerUrl, mimeType: bannerMimeType } = useAuthorizedMediaUrl(data?.user.bannerUrl || null);
  const isAvatarVideo = isVideoMedia(data?.user.avatarUrl, avatarMimeType);
  const isBannerVideo = isVideoMedia(data?.user.bannerUrl || null, bannerMimeType);
  const isBannerGif = Boolean(
    bannerMimeType === 'image/gif' || (data?.user.bannerUrl && /\.gif(\?|$)/i.test(data.user.bannerUrl))
  );

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ProfileResponse>(`/api/users/${encodeURIComponent(userId)}/profile`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar este perfil.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleAddContact = async () => {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/contacts/request', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: data.user.id }),
      });
      setFeedback('Solicitação de contato enviada.');
      await loadProfile();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar solicitação.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRequest = async () => {
    if (!data?.requestId) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/contacts/requests/${data.requestId}`, { method: 'DELETE' });
      setFeedback('Solicitação cancelada.');
      await loadProfile();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cancelar solicitação.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptRequest = async () => {
    if (!data?.requestId) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/contacts/requests/${data.requestId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action: 'accept' }),
      });
      setFeedback('Contato adicionado.');
      await loadProfile();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao aceitar solicitação.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveContact = async () => {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/contacts/${data.user.id}`, { method: 'DELETE' });
      setFeedback('Contato removido.');
      await loadProfile();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover contato.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      if (data.isBlocked) {
        await apiFetch(`/api/blocks/${data.user.id}`, { method: 'DELETE' });
        setFeedback('Usuário desbloqueado.');
      } else {
        await apiFetch('/api/blocks', {
          method: 'POST',
          body: JSON.stringify({ targetUserId: data.user.id }),
        });
        setFeedback('Usuário bloqueado.');
      }
      await loadProfile();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar bloqueio.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReport = async () => {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: data.user.id,
          reason: reportReason,
          details: reportDetails,
        }),
      });
      setReportOpen(false);
      setReportDetails('');
      setFeedback('Denúncia registrada com segurança.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar denúncia.');
    } finally {
      setBusy(false);
    }
  };

  const isSelf = data?.user.id === currentUserId;

  return (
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
        className="pb-safe w-full max-w-md overflow-hidden rounded-t-3xl border border-black/10 bg-[#F2F2F7] p-5 text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">Perfil do contato</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar perfil"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-14">
            <Loader2 className="h-6 w-6 animate-spin text-[#8E8E93]" />
          </div>
        ) : error && !data ? (
          <div className="rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 p-5 text-center text-xs text-[#FF6961]">
            {error}
          </div>
        ) : data ? (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-2xl border border-black/5 bg-white text-center dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {resolvedBannerUrl ? (
                <AnimatedProfileBanner
                  src={resolvedBannerUrl}
                  isVideo={isBannerVideo}
                  isGif={isBannerGif}
                  alt="Banner"
                  className="h-28"
                />
              ) : (
                <AnimatedProfileBanner
                  src={null}
                  className="h-16"
                  showDefaultAnimated
                />
              )}

              <div className="-mt-10 flex flex-col items-center px-5 pb-5">
              {data.user.avatarUrl ? (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label="Ampliar foto do perfil"
                  className="rounded-full border-4 border-white bg-white transition-transform active:scale-95 dark:border-[#1C1C1E] dark:bg-[#1C1C1E]"
                >
                  <Avatar src={data.user.avatarUrl} name={data.user.displayName} size="xl" isOnline={data.user.isOnline} />
                </button>
              ) : (
                <div className="rounded-full border-4 border-white bg-white dark:border-[#1C1C1E] dark:bg-[#1C1C1E]">
                  <Avatar src={null} name={data.user.displayName} size="xl" isOnline={data.user.isOnline} />
                </div>
              )}

              <h3 className="mt-3 font-display text-xl font-bold">{data.user.displayName}</h3>
              <p className="mt-0.5 text-xs text-[#8E8E93]">
                {data.user.username ? `@${data.user.username} · ` : ''}
                <span className="font-mono-tabular">{data.user.inconId}</span>
              </p>
              <p className="mt-1 text-xs font-medium text-[#8E8E93]">
                {formatLastSeen(data.user.isOnline, data.user.lastSeenAt)}
              </p>

              {(data.user.statusEmoji || data.user.statusText) && (
                <p className="mt-2.5 flex items-center justify-center gap-1.5 text-xs font-medium text-black dark:text-white">
                  {data.user.statusEmoji && <IosEmoji char={data.user.statusEmoji} size={15} />}
                  {data.user.statusText && <IosEmojiText text={data.user.statusText} />}
                </p>
              )}

              {data.user.bio && (
                <p className="mt-2 max-w-xs text-xs leading-relaxed text-[#8E8E93]">{data.user.bio}</p>
              )}
              </div>
            </div>

            {feedback && (
              <div className="rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-center text-xs font-medium dark:border-white/10 dark:bg-[#1C1C1E]">
                {feedback}
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-3.5 py-2.5 text-center text-xs text-[#FF6961]">
                {error}
              </div>
            )}

            {!isSelf && (
              <>
                {!data.isBlocked && (
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onStartChat(data.user.id);
                        onClose();
                      }}
                      className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-2xl border border-black/5 bg-white text-xs font-medium hover:bg-black/5 dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span>Mensagem</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onStartCall(data.user, 'audio');
                        onClose();
                      }}
                      className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-2xl border border-black/5 bg-white text-xs font-medium hover:bg-black/5 dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
                    >
                      <Phone className="h-4 w-4" />
                      <span>Voz</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onStartCall(data.user, 'video');
                        onClose();
                      }}
                      className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-2xl border border-black/5 bg-white text-xs font-medium hover:bg-black/5 dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
                    >
                      <Video className="h-4 w-4" />
                      <span>Vídeo</span>
                    </button>
                  </div>
                )}

                <div className="space-y-2">
                  {data.isContact ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRemoveContact}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-black/10 bg-white text-xs font-semibold text-black hover:bg-black/5 disabled:opacity-50 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white"
                    >
                      <UserMinus className="h-4 w-4" />
                      <span>Remover dos contatos</span>
                    </button>
                  ) : data.requestStatus === 'sent' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCancelRequest}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-black/10 bg-white text-xs font-semibold text-black hover:bg-black/5 disabled:opacity-50 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white"
                    >
                      <Clock className="h-4 w-4 text-[#8E8E93]" />
                      <span>Cancelar solicitação enviada</span>
                    </button>
                  ) : data.requestStatus === 'received' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleAcceptRequest}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-black text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
                    >
                      <Check className="h-4 w-4" />
                      <span>Aceitar solicitação de contato</span>
                    </button>
                  ) : !data.isBlocked ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleAddContact}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-black text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>Adicionar aos contatos</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleToggleBlock}
                    className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border text-xs font-semibold disabled:opacity-50 ${
                      data.isBlocked
                        ? 'border-black/10 bg-white text-black dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white'
                        : 'border-[#FF453A]/30 bg-[#FF453A]/10 text-[#FF6961]'
                    }`}
                  >
                    {data.isBlocked ? (
                      <>
                        <ShieldCheck className="h-4 w-4" />
                        <span>Desbloquear usuário</span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="h-4 w-4" />
                        <span>Bloquear usuário</span>
                      </>
                    )}
                  </button>

                  {!reportOpen ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setReportOpen(true)}
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-black/10 bg-white text-xs font-semibold text-[#FF453A] hover:bg-black/5 dark:border-white/[0.08] dark:bg-[#1C1C1E]"
                    >
                      <Flag className="h-4 w-4" />
                      <span>Denunciar usuário</span>
                    </button>
                  ) : (
                    <div className="space-y-2.5 rounded-2xl border border-black/10 bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#1C1C1E]">
                      <p className="text-xs font-semibold">Denunciar {data.user.displayName}</p>
                      <select
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value)}
                        className="min-h-[40px] w-full rounded-xl bg-[#F2F2F7] px-3 text-xs focus:outline-none dark:bg-[#2C2C2E]"
                      >
                        <option value="Spam ou abuso">Spam ou abuso</option>
                        <option value="Assédio ou ameaça">Assédio ou ameaça</option>
                        <option value="Falsidade ideológica">Falsidade ideológica</option>
                        <option value="Conteúdo impróprio">Conteúdo impróprio</option>
                      </select>
                      <textarea
                        rows={2}
                        value={reportDetails}
                        onChange={(e) => setReportDetails(e.target.value)}
                        placeholder="Detalhes adicionais (opcional)..."
                        className="w-full resize-none rounded-xl bg-[#F2F2F7] p-2.5 text-xs focus:outline-none dark:bg-[#2C2C2E]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setReportOpen(false)}
                          className="min-h-[40px] flex-1 rounded-xl bg-[#F2F2F7] text-xs font-semibold dark:bg-[#2C2C2E]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleSubmitReport}
                          className="min-h-[40px] flex-1 rounded-xl bg-[#FF453A] text-xs font-semibold text-white disabled:opacity-50"
                        >
                          Enviar denúncia
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        ) : null}
      </motion.div>

      <AnimatePresence>
        {lightboxOpen && resolvedAvatarUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(false);
            }}
            className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/95 p-6 text-white"
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="Fechar foto"
              className="absolute right-5 top-5 flex h-10 w-10 items-center justify-center rounded-full bg-white/15"
            >
              <X className="h-5 w-5" />
            </button>
            {isAvatarVideo ? (
              <video
                src={resolvedAvatarUrl}
                autoPlay
                loop
                muted
                playsInline
                controls
                onClick={(e) => e.stopPropagation()}
                className="max-h-[75vh] max-w-[90vw] rounded-3xl object-contain"
              />
            ) : (
              <img
                src={resolvedAvatarUrl}
                alt={data?.user.displayName || 'Foto de perfil'}
                onClick={(e) => e.stopPropagation()}
                className="max-h-[75vh] max-w-[90vw] rounded-3xl object-contain"
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
