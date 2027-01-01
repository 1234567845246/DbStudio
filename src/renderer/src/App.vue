<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { ElMessageBox } from 'element-plus';
import { CaretRight, Close, Delete, Setting } from '@element-plus/icons-vue';
import { computed, reactive, ref, onMounted, onBeforeUnmount, toRaw, watch } from 'vue';
import type {
  ConnectionProfile,
  ConnectionSummary,
  SqlScalarParam,
  TableRef,
  TableSchemaDetail,
  UpdateConnectionOrganizationRequest,
} from '../../shared/database';
import type { MutationPreviewItem, RowMutation } from '../../shared/edit';
import type { ExportFormat, TransferProgressEvent } from '../../shared/transfer';
import type {
  MongoCollectionSchema,
  MongoCollectionSchemaRequest,
  MongoFindRequest,
} from '../../shared/driver';
import { getDatabaseEngineDescriptor } from '../../shared/driver';
import ResultToolbar from './components/ResultToolbar.vue';
import EditPreviewDialog from './components/EditPreviewDialog.vue';
import ConnectionDialog from './components/ConnectionDialog.vue';
import ResultGrid from './components/ResultGrid.vue';
import SchemaTree from './components/SchemaTree.vue';
import SqlCodeEditor from './components/SqlCodeEditor.vue';
import SqlParamsPanel from './components/SqlParamsPanel.vue';
import TableInspectorDrawer from './components/TableInspectorDrawer.vue';
import CsvImportDialog from './components/CsvImportDialog.vue';
import SettingsDialog from './components/SettingsDialog.vue';
import MongoDocumentViewer from './components/MongoDocumentViewer.vue';
import MongoCollectionInspectorDrawer from './components/MongoCollectionInspectorDrawer.vue';
import RedisKeyValueWorkbench from './components/RedisKeyValueWorkbench.vue';
import ConnectionBrowser from './components/ConnectionBrowser.vue';
import { useQuery } from './composables/useQuery';
import { makeEditRowKey, useResultEditor } from './composables/useResultEditor';
import { buildParameterizedMutations } from '../../shared/mutationBuilder';
import { flushAppSettings, loadAppSettings, useAppSettings } from './composables/useAppSettings';
import { useLocale } from './composables/useLocale';
import type { ConnectedSession, SqlTab } from './types/workspace';
import type { WorkspaceSnapshot } from '../../shared/workspace';

const settings = useAppSettings();
const { t } = useLocale();
const settingsVisible = ref(false);
const startupConnectionId = ref<string | null>(null);
const runShortcutLabel = computed(() =>
  t(settings.runShortcut === 'mod-shift-enter'
    ? '执行 (Ctrl/Cmd+Shift+Enter)'
    : '执行 (Ctrl/Cmd+Enter)'),
);
const runningByTabId = reactive<Record<string, boolean>>({});
const activeQueryIdByTabId = reactive<Record<string, string | null>>({});
const queryOwnerByQueryId = new Map<string, string>();
const querySeqByTabId = new Map<string, number>();
const tableListQueryIdByConnectionId = new Map<string, string>();
const { runTabSql: runTabSqlInternal, cancelTabSql } = useQuery({
  runningByTabId,
  activeQueryIdByTabId,
  queryOwnerByQueryId,
  querySeqByTabId,
});
const {
  draftsByTabId,
  submittingByTabId,
  dirtyCountByTabId,
  initBaseline,
  stageCellEdit,
  toggleDeleteRow,
  addInsertRow,
  buildMutations,
  clearDraft,
} = useResultEditor();
const editPreviewVisible = ref(false);
const editPreviewItems = ref<MutationPreviewItem[]>([]);
const editPreviewMutations = ref<RowMutation[]>([]);
const previewTabId = ref<string | null>(null);

// 抽屉状态
const inspectorVisible = ref(false);
const inspectorLoading = ref(false);
const inspectorDetail = ref<TableSchemaDetail | null>(null);
const mongoInspectorVisible = ref(false);
const mongoInspectorLoading = ref(false);
const mongoInspectorDetail = ref<MongoCollectionSchema | null>(null);
const mongoSchemaQueryIdByConnectionId = new Map<string, string>();
const schemaDetailsByConnectionId = reactive<Record<string, Record<string, TableSchemaDetail>>>({});

