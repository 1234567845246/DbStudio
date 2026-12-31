<!-- 选文件并调 window.dbApi.transfer.previewCsvHeaders 拿表头与样例行；

切目标表时调 window.dbApi.inspectTable 拉取列清单，按大小写归一化（忽略下划线/连字符）自动生成 CsvColumnMapping[]；

订阅 onProgress 展示导入进度、支持取消，并在完成后自动刷新侧边栏表列表（或提示重查）。 -->
<script setup lang="ts">
import { Connection, FolderOpened, Refresh } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { TableColumnInfo, TableRef } from '../../../shared/database';
import type {
  CsvCastType,
  CsvColumnMapping,
  ImportCsvRequest,
  TransferProgressEvent,
} from '../../../shared/transfer';
import { useLocale } from '../composables/useLocale';

const { t } = useLocale();

const props = defineProps<{
  modelValue: boolean;
  connectionId: string;
  connected: boolean;
  tables: TableRef[];
  defaultTableName?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  imported: [payload: { targetTable: string; processedRows: number }];
}>();

const filePath = ref('');
const targetTable = ref('');
const delimiter = ref(',');
const hasHeader = ref(true);
const batchSize = ref(500);
const onConflict = ref<'error' | 'ignore' | 'replace'>('error');

const csvHeaders = ref<string[]>([]);
const sampleRows = ref<string[][]>([]);
const targetColumns = ref<TableColumnInfo[]>([]);
const mappings = ref<CsvColumnMapping[]>([]);

const loadingPreview = ref(false);
const loadingColumns = ref(false);
const importing = ref(false);
const activeTransferId = ref<string | null>(null);
const progress = ref<TransferProgressEvent | null>(null);

let unsubscribeProgress: (() => void) | null = null;

const tableOptions = computed(() =>
  props.tables.filter((t) => t.type === 'table'),
);

const enabledMappingCount = computed(
  () => mappings.value.filter((m) => m.enabled && m.dbColumn.trim()).length,
);

