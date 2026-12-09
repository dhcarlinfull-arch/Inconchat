import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  BellRing,
  Camera,
  Check,
  ChevronLeft,
  Clock,
  Copy,
  Download,
  Fingerprint,
  HardDrive,
  HelpCircle,
  KeyRound,
  Laptop,
  Lock,
  MessageCircle,
  Mic,
  Monitor,
  MonitorSmartphone,
  Palette,
  Pencil,
  QrCode,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smile,
  Smartphone,
  Star,
  Tablet,
  Trash2,
  Upload,
  UserPlus,
  UserX,
  Video,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { apiFetch } from '../lib/api.ts';
import { detectDeviceDetails } from '../lib/deviceDetect.ts';
import { computeKeyFingerprint } from '../lib/e2ee.ts';
import { formatConversationDate, formatFileSize } from '../lib/format.ts';
import { isVideoMedia, useAuthorizedMediaUrl } from '../lib/media.ts';
import {
  isWebPushSupported,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
} from '../lib/pushClient.ts';
import type {
  AppLanguage,
  AppThemeMode,
  ContactItem,
  ContactRequestItem,
  ConversationSummary,
  SessionInfo,
  StorageStats,
  UserProfile,
  UserSettings,
} from '../types.ts';
import { AboutInconIdModal } from './AboutInconIdModal.tsx';
import { AnimatedProfileBanner } from './AnimatedProfileBanner.tsx';
import { Avatar } from './Avatar.tsx';
import { BrandLogo } from './BrandLogo.tsx';
import { CloudflareDeployCard } from './CloudflareDeployCard.tsx';
import { InconIdCardModal } from './InconIdCardModal.tsx';
import { ProfilePhotoEditorModal } from './ProfilePhotoEditorModal.tsx';
import { StatusEmojiModal } from './StatusEmojiModal.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

export type SettingsSubpageId =
  | 'profile'
  | 'account'
  | 'privacy'
  | 'security'
  | 'notifications'
  | 'chats'
  | 'themes'
  | 'app_theme'
  | 'storage'
  | 'network'
  | 'language'
  | 'accessibility'
  | 'contacts'
  | 'groups'
  | 'stories'
  | 'calls'
  | 'devices'
  | 'help'
  | 'about'
  | 'export_delete';

interface SubpageShellProps {
  title: string;
  onBack: () => void;
  feedback?: string | null;
  error?: string | null;
  children: ReactNode;
}