async function loadTableSchema(connectionId: string, table: TableRef): Promise<TableSchemaDetail | null> {
  try {
    const res = await window.dbApi.inspectTable({
      connectionId,
      tableName: table.name,
      schema: table.schema,
    });
    if (!res.ok) {
      ElMessage.error(res.error.message);
      return null;
    }

    schemaDetailsByConnectionId[connectionId] = {
      ...schemaDetailsByConnectionId[connectionId],
      [res.data.name]: res.data,
    };
    return res.data;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function handleInspectTable(table: TableRef) {
  const connId = activeConnectionId.value;
  const session = sessions.value[connId];
  if (!session?.connected) {
    ElMessage.warning(t('当前连接尚未建立，无法查看表结构'));
    return;
  }

  if (session.supportsCollectionSchema) {
    await inspectMongoCollection(connId, table.name);
    return;
  }
  if (!session.supportsTableSchema) return;

  inspectorVisible.value = true;
  inspectorLoading.value = true;
  inspectorDetail.value = null;

  try {
    inspectorDetail.value = await loadTableSchema(connId, table);
    if (!inspectorDetail.value) inspectorVisible.value = false;
  } finally {
    inspectorLoading.value = false;
  }
}

async function inspectMongoCollection(connectionId: string, collection: string): Promise<void> {
  const previousQueryId = mongoSchemaQueryIdByConnectionId.get(connectionId);
  if (previousQueryId) {
    const cancelRes = await window.dbApi.cancel(previousQueryId);
    if (!cancelRes.ok) {
      ElMessage.error(cancelRes.error.message);
      return;
    }
  }
  const queryId = crypto.randomUUID();
  mongoSchemaQueryIdByConnectionId.set(connectionId, queryId);
  mongoInspectorVisible.value = true;
  mongoInspectorLoading.value = true;
  mongoInspectorDetail.value = null;
  const request: MongoCollectionSchemaRequest = { connectionId, queryId, collection };

  try {
    const res = await window.dbApi.mongoCollectionSchema(request);
    if (mongoSchemaQueryIdByConnectionId.get(connectionId) !== queryId) return;
    if (res.ok) {
      mongoInspectorDetail.value = res.data;
    } else if (res.error.code !== 'QUERY_CANCELLED') {
      ElMessage.error(res.error.message);
      mongoInspectorVisible.value = false;
    }
  } catch (error) {
    if (mongoSchemaQueryIdByConnectionId.get(connectionId) === queryId) {
      ElMessage.error(error instanceof Error ? error.message : String(error));
      mongoInspectorVisible.value = false;
    }
  } finally {
    if (mongoSchemaQueryIdByConnectionId.get(connectionId) === queryId) {
      mongoSchemaQueryIdByConnectionId.delete(connectionId);
      mongoInspectorLoading.value = false;
    }
  }
}

async function setMongoInspectorVisible(visible: boolean): Promise<void> {
  mongoInspectorVisible.value = visible;
  if (visible) return;
  const queryIds = Array.from(mongoSchemaQueryIdByConnectionId.values());
  mongoSchemaQueryIdByConnectionId.clear();
  mongoInspectorLoading.value = false;
  for (const queryId of queryIds) {
    const res = await window.dbApi.cancel(queryId);
    if (!res.ok) ElMessage.error(res.error.message);
  }
}

function handleUseMongoField(path: string, target: 'filter' | 'sort') {
  const detail = mongoInspectorDetail.value;
  if (!detail) return;
  const tab = activeTab.value;
  const normalizedPath = path.replace(/\[\]/g, '');
  const currentJson = target === 'filter'
    ? tab.mongoFilterJson || '{}'
    : tab.mongoSortJson || '{}';

  try {
    const parsed: unknown = JSON.parse(currentJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(t('必须是 JSON 对象'));
    }
    const next = {
      ...(parsed as Record<string, unknown>),
      [normalizedPath]: target === 'filter' ? { $exists: true } : 1,
    };
    tab.connectionId = activeConnectionId.value;
    tab.mongoCollection = detail.collection;
    tab.page = 0;
    tab.mongoResult = null;
    tab.error = null;
    if (target === 'filter') tab.mongoFilterJson = JSON.stringify(next, null, 2);
    else tab.mongoSortJson = JSON.stringify(next, null, 2);
    mongoInspectorVisible.value = false;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  }
}

async function handleInsertQueryFromInspector(sql: string) {
  if (!(await confirmDiscardDraft(activeTab.value.id))) return;
  clearDraft(activeTab.value.id);
  activeTab.value.connectionId = activeConnectionId.value;
  activeTab.value.sql = sql;
  activeTab.value.params = undefined;
  activeTab.value.page = 0;
  inspectorVisible.value = false;
}

function hydrateSavedProfiles(profiles: ConnectionSummary[]) {
  if (profiles.length === 0) return;

  const nextSessions: Record<string, ConnectedSession> = {};
  for (const p of profiles) {
    nextSessions[p.id] = {
      profileId: p.id,
      name: p.name,
      dialect: p.dialect,
      groupName: p.groupName,
      tags: [...p.tags],
      ...(p.lastUsedAt !== undefined ? { lastUsedAt: p.lastUsedAt } : {}),
      ...getDatabaseEngineDescriptor(p.dialect),
      readOnly: p.readOnly ?? false,
      redisDatabase: p.dialect === 'redis' ? p.config.database : 0,
      connected: false,
      loadingTables: false,
      tables: [],
    };
  }

  sessions.value = nextSessions;

  const firstId = profiles[0].id;
  activeConnectionId.value = firstId;
  editingProfile.value = profileFromSummary(profiles[0]);

  if (tabs.value.length > 0 && !sessions.value[tabs.value[0].connectionId]) {
    tabs.value[0].connectionId = firstId;
  }
}

function profileFromSummary(summary: ConnectionSummary): ConnectionProfile {
  const common = {
    id: summary.id,
    name: summary.name,
    ...(summary.username ? { username: summary.username } : {}),
    readOnly: summary.readOnly ?? false,
    persist: true,
  };
  switch (summary.dialect) {
    case 'sqlite':
      return { ...common, dialect: 'sqlite', config: summary.config };
    case 'mongodb':
      return { ...common, dialect: 'mongodb', config: summary.config };
    case 'mysql':
      return { ...common, dialect: 'mysql', config: summary.config };
    case 'postgres':
      return { ...common, dialect: 'postgres', config: summary.config };
    case 'sqlserver':
      return { ...common, dialect: 'sqlserver', config: summary.config };
    case 'redis':
      return { ...common, dialect: 'redis', config: summary.config };
  }
}

onMounted(async () => {
  hydratingWorkspace = true;
  try {
    try {
      await loadAppSettings();
    } catch (error) {
      ElMessage.warning(t('读取系统设置失败：{message}', {
        message: error instanceof Error ? error.message : String(error),
      }));
    }
    const res = await window.dbApi.profiles();
    const knownProfileIds = new Set<string>();
    if (res.ok) {
      hydrateSavedProfiles(res.data);
      for (const profile of res.data) {
        knownProfileIds.add(profile.id);
      }
      let savedLastConnectionId: string | null = null;
      try {
        const state = await window.dbApi.connectionState();
        if (state.ok) savedLastConnectionId = state.data.lastConnectionId;
        else ElMessage.warning(t('读取上次连接失败：{message}', { message: state.error.message }));
      } catch (error) {
        ElMessage.warning(t('读取上次连接失败：{message}', {
          message: error instanceof Error ? error.message : String(error),
        }));
      }
      startupConnectionId.value =
        (savedLastConnectionId && knownProfileIds.has(savedLastConnectionId)
          ? savedLastConnectionId
          : undefined) ??
        res.data[0]?.id ??
        'local-sqlite';
    } else {
      ElMessage.warning(t('读取已保存连接失败：{message}', { message: res.error.message }));
      startupConnectionId.value = 'local-sqlite';
    }
    await restoreWorkspace(knownProfileIds);
    if (startupConnectionId.value && sessions.value[startupConnectionId.value]) {
      activeConnectionId.value = startupConnectionId.value;
      if (startupConnectionId.value !== 'local-sqlite') {
        await handleConnectSelected();
      }
    }
  } finally {
    hydratingWorkspace = false;
    scheduleLastConnectionSave(activeConnectionId.value);
  }
});

const dialogVisible = ref(false);
const deletingConnection = ref(false);
const savingConnection = ref(false);
const editingProfile = ref<ConnectionProfile | null>({
  id: 'local-sqlite',
  name: 'Local SQLite',
  dialect: 'sqlite',
  config: { databasePath: './dev.sqlite' },
  readOnly: false,
});

const sessions = ref<Record<string, ConnectedSession>>({
  'local-sqlite': {
    profileId: 'local-sqlite',
    name: 'Local SQLite',
    dialect: 'sqlite',
    groupName: '',
    tags: [],
    ...getDatabaseEngineDescriptor('sqlite'),
    readOnly: false,
    redisDatabase: 0,
    connected: false,
    loadingTables: false,
    tables: [],
  },
});

const activeConnectionId = ref('local-sqlite');

function createTab(connectionId: string, title?: string, sql = ''): SqlTab {
  const index = tabs.value.length + 1;
  return {
    id: crypto.randomUUID(),
    title: title ?? `Query ${index}`,
    connectionId,
    sql,
    page: 0,
    pageSize: settings.queryPageSize,
    loading: false,
    activeQueryId: null,
    result: null,
    mongoFilterJson: '{}',
    mongoProjectionJson: '',
    mongoSortJson: '',
    mongoResult: null,
    error: null,
  };
}

const tabs = ref<SqlTab[]>([
  {
    id: 'tab-1',
    title: 'Query 1',
    connectionId: 'local-sqlite',
    sql: "SELECT name FROM sqlite_master WHERE type = 'table';",
    page: 0,
    pageSize: settings.queryPageSize,
    loading: false,
    activeQueryId: null,
    result: null,
    mongoFilterJson: '{}',
    mongoProjectionJson: '',
    mongoSortJson: '',
    mongoResult: null,
    error: null,
  },
]);

const activeTabId = ref('tab-1');

const activeTab = computed<SqlTab>({
  get() {
    return tabs.value.find((t) => t.id === activeTabId.value) ?? tabs.value[0];
  },
  set(val) {
    const idx = tabs.value.findIndex((t) => t.id === val.id);
    if (idx >= 0) tabs.value[idx] = val;
  },
});

const currentSession = computed<ConnectedSession | undefined>(
  () => sessions.value[activeConnectionId.value],
);

const activeTabSession = computed<ConnectedSession | undefined>(
  () => sessions.value[activeTab.value.connectionId],
);
const activeSchemaDetails = computed(
  () => schemaDetailsByConnectionId[activeTab.value.connectionId] ?? {},
);
const activeTableNames = computed(
  () => sessions.value[activeTab.value.connectionId]?.tables.map((table) => table.name) ?? [],
);
const openTabIds = computed(() => tabs.value.map((tab) => tab.id));
const sqlEditorReadOnly = computed(() =>
  Boolean(activeTabSession.value?.readOnly || runningByTabId[activeTab.value.id]),
);

async function confirmDiscardDraft(tabId: string): Promise<boolean> {
  if ((dirtyCountByTabId.value[tabId] ?? 0) === 0) return true;
  try {
    await ElMessageBox.confirm(
      t('存在未提交的行编辑，是否丢弃并继续？'),
      t('放弃修改'),
      {
        type: 'warning',
        confirmButtonText: t('放弃修改'),
        cancelButtonText: t('取消'),
        distinguishCancelAndClose: true,
      },
    );
    return true;
  } catch {
    return false;
  }
}

async function runQueryForTab(
  tab: SqlTab,
  sql = tab.sql,
  page = 0,
  alreadyConfirmed = false,
): Promise<boolean> {
  if (runningByTabId[tab.id] || exportingByTabId[tab.id]) return false;
  if (!alreadyConfirmed && !(await confirmDiscardDraft(tab.id))) return false;
  clearDraft(tab.id);
  await runTabSqlInternal(tab, sql, page, tab.pageSize);

  const result = tab.result;
  const session = sessions.value[tab.connectionId];
  if (tab.error || !result?.editTarget || !session?.connected || session.readOnly) return true;
  const target = result.editTarget;
  if (!initBaseline(tab.id, target.tableName, target.schema, target.primaryKeys, result.rows)) {
    ElMessage.warning(t('该结果包含空值或重复主键，已禁用行内编辑。'));
  }
  return true;
}

async function runMongoFind(tab: SqlTab, page = 0): Promise<void> {
  const session = sessions.value[tab.connectionId];
  if (!session?.connected || session.queryModel !== 'document' || !tab.mongoCollection) return;
  if (activeQueryIdByTabId[tab.id]) return;

  const queryId = crypto.randomUUID();
  const querySeq = (querySeqByTabId.get(tab.id) ?? 0) + 1;
  querySeqByTabId.set(tab.id, querySeq);
  activeQueryIdByTabId[tab.id] = queryId;
  queryOwnerByQueryId.set(queryId, tab.id);
  runningByTabId[tab.id] = true;
  tab.activeQueryId = queryId;
  tab.loading = true;
  tab.page = page;
  tab.error = null;

  const request: MongoFindRequest = {
    connectionId: tab.connectionId,
    queryId,
    collection: tab.mongoCollection,
    filterJson: tab.mongoFilterJson ?? '{}',
    ...(tab.mongoProjectionJson?.trim()
      ? { projectionJson: tab.mongoProjectionJson }
      : {}),
    ...(tab.mongoSortJson?.trim() ? { sortJson: tab.mongoSortJson } : {}),
    limit: tab.pageSize,
    offset: page * tab.pageSize,
  };

  try {
    const res = await window.dbApi.mongoFind(request);
    if (
      queryOwnerByQueryId.get(queryId) !== tab.id ||
      activeQueryIdByTabId[tab.id] !== queryId ||
      querySeqByTabId.get(tab.id) !== querySeq
    ) return;
    if (res.ok) {
      tab.mongoResult = res.data;
      tab.result = null;
      tab.error = null;
    } else {
      tab.mongoResult = null;
      tab.error = res.error;
    }
  } catch (error) {
    if (activeQueryIdByTabId[tab.id] === queryId) {
      tab.mongoResult = null;
      tab.error = {
        code: 'QUERY_FAILED',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  } finally {
    if (activeQueryIdByTabId[tab.id] === queryId) {
      activeQueryIdByTabId[tab.id] = null;
      runningByTabId[tab.id] = false;
      tab.activeQueryId = null;
      tab.loading = false;
    }
    if (queryOwnerByQueryId.get(queryId) === tab.id) {
      queryOwnerByQueryId.delete(queryId);
    }
  }
}

function openNewConnectionDialog() {
  editingProfile.value = {
    id: `conn-${crypto.randomUUID().slice(0, 8)}`,
    name: 'New SQLite',
    dialect: 'sqlite',
    config: { databasePath: './app.sqlite' },
    readOnly: false,
  };
  dialogVisible.value = true;
}

async function handleRenameConnection() {
  const connectionId = activeConnectionId.value;
  const session = sessions.value[connectionId];
  if (!session || connectionId === 'local-sqlite') return;

  let normalizedName: string;
  try {
    const { value } = await ElMessageBox.prompt(
      t('输入新的连接名称'),
      t('重命名连接'),
      {
        inputValue: session.name,
        confirmButtonText: t('保存'),
        cancelButtonText: t('取消'),
        inputValidator: (value) => value.trim().length > 0 || t('连接名称不能为空'),
      },
    );
    if (typeof value !== 'string') {
      ElMessage.warning(t('连接名称不能为空'));
      return;
    }
    normalizedName = value.trim();
  } catch (reason) {
    if (reason === 'cancel' || reason === 'close') return;
    throw reason;
  }

  if (!normalizedName) {
    ElMessage.warning(t('连接名称不能为空'));
    return;
  }
  if (normalizedName === session.name) return;
  const res = await window.dbApi.renameProfile({ connectionId, name: normalizedName });
  if (!res.ok) {
    ElMessage.error(res.error.message);
    return;
  }
  session.name = normalizedName;
  if (editingProfile.value?.id === connectionId) {
    editingProfile.value.name = normalizedName;
  }
  ElMessage.success(t('连接名称已更新'));
}

async function applyConnection(profile: ConnectionProfile) {
  savingConnection.value = true;
  try {
    const res = await window.dbApi.connect(profile);
    if (!res.ok) {
      ElMessage.error(t('连接失败：{message}', { message: res.error.message }));
      return;
    }

    sessions.value[profile.id] = {
      profileId: profile.id,
      name: profile.name,
      dialect: profile.dialect,
      groupName: sessions.value[profile.id]?.groupName ?? '',
      tags: sessions.value[profile.id]?.tags ?? [],
      lastUsedAt: Date.now(),
      ...getDatabaseEngineDescriptor(profile.dialect),
      readOnly: profile.readOnly ?? false,
      redisDatabase: profile.dialect === 'redis' ? profile.config.database : 0,
      connected: true,
      loadingTables: false,
      tables: sessions.value[profile.id]?.tables ?? [],
    };
    schemaDetailsByConnectionId[profile.id] = {};

    activeConnectionId.value = profile.id;
    activeTab.value.connectionId = profile.id;
    dialogVisible.value = false;
    ElMessage.success(t('已连接：{name}', { name: profile.name }));
    await refreshTables(profile.id);
  } catch (error) {
    ElMessage.error(t('连接失败：{message}', {
      message: error instanceof Error ? error.message : String(error),
    }));
  } finally {
    savingConnection.value = false;
  }
}

async function handleDeleteConnection() {
  const connectionId = activeConnectionId.value;
  const session = sessions.value[connectionId];
  if (!session || deletingConnection.value) return;

  try {
    await ElMessageBox.confirm(
      t('确定删除连接「{name}」吗？使用此连接的 SQL 标签页将改绑到其他连接。', {
        name: session.name,
      }),
      t('删除数据库连接'),
      {
        type: 'warning',
        confirmButtonText: t('删除连接'),
        cancelButtonText: t('取消'),
        distinguishCancelAndClose: true,
      },
    );
  } catch (reason) {
    if (reason === 'cancel' || reason === 'close') return;
    throw reason;
  }

  deletingConnection.value = true;
  try {
    const tableListQueryId = tableListQueryIdByConnectionId.get(connectionId);
    if (tableListQueryId) {
      await window.dbApi.cancel(tableListQueryId);
      tableListQueryIdByConnectionId.delete(connectionId);
    }
    const schemaQueryId = mongoSchemaQueryIdByConnectionId.get(connectionId);
    if (schemaQueryId) {
      await window.dbApi.cancel(schemaQueryId);
      mongoSchemaQueryIdByConnectionId.delete(connectionId);
    }
    for (const tab of tabs.value) {
      if (tab.connectionId === connectionId && activeQueryIdByTabId[tab.id]) {
        await cancelTabSql(tab);
      }
      if (tab.connectionId === connectionId) {
        await cancelExportForTab(tab.id);
      }
    }

    const res = await window.dbApi.deleteProfile(connectionId);
    if (!res.ok) {
      ElMessage.error(t('删除连接失败：{message}', { message: res.error.message }));
      return;
    }
    if (!res.data.deleted) {
      ElMessage.warning(t('该连接配置已不存在'));
      return;
    }

    const remaining = Object.values(sessions.value).filter((item) => item.profileId !== connectionId);
    const fallback: ConnectedSession = remaining[0] ?? {
      profileId: 'local-sqlite',
      name: 'Local SQLite',
      dialect: 'sqlite',
      groupName: '',
      tags: [],
      ...getDatabaseEngineDescriptor('sqlite'),
      readOnly: false,
      connected: false,
      loadingTables: false,
      tables: [],
    };

    delete sessions.value[connectionId];
    delete schemaDetailsByConnectionId[connectionId];
    sessions.value[fallback.profileId] = fallback;
    for (const tab of tabs.value) {
      if (tab.connectionId === connectionId) {
        tab.connectionId = fallback.profileId;
        tab.page = 0;
        tab.result = null;
        tab.error = null;
      }
    }
    if (activeConnectionId.value === connectionId) {
      activeConnectionId.value = fallback.profileId;
    }
    editingProfile.value = {
      id: `conn-${crypto.randomUUID().slice(0, 8)}`,
      name: 'New SQLite',
      dialect: 'sqlite',
      config: { databasePath: './app.sqlite' },
      readOnly: false,
    };
    scheduleWorkspaceSave(150);
    ElMessage.success(t('已删除连接：{name}', { name: session.name }));
  } finally {
    deletingConnection.value = false;
  }
}

async function switchConnection(connectionId: string) {
  activeConnectionId.value = connectionId;
  const session = sessions.value[connectionId];
  if (!session) return;

  if (!session.connected) {
    ElMessage.info(t('连接「{name}」尚未建立，请先连接', { name: session.name }));
    return;
  }
  if (session.tables.length === 0) {
    await refreshTables(connectionId);
  }
}

async function handleConnectSelected(connectionId = activeConnectionId.value) {
  const session = sessions.value[connectionId];
  if (!session || connectionId === 'local-sqlite' || session.connected || savingConnection.value) return;

  activeConnectionId.value = connectionId;
  savingConnection.value = true;
  try {
    const result = await window.dbApi.connectSavedProfile(connectionId);
    if (!result.ok) {
      ElMessage.error(t('连接失败：{message}', { message: result.error.message }));
      return;
    }

    session.connected = true;
    session.lastUsedAt = Date.now();
    await refreshTables(connectionId);
    ElMessage.success(t('已连接：{name}', { name: session.name }));
  } catch (error) {
    ElMessage.error(t('连接失败：{message}', {
      message: error instanceof Error ? error.message : String(error),
    }));
  } finally {
    savingConnection.value = false;
  }
}

async function handleUpdateConnectionOrganization(
  request: UpdateConnectionOrganizationRequest,
): Promise<void> {
  try {
    const result = await window.dbApi.updateProfileOrganization(request);
    if (!result.ok) {
      ElMessage.error(result.error.message);
      return;
    }
    const session = sessions.value[request.connectionId];
    if (session) {
      session.groupName = request.groupName;
      session.tags = [...request.tags];
    }
    ElMessage.success(t('已更新分组和标签'));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  }
}

async function refreshTables(connectionId = activeConnectionId.value) {
  const session = sessions.value[connectionId];
  if (!session || !session.connected) return;

  const previousQueryId = tableListQueryIdByConnectionId.get(connectionId);
  if (previousQueryId) {
    const cancelRes = await window.dbApi.cancel(previousQueryId);
    if (!cancelRes.ok) {
      ElMessage.error(cancelRes.error.message);
      return;
    }
  }
  const queryId = crypto.randomUUID();
  tableListQueryIdByConnectionId.set(connectionId, queryId);
  session.loadingTables = true;
  try {
    const res = await window.dbApi.listTables({ connectionId, queryId });
    if (tableListQueryIdByConnectionId.get(connectionId) !== queryId) return;
    if (res.ok) {
      session.tables = res.data;
      schemaDetailsByConnectionId[connectionId] = {};
    } else if (res.error.code !== 'QUERY_CANCELLED') {
      ElMessage.error(res.error.message);
    }
  } catch (error) {
    if (tableListQueryIdByConnectionId.get(connectionId) === queryId) {
      ElMessage.error(error instanceof Error ? error.message : String(error));
    }
  } finally {
    if (tableListQueryIdByConnectionId.get(connectionId) === queryId) {
      tableListQueryIdByConnectionId.delete(connectionId);
      session.loadingTables = false;
    }
  }
}

function addTab() {
  const next = createTab(activeConnectionId.value);
  tabs.value.push(next);
  activeTabId.value = next.id;
}

async function removeTab(targetId: string | number) {
  const id = String(targetId);
  const idx = tabs.value.findIndex((t) => t.id === id);
  if (idx < 0) return;

  const target = tabs.value[idx];
  if (!(await confirmDiscardDraft(target.id))) return;
  clearDraft(target.id);
  if (previewTabId.value === target.id) {
    editPreviewVisible.value = false;
    previewTabId.value = null;
  }
  if (activeQueryIdByTabId[target.id]) {
    await cancelTabSql(target);
  }
  await cancelExportForTab(target.id);
  const transferId = activeExportIdByTabId[target.id];
  if (transferId) {
    exportOwnerByTransferId.delete(transferId);
  }

  tabs.value.splice(idx, 1);
  delete runningByTabId[target.id];
  delete activeQueryIdByTabId[target.id];
  querySeqByTabId.delete(target.id);
  delete exportingByTabId[target.id];
  delete activeExportIdByTabId[target.id];
  delete exportProgressByTabId[target.id];

  if (tabs.value.length === 0) {
    const fallback = createTab(activeConnectionId.value);
    tabs.value.push(fallback);
    activeTabId.value = fallback.id;
    return;
  }

  if (activeTabId.value === id) {
    const next = tabs.value[Math.max(0, idx - 1)];
    activeTabId.value = next.id;
    activeConnectionId.value = next.connectionId;
  }
}

function onTabClick(pane: { paneName?: string | number }) {
  const id = String(pane.paneName ?? '');
  const tab = tabs.value.find((t) => t.id === id);
  if (!tab) return;
  activeConnectionId.value = tab.connectionId;
}

async function handleSelectTable(table: TableRef) {
  const tab = activeTab.value;
  if (!(await confirmDiscardDraft(tab.id))) return;
  const connId = activeConnectionId.value;
  tab.connectionId = connId;
  tab.title = table.name;
  if (sessions.value[connId]?.queryModel === 'document') {
    tab.mongoCollection = table.name;
    tab.page = 0;
    tab.params = undefined;
    tab.result = null;
    tab.mongoResult = null;
    tab.error = null;
    await runMongoFind(tab, 0);
    return;
  }
  tab.mongoResult = null;
  await loadTableSchema(connId, table);
  await runQueryForTab(tab, `SELECT * FROM "${table.name.replace(/"/g, '""')}"`, 0, true);
}

async function handleRun(nextPage = 0) {
  const tab = activeTab.value;
  const session = sessions.value[tab.connectionId];
  if (!session?.connected) {
    ElMessage.warning(t('当前页签绑定的数据库连接未连接'));
    return;
  }
  if (session.queryModel === 'document') {
    await runMongoFind(tab, nextPage);
    return;
  }
  await runQueryForTab(tab, tab.sql, nextPage);
}

async function handleMongoInsert(documentJson: string) {
  const tab = activeTab.value;
  if (!tab.mongoCollection || !sessions.value[tab.connectionId]?.connected) return;
  const res = await window.dbApi.mongoInsert({
    connectionId: tab.connectionId,
    collection: tab.mongoCollection,
    documentJson,
  });
  if (!res.ok) {
    ElMessage.error(res.error.message);
    return;
  }
  ElMessage.success(t('文档已新增'));
  await runMongoFind(tab, tab.page);
}

async function handleMongoUpdate(payload: { idKey: string; updateJson: string }) {
  const tab = activeTab.value;
  if (!tab.mongoCollection || !sessions.value[tab.connectionId]?.connected) return;
  const res = await window.dbApi.mongoUpdate({
    connectionId: tab.connectionId,
    collection: tab.mongoCollection,
    idKey: payload.idKey,
    updateJson: payload.updateJson,
  });
  if (!res.ok) {
    ElMessage.error(res.error.message);
    return;
  }
  ElMessage.success(t('文档已更新'));
  await runMongoFind(tab, tab.page);
}

async function handleMongoDelete(idKey: string) {
  const tab = activeTab.value;
  if (!tab.mongoCollection || !sessions.value[tab.connectionId]?.connected) return;
  const res = await window.dbApi.mongoDelete({
    connectionId: tab.connectionId,
    collection: tab.mongoCollection,
    idKey,
  });
  if (!res.ok) {
    ElMessage.error(res.error.message);
    return;
  }
  ElMessage.success(t('文档已删除'));
  await runMongoFind(tab, tab.page);
}

function isEditableScalar(value: unknown): value is SqlScalarParam {
  return value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    value instanceof Uint8Array;
}

async function handleAddRow() {
  const tab = activeTab.value;
  if (!canEditActiveRows.value) return;
  try {
    const input = await ElMessageBox.prompt(
      t('新增行请输入 JSON 对象。'),
      t('新增行'),
      {
        inputType: 'textarea',
        inputValue: '{}',
        confirmButtonText: t('确认提交'),
        cancelButtonText: t('取消'),
      },
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(input) as unknown;
    } catch {
      ElMessage.error(t('JSON 格式无效'));
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      ElMessage.warning(t('新增行请输入 JSON 对象。'));
      return;
    }
    const values = parsed as Record<string, unknown>;
    const entries = Object.entries(values);
    if (entries.length === 0) {
      ElMessage.warning(t('新增行至少需要一个字段。'));
      return;
    }
    const draft = draftsByTabId.value[tab.id];
    const targetColumns = new Set(tab.result?.editTarget?.columns ?? []);
    const unknownColumns = entries.map(([column]) => column).filter((column) => !targetColumns.has(column));
    if (unknownColumns.length) {
      ElMessage.error(t('新增行包含不存在的字段：{keys}', { keys: unknownColumns.join(', ') }));
      return;
    }
    if (!entries.every(([, value]) => isEditableScalar(value))) {
      ElMessage.error(t('新增行字段值仅支持字符串、数字、布尔值或 null。'));
      return;
    }
    const scalars: Record<string, SqlScalarParam> = {};
    for (const [column, value] of entries) {
      if (isEditableScalar(value)) scalars[column] = value;
    }
    addInsertRow(tab.id, scalars);
  } catch (reason) {
    if (reason !== 'cancel' && reason !== 'close') throw reason;
  }
}

function cloneMutationsForIpc(mutations: RowMutation[]): RowMutation[] {
  return mutations.map((mutation) => {
    if (mutation.kind === 'update') {
      return {
        kind: 'update',
        pkValues: { ...toRaw(mutation.pkValues) },
        changes: { ...toRaw(mutation.changes) },
      };
    }
    if (mutation.kind === 'insert') {
      return {
        kind: 'insert',
        tempId: mutation.tempId,
        values: { ...toRaw(mutation.values) },
      };
    }
    return { kind: 'delete', pkValues: { ...toRaw(mutation.pkValues) } };
  });
}

function handlePreviewEdits() {
  const tab = activeTab.value;
  const draft = draftsByTabId.value[tab.id];
  if (!draft || !canEditActiveRows.value) return;
  try {
    const mutations = buildMutations(tab.id);
    const preview = buildParameterizedMutations(draft.tableName, draft.primaryKeys, mutations);
    if (preview.length === 0) return;
    editPreviewItems.value = preview;
    editPreviewMutations.value = cloneMutationsForIpc(mutations);
    previewTabId.value = tab.id;
    editPreviewVisible.value = true;
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  }
}

async function handleCommitEdits() {
  const tabId = previewTabId.value;
  const tab = tabs.value.find((item) => item.id === tabId);
  const draft = tabId ? draftsByTabId.value[tabId] : undefined;
  if (!tab || !draft || !tabId || submittingByTabId.value[tabId]) return;

  submittingByTabId.value[tabId] = true;
  try {
    const res = await window.dbApi.edit.applyMutations({
      editId: crypto.randomUUID(),
      connectionId: tab.connectionId,
      tableName: draft.tableName,
      schemaName: draft.schemaName,
      primaryKeys: [...draft.primaryKeys],
      mutations: cloneMutationsForIpc(editPreviewMutations.value),
      expectedTotalCount: editPreviewItems.value.length,
    });
    if (!res.ok) {
      ElMessage.error(t('提交结果编辑失败：{message}', { message: res.error.message }));
      return;
    }
    clearDraft(tabId);
    editPreviewVisible.value = false;
    previewTabId.value = null;
    editPreviewMutations.value = [];
    ElMessage.success(t('修改已提交。'));
    await runQueryForTab(tab, tab.sql, tab.page, true);
  } finally {
    submittingByTabId.value[tabId] = false;
  }
}

async function handleDiscardEdits() {
  const tabId = activeTab.value.id;
  if ((dirtyCountByTabId.value[tabId] ?? 0) === 0) return;
  if (!(await confirmDiscardDraft(tabId))) return;
  clearDraft(tabId);
}

async function handleCancel() {
  await cancelTabSql(activeTab.value);
}

const exportingByTabId = reactive<Record<string, boolean>>({});
const activeExportIdByTabId = reactive<Record<string, string | null>>({});
const exportProgressByTabId = reactive<Record<string, TransferProgressEvent | null>>({});
const exportOwnerByTransferId = new Map<string, string>();
const activeDraft = computed(() => draftsByTabId.value[activeTab.value.id]);
const hasEditableTarget = computed(() => {
  const primaryKeys = activeTab.value.result?.editTarget?.primaryKeys;
  return Boolean(primaryKeys && primaryKeys.length > 0);
});
const canEditActiveRows = computed(() => {
  const tabId = activeTab.value.id;
  return Boolean(
    hasEditableTarget.value &&
    activeTabSession.value?.supportsInlineGridEdit &&
    activeDraft.value &&
    activeTabSession.value?.connected &&
    !activeTabSession.value.readOnly &&
    !runningByTabId[tabId] &&
    !exportingByTabId[tabId] &&
    !submittingByTabId.value[tabId] &&
    !(editPreviewVisible.value && previewTabId.value === tabId),
  );
});
const editDisabledReason = computed(() => {
  const tabId = activeTab.value.id;
  if (!activeTabSession.value?.connected) return t('当前页签绑定的数据库连接未连接');
  if (activeTabSession.value?.readOnly) return t('只读连接不支持编辑结果。');
  if (runningByTabId[tabId] || exportingByTabId[tabId] || submittingByTabId.value[tabId]) {
    return t('查询、导出或提交期间不能编辑。');
  }
  if (!hasEditableTarget.value) return t('当前结果集无法安全行内编辑，请改用 SQL。');
  if (!activeDraft.value) return t('该结果包含空值或重复主键，已禁用行内编辑。');
  return '';
});
const editPreviewCounts = computed(() => editPreviewItems.value.reduce(
  (counts, item) => {
    if (item.kind === 'update') counts.updatedCount++;
    else if (item.kind === 'insert') counts.insertedCount++;
    else counts.deletedCount++;
    return counts;
  },
  { updatedCount: 0, insertedCount: 0, deletedCount: 0 },
));

let unsubscribeTransfer: (() => void) | null = null;

function inferExportBaseName(sql: string, fallback: string): string {
  const match = sql.match(/\bfrom\s+["`[]?([a-zA-Z0-9_.-]+)["`\]]?/i);
  return match?.[1] || fallback || 'query_result';
}

function inferTargetTable(sql: string): string {
  const match = sql.match(/\bfrom\s+["`[]?([a-zA-Z0-9_.-]+)["`\]]?/i);
  return match?.[1] || 'exported_table';
}

async function handleExportFormat(payload: { format: ExportFormat; offset: number; limit?: number }) {
  const tab = activeTab.value;
  const tabId = tab.id;
  if (exportingByTabId[tabId]) return;
  const connId = tab.connectionId || activeConnectionId.value;
  const session = sessions.value[connId];
  if (!session?.connected) {
    ElMessage.warning(t('请先连接数据库再导出'));
    return;
  }
  if (!session.supportsStreamingExport) {
    ElMessage.warning(t('当前数据库引擎不支持流式导出'));
    return;
  }

  const trimmedSql = tab.sql.trim();
  if (!trimmedSql || trimmedSql.includes(';') || !/^(select|with)\b/i.test(trimmedSql)) {
    ElMessage.warning(t('仅支持单条 SELECT / WITH 查询结果流式导出'));
    return;
  }

  const baseName = inferExportBaseName(trimmedSql, tab.title);
  let transferId: string | null = null;
  exportingByTabId[tabId] = true;
  try {
    const pickRes = await window.dbApi.transfer.pickExportPath({
      format: payload.format,
      defaultName: baseName,
    });
    if (!pickRes.ok) {
      ElMessage.error(t('选择导出路径失败：{message}', { message: pickRes.error.message }));
      return;
    }
    const filePath = pickRes.data.filePath;
    if (!filePath || !tabs.value.some((item) => item.id === tabId)) return;

    transferId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    activeExportIdByTabId[tabId] = transferId;
    exportOwnerByTransferId.set(transferId, tabId);
    exportProgressByTabId[tabId] = {
      transferId,
      direction: 'export',
      phase: 'running',
      processedRows: 0,
      bytesWrittenOrRead: 0,
      elapsedMs: 0,
    };

    const res = await window.dbApi.transfer.exportStream({
      transferId,
      connectionId: connId,
      sourceSql: trimmedSql,
      ...(tab.params !== undefined ? { params: structuredClone(toRaw(tab.params)) } : {}),
      targetTable: inferTargetTable(trimmedSql),
      format: payload.format,
      filePath,
      offset: payload.offset,
      ...(payload.limit !== undefined ? { limit: payload.limit } : {}),
      batchSize: 1000,
      includeHeader: true,
      bom: true,
    });

    if (!res.ok) {
      if (res.error.code !== 'CANCELLED') {
        ElMessage.error(t('导出失败：{message}', { message: res.error.message }));
      }
      return;
    }

    exportProgressByTabId[tabId] = {
      transferId,
      direction: 'export',
      phase: 'completed',
      processedRows: res.data.processedRows,
      bytesWrittenOrRead: exportProgressByTabId[tabId]?.bytesWrittenOrRead ?? 0,
      elapsedMs: res.data.elapsedMs,
    };
    ElMessage.success(t('已导出 {rows} 行到 {path}（{elapsed} ms）', {
      rows: res.data.processedRows,
      path: res.data.filePath,
      elapsed: res.data.elapsedMs,
    }));
  } finally {
    if (transferId) {
      exportOwnerByTransferId.delete(transferId);
    }
    if (tabs.value.some((item) => item.id === tabId)) {
      exportingByTabId[tabId] = false;
      activeExportIdByTabId[tabId] = null;
    } else {
      delete exportingByTabId[tabId];
      delete activeExportIdByTabId[tabId];
      delete exportProgressByTabId[tabId];
    }
  }
}

async function handleCancelExport() {
  await cancelExportForTab(activeTab.value.id);
}

async function cancelExportForTab(tabId: string) {
  const transferId = activeExportIdByTabId[tabId];
  if (!transferId) return;
  const res = await window.dbApi.transfer.cancel(transferId);
  if (!res.ok) {
    ElMessage.error(t('取消导出失败：{message}', { message: res.error.message }));
  }
}

const importDialogVisible = ref(false);
const importDefaultTable = ref<string | undefined>(undefined);

function handleOpenImportCsv(tableName?: string) {
  importDefaultTable.value = tableName;
  importDialogVisible.value = true;
}

async function handleCsvImported(payload: { targetTable: string; processedRows: number }) {
  await refreshTables();
  if (activeTab.value && sessions.value[activeConnectionId.value]?.connected) {
    activeTab.value.connectionId = activeConnectionId.value;
    activeTab.value.sql = `SELECT * FROM "${payload.targetTable.replace(/"/g, '""')}"`;
    activeTab.value.page = 0;
  }
}


function buildWorkspaceSnapshot(): WorkspaceSnapshot {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    activeConnectionId: activeConnectionId.value,
    activeTabId: activeTabId.value,
    tabs: tabs.value.map((tab) => ({
      id: tab.id,
      title: tab.title,
      connectionId: tab.connectionId || activeConnectionId.value,
      sql: tab.sql,
      ...(tab.params !== undefined ? { params: structuredClone(toRaw(tab.params)) } : {}),
      ...(tab.mongoCollection !== undefined ? { mongoCollection: tab.mongoCollection } : {}),
      ...(tab.mongoFilterJson !== undefined ? { mongoFilterJson: tab.mongoFilterJson } : {}),
      ...(tab.mongoProjectionJson !== undefined ? { mongoProjectionJson: tab.mongoProjectionJson } : {}),
      ...(tab.mongoSortJson !== undefined ? { mongoSortJson: tab.mongoSortJson } : {}),
      page: tab.page ?? 0,
      pageSize: tab.pageSize ?? 100,
    })),
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let hydratingWorkspace = false;
let lastConnectionSave = Promise.resolve();

function scheduleLastConnectionSave(connectionId: string) {
  if (connectionId === 'local-sqlite' || !sessions.value[connectionId]) return;
  sessions.value[connectionId].lastUsedAt = Date.now();
  lastConnectionSave = lastConnectionSave.then(async () => {
    if (activeConnectionId.value !== connectionId) return;
    const result = await window.dbApi.saveLastConnection(connectionId);
    if (!result.ok) {
      ElMessage.error(t('保存上次连接失败：{message}', { message: result.error.message }));
    }
  }).catch((error: unknown) => {
    ElMessage.error(t('保存上次连接失败：{message}', {
      message: error instanceof Error ? error.message : String(error),
    }));
  });
}

function scheduleWorkspaceSave(delayMs = 600) {
  if (hydratingWorkspace || !settings.workspaceAutosave) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void window.dbApi.workspace.save(buildWorkspaceSnapshot()).then((res) => {
      if (!res.ok) {
        ElMessage.error(t('保存工作区失败：{message}', { message: res.error.message }));
      }
    }).catch((error: unknown) => {
      ElMessage.error(t('保存工作区失败：{message}', {
        message: error instanceof Error ? error.message : String(error),
      }));
    });
  }, delayMs);
}

watch(
  () =>
    tabs.value.map((tab) => ({
      sql: tab.sql,
      page: tab.page,
      pageSize: tab.pageSize,
      connectionId: tab.connectionId,
      title: tab.title,
      mongoCollection: tab.mongoCollection,
      mongoFilterJson: tab.mongoFilterJson,
      mongoProjectionJson: tab.mongoProjectionJson,
      mongoSortJson: tab.mongoSortJson,
    })),
  () => scheduleWorkspaceSave(),
  { deep: true, flush: 'sync' },
);

watch(activeTabId, () => scheduleWorkspaceSave(), { flush: 'sync' });
watch(activeConnectionId, (connectionId) => {
  scheduleWorkspaceSave();
  if (!hydratingWorkspace) scheduleLastConnectionSave(connectionId);
}, { flush: 'sync' });

async function flushWorkspaceSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (hydratingWorkspace || !settings.workspaceAutosave) return;
  const res = await window.dbApi.workspace.save(buildWorkspaceSnapshot());
  if (!res.ok) {
    ElMessage.error(t('保存工作区失败：{message}', { message: res.error.message }));
  }
}

async function restoreWorkspace(knownProfileIds: Set<string>) {
    const res = await window.dbApi.workspace.load();
    if (!res.ok) {
      ElMessage.warning(t('恢复工作区失败：{message}', { message: res.error.message }));
      return;
    }
    if (!res.data || res.data.tabs.length === 0) return;

    const fallbackConnId =
      knownProfileIds.has(res.data.activeConnectionId) || res.data.activeConnectionId === 'local-sqlite'
        ? res.data.activeConnectionId
        : (Array.from(knownProfileIds)[0] ?? 'local-sqlite');
    const usesLocalSqlite =
      fallbackConnId === 'local-sqlite' ||
      res.data.tabs.some((tab: WorkspaceSnapshot['tabs'][number]) => tab.connectionId === 'local-sqlite');
    if (usesLocalSqlite && !sessions.value['local-sqlite']) {
      sessions.value['local-sqlite'] = {
        profileId: 'local-sqlite',
        name: 'Local SQLite',
        dialect: 'sqlite',
        groupName: '',
        tags: [],
        ...getDatabaseEngineDescriptor('sqlite'),
        readOnly: false,
        connected: false,
        loadingTables: false,
        tables: [],
      };
    }

    tabs.value = res.data.tabs.map((t: WorkspaceSnapshot['tabs'][number]) => ({
      id: t.id,
      title: t.title,
      connectionId:
        knownProfileIds.has(t.connectionId) || t.connectionId === 'local-sqlite'
          ? t.connectionId
          : fallbackConnId,
      sql: t.sql,
      params: t.params,
      mongoCollection: t.mongoCollection,
      mongoFilterJson: t.mongoFilterJson ?? '{}',
      mongoProjectionJson: t.mongoProjectionJson ?? '',
      mongoSortJson: t.mongoSortJson ?? '',
      mongoResult: null,
      page: t.page,
      loading: false,
      activeQueryId: null,
      pageSize: t.pageSize,
      result: null,
      error: null,
    }));

    activeTabId.value = tabs.value.some((tab) => tab.id === res.data?.activeTabId)
      ? res.data.activeTabId
      : tabs.value[0].id;
    activeConnectionId.value = fallbackConnId;
}

onMounted(() => {
  unsubscribeTransfer = window.dbApi.transfer.onProgress((ev) => {
    if (ev.direction !== 'export') return;
    const tabId = exportOwnerByTransferId.get(ev.transferId);
    if (
      !tabId ||
      activeExportIdByTabId[tabId] !== ev.transferId ||
      !tabs.value.some((tab) => tab.id === tabId)
    ) {
      return;
    }
    exportProgressByTabId[tabId] = ev;
  });
});



onBeforeUnmount(() => {
  void flushAppSettings();
  void flushWorkspaceSave();
  unsubscribeTransfer?.();
  unsubscribeTransfer = null;
});
</script>

<template>
  <el-container class="app-shell">
    <el-aside width="280px" class="aside">
      <div class="conn-switcher">
        <ConnectionBrowser
          :connections="Object.values(sessions)"
          :active-connection-id="activeConnectionId"
          :connecting="savingConnection"
          @select="switchConnection"
          @connect="handleConnectSelected"
          @update-organization="handleUpdateConnectionOrganization"
        />
        <el-button size="small" @click="openNewConnectionDialog">{{ t('新建') }}</el-button>
        <el-button
          :icon="Delete"
          size="small"
          circle
          type="danger"
          plain
          :title="t('删除当前连接')"
          :loading="deletingConnection"
          :disabled="deletingConnection || !sessions[activeConnectionId]"
          @click="handleDeleteConnection"
        />
      </div>




      <SchemaTree
        :connected="Boolean(currentSession?.connected)"
        :can-connect="Boolean(currentSession && activeConnectionId !== 'local-sqlite' && !currentSession.connected)"
        :connecting="savingConnection"
        :connection-name="currentSession?.name ?? t('未连接')"
        :database-engine="currentSession?.dialect ?? 'sqlite'"
        :can-import-csv="Boolean(currentSession?.supportsCsvImport)"
        :can-inspect-table="Boolean(currentSession?.supportsTableSchema || currentSession?.supportsCollectionSchema)"
        :can-rename-connection="activeConnectionId !== 'local-sqlite'"
        :loading-tables="Boolean(currentSession?.loadingTables)" :tables="currentSession?.tables ?? []"
        @connect="handleConnectSelected" @open-import-csv="handleOpenImportCsv" @refresh="refreshTables()"
        @select-table="handleSelectTable" @inspect-table="handleInspectTable"
        @rename-connection="handleRenameConnection" />


    </el-aside>

    <el-container direction="vertical" class="workspace">
      <div class="tabs-bar">
        <el-tabs v-model="activeTabId" type="card" closable @tab-click="onTabClick" @tab-remove="removeTab">
          <el-tab-pane v-for="tab in tabs" :key="tab.id" :name="tab.id"
            :label="`${tab.title} (${sessions[tab.connectionId]?.name ?? tab.connectionId})`" />
        </el-tabs>
        <el-button size="small" class="add-tab-btn" @click="addTab">{{ t('+ 新建页签') }}</el-button>
        <el-button :icon="Setting" size="small" circle :title="t('设置')" @click="settingsVisible = true" />
      </div>

      <div class="workspace-scroll">
        <template v-if="activeTabSession?.queryModel === 'sql'">
        <div class="editor-pane">
          <div class="toolbar">
            <el-button
              type="primary"
              size="small"
              :icon="CaretRight"
              :disabled="!activeTabSession?.connected || runningByTabId[activeTab.id]"
              :loading="Boolean(runningByTabId[activeTab.id])"
              @click="handleRun(0)"
            >
              {{ runShortcutLabel }}
            </el-button>
            <el-button
              size="small"
              :icon="Close"
              :disabled="!runningByTabId[activeTab.id]"
              @click="handleCancel"
            >
              {{ t('取消') }}
            </el-button>
            <el-tag
              v-if="activeTab.result?.elapsedMs !== undefined"
              size="small"
              type="success"
              effect="plain"
            >
              {{ activeTab.result.elapsedMs }} ms
            </el-tag>
          </div>

          <SqlCodeEditor
            :tab-id="activeTab.id"
            :open-tab-ids="openTabIds"
            :model-value="activeTab.sql"
            :placeholder="t('输入 SQL，例如：SELECT * FROM sqlite_master;')"
            :read-only="sqlEditorReadOnly"
            :font-size="settings.editorFontSize"
            :run-shortcut="settings.runShortcut"
            :schema-details="activeSchemaDetails"
            :table-names="activeTableNames"
            @update:model-value="(value) => (activeTab.sql = value)"
            @execute="handleRun(0)"
          />

          <SqlParamsPanel
            :model-value="activeTab.params"
            :sql-text="activeTab.sql"
            @update:model-value="(value) => (activeTab.params = value)"
          />
        </div>

        <ResultToolbar :can-export="Boolean(activeTabSession?.connected && activeTabSession.supportsStreamingExport && activeTab.result)"
          :exporting="Boolean(exportingByTabId[activeTab.id])" :progress="exportProgressByTabId[activeTab.id] ?? null"
          :page="activeTab.page" :page-size="activeTab.pageSize"
          :row-count="activeTab.result?.rows.length" :has-more="activeTab.result?.hasMore"
          :elapsed-ms="activeTab.result?.elapsedMs"
          :has-editable-target="hasEditableTarget"
          :can-edit-rows="canEditActiveRows"
          :edit-disabled-reason="editDisabledReason"
          :dirty-count="dirtyCountByTabId[activeTab.id] ?? 0"
          :committing="Boolean(submittingByTabId[activeTab.id])"
          @add-row="handleAddRow"
          @commit-edits="handlePreviewEdits"
          @discard-edits="handleDiscardEdits"
          @export-format="handleExportFormat"
          @cancel-export="handleCancelExport" />

        <ResultGrid :result="activeTab.result" :error="activeTab.error" :loading="Boolean(runningByTabId[activeTab.id])"
          :page="activeTab.page" :page-size="activeTab.pageSize"
          :editable="canEditActiveRows"
          :edit-disabled-reason="editDisabledReason"
          :edits="activeDraft?.edits ?? {}"
          :deleted-row-keys="activeDraft?.deletes ?? []"
          @cell-edit="(rowKey, column, value) => stageCellEdit(activeTab.id, rowKey, column, value)"
          @toggle-delete="(rowKey) => toggleDeleteRow(activeTab.id, rowKey)"
          @page-change="handleRun" />
        </template>
        <MongoDocumentViewer
          v-else-if="activeTabSession?.queryModel === 'document'"
          :collection="activeTab.mongoCollection ?? ''"
          :result="activeTab.mongoResult ?? null"
          :error="activeTab.error?.message ?? null"
          :loading="Boolean(runningByTabId[activeTab.id])"
          :read-only="Boolean(activeTabSession?.readOnly)"
          :page="activeTab.page"
          :page-size="activeTab.pageSize"
          :filter-json="activeTab.mongoFilterJson ?? '{}'"
          :projection-json="activeTab.mongoProjectionJson ?? ''"
          :sort-json="activeTab.mongoSortJson ?? ''"
          @run="runMongoFind(activeTab, $event)"
          @cancel="handleCancel"
          @update:filter-json="(value) => (activeTab.mongoFilterJson = value)"
          @update:projection-json="(value) => (activeTab.mongoProjectionJson = value)"
          @update:sort-json="(value) => (activeTab.mongoSortJson = value)"
          @update:page-size="(value) => { activeTab.pageSize = value; activeTab.page = 0; }"
          @insert="handleMongoInsert"
          @update="(idKey, updateJson) => handleMongoUpdate({ idKey, updateJson })"
          @delete="handleMongoDelete"
        />
        <RedisKeyValueWorkbench
          :key="activeTab.id"
          v-else-if="activeTabSession?.queryModel === 'key-value'"
          :connection-id="activeTab.connectionId"
          :default-db-index="activeTabSession.redisDatabase ?? 0"
          :read-only="Boolean(activeTabSession.readOnly)"
        />
        <el-empty v-else :description="t('当前数据库的工作台尚未实现')" />
      </div>
    </el-container>

    <ConnectionDialog
      v-model="dialogVisible"
      :initial-profile="editingProfile"
      :saving="savingConnection"
      @saved="applyConnection"
    />
  </el-container>
  <!-- 结果区上方挂载 ResultToolbar -->
  <TableInspectorDrawer v-model="inspectorVisible" :loading="inspectorLoading" :detail="inspectorDetail"
    @insert-query="handleInsertQueryFromInspector" @select-table="handleInspectTable" />
  <MongoCollectionInspectorDrawer
    :model-value="mongoInspectorVisible"
    :loading="mongoInspectorLoading"
    :detail="mongoInspectorDetail"
    @update:model-value="setMongoInspectorVisible"
    @use-field="handleUseMongoField"
  />
  <CsvImportDialog v-model="importDialogVisible" :connection-id="activeConnectionId"
    :connected="Boolean(currentSession?.connected)" :tables="currentSession?.tables ?? []"
    :default-table-name="importDefaultTable" @imported="handleCsvImported" />
  <SettingsDialog v-model="settingsVisible" />
  <EditPreviewDialog
    v-model="editPreviewVisible"
    :items="editPreviewItems"
    :updated-count="editPreviewCounts.updatedCount"
    :inserted-count="editPreviewCounts.insertedCount"
    :deleted-count="editPreviewCounts.deletedCount"
    :loading="Boolean(previewTabId && submittingByTabId[previewTabId])"
    @confirm="handleCommitEdits"
  />
</template>

<style scoped src="./styles/app.css"></style>
<style scoped src="./styles/sql-editor.css"></style>