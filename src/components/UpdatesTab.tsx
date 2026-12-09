import { useState } from 'react';
import {
  BellOff,
  BellRing,
  Camera,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Eye,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatTime } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { AppLanguage, StoryGroup, UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { StoryComposerModal } from './StoryComposerModal.tsx';

interface UpdatesTabProps {
  currentUser: UserProfile;
  language: AppLanguage;
  storyGroups: StoryGroup[];
  onRefresh: () => void;
  onOpenStoryGroup: (groupIndex: number) => void;
}

export function UpdatesTab({
  currentUser,
  language,
  storyGroups,
  onRefresh,
  onOpenStoryGroup,
}: UpdatesTabProps) {
  const [composerMode, setComposerMode] = useState<'text' | 'camera' | null>(null);
  const [manageMyStories, setManageMyStories] = useState(false);
  const [showMuted, setShowMuted] = useState(false);

  const labels = t(language);
  const myIndex = storyGroups.findIndex((g) => g.user.id === currentUser.id);
  const myGroup = myIndex >= 0 ? storyGroups[myIndex] : null;

  const others = storyGroups
    .map((g, index) => ({ group: g, index }))
    .filter(({ group }) => group.user.id !== currentUser.id);

  const unseen = others.filter(({ group }) => !group.isMuted && group.hasUnseen);
  const seen = others.filter(({ group }) => !group.isMuted && !group.hasUnseen);
  const muted = others.filter(({ group }) => group.isMuted);

  const handleDeleteMyStory = async (storyId: string) => {
    try {
      await apiFetch(`/api/stories/${storyId}`, { method: 'DELETE' });
      onRefresh();
    } catch {
      // ignore
    }
  };

  const handleUnmute = async (userId: string) => {
    try {
      await apiFetch(`/api/stories/mute/${userId}`, { method: 'DELETE' });
      onRefresh();
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      {/* Frosted iOS Top Header */}
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.08] bg-white/85 px-4 pb-3 pt-3 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-black/85">
        <div className="flex items-center justify-between">
          {myGroup ? (
            <button
              type="button"
              onClick={() => setManageMyStories(true)}
              aria-label="Gerenciar meus stories"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black transition-colors hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
            >
              <MoreHorizontal className="h-4.5 w-4.5" />
            </button>
          ) : (
            <span className="h-9 w-9" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={() => setComposerMode('camera')}
            aria-label="Adicionar atualização"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-transform active:scale-95 dark:bg-white dark:text-black"
          >
            <Plus className="h-5 w-5" strokeWidth={2.25} />
          </button>
        </div>

        <h1 className="font-display mt-2 text-[26px] font-bold leading-tight tracking-tight">
          {labels.updatesTitle}
        </h1>
      </header>

      <div className="flex-1 overflow-y-auto pb-28 pt-4 lg:pb-6">
        {/* Status Section Header with Camera + Pencil icons matching screenshot */}
        <section aria-label={labels.myStatus} className="mb-6 px-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-lg font-bold tracking-tight">Status</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setComposerMode('camera')}
                aria-label="Status com câmera"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
              >
                <Camera className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setComposerMode('text')}
                aria-label="Status de texto"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
              >
                <Pencil className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-[#F2F2F7] p-3 dark:bg-[#1C1C1E]">
            <button
              type="button"
              onClick={() => (myGroup ? onOpenStoryGroup(myIndex) : setComposerMode('camera'))}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <div className="relative">
                <Avatar
                  src={currentUser.avatarUrl}
                  name={currentUser.displayName}
                  size="md"
                  ringColor={myGroup ? 'green' : 'none'}
                />
                {!myGroup && (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#F2F2F7] bg-black text-white dark:border-[#1C1C1E] dark:bg-white dark:text-black">
                    <Plus className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold">{labels.myStatus}</p>
                <p className="truncate text-xs text-[#8E8E93]">
                  {myGroup
                    ? `${myGroup.stories.length} ${myGroup.stories.length === 1 ? 'atualização' : 'atualizações'} · ${formatTime(myGroup.latestAt)}`
                    : 'Desaparece após 24 horas'}
                </p>
              </div>
            </button>

            {myGroup && (
              <button
                type="button"
                onClick={() => setManageMyStories(true)}
                aria-label="Gerenciar meus stories"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8E8E93] hover:bg-black/5 hover:text-black dark:hover:bg-white/10 dark:hover:text-white"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            )}
          </div>
        </section>

        {/* Atualizações recentes (não visualizadas) — Edge-to-edge hairline list */}
        {unseen.length > 0 && (
          <section className="mb-5">
            <h2 className="mb-1 px-4 text-xs font-semibold text-[#8E8E93]">{labels.recentUpdates}</h2>
            <div>
              {unseen.map(({ group, index }) => (
                <button
                  key={group.user.id}
                  type="button"
                  onClick={() => onOpenStoryGroup(index)}
                  className="flex min-h-[60px] w-full items-center gap-3.5 pl-4 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-[#101010]"
                >
                  <Avatar src={group.user.avatarUrl} name={group.user.displayName} size="md" ringColor="green" />
                  <div className="flex min-h-[60px] min-w-0 flex-1 flex-col justify-center border-b border-black/[0.08] pr-4 dark:border-white/[0.08]">
                    <p className="truncate text-[15px] font-semibold">{group.user.displayName}</p>
                    <p className="mt-0.5 text-xs text-[#8E8E93]">
                      {group.stories.length} atualização · {formatTime(group.latestAt)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Atualizações visualizadas */}
        {seen.length > 0 && (
          <section className="mb-5">
            <h2 className="mb-1 px-4 text-xs font-semibold text-[#8E8E93]">{labels.viewedUpdates}</h2>
            <div>
              {seen.map(({ group, index }) => (
                <button
                  key={group.user.id}
                  type="button"
                  onClick={() => onOpenStoryGroup(index)}
                  className="flex min-h-[60px] w-full items-center gap-3.5 pl-4 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-[#101010]"
                >
                  <Avatar src={group.user.avatarUrl} name={group.user.displayName} size="md" ringColor="muted" />
                  <div className="flex min-h-[60px] min-w-0 flex-1 flex-col justify-center border-b border-black/[0.08] pr-4 dark:border-white/[0.08]">
                    <p className="truncate text-[15px] font-medium opacity-85">{group.user.displayName}</p>
                    <p className="mt-0.5 text-xs text-[#8E8E93]">
                      {group.stories.length} atualização · {formatTime(group.latestAt)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Atualizações silenciadas */}
        {muted.length > 0 && (
          <section className="mb-5">
            <button
              type="button"
              onClick={() => setShowMuted((s) => !s)}
              className="mb-1 flex w-full items-center justify-between px-4 py-1 text-xs font-semibold text-[#8E8E93]"
            >
              <span className="flex items-center gap-1.5">
                <BellOff className="h-3.5 w-3.5" />
                <span>{labels.mutedUpdates} ({muted.length})</span>
              </span>
              {showMuted ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>

            {showMuted && (
              <div>
                {muted.map(({ group, index }) => (
                  <div key={group.user.id} className="flex min-h-[64px] items-center justify-between pl-4">
                    <button
                      type="button"
                      onClick={() => onOpenStoryGroup(index)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left opacity-70"
                    >
                      <Avatar src={group.user.avatarUrl} name={group.user.displayName} size="sm" />
                      <div className="min-w-0 flex-1 border-b border-black/[0.08] py-3 pr-2 dark:border-white/[0.08]">
                        <p className="truncate text-sm font-medium">{group.user.displayName}</p>
                        <p className="text-xs text-[#8E8E93]">{formatTime(group.latestAt)}</p>
                      </div>
                    </button>
                    <div className="flex items-center border-b border-black/[0.08] py-3 pr-4 dark:border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => handleUnmute(group.user.id)}
                        className="flex items-center gap-1 rounded-full bg-[#F2F2F7] px-3 py-1.5 text-xs font-medium text-black dark:bg-[#1C1C1E] dark:text-white"
                      >
                        <BellRing className="h-3.5 w-3.5" />
                        <span>Reativar</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Borderless clean empty state directly on solid canvas */}
        {unseen.length === 0 && seen.length === 0 && muted.length === 0 && !myGroup && (
          <div className="flex flex-col items-center justify-center px-8 py-14 text-center">
            <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]">
              <CircleDashed className="h-5 w-5 text-[#8E8E93]" />
            </div>
            <p className="text-[15px] font-semibold">Nenhuma atualização recente</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8E8E93]">
              Publique fotos pela câmera ou atualizações de texto com validade de 24 horas.
            </p>
          </div>
        )}
      </div>

      {/* Composer */}
      {composerMode && (
        <StoryComposerModal
          initialMode={composerMode}
          onClose={() => setComposerMode(null)}
          onPublished={onRefresh}
        />
      )}

      {/* Gerenciar Meus Stories */}
      {manageMyStories && myGroup && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
          onClick={() => setManageMyStories(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl border border-black/10 bg-[#F2F2F7] p-5 pb-safe text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold">Meus stories ({myGroup.stories.length})</h3>
              <button
                type="button"
                onClick={() => setManageMyStories(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-80 space-y-2.5 overflow-y-auto">
              {myGroup.stories.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between rounded-2xl border border-black/5 bg-white px-3.5 py-3 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {st.textContent || (st.type === 'video' ? 'Vídeo' : 'Fotografia')}
                    </p>
                    <p className="mt-0.5 flex items-center gap-2 text-xs text-[#8E8E93]">
                      <span className="font-mono-tabular">{formatTime(st.createdAt)}</span>
                      <span>·</span>
                      <span className="flex items-center gap-1">
                        <Eye className="h-3 w-3" /> {st.viewCount}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteMyStory(st.id)}
                    aria-label="Excluir atualização"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FF453A]/15 text-[#FF6961]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
