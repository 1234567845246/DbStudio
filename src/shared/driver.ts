export type DatabaseEngine =
  | 'sqlite'
  | 'mongodb'
  | 'mysql'
  | 'postgres'
  | 'sqlserver'
  | 'redis';
export type DatabaseFamily = 'relational' | 'document' | 'key-value';
export type DatabaseQueryModel = 'sql' | 'document' | 'key-value';

export interface DriverCapabilities {
  family: DatabaseFamily;
  queryModel: DatabaseQueryModel;
  supportsTransactions: boolean;
  supportsTableSchema: boolean;
  supportsCollectionSchema: boolean;
  supportsKeyBrowser: boolean;
  supportsIndexes: boolean;
  supportsKeyTtl: boolean;
  supportsCsvImport: boolean;
  supportsStreamingExport: boolean;
  supportsInlineGridEdit: boolean;
}

export interface DatabaseEngineDescriptor extends DriverCapabilities {}

const DATABASE_ENGINE_DESCRIPTORS: Record<DatabaseEngine, DatabaseEngineDescriptor> = {
  sqlite: {
    family: 'relational',
    queryModel: 'sql',
    supportsTransactions: true,
    supportsTableSchema: true,
    supportsCollectionSchema: false,
    supportsKeyBrowser: false,
    supportsIndexes: true,
    supportsKeyTtl: false,
    supportsCsvImport: true,
    supportsStreamingExport: true,
    supportsInlineGridEdit: true,
  },
  mongodb: {
    family: 'document',
    queryModel: 'document',
    supportsTransactions: false,
    supportsTableSchema: false,
    supportsCollectionSchema: true,
    supportsKeyBrowser: false,
    supportsIndexes: true,
    supportsKeyTtl: false,
    supportsCsvImport: false,
    supportsStreamingExport: false,
    supportsInlineGridEdit: false,
  },
  mysql: {
    family: 'relational',
    queryModel: 'sql',
    supportsTransactions: true,
    supportsTableSchema: true,
    supportsCollectionSchema: false,
    supportsKeyBrowser: false,
    supportsIndexes: true,
    supportsKeyTtl: false,
    supportsCsvImport: false,
    supportsStreamingExport: false,
    supportsInlineGridEdit: false,
  },
  postgres: {
    family: 'relational',
    queryModel: 'sql',
    supportsTransactions: true,
    supportsTableSchema: true,
    supportsCollectionSchema: false,
    supportsKeyBrowser: false,
    supportsIndexes: true,
    supportsKeyTtl: false,
    supportsCsvImport: false,
    supportsStreamingExport: false,
    supportsInlineGridEdit: false,
  },
  sqlserver: {
    family: 'relational',
    queryModel: 'sql',
    supportsTransactions: true,
    supportsTableSchema: true,
    supportsCollectionSchema: false,
    supportsKeyBrowser: false,
    supportsIndexes: true,
    supportsKeyTtl: false,
    supportsCsvImport: false,
    supportsStreamingExport: false,
    supportsInlineGridEdit: false,
  },
  redis: {
    family: 'key-value',
    queryModel: 'key-value',
    supportsTransactions: false,
    supportsTableSchema: false,
    supportsCollectionSchema: false,
    supportsKeyBrowser: true,
    supportsIndexes: false,
    supportsKeyTtl: true,
    supportsCsvImport: false,
    supportsStreamingExport: false,
    supportsInlineGridEdit: false,
  },
};

export function getDatabaseEngineDescriptor(engine: DatabaseEngine): DatabaseEngineDescriptor {
  return DATABASE_ENGINE_DESCRIPTORS[engine];
}

const DATABASE_ENGINE_NAMES: Record<DatabaseEngine, string> = {
  sqlite: 'SQLite',
  mongodb: 'MongoDB',
  mysql: 'MySQL',
  postgres: 'PostgreSQL',
  sqlserver: 'SQL Server',
  redis: 'Redis',
};

export function getDatabaseEngineName(engine: DatabaseEngine): string {
  return DATABASE_ENGINE_NAMES[engine];
}

export interface MongoFindRequest {
  connectionId: string;
  queryId: string;
  collection: string;
  filterJson: string;
  projectionJson?: string;
  sortJson?: string;
  limit: number;
  offset: number;
}

export interface MongoDocumentItem {
  doc: Record<string, unknown>;
  idKey: string;
}

export interface MongoFindResult {
  collection: string;
  documents: MongoDocumentItem[];
  hasMore: boolean;
  elapsedMs: number;
}

export interface MongoCollectionSchemaRequest {
  connectionId: string;
  queryId: string;
  collection: string;
  sampleSize?: number;
}

export interface MongoFieldTypeStat {
  type: string;
  count: number;
  percentage: number;
}

export interface MongoFieldSchema {
  path: string;
  occurrenceCount: number;
  types: MongoFieldTypeStat[];
}

export interface MongoCollectionIndex {
  name: string;
  keys: Array<{ field: string; direction: string }>;
  unique: boolean;
  sparse: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: Record<string, unknown>;
}

export interface MongoCollectionSchema {
  collection: string;
  sampledDocuments: number;
  fields: MongoFieldSchema[];
  indexes: MongoCollectionIndex[];
}

export interface MongoInsertRequest {
  connectionId: string;
  collection: string;
  documentJson: string;
}

export interface MongoUpdateRequest {
  connectionId: string;
  collection: string;
  idKey: string;
  updateJson: string;
}

export interface MongoDeleteRequest {
  connectionId: string;
  collection: string;
  idKey: string;
}
