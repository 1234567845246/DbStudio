export const DB_CHANNELS = {
  profiles: 'db:profiles',  //加载已保存的连接配置
  connectionState: 'db:connection-state',
  saveLastConnection: 'db:save-last-connection',
  connectSavedProfile: 'db:connect-saved-profile',
  deleteProfile: 'db:delete-profile',  //删除已保存的连接配置
  renameProfile: 'db:rename-profile',
  updateProfileOrganization: 'db:update-profile-organization',
  testConnection: 'db:test',
  pickDatabaseFile: 'db:pick-database-file',
  validateDatabasePath: 'db:validate-database-path',
  connect: 'db:connect',
  disconnect: 'db:disconnect',
  listTables: 'db:schemas',
  tableSchema: 'db:table-schema',
  query: 'db:query',
  mongoFind: 'db:mongo:find',
  mongoCollectionSchema: 'db:mongo:collection-schema',
  mongoInsert: 'db:mongo:insert',
  mongoUpdate: 'db:mongo:update',
  mongoDelete: 'db:mongo:delete',
  redisScan: 'db:redis:scan',
  redisKeyDetail: 'db:redis:key-detail',
  redisSaveValue: 'db:redis:save-value',
  redisDelKey: 'db:redis:del-key',
  redisSetTtl: 'db:redis:set-ttl',
  cancel: 'db:cancel',
} as const;

export const TRANSFER_CHANNELS = {
  pickExportPath: 'db:transfer:pick-export',
  pickImportCsv: 'db:transfer:pick-import-csv',
  previewCsvHeaders: 'db:transfer:preview-csv',
  exportStream: 'db:transfer:export',
  importCsv: 'db:transfer:import-csv',
  cancel: 'db:transfer:cancel',
  progress: 'db:transfer:progress',
} as const;


export const WORKSPACE_CHANNELS = {
  load: 'db:workspace:load',
  save: 'db:workspace:save',
  reset: 'db:workspace:reset',
} as const;

export const APP_SETTINGS_CHANNELS = {
  load: 'db:app-settings:load',
  save: 'db:app-settings:save',
  setTheme: 'db:app-settings:set-theme',
} as const;

export const EDIT_CHANNELS = {
  applyMutations: 'db:edit:apply-mutations',
} as const;