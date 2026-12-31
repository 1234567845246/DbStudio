import { ElMessage } from 'element-plus';
import { reactive, watch } from 'vue';
import {
  DEFAULT_APP_SETTINGS,
  sanitizeAppSettings,
  type AppSettings,
  type AppLocale,
  type AppTheme,
  type ContextMenuTheme,
  type RunShortcut,
} from '../../../shared/app-settings';
import { i18n } from '../i18n';
import { updateContextMenuAppearance } from './useAppContextMenu';

export type { AppLocale, AppTheme, ContextMenuTheme, RunShortcut, AppSettings };

export const appSettings = reactive<AppSettings>({ ...DEFAULT_APP_SETTINGS });

let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveQueue = Promise.resolve();

const systemDarkMode = window.matchMedia('(prefers-color-scheme: dark)');

async function syncNativeTheme(theme: AppTheme): Promise<void> {
  try {
    const result = await window.dbApi.appSettings.setTheme(theme);
    if (!result.ok) {
      ElMessage.error(`同步窗口主题失败：${result.error.message}`);
    }
  } catch (error) {
    ElMessage.error(`同步窗口主题失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

function applyDocumentTheme() {
  const isDark = appSettings.theme === 'system'
    ? systemDarkMode.matches ? 'dark' : 'light'
    : appSettings.theme;
  document.documentElement.dataset.theme = isDark;
  updateContextMenuAppearance(appSettings.contextMenuTheme, isDark === 'dark');
}

function applyDocumentSettings() {
  applyDocumentTheme();
  i18n.global.locale.value = appSettings.locale;
  document.documentElement.lang = appSettings.locale;
  document.documentElement.dir = appSettings.locale === 'ar' ? 'rtl' : 'ltr';
}

applyDocumentSettings();
systemDarkMode.addEventListener('change', applyDocumentTheme);

function enqueueSettingsSave(snapshot: AppSettings): Promise<void> {
  saveQueue = saveQueue.then(async () => {
    const res = await window.dbApi.appSettings.save(snapshot);
    if (!res.ok) {
      ElMessage.error(`保存系统设置失败：${res.error.message}`);
    }
  }).catch((error: unknown) => {
    ElMessage.error(`保存系统设置失败：${error instanceof Error ? error.message : String(error)}`);
  });
  return saveQueue;
}

export async function loadAppSettings(): Promise<void> {
  const res = await window.dbApi.appSettings.load();
  if (!res.ok) {
    throw new Error(res.error.message);
  }
  const stored = res.data ?? readLegacyLocalSettings();
  Object.assign(appSettings, sanitizeAppSettings(stored));
  loaded = true;
  await syncNativeTheme(appSettings.theme);
  if (!res.data) {
    await enqueueSettingsSave(sanitizeAppSettings(appSettings));
  }
}

function readLegacyLocalSettings(): unknown {
  try {
    const raw = localStorage.getItem('dbstudio.settings.v1');
    return raw ? JSON.parse(raw) as unknown : DEFAULT_APP_SETTINGS;
  } catch (error) {
    console.warn('无法迁移旧版应用设置，将使用默认设置。', error);
    return DEFAULT_APP_SETTINGS;
  }
}

function scheduleSettingsSave(settings: AppSettings) {
  if (!loaded) return;
  if (saveTimer) clearTimeout(saveTimer);
  const snapshot = sanitizeAppSettings(settings);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void enqueueSettingsSave(snapshot);
  }, 250);
}

export async function flushAppSettings(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (loaded) {
    await enqueueSettingsSave(sanitizeAppSettings(appSettings));
  } else {
    await saveQueue;
  }
}

watch(
  appSettings,
  (settings) => {
    applyDocumentSettings();
    scheduleSettingsSave(settings);
  },
  { deep: true },
);

export function useAppSettings() {
  return appSettings;
}

export async function setAppTheme(theme: AppTheme): Promise<void> {
  appSettings.theme = theme;
  await syncNativeTheme(theme);
}
