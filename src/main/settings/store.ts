import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app } from 'electron';
import { sanitizeAppSettings, type AppSettings } from '../../shared/app-settings';

function getSettingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

export async function loadAppSettings(): Promise<AppSettings | null> {
  try {
    const raw = JSON.parse(await readFile(getSettingsPath(), 'utf8')) as unknown;
    return sanitizeAppSettings(raw);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  const clean = sanitizeAppSettings(settings);
  const filePath = getSettingsPath();
  await mkdir(dirname(filePath), { recursive: true });

  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const file = await open(tempPath, 'w', 0o600);
  try {
    await file.writeFile(JSON.stringify(clean, null, 2), 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(tempPath, filePath);
}
