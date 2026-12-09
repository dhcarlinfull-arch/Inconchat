import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Accessibility,
  Aperture,
  BadgeInfo,
  BellRing,
  Camera,
  ChevronRight,
  CloudDownload,
  HardDrive,
  KeyRound,
  Languages,
  Laptop,
  LifeBuoy,
  LockKeyhole,
  LogOut,
  MessageCircle,
  Palette,
  PhoneCall,
  QrCode,
  Search,
  ShieldCheck,
  Smile,
  SunMoon,
  UserCheck,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { t } from '../lib/i18n.ts';
import type {
  ChatThemeConfig,
  ContactItem,
  ContactRequestItem,
  ConversationSummary,
  UserProfile,
  UserSettings,
} from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { ChatThemeEditor } from './ChatThemeEditor.tsx';
import { InconIdCardModal } from './InconIdCardModal.tsx';
import { ProfilePhotoEditorModal } from './ProfilePhotoEditorModal.tsx';
import { SettingsSubpageRouter, type SettingsSubpageId } from './SettingsSubpages.tsx';
import { StatusEmojiModal } from './StatusEmojiModal.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

interface SettingsTabProps {
  user: UserProfile;
  settings: UserSettings;
  globalTheme: ChatThemeConfig;
  chatPreferences: Record<string, ChatThemeConfig>;
  appIsDark: boolean;
  contacts: ContactItem[];
  requests: ContactRequestItem[];
  blockedUsers: UserProfile[];
  conversations: ConversationSummary[];
  initialSubpage?: SettingsSubpageId | null;
  initialThemeChatId?: string | null;
  onConsumedInitialSubpage?: () => void;
  onProfileUpdated: (user: UserProfile) => void;
  onSettingsUpdated: (settings: UserSettings) => void;
  onThemesUpdated: (data: { globalTheme: ChatThemeConfig; chatPreferences: Record<string, ChatThemeConfig> }) => void;
  onContactsChanged: () => void;
  onConversationsChanged: () => void;
  onStartChatWithUser: (userId: string) => void;
  onOpenUserProfile?: (userId: string) => void;
  onOpenStarredMessages?: () => void;
  onLockApp?: () => void;
  onLogout: () => void;
}

interface MenuItem {
  id: SettingsSubpageId;
  label: string;
  subtitle?: string;
  keywords?: string;
  icon: typeof ShieldCheck;
  badge?: number;
}

