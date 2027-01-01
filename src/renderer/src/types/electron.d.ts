import type {
  ApiResponse,
  ConnectionProfile,
  ConnectionState,
  ConnectionSummary,
  QueryChunkResult,
  QueryRequest,
  TableListRequest,
  TableRef,
  TableSchemaDetail,
  TestConnectionResult,
  UpdateConnectionOrganizationRequest,
} from '../../../shared/database';
import type { AppSettings, AppTheme } from '../../../shared/app-settings';
import type { ApplyResultEditsRequest, ApplyResultEditsResult } from '../../../shared/edit';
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
} from '../../../shared/driver';

export interface DbApi {
  profiles(): Promise<ApiResponse<ConnectionSummary[]>>;
  connectionState(): Promise<ApiResponse<ConnectionState>>;
  saveLastConnection(connectionId: string): Promise<ApiResponse<void>>;
  connectSavedProfile(connectionId: string): Promise<ApiResponse<void>>;
  deleteProfile(profileId: string): Promise<ApiResponse<{ deleted: boolean }>>;
  renameProfile(payload: { connectionId: string; name: string }): Promise<ApiResponse<void>>;
  updateProfileOrganization(payload: UpdateConnectionOrganizationRequest): Promise<ApiResponse<void>>;
  pickDatabaseFile(): Promise<ApiResponse<{ filePath: string | null }>>;
  validateDatabasePath(
    filePath: string,
  ): Promise<ApiResponse<{ exists: boolean; isFile: boolean; resolvedPath: string }>>;
  testConnection(profile: ConnectionProfile): Promise<ApiResponse<TestConnectionResult>>;
  connect(profile: ConnectionProfile): Promise<ApiResponse<void>>;
  disconnect(connectionId: string): Promise<ApiResponse<void>>;
  listTables(req: TableListRequest): Promise<ApiResponse<TableRef[]>>;
  inspectTable(payload: {
    connectionId: string;
    tableName: string;
    schema?: string;
  }): Promise<ApiResponse<TableSchemaDetail>>;
  query(req: QueryRequest): Promise<ApiResponse<QueryChunkResult>>;
  mongoFind(req: MongoFindRequest): Promise<ApiResponse<MongoFindResult>>;
  mongoCollectionSchema(
    req: MongoCollectionSchemaRequest,
  ): Promise<ApiResponse<MongoCollectionSchema>>;
  mongoInsert(req: MongoInsertRequest): Promise<ApiResponse<{ idKey: string }>>;
  mongoUpdate(req: MongoUpdateRequest): Promise<ApiResponse<{ modified: boolean }>>;
  mongoDelete(req: MongoDeleteRequest): Promise<ApiResponse<{ deleted: boolean }>>;
  redisScan(req: RedisScanRequest): Promise<ApiResponse<RedisScanResult>>;
  redisKeyDetail(req: RedisKeyDetailRequest): Promise<ApiResponse<RedisKeyDetail>>;
  redisSaveValue(req: RedisSaveValueRequest): Promise<ApiResponse<void>>;
  redisDelKey(req: RedisDelKeyRequest): Promise<ApiResponse<{ deleted: boolean }>>;
  redisSetTtl(req: RedisSetTtlRequest): Promise<ApiResponse<{ ttl: number }>>;
  cancel(queryId: string): Promise<ApiResponse<void>>;
  transfer: {
    pickExportPath(payload: {
      format: ExportFormat;
      defaultName?: string;
    }): Promise<ApiResponse<{ filePath: string | null }>>;
    pickImportCsv(): Promise<ApiResponse<{ filePath: string | null }>>;
    previewCsvHeaders(payload: {
      filePath: string;
      delimiter?: string;
      hasHeader?: boolean;
    }): Promise<ApiResponse<{ headers: string[]; sampleRows: string[][] }>>;
    exportStream(req: ExportRequest): Promise<ApiResponse<TransferResult>>;
    importCsv(req: ImportCsvRequest): Promise<ApiResponse<TransferResult>>;
    cancel(transferId: string): Promise<ApiResponse<void>>;
    onProgress(listener: (event: TransferProgressEvent) => void): () => void;
  };
  workspace: {
    load: () => Promise<ApiResponse<WorkspaceSnapshot | null>>;
    save: (snapshot: WorkspaceSnapshot) => Promise<ApiResponse<void>>;
    reset: () => Promise<ApiResponse<void>>;
  };
  appSettings: {
    load: () => Promise<ApiResponse<AppSettings | null>>;
    save: (settings: AppSettings) => Promise<ApiResponse<AppSettings>>;
    setTheme: (theme: AppTheme) => Promise<ApiResponse<AppTheme>>;
  };
  edit: {
    applyMutations(request: ApplyResultEditsRequest): Promise<ApiResponse<ApplyResultEditsResult>>;
  };
}
declare global {
  interface Window {
    dbApi: DbApi;
  }
}