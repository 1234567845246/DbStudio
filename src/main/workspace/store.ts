// 核心保护点：

// 原子落盘：先写 workspace.json.tmp 并 fsync/关闭，再 rename 覆盖 workspace.json，避免掉电或退出时写坏快照；

// 结构清洗与上限保护：限制 tabs 数量（如最多 30 个）、截断超长 SQL 草稿、校验 page >= 0 与合法 pageSize，防止历史文件损坏导致启动崩溃；

// 严格剔除敏感字段：即使调用方误传 password / secret 等字段，落盘前也只挑白名单字段。



import {readFile,mkdir,open,rename,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import { app } from 'electron';
import type { WorkspaceSnapshot, WorkspaceTabSnapshot } from '../../shared/workspace';

const MAX_TABS = 30;
const MAX_SQL_LENGTH = 200_000;
const ALLOWED_PAGE_SIZES = new Set([50, 100, 200, 500, 1000]);

export function getWorkspaceFilePath(): string {
  return join(app.getPath('userData'), 'workspace.json');
}

function sanitizeTab(raw: unknown, index: number): WorkspaceTabSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;

  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `tab_${index + 1}`;
  const title =
    typeof item.title === 'string' && item.title.trim()
      ? item.title.trim().slice(0, 64)
      : `Query ${index + 1}`;
  const connectionId =
    typeof item.connectionId === 'string' && item.connectionId.trim()
      ? item.connectionId.trim()
      : 'local-sqlite';
  const sql =
    typeof item.sql === 'string' ? item.sql.slice(0, MAX_SQL_LENGTH) : '';
  const page =
    typeof item.page === 'number' && Number.isInteger(item.page) && item.page >= 0
      ? item.page
      : 0;
  const pageSize =
    typeof item.pageSize === 'number' && ALLOWED_PAGE_SIZES.has(item.pageSize)
      ? item.pageSize
      : 100;

  const snapshot: WorkspaceTabSnapshot = {
    id,
    title,
    connectionId,
    sql,
    page,
    pageSize,
  };

  if (Array.isArray(item.params) || (item.params && typeof item.params === 'object')) {
    snapshot.params = item.params as WorkspaceTabSnapshot['params'];
  }

  return snapshot;
}

export function sanitizeWorkspaceSnapshot(raw: unknown): WorkspaceSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.tabs)) return null;

  const tabs = obj.tabs
    .slice(0, MAX_TABS)
    .map((t, idx) => sanitizeTab(t, idx))
    .filter((t): t is WorkspaceTabSnapshot => t !== null);

  if (tabs.length === 0) return null;

  const activeTabId =
    typeof obj.activeTabId === 'string' && tabs.some((t) => t.id === obj.activeTabId)
      ? obj.activeTabId
      : tabs[0].id;

  const activeConnectionId =
    typeof obj.activeConnectionId === 'string' && obj.activeConnectionId.trim()
      ? obj.activeConnectionId.trim()
      : tabs.find((t) => t.id === activeTabId)?.connectionId ?? 'local-sqlite';

  return {
    version: 1,
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
    activeConnectionId,
    activeTabId,
    tabs,
  };
}

export async function loadWorkspaceSnapshot(): Promise<WorkspaceSnapshot | null> {
  const filePath = getWorkspaceFilePath();
  try {
    const content = await readFile(filePath, 'utf8');
    return sanitizeWorkspaceSnapshot(JSON.parse(content));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return null;
    // 文件损坏时保留一份 .corrupt 现场便于排查，避免反复崩溃
    const corruptPath = `${filePath}.${Date.now()}.corrupt`;
    await rename(filePath, corruptPath).catch(() => {});
    return null;
  }
}

export async function saveWorkspaceSnapshot(snapshot: WorkspaceSnapshot): Promise<void> {
  const clean = sanitizeWorkspaceSnapshot({
    ...snapshot,
    version: 1,
    savedAt: new Date().toISOString(),
  });
  if (!clean) {
    throw new Error('INVALID_WORKSPACE_SNAPSHOT');
  }

  const filePath = getWorkspaceFilePath();
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });

  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(clean, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

  const handle = await open(tmpPath, 'w', 0o600);
  try {
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }

  await rename(tmpPath, filePath);
}

export async function resetWorkspaceSnapshot(): Promise<void> {
  await rm(getWorkspaceFilePath(), { force: true });
}