export function SubpageShell({ title, onBack, feedback, error, children }: SubpageShellProps) {
  return (
    <div className="flex h-full flex-col bg-[#F2F2F7] text-black dark:bg-black dark:text-white">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-black/10 bg-[#F2F2F7]/90 px-3 py-3.5 backdrop-blur-xl dark:border-white/[0.08] dark:bg-black/90">
        <button
          type="button"
          onClick={onBack}
          className="flex min-w-[72px] items-center gap-0.5 text-sm font-semibold text-[#007AFF] dark:text-[#0A84FF]"
        >
          <ChevronLeft className="h-5 w-5" />
          <span>Voltar</span>
        </button>
        <h1 className="truncate text-base font-semibold">{title}</h1>
        <div className="min-w-[72px]" />
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-28 pt-4 lg:pb-8">
        {feedback && (
          <div className="rounded-xl border border-black/15 bg-black/5 px-4 py-2.5 text-xs font-medium text-black dark:border-white/15 dark:bg-white/10 dark:text-white">
            {feedback}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/15 px-4 py-2.5 text-xs font-medium text-[#D92D20] dark:text-[#FF453A]">
            {error}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

function IosToggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div className="flex min-h-[54px] items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {description && <p className="mt-0.5 text-xs text-[#636366] dark:text-[#98989F]">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        style={checked ? { backgroundColor: 'var(--ios-switch-bg, #20C878)' } : undefined}
        className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors duration-200 ${
          checked ? 'ring-1 ring-black/10 dark:ring-white/15' : 'bg-black/15 dark:bg-[#3A3A3C]'
        }`}
      >
        <span
          style={checked ? { backgroundColor: 'var(--ios-switch-thumb, #FFFFFF)' } : undefined}
          className={`block h-5 w-5 rounded-full shadow-sm transition-transform duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0 bg-white'
          }`}
        />
      </button>
    </div>
  );
}

interface SubpageRouterProps {
  subpage: Exclude<SettingsSubpageId, 'themes'>;
  user: UserProfile;
  settings: UserSettings;
  contacts: ContactItem[];
  requests: ContactRequestItem[];
  blockedUsers: UserProfile[];
  conversations: ConversationSummary[];
  onBack: () => void;
  onNavigate: (id: SettingsSubpageId) => void;
  onProfileUpdated: (user: UserProfile) => void;
  onSettingsUpdated: (settings: UserSettings) => void;
  onContactsChanged: () => void;
  onConversationsChanged: () => void;
  onStartChatWithUser: (userId: string) => void;
  onOpenUserProfile?: (userId: string) => void;
  onOpenStarredMessages?: () => void;
  onLockApp?: () => void;
  onLogout: () => void;
}

export function SettingsSubpageRouter({
  subpage,
  user,
  settings,
  contacts,
  requests,
  blockedUsers,
  conversations,
  onBack,
  onNavigate,
  onProfileUpdated,
  onSettingsUpdated,
  onContactsChanged,
  onConversationsChanged,
  onStartChatWithUser,
  onOpenUserProfile,
  onOpenStarredMessages,
  onLockApp,
  onLogout,
}: SubpageRouterProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toast = (msg: string) => {
    setError(null);
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2600);
  };

  const updateSetting = async (patch: Partial<UserSettings>, msg = 'Alteração salva.') => {
    setError(null);
    const previousSettings = settings;
    onSettingsUpdated({ ...settings, ...patch });
    try {
      const res = await apiFetch<{ settings: UserSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onSettingsUpdated(res.settings);
      toast(msg);
    } catch (err) {
      onSettingsUpdated(previousSettings);
      setError(err instanceof Error ? err.message : 'Erro ao salvar.');
    }
  };

  // Profile state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username || '');
  const [bio, setBio] = useState(user.bio);
  const [savingProfile, setSavingProfile] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [photoEditorOpen, setPhotoEditorOpen] = useState(false);
  const [bannerEditorOpen, setBannerEditorOpen] = useState(false);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [idCardOpen, setIdCardOpen] = useState(false);
  const [aboutInconIdOpen, setAboutInconIdOpen] = useState(false);
  const { resolvedUrl: resolvedBannerUrl, mimeType: bannerMime } = useAuthorizedMediaUrl(user.bannerUrl || null);
  const isBannerVideo = isVideoMedia(user.bannerUrl || null, bannerMime);
  const isBannerGif = Boolean(bannerMime === 'image/gif' || (user.bannerUrl && /\.gif(\?|$)/i.test(user.bannerUrl)));

  const { canInstall, isInstalled, promptInstall } = usePWAInstall();

  // Account state
  const [newEmail, setNewEmail] = useState(user.email || '');
  const [emailPassword, setEmailPassword] = useState('');
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [generatingRecovery, setGeneratingRecovery] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [requestedVerifyCode, setRequestedVerifyCode] = useState<string | null>(null);
  const [verifyingBusy, setVerifyingBusy] = useState(false);

  // Security / Sessions / PIN
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [deviceNameInput, setDeviceNameInput] = useState('');
  const [detectingDevice, setDetectingDevice] = useState(false);
  const [pinMode, setPinMode] = useState<'idle' | 'create' | 'change' | 'remove'>('idle');
  const [pinCurrent, setPinCurrent] = useState('');
  const [pinNew, setPinNew] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  // Storage
  const [storage, setStorage] = useState<StorageStats | null>(null);

  // Contacts & Groups
  const [addInconId, setAddInconId] = useState('');
  const [contactsTab, setContactsTab] = useState<'all' | 'incoming' | 'sent' | 'blocked'>('all');
  const [groupInviteCode, setGroupInviteCode] = useState('');

  // Notifications browser permission & Web Push
  const [browserNotifPerm, setBrowserNotifPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  // Stories privacy
  const [storyPrivacyMode, setStoryPrivacyMode] = useState<UserSettings['privacyStories']>(settings.privacyStories);
  const [exceptIds, setExceptIds] = useState<string[]>([]);
  const [onlyIds, setOnlyIds] = useState<string[]>([]);
  const [mutedStoryUsers, setMutedStoryUsers] = useState<Array<{ id: string; displayName: string; avatarUrl: string | null; inconId: string }>>([]);

  // Calls permissions
  const [micPerm, setMicPerm] = useState<string>('Desconhecido');
  const [camPerm, setCamPerm] = useState<string>('Desconhecido');

  // Help FAQ & Health
  const [helpQuery, setHelpQuery] = useState('');
  const [healthStatus, setHealthStatus] = useState<string | null>(null);

  // Delete & Restore account
  const [deletePassword, setDeletePassword] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDisplayName(user.displayName);
    setUsername(user.username || '');
    setBio(user.bio);
    setNewEmail(user.email || '');
  }, [user]);

  useEffect(() => {
    if ((subpage === 'security' || subpage === 'devices') && settings.e2eePublicKey) {
      computeKeyFingerprint(settings.e2eePublicKey).then(setFingerprint).catch(() => {});
    }
    if (subpage === 'devices' || subpage === 'security') {
      apiFetch<{ sessions: SessionInfo[] }>('/api/sessions')
        .then((r) => setSessions(r.sessions))
        .catch(() => {});
    }
    if (subpage === 'storage') {
      apiFetch<StorageStats>('/api/storage')
        .then(setStorage)
        .catch(() => {});
    }
    if (subpage === 'stories') {
      apiFetch<{
        privacyMode: UserSettings['privacyStories'];
        exceptUserIds: string[];
        onlyUserIds: string[];
        mutedUsers: Array<{ id: string; displayName: string; avatarUrl: string | null; inconId: string }>;
      }>('/api/stories/privacy')
        .then((r) => {
          setStoryPrivacyMode(r.privacyMode);
          setExceptIds(r.exceptUserIds);
          setOnlyIds(r.onlyUserIds);
          setMutedStoryUsers(r.mutedUsers);
        })
        .catch(() => {});
    }
    if (subpage === 'notifications' && isWebPushSupported()) {
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => setPushSubscribed(Boolean(sub)))
        .catch(() => {});
    }
    if (subpage === 'calls' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((s) => setMicPerm(s.state))
        .catch(() => {});
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((s) => setCamPerm(s.state))
        .catch(() => {});
    }
  }, [subpage, settings.e2eePublicKey]);

  // ---------------------------------------------------------------------------
  // 1. PERFIL
  // ---------------------------------------------------------------------------
  if (subpage === 'profile') {
    const handleSaveProfile = async () => {
      setSavingProfile(true);
      setError(null);
      try {
        const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
          method: 'PATCH',
          body: JSON.stringify({
            displayName,
            username: username.trim() ? username.trim().toLowerCase() : null,
            bio,
          }),
        });
        onProfileUpdated(res.user);
        toast('Perfil atualizado.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao salvar perfil.');
      } finally {
        setSavingProfile(false);
      }
    };

    return (
      <SubpageShell title="Perfil" onBack={onBack} feedback={feedback} error={error}>
        <div className="overflow-hidden rounded-2xl border border-black/5 bg-white dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          {/* Animated / Photo Profile Banner */}
          <div className="relative h-28 w-full overflow-hidden">
            <AnimatedProfileBanner
              src={resolvedBannerUrl}
              isVideo={isBannerVideo}
              isGif={isBannerGif}
              alt="Banner do perfil"
              className="h-28"
              showDefaultAnimated
            />
            <div className="absolute right-3 top-3 z-10 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setBannerEditorOpen(true)}
                className="flex min-h-[32px] items-center gap-1.5 rounded-full bg-black/65 px-3 text-[11px] font-semibold text-white backdrop-blur-md hover:bg-black/80"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{user.bannerUrl ? 'Alterar banner' : 'Banner animado'}</span>
              </button>
            </div>
          </div>

          <div className="-mt-10 flex flex-col items-center px-6 pb-6">
          <div className="relative">
            <button
              type="button"
              onClick={() => setPhotoEditorOpen(true)}
              aria-label="Editar foto de perfil"
              className="block rounded-full border-4 border-white bg-white transition-transform active:scale-95 dark:border-[#1C1C1E] dark:bg-[#1C1C1E]"
            >
              <Avatar src={user.avatarUrl} name={user.displayName} size="xl" />
            </button>
            <button
              type="button"
              onClick={() => setPhotoEditorOpen(true)}
              aria-label="Alterar foto de perfil"
              className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-black text-white dark:border-[#1C1C1E] dark:bg-white dark:text-black"
            >
              <Camera className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setPhotoEditorOpen(true)}
            className="mt-2.5 text-xs font-semibold text-black hover:opacity-75 dark:text-white"
          >
            Editar foto ou câmera
          </button>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(user.inconId);
                setCopiedId(true);
                window.setTimeout(() => setCopiedId(false), 1800);
              }}
              className="flex items-center gap-1.5 rounded-full bg-black/5 px-3.5 py-1.5 text-xs font-medium dark:bg-[#2C2C2E]"
            >
              <span className="font-mono-tabular">{user.inconId}</span>
              {copiedId ? <Check className="h-3.5 w-3.5 text-black dark:text-white" /> : <Copy className="h-3.5 w-3.5 text-[#8E8E93]" />}
            </button>
            <button
              type="button"
              onClick={() => setIdCardOpen(true)}
              className="flex items-center gap-1.5 rounded-full bg-black px-3.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>Cartão INCONID</span>
            </button>
          </div>
          </div>
        </div>

        {/* Status with Emoji */}
        <button
          type="button"
          onClick={() => setStatusModalOpen(true)}
          className="flex min-h-[54px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 py-3 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/5 text-lg dark:bg-[#2C2C2E]">
              {user.statusEmoji ? <IosEmoji char={user.statusEmoji} size={22} /> : <Smile className="h-4 w-4 text-[#8E8E93]" />}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#8E8E93]">Status atual</p>
              <p className="truncate text-sm font-medium text-black dark:text-white">
                <IosEmojiText text={user.statusText || (user.statusEmoji ? 'Status definido' : 'Definir status com emoji')} />
              </p>
            </div>
          </div>
          <span className="shrink-0 text-xs font-semibold text-[#8E8E93]">Alterar</span>
        </button>

        <div className="space-y-3 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#8E8E93]">Nome</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="min-h-[44px] w-full rounded-xl bg-black/5 px-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#8E8E93]">Nome de usuário (@)</label>
            <div className="flex min-h-[44px] items-center rounded-xl bg-black/5 px-3.5 dark:bg-[#2C2C2E]">
              <span className="mr-1 text-sm font-semibold text-[#8E8E93]">@</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase())}
                placeholder="nome_unico"
                maxLength={24}
                className="w-full bg-transparent text-sm focus:outline-none"
              />
            </div>
            <p className="mt-1 text-[11px] text-[#8E8E93]">
              3 a 24 caracteres (letras minúsculas, números ou _). Permite ser encontrado sem expor seu e-mail.
            </p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#8E8E93]">Recado / Biografia</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Escreva uma breve apresentação..."
              className="w-full resize-none rounded-xl bg-black/5 p-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
            />
          </div>
          <button
            type="button"
            disabled={savingProfile}
            onClick={handleSaveProfile}
            className="min-h-[46px] w-full rounded-xl bg-black text-sm font-semibold text-white dark:bg-white dark:text-black disabled:opacity-50"
          >
            {savingProfile ? 'Salvando...' : 'Salvar alterações'}
          </button>
        </div>

        <AnimatePresence>
          {photoEditorOpen && (
            <ProfilePhotoEditorModal
              currentAvatarUrl={user.avatarUrl}
              subjectName={user.displayName}
              allowRemove={Boolean(user.avatarUrl)}
              onUpdated={(updated) => {
                onProfileUpdated(updated);
                toast('Foto de perfil atualizada.');
              }}
              onClose={() => setPhotoEditorOpen(false)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {bannerEditorOpen && (
            <ProfilePhotoEditorModal
              currentAvatarUrl={user.bannerUrl || null}
              subjectName={user.displayName}
              title="Banner do perfil"
              purpose="banner"
              aspectShape="banner"
              allowRemove={Boolean(user.bannerUrl)}
              onUpdated={(updated) => {
                onProfileUpdated(updated);
                toast(updated.bannerUrl ? 'Banner do perfil atualizado.' : 'Banner removido.');
              }}
              onClose={() => setBannerEditorOpen(false)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {statusModalOpen && (
            <StatusEmojiModal
              currentEmoji={user.statusEmoji}
              currentText={user.statusText}
              onUpdated={(updated) => {
                onProfileUpdated(updated);
                toast('Status atualizado.');
              }}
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
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. CONTA
  // ---------------------------------------------------------------------------
  if (subpage === 'account') {
    const handleUpdateEmail = async () => {
      setError(null);
      try {
        const res = await apiFetch<{ user: UserProfile }>('/api/auth/email', {
          method: 'PATCH',
          body: JSON.stringify({ email: newEmail, password: emailPassword }),
        });
        onProfileUpdated(res.user);
        setEmailPassword('');
        toast('E-mail atualizado com sucesso.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao atualizar e-mail.');
      }
    };

    const handleChangePassword = async () => {
      setError(null);
      if (newPwd !== confirmPwd) {
        setError('A confirmação da nova senha não confere.');
        return;
      }
      try {
        await apiFetch('/api/auth/password', {
          method: 'POST',
          body: JSON.stringify({ currentPassword: curPwd, newPassword: newPwd }),
        });
        setCurPwd('');
        setNewPwd('');
        setConfirmPwd('');
        toast('Senha atualizada com segurança.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao alterar senha.');
      }
    };

    const handleGenerateRecoveryCode = async () => {
      setGeneratingRecovery(true);
      setError(null);
      try {
        const res = await apiFetch<{ recoveryCode: string }>('/api/auth/recovery-code', { method: 'POST' });
        setRecoveryCode(res.recoveryCode);
        toast('Novo código de recuperação gerado.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao gerar código.');
      } finally {
        setGeneratingRecovery(false);
      }
    };

    const handleRequestVerification = async () => {
      setVerifyingBusy(true);
      setError(null);
      try {
        const res = await apiFetch<{
          ok?: boolean;
          alreadyVerified?: boolean;
          verificationCode?: string;
        }>('/api/auth/verify/request', { method: 'POST' });
        if (res.alreadyVerified) {
          onProfileUpdated({ ...user, emailVerified: true });
          toast('Sua conta já está verificada.');
        } else {
          setRequestedVerifyCode(res.verificationCode || null);
          toast('Código de verificação gerado.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao solicitar verificação.');
      } finally {
        setVerifyingBusy(false);
      }
    };

    const handleConfirmVerification = async () => {
      if (!verifyCodeInput.trim()) return;
      setVerifyingBusy(true);
      setError(null);
      try {
        const res = await apiFetch<{ ok: boolean; user: UserProfile }>('/api/auth/verify/confirm', {
          method: 'POST',
          body: JSON.stringify({ code: verifyCodeInput.trim() }),
        });
        onProfileUpdated(res.user);
        setRequestedVerifyCode(null);
        setVerifyCodeInput('');
        toast('E-mail verificado com sucesso.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Código inválido ou expirado.');
      } finally {
        setVerifyingBusy(false);
      }
    };

    return (
      <SubpageShell title="Conta" onBack={onBack} feedback={feedback} error={error}>
        <>
            <div className="space-y-3 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-[#8E8E93]">Verificação da conta</p>
                  <p className="font-mono-tabular mt-0.5 text-sm font-semibold">{user.inconId}</p>
                </div>
                <span
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    user.emailVerified
                      ? 'bg-black/10 text-black dark:bg-white/15 dark:text-white'
                      : 'bg-[#FF9F0A]/15 text-[#FF9F0A]'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{user.emailVerified ? 'Verificada' : 'Pendente'}</span>
                </span>
              </div>
              <p className="text-xs text-[#8E8E93]">
                {user.email ? `${user.email} · ` : ''}Conta registrada em {formatConversationDate(user.createdAt)}.
              </p>

              {!user.emailVerified && user.email && (
                <div className="space-y-2 border-t border-black/5 pt-3 dark:border-white/[0.06]">
                  {requestedVerifyCode && (
                    <div className="rounded-xl bg-black/5 px-3 py-2 text-xs dark:bg-[#2C2C2E]">
                      Código de verificação: <span className="font-mono-tabular font-bold">{requestedVerifyCode}</span>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={verifyCodeInput}
                      onChange={(e) => setVerifyCodeInput(e.target.value.replace(/\D/g, ''))}
                      placeholder="Código de 6 dígitos"
                      className="font-mono-tabular min-h-[40px] flex-1 rounded-xl bg-black/5 px-3 text-xs focus:outline-none dark:bg-[#2C2C2E]"
                    />
                    <button
                      type="button"
                      disabled={verifyingBusy || verifyCodeInput.length < 6}
                      onClick={handleConfirmVerification}
                      className="min-h-[40px] rounded-xl bg-black px-3.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
                    >
                      Confirmar
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={verifyingBusy}
                    onClick={handleRequestVerification}
                    className="min-h-[38px] w-full rounded-xl bg-black/5 text-xs font-semibold text-black hover:bg-black/10 disabled:opacity-50 dark:bg-[#2C2C2E] dark:text-white"
                  >
                    {verifyingBusy ? 'Gerando código...' : 'Solicitar código de verificação'}
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2.5 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <h2 className="text-sm font-semibold">Alterar e-mail</h2>
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="Novo e-mail"
                className="min-h-[42px] w-full rounded-xl bg-black/5 px-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
              />
              <input
                type="password"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                placeholder="Sua senha atual para confirmar"
                className="min-h-[42px] w-full rounded-xl bg-black/5 px-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
              />
              <button
                type="button"
                onClick={handleUpdateEmail}
                className="min-h-[42px] w-full rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
              >
                Atualizar e-mail
              </button>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <h2 className="text-sm font-semibold">Alterar senha</h2>
              <input
                type="password"
                value={curPwd}
                onChange={(e) => setCurPwd(e.target.value)}
                placeholder="Senha atual"
                className="min-h-[42px] w-full rounded-xl bg-black/5 px-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
              />
              <input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="Nova senha (mínimo 8 caracteres)"
                className="min-h-[42px] w-full rounded-xl bg-black/5 px-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
              />
              <input
                type="password"
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                placeholder="Confirmar nova senha"
                className="min-h-[42px] w-full rounded-xl bg-black/5 px-3.5 text-sm focus:outline-none dark:bg-[#2C2C2E]"
              />
              <button
                type="button"
                onClick={handleChangePassword}
                className="min-h-[42px] w-full rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
              >
                Atualizar senha
              </button>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <h2 className="text-sm font-semibold">Código de recuperação de conta</h2>
              <p className="text-xs leading-relaxed text-[#8E8E93]">
                Use este código único na tela de entrada (“Esqueci minha senha”) caso perca acesso. Gerar um novo substitui o código anterior.
              </p>
              {recoveryCode && (
                <div className="rounded-xl border border-black/10 bg-black/5 p-3 dark:border-white/10 dark:bg-[#2C2C2E]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-sm font-bold tracking-wider">{recoveryCode}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(recoveryCode);
                        setCopiedRecovery(true);
                        window.setTimeout(() => setCopiedRecovery(false), 1800);
                      }}
                      className="flex items-center gap-1 rounded-lg bg-black px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                    >
                      {copiedRecovery ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedRecovery ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#8E8E93]">
                    Guarde em local seguro — este código não será exibido novamente.
                  </p>
                </div>
              )}
              <button
                type="button"
                disabled={generatingRecovery}
                onClick={handleGenerateRecoveryCode}
                className="min-h-[42px] w-full rounded-xl border border-black/15 bg-black/5 text-xs font-semibold text-black hover:bg-black/10 disabled:opacity-50 dark:border-white/15 dark:bg-[#2C2C2E] dark:text-white"
              >
                {generatingRecovery ? 'Gerando...' : 'Gerar novo código de recuperação'}
              </button>
            </div>
        </>

        <button
          type="button"
          onClick={() => setAboutInconIdOpen(true)}
          className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-sm font-medium text-black dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:text-white"
        >
          <span className="flex items-center gap-2.5">
            <Fingerprint className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
            <span>Sobre o INCONID</span>
          </span>
          <ChevronLeft className="h-4 w-4 rotate-180 text-[#8E8E93]" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('export_delete')}
          className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-sm font-medium text-[#FF453A] dark:border-white/[0.06] dark:bg-[#1C1C1E]"
        >
          <span>Solicitar dados ou encerrar conta</span>
          <ChevronLeft className="h-4 w-4 rotate-180 text-[#8E8E93]" />
        </button>

        <AnimatePresence>
          {aboutInconIdOpen && (
            <AboutInconIdModal inconId={user.inconId} onClose={() => setAboutInconIdOpen(false)} />
          )}
        </AnimatePresence>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 3. PRIVACIDADE
  // ---------------------------------------------------------------------------
  if (subpage === 'privacy') {
    const handleUnblock = async (id: string) => {
      try {
        await apiFetch(`/api/blocks/${id}`, { method: 'DELETE' });
        onContactsChanged();
        toast('Contato desbloqueado.');
      } catch {
        // ignore
      }
    };

    return (
      <SubpageShell title="Privacidade" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2">
            <span className="text-sm font-medium">Visto por último</span>
            <select
              value={settings.privacyLastSeen}
              onChange={(e) => updateSetting({ privacyLastSeen: e.target.value as UserSettings['privacyLastSeen'] })}
              className="min-h-[36px] rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
            >
              <option value="everyone" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Todos</option>
              <option value="contacts" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Meus contatos</option>
              <option value="nobody" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Ninguém</option>
            </select>
          </div>

          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2">
            <span className="text-sm font-medium">Status online</span>
            <select
              value={settings.privacyOnline}
              onChange={(e) => updateSetting({ privacyOnline: e.target.value as UserSettings['privacyOnline'] })}
              className="min-h-[36px] rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
            >
              <option value="everyone" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Todos</option>
              <option value="same_as_last_seen" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Mesmo que Visto por último</option>
            </select>
          </div>

          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2">
            <span className="text-sm font-medium">Foto do perfil</span>
            <select
              value={settings.privacyPhoto}
              onChange={(e) => updateSetting({ privacyPhoto: e.target.value as UserSettings['privacyPhoto'] })}
              className="min-h-[36px] rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
            >
              <option value="everyone" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Todos</option>
              <option value="contacts" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Meus contatos</option>
              <option value="nobody" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Ninguém</option>
            </select>
          </div>

          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2">
            <span className="text-sm font-medium">Recado / Biografia</span>
            <select
              value={settings.privacyAbout}
              onChange={(e) => updateSetting({ privacyAbout: e.target.value as UserSettings['privacyAbout'] })}
              className="min-h-[36px] rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
            >
              <option value="everyone" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Todos</option>
              <option value="contacts" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Meus contatos</option>
              <option value="nobody" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Ninguém</option>
            </select>
          </div>

          <div className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">Descoberta do perfil</p>
              <p className="text-[11px] text-[#636366] dark:text-[#98989F]">Controla se você aparece em pesquisas por nome</p>
            </div>
            <select
              value={settings.profileVisibility || 'public'}
              onChange={(e) =>
                updateSetting({ profileVisibility: e.target.value as 'public' | 'private' })
              }
              className="min-h-[36px] shrink-0 rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
            >
              <option value="public" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Público</option>
              <option value="private" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Somente INCONID</option>
            </select>
          </div>

          <IosToggle
            label="Confirmações de leitura"
            description="Se desativadas, você também não verá confirmações de outras pessoas."
            checked={settings.privacyReadReceipts}
            onChange={(val) => updateSetting({ privacyReadReceipts: val })}
          />
        </div>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <h2 className="mb-2 text-sm font-semibold">Contatos bloqueados ({blockedUsers.length})</h2>
          {blockedUsers.length === 0 ? (
            <p className="text-xs text-[#8E8E93]">Nenhum usuário bloqueado no momento.</p>
          ) : (
            <div className="divide-y divide-black/5 dark:divide-white/[0.06]">
              {blockedUsers.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar src={b.avatarUrl} name={b.displayName} size="xs" />
                    <span className="text-sm font-medium">{b.displayName}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUnblock(b.id)}
                    className="text-xs font-semibold text-black dark:text-white"
                  >
                    Desbloquear
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 4. SEGURANÇA
  // ---------------------------------------------------------------------------
  if (subpage === 'security') {
    const resetPinForm = () => {
      setPinMode('idle');
      setPinCurrent('');
      setPinNew('');
      setPinConfirm('');
    };

    const handleSavePin = async () => {
      setError(null);
      if (!/^\d{4,6}$/.test(pinNew)) {
        setError('O PIN deve conter entre 4 e 6 dígitos numéricos.');
        return;
      }
      if (pinNew !== pinConfirm) {
        setError('A confirmação do PIN não confere.');
        return;
      }
      setPinBusy(true);
      try {
        const res = await apiFetch<{ settings: UserSettings }>('/api/auth/pin', {
          method: 'POST',
          body: JSON.stringify({
            pin: pinNew,
            currentPin: settings.pinEnabled ? pinCurrent : undefined,
          }),
        });
        onSettingsUpdated(res.settings);
        resetPinForm();
        toast(settings.pinEnabled ? 'PIN alterado com sucesso.' : 'Bloqueio por PIN ativado.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao configurar PIN.');
      } finally {
        setPinBusy(false);
      }
    };

    const handleRemovePin = async () => {
      setError(null);
      if (!/^\d{4,6}$/.test(pinCurrent)) {
        setError('Informe o PIN atual para remover o bloqueio.');
        return;
      }
      setPinBusy(true);
      try {
        const res = await apiFetch<{ settings: UserSettings }>('/api/auth/pin', {
          method: 'DELETE',
          body: JSON.stringify({ currentPin: pinCurrent }),
        });
        onSettingsUpdated(res.settings);
        resetPinForm();
        toast('Bloqueio por PIN desativado.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'PIN atual incorreto.');
      } finally {
        setPinBusy(false);
      }
    };

    return (
      <SubpageShell title="Segurança" onBack={onBack} feedback={feedback} error={error}>
        {/* Bloqueio por PIN */}
        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-5 w-5 text-black dark:text-white" />
              <div>
                <h2 className="text-sm font-semibold">Bloqueio por PIN</h2>
                <p className="text-[11px] text-[#8E8E93]">
                  {settings.pinEnabled
                    ? 'Ativo · Exige PIN numérico ao abrir o aplicativo'
                    : 'Proteja suas conversas com um PIN de 4 a 6 dígitos'}
                </p>
              </div>
            </div>
            <span
              className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                settings.pinEnabled
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'bg-black/5 text-[#8E8E93] dark:bg-[#2C2C2E]'
              }`}
            >
              {settings.pinEnabled ? 'Ativo' : 'Desativado'}
            </span>
          </div>

          {pinMode === 'idle' && (
            <div className="mt-3.5 space-y-2">
              {!settings.pinEnabled ? (
                <button
                  type="button"
                  onClick={() => setPinMode('create')}
                  className="min-h-[44px] w-full rounded-xl bg-black text-xs font-semibold text-white transition-transform active:scale-[0.98] dark:bg-white dark:text-black"
                >
                  Ativar bloqueio por PIN
                </button>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPinMode('change')}
                      className="min-h-[42px] rounded-xl bg-black/5 text-xs font-semibold text-black hover:bg-black/10 dark:bg-[#2C2C2E] dark:text-white"
                    >
                      Alterar PIN
                    </button>
                    <button
                      type="button"
                      onClick={() => setPinMode('remove')}
                      className="min-h-[42px] rounded-xl bg-[#FF453A]/10 text-xs font-semibold text-[#FF453A] hover:bg-[#FF453A]/15"
                    >
                      Remover PIN
                    </button>
                  </div>

                  <div className="flex items-center justify-between border-t border-black/5 pt-3 dark:border-white/[0.06]">
                    <div>
                      <p className="text-xs font-medium">Bloqueio automático</p>
                      <p className="text-[11px] text-[#8E8E93]">Tempo em segundo plano para exigir PIN</p>
                    </div>
                    <select
                      value={settings.pinAutoLockMinutes ?? 0}
                      onChange={(e) =>
                        updateSetting(
                          { pinAutoLockMinutes: Number(e.target.value) },
                          'Tempo de bloqueio atualizado.'
                        )
                      }
                      className="min-h-[36px] rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
                    >
                      <option value={0} className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Só ao abrir</option>
                      <option value={1} className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">1 minuto</option>
                      <option value={5} className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">5 minutos</option>
                      <option value={15} className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">15 minutos</option>
                      <option value={30} className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">30 minutos</option>
                    </select>
                  </div>

                  {onLockApp && (
                    <button
                      type="button"
                      onClick={onLockApp}
                      className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-black/10 text-xs font-semibold text-black transition-colors hover:bg-black/5 dark:border-white/10 dark:text-white dark:hover:bg-white/5"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Bloquear aplicativo agora</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {(pinMode === 'create' || pinMode === 'change') && (
            <div className="mt-3.5 space-y-2.5 border-t border-black/5 pt-3 dark:border-white/[0.06]">
              {pinMode === 'change' && (
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={pinCurrent}
                  onChange={(e) => setPinCurrent(e.target.value.replace(/\D/g, ''))}
                  placeholder="PIN atual (4 a 6 dígitos)"
                  className="font-mono-tabular min-h-[42px] w-full rounded-xl bg-black/5 px-3 text-sm tracking-widest placeholder:tracking-normal dark:bg-[#2C2C2E]"
                />
              )}
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinNew}
                onChange={(e) => setPinNew(e.target.value.replace(/\D/g, ''))}
                placeholder="Novo PIN (4 a 6 dígitos)"
                className="font-mono-tabular min-h-[42px] w-full rounded-xl bg-black/5 px-3 text-sm tracking-widest placeholder:tracking-normal dark:bg-[#2C2C2E]"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinConfirm}
                onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, ''))}
                placeholder="Confirmar novo PIN"
                className="font-mono-tabular min-h-[42px] w-full rounded-xl bg-black/5 px-3 text-sm tracking-widest placeholder:tracking-normal dark:bg-[#2C2C2E]"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={resetPinForm}
                  className="min-h-[40px] rounded-xl bg-black/5 text-xs font-medium dark:bg-[#2C2C2E]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={pinBusy}
                  onClick={handleSavePin}
                  className="min-h-[40px] rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
                >
                  {pinBusy ? 'Salvando...' : 'Salvar PIN'}
                </button>
              </div>
            </div>
          )}

          {pinMode === 'remove' && (
            <div className="mt-3.5 space-y-2.5 border-t border-black/5 pt-3 dark:border-white/[0.06]">
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pinCurrent}
                onChange={(e) => setPinCurrent(e.target.value.replace(/\D/g, ''))}
                placeholder="Digite seu PIN atual para confirmar"
                className="font-mono-tabular min-h-[42px] w-full rounded-xl bg-black/5 px-3 text-sm tracking-widest placeholder:tracking-normal dark:bg-[#2C2C2E]"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={resetPinForm}
                  className="min-h-[40px] rounded-xl bg-black/5 text-xs font-medium dark:bg-[#2C2C2E]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={pinBusy}
                  onClick={handleRemovePin}
                  className="min-h-[40px] rounded-xl bg-[#FF453A] text-xs font-semibold text-white disabled:opacity-50"
                >
                  {pinBusy ? 'Removendo...' : 'Confirmar remoção'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-black dark:text-white" />
            <h2 className="text-sm font-semibold">Criptografia de ponta a ponta (ECDH P-256)</h2>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#8E8E93]">
            Suas mensagens privadas protegidas utilizam troca de chaves ECDH P-256 e cifragem AES-256-GCM no navegador.
          </p>
          {fingerprint && (
            <div className="mt-3 rounded-xl bg-black/5 p-3 dark:bg-[#2C2C2E]">
              <p className="text-[11px] font-medium text-[#8E8E93]">Impressão digital da sua chave</p>
              <p className="font-mono-tabular mt-1 break-all text-xs font-semibold">{fingerprint}</p>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-black/5 bg-white dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Mostrar notificações de segurança"
            description="Avisar quando o código de segurança de um contato for atualizado."
            checked={settings.securityAlerts}
            onChange={(val) => updateSetting({ securityAlerts: val })}
          />
        </div>

        <button
          type="button"
          onClick={() => onNavigate('devices')}
          className="flex min-h-[52px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-sm font-medium dark:border-white/[0.06] dark:bg-[#1C1C1E]"
        >
          <span className="flex items-center gap-2.5">
            <MonitorSmartphone className="h-4 w-4 text-[#8E8E93]" />
            <span>Dispositivos conectados ({sessions.length})</span>
          </span>
          <ChevronLeft className="h-4 w-4 rotate-180 text-[#8E8E93]" />
        </button>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 5. NOTIFICAÇÕES
  // ---------------------------------------------------------------------------
  if (subpage === 'notifications') {
    const requestBrowserNotifications = async () => {
      if (typeof Notification === 'undefined') {
        setError('Alertas nativos do navegador não são suportados neste dispositivo.');
        return;
      }
      try {
        const perm = await Notification.requestPermission();
        setBrowserNotifPerm(perm);
        if (perm === 'granted') toast('Alertas do navegador ativados enquanto o app estiver aberto.');
        else if (perm === 'denied') setError('Permissão bloqueada nas configurações do navegador.');
      } catch {
        setError('Não foi possível solicitar permissão de notificações.');
      }
    };

    const permLabel =
      browserNotifPerm === 'granted'
        ? 'Permitido'
        : browserNotifPerm === 'denied'
          ? 'Bloqueado'
          : browserNotifPerm === 'default'
            ? 'Não solicitado'
            : 'Indisponível';

    return (
      <SubpageShell title="Notificações" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Notificações de mensagens"
            checked={settings.notificationsEnabled}
            onChange={(val) => updateSetting({ notificationsEnabled: val })}
          />
          <IosToggle
            label="Notificações de grupos"
            checked={settings.notificationsGroups}
            onChange={(val) => updateSetting({ notificationsGroups: val })}
          />
          <IosToggle
            label="Notificações de chamadas"
            checked={settings.notificationsCalls}
            onChange={(val) => updateSetting({ notificationsCalls: val })}
          />
        </div>

        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Sons no aplicativo"
            checked={settings.notificationsSound}
            onChange={(val) => updateSetting({ notificationsSound: val })}
          />
          <IosToggle
            label="Vibração"
            checked={settings.notificationsVibration}
            onChange={(val) => updateSetting({ notificationsVibration: val })}
          />
          <IosToggle
            label="Mostrar pré-visualização"
            description="Exibir trecho do texto da mensagem nas notificações."
            checked={settings.notificationsPreview}
            onChange={(val) => updateSetting({ notificationsPreview: val })}
          />
        </div>

        <div className="space-y-3 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 font-semibold">
              <BellRing className="h-4 w-4" />
              <span>Alertas e Web Push</span>
            </span>
            <span className="font-mono-tabular font-medium text-[#8E8E93]">
              {pushSubscribed ? 'Push ativo' : permLabel}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#8E8E93]">
            Receba notificações em segundo plano via Service Worker e Web Push VAPID quando novas mensagens ou chamadas chegarem.
          </p>
          {isWebPushSupported() ? (
            <button
              type="button"
              disabled={pushBusy}
              onClick={async () => {
                setPushBusy(true);
                setError(null);
                try {
                  if (pushSubscribed) {
                    await unsubscribeBrowserPush();
                    setPushSubscribed(false);
                    toast('Web Push desativado neste dispositivo.');
                  } else {
                    const res = await subscribeBrowserPush();
                    setBrowserNotifPerm(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
                    if (res.subscribed) {
                      setPushSubscribed(true);
                      toast('Notificações Web Push ativadas.');
                    } else {
                      setError(res.error || 'Não foi possível ativar notificações push.');
                    }
                  }
                } finally {
                  setPushBusy(false);
                }
              }}
              className="min-h-[42px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
            >
              {pushBusy
                ? 'Processando...'
                : pushSubscribed
                  ? 'Desativar notificações Push neste dispositivo'
                  : 'Ativar notificações Push (VAPID)'}
            </button>
          ) : (
            browserNotifPerm !== 'granted' &&
            browserNotifPerm !== 'unsupported' && (
              <button
                type="button"
                onClick={requestBrowserNotifications}
                className="min-h-[42px] w-full rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
              >
                Permitir alertas do navegador
              </button>
            )
          )}
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 6. CONVERSAS
  // ---------------------------------------------------------------------------
  if (subpage === 'chats') {
    const handleArchiveAllChats = async () => {
      const unarchived = conversations.filter((c) => !c.isArchived).map((c) => c.id);
      if (unarchived.length === 0) {
        toast('Nenhuma conversa ativa para arquivar.');
        return;
      }
      try {
        await apiFetch('/api/conversations/batch', {
          method: 'POST',
          body: JSON.stringify({ conversationIds: unarchived, action: 'archive' }),
        });
        onConversationsChanged();
        toast(`${unarchived.length} conversa(s) arquivada(s).`);
      } catch {
        setError('Não foi possível arquivar conversas.');
      }
    };

    return (
      <SubpageShell title="Conversas" onBack={onBack} feedback={feedback} error={error}>
        <button
          type="button"
          onClick={() => onNavigate('themes')}
          className="flex min-h-[56px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
        >
          <div className="flex items-center gap-3">
            <Palette className="h-5 w-5 text-black dark:text-white" />
            <div>
              <p className="text-sm font-semibold">Tema das conversas</p>
              <p className="text-xs text-[#8E8E93]">Papel de parede, cor das bolhas e tamanho do texto</p>
            </div>
          </div>
          <ChevronLeft className="h-4 w-4 rotate-180 text-[#8E8E93]" />
        </button>

        {onOpenStarredMessages && (
          <button
            type="button"
            onClick={onOpenStarredMessages}
            className="flex min-h-[56px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
          >
            <div className="flex items-center gap-3">
              <Star className="h-5 w-5 text-black dark:text-white" />
              <div>
                <p className="text-sm font-semibold">Mensagens favoritas</p>
                <p className="text-xs text-[#8E8E93]">Mensagens salvas com estrela em seus chats</p>
              </div>
            </div>
            <ChevronLeft className="h-4 w-4 rotate-180 text-[#8E8E93]" />
          </button>
        )}

        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Tecla Enter envia mensagem"
            description="Quando desativado, Enter insere uma quebra de linha."
            checked={settings.enterToSend}
            onChange={(val) => updateSetting({ enterToSend: val })}
          />
          <IosToggle
            label="Salvar mídia automaticamente"
            checked={settings.saveToGallery}
            onChange={(val) => updateSetting({ saveToGallery: val })}
          />
          <IosToggle
            label="Manter conversas arquivadas silenciadas"
            checked={settings.autoArchiveMuted}
            onChange={(val) => updateSetting({ autoArchiveMuted: val })}
          />
        </div>

        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <button
            type="button"
            onClick={handleArchiveAllChats}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-sm font-medium"
          >
            <Archive className="h-4 w-4 text-[#8E8E93]" />
            <span>Arquivar todas as conversas</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('export_delete')}
            className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-sm font-medium"
          >
            <Download className="h-4 w-4 text-[#8E8E93]" />
            <span>Exportar histórico (JSON)</span>
          </button>
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 8. TEMA DO APLICATIVO
  // ---------------------------------------------------------------------------
  if (subpage === 'app_theme') {
    const options: Array<{ id: AppThemeMode; label: string; desc: string }> = [
      { id: 'dark', label: 'Escuro', desc: 'Preto profundo nativo iOS' },
      { id: 'light', label: 'Claro', desc: 'Branco e cinza claro iOS' },
      { id: 'auto', label: 'Automático', desc: 'Segue a aparência do dispositivo' },
    ];
    const accentSwatches = ['#20C878', '#0A84FF', '#FFFFFF', '#FF9F0A', '#AF52DE', '#FF453A'];
    return (
      <SubpageShell title="Tema do aplicativo" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => updateSetting({ appTheme: opt.id }, `Tema ${opt.label.toLowerCase()} ativado.`)}
              className="flex min-h-[60px] w-full items-center justify-between px-4 py-3 text-left"
            >
              <div>
                <p className="text-sm font-medium">{opt.label}</p>
                <p className="text-xs text-[#8E8E93]">{opt.desc}</p>
              </div>
              {settings.appTheme === opt.id && <Check className="h-5 w-5 text-black dark:text-white" />}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <p className="mb-3 text-sm font-semibold">Cor de destaque</p>
          <div className="flex flex-wrap items-center gap-3">
            {accentSwatches.map((hex) => {
              const selected = (settings.accentColor || '#20C878').toUpperCase() === hex;
              return (
                <button
                  key={hex}
                  type="button"
                  onClick={() => updateSetting({ accentColor: hex }, 'Cor de destaque atualizada.')}
                  aria-label={`Cor ${hex}`}
                  className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition-transform active:scale-95 ${
                    selected
                      ? 'border-black scale-110 dark:border-white'
                      : 'border-black/15 dark:border-white/20'
                  }`}
                  style={{ backgroundColor: hex }}
                >
                  {selected && (
                    <Check className={`h-4 w-4 ${hex === '#FFFFFF' ? 'text-black' : 'text-white'}`} />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-4 w-4 text-[#8E8E93]" />
            <p className="text-sm font-semibold">Aplicativo Web Progressivo (PWA)</p>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#8E8E93]">
            {isInstalled
              ? 'INCONCHAT está instalado e rodando em modo aplicativo independente.'
              : canInstall
                ? 'Instale o INCONCHAT na tela inicial para acesso rápido e experiência em tela cheia.'
                : 'No iOS Safari ou navegadores compatíveis, toque em Compartilhar > Adicionar à Tela de Início para instalar.'}
          </p>
          {canInstall && !isInstalled && (
            <button
              type="button"
              onClick={async () => {
                const ok = await promptInstall();
                if (ok) toast('Instalação iniciada.');
              }}
              className="mt-3 min-h-[42px] w-full rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
            >
              Instalar INCONCHAT
            </button>
          )}
        </div>

        <CloudflareDeployCard onFeedback={toast} onError={setError} />
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 9. ARMAZENAMENTO
  // ---------------------------------------------------------------------------
  if (subpage === 'storage') {
    const handleClearArchived = async () => {
      try {
        await apiFetch('/api/storage/clear-archived', { method: 'POST' });
        const fresh = await apiFetch<StorageStats>('/api/storage');
        setStorage(fresh);
        onConversationsChanged();
        toast('Conversas arquivadas removidas da sua lista.');
      } catch {
        setError('Erro ao limpar conversas arquivadas.');
      }
    };

    return (
      <SubpageShell title="Armazenamento" onBack={onBack} feedback={feedback} error={error}>
        <div className="rounded-2xl border border-black/5 bg-white p-5 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#8E8E93]">Espaço utilizado no INCONCHAT</span>
            <HardDrive className="h-4 w-4 text-[#8E8E93]" />
          </div>
          <p className="font-mono-tabular mt-2 text-2xl font-bold">
            {storage ? formatFileSize(storage.totalBytes) : 'Calculando...'}
          </p>
          {storage && (
            <div className="mt-4 space-y-2 border-t border-black/5 pt-3 text-xs dark:border-white/[0.06]">
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Fotos e GIFs</span>
                <span className="font-mono-tabular font-medium">{formatFileSize(storage.imagesBytes)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Vídeos</span>
                <span className="font-mono-tabular font-medium">{formatFileSize(storage.videosBytes)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Mensagens de voz</span>
                <span className="font-mono-tabular font-medium">{formatFileSize(storage.audioBytes)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Documentos</span>
                <span className="font-mono-tabular font-medium">{formatFileSize(storage.filesBytes)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Total de mensagens · Stories</span>
                <span className="font-mono-tabular font-medium">
                  {storage.messagesCount} · {storage.storiesCount}
                </span>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleClearArchived}
          className="flex min-h-[50px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-sm font-medium text-[#FF453A] dark:border-white/[0.06] dark:bg-[#1C1C1E]"
        >
          <span>Limpar conversas arquivadas ({storage?.archivedCount ?? 0})</span>
          <Trash2 className="h-4 w-4" />
        </button>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 10. DADOS E INTERNET
  // ---------------------------------------------------------------------------
  if (subpage === 'network') {
    return (
      <SubpageShell title="Dados e internet" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Download automático via Wi-Fi"
            description="Baixar fotos e áudios automaticamente ao usar Wi-Fi."
            checked={settings.autoDownloadWifi}
            onChange={(val) => updateSetting({ autoDownloadWifi: val })}
          />
          <IosToggle
            label="Download automático via dados móveis"
            checked={settings.autoDownloadMobile}
            onChange={(val) => updateSetting({ autoDownloadMobile: val })}
          />
          <IosToggle
            label="Economizar dados nas chamadas"
            description="Reduz a taxa de bits durante ligações de voz e vídeo WebRTC."
            checked={settings.lowDataCalls}
            onChange={(val) => updateSetting({ lowDataCalls: val })}
          />
          <IosToggle
            label="Comprimir imagens antes do envio"
            description="Otimiza o tamanho das fotos enviadas para acelerar o carregamento."
            checked={settings.compressMedia}
            onChange={(val) => updateSetting({ compressMedia: val })}
          />
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 11. IDIOMA
  // ---------------------------------------------------------------------------
  if (subpage === 'language') {
    const langs: Array<{ id: AppLanguage; label: string; native: string }> = [
      { id: 'pt-BR', label: 'Português (Brasil)', native: 'Português' },
      { id: 'en-US', label: 'English (US)', native: 'English' },
      { id: 'es-ES', label: 'Español', native: 'Español' },
      { id: 'fr-FR', label: 'Français', native: 'Français' },
      { id: 'de-DE', label: 'Deutsch', native: 'Deutsch' },
      { id: 'it-IT', label: 'Italiano', native: 'Italiano' },
      { id: 'ja-JP', label: '日本語', native: '日本語' },
      { id: 'zh-CN', label: '简体中文', native: '简体中文' },
      { id: 'ru-RU', label: 'Русский', native: 'Русский' },
      { id: 'ar-SA', label: 'العربية', native: 'العربية' },
    ];
    return (
      <SubpageShell title="Idioma" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          {langs.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => updateSetting({ language: l.id }, `Idioma alterado para ${l.label}.`)}
              className="flex min-h-[58px] w-full items-center justify-between px-4 py-2.5 text-left"
            >
              <div>
                <p className="text-sm font-medium">{l.label}</p>
                <p className="text-xs text-[#8E8E93]">{l.native}</p>
              </div>
              {settings.language === l.id && <Check className="h-5 w-5 text-black dark:text-white" />}
            </button>
          ))}
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 12. ACESSIBILIDADE
  // ---------------------------------------------------------------------------
  if (subpage === 'accessibility') {
    return (
      <SubpageShell title="Acessibilidade" onBack={onBack} feedback={feedback} error={error}>
        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <p className="mb-2 text-xs font-medium text-[#636366] dark:text-[#98989F]">Escala da fonte do sistema</p>
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-black/5 p-1 dark:bg-[#2C2C2E]">
            {[
              { id: 'small', label: 'Compacta' },
              { id: 'medium', label: 'Padrão iOS' },
              { id: 'large', label: 'Ampliada' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => updateSetting({ fontScale: f.id as UserSettings['fontScale'] })}
                className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors ${
                  settings.fontScale === f.id
                    ? 'bg-white text-black shadow-sm dark:bg-[#1C1C1E] dark:text-white'
                    : 'text-[#636366] dark:text-[#98989F]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Texto em negrito"
            description="Ativa fonte em negrito em menus, conversas, botões e legendas — igual ao ajuste Negrito do iOS."
            checked={Boolean(settings.boldText)}
            onChange={(val) => updateSetting({ boldText: val }, val ? 'Texto em negrito ativado.' : 'Texto em negrito desativado.')}
          />
          <IosToggle
            label="Botões maiores (Área de toque)"
            description="Amplia botões e seletores para facilitar o toque com uma mão."
            checked={Boolean(settings.largeTouchTargets)}
            onChange={(val) => updateSetting({ largeTouchTargets: val })}
          />
          <IosToggle
            label="Etiquetas I / O nos botões"
            description="Exibe símbolos I (ligado) e O (desligado) dentro dos seletores iOS."
            checked={Boolean(settings.toggleLabels)}
            onChange={(val) => updateSetting({ toggleLabels: val })}
          />
          <IosToggle
            label="Aumentar contraste"
            description="Reforça bordas e legibilidade de textos em todo o aplicativo."
            checked={settings.highContrast}
            onChange={(val) => updateSetting({ highContrast: val })}
          />
          <IosToggle
            label="Reduzir movimento"
            description="Diminui animações de transição e efeitos visuais."
            checked={settings.reduceMotion}
            onChange={(val) => updateSetting({ reduceMotion: val })}
          />
        </div>

        {/* Live Accessibility Preview Card */}
        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#636366] dark:text-[#98989F]">Prévia visual em tempo real</p>
            <span className="font-mono-tabular text-[11px] text-[#636366] dark:text-[#98989F]">
              {settings.boldText ? 'Negrito ativo' : 'Peso padrão'}
            </span>
          </div>
          <div className="space-y-1.5 rounded-xl bg-black/[0.04] p-3.5 dark:bg-[#2C2C2E]">
            <p className="text-sm font-bold text-black dark:text-white">INCONCHAT · Rinzler</p>
            <p className="text-sm font-normal text-black/90 dark:text-white/90">
              <IosEmojiText text="Exemplo de mensagem no chat com leitura nítida e confortável no estilo iOS." />
            </p>
            <p className="text-xs font-normal text-[#636366] dark:text-[#98989F]">
              Observe os títulos, balões e textos mudarem na hora ao ativar o negrito, tamanho da fonte e contraste.
            </p>
          </div>
        </div>

      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 13. CONTATOS
  // ---------------------------------------------------------------------------
  if (subpage === 'contacts') {
    const incomingRequests = requests.filter((r) => r.receiver.id === user.id);
    const sentRequests = requests.filter((r) => r.sender.id === user.id);

    const handleSendRequest = async () => {
      if (!addInconId.trim()) return;
      setError(null);
      try {
        await apiFetch('/api/contacts/request', {
          method: 'POST',
          body: JSON.stringify({ inconId: addInconId.trim() }),
        });
        setAddInconId('');
        onContactsChanged();
        toast('Solicitação enviada.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'INCONID não encontrado.');
      }
    };

    const handleRespond = async (id: string, action: 'accept' | 'decline') => {
      try {
        await apiFetch(`/api/contacts/requests/${id}/respond`, {
          method: 'POST',
          body: JSON.stringify({ action }),
        });
        onContactsChanged();
        toast(action === 'accept' ? 'Contato adicionado.' : 'Solicitação recusada.');
      } catch {
        // ignore
      }
    };

    const handleCancelSent = async (id: string) => {
      try {
        await apiFetch(`/api/contacts/requests/${id}`, { method: 'DELETE' });
        onContactsChanged();
        toast('Solicitação cancelada.');
      } catch {
        setError('Erro ao cancelar solicitação.');
      }
    };

    const handleUnblockContact = async (targetId: string) => {
      try {
        await apiFetch(`/api/blocks/${targetId}`, { method: 'DELETE' });
        onContactsChanged();
        toast('Usuário desbloqueado.');
      } catch {
        setError('Erro ao desbloquear.');
      }
    };

    const handleToggleFav = async (c: ContactItem) => {
      try {
        await apiFetch(`/api/contacts/${c.user.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isFavorite: !c.isFavorite }),
        });
        onContactsChanged();
      } catch {
        // ignore
      }
    };

    const handleRemove = async (id: string) => {
      try {
        await apiFetch(`/api/contacts/${id}`, { method: 'DELETE' });
        onContactsChanged();
        toast('Contato removido.');
      } catch {
        // ignore
      }
    };

    const handleImportPhoneContacts = async () => {
      const nav = navigator as Navigator & {
        contacts?: {
          select: (
            props: string[],
            opts?: { multiple?: boolean }
          ) => Promise<Array<{ name?: string[]; email?: string[]; tel?: string[] }>>;
        };
      };
      if (!nav.contacts?.select) {
        setError('Use a aba Contatos > Sincronizar para importar arquivos VCF/CSV ou e-mails.');
        return;
      }
      try {
        const picked = await nav.contacts.select(['name', 'email', 'tel'], { multiple: true });
        const entries = picked
          .flatMap((c) => (c.email || []).map((email) => ({ email, name: c.name?.[0] })))
          .filter((entry) => Boolean(entry.email));
        if (entries.length > 0) {
          const res = await apiFetch<{
            matched: Array<{ user: UserProfile; isAlreadyContact: boolean }>;
          }>('/api/contacts/sync', {
            method: 'POST',
            body: JSON.stringify({ entries }),
          });
          toast(`${res.matched.length} usuário(s) do INCONCHAT encontrado(s). Use a aba Contatos > Sincronizar para adicionar.`);
        } else {
          toast(`${picked.length} contato(s) selecionado(s). Compartilhe seu INCONID ${user.inconId}.`);
        }
      } catch {
        setError('Permissão da agenda não concedida.');
      }
    };

    return (
      <SubpageShell title="Contatos" onBack={onBack} feedback={feedback} error={error}>
        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-xs font-semibold">Conectar por INCONID</span>
            <button type="button" onClick={handleImportPhoneContacts} className="text-xs font-semibold text-black dark:text-white">
              Importar agenda
            </button>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={addInconId}
              onChange={(e) => setAddInconId(e.target.value)}
              placeholder="INC-XXXX-XX"
              className="font-mono-tabular min-h-[42px] flex-1 rounded-xl bg-black/5 px-3 text-xs uppercase focus:outline-none dark:bg-[#2C2C2E]"
            />
            <button
              type="button"
              onClick={handleSendRequest}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-black px-3.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
            >
              <UserPlus className="h-4 w-4" />
              <span>Adicionar</span>
            </button>
          </div>
        </div>

        {/* 4 Segmented Filter Tabs */}
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/5 p-1 dark:bg-[#1C1C1E]">
          {[
            { id: 'all', label: `Todos (${contacts.length})` },
            { id: 'incoming', label: `Receb. (${incomingRequests.length})` },
            { id: 'sent', label: `Env. (${sentRequests.length})` },
            { id: 'blocked', label: `Bloq. (${blockedUsers.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setContactsTab(tab.id as typeof contactsTab)}
              className={`min-h-[34px] rounded-lg px-1 text-[11px] font-semibold transition-colors ${
                contactsTab === tab.id
                  ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                  : 'text-[#8E8E93]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {contactsTab === 'all' && (
          <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            {contacts.length === 0 ? (
              <p className="p-5 text-center text-xs text-[#8E8E93]">Nenhum contato salvo.</p>
            ) : (
              contacts.map((c) => (
                <div key={c.user.id} className="flex items-center justify-between px-4 py-3">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenUserProfile ? onOpenUserProfile(c.user.id) : onStartChatWithUser(c.user.id)
                    }
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Avatar src={c.user.avatarUrl} name={c.user.displayName} size="sm" isOnline={c.user.isOnline} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{c.user.displayName}</p>
                      <p className="font-mono-tabular truncate text-[11px] text-[#8E8E93]">
                        {c.user.username ? `@${c.user.username} · ` : ''}
                        {c.user.inconId}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onStartChatWithUser(c.user.id)}
                      aria-label="Abrir conversa"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[#8E8E93] hover:text-black dark:hover:text-white"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleFav(c)}
                      aria-label="Favoritar contato"
                      className="flex h-9 w-9 items-center justify-center rounded-lg"
                    >
                      <Star className={`h-4 w-4 ${c.isFavorite ? 'fill-black text-black dark:fill-white dark:text-white' : 'text-[#8E8E93]'}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(c.user.id)}
                      aria-label="Remover contato"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[#8E8E93] hover:text-[#FF453A]"
                    >
                      <UserX className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {contactsTab === 'incoming' && (
          <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            {incomingRequests.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#8E8E93]">Nenhuma solicitação recebida no momento.</p>
            ) : (
              <div className="space-y-2">
                {incomingRequests.map((req) => (
                  <div key={req.id} className="flex items-center justify-between rounded-xl bg-black/5 px-3 py-2.5 dark:bg-[#2C2C2E]">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile?.(req.sender.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <Avatar src={req.sender.avatarUrl} name={req.sender.displayName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">{req.sender.displayName}</p>
                        <p className="font-mono-tabular text-[11px] text-[#8E8E93]">{req.sender.inconId}</p>
                      </div>
                    </button>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleRespond(req.id, 'accept')}
                        className="rounded-lg bg-black px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                      >
                        Aceitar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespond(req.id, 'decline')}
                        className="rounded-lg bg-black/10 px-2.5 py-1.5 text-xs dark:bg-white/10"
                      >
                        Recusar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {contactsTab === 'sent' && (
          <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            {sentRequests.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#8E8E93]">Nenhuma solicitação pendente enviada.</p>
            ) : (
              <div className="space-y-2">
                {sentRequests.map((req) => (
                  <div key={req.id} className="flex items-center justify-between rounded-xl bg-black/5 px-3 py-2.5 dark:bg-[#2C2C2E]">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile?.(req.receiver.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <Avatar src={req.receiver.avatarUrl} name={req.receiver.displayName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">{req.receiver.displayName}</p>
                        <p className="font-mono-tabular flex items-center gap-1 text-[11px] text-[#8E8E93]">
                          <Clock className="h-3 w-3" />
                          <span>{req.receiver.inconId}</span>
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCancelSent(req.id)}
                      className="rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-xs font-semibold text-black dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {contactsTab === 'blocked' && (
          <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            {blockedUsers.length === 0 ? (
              <p className="p-5 text-center text-xs text-[#8E8E93]">Nenhum usuário bloqueado.</p>
            ) : (
              blockedUsers.map((b) => (
                <div key={b.id} className="flex items-center justify-between px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar src={b.avatarUrl} name={b.displayName} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{b.displayName}</p>
                      <p className="font-mono-tabular text-[11px] text-[#8E8E93]">{b.inconId}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUnblockContact(b.id)}
                    className="rounded-lg bg-black/5 px-3 py-1.5 text-xs font-semibold text-black dark:bg-[#2C2C2E] dark:text-white"
                  >
                    Desbloquear
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 14. GRUPOS
  // ---------------------------------------------------------------------------
  if (subpage === 'groups') {
    const handleJoinInvite = async () => {
      if (!groupInviteCode.trim()) return;
      setError(null);
      try {
        const res = await apiFetch<{ pendingApproval?: boolean; groupTitle?: string }>(
          `/api/conversations/join/${encodeURIComponent(groupInviteCode.trim())}`,
          { method: 'POST' }
        );
        setGroupInviteCode('');
        onConversationsChanged();
        if (res.pendingApproval) {
          toast(`Solicitação enviada para "${res.groupTitle || 'o grupo'}". Aguarde aprovação de um admin.`);
        } else {
          toast('Você entrou no grupo.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Código de convite inválido.');
      }
    };

    return (
      <SubpageShell title="Grupos" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          {[
            { id: 'everyone', label: 'Todos', desc: 'Qualquer usuário com seu INCONID pode adicionar' },
            { id: 'contacts', label: 'Meus contatos', desc: 'Apenas contatos conectados' },
            { id: 'nobody', label: 'Ninguém', desc: 'Apenas por link ou código de convite' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => updateSetting({ privacyGroups: opt.id as UserSettings['privacyGroups'] })}
              className="flex min-h-[60px] w-full items-center justify-between px-4 py-3 text-left"
            >
              <div>
                <p className="text-sm font-medium">{opt.label}</p>
                <p className="text-xs text-[#8E8E93]">{opt.desc}</p>
              </div>
              {settings.privacyGroups === opt.id && <Check className="h-5 w-5 text-black dark:text-white" />}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <p className="mb-2 text-xs font-semibold">Entrar em grupo com código de convite</p>
          <div className="flex gap-2">
            <input
              type="text"
              value={groupInviteCode}
              onChange={(e) => setGroupInviteCode(e.target.value)}
              placeholder="INC-GRP-XXXXXX"
              className="font-mono-tabular min-h-[42px] flex-1 rounded-xl bg-black/5 px-3 text-xs uppercase focus:outline-none dark:bg-[#2C2C2E]"
            />
            <button
              type="button"
              onClick={handleJoinInvite}
              className="min-h-[42px] rounded-xl bg-black px-4 text-xs font-semibold text-white dark:bg-white dark:text-black"
            >
              Entrar
            </button>
          </div>
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 15. STORIES (PRIVACIDADE E CONTATOS SILENCIADOS)
  // ---------------------------------------------------------------------------
  if (subpage === 'stories') {
    const saveStoryPrivacy = async () => {
      try {
        await apiFetch('/api/stories/privacy', {
          method: 'PUT',
          body: JSON.stringify({
            privacyMode: storyPrivacyMode,
            exceptUserIds: exceptIds,
            onlyUserIds: onlyIds,
          }),
        });
        onSettingsUpdated({ ...settings, privacyStories: storyPrivacyMode });
        toast('Privacidade dos stories salva.');
      } catch {
        setError('Erro ao salvar privacidade.');
      }
    };

    const toggleListId = (list: string[], setList: (v: string[]) => void, id: string) => {
      setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
    };

    const unmuteUser = async (targetId: string) => {
      try {
        await apiFetch(`/api/stories/mute/${targetId}`, { method: 'DELETE' });
        setMutedStoryUsers((prev) => prev.filter((u) => u.id !== targetId));
        toast('Stories reativados.');
      } catch {
        // ignore
      }
    };

    return (
      <SubpageShell title="Stories" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          {[
            { id: 'contacts', label: 'Meus contatos' },
            { id: 'everyone', label: 'Todos (público)' },
            { id: 'except', label: 'Meus contatos, exceto...' },
            { id: 'only', label: 'Compartilhar somente com...' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setStoryPrivacyMode(opt.id as UserSettings['privacyStories'])}
              className="flex min-h-[54px] w-full items-center justify-between px-4 text-left text-sm font-medium"
            >
              <span>{opt.label}</span>
              {storyPrivacyMode === opt.id && <Check className="h-5 w-5 text-black dark:text-white" />}
            </button>
          ))}
        </div>

        {(storyPrivacyMode === 'except' || storyPrivacyMode === 'only') && (
          <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            <p className="mb-2 text-xs font-medium text-[#8E8E93]">
              {storyPrivacyMode === 'except' ? 'Ocultar meus stories de:' : 'Mostrar meus stories apenas para:'}
            </p>
            <div className="max-h-48 space-y-1.5 overflow-y-auto">
              {contacts.map((c) => {
                const activeList = storyPrivacyMode === 'except' ? exceptIds : onlyIds;
                const setter = storyPrivacyMode === 'except' ? setExceptIds : setOnlyIds;
                const checked = activeList.includes(c.user.id);
                return (
                  <button
                    key={c.user.id}
                    type="button"
                    onClick={() => toggleListId(activeList, setter, c.user.id)}
                    className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-black/5 px-3 py-2 text-left dark:bg-[#2C2C2E]"
                  >
                    <span className="text-xs font-medium">{c.user.displayName}</span>
                    {checked && <Check className="h-4 w-4 text-black dark:text-white" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={saveStoryPrivacy}
          className="min-h-[46px] w-full rounded-2xl bg-black text-sm font-semibold text-white dark:bg-white dark:text-black"
        >
          Salvar privacidade de stories
        </button>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <h2 className="mb-2 text-sm font-semibold">Contatos silenciados ({mutedStoryUsers.length})</h2>
          {mutedStoryUsers.length === 0 ? (
            <p className="text-xs text-[#8E8E93]">Nenhum contato silenciado nos stories.</p>
          ) : (
            <div className="divide-y divide-black/5 dark:divide-white/[0.06]">
              {mutedStoryUsers.map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2.5">
                  <span className="text-sm font-medium">{m.displayName}</span>
                  <button
                    type="button"
                    onClick={() => unmuteUser(m.id)}
                    className="text-xs font-semibold text-black dark:text-white"
                  >
                    Reativar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 16. CHAMADAS
  // ---------------------------------------------------------------------------
  if (subpage === 'calls') {
    const requestMediaCheck = async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        s.getTracks().forEach((t) => t.stop());
        setMicPerm('granted');
        setCamPerm('granted');
        toast('Permissões de microfone e câmera verificadas.');
      } catch {
        setError('Permissão negada ou dispositivo de áudio/vídeo indisponível.');
      }
    };

    return (
      <SubpageShell title="Chamadas" onBack={onBack} feedback={feedback} error={error}>
        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <IosToggle
            label="Receber alertas de ligações"
            checked={settings.notificationsCalls}
            onChange={(val) => updateSetting({ notificationsCalls: val })}
          />
          <IosToggle
            label="Usar menos dados em chamadas"
            checked={settings.lowDataCalls}
            onChange={(val) => updateSetting({ lowDataCalls: val })}
          />
        </div>

        <div className="space-y-3 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <h2 className="text-sm font-semibold">Permissões de áudio e vídeo</h2>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-[#8E8E93]">
              <Mic className="h-4 w-4" /> Microfone
            </span>
            <span className="font-mono-tabular font-semibold">{micPerm}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-[#8E8E93]">
              <Video className="h-4 w-4" /> Câmera
            </span>
            <span className="font-mono-tabular font-semibold">{camPerm}</span>
          </div>
          <button
            type="button"
            onClick={requestMediaCheck}
            className="min-h-[42px] w-full rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
          >
            Testar permissões do navegador
          </button>
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 17. DISPOSITIVOS CONECTADOS
  // ---------------------------------------------------------------------------
  if (subpage === 'devices') {
    const renderDeviceIcon = (s: SessionInfo) => {
      if (s.deviceType === 'mobile') return <Smartphone className="h-5 w-5" />;
      if (s.deviceType === 'tablet') return <Tablet className="h-5 w-5" />;
      if (/mac/i.test(s.osName) || /chromebook/i.test(s.deviceLabel)) {
        return <Laptop className="h-5 w-5" />;
      }
      return <Monitor className="h-5 w-5" />;
    };

    const getDeviceTypeLabel = (type: SessionInfo['deviceType']) =>
      type === 'mobile' ? 'Celular' : type === 'tablet' ? 'Tablet' : 'Computador / PC';

    const refreshCurrentDeviceDetection = async () => {
      setDetectingDevice(true);
      setError(null);
      try {
        const dev = await detectDeviceDetails();
        await apiFetch('/api/sessions/current', {
          method: 'PATCH',
          body: JSON.stringify({
            deviceLabel: dev.deviceLabel,
            deviceType: dev.deviceType,
            osName: dev.osName,
            browserName: dev.browserName,
          }),
        });
        const list = await apiFetch<{ sessions: SessionInfo[] }>('/api/sessions');
        setSessions(list.sessions);
        toast(`Aparelho identificado: ${dev.deviceLabel} (${dev.osName}).`);
      } catch {
        setError('Não foi possível atualizar a detecção deste aparelho.');
      } finally {
        setDetectingDevice(false);
      }
    };

    const saveDeviceCustomName = async (sessionId: string) => {
      setError(null);
      try {
        const res = await apiFetch<{ session: SessionInfo }>(`/api/sessions/${sessionId}`, {
          method: 'PATCH',
          body: JSON.stringify({ customName: deviceNameInput.trim() || null }),
        });
        setSessions((prev) => prev.map((s) => (s.id === sessionId ? res.session : s)));
        setEditingDeviceId(null);
        setDeviceNameInput('');
        toast('Nome do dispositivo atualizado.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao renomear dispositivo.');
      }
    };

    const revokeOne = async (id: string) => {
      try {
        await apiFetch(`/api/sessions/${id}`, { method: 'DELETE' });
        setSessions((prev) => prev.filter((s) => s.id !== id));
        toast('Dispositivo desconectado.');
      } catch {
        // ignore
      }
    };

    const revokeOthers = async () => {
      try {
        await apiFetch('/api/sessions/others', { method: 'DELETE' });
        setSessions((prev) => prev.filter((s) => s.isCurrent));
        toast('Todas as outras sessões foram encerradas.');
      } catch {
        // ignore
      }
    };

    const currentSession = sessions.find((s) => s.isCurrent);
    const otherSessions = sessions.filter((s) => !s.isCurrent);

    const renderSessionCard = (s: SessionInfo) => {
      const displayName = s.customName || s.deviceLabel;
      const metaParts = [getDeviceTypeLabel(s.deviceType), s.osName, s.browserName].filter(Boolean);
      const isEditing = editingDeviceId === s.id;

      return (
        <div key={s.id} className="space-y-2.5 px-4 py-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-black/5 text-black dark:bg-[#2C2C2E] dark:text-white">
                {renderDeviceIcon(s)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-semibold">{displayName}</p>
                  {(s.isCurrent || s.isOnlineNow) && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#20C878]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#18A862] dark:text-[#20C878]">
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                      Online
                    </span>
                  )}
                </div>
                {s.customName && (
                  <p className="truncate text-[11px] text-[#8E8E93]">Detectado: {s.deviceLabel}</p>
                )}
                <p className="mt-0.5 truncate text-xs text-[#8E8E93]">{metaParts.join(' · ')}</p>
                <p className="font-mono-tabular mt-0.5 text-[11px] text-[#8E8E93]">
                  {s.isCurrent ? 'Sessão ativa agora' : `Última atividade: ${formatConversationDate(s.lastActiveAt)}`}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (isEditing) {
                    setEditingDeviceId(null);
                    setDeviceNameInput('');
                  } else {
                    setEditingDeviceId(s.id);
                    setDeviceNameInput(s.customName || s.deviceLabel);
                  }
                }}
                aria-label="Renomear dispositivo"
                title="Renomear dispositivo"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-[#8E8E93] hover:text-black dark:bg-[#2C2C2E] dark:hover:text-white"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              {!s.isCurrent && (
                <button
                  type="button"
                  onClick={() => revokeOne(s.id)}
                  className="rounded-lg bg-[#FF453A]/10 px-2.5 py-1.5 text-xs font-semibold text-[#FF453A]"
                >
                  Desconectar
                </button>
              )}
            </div>
          </div>

          {isEditing && (
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                maxLength={50}
                value={deviceNameInput}
                onChange={(e) => setDeviceNameInput(e.target.value)}
                placeholder="Ex.: PC de Casa, Celular Trabalho..."
                className="min-h-[38px] flex-1 rounded-xl bg-black/5 px-3 text-xs focus:outline-none dark:bg-[#2C2C2E]"
              />
              <button
                type="button"
                onClick={() => saveDeviceCustomName(s.id)}
                className="min-h-[38px] rounded-xl bg-black px-3 text-xs font-semibold text-white dark:bg-white dark:text-black"
              >
                Salvar
              </button>
            </div>
          )}
        </div>
      );
    };

    return (
      <SubpageShell title="Dispositivos conectados" onBack={onBack} feedback={feedback} error={error}>
        {currentSession && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#8E8E93]">Este aparelho</p>
              <button
                type="button"
                disabled={detectingDevice}
                onClick={refreshCurrentDeviceDetection}
                className="flex items-center gap-1 text-xs font-semibold text-black disabled:opacity-50 dark:text-white"
              >
                <RefreshCw className={`h-3 w-3 ${detectingDevice ? 'animate-spin' : ''}`} />
                <span>{detectingDevice ? 'Detectando...' : 'Atualizar detecção'}</span>
              </button>
            </div>
            <div className="overflow-hidden rounded-2xl border border-black/5 bg-white dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {renderSessionCard(currentSession)}
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <p className="px-1 text-xs font-semibold uppercase tracking-wider text-[#8E8E93]">
            Outros dispositivos ({otherSessions.length})
          </p>
          {otherSessions.length === 0 ? (
            <div className="rounded-2xl border border-black/5 bg-white px-4 py-5 text-center text-xs text-[#8E8E93] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              Nenhum outro computador ou celular conectado nesta conta no momento.
            </div>
          ) : (
            <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {otherSessions.map(renderSessionCard)}
            </div>
          )}
        </div>

        {otherSessions.length > 0 && (
          <button
            type="button"
            onClick={revokeOthers}
            className="min-h-[46px] w-full rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 text-xs font-semibold text-[#FF453A]"
          >
            Desconectar todos os outros dispositivos
          </button>
        )}
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 18. AJUDA
  // ---------------------------------------------------------------------------
  if (subpage === 'help') {
    const faqs = [
      {
        q: 'Como funciona o INCONID?',
        a: 'Seu INCONID (ex.: INC-XXXX-XX) é sua identidade exclusiva no INCONCHAT para adicionar contatos sem compartilhar número de telefone.',
      },
      {
        q: 'Como personalizar uma única conversa?',
        a: 'Acesse Configurações > Tema das conversas e selecione a conversa no topo, ou toque no nome do contato dentro do chat.',
      },
      {
        q: 'Por quanto tempo os stories ficam ativos?',
        a: 'Todos os stories expiram automaticamente após 24 horas da publicação.',
      },
    ].filter((f) => !helpQuery || f.q.toLowerCase().includes(helpQuery.toLowerCase()) || f.a.toLowerCase().includes(helpQuery.toLowerCase()));

    const checkConnection = async () => {
      try {
        const res = await apiFetch<{ ok: boolean; timestamp: string }>('/api/health');
        setHealthStatus(res.ok ? `Servidor ativo · ${formatConversationDate(res.timestamp)}` : 'Instável');
      } catch {
        setHealthStatus('Falha ao conectar');
      }
    };

    return (
      <SubpageShell title="Ajuda" onBack={onBack} feedback={feedback} error={error}>
        <input
          type="text"
          value={helpQuery}
          onChange={(e) => setHelpQuery(e.target.value)}
          placeholder="Buscar dúvida frequente..."
          className="min-h-[44px] w-full rounded-2xl border border-black/5 bg-white px-4 text-sm focus:outline-none dark:border-white/[0.06] dark:bg-[#1C1C1E]"
        />

        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          {faqs.map((item) => (
            <div key={item.q} className="p-4">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <HelpCircle className="h-4 w-4 text-black dark:text-white" />
                <span>{item.q}</span>
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-[#8E8E93]">{item.a}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-semibold">Diagnóstico do sistema</p>
              <p className="text-xs text-[#8E8E93]">{healthStatus || 'Verificar latência e status do servidor'}</p>
            </div>
            <button
              type="button"
              onClick={checkConnection}
              className="flex h-9 items-center gap-1.5 rounded-xl bg-black px-3 text-xs font-semibold text-white dark:bg-white dark:text-black"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Testar</span>
            </button>
          </div>
        </div>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 19. SOBRE
  // ---------------------------------------------------------------------------
  if (subpage === 'about') {
    return (
      <SubpageShell title="Sobre" onBack={onBack} feedback={feedback} error={error}>
        <div className="flex flex-col items-center rounded-2xl border border-black/5 bg-white px-6 py-7 text-center dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="mb-3.5">
            <BrandLogo size="lg" />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-tight">INCONCHAT</h2>
          <p className="font-mono-tabular mt-1 text-xs text-[#636366] dark:text-[#98989F]">
            Versão 2.7.0 · Build iOS Web · Dono: Rinzler
          </p>
          <p className="mt-4 max-w-md text-sm font-semibold leading-snug text-black dark:text-white">
            Privacidade absoluta, velocidade instantânea e presença real — sem precisar expor seu número de telefone.
          </p>
          <p className="mt-2.5 max-w-md text-xs leading-relaxed text-[#48484A] dark:text-[#AEAEB2]">
            Criado e liderado por <strong className="text-black dark:text-white">Rinzler</strong>, o{' '}
            <strong className="text-black dark:text-white">INCONCHAT</strong> une o refinamento visual do iOS com uma arquitetura feita para quem exige liberdade e segurança de ponta. Conecte-se usando apenas sua identidade criptográfica{' '}
            <strong className="text-black dark:text-white">INCONID</strong>, converse em tempo real com proteção ponta a ponta{' '}
            <strong className="text-black dark:text-white">ECDH P-256</strong>, compartilhe Stories de 24h, crie Comunidades e enquetes, personalize cada conversa com papéis de parede e temas exclusivos e faça chamadas WebRTC de voz, vídeo e transmissão de tela em até{' '}
            <strong className="text-black dark:text-white">1080p grátis (4K Pro)</strong>.
          </p>

          <div className="mt-5 grid w-full max-w-md grid-cols-3 divide-x divide-black/[0.06] border-t border-black/[0.06] pt-4 text-center dark:divide-white/[0.06] dark:border-white/[0.06]">
            <div className="px-2">
              <p className="font-mono-tabular text-xs font-bold text-black dark:text-white">ECDH P-256</p>
              <p className="mt-0.5 text-[11px] text-[#636366] dark:text-[#98989F]">Criptografia E2EE</p>
            </div>
            <div className="px-2">
              <p className="font-mono-tabular text-xs font-bold text-black dark:text-white">1080p / 4K</p>
              <p className="mt-0.5 text-[11px] text-[#636366] dark:text-[#98989F]">Tela e Vídeo</p>
            </div>
            <div className="px-2">
              <p className="font-mono-tabular text-xs font-bold text-black dark:text-white">INCONID</p>
              <p className="mt-0.5 text-[11px] text-[#636366] dark:text-[#98989F]">Zero Telefone</p>
            </div>
          </div>
        </div>

        <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white text-xs dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
          <div className="flex items-center justify-between px-4 py-3.5">
            <span className="text-[#8E8E93]">Dono / Fundador</span>
            <span className="font-semibold text-black dark:text-white">Rinzler</span>
          </div>
          <div className="flex items-center justify-between px-4 py-3.5">
            <span className="text-[#8E8E93]">Protocolo E2EE</span>
            <span className="font-mono-tabular font-medium">ECDH P-256 + AES-256-GCM</span>
          </div>
          <div className="flex items-center justify-between px-4 py-3.5">
            <span className="text-[#8E8E93]">Transmissão de tela</span>
            <span className="font-medium">480p–1080p Grátis · 4K Pro</span>
          </div>
          <div className="flex items-center justify-between px-4 py-3.5">
            <span className="text-[#8E8E93]">Armazenamento</span>
            <span className="font-medium">SQLite local isolado</span>
          </div>
          <button
            type="button"
            onClick={() => setAboutInconIdOpen(true)}
            className="flex min-h-[48px] w-full items-center justify-between px-4 py-3 text-left text-sm font-medium hover:bg-black/[0.02] dark:hover:bg-[#2C2C2E]"
          >
            <span className="flex items-center gap-2">
              <Fingerprint className="h-4 w-4 text-[#007AFF] dark:text-[#0A84FF]" />
              <span>Sobre o INCONID</span>
            </span>
            <ChevronLeft className="h-4 w-4 rotate-180 text-[#8E8E93]" />
          </button>
        </div>

        {user.isOwner && <CloudflareDeployCard onFeedback={toast} onError={setError} />}

        <AnimatePresence>
          {aboutInconIdOpen && (
            <AboutInconIdModal inconId={user.inconId} onClose={() => setAboutInconIdOpen(false)} />
          )}
        </AnimatePresence>
      </SubpageShell>
    );
  }

  // ---------------------------------------------------------------------------
  // 20 & 21. EXPORTAÇÃO DE DADOS & EXCLUSÃO DE CONTA
  // ---------------------------------------------------------------------------
  const handleExportData = async () => {
    try {
      const data = await apiFetch('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `inconchat-export-${user.inconId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Cópia dos seus dados baixada.');
    } catch {
      setError('Falha ao exportar dados.');
    }
  };

  const handleDeleteAccount = async () => {
    setError(null);
    try {
      await apiFetch('/api/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      });
      onLogout();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Senha incorreta ou falha ao excluir.');
    }
  };

  const handleRestoreBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoring(true);
    setError(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const res = await apiFetch<{
        ok: boolean;
        restoredContacts: number;
        restoredSettings: boolean;
      }>('/api/account/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      const me = await apiFetch<{ user: UserProfile; settings: UserSettings }>('/api/auth/me');
      onProfileUpdated(me.user);
      onSettingsUpdated(me.settings);
      onContactsChanged();
      onConversationsChanged();
      toast(`Backup restaurado (${res.restoredContacts} contato(s)).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Arquivo de backup inválido.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <SubpageShell title="Dados e encerramento" onBack={onBack} feedback={feedback} error={error}>
      <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
        <div className="flex items-start gap-3">
          <Download className="mt-0.5 h-5 w-5 text-black dark:text-white" />
          <div>
            <h2 className="text-sm font-semibold">Exportação e restauração</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#8E8E93]">
              Gere e baixe um arquivo JSON completo contendo seu perfil, contatos, conversas, configurações e temas, ou restaure um backup anterior.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleExportData}
          className="mt-4 min-h-[44px] w-full rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
        >
          Solicitar e baixar cópia (JSON)
        </button>

        <input
          ref={restoreInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleRestoreBackup}
          className="hidden"
        />
        <button
          type="button"
          disabled={restoring}
          onClick={() => restoreInputRef.current?.click()}
          className="mt-2.5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-black/10 bg-black/5 text-xs font-semibold text-black disabled:opacity-50 dark:border-white/10 dark:bg-[#2C2C2E] dark:text-white"
        >
          <Upload className="h-4 w-4" />
          <span>{restoring ? 'Restaurando backup...' : 'Restaurar backup (JSON)'}</span>
        </button>
      </div>

      <CloudflareDeployCard onFeedback={toast} onError={setError} />

      <div className="rounded-2xl border border-[#FF453A]/30 bg-white p-4 dark:bg-[#1C1C1E]">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-[#FF453A]" />
          <div>
            <h2 className="text-sm font-semibold text-[#FF453A]">Excluir conta</h2>
            <p className="mt-1 text-xs leading-relaxed text-[#8E8E93]">
              Ao excluir sua conta, todas as mensagens, stories, contatos e sessões serão apagados permanentemente.
            </p>
          </div>
        </div>

        {!confirmDeleteOpen ? (
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="mt-4 min-h-[44px] w-full rounded-xl border border-[#FF453A]/40 bg-[#FF453A]/10 text-xs font-semibold text-[#FF453A]"
          >
            Iniciar encerramento da conta
          </button>
        ) : (
          <div className="mt-4 space-y-2.5">
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Digite sua senha atual para confirmar"
                className="min-h-[42px] w-full rounded-xl bg-black/5 pl-9 pr-3 text-xs focus:outline-none dark:bg-[#2C2C2E]"
              />
            </div>
            <button
              type="button"
              onClick={handleDeleteAccount}
              className="min-h-[44px] w-full rounded-xl bg-[#FF453A] text-xs font-semibold text-white"
            >
              Confirmar exclusão definitiva
            </button>
          </div>
        )}
      </div>
    </SubpageShell>
  );
}
