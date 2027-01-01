//按方言路由驱动、维护活跃连接表与并发建连去重、兜底补全加密凭据（含 shouldReEncrypt 轮换）、统一断开与退出清理。
import type {
  ConnectionProfile,
  QueryChunkResult,
  QueryRequest,
  TableRef,
  TestConnectionResult,
  TableSchemaDetail,
} from '../../shared/database';
import type {
  MongoCollectionSchema,
  MongoCollectionSchemaRequest,
  MongoFindRequest,
  MongoFindResult,
  RedisDelKeyRequest,
  RedisKeyDetail,
  RedisKeyDetailRequest,
  RedisScanRequest,
  RedisScanResult,
  RedisSetTtlRequest,
  RedisSaveValueRequest,
} from '../../shared/driver';
import {
  getProfileWithRotatedSecret,
  recordProfileUsage,
  saveProfile,
} from '../security/vault';
import type { DbDriver } from './driver';
import type { MutationTransaction } from './driver';

export class ConnectionManager {
  private drivers = new Map<ConnectionProfile['dialect'], DbDriver>();
  private activeDialects = new Map<string, ConnectionProfile['dialect']>();
  private activeProfiles = new Map<string, ConnectionProfile>();
  private connecting = new Map<string, Promise<void>>();

  registerDriver(driver: DbDriver): void {
    this.drivers.set(driver.dialect, driver);
  }

  private getDriver(dialect: ConnectionProfile['dialect']): DbDriver {
    const driver = this.drivers.get(dialect);
    if (!driver) {
      throw new Error(`尚未注册数据库驱动: ${dialect}`);
    }
    return driver;
  }

  async testConnection(profile: ConnectionProfile): Promise<TestConnectionResult> {
    const driver = this.getDriver(profile.dialect);
    const start = performance.now();
    const resolved = await this.resolveProfile(profile);
    const tempId = `__test__:${profile.id}:${crypto.randomUUID()}`;
    const tempProfile: ConnectionProfile = { ...resolved, id: tempId };

    try {
      await driver.connect(tempProfile);
      if (driver.testConnection) {
        const serverVersion = await driver.testConnection(tempId);
        return {
          ok: true,
          serverVersion: serverVersion ?? profile.dialect,
          latencyMs: Math.round(performance.now() - start),
        };
      }
      const ping = await driver.query(
        {
          connectionId: tempId,
          queryId: crypto.randomUUID(),
          sql: profile.dialect === 'sqlite' ? 'SELECT sqlite_version() AS version' : 'SELECT 1',
          limit: 1,
          offset: 0,
        },
        new AbortController().signal,
      );
      const firstRow = ping.rows[0] as { version?: string } | undefined;
      return {
        ok: true,
        serverVersion: firstRow?.version ?? profile.dialect,
        latencyMs: Math.round(performance.now() - start),
      };
    } finally {
      await driver.disconnect(tempId).catch(() => {});
    }
  }

  async connect(profile: ConnectionProfile): Promise<void> {
    const inflight = this.connecting.get(profile.id);
    if (inflight) {
      await inflight;
      return;
    }

    const task = (async () => {
      const driver = this.getDriver(profile.dialect);
      const resolved = await this.resolveProfile(profile);

      // 若之前连过同 ID 但方言变了，先断开旧连接
      const prevDialect = this.activeDialects.get(profile.id);
      if (prevDialect && prevDialect !== profile.dialect) {
        await this.drivers.get(prevDialect)?.disconnect(profile.id).catch(() => {});
      }

      await driver.connect(resolved);
      this.activeDialects.set(profile.id, profile.dialect);
      this.activeProfiles.set(profile.id, { ...resolved, password: undefined });

      // 仅在显式传入密码或首次保存时落盘，避免每次连库都重写 vault
      if (profile.password !== undefined || profile.persist !== false) {
        await saveProfile(profile);
        await recordProfileUsage(profile.id);
      }
    })().finally(() => {
      this.connecting.delete(profile.id);
    });

    this.connecting.set(profile.id, task);
    await task;
  }

