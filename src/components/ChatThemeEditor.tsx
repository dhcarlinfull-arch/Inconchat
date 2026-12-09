import { useRef, useState, type ChangeEvent } from 'react';
import { Check, CheckCheck, ChevronLeft, Image as ImageIcon, RotateCcw, Upload } from 'lucide-react';
import { apiFetch, getMemoryAuthToken, uploadFileWithProgress } from '../lib/api.ts';
import { BUBBLE_COLOR_PRESETS, getWallpaperStyle, WALLPAPER_PRESETS } from '../lib/wallpapers.ts';
import type { ChatThemeConfig, ConversationSummary } from '../types.ts';
import { IosEmojiText } from '../lib/iosEmoji.tsx';

interface ChatThemeEditorProps {
  globalTheme: ChatThemeConfig;
  chatPreferences: Record<string, ChatThemeConfig>;
  conversations: ConversationSummary[];
  initialConversationId?: string | null;
  appIsDark: boolean;
  onBack?: () => void;
  onSaved: (data: { globalTheme: ChatThemeConfig; chatPreferences: Record<string, ChatThemeConfig> }) => void;
}

export function ChatThemeEditor({
  globalTheme,
  chatPreferences,
  conversations,
  initialConversationId = null,
  appIsDark,
  onBack,
  onSaved,
}: ChatThemeEditorProps) {
  const [scope, setScope] = useState<'global' | 'groups' | string>(initialConversationId || 'global');

  const initialDraft: ChatThemeConfig =
    scope !== 'global' && scope !== 'groups' && chatPreferences[scope]
      ? { ...chatPreferences[scope] }
      : { ...globalTheme };

  const [draft, setDraft] = useState<ChatThemeConfig>(initialDraft);
  const [wallCat, setWallCat] = useState<'dark' | 'light' | 'minimal'>('dark');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleScopeChange = (nextScope: string) => {
    setScope(nextScope);
    if (nextScope !== 'global' && nextScope !== 'groups' && chatPreferences[nextScope]) {
      setDraft({ ...chatPreferences[nextScope] });
    } else {
      setDraft({ ...globalTheme });
    }
    setFeedback(null);
  };

  const handleGalleryUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const uploaded = await uploadFileWithProgress(file);
      if (scope === 'groups') {
        setDraft((d) => ({
          ...d,
          groupWallpaperType: 'image',
          groupWallpaperValue: uploaded.url,
          wallpaperType: 'image',
          wallpaperValue: uploaded.url,
        }));
      } else {
        setDraft((d) => ({ ...d, wallpaperType: 'image', wallpaperValue: uploaded.url }));
      }
      setFeedback('Foto da galeria carregada como papel de parede.');
      window.setTimeout(() => setFeedback(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar imagem.');
    }
  };

  const saveTheme = async (applyToAll = false) => {
    setSaving(true);
    setError(null);
    try {
      let res: { globalTheme: ChatThemeConfig; chatPreferences: Record<string, ChatThemeConfig> };
      if (scope === 'global' || scope === 'groups' || applyToAll) {
        const body =
          scope === 'groups' && !applyToAll
            ? {
                ...draft,
                groupWallpaperType: draft.wallpaperType,
                groupWallpaperValue: draft.wallpaperValue,
              }
            : { ...draft, applyToAll };
        res = await apiFetch('/api/themes', {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      } else {
        res = await apiFetch(`/api/themes/${scope}`, {
          method: 'PUT',
          body: JSON.stringify(draft),
        });
      }
      onSaved(res);
      setFeedback(
        applyToAll
          ? 'Tema aplicado a todas as conversas.'
          : scope === 'global'
            ? 'Tema global salvo.'
            : scope === 'groups'
              ? 'Fundo de grupos salvo.'
              : 'Personalização desta conversa salva.'
      );
      window.setTimeout(() => setFeedback(null), 2600);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ globalTheme: ChatThemeConfig; chatPreferences: Record<string, ChatThemeConfig> }>(
        '/api/themes/reset',
        {
          method: 'POST',
          body: JSON.stringify({
            conversationId: scope !== 'global' && scope !== 'groups' ? scope : null,
          }),
        }
      );
      onSaved(res);
      setDraft({ ...res.globalTheme });
      setFeedback('Tema restaurado para o padrão.');
      window.setTimeout(() => setFeedback(null), 2600);
    } catch {
      setError('Falha ao restaurar padrão.');
    } finally {
      setSaving(false);
    }
  };

  const textSizeClass =
    draft.textSize === 'small'
      ? 'text-xs'
      : draft.textSize === 'large'
        ? 'text-base'
        : draft.textSize === 'xlarge'
          ? 'text-lg'
          : 'text-sm';

  const bubbleRadiusClass =
    draft.bubbleStyle === 'classic'
      ? 'rounded-lg'
      : draft.bubbleStyle === 'compact'
        ? 'rounded-xl'
        : 'rounded-2xl';

  const previewStyle = getWallpaperStyle(draft, appIsDark);

  return (
    <div className="flex h-full flex-col bg-[#F2F2F7] text-black dark:bg-black dark:text-white">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-black/10 bg-[#F2F2F7]/90 px-4 py-3.5 backdrop-blur-xl dark:border-white/[0.08] dark:bg-black/90">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="flex items-center gap-0.5 text-sm font-medium text-black dark:text-white"
            >
              <ChevronLeft className="h-5 w-5" />
              <span>Voltar</span>
            </button>
          )}
        </div>
        <h1 className="text-base font-semibold">Tema das conversas</h1>
        <button
          type="button"
          onClick={handleReset}
          disabled={saving}
          aria-label="Restaurar padrão"
          className="flex items-center gap-1 text-xs font-medium text-[#8E8E93] hover:text-black dark:hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Padrão</span>
        </button>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-28 pt-4 lg:pb-8">
        {feedback && (
          <div className="rounded-xl border border-[#20C878]/30 bg-[#20C878]/15 px-4 py-2.5 text-xs font-medium text-[#20C878]">
            {feedback}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/15 px-4 py-2.5 text-xs text-[#FF453A]">
            {error}
          </div>
        )}

        {/* Scope Selector: Global vs Groups vs Individual Conversation */}
        <section className="rounded-2xl border border-black/5 bg-white p-3.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <label className="mb-1.5 block text-xs font-medium text-[#8E8E93]">Aplicar personalização em</label>
          <select
            value={scope}
            onChange={(e) => handleScopeChange(e.target.value)}
            className="min-h-[42px] w-full rounded-xl bg-black/5 px-3 text-sm font-medium text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
          >
            <option value="global">Todas as conversas (padrão global)</option>
            <option value="groups">Fundo padrão de grupos</option>
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                Individual: {c.title} {chatPreferences[c.id] ? '(personalizada)' : ''}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[11px] text-[#8E8E93]">
            Alterações individuais não afetam as demais conversas.
          </p>
        </section>

        {/* Real-time Live Preview */}
        <section>
          <p className="mb-2 px-1 text-xs font-medium text-[#8E8E93]">Pré-visualização em tempo real</p>
          <div
            className="overflow-hidden rounded-2xl border border-black/10 p-4 dark:border-white/[0.1]"
            style={previewStyle}
          >
            <div className="space-y-3">
              <div className="flex justify-start">
                <div
                  className={`max-w-[78%] px-3.5 py-2 shadow-sm ${bubbleRadiusClass} ${textSizeClass}`}
                  style={{ backgroundColor: draft.receivedBubbleColor, color: draft.receivedTextColor }}
                >
                  <p>Oi! Veja como ficou o novo tema e o tamanho do texto aqui.</p>
                  <span className="font-mono-tabular mt-1 block text-right text-[10px] opacity-65">14:20</span>
                </div>
              </div>
              <div className="flex justify-end">
                <div
                  className={`max-w-[78%] px-3.5 py-2 shadow-sm ${bubbleRadiusClass} ${textSizeClass}`}
                  style={{ backgroundColor: draft.sentBubbleColor, color: draft.sentTextColor }}
                >
                  <p>
                    <IosEmojiText text="Ficou elegante e limpo no padrão iOS. 🖤" />
                  </p>
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-70">
                    <span className="font-mono-tabular">14:21</span>
                    <CheckCheck className="h-3.5 w-3.5" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Wallpapers */}
        <section className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Papel de parede</h2>
            <input ref={fileRef} type="file" accept="image/*" onChange={handleGalleryUpload} className="hidden" />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg bg-black/5 px-2.5 py-1.5 text-xs font-medium dark:bg-[#2C2C2E]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Galeria</span>
            </button>
          </div>

          <div className="mb-3 grid grid-cols-3 rounded-xl bg-black/5 p-1 dark:bg-[#2C2C2E]">
            {[
              { id: 'dark', label: 'Escuros' },
              { id: 'light', label: 'Claros' },
              { id: 'minimal', label: 'Minimalistas' },
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setWallCat(c.id as typeof wallCat)}
                className={`min-h-[34px] rounded-lg text-xs font-medium transition-colors ${
                  wallCat === c.id ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white' : 'text-[#8E8E93]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {draft.wallpaperType === 'image' && draft.wallpaperValue.startsWith('/api/uploads/') && (() => {
            const token = getMemoryAuthToken();
            const resolvedThumb = token
              ? `${draft.wallpaperValue}${draft.wallpaperValue.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
              : draft.wallpaperValue;
            return (
              <div className="mb-3 flex items-center justify-between rounded-xl border border-[#20C878] bg-[#20C878]/10 p-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="h-12 w-12 shrink-0 rounded-lg border border-black/10 bg-cover bg-center dark:border-white/10"
                    style={{ backgroundImage: `url("${resolvedThumb}")` }}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-black dark:text-white">Foto da sua galeria selecionada</p>
                    <p className="text-[11px] text-[#8E8E93]">Toque em Salvar para fixar o fundo</p>
                  </div>
                </div>
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#20C878] text-black">
                  <Check className="h-3.5 w-3.5" strokeWidth={3} />
                </span>
              </div>
            );
          })()}

          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
            {WALLPAPER_PRESETS.filter((p) => p.category === wallCat).map((preset) => {
              const selected = draft.wallpaperType === preset.type && draft.wallpaperValue === preset.value;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      wallpaperType: preset.type,
                      wallpaperValue: preset.value,
                    }))
                  }
                  className="flex flex-col items-center gap-1 text-center"
                >
                  <div
                    className={`relative h-16 w-full overflow-hidden rounded-xl border-2 ${
                      selected ? 'border-[#20C878]' : 'border-black/10 dark:border-white/10'
                    }`}
                    style={
                      preset.type === 'image'
                        ? { backgroundImage: `url("${preset.value}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
                        : { backgroundColor: preset.previewBg }
                    }
                  >
                    {selected && (
                      <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#20C878] text-black">
                        <Check className="h-3 w-3" strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <span className="w-full truncate text-[10px] text-[#8E8E93]">{preset.label}</span>
                </button>
              );
            })}
          </div>

          {draft.wallpaperType === 'image' && (
            <div className="mt-3 flex items-center gap-3">
              <ImageIcon className="h-4 w-4 text-[#8E8E93]" />
              <span className="text-xs text-[#8E8E93]">Brilho do fundo</span>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={draft.wallpaperOpacity}
                onChange={(e) => setDraft((d) => ({ ...d, wallpaperOpacity: Number(e.target.value) }))}
                className="flex-1 accent-[#20C878]"
              />
            </div>
          )}
        </section>

        {/* Bubble Colors */}
        <section className="space-y-4 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">Cor das mensagens enviadas</span>
              <input
                type="color"
                aria-label="Cor personalizada enviada"
                value={draft.sentBubbleColor}
                onChange={(e) => {
                  const bg = e.target.value;
                  setDraft((d) => ({ ...d, sentBubbleColor: bg }));
                }}
                className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {BUBBLE_COLOR_PRESETS.map((p) => (
                <button
                  key={`sent-${p.bg}`}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, sentBubbleColor: p.bg, sentTextColor: p.text }))}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border-2 ${
                    draft.sentBubbleColor.toUpperCase() === p.bg ? 'border-[#20C878]' : 'border-black/15 dark:border-white/20'
                  }`}
                  style={{ backgroundColor: p.bg }}
                  title={p.label}
                >
                  {draft.sentBubbleColor.toUpperCase() === p.bg && (
                    <Check className="h-3.5 w-3.5" style={{ color: p.text }} />
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-black/5 pt-4 dark:border-white/[0.06]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold">Cor das mensagens recebidas</span>
              <input
                type="color"
                aria-label="Cor personalizada recebida"
                value={draft.receivedBubbleColor}
                onChange={(e) => setDraft((d) => ({ ...d, receivedBubbleColor: e.target.value }))}
                className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {BUBBLE_COLOR_PRESETS.map((p) => (
                <button
                  key={`recv-${p.bg}`}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, receivedBubbleColor: p.bg, receivedTextColor: p.text }))}
                  className={`flex h-8 w-8 items-center justify-center rounded-full border-2 ${
                    draft.receivedBubbleColor.toUpperCase() === p.bg ? 'border-[#20C878]' : 'border-black/15 dark:border-white/20'
                  }`}
                  style={{ backgroundColor: p.bg }}
                  title={p.label}
                >
                  {draft.receivedBubbleColor.toUpperCase() === p.bg && (
                    <Check className="h-3.5 w-3.5" style={{ color: p.text }} />
                  )}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Text Size, Bubble Shape & Theme Contrast */}
        <section className="space-y-4 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div>
            <span className="mb-2 block text-xs font-medium text-[#8E8E93]">Tamanho do texto nas conversas</span>
            <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-[#2C2C2E]">
              {[
                { id: 'small', label: 'Pequeno' },
                { id: 'medium', label: 'Padrão' },
                { id: 'large', label: 'Grande' },
                { id: 'xlarge', label: 'Maior' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, textSize: s.id as ChatThemeConfig['textSize'] }))}
                  className={`min-h-[36px] rounded-lg text-xs font-medium ${
                    draft.textSize === s.id
                      ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white'
                      : 'text-[#8E8E93]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-[#8E8E93]">Aparência das bolhas</span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-[#2C2C2E]">
              {[
                { id: 'ios', label: 'iOS Suave' },
                { id: 'compact', label: 'Compacto' },
                { id: 'classic', label: 'Clássico' },
              ].map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, bubbleStyle: b.id as ChatThemeConfig['bubbleStyle'] }))}
                  className={`min-h-[36px] rounded-lg text-xs font-medium ${
                    draft.bubbleStyle === b.id
                      ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white'
                      : 'text-[#8E8E93]'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-[#8E8E93]">Aparência de fundo da conversa</span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-[#2C2C2E]">
              {[
                { id: 'inherit', label: 'Automático' },
                { id: 'dark', label: 'Escuro' },
                { id: 'light', label: 'Claro' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, themeMode: m.id as ChatThemeConfig['themeMode'] }))}
                  className={`min-h-[36px] rounded-lg text-xs font-medium ${
                    draft.themeMode === m.id
                      ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white'
                      : 'text-[#8E8E93]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Actions */}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => saveTheme(false)}
            className="min-h-[48px] w-full rounded-2xl bg-black text-sm font-semibold text-white dark:bg-white dark:text-black disabled:opacity-50"
          >
            {saving ? 'Salvando...' : 'Salvar personalização'}
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => saveTheme(true)}
            className="min-h-[46px] w-full rounded-2xl border border-black/10 bg-white text-xs font-semibold text-black dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white"
          >
            Aplicar tema a todas as conversas
          </button>
        </div>
      </div>
    </div>
  );
}
