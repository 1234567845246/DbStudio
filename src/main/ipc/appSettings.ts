import { ipcMain, nativeTheme } from 'electron';
import type { ApiResponse } from '../../shared/database';
import { APP_SETTINGS_CHANNELS } from '../../shared/ipc';
import { sanitizeAppSettings, type AppSettings, type AppTheme } from '../../shared/app-settings';
import { loadAppSettings, saveAppSettings } from '../settings/store';

export function registerAppSettingsIpc(): () => void {
  ipcMain.handle(
    APP_SETTINGS_CHANNELS.load,
    async (): Promise<ApiResponse<AppSettings | null>> => {
      try {
        return { ok: true, data: await loadAppSettings() };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'QUERY_FAILED',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  );

  ipcMain.handle(
    APP_SETTINGS_CHANNELS.save,
    async (_event, settings: AppSettings): Promise<ApiResponse<AppSettings>> => {
      try {
        const clean = sanitizeAppSettings(settings);
        await saveAppSettings(clean);
        return { ok: true, data: clean };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'QUERY_FAILED',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  );

  ipcMain.handle(
    APP_SETTINGS_CHANNELS.setTheme,
    async (_event, theme: AppTheme): Promise<ApiResponse<AppTheme>> => {
      if (theme !== 'light' && theme !== 'dark' && theme !== 'system') {
        return {
          ok: false,
          error: { code: 'INVALID_INPUT', message: '无效的主题设置' },
        };
      }

      try {
        nativeTheme.themeSource = theme;
        return { ok: true, data: theme };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'QUERY_FAILED',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  );

  return () => {
    ipcMain.removeHandler(APP_SETTINGS_CHANNELS.load);
    ipcMain.removeHandler(APP_SETTINGS_CHANNELS.save);
    ipcMain.removeHandler(APP_SETTINGS_CHANNELS.setTheme);
  };
}
