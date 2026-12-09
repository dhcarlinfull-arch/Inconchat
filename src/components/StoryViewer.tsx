import { useEffect, useRef, useState } from 'react';
import { BellOff, BellRing, Eye, Pause, Play, Send, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatTime } from '../lib/format.ts';
import { useAuthorizedMediaUrl } from '../lib/media.ts';
import type { StoryGroup } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

interface StoryViewerProps {
  groups: StoryGroup[];
  initialGroupIndex: number;
  currentUserId: string;
  onClose: () => void;
  onChanged: () => void;
  onOpenChat: (conversationId: string) => void;
}

const STORY_DURATION_MS = 5000;
const QUICK_REACTIONS = ['❤️', '🔥', '👏', '🥹', '🫶'];

export function StoryViewer({
  groups,
  initialGroupIndex,
  currentUserId,
  onClose,
  onChanged,
  onOpenChat,
}: StoryViewerProps) {
  const [groupIndex, setGroupIndex] = useState(initialGroupIndex);
  const [storyIndex, setStoryIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [showViewers, setShowViewers] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const group = groups[groupIndex];
  const story = group?.stories[storyIndex];
  const { resolvedUrl: resolvedStoryMedia } = useAuthorizedMediaUrl(story?.mediaUrl);

  useEffect(() => {
    if (!story) return;
    if (story.userId !== currentUserId && !story.viewedByMe) {
      apiFetch(`/api/stories/${story.id}/view`, { method: 'POST' })
        .then(() => onChanged())
        .catch(() => {});
    }
  }, [story?.id, currentUserId]);

  const goNext = () => {
    if (!group) return;
    if (storyIndex + 1 < group.stories.length) {
      setStoryIndex((i) => i + 1);
      setProgress(0);
    } else if (groupIndex + 1 < groups.length) {
      setGroupIndex((g) => g + 1);
      setStoryIndex(0);
      setProgress(0);
    } else {
      onClose();
    }
  };

  const goPrev = () => {
    if (storyIndex > 0) {
      setStoryIndex((i) => i - 1);
      setProgress(0);
    } else if (groupIndex > 0) {
      const prevGroup = groups[groupIndex - 1];
      setGroupIndex((g) => g - 1);
      setStoryIndex(Math.max(0, prevGroup.stories.length - 1));
      setProgress(0);
    } else {
      setProgress(0);
    }
  };

  useEffect(() => {
    if (!story || paused || showViewers || replyText.length > 0) return;

    if (story.type === 'video') {
      const vid = videoRef.current;
      if (vid && vid.paused) vid.play().catch(() => {});
      return;
    }

    const stepMs = 50;
    const increment = (stepMs / STORY_DURATION_MS) * 100;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev + increment >= 100) {
          window.clearInterval(timer);
          goNext();
          return 100;
        }
        return prev + increment;
      });
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [story?.id, paused, showViewers, replyText, groupIndex, storyIndex]);

  useEffect(() => {
    if (story?.type !== 'video') return;
    const vid = videoRef.current;
    if (!vid) return;
    if (paused || showViewers || replyText.length > 0) {
      vid.pause();
    } else {
      vid.play().catch(() => {});
    }
  }, [paused, showViewers, replyText, story?.id]);

  if (!group || !story) return null;

  const isOwner = story.userId === currentUserId;

  const handleReact = async (emoji: string) => {
    try {
      await apiFetch<{ ok: boolean; conversationId?: string }>(`/api/stories/${story.id}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      setFeedback(`Reação ${emoji} enviada no chat com ${group.user.displayName}`);
      window.setTimeout(() => setFeedback(null), 2400);
      onChanged();
    } catch {
      // ignore
    }
  };

  const handleToggleMute = async () => {
    try {
      if (group.isMuted) {
        await apiFetch(`/api/stories/mute/${group.user.id}`, { method: 'DELETE' });
        setFeedback('Atualizações reativadas');
      } else {
        await apiFetch(`/api/stories/mute/${group.user.id}`, { method: 'POST' });
        setFeedback('Atualizações silenciadas');
      }
      window.setTimeout(() => setFeedback(null), 1800);
      onChanged();
    } catch {
      // ignore
    }
  };

  const handleSendReply = async () => {
    if (!replyText.trim()) return;
    setSendingReply(true);
    try {
      const res = await apiFetch<{ conversationId: string }>(`/api/stories/${story.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: replyText.trim() }),
      });
      setReplyText('');
      onClose();
      onOpenChat(res.conversationId);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao responder.');
    } finally {
      setSendingReply(false);
    }
  };

  const handleDelete = async () => {
    try {
      await apiFetch(`/api/stories/${story.id}`, { method: 'DELETE' });
      onChanged();
      if (group.stories.length <= 1) onClose();
      else goNext();
    } catch {
      // ignore
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="pt-safe px-3 pt-3">
        <div className="mx-auto flex max-w-lg gap-1.5">
          {group.stories.map((s, idx) => {
            const width = idx < storyIndex ? 100 : idx === storyIndex ? progress : 0;
            return (
              <div key={s.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/25">
                <div className="h-full bg-white transition-[width] duration-75" style={{ width: `${width}%` }} />
              </div>
            );
          })}
        </div>

        <div className="mx-auto mt-3 flex max-w-lg items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar src={group.user.avatarUrl} name={group.user.displayName} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{group.user.displayName}</p>
              <p className="text-xs text-white/70">
                {formatTime(story.createdAt)} · {story.privacy === 'public' ? 'Público' : 'Contatos'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {!isOwner && (
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={group.isMuted ? 'Reativar atualizações' : 'Silenciar contato'}
                className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 hover:bg-white/10"
              >
                {group.isMuted ? <BellRing className="h-4 w-4 text-[#20C878]" /> : <BellOff className="h-4 w-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Retomar' : 'Pausar'}
              className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 hover:bg-white/10"
            >
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={handleDelete}
                aria-label="Excluir story"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#FF6961] hover:bg-white/10"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar story"
              className="flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div
        className="relative mx-auto my-2 flex w-full max-w-lg flex-1 select-none items-center justify-center overflow-hidden rounded-2xl bg-[#101010]"
        onMouseDown={() => setPaused(true)}
        onMouseUp={() => setPaused(false)}
        onTouchStart={() => setPaused(true)}
        onTouchEnd={() => setPaused(false)}
      >
        {story.type === 'image' && resolvedStoryMedia && (
          <img
            src={resolvedStoryMedia}
            alt={story.textContent || 'Story'}
            referrerPolicy="no-referrer"
            style={{ filter: story.filterCss || undefined }}
            className="h-full w-full object-cover"
          />
        )}

        {story.type === 'video' && resolvedStoryMedia && (
          <video
            ref={videoRef}
            src={resolvedStoryMedia}
            playsInline
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration > 0) setProgress((v.currentTime / v.duration) * 100);
            }}
            onEnded={goNext}
            className="h-full w-full object-cover"
          />
        )}

        {story.type === 'text' && (
          <div
            className="flex h-full w-full items-center justify-center p-8 text-center"
            style={{ backgroundColor: story.bgColor || '#101010' }}
          >
            <p className="font-display text-2xl font-semibold leading-snug text-white text-balance">
              <IosEmojiText text={story.textContent || ''} />
            </p>
          </div>
        )}

        {/* Placed Overlays */}
        {(story.overlays || []).map((ov) => (
          <div
            key={ov.id}
            className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 ${
              ov.kind === 'emoji'
                ? 'drop-shadow-md'
                : 'rounded-xl bg-black/65 px-3 py-1.5 text-sm font-semibold text-white backdrop-blur-sm'
            }`}
            style={{ left: `${ov.x}%`, top: `${ov.y}%` }}
          >
            {ov.kind === 'emoji' ? (
              <IosEmoji char={ov.content} size={40} />
            ) : (
              <IosEmojiText text={ov.content} />
            )}
          </div>
        ))}

        {story.type !== 'text' && story.textContent && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-5 pb-6 pt-16">
            <p className="text-center text-sm font-medium text-white">
              <IosEmojiText text={story.textContent} />
            </p>
          </div>
        )}

        <button
          type="button"
          aria-label="Story anterior"
          onClick={(e) => {
            e.stopPropagation();
            goPrev();
          }}
          className="absolute inset-y-0 left-0 w-1/3 cursor-pointer"
        />
        <button
          type="button"
          aria-label="Próximo story"
          onClick={(e) => {
            e.stopPropagation();
            goNext();
          }}
          className="absolute inset-y-0 right-0 w-2/3 cursor-pointer"
        />

        {feedback && (
          <div className="absolute top-6 rounded-full bg-black/80 px-4 py-1.5 text-xs font-medium text-[#20C878] backdrop-blur-md">
            <IosEmojiText text={feedback} />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="pb-safe mx-auto w-full max-w-lg px-4 pb-4 pt-2">
        {isOwner ? (
          <button
            type="button"
            onClick={() => setShowViewers((v) => !v)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1C1E] px-4 py-2.5 text-sm font-medium text-white"
          >
            <Eye className="h-4 w-4 text-[#20C878]" />
            <span className="font-mono-tabular">{story.viewCount}</span>
            <span>visualizações</span>
          </button>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-center gap-2">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleReact(emoji)}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1C1C1E] transition-transform active:scale-90"
                >
                  <IosEmoji char={emoji} size={22} />
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendReply();
                }}
                placeholder={`Responder para ${group.user.displayName}...`}
                className="min-h-[44px] flex-1 rounded-full border border-white/[0.1] bg-[#1C1C1E] px-4 text-sm text-white placeholder-[#8E8E93] focus:border-[#20C878] focus:outline-none"
              />
              <button
                type="button"
                disabled={sendingReply || !replyText.trim()}
                onClick={handleSendReply}
                aria-label="Enviar resposta"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {showViewers && isOwner && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm" onClick={() => setShowViewers(false)}>
          <div
            className="w-full rounded-t-3xl border-t border-white/[0.08] bg-[#101010] p-5 pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#2C2C2E]" />
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold">Visualizado por ({story.viewCount})</h3>
              <button type="button" onClick={() => setShowViewers(false)} className="text-sm text-[#20C878]">
                Fechar
              </button>
            </div>
            <div className="max-h-64 space-y-3 overflow-y-auto">
              {(story.viewers || []).length === 0 ? (
                <p className="py-6 text-center text-sm text-[#8E8E93]">Nenhuma visualização ainda.</p>
              ) : (
                (story.viewers || []).map((v) => (
                  <div key={v.id} className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <Avatar src={v.avatarUrl} name={v.displayName} size="sm" />
                      <span className="text-sm font-medium">{v.displayName}</span>
                    </div>
                    <span className="font-mono-tabular text-xs text-[#8E8E93]">{formatTime(v.viewedAt)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
