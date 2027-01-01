import { app, BrowserWindow, nativeImage, nativeTheme } from 'electron';
import {join,resolve} from 'node:path';
import { SqliteDriver } from './db/drivers/sqlite';
import { MongoDriver } from './db/drivers/mongo';
import { RedisDriver } from './db/drivers/redis';
import { ConnectionManager } from './db/manager';
import { registerDbIpc } from './ipc/db';
import { registerTransferIpc } from './ipc/transfer';
import { registerWorkspaceIpc } from './ipc/workspace';
import { registerAppSettingsIpc } from './ipc/appSettings';
import { registerEditIpc } from './ipc/edit';
import { loadAppSettings } from './settings/store';
import { DEFAULT_APP_SETTINGS } from '../shared/app-settings';

const devUrl = process.env.VITE_DEV_SERVER_URL || process.argv[2];

const manager = new ConnectionManager();
manager.registerDriver(new SqliteDriver());
manager.registerDriver(new MongoDriver());
manager.registerDriver(new RedisDriver());
const disposeTransferIpc = registerTransferIpc(manager);
const disposeWorkspaceIpc = registerWorkspaceIpc();
const disposeAppSettingsIpc = registerAppSettingsIpc();
let disposeEditIpc: (() => void) | null = null;

let isCleaningUp = false;
let cancelAllQueries: (() => void) | null = null;
function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    title:'DB Studio',
    icon:nativeImage.createFromPath(join(app.getAppPath(), '../../public', 'icon.png')),
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(resolve(__dirname, '../renderer/index.html'));
  }
}

app.whenReady().then(async () => {
  try {
    const settings = await loadAppSettings();
    nativeTheme.themeSource = settings?.theme ?? DEFAULT_APP_SETTINGS.theme;
  } catch (error) {
    console.error('读取应用主题设置失败，使用默认主题。', error);
    nativeTheme.themeSource = DEFAULT_APP_SETTINGS.theme;
  }

  disposeEditIpc = registerEditIpc(manager);
  const controller = registerDbIpc(manager);
  cancelAllQueries = controller.cancelAll;
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});


app.on('before-quit', (event) => {
  if (isCleaningUp) return;
  isCleaningUp = true;
  event.preventDefault();

  cancelAllQueries?.();
  manager
    .disposeAll()
    .catch(() => {})
    .finally(() => {
      app.quit();
    });
});
app.on('will-quit', () => {
  disposeTransferIpc();
  disposeWorkspaceIpc();
  disposeAppSettingsIpc();
  disposeEditIpc?.();
});