export function SettingsTab({
  user,
  settings,
  globalTheme,
  chatPreferences,
  appIsDark,
  contacts,
  requests,
  blockedUsers,
  conversations,
  initialSubpage = null,
  initialThemeChatId = null,
  onConsumedInitialSubpage,
  onProfileUpdated,
  onSettingsUpdated,
  onThemesUpdated,
  onContactsChanged,
  onConversationsChanged,
  onStartChatWithUser,
  onOpenUserProfile,
  onOpenStarredMessages,
  onLockApp,
  onLogout,
}: SettingsTabProps) {
  const [activeSubpage, setActiveSubpage] = useState<SettingsSubpageId | null>(initialSubpage);
  const [themeChatId, setThemeChatId] = useState<string | null>(initialThemeChatId);
  const [search, setSearch] = useState('');
  const [photoEditorOpen, setPhotoEditorOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [idCardOpen, setIdCardOpen] = useState(false);

  useEffect(() => {
    if (initialSubpage) {
      setActiveSubpage(initialSubpage);
      setThemeChatId(initialThemeChatId || null);
      onConsumedInitialSubpage?.();
    }
  }, [initialSubpage, initialThemeChatId, onConsumedInitialSubpage]);

  if (activeSubpage === 'themes') {
    return (
      <ChatThemeEditor
        globalTheme={globalTheme}
        chatPreferences={chatPreferences}
        conversations={conversations}
        initialConversationId={themeChatId}
        appIsDark={appIsDark}
        onBack={() => {
          setActiveSubpage(null);
          setThemeChatId(null);
        }}
        onSaved={onThemesUpdated}
      />
    );
  }

  if (activeSubpage) {
    return (
      <SettingsSubpageRouter
        subpage={activeSubpage}
        user={user}
        settings={settings}
        contacts={contacts}
        requests={requests}
        blockedUsers={blockedUsers}
        conversations={conversations}
        onBack={() => setActiveSubpage(null)}
        onNavigate={(id) => setActiveSubpage(id)}
        onProfileUpdated={onProfileUpdated}
        onSettingsUpdated={onSettingsUpdated}
        onContactsChanged={onContactsChanged}
        onConversationsChanged={onConversationsChanged}
        onStartChatWithUser={onStartChatWithUser}
        onOpenUserProfile={onOpenUserProfile}
        onOpenStarredMessages={onOpenStarredMessages}
        onLockApp={onLockApp}
        onLogout={onLogout}
      />
    );
  }

  const labels = t(settings.language);
  const incomingRequestsCount = requests.filter((r) => r.receiver.id === user.id).length;

  const appThemeLabel =
    settings.appTheme === 'light' ? labels.themeLight : settings.appTheme === 'auto' ? labels.themeAuto : labels.themeDark;
  const LANG_NAMES: Record<string, string> = {
    'pt-BR': 'Português (Brasil)',
    'en-US': 'English (US)',
    'es-ES': 'Español',
    'fr-FR': 'Français',
    'de-DE': 'Deutsch',
    'it-IT': 'Italiano',
    'ja-JP': '日本語',
    'zh-CN': '简体中文',
    'ru-RU': 'Русский',
    'ar-SA': 'العربية',
  };
  const langLabel = LANG_NAMES[settings.language] || 'Português (Brasil)';

  const notifSummary = !settings.notificationsEnabled
    ? labels.notificationsMuted
    : [settings.notificationsSound ? labels.soundOn : labels.soundOff, settings.notificationsPreview ? labels.previewOn : labels.previewOff].join(' · ');

  const chatsSummary = [
    settings.enterToSend ? labels.enterSends : labels.enterNewline,
    settings.saveToGallery ? labels.saveMedia : null,
    settings.autoArchiveMuted ? labels.archive : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const networkSummary =
    settings.autoDownloadWifi && settings.autoDownloadMobile
      ? labels.autoDownloadWifiMobile
      : settings.autoDownloadWifi
        ? labels.autoDownloadWifiOnly
        : settings.autoDownloadMobile
          ? labels.autoDownloadMobileOnly
          : labels.autoDownloadManual;

  const accessibilitySummary = [
    settings.fontScale === 'large' ? labels.fontScaleLarge : settings.fontScale === 'small' ? labels.fontScaleSmall : labels.fontScaleMedium,
    settings.boldText ? labels.boldText : null,
    settings.largeTouchTargets ? labels.largeTouchTargets : null,
    settings.highContrast ? labels.highContrast : null,
    settings.reduceMotion ? labels.reduceMotion : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const groups: Array<{ title?: string; items: MenuItem[] }> = [
    {
      title: 'Segurança & Conta',
      items: [
        {
          id: 'account',
          label: labels.menu.account,
          subtitle: labels.menu.accountSub,
          keywords: 'email senha recuperacao codigo verificacao account password verification',
          icon: KeyRound,
        },
        {
          id: 'privacy',
          label: labels.menu.privacy,
          subtitle: labels.menu.privacySub,
          keywords: 'visto ultimo online foto recado lidas leitura bloqueados inconid privacy blocked',
          icon: LockKeyhole,
        },
        {
          id: 'security',
          label: labels.menu.security,
          subtitle: labels.menu.securitySub,
          keywords: 'pin bloqueio senha criptografia e2ee chave impressao digital security pin e2ee',
          icon: ShieldCheck,
        },
        {
          id: 'devices',
          label: labels.menu.devices,
          subtitle: labels.menu.devicesSub,
          keywords: 'pc celular desktop navegador sessoes conectar devices sessions linked',
          icon: Laptop,
        },
      ],
    },
    {
      title: 'Aparência & Mensagens',
      items: [
        {
          id: 'themes',
          label: labels.menu.themes,
          subtitle: labels.menu.themesSub,
          keywords: 'wallpaper fundo papel parede bolha cor texto chat themes wallpaper',
          icon: Palette,
        },
        {
          id: 'app_theme',
          label: labels.menu.appTheme,
          subtitle: `${appThemeLabel} · PWA & Cloudflare`,
          keywords: 'escuro claro automatico cor destaque pwa instalar cloudflare pages dark light auto theme',
          icon: SunMoon,
        },
        {
          id: 'chats',
          label: labels.menu.chats,
          subtitle: chatsSummary,
          keywords: 'enter enviar galeria salvar midia arquivar favoritas backup chats',
          icon: MessageCircle,
        },
        {
          id: 'notifications',
          label: labels.menu.notifications,
          subtitle: notifSummary,
          keywords: 'som vibracao push alerta grupo ligacao previa notifications alerts',
          icon: BellRing,
        },
      ],
    },
    {
      title: 'Comunicação & Conexões',
      items: [
        {
          id: 'contacts',
          label: labels.menu.contacts,
          subtitle: `${contacts.length} ${labels.menu.contactsSub}`,
          keywords: 'inconid amigos solicitacoes agenda importar contacts friends',
          icon: UserCheck,
          badge: incomingRequestsCount,
        },
        {
          id: 'groups',
          label: labels.menu.groups,
          subtitle: labels.menu.groupsSub,
          keywords: 'convite codigo admin aprovar membros groups invites',
          icon: Users,
        },
        {
          id: 'stories',
          label: labels.menu.stories,
          subtitle: labels.menu.storiesSub,
          keywords: 'status silenciados ocultar privacidade stories updates status',
          icon: Aperture,
        },
        {
          id: 'calls',
          label: labels.menu.calls,
          subtitle: labels.menu.callsSub,
          keywords: 'ligacao microfone camera webrtc dados calls phone audio video',
          icon: PhoneCall,
        },
      ],
    },
    {
      title: 'Sistema & Redes',
      items: [
        {
          id: 'storage',
          label: labels.menu.storage,
          subtitle: labels.menu.storageSub,
          keywords: 'espaco limpar arquivadas cache fotos videos storage media',
          icon: HardDrive,
        },
        {
          id: 'network',
          label: labels.menu.network,
          subtitle: networkSummary,
          keywords: 'wifi moveis download automatico comprimir imagem dados network data',
          icon: Wifi,
        },
        {
          id: 'language',
          label: labels.menu.language,
          subtitle: langLabel,
          keywords: 'portugues english espanol francais deutsch italiano nihongo lingua language idioma langue',
          icon: Languages,
        },
        {
          id: 'accessibility',
          label: labels.menu.accessibility,
          subtitle: accessibilitySummary,
          keywords: 'fonte tamanho negrito bold alto contraste reduzir movimento animacao toque ios accessibility font contrast',
          icon: Accessibility,
        },
      ],
    },
    {
      title: 'Suporte & Sobre',
      items: [
        {
          id: 'help',
          label: labels.menu.help,
          subtitle: labels.menu.helpSub,
          keywords: 'faq suporte diagnostico servidor latencia help faq',
          icon: LifeBuoy,
        },
        {
          id: 'about',
          label: labels.menu.about,
          subtitle: 'INCONCHAT · Deploy Online & PWA',
          keywords: 'versao protocolo sqlite cloudflare sobre about info',
          icon: BadgeInfo,
        },
        {
          id: 'export_delete',
          label: labels.menu.exportDelete,
          subtitle: labels.menu.exportDeleteSub,
          keywords: 'backup json exportar restaurar cloudflare excluir apagar conta export delete backup',
          icon: CloudDownload,
        },
      ],
    },
  ];

  const q = search.trim().toLowerCase();

  return (
    <div className="flex h-full flex-col bg-[#F2F2F7] text-black dark:bg-black dark:text-white">
      <header className="sticky top-0 z-20 border-b border-black/10 bg-[#F2F2F7]/90 px-5 pb-3 pt-4 backdrop-blur-xl dark:border-white/[0.06] dark:bg-black/85">
        <h1 className="font-display text-2xl font-bold tracking-tight">{labels.settingsTitle}</h1>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#636366] dark:text-[#98989F]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={labels.searchSettings}
            className="min-h-[38px] w-full rounded-xl bg-black/5 pl-9 pr-9 text-sm text-black placeholder-[#636366] focus:outline-none dark:bg-[#1C1C1E] dark:text-white dark:placeholder-[#98989F]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Limpar busca"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#636366] dark:text-[#98989F]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-28 pt-4 lg:pb-8">
        {/* Profile Card (WhatsApp iOS style) */}
        {!q && (
          <section className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            <div className="flex items-center gap-3.5">
              <button
                type="button"
                onClick={() => setPhotoEditorOpen(true)}
                aria-label="Editar foto de perfil"
                className="relative shrink-0 transition-transform active:scale-95"
              >
                <Avatar src={user.avatarUrl} name={user.displayName} size="lg" />
                <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-black text-white dark:border-[#1C1C1E] dark:bg-white dark:text-black">
                  <Camera className="h-3 w-3" />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold">{user.displayName}</p>
                <p className="font-mono-tabular mt-0.5 truncate text-xs text-[#636366] dark:text-[#98989F]">
                  {user.username ? `@${user.username} · ` : ''}
                  {user.inconId}
                </p>
                {user.bio && <p className="mt-0.5 truncate text-xs text-[#636366] dark:text-[#98989F]">{user.bio}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIdCardOpen(true)}
                  aria-label="Abrir cartão INCONID"
                  title="Cartão INCONID"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/5 text-black hover:bg-black/10 dark:bg-[#2C2C2E] dark:text-white dark:hover:bg-[#3A3A3C]"
                >
                  <QrCode className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubpage('profile')}
                  className="rounded-full bg-black/5 px-3.5 py-2 text-xs font-semibold text-black hover:bg-black/10 dark:bg-[#2C2C2E] dark:text-white dark:hover:bg-[#3A3A3C]"
                >
                  {labels.edit}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStatusModalOpen(true)}
              className="mt-3 flex min-h-[40px] w-full items-center justify-between border-t border-black/5 pt-2.5 text-left dark:border-white/[0.06]"
            >
              <span className="flex min-w-0 items-center gap-2 text-xs">
                {user.statusEmoji || user.statusText ? (
                  <>
                    <span className="flex items-center leading-none">
                      <IosEmoji char={user.statusEmoji || '⚪'} size={18} />
                    </span>
                    <span className="truncate font-medium text-black dark:text-white">
                      <IosEmojiText text={user.statusText || 'Status definido'} />
                    </span>
                  </>
                ) : (
                  <>
                    <Smile className="h-4 w-4 text-[#636366] dark:text-[#98989F]" />
                    <span className="text-[#636366] dark:text-[#98989F]">Definir status com emoji...</span>
                  </>
                )}
              </span>
              <span className="shrink-0 text-[11px] font-medium text-[#636366] dark:text-[#98989F]">Alterar</span>
            </button>
          </section>
        )}

        {/* Grouped iOS Inset Lists */}
        {groups.map((grp, gIdx) => {
          const visibleItems = q
            ? grp.items.filter(
                (i) =>
                  i.label.toLowerCase().includes(q) ||
                  (i.subtitle && i.subtitle.toLowerCase().includes(q)) ||
                  (i.keywords && i.keywords.toLowerCase().includes(q))
              )
            : grp.items;

          if (visibleItems.length === 0) return null;

          return (
            <div key={gIdx} className="space-y-1.5">
              {grp.title && !q && (
                <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-[#636366] dark:text-[#98989F]">
                  {grp.title}
                </h3>
              )}
              <section
                className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]"
              >
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const ICON_STYLES: Record<SettingsSubpageId, string> = {
                  profile: 'bg-gradient-to-br from-[#0A84FF] to-[#0055D4] text-white shadow-[#007AFF]/25',
                  account: 'bg-gradient-to-br from-[#0A84FF] to-[#005CE6] text-white shadow-[#007AFF]/25',
                  privacy: 'bg-gradient-to-br from-[#32ADE6] to-[#007AFF] text-white shadow-[#0A84FF]/25',
                  security: 'bg-gradient-to-br from-[#30D158] to-[#1E9E45] text-white shadow-[#34C759]/25',
                  devices: 'bg-gradient-to-br from-[#636366] to-[#3A3A3C] text-white shadow-black/20',
                  themes: 'bg-gradient-to-br from-[#BF5AF2] to-[#8944AB] text-white shadow-[#AF52DE]/25',
                  app_theme: 'bg-gradient-to-br from-[#FF9F0A] to-[#E07600] text-white shadow-[#FF9500]/25',
                  chats: 'bg-gradient-to-br from-[#34C759] to-[#20A848] text-white shadow-[#34C759]/25',
                  notifications: 'bg-gradient-to-br from-[#FF453A] to-[#D7261C] text-white shadow-[#FF3B30]/25',
                  contacts: 'bg-gradient-to-br from-[#0A84FF] to-[#2864E6] text-white shadow-[#007AFF]/25',
                  groups: 'bg-gradient-to-br from-[#5E5CE6] to-[#3F3DC4] text-white shadow-[#5856D6]/25',
                  stories: 'bg-gradient-to-br from-[#FF375F] to-[#D61D46] text-white shadow-[#FF2D55]/25',
                  calls: 'bg-gradient-to-br from-[#28CD41] to-[#179B32] text-white shadow-[#34C759]/25',
                  storage: 'bg-gradient-to-br from-[#5AC8FA] to-[#007AFF] text-white shadow-[#5AC8FA]/25',
                  network: 'bg-gradient-to-br from-[#30B0C7] to-[#0088A3] text-white shadow-[#30B0C7]/25',
                  language: 'bg-gradient-to-br from-[#FF9500] to-[#D96B00] text-white shadow-[#FF9500]/25',
                  accessibility: 'bg-gradient-to-br from-[#AF52DE] to-[#7D32A8] text-white shadow-[#AF52DE]/25',
                  help: 'bg-gradient-to-br from-[#007AFF] to-[#004EB3] text-white shadow-[#007AFF]/25',
                  about: 'bg-gradient-to-br from-[#8E8E93] to-[#636366] text-white shadow-black/15',
                  export_delete: 'bg-gradient-to-br from-[#FF3B30] to-[#C9231A] text-white shadow-[#FF3B30]/25',
                };
                const iconBg = ICON_STYLES[item.id] || 'bg-gradient-to-br from-[#8E8E93] to-[#636366] text-white';

                return (
                  <motion.button
                    key={item.id}
                    type="button"
                    whileTap={{ scale: 0.99 }}
                    onClick={() => setActiveSubpage(item.id)}
                    className="flex min-h-[58px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-[#2C2C2E]"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        className={`relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] shadow-md ring-1 ring-inset ring-white/25 ${iconBg}`}
                      >
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent"
                        />
                        <Icon className="relative z-10 h-[19px] w-[19px] drop-shadow-[0_1px_1px_rgba(0,0,0,0.18)]" strokeWidth={2} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-medium tracking-tight">{item.label}</p>
                        {item.subtitle && (
                          <p className="truncate text-xs text-[#636366] dark:text-[#98989F]">{item.subtitle}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {item.badge && item.badge > 0 ? (
                        <span className="font-mono-tabular flex h-5 min-w-[20px] items-center justify-center rounded-full bg-black px-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-black">
                          {item.badge}
                        </span>
                      ) : null}
                      <ChevronRight className="h-4 w-4 text-[#8E8E93]/80" />
                    </div>
                  </motion.button>
                );
              })}
              </section>
            </div>
          );
        })}

        {/* Sign Out */}
        {!q && (
          <button
            type="button"
            onClick={onLogout}
            className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl border border-black/5 bg-white text-sm font-semibold text-[#D92D20] dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:text-[#FF453A]"
          >
            <LogOut className="h-4 w-4" />
            <span>{labels.signOut}</span>
          </button>
        )}
      </div>

      <AnimatePresence>
        {photoEditorOpen && (
          <ProfilePhotoEditorModal
            currentAvatarUrl={user.avatarUrl}
            subjectName={user.displayName}
            onUpdated={onProfileUpdated}
            onClose={() => setPhotoEditorOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {statusModalOpen && (
          <StatusEmojiModal
            currentEmoji={user.statusEmoji}
            currentText={user.statusText}
            onUpdated={onProfileUpdated}
            onClose={() => setStatusModalOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {idCardOpen && (
          <InconIdCardModal
            user={user}
            onOpenUserProfile={onOpenUserProfile}
            onClose={() => setIdCardOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
