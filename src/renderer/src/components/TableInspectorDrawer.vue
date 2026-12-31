//表结构查看器抽屉
<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { computed, ref } from 'vue';
import type { TableColumnInfo, TableRef, TableSchemaDetail } from '../../../shared/database';
import { useLocale } from '../composables/useLocale';
import ForeignKeyMiniGraph from './ForeignKeyMiniGraph.vue';

const { t } = useLocale();

const props = defineProps<{
    modelValue: boolean;
    loading: boolean;
    detail: TableSchemaDetail | null;
}>();

const emit = defineEmits<{
    'update:modelValue': [value: boolean];
    insertQuery: [sql: string];
    selectTable: [table: TableRef];
}>();

const activeTab = ref<'columns' | 'indexes' | 'fks' | 'ddl'>('columns');

const hasColumns = computed(() => Boolean(props.detail && props.detail.columns.length > 0));

function quoteIdent(ident: string): string {
    return `"${ident.replace(/"/g, '""')}"`;
}

function buildInsertSql(detail: TableSchemaDetail): string {
    const tableExpr = quoteIdent(detail.name);
    const colNames = detail.columns.map((c) => quoteIdent(c.name));
    const placeholders = detail.columns.map(() => '?');

    const pkHint = detail.columns.some((c) => c.primaryKeyOrder > 0)
        ? `-- ${t('若主键为自增列，可移除对应列与 ?')}\n`
        : '';

    return `${pkHint}INSERT INTO ${tableExpr} (\n  ${colNames.join(',\n  ')}\n)\nVALUES (\n  ${placeholders.join(',\n  ')}\n);`;
}

function buildUpdateSql(detail: TableSchemaDetail): string {
    const tableExpr = quoteIdent(detail.name);
    const pkCols: TableColumnInfo[] = detail.columns
        .filter((c) => c.primaryKeyOrder > 0)
        .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder);

    const pkSet = new Set(pkCols.map((c) => c.name));
    const setCols = detail.columns.filter((c) => !pkSet.has(c.name));
    const targetSetCols = setCols.length > 0 ? setCols : detail.columns;

    const setClause = targetSetCols
        .map((c) => `  ${quoteIdent(c.name)} = ?`)
        .join(',\n');

    if (pkCols.length > 0) {
        const whereClause = pkCols
            .map((c) => `${quoteIdent(c.name)} = ?`)
            .join(' AND ');
        return `UPDATE ${tableExpr}\nSET\n${setClause}\nWHERE ${whereClause};`;
    }

    const fallbackWhere = detail.columns
        .map((c) => `${quoteIdent(c.name)} = ?`)
        .join(' AND ');
    return `-- ${t('警告：未检测到主键，请确认 WHERE 条件后再执行')}\nUPDATE ${tableExpr}\nSET\n${setClause}\nWHERE ${fallbackWhere};`;
}

function emitTemplate(kind: 'select' | 'insert' | 'update') {
    const detail = props.detail;
    if (!detail) return;

    if (kind === 'select') {
        emit('insertQuery', `SELECT * FROM ${quoteIdent(detail.name)}`);
        return;
    }

    if (!detail.columns.length) {
        ElMessage.warning(t('当前对象没有可用字段，无法生成 DML 模板'));
        return;
    }

    const sql = kind === 'insert' ? buildInsertSql(detail) : buildUpdateSql(detail);
    emit('insertQuery', sql);
}

async function copyDdl(ddl: string) {
    if (!ddl) return;
    await navigator.clipboard.writeText(ddl);
    ElMessage.success(t('已复制建表 DDL'));
}
</script>

<template>
    <el-drawer :model-value="modelValue" :title="detail ? t('表结构：{schema}.{name}', { schema: detail.schema, name: detail.name }) : t('表结构')" size="640px"
        @update:model-value="emit('update:modelValue', $event)">
        <el-skeleton v-if="loading" :rows="8" animated />

        <template v-else-if="detail">
            <div class="inspector-actions">
                <el-button size="small" type="primary" plain @click="emitTemplate('select')">
                    {{ t('带入 SELECT') }}
                </el-button>
                <el-button size="small" type="success" plain :disabled="!hasColumns || detail.type === 'view'"
                    @click="emitTemplate('insert')">
                    {{ t('生成 INSERT') }}
                </el-button>
                <el-button size="small" type="warning" plain :disabled="!hasColumns || detail.type === 'view'"
                    @click="emitTemplate('update')">
                    {{ t('生成 UPDATE') }}
                </el-button>
                <el-button size="small" :disabled="!detail.ddl" @click="copyDdl(detail.ddl)">
                    {{ t('复制 DDL') }}
                </el-button>
            </div>

            <el-tabs v-model="activeTab">
                <el-tab-pane :label="t('字段 ({count})', { count: detail.columns.length })" name="columns">
                    <el-table :data="detail.columns" size="small" stripe>
                        <el-table-column prop="name" :label="t('列名')" min-width="140" />
                        <el-table-column prop="type" :label="t('类型')" width="110" />
                        <el-table-column :label="t('主键')" width="75">
                            <template #default="{ row }">
                                <el-tag v-if="row.primaryKeyOrder > 0" size="small" type="warning">
                                    PK {{ row.primaryKeyOrder }}
                                </el-tag>
                            </template>
                        </el-table-column>
                        <el-table-column :label="t('非空')" width="70">
                            <template #default="{ row }">{{ row.notNull ? 'NOT NULL' : '' }}</template>
                        </el-table-column>
                        <el-table-column prop="defaultValue" :label="t('默认值')" min-width="110" />
                    </el-table>
                </el-tab-pane>

                <el-tab-pane :label="t('索引 ({count})', { count: detail.indexes.length })" name="indexes">
                    <el-table :data="detail.indexes" size="small" stripe>
                        <el-table-column prop="name" :label="t('索引名')" min-width="160" />
                        <el-table-column :label="t('唯一')" width="70">
                            <template #default="{ row }">{{ row.unique ? t('是') : t('否') }}</template>
                        </el-table-column>
                        <el-table-column :label="t('包含列')" min-width="180">
                            <template #default="{ row }">{{ row.columns.join(', ') || '-' }}</template>
                        </el-table-column>
                    </el-table>
                </el-tab-pane>

                <el-tab-pane
                    :label="t('外键 ({count})', { count: detail.foreignKeys.length + detail.incomingForeignKeys.length })"
                    name="fks"
                >
                    <ForeignKeyMiniGraph
                        :detail="detail"
                        @select-table="emit('selectTable', $event)"
                        @insert-join="emit('insertQuery', $event)"
                    />
                    <el-table :data="detail.foreignKeys" size="small" stripe>
                        <el-table-column prop="fromColumn" :label="t('本表列')" width="120" />
                        <el-table-column prop="toTable" :label="t('引用表')" width="130" />
                        <el-table-column prop="toColumn" :label="t('引用列')" width="120" />
                        <el-table-column prop="onDelete" label="ON DELETE" width="110" />
                    </el-table>
                </el-tab-pane>

                <el-tab-pane label="DDL" name="ddl">
                    <pre class="ddl-box">{{ detail.ddl || `-- ${t('视图或无可用 DDL')}` }}</pre>
                </el-tab-pane>
            </el-tabs>
        </template>
    </el-drawer>
</template>

<style scoped src="../styles/table-inspector-drawer.css"></style>