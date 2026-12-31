<script setup lang="ts">
import { ElAutoResizer, ElButton, ElInput, ElTableV2, type Column } from 'element-plus';
import { computed, h, ref } from 'vue';
import type { ApiErrorPayload, QueryChunkResult, SqlScalarParam } from '../../../shared/database';
import { makeEditRowKey } from '../composables/useResultEditor';
import { useLocale } from '../composables/useLocale';

const { t } = useLocale();

const props = defineProps<{
  result: QueryChunkResult | null;
  error: ApiErrorPayload | null;
  loading: boolean;
  page: number;
  pageSize: number;
  editable: boolean;
  editDisabledReason: string;
  edits: Record<string, Record<string, SqlScalarParam>>;
  deletedRowKeys: string[];
}>();

const emit = defineEmits<{
  pageChange: [nextPage: number];
  cellEdit: [rowKey: string, column: string, value: SqlScalarParam];
  toggleDelete: [rowKey: string];
}>();

const drawerVisible = ref(false);
const activeCell = ref<{ column: string; value: string }>({ column: '', value: '' });
const editingCell = ref<{ rowKey: string; column: string; text: string } | null>(null);

const tableData = computed(() =>
  (props.result?.rows ?? []).map((row, index) => ({
    ...row,
    __rowKey: index,
    __editRowKey: props.result?.editTarget
      ? makeEditRowKey(row, props.result.editTarget.primaryKeys)
      : null,
  })),
);

function readCell(row: Record<string, unknown>, column: string) {
  const rowKey = row.__editRowKey;
  const staged = typeof rowKey === 'string' ? props.edits[rowKey] : undefined;
  return staged && Object.prototype.hasOwnProperty.call(staged, column)
    ? staged[column]
    : row[column];
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function startEditing(row: Record<string, unknown>, column: string) {
  if (!props.editable || typeof row.__editRowKey !== 'string') return;
  if (props.deletedRowKeys.includes(row.__editRowKey)) return;
  const value = readCell(row, column);
  if (value !== null && typeof value === 'object') return;
  editingCell.value = {
    rowKey: row.__editRowKey,
    column,
    text: typeof value === 'string' ? value : JSON.stringify(value),
  };
}

function finishEditing(row: Record<string, unknown>) {
  const cell = editingCell.value;
  if (!cell) return;
  const currentValue = readCell(row, cell.column);
  let value: unknown = cell.text;
  if (typeof currentValue !== 'string') {
    try {
      value = JSON.parse(cell.text) as unknown;
    } catch {
      value = cell.text;
    }
  }
  const isScalar = value === null || ['string', 'number', 'boolean', 'bigint'].includes(typeof value);
  if (isScalar) emit('cellEdit', cell.rowKey, cell.column, value as SqlScalarParam);
  editingCell.value = null;
}

const columns = computed<Column<Record<string, unknown>>[]>(() => {
  const cols = props.result?.columns ?? [];
  const resultColumns = cols.map((col) => ({
    key: col,
    dataKey: col,
    title: col,
    width: 180,
    cellRenderer: ({ rowData }: { rowData: Record<string, unknown> }) => {
      const value = readCell(rowData, col);
      const rowKey = rowData.__editRowKey;
      const deleted = typeof rowKey === 'string' && props.deletedRowKeys.includes(rowKey);
      const currentEditingCell = editingCell.value;
      const editing = currentEditingCell?.rowKey === rowKey && currentEditingCell?.column === col;
      if (editing) {
        return h(ElInput, {
          modelValue: currentEditingCell?.text ?? '',
          size: 'small',
          'onUpdate:modelValue': (text: string) => {
            if (editingCell.value) editingCell.value.text = text;
          },
          onKeydown: (event: Event | KeyboardEvent) => {
            if (!(event instanceof KeyboardEvent)) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              finishEditing(rowData);
            } else if (event.key === 'Escape') {
              editingCell.value = null;
            }
          },
          onBlur: () => finishEditing(rowData),
        });
      }

      const text = displayValue(value);
      return h(
        'div',
        {
          class: ['cell-value', value === null || value === undefined ? 'is-null' : '', deleted ? 'is-deleted' : ''],
          onClick: () => {
            if (props.editable) return;
            activeCell.value = {
              column: col,
              value: value === null || value === undefined ? 'NULL' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value),
            };
            drawerVisible.value = true;
          },
          onDblclick: (event: MouseEvent) => {
            event.stopPropagation();
            startEditing(rowData, col);
          },
        },
        text,
      );
    },
  }));

  if (props.editable) {
    resultColumns.push({
      key: '__actions',
      dataKey: '__actions',
      title: t('行操作'),
      width: 112,
      cellRenderer: ({ rowData }: { rowData: Record<string, unknown> }) => {
        if (typeof rowData.__editRowKey !== 'string') return h('span');
        const deleted = props.deletedRowKeys.includes(rowData.__editRowKey);
        return h(
          ElButton,
          {
            size: 'small',
            type: deleted ? 'primary' : 'danger',
            text: true,
            onClick: () => emit('toggleDelete', rowData.__editRowKey as string),
          },
          () => deleted ? t('撤销删除') : t('标记删除'),
        );
      },
    });
  }

  return resultColumns;
});
</script>

<template>
  <div class="result-pane">
    <el-alert
      v-if="error"
      :title="`${error.code}: ${error.message}`"
      type="error"
      show-icon
      :closable="false"
      class="result-alert"
    />
    <el-alert
      v-if="result && !editable && editDisabledReason"
      :title="editDisabledReason"
      type="info"
      :closable="false"
      class="result-alert result-alert-info"
    />
    <el-alert
      v-if="result && editable"
      :title="t('双击单元格编辑，使用行操作标记删除；新增行可填写 JSON 对象。')"
      type="info"
      :closable="false"
      class="result-alert result-alert-info"
    />

    <div class="grid-wrap">
      <el-auto-resizer v-if="columns.length > 0">
        <template #default="{ height, width }">
          <el-table-v2
            :columns="columns"
            :data="tableData"
            :width="width"
            :height="height"
            :row-height="36"
            row-key="__rowKey"
            fixed
          />
        </template>
      </el-auto-resizer>
      <el-empty v-else-if="!loading" :description="t('暂无查询结果')" :image-size="64" />
    </div>

    <div class="pager">
      <el-button-group size="small">
        <el-button :disabled="loading || page === 0" @click="emit('pageChange', page - 1)">
          {{ t('上一页') }}
        </el-button>
        <el-button :disabled="loading || !result?.hasMore" @click="emit('pageChange', page + 1)">
          {{ t('下一页') }}
        </el-button>
      </el-button-group>
      <span class="pager-meta">
        {{ t('第 {page} 页 · 每页 {size} 条', { page: page + 1, size: pageSize }) }}
        <template v-if="result">{{ t(' · 本页 {count} 行', { count: result.rows.length }) }}</template>
      </span>
    </div>

    <el-drawer v-model="drawerVisible" :title="t('字段详情：{column}', { column: activeCell.column })" size="420px">
      <pre class="detail-pre">{{ activeCell.value }}</pre>
    </el-drawer>
  </div>
</template>

<style scoped src="../styles/result-grid.css"></style>
