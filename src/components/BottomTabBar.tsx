import { motion } from 'motion/react';
import { Aperture, MessageCircle, PhoneCall, Settings, Users } from 'lucide-react';
import { t } from '../lib/i18n.ts';
import type { AppLanguage, TabId } from '../types.ts';

interface BottomTabBarProps {
  activeTab: TabId;
  language?: AppLanguage;
  onSelectTab: (tab: TabId) => void;
  badges: Partial<Record<TabId, number>>;
}

const TAB_ICONS: Array<{ id: TabId; icon: typeof MessageCircle }> = [
  { id: 'updates', icon: Aperture },
  { id: 'calls', icon: PhoneCall },
  { id: 'communities', icon: Users },
  { id: 'chats', icon: MessageCircle },
  { id: 'settings', icon: Settings },
];

export function BottomTabBar({ activeTab, language = 'pt-BR', onSelectTab, badges }: BottomTabBarProps) {
  const labels = t(language);

  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 left-0 right-0 z-40 px-3 pb-safe pt-1.5 lg:static lg:px-3 lg:pb-3 lg:pt-2"
    >
      <div className="mx-auto grid max-w-xl grid-cols-5 items-center rounded-[28px] border border-black/10 bg-white/85 px-1.5 py-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.12)] backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#121214]/85 dark:shadow-[0_16px_40px_rgba(0,0,0,0.7)] lg:max-w-none">
        {TAB_ICONS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const badgeCount = badges[tab.id] || 0;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className="group relative flex min-h-[50px] flex-col items-center justify-center rounded-[22px] px-1 py-1.5 transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black dark:focus-visible:ring-white"
            >
              {isActive && (
                <motion.span
                  layoutId="inconchat-active-tab-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 35 }}
                  className="absolute inset-0 rounded-[22px] border border-black/[0.08] bg-black/[0.07] shadow-[inset_0_1px_0_rgba(255,255,255,0.5)] dark:border-white/[0.14] dark:bg-white/[0.13] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                />
              )}

              <div className="relative z-10 flex items-center justify-center">
                <Icon
                  className={`h-[21px] w-[21px] transition-all duration-150 ${
                    isActive
                      ? 'scale-[1.06] text-black dark:text-white'
                      : 'text-[#636366] group-hover:text-black dark:text-[#98989F] dark:group-hover:text-white'
                  }`}
                  strokeWidth={isActive ? 2.25 : 1.8}
                />
                {badgeCount > 0 && (
                  <span className="font-mono-tabular absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#34C759] px-1 text-[10px] font-bold text-white shadow-sm ring-1 ring-white dark:ring-[#121214]">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </div>

              <span
                className={`relative z-10 mt-1 max-w-full truncate text-[10px] tracking-tight transition-colors duration-150 ${
                  isActive
                    ? 'font-semibold text-black dark:text-white'
                    : 'font-medium text-[#636366] dark:text-[#98989F]'
                }`}
              >
                {labels.tabs[tab.id]}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