  async connectSavedProfile(connectionId: string): Promise<void> {
    const saved = await getProfileWithRotatedSecret(connectionId);
    if (!saved) throw new Error('已保存的连接配置不存在');
    await this.connect({
      ...saved.profile,
      password: saved.password,
      persist: true,
    });
  }

  async disconnect(connectionId: string): Promise<void> {
    const dialect = this.activeDialects.get(connectionId);
    if (!dialect) return;
    const driver = this.drivers.get(dialect);
    this.activeDialects.delete(connectionId);
    this.activeProfiles.delete(connectionId);
    await driver?.disconnect(connectionId);
  }

  getSession(connectionId: string): {
    profile: ConnectionProfile;
    connected: true;
    driver: DbDriver;
  } | undefined {
    const profile = this.activeProfiles.get(connectionId);
    const dialect = this.activeDialects.get(connectionId);
    if (!profile || !dialect) return undefined;
    return { profile, connected: true, driver: this.getDriver(dialect) };
  }

  runInTransaction(
    connectionId: string,
    operation: (tx: MutationTransaction) => void,
  ): void {
    const driver = this.getActiveDriver(connectionId);
    if (!driver.capabilities.supportsTransactions) throw new Error('当前数据库驱动不支持事务');
    driver.runInTransaction(connectionId, operation);
  }

  async listTables(connectionId: string, signal?: AbortSignal): Promise<TableRef[]> {
    const driver = this.getActiveDriver(connectionId);
    return driver.listTables(connectionId, signal);
  }


  async inspectTable(
    connectionId: string,
    tableName: string,
    schema = 'main',
  ): Promise<TableSchemaDetail> {
    if (!connectionId.trim()) {
      throw new Error('缺少有效的 connectionId');
    }
    const trimmedTable = tableName.trim();
    if (!trimmedTable) {
      throw new Error('缺少有效的 tableName');
    }

    const driver = this.getActiveDriver(connectionId);
    const resolvedSchema = schema?.trim() || 'main';
    return driver.inspectTable(connectionId, trimmedTable, resolvedSchema);
  }

  async query(req: QueryRequest, signal: AbortSignal): Promise<QueryChunkResult> {
    const driver = this.getActiveDriver(req.connectionId);
    return driver.query(req, signal);
  }

