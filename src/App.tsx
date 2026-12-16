import { useEffect, useState } from 'react';
import {
  Home,
  MessageSquareMore,
  ShoppingCart,
  Package,
  Brain,
  Plug,
  FlaskConical,
  Settings,
  LogOut,
  Menu,
  X,
  CheckCircle2,
  Calendar,
  Bell,
  ChevronDown,
  User as UserIcon,
} from 'lucide-react';
import type { BusinessSettings, UserPublic } from '../shared/types';
import { apiFetch, getAuthToken, registerSessionHandlers, setAuthToken } from './lib/api';
import {
  configureSupabaseClient,
  getFreshSupabaseAccessToken,
  subscribeSupabaseAuthState,
  supabaseSignOut,
} from './lib/supabase';
import { LanguageProvider, useI18n } from './lib/i18n';
import {
  checkAndRecoverWorkspaceOnBoot,
  initAutoBackupListener,
  syncWorkspaceSnapshotFromServer,
} from './lib/localBackup';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AlponaLogo } from './components/AlponaLogo';
import { AuthGate } from './components/AuthGate';
import { DashboardView, type DateRangeKey } from './components/DashboardView';
import { UnifiedInboxView } from './components/UnifiedInboxView';
import { OrderManagementView } from './components/OrderManagementView';
import { ProductCenterView } from './components/ProductCenterView';
import { AIBrainView } from './components/AIBrainView';
import { IntegrationsView } from './components/IntegrationsView';
import { AITestingChatView } from './components/AITestingChatView';
import { SettingsView } from './components/SettingsView';

type NavId =
  | 'dashboard'
  | 'inbox'
  | 'orders'
  | 'products'
  | 'brain'
  | 'integrations'
  | 'testing'
  | 'settings';

