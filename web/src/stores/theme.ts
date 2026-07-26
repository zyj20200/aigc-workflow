import { create } from 'zustand';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'app-theme';

function readSaved(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* 存储不可用时仅本次生效 */
  }
}

interface ThemeState {
  theme: Theme;
  toggle: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readSaved(),
  toggle: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
    apply(next);
    set({ theme: next });
  },
}));

// 模块加载即应用（index.html 的预绘制脚本已避免闪烁，这里保证一致）
apply(useThemeStore.getState().theme);
