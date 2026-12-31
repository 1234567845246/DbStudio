export type AppLocale = 'zh-CN' | 'en-US' | 'ja-JP' | 'ko-KR' | 'ar';
export type AppTheme = 'light' | 'dark' | 'system';
export type ContextMenuTheme = 'default' | 'flat' | 'win10' | 'mac';
export type RunShortcut = 'mod-enter' | 'mod-shift-enter';

export interface AppSettings {
  locale: AppLocale;
  theme: AppTheme;
  contextMenuTheme: ContextMenuTheme;
  runShortcut: RunShortcut;
  editorFontFamily: 'system' | 'monospace';
  queryPageSize: number;
  editorFontSize: number;
  workspaceAutosave: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  locale: 'zh-CN',
  theme: 'light',
  contextMenuTheme: 'default',
  runShortcut: 'mod-enter',
  editorFontFamily: 'monospace',
  queryPageSize: 100,
  editorFontSize: 13,
  workspaceAutosave: true,
};

const PAGE_SIZES = new Set([50, 100, 250, 500]);
const FONT_SIZES = new Set([12, 13, 14, 15, 16]);

export function sanitizeAppSettings(value: unknown): AppSettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    locale: raw.locale === 'en-US' || raw.locale === 'ja-JP' || raw.locale === 'ko-KR' || raw.locale === 'ar'
      ? raw.locale
      : DEFAULT_APP_SETTINGS.locale,
    theme: raw.theme === 'dark' || raw.theme === 'system' ? raw.theme : DEFAULT_APP_SETTINGS.theme,
    contextMenuTheme: raw.contextMenuTheme === 'flat' ||
      raw.contextMenuTheme === 'win10' ||
      raw.contextMenuTheme === 'mac'
      ? raw.contextMenuTheme
      : DEFAULT_APP_SETTINGS.contextMenuTheme,
    runShortcut: raw.runShortcut === 'mod-shift-enter'
      ? 'mod-shift-enter'
      : DEFAULT_APP_SETTINGS.runShortcut,
    editorFontFamily: raw.editorFontFamily === 'system' ? 'system' : 'monospace',
    queryPageSize: typeof raw.queryPageSize === 'number' && PAGE_SIZES.has(raw.queryPageSize)
      ? raw.queryPageSize
      : DEFAULT_APP_SETTINGS.queryPageSize,
    editorFontSize: typeof raw.editorFontSize === 'number' && FONT_SIZES.has(raw.editorFontSize)
      ? raw.editorFontSize
      : DEFAULT_APP_SETTINGS.editorFontSize,
    workspaceAutosave: typeof raw.workspaceAutosave === 'boolean'
      ? raw.workspaceAutosave
      : DEFAULT_APP_SETTINGS.workspaceAutosave,
  };
}
