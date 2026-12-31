//将导出下拉/按钮组与导出进度提示条内聚在一个组件里，支持随时取消当前 transferId：
<script setup lang="ts">
import { Download, CloseBold } from '@element-plus/icons-vue';
import { ref, watch } from 'vue';
import type { ExportFormat, TransferProgressEvent } from '../../../shared/transfer';
import { useLocale } from '../composables/useLocale';

const props = defineProps<{
  canExport: boolean;
  exporting: boolean;
  progress: TransferProgressEvent | null;
  page: number;
  pageSize: number;
  elapsedMs?: number;
  rowCount?: number;
  hasMore?: boolean;
  hasEditableTarget: boolean;
  canEditRows: boolean;
  editDisabledReason: string;
  dirtyCount: number;
  committing: boolean;
}>();

const emit = defineEmits<{
  exportFormat: [payload: { format: ExportFormat; offset: number; limit?: number }];
  cancelExport: [];
  addRow: [];
  commitEdits: [];
  discardEdits: [];
}>();
const { t } = useLocale();

const exportScope = ref<'current' | 'range' | 'all'>('all');
const startPage = ref(props.page + 1);
const endPage = ref(props.page + 1);

watch(
  () => props.page,
  (page) => {
    startPage.value = page + 1;
    endPage.value = page + 1;
  },
);

function exportData(format: ExportFormat) {
  if (exportScope.value === 'all') {
    emit('exportFormat', { format, offset: 0 });
    return;
  }

  if (exportScope.value === 'current') {
    emit('exportFormat', {
      format,
      offset: props.page * props.pageSize,
      limit: props.pageSize,
    });
    return;
  }

  if (startPage.value < 1 || endPage.value < startPage.value) return;
  emit('exportFormat', {
    format,
    offset: (startPage.value - 1) * props.pageSize,
    limit: (endPage.value - startPage.value + 1) * props.pageSize,
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function phaseLabel(phase: TransferProgressEvent['phase']): string {
  switch (phase) {
    case 'running':
      return t('正在流式导出');
    case 'completed':
      return t('导出完成');
    case 'cancelled':
      return t('已取消导出');
    case 'error':
      return t('导出失败');
    default:
      return t('就绪');
  }
}
</script>

<template>
  <div class="result-toolbar">
    <div class="meta-group">
      <span v-if="rowCount !== undefined">{{ t('行数：{count}', { count: `${rowCount}${hasMore ? '+' : ''}` }) }}</span>
      <span v-if="elapsedMs !== undefined">{{ t('耗时：{elapsed} ms', { elapsed: elapsedMs }) }}</span>
    </div>

    <div class="action-group">
      <el-tooltip v-if="hasEditableTarget && !canEditRows" :content="editDisabledReason">
        <span>
          <el-button size="small" disabled>{{ t('新增行') }}</el-button>
        </span>
      </el-tooltip>
      <el-button v-else-if="hasEditableTarget" size="small" :disabled="committing" @click="emit('addRow')">
        {{ t('新增行') }}
      </el-button>
      <el-button
        v-if="dirtyCount > 0"
        size="small"
        :loading="committing"
        :disabled="!canEditRows"
        @click="emit('commitEdits')"
      >
        {{ t('提交事务') }} ({{ dirtyCount }})
      </el-button>
      <el-button
        v-if="dirtyCount > 0"
        size="small"
        :disabled="committing"
        @click="emit('discardEdits')"
      >
        {{ t('放弃修改') }}
      </el-button>
      <el-select v-model="exportScope" size="small" class="export-scope" :disabled="exporting">
        <el-option :label="t('全部数据')" value="all" />
        <el-option :label="t('当前页')" value="current" />
        <el-option :label="t('页码范围')" value="range" />
      </el-select>
      <template v-if="exportScope === 'range'">
        <el-input-number
          v-model="startPage"
          size="small"
          :min="1"
          :max="Math.max(1, endPage)"
          controls-position="right"
          :disabled="exporting"
          :aria-label="t('起始页码')"
        />
        <span class="range-separator">{{ t('至') }}</span>
        <el-input-number
          v-model="endPage"
          size="small"
          :min="Math.max(1, startPage)"
          controls-position="right"
          :disabled="exporting"
          :aria-label="t('结束页码')"
        />
      </template>
      <el-button-group size="small">
        <el-button
          :icon="Download"
          :disabled="!canExport || exporting"
          @click="exportData('csv')"
        >
          CSV
        </el-button>
        <el-button
          :disabled="!canExport || exporting"
          @click="exportData('json')"
        >
          JSON
        </el-button>
        <el-button
          :disabled="!canExport || exporting"
          @click="exportData('sql')"
        >
          SQL
        </el-button>
      </el-button-group>
    </div>
  </div>

  <div v-if="progress && progress.direction === 'export'" class="transfer-banner">
    <div class="transfer-info">
      <strong>{{ phaseLabel(progress.phase) }}</strong>
      <span>{{ t('已处理 {count} 行', { count: progress.processedRows }) }}</span>
      <span>{{ t('已写入 {size}', { size: formatBytes(progress.bytesWrittenOrRead) }) }}</span>
      <span>{{ progress.elapsedMs }} ms</span>
      <span v-if="progress.message && progress.phase === 'error'" class="err-text">
        {{ progress.message }}
      </span>
    </div>

    <div class="transfer-controls">
      <el-progress
        :percentage="progress.phase === 'completed' ? 100 : 65"
        :indeterminate="progress.phase === 'running'"
        :status="
          progress.phase === 'completed'
            ? 'success'
            : progress.phase === 'error'
              ? 'exception'
              : undefined
        "
        :stroke-width="6"
        style="width: 140px"
      />
      <el-button
        v-if="exporting"
        size="small"
        type="danger"
        text
        :icon="CloseBold"
        @click="emit('cancelExport')"
      >
        {{ t('取消') }}
      </el-button>
    </div>
  </div>
</template>

<style scoped>
.result-toolbar {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-blank);
}
.meta-group {
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.action-group {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 7px;
}
.export-scope {
  width: 112px;
}
.action-group :deep(.el-input-number) {
  width: 84px;
}
.range-separator {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.transfer-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 10px;
  font-size: 12px;
  background: var(--el-fill-color-light);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.transfer-info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.transfer-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.err-text {
  color: var(--el-color-danger);
}

@media (max-width: 900px) {
  .result-toolbar {
    flex-wrap: wrap;
  }

  .action-group {
    flex-wrap: wrap;
  }
}
</style>