import { createClient, type RedisClientType } from 'redis';
import type {
  ConnectionProfile,
  QueryChunkResult,
  QueryRequest,
  TableRef,
  TableSchemaDetail,
} from '../../../shared/database';
import type {
  RedisDelKeyRequest,
  RedisKeyDetail,
  RedisKeyDetailRequest,
  RedisKeySummary,
  RedisScanRequest,
  RedisScanResult,
  RedisSetTtlRequest,
  RedisKeyValue,
  RedisSaveValueRequest,
  RedisValueType,
} from '../../../shared/driver';
import { getDatabaseEngineDescriptor } from '../../../shared/driver';
import type { DbDriver, MutationTransaction } from '../driver';

type RedisClient = RedisClientType<{}, {}, {}, 3, {}>;

interface RedisConnection {
  clients: Map<number, RedisClient>;
  pending: Map<number, Promise<RedisClient>>;
}

const REDIS_VALUE_LIMIT = 500;

function assertDbIndex(dbIndex: number): void {
  if (!Number.isInteger(dbIndex) || dbIndex < 0 || dbIndex > 15) {
    throw new Error('Redis 数据库编号必须在 0 到 15 之间');
  }
}

function assertKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error('Redis Key 不能为空');
  }
}

function assertNotCancelled(queryId: string, signal?: AbortSignal, cancelled?: Set<string>): void {
  if (signal?.aborted || cancelled?.has(queryId)) throw new Error('QUERY_CANCELLED');
}

function readType(value: string): RedisValueType {
  if (
    value === 'string' ||
    value === 'hash' ||
    value === 'list' ||
    value === 'set' ||
    value === 'zset' ||
    value === 'stream' ||
    value === 'none'
  ) return value;
  return 'none';
}