  async findDocuments(req: MongoFindRequest, signal: AbortSignal): Promise<MongoFindResult> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.findDocuments) throw new Error('当前连接不支持 MongoDB 文档查询');
    return driver.findDocuments(req, signal);
  }

  async inspectCollection(
    req: MongoCollectionSchemaRequest,
    signal: AbortSignal,
  ): Promise<MongoCollectionSchema> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.inspectCollection) throw new Error('当前连接不支持 MongoDB 集合结构检查');
    return driver.inspectCollection(req, signal);
  }

  async insertDocument(
    connectionId: string,
    collection: string,
    document: Record<string, unknown>,
  ) {
    const driver = this.getActiveDriver(connectionId);
    if (!driver.insertOne) throw new Error('当前连接不支持 MongoDB 文档写入');
    if (this.getSession(connectionId)?.profile.readOnly) throw new Error('只读连接不允许写入');
    return driver.insertOne(connectionId, collection, document);
  }

  async updateDocument(
    connectionId: string,
    collection: string,
    idKey: string,
    update: Record<string, unknown>,
  ): Promise<boolean> {
    const driver = this.getActiveDriver(connectionId);
    if (!driver.updateById) throw new Error('当前连接不支持 MongoDB 文档更新');
    if (this.getSession(connectionId)?.profile.readOnly) throw new Error('只读连接不允许写入');
    return driver.updateById(connectionId, collection, idKey, update);
  }

  async deleteDocument(connectionId: string, collection: string, idKey: string): Promise<boolean> {
    const driver = this.getActiveDriver(connectionId);
    if (!driver.deleteById) throw new Error('当前连接不支持 MongoDB 文档删除');
    if (this.getSession(connectionId)?.profile.readOnly) throw new Error('只读连接不允许写入');
    return driver.deleteById(connectionId, collection, idKey);
  }

  async scanRedisKeys(req: RedisScanRequest, signal: AbortSignal): Promise<RedisScanResult> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.scanRedisKeys) throw new Error('当前连接不支持 Redis Key 浏览');
    return driver.scanRedisKeys(req, signal);
  }

  async getRedisKey(req: RedisKeyDetailRequest): Promise<RedisKeyDetail> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.getRedisKey) throw new Error('当前连接不支持 Redis Key 详情');
    return driver.getRedisKey(req);
  }

  async saveRedisValue(req: RedisSaveValueRequest): Promise<void> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.saveRedisValue) throw new Error('当前连接不支持 Redis Key 写入');
    if (this.getSession(req.connectionId)?.profile.readOnly) throw new Error('只读连接不允许写入');
    await driver.saveRedisValue(req);
  }

  async delRedisKey(req: RedisDelKeyRequest): Promise<boolean> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.delRedisKey) throw new Error('当前连接不支持 Redis Key 删除');
    if (this.getSession(req.connectionId)?.profile.readOnly) throw new Error('只读连接不允许写入');
    return driver.delRedisKey(req);
  }

  async setRedisTtl(req: RedisSetTtlRequest): Promise<number> {
    const driver = this.getActiveDriver(req.connectionId);
    if (!driver.setRedisTtl) throw new Error('当前连接不支持 Redis TTL 修改');
    if (this.getSession(req.connectionId)?.profile.readOnly) throw new Error('只读连接不允许写入');
    return driver.setRedisTtl(req);
  }

  cancelQuery(queryId: string): void {
    for (const driver of this.drivers.values()) driver.cancelQuery?.(queryId);
  }

  async disposeAll(): Promise<void> {
    const entries = Array.from(this.activeDialects.entries());
    this.activeDialects.clear();
    this.activeProfiles.clear();
    await Promise.allSettled(
      entries.map(([connectionId, dialect]) =>
        this.drivers.get(dialect)?.disconnect(connectionId) ?? Promise.resolve(),
      ),
    );
  }

  private getActiveDriver(connectionId: string): DbDriver {
    const dialect = this.activeDialects.get(connectionId);
    if (!dialect) {
      throw new Error(`连接不存在或未建立: ${connectionId}`);
    }
    return this.getDriver(dialect);
  }

  private async resolveProfile(profile: ConnectionProfile): Promise<ConnectionProfile> {
    if (profile.password !== undefined) {
      return profile;
    }
    const stored = await getProfileWithRotatedSecret(profile.id);
    if (!stored || stored.profile.dialect !== profile.dialect) return profile;

    switch (profile.dialect) {
      case 'sqlite':
        if (stored.profile.dialect !== 'sqlite') return profile;
        return {
          ...profile,
          config: { ...stored.profile.config, ...profile.config },
          username: profile.username ?? stored.profile.username,
          password: stored.password,
        };
      case 'mongodb':
        if (stored.profile.dialect !== 'mongodb') return profile;
        return {
          ...profile,
          config: { ...stored.profile.config, ...profile.config },
          username: profile.username ?? stored.profile.username,
          password: stored.password,
        };
      case 'mysql':
        if (stored.profile.dialect !== 'mysql') return profile;
        return {
          ...profile,
          config: { ...stored.profile.config, ...profile.config },
          username: profile.username ?? stored.profile.username,
          password: stored.password,
        };
      case 'postgres':
        if (stored.profile.dialect !== 'postgres') return profile;
        return {
          ...profile,
          config: { ...stored.profile.config, ...profile.config },
          username: profile.username ?? stored.profile.username,
          password: stored.password,
        };
      case 'sqlserver':
        if (stored.profile.dialect !== 'sqlserver') return profile;
        return {
          ...profile,
          config: { ...stored.profile.config, ...profile.config },
          username: profile.username ?? stored.profile.username,
          password: stored.password,
        };
      case 'redis':
        if (stored.profile.dialect !== 'redis') return profile;
        return {
          ...profile,
          config: { ...stored.profile.config, ...profile.config },
          username: profile.username ?? stored.profile.username,
          password: stored.password,
        };
    }
  }
}