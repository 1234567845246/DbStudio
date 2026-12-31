import {
  Binary,
  Decimal128,
  Long,
  MongoClient,
  ObjectId,
  Timestamp,
  type Collection,
  type Document,
  type Filter,
} from 'mongodb';
import type {
  ConnectionProfile,
  QueryChunkResult,
  QueryRequest,
  TableRef,
  TableSchemaDetail,
} from '../../../shared/database';
import type {
  MongoCollectionIndex,
  MongoCollectionSchema,
  MongoCollectionSchemaRequest,
  MongoDocumentItem,
  MongoFindRequest,
  MongoFindResult,
} from '../../../shared/driver';
import { getDatabaseEngineDescriptor } from '../../../shared/driver';
import type { DbDriver, MutationTransaction } from '../driver';
import { serializeMongoDocument } from './mongoSerializer';

function parseJsonObject(raw: string, label: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} 必须是 JSON 对象`);
  }
  return parsed as Record<string, unknown>;
}

function decodeExtendedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeExtendedJson);
  if (!value || typeof value !== 'object') return value;

  const object = value as Record<string, unknown>;
  if (Object.keys(object).length === 1 && typeof object.$oid === 'string') {
    return new ObjectId(object.$oid);
  }
  if (Object.keys(object).length === 1 && typeof object.$date === 'string') {
    const date = new Date(object.$date);
    if (Number.isNaN(date.getTime())) throw new Error('无效的 $date 值');
    return date;
  }
  if (Object.keys(object).length === 1 && typeof object.$numberDecimal === 'string') {
    return Decimal128.fromString(object.$numberDecimal);
  }
  if (Object.keys(object).length === 1 && typeof object.$numberLong === 'string') {
    return Long.fromString(object.$numberLong);
  }
  if (Object.keys(object).length === 1 && object.$binary && typeof object.$binary === 'object') {
    const binary = object.$binary as Record<string, unknown>;
    if (
      typeof binary.base64 !== 'string' ||
      typeof binary.subType !== 'number' ||
      !Number.isInteger(binary.subType) ||
      binary.subType < 0 ||
      binary.subType > 255
    ) {
      throw new Error('无效的 $binary 值');
    }
    return Binary.createFromBase64(binary.base64, binary.subType);
  }
  if (Object.keys(object).length === 1 && object.$timestamp && typeof object.$timestamp === 'object') {
    const timestamp = object.$timestamp as Record<string, unknown>;
    if (
      typeof timestamp.t !== 'number' ||
      typeof timestamp.i !== 'number' ||
      !Number.isInteger(timestamp.t) ||
      !Number.isInteger(timestamp.i) ||
      timestamp.t < 0 ||
      timestamp.i < 0 ||
      timestamp.t > 0xffffffff ||
      timestamp.i > 0xffffffff
    ) {
      throw new Error('无效的 $timestamp 值');
    }
    return Timestamp.fromBits(timestamp.i, timestamp.t);
  }
  const decoded: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(object)) {
    decoded[key] = decodeExtendedJson(nested);
  }
  return decoded;
}

function encodeMongoUri(profile: Extract<ConnectionProfile, { dialect: 'mongodb' }>): string {
  const host = profile.config.uri.trim() || 'mongodb://127.0.0.1:27017';
  const url = new URL(host);
  if (url.protocol !== 'mongodb:' && url.protocol !== 'mongodb+srv:') {
    throw new Error('MongoDB 地址必须以 mongodb:// 或 mongodb+srv:// 开头');
  }
  if (profile.username) {
    url.username = profile.username;
    if (profile.password) url.password = profile.password;
  }
  return url.toString();
}

function makeDocumentItem(document: Document): MongoDocumentItem {
  const serialized = serializeMongoDocument(document);
  const serializedId = serialized._id;
  const idKey = serializedId && typeof serializedId === 'object' &&
    '$oid' in serializedId && typeof serializedId.$oid === 'string'
    ? serializedId.$oid
    : JSON.stringify(serializedId ?? null);
  return { doc: serialized, idKey };
}

function getMongoValueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (value instanceof ObjectId) return 'objectId';
  if (value instanceof Decimal128) return 'decimal128';
  if (value instanceof Long) return 'long';
  if (value instanceof Timestamp) return 'timestamp';
  if (value instanceof Binary) return 'binary';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'bigint') return 'bigint';
  if (typeof value === 'object') {
    const bsonType = (value as { _bsontype?: unknown })._bsontype;
    return typeof bsonType === 'string' ? bsonType : 'object';
  }
  return typeof value;
}

function isNestedDocument(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof ObjectId) &&
    !(value instanceof Decimal128) &&
    !(value instanceof Long) &&
    !(value instanceof Timestamp) &&
    !(value instanceof Binary) &&
    !('_bsontype' in value),
  );
}

function inferSampledFields(documents: Document[]) {
  const countsByPath = new Map<string, Map<string, number>>();
  const recordValue = (path: string, value: unknown): void => {
    const type = getMongoValueType(value);
    let counts = countsByPath.get(path);
    if (!counts) {
      counts = new Map<string, number>();
      countsByPath.set(path, counts);
    }
    counts.set(type, (counts.get(type) ?? 0) + 1);

    if (Array.isArray(value)) {
      for (const item of value) recordValue(`${path}[]`, item);
    } else if (isNestedDocument(value)) {
      for (const [key, nestedValue] of Object.entries(value)) {
        recordValue(path ? `${path}.${key}` : key, nestedValue);
      }
    }
  };

  for (const document of documents) {
    for (const [key, value] of Object.entries(document)) recordValue(key, value);
  }

  return Array.from(countsByPath, ([path, counts]) => {
    const occurrenceCount = Array.from(counts.values()).reduce((sum, count) => sum + count, 0);
    return {
      path,
      occurrenceCount,
      types: Array.from(counts, ([type, count]) => ({
        type,
        count,
        percentage: Math.round((count / occurrenceCount) * 1000) / 10,
      })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
    };
  }).sort((a, b) => a.path.localeCompare(b.path));
}

function mapMongoIndexes(indexes: Array<{
  name?: string;
  key: Document;
  unique?: boolean;
  sparse?: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: Document;
}>): MongoCollectionIndex[] {
  return indexes.map((index) => ({
    name: index.name ?? '(unnamed)',
    keys: Object.entries(index.key).map(([field, direction]) => ({
      field,
      direction: String(direction),
    })),
    unique: index.unique === true,
    sparse: index.sparse === true,
    ...(typeof index.expireAfterSeconds === 'number'
      ? { expireAfterSeconds: index.expireAfterSeconds }
      : {}),
    ...(index.partialFilterExpression
      ? {
          partialFilterExpression: serializeMongoDocument(index.partialFilterExpression),
        }
      : {}),
  }));
}

function idValue(idKey: string): unknown {
  if (/^[\da-f]{24}$/i.test(idKey)) return new ObjectId(idKey);
  let parsed: unknown;
  try {
    parsed = JSON.parse(idKey) as unknown;
  } catch {
    return idKey;
  }
  return decodeExtendedJson(parsed);
}

export class MongoDriver implements DbDriver {
  readonly dialect = 'mongodb' as const;
  readonly capabilities = getDatabaseEngineDescriptor('mongodb');
  private clients = new Map<string, MongoClient>();
  private databaseNames = new Map<string, string>();

  async connect(profile: ConnectionProfile): Promise<void> {
    if (profile.dialect !== 'mongodb') throw new Error('MongoDB 驱动不能使用非 MongoDB 连接配置');
    if (this.clients.has(profile.id)) return;
    const client = new MongoClient(encodeMongoUri(profile), {
      serverSelectionTimeoutMS: 8000,
    });
    try {
      await client.connect();
      await client.db(profile.config.database || 'test').command({ ping: 1 });
      this.clients.set(profile.id, client);
      this.databaseNames.set(profile.id, profile.config.database || 'test');
    } catch (error) {
      await client.close();
      throw error;
    }
  }

  async disconnect(connectionId: string): Promise<void> {
    const client = this.clients.get(connectionId);
    if (!client) return;
    this.clients.delete(connectionId);
    this.databaseNames.delete(connectionId);
    await client.close();
  }

  async listTables(connectionId: string, signal?: AbortSignal): Promise<TableRef[]> {
    const db = this.getDb(connectionId);
    const collections = await db.listCollections({}, { nameOnly: true, signal }).toArray();
    if (signal?.aborted) throw new Error('QUERY_CANCELLED');
    return collections
      .map((item) => ({
        schema: db.databaseName,
        name: item.name,
        type: 'table' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async inspectTable(
    _connectionId: string,
    _tableName: string,
    _schema?: string,
  ): Promise<TableSchemaDetail> {
    throw new Error('MongoDB 使用文档视图，不支持关系表结构检查');
  }

  async query(_req: QueryRequest, _signal: AbortSignal): Promise<QueryChunkResult> {
    throw new Error('MongoDB 连接不支持执行 SQL 查询，请使用文档查询视图');
  }

  async testConnection(connectionId: string): Promise<string | undefined> {
    const result = await this.getDb(connectionId).command({ buildInfo: 1 });
    return typeof result.version === 'string' ? result.version : undefined;
  }

  async findDocuments(req: MongoFindRequest, signal: AbortSignal): Promise<MongoFindResult> {
    if (!Number.isInteger(req.limit) || req.limit < 1 || req.limit > 500) {
      throw new Error('每页文档数量必须在 1 到 500 之间');
    }
    if (!Number.isInteger(req.offset) || req.offset < 0) {
      throw new Error('文档偏移量必须为非负整数');
    }
    const start = performance.now();
    const db = this.getDb(req.connectionId);
    const filter = decodeExtendedJson(parseJsonObject(req.filterJson || '{}', 'Filter')) as Document;
    const projection = req.projectionJson
      ? decodeExtendedJson(parseJsonObject(req.projectionJson, 'Projection')) as Document
      : undefined;
    if (projection) {
      const inclusionProjection = Object.values(projection).some((value) => value === 1 || value === true);
      if (inclusionProjection) projection._id = 1;
      else delete projection._id;
    }
    const sort = req.sortJson
      ? decodeExtendedJson(parseJsonObject(req.sortJson, 'Sort')) as Document
      : undefined;

    const cursor = this.getCollection(db, req.collection)
      .find(filter, { projection, sort, skip: req.offset, limit: req.limit + 1, signal });
    try {
      const fetched = await cursor.toArray();
      if (signal.aborted) throw new Error('QUERY_CANCELLED');
      const hasMore = fetched.length > req.limit;
      const documents = (hasMore ? fetched.slice(0, req.limit) : fetched).map(makeDocumentItem);
      return {
        collection: req.collection,
        documents,
        hasMore,
        elapsedMs: Math.round(performance.now() - start),
      };
    } finally {
      await cursor.close();
    }
  }

  async inspectCollection(
    req: MongoCollectionSchemaRequest,
    signal: AbortSignal,
  ): Promise<MongoCollectionSchema> {
    const sampleSize = req.sampleSize ?? 100;
    if (!Number.isInteger(sampleSize) || sampleSize < 1 || sampleSize > 1000) {
      throw new Error('字段采样数量必须在 1 到 1000 之间');
    }
    if (signal.aborted) throw new Error('QUERY_CANCELLED');

    const collection = this.getCollection(this.getDb(req.connectionId), req.collection);
    const indexCursor = collection.listIndexes();
    const sampleCursor = collection.aggregate(
      [{ $sample: { size: sampleSize } }],
      { signal },
    );
    let abortHandler: (() => void) | undefined;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortHandler = () => reject(new Error('QUERY_CANCELLED'));
      signal.addEventListener('abort', abortHandler, { once: true });
    });
    if (signal.aborted) abortHandler?.();
    try {
      const [indexes, documents] = await Promise.race([
        Promise.all([indexCursor.toArray(), sampleCursor.toArray()]),
        abortPromise,
      ]);
      if (signal.aborted) throw new Error('QUERY_CANCELLED');
      return {
        collection: req.collection,
        sampledDocuments: documents.length,
        fields: inferSampledFields(documents),
        indexes: mapMongoIndexes(indexes),
      };
    } finally {
      if (abortHandler) signal.removeEventListener('abort', abortHandler);
      await Promise.allSettled([indexCursor.close(), sampleCursor.close()]);
    }
  }

  async insertOne(
    connectionId: string,
    collection: string,
    document: Record<string, unknown>,
  ): Promise<MongoDocumentItem> {
    const result = await this.getCollection(this.getDb(connectionId), collection).insertOne(
      decodeExtendedJson(document) as Document,
    );
    const inserted = await this.getCollection(this.getDb(connectionId), collection)
      .findOne({ _id: result.insertedId });
    if (!inserted) throw new Error('文档插入后无法重新读取');
    return makeDocumentItem(inserted);
  }

  async updateById(
    connectionId: string,
    collection: string,
    idKey: string,
    update: Record<string, unknown>,
  ): Promise<boolean> {
    if (Object.prototype.hasOwnProperty.call(update, '_id')) {
      throw new Error('不能通过文档内容修改 _id');
    }
    const result = await this.getCollection(this.getDb(connectionId), collection).replaceOne(
      { _id: idValue(idKey) } as Filter<Document>,
      decodeExtendedJson(update) as Document,
    );
    if (result.matchedCount !== 1) throw new Error('文档不存在或已被删除');
    return result.modifiedCount === 1;
  }

  async deleteById(connectionId: string, collection: string, idKey: string): Promise<boolean> {
    const result = await this.getCollection(this.getDb(connectionId), collection)
      .deleteOne({ _id: idValue(idKey) } as Filter<Document>);
    if (result.deletedCount !== 1) throw new Error('文档不存在或已被删除');
    return true;
  }

  runInTransaction(
    _connectionId: string,
    _operation: (tx: MutationTransaction) => void,
  ): void {
    throw new Error('当前 MongoDB 驱动未启用事务工作流');
  }

  async disposeAll(): Promise<void> {
    const clients = [...this.clients.values()];
    this.clients.clear();
    this.databaseNames.clear();
    await Promise.all(clients.map((client) => client.close()));
  }

  private getDb(connectionId: string) {
    const client = this.clients.get(connectionId);
    const databaseName = this.databaseNames.get(connectionId);
    if (!client || !databaseName) throw new Error(`MongoDB 连接不存在或未建立: ${connectionId}`);
    return client.db(databaseName);
  }

  private getCollection(db: ReturnType<MongoClient['db']>, name: string): Collection<Document> {
    if (!name.trim() || name.includes('\0')) throw new Error('无效的集合名称');
    return db.collection(name);
  }
}
