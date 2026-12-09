import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Bell, Check, Copy, KeyRound, WifiOff } from 'lucide-react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { BottomTabBar } from './components/BottomTabBar.tsx';
import { BrandLogo } from './components/BrandLogo.tsx';
import { CallOverlay } from './components/CallOverlay.tsx';
import { CallsTab } from './components/CallsTab.tsx';
import { ChatsTab } from './components/ChatsTab.tsx';
import { ChatThread } from './components/ChatThread.tsx';
import { CommunitiesTab } from './components/CommunitiesTab.tsx';
import { ContactsTab } from './components/ContactsTab.tsx';
import { NewChatModal } from './components/NewChatModal.tsx';
import { PinLockOverlay } from './components/PinLockOverlay.tsx';
import { SearchTab } from './components/SearchTab.tsx';
import type { SettingsSubpageId } from './components/SettingsSubpages.tsx';
import { SettingsTab } from './components/SettingsTab.tsx';
import { StarredMessagesModal } from './components/StarredMessagesModal.tsx';
import { StoryComposerModal } from './components/StoryComposerModal.tsx';
import { StoryViewer } from './components/StoryViewer.tsx';
import { UpdatesTab } from './components/UpdatesTab.tsx';
import { UserProfileModal } from './components/UserProfileModal.tsx';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { useWebRTC } from './hooks/useWebRTC.ts';
import { useWebSocket, type WsEnvelope } from './hooks/useWebSocket.ts';
import { apiFetch, setMemoryAuthToken } from './lib/api.ts';
import { detectDeviceDetails } from './lib/deviceDetect.ts';
import { getOrCreateIdentityKeyPair } from './lib/e2ee.ts';
import { clearAuthorizedMediaCache } from './lib/media.ts';
import { initNativeBridge, syncNativeStatusBar } from './lib/nativeBridge.ts';
import { initSoundUnlock, playMessageReceivedSound } from './lib/sounds.ts';
import { DEFAULT_CHAT_THEME, resolveEffectiveTheme } from './lib/wallpapers.ts';
import { IosEmojiText } from './lib/iosEmoji.tsx';
import type {
  CallRecord,
  ChatThemeConfig,
  ContactItem,
  ContactRequestItem,
  ConversationSummary,
  NotificationItem,
  StoryGroup,
  TabId,
  UserProfile,
  UserSettings,
} from './types.ts';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [globalTheme, setGlobalTheme] = useState<ChatThemeConfig>(DEFAULT_CHAT_THEME);
  const [chatPreferences, setChatPreferences] = useState<Record<string, ChatThemeConfig>>({});
  const [activeTab, setActiveTab] = useState<TabId>('chats');
  const [settingsInitialSubpage, setSettingsInitialSubpage] = useState<SettingsSubpageId | null>(null);
  const [settingsInitialThemeChatId, setSettingsInitialThemeChatId] = useState<string | null>(null);

  const [systemPrefersDark, setSystemPrefersDark] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [storyGroups, setStoryGroups] = useState<StoryGroup[]>([]);
  const [activeStoryGroupIdx, setActiveStoryGroupIdx] = useState<number | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [requests, setRequests] = useState<ContactRequestItem[]>([]);
  const [blockedUsers, setBlockedUsers] = useState<UserProfile[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifBanner, setShowNotifBanner] = useState<NotificationItem | null>(null);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [cameraStoryOpen, setCameraStoryOpen] = useState(false);
  const [starredModalOpen, setStarredModalOpen] = useState(false);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [isPinLocked, setIsPinLocked] = useState(false);
  const [signupRecoveryCode, setSignupRecoveryCode] = useState<string | null>(null);
  const [copiedSignupRecovery, setCopiedSignupRecovery] = useState(false);
  const [typingByConv, setTypingByConv] = useState<Record<string, string>>({});
  const [incomingMsgVersion, setIncomingMsgVersion] = useState(0);
  const [identityPrivateKey, setIdentityPrivateKey] = useState<CryptoKey | null>(null);

  const sendFrameRef = useRef<(type: string, payload: Record<string, unknown>) => boolean>(() => false);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  conversationsRef.current = conversations;
  const settingsRef = useRef<UserSettings | null>(null);
  settingsRef.current = settings;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = user?.id || null;
  const hiddenAtRef = useRef<number | null>(null);

  const isOnline = useOnlineStatus();
  const activeConvIdRef = useRef<string | null>(null);
  activeConvIdRef.current = activeConvId;

  const appIsDark = !settings
    ? true
    : settings.appTheme === 'dark' || (settings.appTheme === 'auto' && systemPrefersDark);

  // Initialize Capacitor native listeners (hardware back button, splash screen)
  useEffect(() => {
    return initNativeBridge({
      onBack: () => {
        if (activeConvIdRef.current) {
          setActiveConvId(null);
          return true;
        }
        return false;
      },
    });
  }, []);

  // Sync native status bar & keyboard appearance with active OLED dark/light theme
  useEffect(() => {
    void syncNativeStatusBar(appIsDark);
  }, [appIsDark]);

  // Track OS color scheme for appTheme === 'auto'
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Apply root HTML classes for dark/light theme, font scale, contrast, reduced motion, accent color, and lang
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', appIsDark);
    root.classList.remove('font-scale-small', 'font-scale-medium', 'font-scale-large');
    root.classList.add(`font-scale-${settings?.fontScale || 'medium'}`);
    root.classList.toggle('high-contrast', Boolean(settings?.highContrast));
    root.classList.toggle('reduce-motion', Boolean(settings?.reduceMotion));
    root.classList.toggle('bold-text', Boolean(settings?.boldText));
    root.classList.toggle('large-targets', Boolean(settings?.largeTouchTargets));
    root.classList.toggle('toggle-labels', Boolean(settings?.toggleLabels));
    const accent = settings?.accentColor || '#20C878';
    root.style.setProperty('--ios-accent', accent);
    const hex = accent.replace('#', '').toUpperCase();
    let accentFg = '#000000';
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (![r, g, b].some(Number.isNaN)) {
        accentFg = 0.299 * r + 0.587 * g + 0.114 * b > 145 ? '#000000' : '#FFFFFF';
      }
    }
    root.style.setProperty('--ios-accent-fg', accentFg);
    if (hex === 'FFFFFF') {
      root.style.setProperty('--ios-switch-bg', appIsDark ? '#FFFFFF' : '#111111');
      root.style.setProperty('--ios-switch-thumb', appIsDark ? '#111111' : '#FFFFFF');
    } else {
      root.style.setProperty('--ios-switch-bg', accent);
      root.style.setProperty('--ios-switch-thumb', '#FFFFFF');
    }
    root.lang = settings?.language || 'pt-BR';
  }, [
    appIsDark,
    settings?.fontScale,
    settings?.highContrast,
    settings?.reduceMotion,
    settings?.boldText,
    settings?.largeTouchTargets,
    settings?.toggleLabels,
    settings?.accentColor,
    settings?.language,
  ]);

  const refreshAllData = useCallback(async () => {
    try {
      const [convRes, storyRes, callRes, contactRes, notifRes, themesRes] = await Promise.all([
        apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations'),
        apiFetch<{ groups: StoryGroup[] }>('/api/stories'),
        apiFetch<{ calls: CallRecord[] }>('/api/calls'),
        apiFetch<{
          contacts: ContactItem[];
          requests: ContactRequestItem[];
          blocked: UserProfile[];
        }>('/api/contacts'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
        apiFetch<{ globalTheme: ChatThemeConfig; chatPreferences: Record<string, ChatThemeConfig> }>('/api/themes'),
      ]);

      setConversations(convRes.conversations);
      setStoryGroups(storyRes.groups);
      setCalls(callRes.calls);
      setContacts(contactRes.contacts);
      setRequests(contactRes.requests);
      setBlockedUsers(contactRes.blocked);
      setNotifications(notifRes.notifications);
      if (themesRes.globalTheme) setGlobalTheme(themesRes.globalTheme);
      if (themesRes.chatPreferences) setChatPreferences(themesRes.chatPreferences);
    } catch {
      // ignore transient errors
    }
  }, []);

  const refreshConversations = useCallback(() => {
    apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations')
      .then((res) => setConversations(res.conversations))
      .catch(() => {});
  }, []);

  const refreshCalls = useCallback(() => {
    apiFetch<{ calls: CallRecord[] }>('/api/calls')
      .then((res) => setCalls(res.calls))
      .catch(() => {});
  }, []);

  const webrtc = useWebRTC(
    useCallback((type, payload) => sendFrameRef.current(type, payload), []),
    refreshCalls,
    { lowDataCalls: settings?.lowDataCalls }
  );

  // Unlock Web Audio playback on first user gesture so incoming message sounds play reliably
  useEffect(() => initSoundUnlock(), []);

  const handleWsEvent = useCallback(
    (evt: WsEnvelope) => {
      const p = evt.payload || {};

      if (evt.type.startsWith('call:')) {
        if (evt.type === 'call:incoming') {
          const curSettings = settingsRef.current;
          if (curSettings && !curSettings.notificationsCalls) {
            return;
          }
          if (curSettings?.notificationsVibration && navigator.vibrate) {
            navigator.vibrate([180, 100, 180]);
          }
        }
        webrtc.handleSignalingEvent(evt);
        return;
      }

      if (evt.type === 'ws:ready' || evt.type === 'presence:update') {
        refreshConversations();
        if (evt.type === 'ws:ready') {
          refreshCalls();
          setIncomingMsgVersion((v) => v + 1);
        }
        apiFetch<{ contacts: ContactItem[]; requests: ContactRequestItem[]; blocked: UserProfile[] }>('/api/contacts')
          .then((res) => {
            setContacts(res.contacts);
            setRequests(res.requests);
            setBlockedUsers(res.blocked);
          })
          .catch(() => {});
        return;
      }

      if (evt.type === 'typing:start') {
        const convId = String(p.conversationId || '');
        const name = String(p.displayName || 'Contato');
        if (convId) {
          setTypingByConv((prev) => ({ ...prev, [convId]: name }));
        }
        return;
      }

      if (evt.type === 'typing:stop') {
        const convId = String(p.conversationId || '');
        if (convId) {
          setTypingByConv((prev) => {
            const copy = { ...prev };
            delete copy[convId];
            return copy;
          });
        }
        return;
      }

      if (
        evt.type === 'message:new' ||
        evt.type === 'message:edit' ||
        evt.type === 'message:delete' ||
        evt.type === 'message:reaction' ||
        evt.type === 'message:comment' ||
        evt.type === 'message:poll' ||
        evt.type === 'message:delivered' ||
        evt.type === 'message:pin' ||
        evt.type === 'message:read'
      ) {
        if (evt.type === 'message:new' || evt.type === 'message:reaction' || evt.type === 'message:comment') {
          window.dispatchEvent(new CustomEvent('inconchat:community-sync'));
        }
        setIncomingMsgVersion((v) => v + 1);
        refreshConversations();

        if (evt.type === 'message:new') {
          const senderId = String(p.senderId || '');
          const isFromOtherUser = Boolean(senderId && senderId !== userIdRef.current);
          const curSettings = settingsRef.current;
          const targetConv = conversationsRef.current.find((c) => c.id === p.conversationId);
          const isGroup = targetConv?.type === 'group';
          const allowed = curSettings
            ? isGroup
              ? curSettings.notificationsGroups && curSettings.notificationsEnabled
              : curSettings.notificationsEnabled
            : true;

          if (isFromOtherUser && allowed && !targetConv?.isMuted) {
            if (curSettings?.notificationsSound !== false) {
              playMessageReceivedSound();
            }

            if (p.conversationId !== activeConvId) {
              const title = String(p.senderName || 'Nova mensagem');
              const body =
                curSettings?.notificationsPreview === false
                  ? 'Nova mensagem recebida'
                  : p.type === 'e2ee'
                    ? 'Nova mensagem protegida'
                    : String(p.content || 'Nova mídia');

              setShowNotifBanner({
                id: String(p.id || Date.now()),
                type: 'message',
                title,
                body,
                refId: String(p.conversationId || ''),
                isRead: false,
                createdAt: new Date().toISOString(),
              });
              window.setTimeout(() => setShowNotifBanner(null), 3500);

              if (curSettings?.notificationsVibration && navigator.vibrate) {
                navigator.vibrate(120);
              }
              if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                try {
                  new Notification(title, { body });
                } catch {
                  // ignore
                }
              }
            }
          }
        }
        return;
      }

      if (evt.type === 'story:new' || evt.type === 'story:reaction') {
        apiFetch<{ groups: StoryGroup[] }>('/api/stories')
          .then((res) => setStoryGroups(res.groups))
          .catch(() => {});
        return;
      }

      if (evt.type === 'conversation:deleted') {
        const deletedId = String(p.conversationId || '');
        if (deletedId && deletedId === activeConvId) {
          setActiveConvId(null);
        }
        refreshConversations();
        return;
      }

      if (
        evt.type === 'conversation:updated' ||
        evt.type === 'group:join_request' ||
        evt.type === 'contact:request' ||
        evt.type === 'contact:accepted' ||
        evt.type === 'conversation:created'
      ) {
        refreshAllData();
      }
    },
    [activeConvId, refreshAllData, refreshCalls, refreshConversations, webrtc]
  );

  const { sendFrame } = useWebSocket(Boolean(user), handleWsEvent);
  sendFrameRef.current = sendFrame;

  // Bootstrap existing session cookie
  useEffect(() => {
    apiFetch<{
      user: UserProfile;
      settings: UserSettings;
      globalTheme?: ChatThemeConfig;
      chatPreferences?: Record<string, ChatThemeConfig>;
    }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        setSettings(res.settings);
        if (res.settings.pinEnabled) {
          setIsPinLocked(true);
        }
        if (res.globalTheme) setGlobalTheme(res.globalTheme);
        if (res.chatPreferences) setChatPreferences(res.chatPreferences);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  // Auto-lock app when returning from background or after inactivity according to pinAutoLockMinutes
  useEffect(() => {
    const mins = settings?.pinAutoLockMinutes || 0;
    let idleTimer: number | null = null;

    const resetIdleTimer = () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      if (!user || !settings?.pinEnabled || mins <= 0) return;
      idleTimer = window.setTimeout(() => {
        setIsPinLocked(true);
      }, mins * 60_000);
    };

    const onVisibilityChange = () => {
      if (!user || !settings?.pinEnabled) return;
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        if (mins > 0 && hiddenAtRef.current) {
          const elapsed = Date.now() - hiddenAtRef.current;
          if (elapsed >= mins * 60_000) {
            setIsPinLocked(true);
          }
        }
        hiddenAtRef.current = null;
        resetIdleTimer();
      }
    };

    resetIdleTimer();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pointerdown', resetIdleTimer, { passive: true });
    window.addEventListener('keydown', resetIdleTimer);

    return () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointerdown', resetIdleTimer);
      window.removeEventListener('keydown', resetIdleTimer);
    };
  }, [user, settings?.pinEnabled, settings?.pinAutoLockMinutes]);

  // Resolve ?inconid=... QR code deep link once signed in
  useEffect(() => {
    if (!user || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawInconId = params.get('inconid')?.trim();
    if (!rawInconId) return;

    window.history.replaceState(null, '', window.location.pathname);
    apiFetch<{ users: UserProfile[] }>(`/api/users/search?q=${encodeURIComponent(rawInconId)}`)
      .then((res) => {
        const normalized = rawInconId.toUpperCase();
        const match =
          res.users.find((u) => u.inconId.toUpperCase() === normalized) ||
          res.users[0];
        if (match && match.id !== user.id) {
          setProfileUserId(match.id);
        } else if (match && match.id === user.id) {
          setActiveTab('settings');
          setSettingsInitialSubpage('profile');
        }
      })
      .catch(() => {});
  }, [user]);

  // Initialize E2EE keypair & register detected device details when signed in
  useEffect(() => {
    if (!user) {
      setIdentityPrivateKey(null);
      return;
    }
    refreshAllData();
    detectDeviceDetails()
      .then((dev) =>
        apiFetch('/api/sessions/current', {
          method: 'PATCH',
          body: JSON.stringify({
            deviceLabel: dev.deviceLabel,
            deviceType: dev.deviceType,
            osName: dev.osName,
            browserName: dev.browserName,
          }),
        })
      )
      .catch(() => {});
    getOrCreateIdentityKeyPair(user.id)
      .then((pair) => {
        if (!pair) return;
        setIdentityPrivateKey(pair.privateKey);
        if (settings && settings.e2eePublicKey !== pair.publicKeyJwk) {
          apiFetch<{ settings: UserSettings }>('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify({ e2eePublicKey: pair.publicKeyJwk }),
          })
            .then((res) => setSettings(res.settings))
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, [user?.id]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearAuthorizedMediaCache();
    setMemoryAuthToken(null);
    setUser(null);
    setSettings(null);
    setGlobalTheme(DEFAULT_CHAT_THEME);
    setChatPreferences({});
    setActiveConvId(null);
    setConversations([]);
    setIsPinLocked(false);
  };

  const handleStartDirectChat = async (targetUserId: string) => {
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/direct', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      await refreshConversations();
      setActiveTab('chats');
      setActiveConvId(res.conversation.id);
    } catch {
      // ignore
    }
  };

  const handleOpenChatTheme = (conversationId: string) => {
    setSettingsInitialSubpage('themes');
    setSettingsInitialThemeChatId(conversationId);
    setActiveTab('settings');
  };

  if (booting) {
    return (
      <div className="flex h-full items-center justify-center bg-[#F2F2F7] text-black dark:bg-black dark:text-white">
        <div className="flex flex-col items-center gap-3">
          <BrandLogo size="md" />
          <p className="font-display text-sm font-semibold tracking-wide text-[#636366] dark:text-[#98989F]">INCONCHAT</p>
        </div>
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <AuthScreen
        onAuthenticated={({ user: u, settings: s, recoveryCode }) => {
          setUser(u);
          setSettings(s);
          setActiveTab('chats');
          if (recoveryCode) {
            setSignupRecoveryCode(recoveryCode);
            setCopiedSignupRecovery(false);
          }
        }}
      />
    );
  }

  const activeConversation = conversations.find((c) => c.id === activeConvId) || null;
  const activeEffectiveTheme = activeConversation
    ? resolveEffectiveTheme(
        globalTheme,
        chatPreferences[activeConversation.id],
        activeConversation.type === 'group'
      )
    : globalTheme;

  const unreadMessagesCount = conversations.reduce((acc, c) => acc + (c.isArchived ? 0 : c.unreadCount), 0);
  const unseenStoriesCount = storyGroups.filter((g) => g.user.id !== user.id && g.hasUnseen).length;
  const pendingRequestsCount = requests.filter((r) => r.receiver.id === user.id).length;
  const missedCallsCount = notifications.filter((n) => !n.isRead && n.type === 'call').length;

  const showMobileThread = activeTab === 'chats' && Boolean(activeConversation);

  return (
    <MotionConfig reducedMotion={settings.reduceMotion ? 'always' : 'user'}>
      <div className="flex h-full w-full flex-col overflow-hidden bg-[#F2F2F7] text-black dark:bg-black dark:text-white">
        {!isOnline && (
          <div
            role="status"
            aria-live="polite"
            className="pt-safe flex shrink-0 items-center justify-center gap-2 border-b border-black/10 bg-[#FF9500]/15 px-4 py-1.5 text-center text-xs font-semibold text-[#B25E00] dark:border-white/[0.08] dark:text-[#FF9F0A]"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>Sem conexão com a internet · Aguardando reconexão</span>
          </div>
        )}
        {/* Toast Notification Banner */}
        <AnimatePresence>
          {showNotifBanner && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: -20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              onClick={() => {
                if (showNotifBanner.refId) {
                  setActiveTab('chats');
                  setActiveConvId(showNotifBanner.refId);
                }
                setShowNotifBanner(null);
              }}
              className="fixed left-4 right-4 top-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-black/10 bg-white p-3.5 text-left shadow-2xl dark:border-white/[0.1] dark:bg-[#1C1C1E]"
            >
              <Bell className="h-4 w-4 shrink-0 text-black dark:text-white" />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-black dark:text-white">
                  <IosEmojiText text={showNotifBanner.title} />
                </p>
                <p className="truncate text-xs text-[#636366] dark:text-[#98989F]">
                  <IosEmojiText text={showNotifBanner.body} />
                </p>
              </div>
            </motion.button>
          )}
        </AnimatePresence>

        {/* Main Responsive Shell: Desktop Two-Column Split + Mobile Fullscreen */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Navigation Column (Full width on mobile, 390px rail on lg+) */}
          <div
            className={`flex h-full w-full flex-col border-black/10 dark:border-white/[0.06] lg:w-[390px] lg:shrink-0 lg:border-r ${
              showMobileThread ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div className="min-h-0 flex-1 overflow-hidden">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full"
                >
                  {activeTab === 'updates' && (
                    <UpdatesTab
                      currentUser={user}
                      language={settings.language}
                      storyGroups={storyGroups}
                      onRefresh={refreshAllData}
                      onOpenStoryGroup={(idx) => setActiveStoryGroupIdx(idx)}
                    />
                  )}

                  {activeTab === 'calls' && (
                    <CallsTab
                      calls={calls}
                      contacts={contacts}
                      language={settings.language}
                      onBack={() => setActiveTab('chats')}
                      onStartCall={(peer, type) => webrtc.startCall(peer, type)}
                    />
                  )}

                  {activeTab === 'contacts' && (
                    <ContactsTab
                      currentUser={user}
                      contacts={contacts}
                      requests={requests}
                      blockedUsers={blockedUsers}
                      language={settings.language}
                      onContactsChanged={refreshAllData}
                      onStartDirectChat={handleStartDirectChat}
                      onOpenUserProfile={(uid) => setProfileUserId(uid)}
                    />
                  )}

                  {activeTab === 'communities' && (
                    <CommunitiesTab
                      currentUser={user}
                      conversations={conversations}
                      language={settings.language}
                      onOpenConversation={(convId) => {
                        setActiveTab('chats');
                        setActiveConvId(convId);
                      }}
                      onConversationsChanged={refreshConversations}
                    />
                  )}

                  {activeTab === 'chats' && (
                    <ChatsTab
                      conversations={conversations}
                      activeConversationId={activeConvId}
                      currentUserId={user.id}
                      language={settings.language}
                      typingByConv={typingByConv}
                      missedCallsCount={missedCallsCount}
                      onSelectConversation={(id) => {
                        setFocusMessageId(null);
                        setActiveConvId(id);
                      }}
                      onOpenNewChat={() => setNewChatOpen(true)}
                      onOpenCamera={() => setCameraStoryOpen(true)}
                      onOpenSearch={() => setActiveTab('search')}
                      onOpenCalls={() => setActiveTab('calls')}
                      onConversationsUpdated={setConversations}
                      onOpenChatTheme={handleOpenChatTheme}
                      onOpenStarredMessages={() => setStarredModalOpen(true)}
                    />
                  )}

                  {activeTab === 'settings' && (
                    <SettingsTab
                      user={user}
                      settings={settings}
                      globalTheme={globalTheme}
                      chatPreferences={chatPreferences}
                      appIsDark={appIsDark}
                      contacts={contacts}
                      requests={requests}
                      blockedUsers={blockedUsers}
                      conversations={conversations}
                      initialSubpage={settingsInitialSubpage}
                      initialThemeChatId={settingsInitialThemeChatId}
                      onConsumedInitialSubpage={() => {
                        setSettingsInitialSubpage(null);
                        setSettingsInitialThemeChatId(null);
                      }}
                      onProfileUpdated={(updatedUser) => {
                        setUser(updatedUser);
                        refreshAllData();
                      }}
                      onSettingsUpdated={setSettings}
                      onThemesUpdated={({ globalTheme: nextGlobal, chatPreferences: nextPrefs }) => {
                        setGlobalTheme(nextGlobal);
                        setChatPreferences(nextPrefs);
                      }}
                      onContactsChanged={refreshAllData}
                      onConversationsChanged={refreshConversations}
                      onStartChatWithUser={handleStartDirectChat}
                      onOpenUserProfile={(uid) => setProfileUserId(uid)}
                      onOpenStarredMessages={() => setStarredModalOpen(true)}
                      onLockApp={() => setIsPinLocked(true)}
                      onLogout={handleLogout}
                    />
                  )}

                  {activeTab === 'search' && (
                    <SearchTab
                      currentUserId={user.id}
                      contacts={contacts}
                      requests={requests}
                      language={settings.language}
                      onBack={() => setActiveTab('chats')}
                      onOpenConversation={(convId, msgId) => {
                        setFocusMessageId(msgId || null);
                        setActiveTab('chats');
                        setActiveConvId(convId);
                      }}
                      onStartDirectChat={handleStartDirectChat}
                      onOpenUserProfile={(uid) => setProfileUserId(uid)}
                      onContactsChanged={refreshAllData}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Bottom Tab Bar (Hidden in mobile active thread so it never blocks composer/keyboard) */}
            {!showMobileThread && (
              <BottomTabBar
                activeTab={activeTab}
                language={settings.language}
                onSelectTab={(tab) => setActiveTab(tab)}
                badges={{
                  chats: unreadMessagesCount,
                  updates: unseenStoriesCount,
                  settings: pendingRequestsCount,
                }}
              />
            )}
          </div>

          {/* Right Detail / Thread Workspace */}
          <main
            className={`min-h-0 flex-1 flex-col bg-[#F2F2F7] dark:bg-black ${
              showMobileThread ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <AnimatePresence mode="wait" initial={false}>
              {activeConversation ? (
                <motion.div
                  key={activeConversation.id}
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="flex h-full min-h-0 flex-1 flex-col"
                >
                  <ChatThread
                    conversation={activeConversation}
                    allConversations={conversations}
                    contacts={contacts}
                    currentUser={user}
                    identityPrivateKey={identityPrivateKey}
                    effectiveTheme={activeEffectiveTheme}
                    appIsDark={appIsDark}
                    enterToSend={settings.enterToSend}
                    compressMedia={settings.compressMedia}
                    notificationsSound={settings.notificationsSound}
                    autoDownloadWifi={settings.autoDownloadWifi}
                    autoDownloadMobile={settings.autoDownloadMobile}
                    saveToGallery={settings.saveToGallery}
                    focusMessageId={focusMessageId}
                    onConsumedFocusMessage={() => setFocusMessageId(null)}
                    typingUserName={typingByConv[activeConversation.id]}
                    incomingMessagesVersion={incomingMsgVersion}
                    onBack={() => setActiveConvId(null)}
                    onTyping={(isTyping) =>
                      sendFrame(isTyping ? 'typing:start' : 'typing:stop', {
                        conversationId: activeConversation.id,
                      })
                    }
                    onStartCall={(peer, type, convId) => webrtc.startCall(peer, type, convId)}
                    onConversationUpdated={refreshConversations}
                    onLeaveConversation={() => {
                      setActiveConvId(null);
                      refreshAllData();
                    }}
                    onOpenChatTheme={handleOpenChatTheme}
                    onOpenDirectUser={handleStartDirectChat}
                    onOpenUserProfile={(uid) => setProfileUserId(uid)}
                    onOpenPrivacySettings={() => {
                      setActiveConvId(null);
                      setSettingsInitialSubpage('privacy');
                      setActiveTab('settings');
                    }}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="empty-workspace"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  className="flex h-full flex-col items-center justify-center px-8 text-center"
                >
                  <div className="mb-4">
                    <BrandLogo size="lg" />
                  </div>
                  <h2 className="font-display text-lg font-bold text-black dark:text-white">INCONCHAT</h2>
                  <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#636366] dark:text-[#98989F]">
                    Selecione uma conversa à esquerda ou inicie um novo chat pelo seu INCONID{' '}
                    <span className="font-mono-tabular text-black dark:text-white">{user.inconId}</span>.
                  </p>
                  <p className="mt-3 text-[11px] font-medium text-[#8E8E93]">Dono: Rinzler</p>
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </div>

        {/* Modals & Overlays */}
        {newChatOpen && (
          <NewChatModal
            contacts={contacts}
            onClose={() => setNewChatOpen(false)}
            onConversationReady={(conv) => {
              refreshConversations();
              setActiveTab('chats');
              setActiveConvId(conv.id);
            }}
            onContactsChanged={refreshAllData}
            onOpenUserProfile={(uid) => setProfileUserId(uid)}
          />
        )}

        {cameraStoryOpen && (
          <StoryComposerModal
            initialMode="camera"
            onClose={() => setCameraStoryOpen(false)}
            onPublished={() => {
              setCameraStoryOpen(false);
              refreshAllData();
            }}
          />
        )}

        <AnimatePresence>
          {starredModalOpen && (
            <StarredMessagesModal
              onOpenConversation={(convId, msgId) => {
                setFocusMessageId(msgId || null);
                setActiveTab('chats');
                setActiveConvId(convId);
              }}
              onClose={() => setStarredModalOpen(false)}
            />
          )}
        </AnimatePresence>

        {activeStoryGroupIdx !== null && (
          <StoryViewer
            groups={storyGroups}
            initialGroupIndex={activeStoryGroupIdx}
            currentUserId={user.id}
            onClose={() => setActiveStoryGroupIdx(null)}
            onChanged={refreshAllData}
            onOpenChat={(convId) => {
              setFocusMessageId(null);
              setActiveTab('chats');
              setActiveConvId(convId);
            }}
          />
        )}

        <AnimatePresence>
          {profileUserId && (
            <UserProfileModal
              userId={profileUserId}
              currentUserId={user.id}
              onClose={() => setProfileUserId(null)}
              onStartChat={handleStartDirectChat}
              onStartCall={(peer, type) => webrtc.startCall(peer, type)}
              onChanged={refreshAllData}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {signupRecoveryCode && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-5"
            >
              <motion.div
                initial={{ scale: 0.94, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.94, opacity: 0 }}
                className="w-full max-w-sm rounded-3xl border border-black/10 bg-white p-6 text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-black text-white dark:bg-white dark:text-black">
                  <KeyRound className="h-5 w-5" />
                </div>
                <h2 className="font-display text-lg font-bold">Salve seu código de recuperação</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#636366] dark:text-[#98989F]">
                  Este código único permite redefinir sua senha caso você a esqueça. Ele não será mostrado novamente após fechar esta janela.
                </p>
                <div className="mt-4 flex items-center justify-between rounded-2xl border border-black/10 bg-[#F2F2F7] px-4 py-3 dark:border-white/10 dark:bg-[#2C2C2E]">
                  <span className="font-mono-tabular text-sm font-bold tracking-wider">{signupRecoveryCode}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(signupRecoveryCode);
                      setCopiedSignupRecovery(true);
                      window.setTimeout(() => setCopiedSignupRecovery(false), 1800);
                    }}
                    className="flex items-center gap-1 rounded-xl bg-black px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                  >
                    {copiedSignupRecovery ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedSignupRecovery ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSignupRecoveryCode(null)}
                  className="mt-4 min-h-[46px] w-full rounded-2xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
                >
                  Já salvei meu código
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {webrtc.activeCall && (
          <CallOverlay
            call={webrtc.activeCall}
            localStream={webrtc.localStream}
            remoteStream={webrtc.remoteStream}
            micMuted={webrtc.micMuted}
            cameraOff={webrtc.cameraOff}
            isScreenSharing={webrtc.isScreenSharing}
            screenShareQuality={webrtc.screenShareQuality}
            onAccept={webrtc.acceptIncomingCall}
            onDecline={webrtc.declineIncomingCall}
            onHangup={webrtc.hangupCall}
            onDismiss={webrtc.dismissCallOverlay}
            onToggleMic={webrtc.toggleMic}
            onToggleCamera={webrtc.toggleCamera}
            onSwitchCamera={webrtc.switchCamera}
            onToggleScreenShare={webrtc.toggleScreenShare}
            onChangeScreenShareQuality={webrtc.changeScreenShareQuality}
          />
        )}

        <AnimatePresence>
          {isPinLocked && settings.pinEnabled && (
            <PinLockOverlay
              user={user}
              onUnlocked={() => setIsPinLocked(false)}
              onLogout={handleLogout}
            />
          )}
        </AnimatePresence>

      </div>
    </MotionConfig>
  );
}