function AppContent() {
  const { lang, setLang, t } = useI18n();

  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    needsInitialSetup: boolean;
    envPasscodeActive: boolean;
    supabaseEnabled: boolean;
  }>({ checked: false, needsInitialSetup: false, envPasscodeActive: false, supabaseEnabled: false });
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);
  const [activeTab, setActiveTab] = useState<NavId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [dateRange, setDateRange] = useState<DateRangeKey>('7d');
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [aiGlobalEnabled, setAiGlobalEnabled] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);
  const [recentAlerts, setRecentAlerts] = useState<{ id: string; text: string; tab: string }[]>([]);
  const [syncVersion, setSyncVersion] = useState(0);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [bootRecovering, setBootRecovering] = useState(false);
  const [bootRecoveryDoneForUserId, setBootRecoveryDoneForUserId] = useState<string | null>(null);

  const navItems: {
    id: NavId;
    label: string;
    headerTitle: string;
    icon: typeof Home;
  }[] = [
    {
      id: 'dashboard',
      label: t('ড্যাশবোর্ড', 'Dashboard'),
      headerTitle: t('Business Overview', 'Business Overview'),
      icon: Home,
    },
    {
      id: 'inbox',
      label: t('ইউনিফাইড ইনবক্স', 'Unified Inbox'),
      headerTitle: t('ইউনিফাইড ইনবক্স', 'Unified Inbox'),
      icon: MessageSquareMore,
    },
    {
      id: 'orders',
      label: t('অর্ডার ম্যানেজমেন্ট', 'Order Management'),
      headerTitle: t('অর্ডার ম্যানেজমেন্ট', 'Order Management'),
      icon: ShoppingCart,
    },
    {
      id: 'products',
      label: t('প্রোডাক্ট সেন্টার', 'Product Center'),
      headerTitle: t('প্রোডাক্ট সেন্টার', 'Product Center'),
      icon: Package,
    },
    {
      id: 'brain',
      label: t('AI ব্রেইন', 'AI Brain'),
      headerTitle: t('AI ব্রেইন ও নির্দেশনা', 'AI Brain & Instructions'),
      icon: Brain,
    },
    {
      id: 'integrations',
      label: t('ইন্টিগ্রেশন', 'Integration'),
      headerTitle: t('মেটা ইন্টিগ্রেশন', 'Meta Integration'),
      icon: Plug,
    },
    {
      id: 'testing',
      label: t('AI টেস্টিং চ্যাট', 'AI Testing Chat'),
      headerTitle: t('AI টেস্টিং চ্যাট', 'AI Testing Chat'),
      icon: FlaskConical,
    },
    {
      id: 'settings',
      label: t('সেটিংস', 'Settings'),
      headerTitle: t('ব্যবসার সেটিংস', 'Business Settings'),
      icon: Settings,
    },
  ];

  const dateRangeLabels: Record<DateRangeKey, string> = {
    '7d': t('গত ৭ দিন (ডিসেম্বর ২০২৬)', 'Last 7 Days (Dec 2026)'),
    '30d': t('গত ৩০ দিন (ডিসেম্বর ২০২৬)', 'Last 30 Days (Dec 2026)'),
    '90d': t('গত ৯০ দিন (Q4 ২০২৬)', 'Last 90 Days (Q4 2026)'),
    '1y': t('সম্পূর্ণ ১ বছর (২০২৬)', 'Full Year (2026)'),
  };

  async function initAuth() {
    try {
      const status = await apiFetch<{
        needsInitialSetup: boolean;
        envPasscodeActive: boolean;
        supabaseEnabled?: boolean;
        supabaseUrl?: string | null;
        supabaseAnonKey?: string | null;
      }>('/api/auth/status');

      if (status.supabaseEnabled && status.supabaseUrl && status.supabaseAnonKey) {
        configureSupabaseClient(status.supabaseUrl, status.supabaseAnonKey);
      }

      let resolvedUser: UserPublic | null = null;
      const sbToken = status.supabaseEnabled
        ? await getFreshSupabaseAccessToken().catch(() => null)
        : null;

      if (sbToken) {
        try {
          setAuthToken(sbToken);
          const me = await apiFetch<{ user: UserPublic }>('/api/auth/me');
          resolvedUser = me.user;
        } catch {
          setAuthToken(null);
        }
      } else if (getAuthToken()) {
        try {
          const me = await apiFetch<{ user: UserPublic }>('/api/auth/me');
          resolvedUser = me.user;
        } catch {
          setAuthToken(null);
        }
      }
      setCurrentUser(resolvedUser);
      setAuthStatus({
        checked: true,
        needsInitialSetup: status.needsInitialSetup && !resolvedUser,
        envPasscodeActive: status.envPasscodeActive,
        supabaseEnabled: Boolean(status.supabaseEnabled),
      });
    } catch {
      setAuthStatus({
        checked: true,
        needsInitialSetup: false,
        envPasscodeActive: false,
        supabaseEnabled: false,
      });
    }
  }

  useEffect(() => {
    let active = true;
    let unsubscribeSupabase: (() => void) | null = null;
    initAutoBackupListener();
    registerSessionHandlers({
      onUnauthorized: () => {
        setAuthToken(null);
        setCurrentUser(null);
        setBootRecoveryDoneForUserId(null);
      },
    });

    void initAuth().then(() => {
      if (!active) return;
      unsubscribeSupabase = subscribeSupabaseAuthState(async ({ session }) => {
        if (!active) return;
        if (session?.access_token) {
          setAuthToken(session.access_token);
          try {
            const me = await apiFetch<{ user: UserPublic }>('/api/auth/me');
            if (active) {
              setCurrentUser(me.user);
            }
          } catch {
            if (active) setAuthToken(null);
          }
        }
      });
    });

    const onOnline = () => {
      void syncWorkspaceSnapshotFromServer();
    };
    window.addEventListener('online', onOnline);
    return () => {
      active = false;
      unsubscribeSupabase?.();
      window.removeEventListener('online', onOnline);
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    if (bootRecoveryDoneForUserId === currentUser.id) return;

    let cancelled = false;
    setBootRecovering(true);
    checkAndRecoverWorkspaceOnBoot()
      .then((res) => {
        if (cancelled) return;
        setBootRecoveryDoneForUserId(currentUser.id);
        if (res.restored) {
          setSyncVersion((v) => v + 1);
          setRecoveryNotice(
            t(
              `আপনার সংরক্ষিত ${res.restoredProducts}টি প্রোডাক্ট, ছবি এবং ব্যবসায়িক তথ্য স্বয়ংক্রিয়ভাবে পুনরুদ্ধার করা হয়েছে।`,
              `Automatically restored your ${res.restoredProducts} saved products, photos, and business settings.`
            )
          );
          setTimeout(() => setRecoveryNotice(null), 7000);
        }
        return apiFetch<{ settings: BusinessSettings }>('/api/settings');
      })
      .then((res) => {
        if (cancelled || !res) return;
        setAiGlobalEnabled(res.settings.aiGlobalEnabled);
        if (res.settings.language && res.settings.language !== lang) {
          setLang(res.settings.language);
        }
      })
      .catch(() => {
        if (!cancelled) setBootRecoveryDoneForUserId(currentUser.id);
      })
      .finally(() => {
        if (!cancelled) setBootRecovering(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return;
    apiFetch<{ settings: BusinessSettings }>('/api/settings')
      .then((res) => setAiGlobalEnabled(res.settings.aiGlobalEnabled))
      .catch(() => {});
  }, [currentUser, activeTab]);

  async function handleLogout() {
    await supabaseSignOut();
    setAuthToken(null);
    setCurrentUser(null);
    setBootRecoveryDoneForUserId(null);
    setProfileMenuOpen(false);
    await initAuth();
  }

  if (!authStatus.checked || (currentUser && bootRecovering)) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-emerald-200">
        {currentUser
          ? t('সংরক্ষিত ডাটা ও প্রোডাক্ট যাচাই হচ্ছে...', 'Checking saved data & products...')
          : t('লোড হচ্ছে...', 'Loading...')}
      </div>
    );
  }

  if (!currentUser) {
    return (
      <AuthGate
        needsInitialSetup={authStatus.needsInitialSetup}
        envPasscodeActive={authStatus.envPasscodeActive}
        supabaseEnabled={authStatus.supabaseEnabled}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          setAuthStatus((prev) => ({ ...prev, needsInitialSetup: false }));
        }}
      />
    );
  }

  const activeNav = navItems.find((n) => n.id === activeTab) || navItems[0];
  const totalNotifs = unreadCount + pendingOrdersCount;

  return (
    <div className="min-h-screen flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        } shrink-0 flex-col border-r border-emerald-400/15 bg-gradient-to-b from-[#041d14]/95 via-[#031710]/95 to-[#02110b]/98 backdrop-blur-xl sticky top-0 h-screen transition-all duration-200`}
      >
        {/* Brand Header */}
        <div className="px-4 pt-5 pb-4 flex flex-col items-center text-center border-b border-emerald-400/10">
          <AlponaLogo className={sidebarCollapsed ? 'w-10 h-8' : 'w-16 h-11'} />
          {!sidebarCollapsed && (
            <div className="mt-1.5">
              <div className="text-lg font-bold tracking-wider text-[#F5C451] leading-tight">
                ALPONA AI
              </div>
              <div className="text-[11px] text-emerald-200/75 tracking-wide">
                Three Piece Business
              </div>
            </div>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const showInboxBadge = item.id === 'inbox' && unreadCount > 0;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                title={item.label}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'sidebar-active-item text-white font-semibold'
                    : 'text-emerald-100/80 hover:bg-emerald-400/10 hover:text-white border border-transparent'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#34f5a4]' : 'text-emerald-200/80'
                    }`}
                  />
                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                </div>
                {showInboxBadge && !sidebarCollapsed && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold font-mono-num leading-none">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-3 space-y-3 border-t border-emerald-400/10">

          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="w-8 h-8 rounded-full bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center shrink-0">
              <UserIcon className="w-4 h-4 text-[#34f5a4]" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-white truncate">{currentUser.name}</div>
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-200/75">
                  <span className="w-2 h-2 rounded-full bg-[#34f5a4]" />
                  <span>
                    {currentUser.role === 'admin'
                      ? 'Admin'
                      : currentUser.role === 'manager'
                        ? 'Manager'
                        : 'Agent'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-emerald-100/80 hover:text-rose-200 hover:bg-rose-500/15 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>{t('লগ আউট', 'Logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full bg-[#031710] border-r border-emerald-400/20 flex flex-col z-10">
            <div className="px-4 py-4 border-b border-emerald-400/15 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlponaLogo className="w-10 h-8" />
                <div>
                  <div className="text-sm font-bold text-[#F5C451]">ALPONA AI</div>
                  <div className="text-[10px] text-emerald-200/70">Three Piece Business</div>
                </div>
              </div>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-emerald-200 hover:bg-emerald-400/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium cursor-pointer ${
                      active
                        ? 'sidebar-active-item text-white font-semibold'
                        : 'text-emerald-100/80 hover:bg-emerald-400/10'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </div>
                    {item.id === 'inbox' && unreadCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-emerald-400/15 space-y-3">
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-500/15 text-xs font-medium text-rose-200 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{t('লগ আউট', 'Logout')}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 border-b border-emerald-400/15 bg-[#031710]/85 backdrop-blur-xl px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          {/* Left: Hamburger + Title + AI Status */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => {
                if (window.innerWidth >= 1024) {
                  setSidebarCollapsed((prev) => !prev);
                } else {
                  setMobileMenuOpen(true);
                }
              }}
              className="p-2 rounded-xl hover:bg-emerald-400/10 text-emerald-100 cursor-pointer shrink-0"
              aria-label={t('সাইডবার টগল', 'Toggle sidebar')}
            >
              <Menu className="w-5 h-5" />
            </button>

            <span className="text-base sm:text-lg font-bold text-white truncate">
              {activeNav.headerTitle}
            </span>

            <span className="hidden sm:inline-block h-5 w-px bg-emerald-400/20" />

            <button
              type="button"
              onClick={() => setActiveTab('brain')}
              className="hidden sm:flex items-center gap-2 px-3.5 py-1.5 rounded-full glass-surface border border-[#34f5a4]/35 text-xs font-semibold text-white hover:border-[#34f5a4]/60 transition-colors cursor-pointer shrink-0"
            >
              <CheckCircle2
                className={`w-4 h-4 ${aiGlobalEnabled ? 'text-[#34f5a4]' : 'text-amber-300'}`}
              />
              <span>
                {aiGlobalEnabled
                  ? t('AI Assistant Active', 'AI Assistant Active')
                  : t('AI Paused', 'AI Paused')}
              </span>
              <span
                className={`w-2 h-2 rounded-full ${
                  aiGlobalEnabled ? 'bg-[#34f5a4]' : 'bg-amber-400'
                }`}
              />
            </button>
          </div>

          {/* Right: Date Selector + Notification Bell + Profile */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Date Range Picker */}
            <div className="relative hidden md:block">
              <button
                type="button"
                onClick={() => {
                  setDateMenuOpen((v) => !v);
                  setNotifOpen(false);
                  setProfileMenuOpen(false);
                }}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl glass-surface hover:border-emerald-400/40 text-xs font-medium text-emerald-50 cursor-pointer whitespace-nowrap"
              >
                <Calendar className="w-3.5 h-3.5 text-emerald-300" />
                <span>{dateRangeLabels[dateRange]}</span>
                <ChevronDown className="w-3.5 h-3.5 text-emerald-300/70" />
              </button>

              {dateMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 glass-panel rounded-xl p-1.5 z-40 space-y-1">
                  {(Object.keys(dateRangeLabels) as DateRangeKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setDateRange(key);
                        setDateMenuOpen(false);
                        setActiveTab('dashboard');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs cursor-pointer ${
                        dateRange === key
                          ? 'bg-[#34f5a4] text-[#03150e] font-semibold'
                          : 'text-emerald-100 hover:bg-emerald-400/10'
                      }`}
                    >
                      {dateRangeLabels[key]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setDateMenuOpen(false);
                  setProfileMenuOpen(false);
                }}
                className="relative p-2.5 rounded-full glass-surface hover:border-emerald-400/40 text-emerald-100 cursor-pointer"
                aria-label={t('নোটিফিকেশন', 'Notifications')}
              >
                <Bell className="w-4 h-4" />
                {totalNotifs > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold font-mono-num flex items-center justify-center">
                    {totalNotifs}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-72 glass-panel rounded-xl p-3 z-40 space-y-2">
                  <div className="text-xs font-semibold text-white pb-2 border-b border-emerald-400/15">
                    {t('সাম্প্রতিক বিজ্ঞপ্তি', 'Recent Notifications')}
                  </div>
                  {recentAlerts.length === 0 ? (
                    <div className="py-4 text-center text-xs text-emerald-200/65">
                      {t('কোনো নতুন বিজ্ঞপ্তি নেই।', 'No new notifications.')}
                    </div>
                  ) : (
                    recentAlerts.map((al) => (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(al.tab as NavId);
                          setNotifOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-emerald-400/10 text-xs text-emerald-100 cursor-pointer"
                      >
                        {al.text}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((v) => !v);
                  setDateMenuOpen(false);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-1.5 p-1 pr-2 rounded-full glass-surface hover:border-emerald-400/40 cursor-pointer"
              >
                <div className="w-7 h-7 rounded-full bg-[#34f5a4]/20 border border-[#34f5a4]/40 flex items-center justify-center">
                  <UserIcon className="w-3.5 h-3.5 text-[#34f5a4]" />
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-emerald-200/75" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-48 glass-panel rounded-xl p-2 z-40 space-y-1">
                  <div className="px-2.5 py-1.5 border-b border-emerald-400/15">
                    <div className="text-xs font-semibold text-white truncate">
                      {currentUser.name}
                    </div>
                    <div className="text-[11px] text-emerald-300/70 truncate">
                      {currentUser.email}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('settings');
                      setProfileMenuOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-emerald-100 hover:bg-emerald-400/10 cursor-pointer"
                  >
                    {t('সেটিংস', 'Settings')}
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-rose-200 hover:bg-rose-500/15 cursor-pointer"
                  >
                    {t('লগ আউট', 'Logout')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main key={syncVersion} className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {recoveryNotice && (
            <div className="mb-4 rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-emerald-100">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#34f5a4] shrink-0" />
                <span>{recoveryNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setRecoveryNotice(null)}
                className="p-1 rounded-lg hover:bg-emerald-400/15 text-emerald-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {activeTab === 'dashboard' && (
            <DashboardView
              dateRange={dateRange}
              onDateRangeChange={setDateRange}
              onNavigate={(tab) => setActiveTab(tab as NavId)}
              onSyncHeaderMeta={(meta) => {
                setUnreadCount(meta.unreadCount);
                setPendingOrdersCount(meta.pendingOrders);
                setRecentAlerts(meta.recentAlerts);
              }}
            />
          )}
          {activeTab === 'inbox' && <UnifiedInboxView />}
          {activeTab === 'orders' && <OrderManagementView />}
          {activeTab === 'products' && <ProductCenterView />}
          {activeTab === 'brain' && <AIBrainView />}
          {activeTab === 'integrations' && <IntegrationsView />}
          {activeTab === 'testing' && <AITestingChatView />}
          {activeTab === 'settings' && <SettingsView currentUser={currentUser} />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <AppContent />
      </LanguageProvider>
    </ErrorBoundary>
  );
}
