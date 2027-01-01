//db:test、db:connect、db:disconnect、db:schemas、db:query、db:cancel，维护 queryId -> AbortController 取消表并归一化错误结构。
import { BrowserWindow, dialog, ipcMain } from 'electron';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type {
  ApiErrorPayload,
  ApiResponse,
  ConnectionProfile,
  QueryChunkResult,
  QueryRequest,
  TableListRequest,
  TableRef,
  TestConnectionResult,
  TableSchemaDetail,
  ConnectionState,
  UpdateConnectionOrganizationRequest,
} from '../../shared/database';
import type {
  MongoCollectionSchema,
  MongoCollectionSchemaRequest,
  MongoDeleteRequest,
  MongoFindRequest,
  MongoFindResult,
  MongoInsertRequest,
  MongoUpdateRequest,
  RedisDelKeyRequest,
  RedisKeyDetail,
  RedisKeyDetailRequest,
  RedisScanRequest,
  RedisScanResult,
  RedisSetTtlRequest,
  RedisSaveValueRequest,
} from '../../shared/driver';
import { getDatabaseEngineDescriptor } from '../../shared/driver';
import { DB_CHANNELS } from '../../shared/ipc';
import type { ConnectionManager } from '../db/manager';
import {
  loadConnectionStore,
  loadProfiles,
  deleteProfile,
  renameProfile,
  updateProfileOrganization,
  saveLastConnectionId,
} from '../security/vault';
import type { StoredProfile } from '../security/vault';
import type { ConnectionSummary } from '../../shared/database';

export interface DbIpcController {
  cancelAll: () => void;
}

function toError(code: ApiErrorPayload['code'], err: unknown): ApiResponse<never> {
  return {
    ok: false,
    error: {
      code,
      message: err instanceof Error ? err.message : String(err),
    },
  };
}

async function validateExistingSqliteFile(profile: ConnectionProfile): Promise<void> {
  if (profile.dialect !== 'sqlite' || profile.config.databasePath === ':memory:') return;
  const databasePath = profile.config.databasePath;
  if (!databasePath.trim()) {
    throw new Error('SQLite 数据库文件路径不能为空');
  }

  try {
    const info = await stat(path.resolve(databasePath.trim()));
    if (!info.isFile()) {
      throw new Error(`SQLite 数据库路径不是文件: ${path.resolve(databasePath.trim())}`);
    }
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
      throw new Error(`SQLite 数据库文件不存在: ${path.resolve(databasePath.trim())}`);
    }
    throw err;
  }
}

function summarizeProfile(profile: StoredProfile): ConnectionSummary {
  const summary = {
    id: profile.id,
    name: profile.name,
    groupName: profile.groupName,
    tags: profile.tags,
    ...(profile.lastUsedAt !== undefined ? { lastUsedAt: profile.lastUsedAt } : {}),
    ...getDatabaseEngineDescriptor(profile.dialect),
    username: profile.username,
    hasPassword: Boolean(profile.encryptedPassword),
    readOnly: profile.readOnly ?? false,
  };
  switch (profile.dialect) {
    case 'sqlite':
      return { ...summary, dialect: 'sqlite', config: profile.config };
    case 'mongodb':
      return { ...summary, dialect: 'mongodb', config: profile.config };
    case 'mysql':
      return { ...summary, dialect: 'mysql', config: profile.config };
    case 'postgres':
      return { ...summary, dialect: 'postgres', config: profile.config };
    case 'sqlserver':
      return { ...summary, dialect: 'sqlserver', config: profile.config };
    case 'redis':
      return { ...summary, dialect: 'redis', config: profile.config };
  }
}