function normalizeKey(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function inferCastType(dbType?: string): CsvCastType {
  if (!dbType) return 'auto';
  const upper = dbType.toUpperCase();
  if (/(INT|BIGINT|SMALLINT|TINYINT)/.test(upper)) return 'integer';
  if (/(REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)/.test(upper)) return 'real';
  if (/(TEXT|CHAR|CLOB|VARCHAR)/.test(upper)) return 'text';
  return 'auto';
}

function rebuildMappings() {
  const headers = csvHeaders.value;
  if (headers.length === 0) {
    mappings.value = [];
    return;
  }

  const dbCols = targetColumns.value;
  const colMetaMap = new Map(dbCols.map((c) => [c.name, c]));
  const exactMap = new Map<string, string>();
  const fuzzyMap = new Map<string, string>();

  for (const col of dbCols) {
    exactMap.set(col.name.toLowerCase(), col.name);
    fuzzyMap.set(normalizeKey(col.name), col.name);
  }

  mappings.value = headers.map((header) => {
    const matched =
      exactMap.get(header.trim().toLowerCase()) ??
      fuzzyMap.get(normalizeKey(header)) ??
      '';
    const meta = matched ? colMetaMap.get(matched) : undefined;
    return {
      csvColumn: header,
      dbColumn: matched,
      enabled: Boolean(matched),
      castType: matched ? inferCastType(meta?.type) : 'auto',
      fallbackValue: null,
    };
  });
}

function handleDbColumnChange(row: CsvColumnMapping, colName: string) {
  row.enabled = Boolean(colName);
  const meta = targetColumns.value.find((c) => c.name === colName);
  row.castType = colName ? inferCastType(meta?.type) : 'auto';
}

async function loadTargetColumns(tableName: string) {
  if (!props.connected || !props.connectionId || !tableName) {
    targetColumns.value = [];
    rebuildMappings();
    return;
  }
  loadingColumns.value = true;
  try {
    const res = await window.dbApi.inspectTable({
      connectionId: props.connectionId,
      tableName,
    });
    if (res.ok) {
      targetColumns.value = res.data.columns;
    } else {
      targetColumns.value = [];
      ElMessage.warning(t('读取表字段失败：{message}', { message: res.error.message }));
    }
    rebuildMappings();
  } finally {
    loadingColumns.value = false;
  }
}

async function previewFile(path: string) {
  if (!path) return;
  loadingPreview.value = true;
  try {
    const res = await window.dbApi.transfer.previewCsvHeaders({
      filePath: path,
      delimiter: delimiter.value || ',',
      hasHeader: hasHeader.value,
    });
    if (!res.ok) {
      ElMessage.error(t('预览 CSV 失败：{message}', { message: res.error.message }));
      return;
    }
    csvHeaders.value = res.data.headers;
    sampleRows.value = res.data.sampleRows;
    rebuildMappings();
  } finally {
    loadingPreview.value = false;
  }
}

async function handlePickFile() {
  const res = await window.dbApi.transfer.pickImportCsv();
  if (!res.ok) {
    ElMessage.error(t('选择文件失败：{message}', { message: res.error.message }));
    return;
  }
  if (!res.data.filePath) return;
  filePath.value = res.data.filePath;
  await previewFile(res.data.filePath);
}

async function handleStartImport() {
  if (!props.connected) {
    ElMessage.warning(t('请先连接数据库'));
    return;
  }
  if (!filePath.value) {
    ElMessage.warning(t('请先选择 CSV 文件'));
    return;
  }
  if (!targetTable.value) {
    ElMessage.warning(t('请选择目标数据表'));
    return;
  }
  if (enabledMappingCount.value === 0) {
    ElMessage.warning(t('至少需要启用一个有效的列映射'));
    return;
  }

  const transferId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  activeTransferId.value = transferId;
  importing.value = true;
  progress.value = {
    transferId,
    direction: 'import',
    phase: 'running',
    processedRows: 0,
    totalRows: sampleRows.value.length ? undefined : 0,
    bytesWrittenOrRead: 0,
    elapsedMs: 0,
  };

  const req: ImportCsvRequest = {
    transferId,
    connectionId: props.connectionId,
    targetTable: targetTable.value,
    filePath: filePath.value,
    delimiter: delimiter.value || ',',
    hasHeader: hasHeader.value,
    mappings: mappings.value.map((m) => ({ ...m })),
    batchSize: batchSize.value,
    onConflict: onConflict.value,
  };

  try {
    const res = await window.dbApi.transfer.importCsv(req);
    if (!res.ok) {
      if (res.error.code !== 'CANCELLED') {
        ElMessage.error(t('导入失败：{message}', { message: res.error.message }));
      }
      return;
    }
    ElMessage.success(t('成功导入 {count} 行（{elapsed} ms）', {
      count: res.data.processedRows,
      elapsed: res.data.elapsedMs,
    }));
    emit('imported', {
      targetTable: targetTable.value,
      processedRows: res.data.processedRows,
    });
    emit('update:modelValue', false);
  } finally {
    importing.value = false;
    activeTransferId.value = null;
  }
}

async function handleCancel() {
  if (!activeTransferId.value) return;
  await window.dbApi.transfer.cancel(activeTransferId.value);
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      const candidate =
        props.defaultTableName && tableOptions.value.some((t) => t.name === props.defaultTableName)
          ? props.defaultTableName
          : (tableOptions.value[0]?.name ?? '');
      targetTable.value = candidate;
      progress.value = null;

      unsubscribeProgress?.();
      unsubscribeProgress = window.dbApi.transfer.onProgress((ev) => {
        if (ev.direction === 'import' && (!activeTransferId.value || ev.transferId === activeTransferId.value)) {
          progress.value = ev;
        }
      });

      if (candidate) {
        void loadTargetColumns(candidate);
      }
    } else {
      unsubscribeProgress?.();
      unsubscribeProgress = null;
    }
  },
);

watch(targetTable, (nextTable) => {
  if (props.modelValue && nextTable) {
    void loadTargetColumns(nextTable);
  }
});

onBeforeUnmount(() => {
  unsubscribeProgress?.();
  unsubscribeProgress = null;
});

