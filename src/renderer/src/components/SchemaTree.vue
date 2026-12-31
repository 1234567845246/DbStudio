//侧边栏
<script setup lang="ts">
import { Document, InfoFilled, Link, Refresh, View, Upload } from '@element-plus/icons-vue';
import { computed, ref } from 'vue';
import type { TableRef } from '../../../shared/database';
import type { DatabaseEngine } from '../../../shared/driver';
import { getDatabaseEngineName } from '../../../shared/driver';
import { useLocale } from '../composables/useLocale';
import DatabaseEngineIcon from './DatabaseEngineIcon.vue';

const { t } = useLocale();

const props = defineProps<{
  connected: boolean;
  canConnect: boolean;
  connecting: boolean;
  connectionName: string;
  databaseEngine: DatabaseEngine;
  loadingTables: boolean;
  tables: TableRef[];
  canImportCsv: boolean;
  canInspectTable: boolean;
  canRenameConnection: boolean;
}>();

const emit = defineEmits<{
  connect: [];
  refresh: [];
  openImportCsv: [tableName?: string];
  selectTable: [table: TableRef];
  inspectTable: [table: TableRef];
  renameConnection: [];
}>();

const keyword = ref('');

const filteredTables = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return props.tables;
  return props.tables.filter((t) => t.name.toLowerCase().includes(q));
});
</script>

<template>
  <div class="schema-panel">
    <div class="panel-header">
      <div class="conn-title">
        <DatabaseEngineIcon :engine="databaseEngine" :size="22" />
        <div class="conn-title-text">
          <span
            class="conn-name"
            :class="{ 'conn-title-renameable': canRenameConnection }"
            :title="canRenameConnection ? t('双击重命名连接') : undefined"
            @dblclick.prevent.stop="canRenameConnection && emit('renameConnection')"
          >{{ connectionName }}</span>
          <span class="conn-engine">{{ getDatabaseEngineName(databaseEngine) }} · {{ connected ? t('已连接') : t('未连接') }}</span>
        </div>
      </div>
      <div class="actions">
        <el-button
          :icon="Link"
          size="small"
          circle
          :disabled="!canConnect || connecting"
          :loading="connecting"
          :title="t('连接')"
          @click="emit('connect')"
        />
        <el-button
          v-if="canImportCsv"
      :icon="Upload"
      size="small"
      circle
      :disabled="!connected"
      :title="t('导入 CSV')"
      @click="emit('openImportCsv', undefined)"
    />
        <el-button :icon="Refresh" size="small" circle :disabled="!connected" :loading="loadingTables" :title="t('刷新结构')"
          @click="emit('refresh')" />
      </div>
    </div>

    <div v-if="connected" class="filter-box">
      <el-input v-model="keyword" size="small" clearable :placeholder="t('过滤表 / 视图...')" />
    </div>

    <el-empty v-if="!connected" :description="t('当前连接尚未建立，无法查看表结构')" :image-size="64" />
    <el-scrollbar v-else class="tree-scroll">
      <div v-for="item in filteredTables" :key="`${item.schema}.${item.name}`" class="table-row">
        <div class="table-main" @click="emit('selectTable', item)">
          <el-icon>
            <View v-if="item.type === 'view'" />
            <Document v-else />
          </el-icon>
          <span class="table-name">{{ item.name }}</span>
          <el-tag size="small" type="info" effect="plain">{{ item.type }}</el-tag>
        </div>
        <el-button v-if="canInspectTable" :icon="InfoFilled" size="small" text :title="t('查看字段 / 索引 / DDL')"
          @click.stop="emit('inspectTable', item)" />
      </div>
    </el-scrollbar>
  </div>
</template>

<style scoped src="../styles/schema-tree.css"></style>