import { useState } from 'react';
import { ArrowLeft, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video } from 'lucide-react';
import { formatCallDuration, formatConversationDate } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { AppLanguage, CallRecord, ContactItem, UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';

interface CallsTabProps {
  calls: CallRecord[];
  contacts: ContactItem[];
  language?: AppLanguage;
  onStartCall: (peer: UserProfile, type: 'audio' | 'video') => void;
  onBack?: () => void;
}

export function CallsTab({ calls, contacts, language = 'pt-BR', onStartCall, onBack }: CallsTabProps) {
  const [filter, setFilter] = useState<'all' | 'missed'>('all');
  const labels = t(language);

  const visibleCalls = filter === 'missed' ? calls.filter((c) => c.status === 'missed') : calls;

  return (
    <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.08] bg-white/85 px-4 pb-3 pt-4 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-black/85">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Voltar para conversas"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white"
              >
                <ArrowLeft className="h-4.5 w-4.5" />
              </button>
            )}
            <h1 className="font-display text-2xl font-bold tracking-tight">{labels.callsTitle}</h1>
          </div>
          <div className="grid grid-cols-2 rounded-xl bg-black/5 p-1 dark:bg-[#1C1C1E]">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors ${
                filter === 'all' ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white' : 'text-[#8E8E93]'
              }`}
            >
              Todas
            </button>
            <button
              type="button"
              onClick={() => setFilter('missed')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors ${
                filter === 'missed' ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white' : 'text-[#8E8E93]'
              }`}
            >
              Perdidas
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 pb-28 pt-4 lg:pb-6">
        {contacts.length > 0 && (
          <section className="mb-6">
            <h2 className="mb-2.5 px-1 text-xs font-medium text-[#8E8E93]">Ligar para contato</h2>
            <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
              {contacts.map((c) => (
                <div
                  key={c.user.id}
                  className="flex w-36 shrink-0 flex-col items-center rounded-2xl border border-black/5 bg-white p-3 text-center dark:border-white/[0.06] dark:bg-[#1C1C1E]"
                >
                  <Avatar src={c.user.avatarUrl} name={c.user.displayName} size="md" isOnline={c.user.isOnline} />
                  <p className="mt-2 w-full truncate text-xs font-semibold">{c.user.displayName}</p>
                  <div className="mt-2.5 flex w-full gap-1.5">
                    <button
                      type="button"
                      onClick={() => onStartCall(c.user, 'audio')}
                      aria-label={`Ligar em voz para ${c.user.displayName}`}
                      className="flex min-h-[36px] flex-1 items-center justify-center rounded-xl bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:text-white"
                    >
                      <Phone className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(c.user, 'video')}
                      aria-label={`Ligar em vídeo para ${c.user.displayName}`}
                      className="flex min-h-[36px] flex-1 items-center justify-center rounded-xl bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:text-white"
                    >
                      <Video className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-2.5 px-1 text-xs font-medium text-[#8E8E93]">Histórico recente</h2>
          {visibleCalls.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]">
                <Phone className="h-5 w-5 text-[#8E8E93]" />
              </div>
              <p className="text-[15px] font-semibold">Nenhuma chamada registrada</p>
              <p className="mt-1 max-w-xs text-xs text-[#8E8E93]">
                Inicie uma chamada de voz ou vídeo com seus contatos conectados.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/[0.08] overflow-hidden border-t border-b border-black/[0.08] dark:divide-white/[0.08] dark:border-white/[0.08]">
              {visibleCalls.map((call) => {
                const isMissed = call.status === 'missed' || call.status === 'declined';
                return (
                  <div key={call.id} className="flex min-h-[68px] items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <Avatar src={call.peer.avatarUrl} name={call.peer.displayName} size="md" isOnline={call.peer.isOnline} />
                      <div className="min-w-0">
                        <p className={`truncate text-sm font-semibold ${isMissed ? 'text-[#FF453A]' : ''}`}>
                          {call.peer.displayName}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#8E8E93]">
                          {isMissed ? (
                            <PhoneMissed className="h-3.5 w-3.5 text-[#FF453A]" />
                          ) : call.direction === 'incoming' ? (
                            <PhoneIncoming className="h-3.5 w-3.5 text-black dark:text-white" />
                          ) : (
                            <PhoneOutgoing className="h-3.5 w-3.5 text-[#8E8E93]" />
                          )}
                          <span>{call.type === 'video' ? 'Vídeo' : 'Voz'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {call.durationSeconds > 0
                              ? formatCallDuration(call.durationSeconds)
                              : call.status === 'missed'
                                ? 'Perdida'
                                : call.status === 'declined'
                                  ? 'Recusada'
                                  : 'Encerrada'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono-tabular text-xs text-[#8E8E93]">
                        {formatConversationDate(call.startedAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onStartCall(call.peer, call.type)}
                        aria-label={`Retornar chamada para ${call.peer.displayName}`}
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white"
                      >
                        {call.type === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
