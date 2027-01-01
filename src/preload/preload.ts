import { contextBridge, ipcRenderer } from 'electron';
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
} from '../shared/database';
import type { ExportFormat, ExportRequest, ImportCsvRequest, TransferProgressEvent } from '../shared/transfer';
import type { WorkspaceSnapshot } from '../shared/workspace';
import type { AppSettings, AppTheme } from '../shared/app-settings';
import type { ApplyResultEditsRequest, ApplyResultEditsResult } from '../shared/edit';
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
} from '../shared/driver';
import { APP_SETTINGS_CHANNELS, DB_CHANNELS, EDIT_CHANNELS, TRANSFER_CHANNELS, WORKSPACE_CHANNELS } from '../shared/ipc';

const dbApi = {
  profiles: (): Promise<ApiResponse<ConnectionSummary[]>> =>
    ipcRenderer.invoke(DB_CHANNELS.profiles),
  connectionState: (): Promise<ApiResponse<ConnectionState>> =>
    ipcRenderer.invoke(DB_CHANNELS.connectionState),
  saveLastConnection: (connectionId: string): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.saveLastConnection, connectionId),
  connectSavedProfile: (connectionId: string): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.connectSavedProfile, connectionId),
  deleteProfile: (profileId: string): Promise<ApiResponse<{ deleted: boolean }>> =>
    ipcRenderer.invoke(DB_CHANNELS.deleteProfile, profileId),
  renameProfile: (payload: { connectionId: string; name: string }): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.renameProfile, payload),
  updateProfileOrganization: (
    payload: UpdateConnectionOrganizationRequest,
  ): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.updateProfileOrganization, payload),
  pickDatabaseFile: (): Promise<ApiResponse<{ filePath: string | null }>> =>
    ipcRenderer.invoke(DB_CHANNELS.pickDatabaseFile),
  validateDatabasePath: (
    filePath: string,
  ): Promise<ApiResponse<{ exists: boolean; isFile: boolean; resolvedPath: string }>> =>
    ipcRenderer.invoke(DB_CHANNELS.validateDatabasePath, filePath),
  testConnection: (profile: ConnectionProfile): Promise<ApiResponse<TestConnectionResult>> =>
    ipcRenderer.invoke(DB_CHANNELS.testConnection, profile),
  connect: (profile: ConnectionProfile): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.connect, profile),
  disconnect: (connectionId: string): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.disconnect, connectionId),
  listTables: (req: TableListRequest): Promise<ApiResponse<TableRef[]>> =>
    ipcRenderer.invoke(DB_CHANNELS.listTables, req),
  inspectTable: (payload: {
    connectionId: string;
    tableName: string;
    schema?: string;
  }): Promise<ApiResponse<TableSchemaDetail>> =>
    ipcRenderer.invoke(DB_CHANNELS.tableSchema, payload),
  query: (req: QueryRequest): Promise<ApiResponse<QueryChunkResult>> => {
    const payload: QueryRequest = {
      connectionId: req.connectionId,
      queryId: req.queryId,
      sql: req.sql,
      ...(req.params !== undefined ? { params: req.params } : {}),
      ...(req.limit !== undefined ? { limit: req.limit } : {}),
      ...(req.offset !== undefined ? { offset: req.offset } : {}),
    };
    return ipcRenderer.invoke(DB_CHANNELS.query, payload);
  },
  mongoFind: (req: MongoFindRequest): Promise<ApiResponse<MongoFindResult>> =>
    ipcRenderer.invoke(DB_CHANNELS.mongoFind, req),
  mongoCollectionSchema: (
    req: MongoCollectionSchemaRequest,
  ): Promise<ApiResponse<MongoCollectionSchema>> =>
    ipcRenderer.invoke(DB_CHANNELS.mongoCollectionSchema, req),
  mongoInsert: (req: MongoInsertRequest): Promise<ApiResponse<{ idKey: string }>> =>
    ipcRenderer.invoke(DB_CHANNELS.mongoInsert, req),
  mongoUpdate: (req: MongoUpdateRequest): Promise<ApiResponse<{ modified: boolean }>> =>
    ipcRenderer.invoke(DB_CHANNELS.mongoUpdate, req),
  mongoDelete: (req: MongoDeleteRequest): Promise<ApiResponse<{ deleted: boolean }>> =>
    ipcRenderer.invoke(DB_CHANNELS.mongoDelete, req),
  redisScan: (req: RedisScanRequest): Promise<ApiResponse<RedisScanResult>> =>
    ipcRenderer.invoke(DB_CHANNELS.redisScan, req),
  redisKeyDetail: (req: RedisKeyDetailRequest): Promise<ApiResponse<RedisKeyDetail>> =>
    ipcRenderer.invoke(DB_CHANNELS.redisKeyDetail, req),
  redisSaveValue: (req: RedisSaveValueRequest): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.redisSaveValue, req),
  redisDelKey: (req: RedisDelKeyRequest): Promise<ApiResponse<{ deleted: boolean }>> =>
    ipcRenderer.invoke(DB_CHANNELS.redisDelKey, req),
  redisSetTtl: (req: RedisSetTtlRequest): Promise<ApiResponse<{ ttl: number }>> =>
    ipcRenderer.invoke(DB_CHANNELS.redisSetTtl, req),

  cancel: (queryId: string): Promise<ApiResponse<void>> =>
    ipcRenderer.invoke(DB_CHANNELS.cancel, queryId),
  transfer: {
  pickExportPath: (payload: { format: ExportFormat; defaultName?: string }) =>
    ipcRenderer.invoke(TRANSFER_CHANNELS.pickExportPath, payload),
  pickImportCsv: () =>
    ipcRenderer.invoke(TRANSFER_CHANNELS.pickImportCsv),
  previewCsvHeaders: (payload: { filePath: string; delimiter?: string; hasHeader?: boolean }) =>
    ipcRenderer.invoke(TRANSFER_CHANNELS.previewCsvHeaders, payload),
  exportStream: (req: ExportRequest) =>
    ipcRenderer.invoke(TRANSFER_CHANNELS.exportStream, req),
  importCsv: (req: ImportCsvRequest) =>
    ipcRenderer.invoke(TRANSFER_CHANNELS.importCsv, req),
  cancel: (transferId: string) =>
    ipcRenderer.invoke(TRANSFER_CHANNELS.cancel, transferId),
  onProgress: (listener: (event: TransferProgressEvent) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, data: TransferProgressEvent) => listener(data);
    ipcRenderer.on(TRANSFER_CHANNELS.progress, handler);
    return () => ipcRenderer.removeListener(TRANSFER_CHANNELS.progress, handler);
  },
},
  workspace: {
    load: (): Promise<ApiResponse<WorkspaceSnapshot | null>> =>
      ipcRenderer.invoke(WORKSPACE_CHANNELS.load),
    save: (snapshot: WorkspaceSnapshot): Promise<ApiResponse<void>> =>
      ipcRenderer.invoke(WORKSPACE_CHANNELS.save, snapshot),
    reset: (): Promise<ApiResponse<void>> =>
      ipcRenderer.invoke(WORKSPACE_CHANNELS.reset),
  },
  appSettings: {
    load: (): Promise<ApiResponse<AppSettings>> =>
      ipcRenderer.invoke(APP_SETTINGS_CHANNELS.load),
    save: (settings: AppSettings): Promise<ApiResponse<AppSettings>> =>
      ipcRenderer.invoke(APP_SETTINGS_CHANNELS.save, settings),
    setTheme: (theme: AppTheme): Promise<ApiResponse<AppTheme>> =>
      ipcRenderer.invoke(APP_SETTINGS_CHANNELS.setTheme, theme),
  },
  edit: {
    applyMutations: (request: ApplyResultEditsRequest): Promise<ApiResponse<ApplyResultEditsResult>> =>
      ipcRenderer.invoke(EDIT_CHANNELS.applyMutations, request),
  },
};


contextBridge.exposeInMainWorld('dbApi', dbApi);

