import type { SliceCreator, UISlice } from './types';
import { STORAGE_KEYS, loadStorage, saveStorage } from './common';

export const createUISlice: SliceCreator<UISlice> = (set, get) => ({
  theme: loadStorage<'dark' | 'light' | 'oled'>(STORAGE_KEYS.theme, 'light'),
  accent: loadStorage<UISlice['accent']>(STORAGE_KEYS.accent, 'blue'),
  activeTab: 'dashboard',
  pendingNavigation: null,
  sidebarCollapsed: loadStorage<boolean>(STORAGE_KEYS.sidebarCollapsed, false),
  historyAdminUnlocked: loadStorage<boolean>(STORAGE_KEYS.historyAdminUnlocked, false),
  salaryCollapsed: loadStorage<boolean>(STORAGE_KEYS.salaryCollapsed, false),
  installmentsCollapsed: loadStorage<boolean>(STORAGE_KEYS.installmentsCollapsed, false),
  expenseMixCollapsed: loadStorage<boolean>(STORAGE_KEYS.expenseMixCollapsed, false),
  historyAnalyticsCollapsed: loadStorage<boolean>(STORAGE_KEYS.historyAnalyticsCollapsed, false),

  setTheme: (theme) => {
    saveStorage(STORAGE_KEYS.theme, theme);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(theme));
      } catch {}
    }
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
      document.documentElement.setAttribute('data-oled', String(theme === 'oled'));
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', theme === 'light' ? '#f8fafc' : '#000000');
      }
    }
    set({ theme });
  },

  setAccent: (accent) => {
    saveStorage(STORAGE_KEYS.accent, accent);
    // The boot HTML needs this same preference before IndexedDB is available.
    try { if(typeof localStorage!=='undefined') localStorage.setItem(STORAGE_KEYS.accent,JSON.stringify(accent)); }
    catch { /* The IndexedDB copy remains available on boot. */ }
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-accent', accent);
    }
    set({ accent });
  },

  setActiveTab: (activeTab) => set({ activeTab }),

  navigateTo: (tab, filters) => {
    set({
      activeTab: tab,
      pendingNavigation: filters ? { tab, filters } : null,
    });
  },

  clearPendingNavigation: () => set({ pendingNavigation: null }),

  toggleSidebar: () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 980) {
      document.body.classList.toggle('mobile-sidebar-open');
    } else {
      const next = !get().sidebarCollapsed;
      if (typeof document !== 'undefined') {
        document.body.classList.toggle('sidebar-collapsed', next);
      }
      saveStorage(STORAGE_KEYS.sidebarCollapsed, next);
      set({ sidebarCollapsed: next });
    }
  },

  closeMobileSidebar: () => {
    if (typeof document !== 'undefined') {
      document.body.classList.remove('mobile-sidebar-open');
    }
  },

  setSalaryCollapsed: (collapsed: boolean) => {
    saveStorage(STORAGE_KEYS.salaryCollapsed, collapsed);
    set({ salaryCollapsed: collapsed });
  },

  setInstallmentsCollapsed: (collapsed: boolean) => {
    saveStorage(STORAGE_KEYS.installmentsCollapsed, collapsed);
    set({ installmentsCollapsed: collapsed });
  },

  setExpenseMixCollapsed: (collapsed: boolean) => {
    saveStorage(STORAGE_KEYS.expenseMixCollapsed, collapsed);
    set({ expenseMixCollapsed: collapsed });
  },

  setHistoryAnalyticsCollapsed: (collapsed: boolean) => {
    saveStorage(STORAGE_KEYS.historyAnalyticsCollapsed, collapsed);
    set({ historyAnalyticsCollapsed: collapsed });
  },
});