function assertValidText(values: string[]): void {
  if (values.some((value) => value.includes('\uFFFD'))) {
    throw new Error('Redis 数据包含无法按 UTF-8 解码的字节；为避免乱码覆盖，请勿编辑此值');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
}

function assertRedisValue(value: unknown): asserts value is RedisKeyValue {
  if (!isRecord(value)) {
    throw new Error('Redis 值格式无效');
  }
  const raw = value;
  if (raw.kind === 'string' && typeof raw.text === 'string') return;
  if (raw.kind === 'hash' && isRecord(raw.entries)) {
    if (Object.values(raw.entries).every((entry) => typeof entry === 'string')) return;
  }
  if (raw.kind === 'list' && isStringArray(raw.items)) return;
  if (raw.kind === 'set' && isStringArray(raw.members)) return;
  if (raw.kind === 'zset' && Array.isArray(raw.items) && raw.items.every((item: unknown) =>
    isRecord(item) &&
    typeof item.member === 'string' &&
    typeof item.score === 'number' &&
    Number.isFinite(item.score),
  )) return;
  if (raw.kind === 'raw' && typeof raw.note === 'string') return;
  throw new Error('Redis 值格式无效');
}

export class RedisDriver implements DbDriver {
  readonly dialect = 'redis' as const;
  readonly capabilities = getDatabaseEngineDescriptor('redis');
  private connections = new Map<string, RedisConnection>();
  private cancelledQueryIds = new Set<string>();
  private activeQueryIds = new Set<string>();

  async connect(profile: ConnectionProfile): Promise<void> {
    if (profile.dialect !== 'redis') throw new Error('Redis 驱动不能使用非 Redis 连接配置');
    assertDbIndex(profile.config.database);
    if (this.connections.has(profile.id)) return;
    if (!profile.config.host.trim()) throw new Error('Redis 主机不能为空');
    if (!Number.isInteger(profile.config.port) || profile.config.port < 1 || profile.config.port > 65535) {
      throw new Error('Redis 端口必须在 1 到 65535 之间');
    }

    const client = createClient({
      username: profile.username || undefined,
      password: profile.password || undefined,
      database: profile.config.database,
      socket: {
        host: profile.config.host.trim(),
        port: profile.config.port,
        ...(profile.config.tls ? { tls: true } : {}),
        connectTimeout: 8000,
      },
    });
    client.on('error', (error) => console.error(`Redis ${profile.id} 客户端错误`, error));
    try {
      await client.connect();
      await client.ping();
      this.connections.set(profile.id, {
        clients: new Map([[profile.config.database, client]]),
        pending: new Map(),
      });
    } catch (error) {
      client.destroy();
      throw error;
    }
  }

  async disconnect(connectionId: string): Promise<void> {
    const connection = this.connections.get(connectionId);
    if (!connection) return;
    this.connections.delete(connectionId);
    await Promise.allSettled([
      ...[...connection.clients.values()].map((client) => client.close()),
      ...[...connection.pending.values()].map(async (pending) => (await pending).close()),
    ]);
  }

  async listTables(_connectionId: string, signal?: AbortSignal): Promise<TableRef[]> {
    if (signal?.aborted) throw new Error('QUERY_CANCELLED');
    return [];
  }

  async inspectTable(
    _connectionId: string,
    _tableName: string,
    _schema?: string,
  ): Promise<TableSchemaDetail> {
    throw new Error('Redis 使用 Key-Value 工作台，不支持关系表结构检查');
  }

  async query(_req: QueryRequest, _signal: AbortSignal): Promise<QueryChunkResult> {
    throw new Error('Redis 连接不支持执行 SQL 查询，请使用 Key-Value 工作台');
  }

  async runInTransaction(
    _connectionId: string,
    _operation: (tx: MutationTransaction) => void,
  ): Promise<void> {
    throw new Error('Redis 驱动不支持 SQL 事务工作流');
  }

  async testConnection(connectionId: string): Promise<string> {
    await this.getClient(connectionId);
    return 'Redis';
  }

  async scanRedisKeys(req: RedisScanRequest, signal: AbortSignal): Promise<RedisScanResult> {
    assertDbIndex(req.dbIndex);
    if (!Number.isInteger(req.cursor) || req.cursor < 0) throw new Error('Redis SCAN 游标无效');
    const count = req.count ?? 100;
    if (!Number.isInteger(count) || count < 1 || count > 500) {
      throw new Error('每次扫描数量必须在 1 到 500 之间');
    }
    assertNotCancelled(req.queryId, signal, this.cancelledQueryIds);
    this.activeQueryIds.add(req.queryId);
    try {
      const client = await this.getClient(req.connectionId, req.dbIndex);
      const page = await client.scan(String(req.cursor), {
        MATCH: req.match || '*',
        COUNT: count,
      });
      assertNotCancelled(req.queryId, signal, this.cancelledQueryIds);
      assertValidText(page.keys);
      if (page.keys.length === 0) return { cursor: Number(page.cursor), keys: [] };

      const metadataQuery = client.multi();
      for (const key of page.keys) metadataQuery.type(key).ttl(key);
      assertNotCancelled(req.queryId, signal, this.cancelledQueryIds);
      const metadata = await metadataQuery.exec();
      assertNotCancelled(req.queryId, signal, this.cancelledQueryIds);

      const keys: RedisKeySummary[] = page.keys.map((key, index) => ({
        key,
        type: readType(String(metadata[index * 2])),
        ttl: Number(metadata[index * 2 + 1]),
      }));
      return { cursor: Number(page.cursor), keys };
    } finally {
      this.cancelledQueryIds.delete(req.queryId);
      this.activeQueryIds.delete(req.queryId);
    }
  }

  cancelQuery(queryId: string): void {
    if (this.activeQueryIds.has(queryId)) this.cancelledQueryIds.add(queryId);
  }

  async getRedisKey(req: RedisKeyDetailRequest): Promise<RedisKeyDetail> {
    assertDbIndex(req.dbIndex);
    assertKey(req.key);
    const client = await this.getClient(req.connectionId, req.dbIndex);
    const [typeResult, ttl] = await Promise.all([client.type(req.key), client.ttl(req.key)]);
    const type = readType(typeResult);
    if (type === 'none') return { key: req.key, type, ttl, value: { kind: 'raw', note: 'Key 不存在或已被删除' } };

    if (type === 'string') {
      const text = await client.get(req.key);
      if (text === null) return { key: req.key, type: 'none', ttl: -2, value: { kind: 'raw', note: 'Key 已被删除' } };
      assertValidText([text]);
      return {
        key: req.key,
        type,
        ttl,
        value: { kind: 'string', text, bytes: Buffer.byteLength(text, 'utf8') },
      };
    }
    if (type === 'hash') {
      const entries = await client.hGetAll(req.key);
      assertValidText([req.key, ...Object.keys(entries), ...Object.values(entries)]);
      return { key: req.key, type, ttl, value: { kind: 'hash', entries } };
    }
    if (type === 'list') {
      const [total, items] = await Promise.all([
        client.lLen(req.key),
        client.lRange(req.key, 0, REDIS_VALUE_LIMIT - 1),
      ]);
      assertValidText([req.key, ...items]);
      return { key: req.key, type, ttl, value: { kind: 'list', items, total } };
    }
    if (type === 'set') {
      const [total, members] = await Promise.all([
        client.sCard(req.key),
        client.sMembers(req.key),
      ]);
      assertValidText([req.key, ...members]);
      return {
        key: req.key,
        type,
        ttl,
        value: { kind: 'set', members: members.slice(0, REDIS_VALUE_LIMIT), total },
      };
    }
    if (type === 'zset') {
      const [total, items] = await Promise.all([
        client.zCard(req.key),
        client.zRangeWithScores(req.key, 0, REDIS_VALUE_LIMIT - 1),
      ]);
      assertValidText([req.key, ...items.map((item) => item.value)]);
      return {
        key: req.key,
        type,
        ttl,
        value: {
          kind: 'zset',
          items: items.map((item) => ({ member: item.value, score: item.score })),
          total,
        },
      };
    }
    return {
      key: req.key,
      type,
      ttl,
      value: { kind: 'raw', note: type === 'stream' ? 'Redis Stream 暂不支持查看或编辑' : `不支持的 Redis 类型：${type}` },
    };
  }

  async saveRedisValue(req: RedisSaveValueRequest): Promise<void> {
    assertDbIndex(req.dbIndex);
    assertKey(req.key);
    let value: RedisKeyValue;
    switch (req.kind) {
      case 'string':
        value = { kind: 'string', text: req.value, bytes: 0 };
        break;
      case 'hash':
        value = { kind: 'hash', entries: req.entries };
        break;
      case 'list':
        value = { kind: 'list', items: req.items, total: req.items.length };
        break;
      case 'set':
        value = { kind: 'set', members: req.members, total: req.members.length };
        break;
      case 'zset':
        value = { kind: 'zset', items: req.items, total: req.items.length };
        break;
      default:
        throw new Error('无效的 Redis 值类型');
    }
    assertRedisValue(value);

    if (req.ttl !== undefined && (
      !Number.isInteger(req.ttl) ||
      req.ttl < -1 ||
      req.ttl === 0 ||
      req.ttl > 2_147_483_647
    )) {
      throw new Error('TTL 必须为 -1（永不过期）或正整数');
    }

    const client = await this.getClient(req.connectionId, req.dbIndex);
    const currentType = readType(await client.type(req.key));
    if (req.createOnly && currentType !== 'none') {
      throw new Error('Redis Key 已存在，请选择另一个 Key 名称');
    }
    if (!req.createOnly && currentType === 'none') {
      throw new Error('Redis Key 不存在或已被删除，请刷新后重试');
    }

    const targetType: RedisValueType = value.kind === 'string'
      ? 'string'
      : value.kind;
    if (currentType !== 'none' && currentType !== targetType) {
      throw new Error(`Redis Key 类型已变更（当前 ${currentType}，提交内容为 ${targetType}），请刷新后重试`);
    }

    const previousTtl = currentType === 'none' ? -2 : await client.ttl(req.key);
    const ttl = req.ttl ?? previousTtl;
    if (value.kind === 'hash') {
      const entries = Object.entries(value.entries);
      if (entries.length === 0) {
        if (req.createOnly) throw new Error('新建 Hash 至少需要一个字段');
        await client.del(req.key);
      } else {
        assertValidText([req.key, ...entries.flat()]);
        const oldFields = currentType === 'hash'
          ? Object.keys(await client.hGetAll(req.key))
          : [];
        await client.hSet(req.key, Object.fromEntries(entries));
        const removedFields = oldFields.filter((field) => !Object.prototype.hasOwnProperty.call(value.entries, field));
        if (removedFields.length > 0) await client.hDel(req.key, removedFields);
      }
    } else if (value.kind === 'set') {
      if (value.members.length === 0) {
        if (req.createOnly) throw new Error('新建 Set 至少需要一个成员');
        await client.del(req.key);
      } else {
        assertValidText([req.key, ...value.members]);
        await this.replaceWithTemporaryKey(client, req.key, async (temporaryKey) => {
          await client.sAdd(temporaryKey, value.members);
        });
      }
    } else if (value.kind === 'zset') {
      if (value.items.length === 0) {
        if (req.createOnly) throw new Error('新建 ZSet 至少需要一个成员');
        await client.del(req.key);
      } else {
        assertValidText([req.key, ...value.items.map((item) => item.member)]);
        if (value.items.some((item) => !Number.isFinite(item.score))) {
          throw new Error('ZSet score 必须是有效数字');
        }
        await this.replaceWithTemporaryKey(client, req.key, async (temporaryKey) => {
          await client.zAdd(temporaryKey, value.items.map(({ member, score }) => ({ value: member, score })));
        });
      }
    } else if (value.kind === 'list') {
      if (value.items.length === 0) {
        if (req.createOnly) throw new Error('新建 List 至少需要一个元素');
        await client.del(req.key);
      } else {
        assertValidText([req.key, ...value.items]);
        await this.replaceWithTemporaryKey(client, req.key, async (temporaryKey) => {
          await client.rPush(temporaryKey, value.items);
        });
      }
    } else if (value.kind === 'string') {
      assertValidText([req.key, value.text]);
      await client.set(req.key, value.text);
    } else {
      throw new Error('此 Redis 类型暂不支持编辑');
    }

    if (await client.exists(req.key)) {
      if (ttl > 0) await client.expire(req.key, ttl);
      else if (ttl === -1 && previousTtl > 0) await client.persist(req.key);
    }
  }

  async delRedisKey(req: RedisDelKeyRequest): Promise<boolean> {
    assertDbIndex(req.dbIndex);
    assertKey(req.key);
    return (await (await this.getClient(req.connectionId, req.dbIndex)).del(req.key)) === 1;
  }

  async setRedisTtl(req: RedisSetTtlRequest): Promise<number> {
    assertDbIndex(req.dbIndex);
    assertKey(req.key);
    const client = await this.getClient(req.connectionId, req.dbIndex);
    if (req.mode === 'persist') {
      await client.persist(req.key);
      const ttl = await client.ttl(req.key);
      if (ttl === -2) throw new Error('Redis Key 不存在或已被删除');
      return ttl;
    }
    if (!Number.isInteger(req.seconds) || req.seconds < 1 || req.seconds > 2_147_483_647) {
      throw new Error('TTL 必须为 1 到 2147483647 之间的整数秒数');
    }
    if (!(await client.expire(req.key, req.seconds))) {
      throw new Error('Redis Key 不存在或 TTL 更新失败');
    }
    return client.ttl(req.key);
  }

  private async replaceWithTemporaryKey(
    client: RedisClient,
    key: string,
    populate: (temporaryKey: string) => Promise<void>,
  ): Promise<void> {
    let temporaryKey = `tmp:${key}:${crypto.randomUUID()}`;
    while (temporaryKey === key || await client.exists(temporaryKey)) {
      temporaryKey = `tmp:${key}:${crypto.randomUUID()}`;
    }
    try {
      await populate(temporaryKey);
      await client.rename(temporaryKey, key);
    } finally {
      await client.del(temporaryKey);
    }
  }

  async disposeAll(): Promise<void> {
    const ids = [...this.connections.keys()];
    await Promise.all(ids.map((id) => this.disconnect(id)));
    this.cancelledQueryIds.clear();
  }

  private async getClient(connectionId: string, dbIndex?: number): Promise<RedisClient> {
    const connection = this.connections.get(connectionId);
    if (!connection) throw new Error(`Redis 连接不存在或未建立: ${connectionId}`);
    const index = dbIndex ?? connection.clients.keys().next().value;
    if (index === undefined) throw new Error(`Redis 连接没有可用数据库: ${connectionId}`);
    assertDbIndex(index);
    const existing = connection.clients.get(index);
    if (existing) return existing;
    const inFlight = connection.pending.get(index);
    if (inFlight) return inFlight;

    const source = connection.clients.values().next().value;
    if (!source) throw new Error(`Redis 连接没有可用客户端: ${connectionId}`);
    const task = (async () => {
      const client = source.duplicate({ database: index });
      client.on('error', (error) => console.error(`Redis ${connectionId}/${index} 客户端错误`, error));
      try {
        await client.connect();
        connection.clients.set(index, client);
        return client;
      } catch (error) {
        client.destroy();
        throw error;
      } finally {
        connection.pending.delete(index);
      }
    })();
    connection.pending.set(index, task);
    return task;
  }
}
