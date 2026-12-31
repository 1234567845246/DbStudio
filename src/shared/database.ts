import type {
  DatabaseEngine,
  DatabaseEngineDescriptor,
} from './driver';

export type { DatabaseEngine } from './driver';

export type DbDialect = DatabaseEngine;

export interface DatabaseConnectionConfigs {
  sqlite: { databasePath: string };
  mongodb: { uri: string; database: string };
  mysql: { host: string; port: number; database: string; ssl: boolean };
  postgres: { host: string; port: number; database: string; ssl: boolean };
  sqlserver: {
    host: string;
    port: number;
    database: string;
    encrypt: boolean;
    trustServerCertificate: boolean;
  };
  redis: { host: string; port: number; database: number; tls: boolean };
}

export type DatabaseConnectionConfig = DatabaseConnectionConfigs[DatabaseEngine];

interface ConnectionProfileBase {
  id: string;
  name: string;
  username?: string;
  password?: string;
  persist?: boolean;
  readOnly?: boolean;
}

export type ConnectionProfile = {
  [Engine in DatabaseEngine]: ConnectionProfileBase & {
    dialect: Engine;
    config: DatabaseConnectionConfigs[Engine];
  };
}[DatabaseEngine];

export interface TableRef {
  schema: string;
  name: string;
  type: 'table' | 'view';
}

export interface TableListRequest {
  connectionId: string;
  queryId: string;
}

export type SqlScalarParam = string | number | bigint | boolean | null | Uint8Array;
export type SqlQueryParams = SqlScalarParam[] | Record<string, SqlScalarParam>;

export interface QueryRequest {
  connectionId: string;
  queryId: string;
  sql: string;
  params?: SqlQueryParams;
  limit?: number;
  offset?: number;
}

export interface QueryChunkResult {
  columns: string[];
  rows: Record<string, unknown>[];
  hasMore: boolean;
  elapsedMs: number;
  editTarget?: {
    schema: string;
    tableName: string;
    primaryKeys: string[];
    columns: string[];
  };
}

export type ApiErrorCode =
  | 'INVALID_INPUT'
  | 'CONNECTION_FAILED'
  | 'QUERY_CANCELLED'
  | 'QUERY_FAILED'
  | 'UNSAFE_EXPORT_SQL'
  | 'CANCELLED'
  | 'EXPORT_FAILED'
  | 'IMPORT_FAILED'
  | 'PICK_EXPORT_FAILED'
  | 'PICK_IMPORT_FAILED'
  | 'PREVIEW_CSV_FAILED'
  | 'NOT_CONNECTED'
  | 'READONLY_VIOLATION'
  | 'TRANSACTION_FAILED';

export interface ApiErrorPayload {
  code: ApiErrorCode;
  message: string;
}


export type ApiResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiErrorPayload };



export interface TestConnectionResult {
  ok: boolean;
  serverVersion?: string;
  latencyMs: number;
}

export interface QueryChunkResult {
  columns: string[];
  rows: Record<string, unknown>[];
  hasMore: boolean;
  elapsedMs: number;
  rowCount?: number; // 非 SELECT 语句的影响行数
}


interface ConnectionSummaryBase extends DatabaseEngineDescriptor {
  id: string;
  name: string;
  groupName: string;
  tags: string[];
  lastUsedAt?: number;
  username?: string;
  hasPassword: boolean;
  readOnly?: boolean;
}

export type ConnectionSummary = {
  [Engine in DatabaseEngine]: ConnectionSummaryBase & {
    dialect: Engine;
    config: DatabaseConnectionConfigs[Engine];
  };
}[DatabaseEngine];

export interface ConnectionState {
  lastConnectionId: string | null;
}

export interface UpdateConnectionOrganizationRequest {
  connectionId: string;
  groupName: string;
  tags: string[];
}



export interface TableColumnInfo {
  cid: number;
  name: string;
  type: string;
  notNull: boolean;
  defaultValue: string | null;
  primaryKeyOrder: number; // 0 表示非主键，>0 表示复合主键顺序
}

export interface TableIndexInfo {
  name: string;
  unique: boolean;
  origin: 'c' | 'u' | 'pk' | string;
  columns: string[];
}

export interface TableForeignKeyInfo {
  id: number;
  seq: number;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  onUpdate: string;
  onDelete: string;
}

export interface IncomingForeignKeyRef {
  id: number;
  seq: number;
  fromTable: string;
  fromColumn: string;
  toColumn: string;
  onDelete?: string;
  onUpdate?: string;
}



export interface TableSchemaDetail {
  schema: string;
  name: string;
  type: 'table' | 'view';
  columns: TableColumnInfo[];
  indexes: TableIndexInfo[];
  incomingForeignKeys: IncomingForeignKeyRef[];
  foreignKeys: TableForeignKeyInfo[];
  ddl: string;
}