const progressPercent = computed(() => {
  if (!progress.value) return 0;
  if (progress.value.phase === 'completed') return 100;
  if (progress.value.totalRows && progress.value.totalRows > 0) {
    return Math.min(99, Math.round((progress.value.processedRows / progress.value.totalRows) * 100));
  }
  return 45;
});


</script>

<template>
  <el-dialog
    :model-value="modelValue"
    class="csv-import-dialog"
    modal-class="csv-import-dialog-overlay"
    :title="t('导入 CSV')"
    top="10vh"
    width="900px"
    :close-on-click-modal="!importing"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="dialog-intro">
      <div class="intro-icon">
        <el-icon><Connection /></el-icon>
      </div>
      <div class="intro-copy">
        <div class="intro-title">{{ t('将 CSV 数据导入数据库') }}</div>
        <div class="intro-description">{{ t('选择文件和目标表，确认列映射后即可开始导入。') }}</div>
      </div>
      <el-tag :type="connected ? 'success' : 'warning'" effect="light" round>
        {{ connected ? t('数据库已连接') : t('数据库未连接') }}
      </el-tag>
    </div>

    <section class="import-section file-section">
      <div class="section-heading">
        <span class="section-index">01</span>
        <div>
          <h3>{{ t('选择数据文件') }}</h3>
          <p>{{ t('从本地选择要导入的 CSV 文件') }}</p>
        </div>
      </div>
      <div class="file-picker" :class="{ 'has-file': filePath }">
        <div class="file-icon">
          <el-icon><FolderOpened /></el-icon>
        </div>
        <div class="file-info">
          <strong>{{ filePath ? filePath.split(/[\\/]/).pop() : t('还没有选择文件') }}</strong>
          <span>{{ filePath || t('支持标准 CSV 文件格式') }}</span>
        </div>
        <el-button :disabled="importing" @click="handlePickFile">{{ t('选择文件') }}</el-button>
      </div>
    </section>

    <section class="import-section">
      <div class="section-heading">
        <span class="section-index">02</span>
        <div>
          <h3>{{ t('导入设置') }}</h3>
          <p>{{ t('设置目标数据表及 CSV 解析方式') }}</p>
        </div>
      </div>
      <el-form class="import-settings" label-position="top" size="small">
        <el-form-item :label="t('目标数据表')" class="setting-target">
          <el-select v-model="targetTable" filterable :placeholder="t('选择目标表')" :disabled="importing || !connected">
            <el-option v-for="t in tableOptions" :key="`${t.schema}.${t.name}`" :label="t.name" :value="t.name" />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('冲突策略')" class="setting-conflict">
          <el-select v-model="onConflict" :disabled="importing">
            <el-option :label="t('遇到冲突时报错')" value="error" />
            <el-option :label="t('跳过冲突行')" value="ignore" />
            <el-option :label="t('覆盖已有数据')" value="replace" />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('分隔符')" class="setting-delimiter">
          <el-input
            v-model="delimiter"
            maxlength="1"
            :disabled="importing"
            placeholder=","
            @change="filePath && previewFile(filePath)"
          />
        </el-form-item>
        <el-form-item :label="t('每批处理行数')" class="setting-batch">
          <el-input-number v-model="batchSize" :min="50" :max="5000" :step="100" :disabled="importing" />
        </el-form-item>
        <el-form-item :label="t('首行包含列名')" class="setting-header">
          <el-switch v-model="hasHeader" :disabled="importing" @change="filePath && previewFile(filePath)" />
        </el-form-item>
      </el-form>
    </section>

    <section class="import-section mapping-section">
      <div class="section-heading mapping-heading">
        <span class="section-index">03</span>
        <div>
          <h3>{{ t('确认列映射') }}</h3>
          <p>{{ t('检查 CSV 列对应的数据库字段和类型转换') }}</p>
        </div>
        <div class="mapping-actions">
          <el-tag effect="light" round>{{ t('{enabled} / {total} 列已启用', { enabled: enabledMappingCount, total: mappings.length }) }}</el-tag>
          <el-button
            :icon="Refresh"
            size="small"
            plain
            :disabled="importing || !mappings.length"
            @click="rebuildMappings"
          >
            {{ t('自动匹配') }}
          </el-button>
        </div>
      </div>

      <div v-if="!mappings.length && !loadingPreview" class="mapping-empty">
        <el-icon><FolderOpened /></el-icon>
        <span>{{ t('选择 CSV 文件后，这里会显示列映射') }}</span>
      </div>
      <el-table
        v-else
        v-loading="loadingPreview || loadingColumns"
        :data="mappings"
        size="small"
        max-height="250"
        class="mapping-table"
      >
        <el-table-column :label="t('导入')" width="62" align="center">
          <template #default="{ row }">
            <el-checkbox v-model="row.enabled" :disabled="importing || !row.dbColumn" />
          </template>
        </el-table-column>
        <el-table-column prop="csvColumn" :label="t('CSV 列')" min-width="140" show-overflow-tooltip />
        <el-table-column :label="t('目标字段')" min-width="185">
          <template #default="{ row }">
            <el-select
              v-model="row.dbColumn"
              clearable
              filterable
              size="small"
              :placeholder="t('选择字段')"
              :disabled="importing"
              @change="(val: string) => handleDbColumnChange(row, val)"
            >
              <el-option v-for="col in targetColumns" :key="col.name" :label="`${col.name} (${col.type})`" :value="col.name" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column :label="t('类型转换')" width="145">
          <template #default="{ row }">
            <el-select v-model="row.castType" size="small" :disabled="importing || !row.enabled">
              <el-option :label="t('自动识别')" value="auto" />
              <el-option :label="t('文本')" value="text" />
              <el-option :label="t('整数')" value="integer" />
              <el-option :label="t('小数')" value="real" />
              <el-option :label="t('强制 NULL')" value="null" />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column :label="t('空值回退')" min-width="130">
          <template #default="{ row }">
            <el-input
              v-model="row.fallbackValue"
              size="small"
              clearable
              :placeholder="t('留空则使用 NULL')"
              :disabled="importing || row.castType === 'null'"
            />
          </template>
        </el-table-column>
      </el-table>
    </section>

    <section v-if="csvHeaders.length && sampleRows.length" class="sample-section">
      <div class="sample-heading">
        <div>
          <strong>{{ t('数据预览') }}</strong>
          <span>{{ t('展示前 {count} 行样例', { count: sampleRows.length }) }}</span>
        </div>
      </div>
      <div class="sample-table-wrap">
        <table class="sample-table">
          <thead>
            <tr>
              <th v-for="(header, index) in csvHeaders" :key="`${header}-${index}`">{{ header }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rowIndex) in sampleRows" :key="rowIndex">
              <td v-for="(header, colIndex) in csvHeaders" :key="`${header}-${colIndex}`">
                {{ row[colIndex] || '—' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-if="progress" class="import-progress">
      <div class="progress-meta">
        <strong>{{ progress.phase === 'completed' ? t('导入完成') : progress.phase === 'error' ? t('导入失败') : t('正在导入') }}</strong>
        <span>
          {{ t('已处理 {count}', { count: progress.processedRows }) }}
          <template v-if="progress.totalRows"> / {{ progress.totalRows }}</template>
          {{ t('行') }}
        </span>
        <span>{{ progress.elapsedMs }} ms</span>
      </div>
      <el-progress
        :percentage="progressPercent"
        :indeterminate="importing && !progress.totalRows"
        :status="progress.phase === 'completed' ? 'success' : progress.phase === 'error' ? 'exception' : undefined"
      />
    </div>

    <template #footer>
      <el-button v-if="importing" type="danger" plain @click="handleCancel">{{ t('取消导入') }}</el-button>
      <el-button :disabled="importing" @click="emit('update:modelValue', false)">{{ t('关闭') }}</el-button>
      <el-button type="primary" :loading="importing"
        :disabled="!connected || !filePath || !targetTable || enabledMappingCount === 0" @click="handleStartImport">
        {{ importing ? t('正在导入...') : t('开始导入') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped src="../styles/csv-import-dialog.css"></style>