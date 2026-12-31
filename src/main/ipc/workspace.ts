import { ipcMain } from 'electron';
import type { ApiResponse } from '../../shared/database';
import { WORKSPACE_CHANNELS } from '../../shared/ipc';
import type { WorkspaceSnapshot } from '../../shared/workspace';
import {
  loadWorkspaceSnapshot,
  resetWorkspaceSnapshot,
  saveWorkspaceSnapshot,
} from '../workspace/store';

export function registerWorkspaceIpc(): () => void {
  ipcMain.handle(
    WORKSPACE_CHANNELS.load,
    async (): Promise<ApiResponse<WorkspaceSnapshot | null>> => {
      try {
        const data = await loadWorkspaceSnapshot();
        return { ok: true, data };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'QUERY_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    },
  );

  ipcMain.handle(
    WORKSPACE_CHANNELS.save,
    async (_e, snapshot: WorkspaceSnapshot): Promise<ApiResponse<void>> => {
      try {
        await saveWorkspaceSnapshot(snapshot);
        return { ok: true, data: undefined };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INVALID_INPUT',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    },
  );

  ipcMain.handle(WORKSPACE_CHANNELS.reset, async (): Promise<ApiResponse<void>> => {
    try {
      await resetWorkspaceSnapshot();
      return { ok: true, data: undefined };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'QUERY_FAILED',
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  });

  return () => {
    ipcMain.removeHandler(WORKSPACE_CHANNELS.load);
    ipcMain.removeHandler(WORKSPACE_CHANNELS.save);
    ipcMain.removeHandler(WORKSPACE_CHANNELS.reset);
  };
}