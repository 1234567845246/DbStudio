import type {
  ConnectionProfile,
  QueryChunkResult,
  QueryRequest,
  SqlScalarParam,
  TableRef,
  TableSchemaDetail,
} from '../../shared/database';
import type {
  DatabaseEngine,
  DriverCapabilities,
  MongoCollectionSchema,
  MongoCollectionSchemaRequest,
  MongoDocumentItem,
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

export interface MutationTransaction {
  execute(sql: string, params: SqlScalarParam[]): { changes?: number | bigint };
}

export interface DbDriver {
  readonly dialect: DatabaseEngine;
  readonly capabilities: DriverCapabilities;
  connect(profile: ConnectionProfile): Promise<void>;
  disconnect(connectionId: string): Promise<void>;
  listTables(connectionId: string, signal?: AbortSignal): Promise<TableRef[]>;
  inspectTable(
    connectionId: string,
    tableName: string,
    schema?: string,
  ): Promise<TableSchemaDetail>;
  query(req: QueryRequest, signal: AbortSignal): Promise<QueryChunkResult>;
  runInTransaction(connectionId: string, operation: (tx: MutationTransaction) => void): void;
  testConnection?(connectionId: string): Promise<string | undefined>;
  findDocuments?(req: MongoFindRequest, signal: AbortSignal): Promise<MongoFindResult>;
  inspectCollection?(
    req: MongoCollectionSchemaRequest,
    signal: AbortSignal,
  ): Promise<MongoCollectionSchema>;
  insertOne?(connectionId: string, collection: string, document: Record<string, unknown>): Promise<MongoDocumentItem>;
  updateById?(
    connectionId: string,
    collection: string,
    idKey: string,
    update: Record<string, unknown>,
  ): Promise<boolean>;
  deleteById?(connectionId: string, collection: string, idKey: string): Promise<boolean>;
  scanRedisKeys?(req: RedisScanRequest, signal: AbortSignal): Promise<RedisScanResult>;
  getRedisKey?(req: RedisKeyDetailRequest): Promise<RedisKeyDetail>;
  saveRedisValue?(req: RedisSaveValueRequest): Promise<void>;
  delRedisKey?(req: RedisDelKeyRequest): Promise<boolean>;
  setRedisTtl?(req: RedisSetTtlRequest): Promise<number>;
  cancelQuery?(queryId: string): void;
}