export function registerDbIpc(manager: ConnectionManager): DbIpcController {
  const controllers = new Map<string, AbortController>();

  ipcMain.handle(
    DB_CHANNELS.pickDatabaseFile,
    async (event): Promise<ApiResponse<{ filePath: string | null }>> => {
      try {
        const parent = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow();
        const options = {
          title: '选择 SQLite 数据库文件',
          properties: ['openFile'] as Array<'openFile'>,
          filters: [
            { name: 'SQLite 数据库', extensions: ['db', 'sqlite', 'sqlite3'] },
            { name: '所有文件', extensions: ['*'] },
          ],
        };
        const result = parent
          ? await dialog.showOpenDialog(parent, options)
          : await dialog.showOpenDialog(options);
        return {
          ok: true,
          data: { filePath: result.canceled ? null : (result.filePaths[0] ?? null) },
        };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.validateDatabasePath,
    async (
      _event,
      filePath: string,
    ): Promise<ApiResponse<{ exists: boolean; isFile: boolean; resolvedPath: string }>> => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        return {
          ok: false,
          error: { code: 'INVALID_INPUT', message: '数据库文件路径不能为空' },
        };
      }
      try {
        const resolvedPath = path.resolve(filePath.trim());
        const info = await stat(resolvedPath);
        return { ok: true, data: { exists: true, isFile: info.isFile(), resolvedPath } };
      } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') {
          return {
            ok: true,
            data: { exists: false, isFile: false, resolvedPath: path.resolve(filePath.trim()) },
          };
        }
        return toError('INVALID_INPUT', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.testConnection,
    async (_e, profile: ConnectionProfile): Promise<ApiResponse<TestConnectionResult>> => {
      try {
        await validateExistingSqliteFile(profile);
        const data = await manager.testConnection(profile);
        return { ok: true, data };
      } catch (err) {
        return toError('CONNECTION_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.profiles,
    async (): Promise<ApiResponse<ConnectionSummary[]>> => {
      try {
        const stored = await loadProfiles();
        const summaries: ConnectionSummary[] = stored.map(summarizeProfile);
        return { ok: true, data: summaries };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.connectionState,
    async (): Promise<ApiResponse<ConnectionState>> => {
      try {
        const store = await loadConnectionStore();
        return {
          ok: true,
          data: { lastConnectionId: store.lastConnectionId ?? null },
        };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.saveLastConnection,
    async (_event, connectionId: string): Promise<ApiResponse<void>> => {
      try {
        await saveLastConnectionId(connectionId);
        return { ok: true, data: undefined };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.connectSavedProfile,
    async (_event, connectionId: string): Promise<ApiResponse<void>> => {
      try {
        await manager.connectSavedProfile(connectionId);
        return { ok: true, data: undefined };
      } catch (err) {
        return toError('CONNECTION_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.deleteProfile,
    async (_e, profileId: string): Promise<ApiResponse<{ deleted: boolean }>> => {
      try {
        if (!profileId || typeof profileId !== 'string') {
          return {
            ok: false,
            error: { code: 'INVALID_INPUT', message: '无效的连接 ID' },
          };
        }
        // 先断开可能存在的活跃连接，再删除持久化配置
        await manager.disconnect(profileId).catch(() => { });
        const deleted = await deleteProfile(profileId);
        return { ok: true, data: { deleted } };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.renameProfile,
    async (
      _event,
      payload: { connectionId: string; name: string },
    ): Promise<ApiResponse<void>> => {
      if (
        !payload ||
        typeof payload.connectionId !== 'string' ||
        typeof payload.name !== 'string' ||
        !payload.name.trim()
      ) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: '连接 ID 和连接名称不能为空' } };
      }
      try {
        await renameProfile(payload.connectionId, payload.name);
        return { ok: true, data: undefined };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.updateProfileOrganization,
    async (
      _event,
      payload: UpdateConnectionOrganizationRequest,
    ): Promise<ApiResponse<void>> => {
      if (
        !payload ||
        typeof payload.connectionId !== 'string' ||
        typeof payload.groupName !== 'string' ||
        !Array.isArray(payload.tags) ||
        !payload.tags.every((tag) => typeof tag === 'string')
      ) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: '连接分组或标签参数无效' } };
      }
      try {
        await updateProfileOrganization(payload.connectionId, payload.groupName, payload.tags);
        return { ok: true, data: undefined };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.connect,
    async (_e, profile: ConnectionProfile): Promise<ApiResponse<void>> => {
      try {
        await validateExistingSqliteFile(profile);
        await manager.connect(profile);
        return { ok: true, data: undefined };
      } catch (err) {
        return toError('CONNECTION_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.disconnect,
    async (_e, connectionId: string): Promise<ApiResponse<void>> => {
      try {
        await manager.disconnect(connectionId);
        return { ok: true, data: undefined };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.listTables,
    async (_e, req: TableListRequest): Promise<ApiResponse<TableRef[]>> => {
      if (!req || typeof req.connectionId !== 'string' || typeof req.queryId !== 'string' || !req.queryId) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: '集合列表请求参数无效' } };
      }
      if (controllers.has(req.queryId)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'queryId 已在使用中' } };
      }
      const controller = new AbortController();
      controllers.set(req.queryId, controller);
      try {
        const data = await manager.listTables(req.connectionId, controller.signal);
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: '集合列表请求已取消' } };
        }
        return { ok: true, data };
      } catch (err) {
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: '集合列表请求已取消' } };
        }
        return toError('QUERY_FAILED', err);
      } finally {
        if (controllers.get(req.queryId) === controller) controllers.delete(req.queryId);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.tableSchema,
    async (
      _e,
      payload: { connectionId: string; tableName: string; schema?: string },
    ): Promise<ApiResponse<TableSchemaDetail>> => {
      try {
        if (!payload?.connectionId || !payload?.tableName) {
          return {
            ok: false,
            error: { code: 'INVALID_INPUT', message: '缺少 connectionId 或 tableName' },
          };
        }
        const data = await manager.inspectTable(
          payload.connectionId,
          payload.tableName,
          payload.schema,
        );
        return { ok: true, data };
      } catch (err) {
        return toError('QUERY_FAILED', err);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.query,
    async (_e, req: QueryRequest): Promise<ApiResponse<QueryChunkResult>> => {
      if (!req || typeof req.queryId !== 'string' || !req.queryId) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'SQL 查询参数无效' } };
      }
      if (controllers.has(req.queryId)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'queryId 已在使用中' } };
      }
      const controller = new AbortController();
      controllers.set(req.queryId, controller);
      try {
        const data = await manager.query(req, controller.signal);
        return { ok: true, data };
      } catch (err) {
        const cancelled = controller.signal.aborted;
        if (cancelled) {
          return {
            ok: false,
            error: { code: 'QUERY_CANCELLED', message: '查询已取消' },
          };
        }
        return toError('QUERY_FAILED', err);
      } finally {
        if (controllers.get(req.queryId) === controller) controllers.delete(req.queryId);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.mongoFind,
    async (_event, req: MongoFindRequest): Promise<ApiResponse<MongoFindResult>> => {
      if (
        !req ||
        typeof req.connectionId !== 'string' ||
        typeof req.queryId !== 'string' ||
        !req.queryId ||
        typeof req.collection !== 'string'
      ) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'MongoDB 查询参数无效' } };
      }
      if (controllers.has(req.queryId)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'queryId 已在使用中' } };
      }
      const controller = new AbortController();
      controllers.set(req.queryId, controller);
      try {
        const data = await manager.findDocuments(req, controller.signal);
        return { ok: true, data };
      } catch (error) {
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: '查询已取消' } };
        }
        return toError('QUERY_FAILED', error);
      } finally {
        if (controllers.get(req.queryId) === controller) controllers.delete(req.queryId);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.mongoCollectionSchema,
    async (
      _event,
      req: MongoCollectionSchemaRequest,
    ): Promise<ApiResponse<MongoCollectionSchema>> => {
      if (
        !req ||
        typeof req.connectionId !== 'string' ||
        typeof req.queryId !== 'string' ||
        !req.queryId ||
        typeof req.collection !== 'string'
      ) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'MongoDB 集合结构请求参数无效' } };
      }
      if (controllers.has(req.queryId)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'queryId 已在使用中' } };
      }
      const controller = new AbortController();
      controllers.set(req.queryId, controller);
      try {
        const data = await manager.inspectCollection(req, controller.signal);
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: '集合结构请求已取消' } };
        }
        return { ok: true, data };
      } catch (error) {
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: '集合结构请求已取消' } };
        }
        return toError('QUERY_FAILED', error);
      } finally {
        if (controllers.get(req.queryId) === controller) controllers.delete(req.queryId);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.mongoInsert,
    async (_event, req: MongoInsertRequest): Promise<ApiResponse<{ idKey: string }>> => {
      try {
        const document = JSON.parse(req.documentJson) as unknown;
        if (!document || typeof document !== 'object' || Array.isArray(document)) {
          return { ok: false, error: { code: 'INVALID_INPUT', message: '文档必须是 JSON 对象' } };
        }
        const inserted = await manager.insertDocument(req.connectionId, req.collection, document as Record<string, unknown>);
        return { ok: true, data: { idKey: inserted.idKey } };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.mongoUpdate,
    async (_event, req: MongoUpdateRequest): Promise<ApiResponse<{ modified: boolean }>> => {
      try {
        const update = JSON.parse(req.updateJson) as unknown;
        if (!update || typeof update !== 'object' || Array.isArray(update)) {
          return { ok: false, error: { code: 'INVALID_INPUT', message: '更新内容必须是 JSON 对象' } };
        }
        const modified = await manager.updateDocument(
          req.connectionId,
          req.collection,
          req.idKey,
          update as Record<string, unknown>,
        );
        return { ok: true, data: { modified } };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.mongoDelete,
    async (_event, req: MongoDeleteRequest): Promise<ApiResponse<{ deleted: boolean }>> => {
      try {
        const deleted = await manager.deleteDocument(req.connectionId, req.collection, req.idKey);
        return { ok: true, data: { deleted } };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.redisScan,
    async (_event, req: RedisScanRequest): Promise<ApiResponse<RedisScanResult>> => {
      if (
        !req ||
        typeof req.connectionId !== 'string' ||
        typeof req.queryId !== 'string' ||
        !req.queryId ||
        !Number.isInteger(req.dbIndex) ||
        !Number.isInteger(req.cursor) ||
        typeof req.match !== 'string'
      ) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Redis SCAN 参数无效' } };
      }
      if (controllers.has(req.queryId)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'queryId 已在使用中' } };
      }
      const controller = new AbortController();
      controllers.set(req.queryId, controller);
      try {
        const data = await manager.scanRedisKeys(req, controller.signal);
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: 'Redis SCAN 已取消' } };
        }
        return { ok: true, data };
      } catch (error) {
        if (controller.signal.aborted) {
          return { ok: false, error: { code: 'QUERY_CANCELLED', message: 'Redis SCAN 已取消' } };
        }
        return toError('QUERY_FAILED', error);
      } finally {
        if (controllers.get(req.queryId) === controller) controllers.delete(req.queryId);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.redisKeyDetail,
    async (_event, req: RedisKeyDetailRequest): Promise<ApiResponse<RedisKeyDetail>> => {
      if (!req || typeof req.connectionId !== 'string' || typeof req.key !== 'string' || !Number.isInteger(req.dbIndex)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Redis Key 详情参数无效' } };
      }
      try {
        return { ok: true, data: await manager.getRedisKey(req) };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.redisSaveValue,
    async (_event, req: RedisSaveValueRequest): Promise<ApiResponse<void>> => {
      if (!req || typeof req.connectionId !== 'string' || typeof req.key !== 'string' || !Number.isInteger(req.dbIndex)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Redis 写入参数无效' } };
      }
      try {
        if (manager.getSession(req.connectionId)?.profile.readOnly) {
          return { ok: false, error: { code: 'READONLY_VIOLATION', message: '只读连接不允许写入' } };
        }
        await manager.saveRedisValue(req);
        return { ok: true, data: undefined };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.redisDelKey,
    async (_event, req: RedisDelKeyRequest): Promise<ApiResponse<{ deleted: boolean }>> => {
      if (!req || typeof req.connectionId !== 'string' || typeof req.key !== 'string' || !Number.isInteger(req.dbIndex)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Redis 删除参数无效' } };
      }
      try {
        if (manager.getSession(req.connectionId)?.profile.readOnly) {
          return { ok: false, error: { code: 'READONLY_VIOLATION', message: '只读连接不允许删除' } };
        }
        const deleted = await manager.delRedisKey(req);
        return { ok: true, data: { deleted } };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.redisSetTtl,
    async (_event, req: RedisSetTtlRequest): Promise<ApiResponse<{ ttl: number }>> => {
      if (!req || typeof req.connectionId !== 'string' || typeof req.key !== 'string' || !Number.isInteger(req.dbIndex)) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: 'Redis TTL 参数无效' } };
      }
      try {
        if (manager.getSession(req.connectionId)?.profile.readOnly) {
          return { ok: false, error: { code: 'READONLY_VIOLATION', message: '只读连接不允许修改 TTL' } };
        }
        const ttl = await manager.setRedisTtl(req);
        return { ok: true, data: { ttl } };
      } catch (error) {
        return toError('QUERY_FAILED', error);
      }
    },
  );

  ipcMain.handle(
    DB_CHANNELS.cancel,
    async (_e, queryId: string): Promise<ApiResponse<void>> => {
      const controller = controllers.get(queryId);
      controller?.abort();
      manager.cancelQuery(queryId);
      controllers.delete(queryId);
      return { ok: true, data: undefined };
    },
  );

  return {
    cancelAll() {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      for (const queryId of controllers.keys()) manager.cancelQuery(queryId);
      controllers.clear();
    },
  };
}