<script setup lang="ts">
import { computed, ref } from 'vue';
import type { MongoCollectionSchema } from '../../../shared/driver';
import { useLocale } from '../composables/useLocale';

const props = defineProps<{
  modelValue: boolean;
  loading: boolean;
  detail: MongoCollectionSchema | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  useField: [path: string, target: 'filter' | 'sort'];
}>();

const { t } = useLocale();
const activeTab = ref<'fields' | 'indexes'>('fields');
const indexCount = computed(() => props.detail?.indexes.length ?? 0);

function percentage(value: number): string {
  return `${value}%`;
}

function formatValue(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
</script>

<template>
  <el-drawer
    :model-value="modelValue"
    :title="detail ? t('集合结构：{name}', { name: detail.collection }) : t('集合结构')"
    size="680px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-skeleton v-if="loading" :rows="8" animated />
    <template v-else-if="detail">
      <div class="mongo-schema-summary">
        {{ t('从 {count} 个采样文档推断字段', { count: detail.sampledDocuments }) }}
      </div>
      <el-tabs v-model="activeTab">
        <el-tab-pane :label="t('字段采样 ({count})', { count: detail.fields.length })" name="fields">
          <el-table :data="detail.fields" size="small" stripe>
            <el-table-column prop="path" :label="t('字段路径')" min-width="180" />
            <el-table-column :label="t('类型 / 次数 / 占比')" min-width="250">
              <template #default="{ row }">
                <div class="mongo-schema-type-list">
                  <el-tag v-for="stat in row.types" :key="stat.type" size="small" effect="plain">
                    {{ stat.type }} · {{ stat.count }} · {{ percentage(stat.percentage) }}
                  </el-tag>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="t('带入查询')" width="145" fixed="right">
              <template #default="{ row }">
                <el-button size="small" text type="primary" @click="emit('useField', row.path, 'filter')">
                  {{ t('筛选') }}
                </el-button>
                <el-button size="small" text @click="emit('useField', row.path, 'sort')">
                  {{ t('排序') }}
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!detail.fields.length" :description="t('采样文档中没有字段')" />
        </el-tab-pane>
        <el-tab-pane :label="t('索引 ({count})', { count: indexCount })" name="indexes">
          <el-table :data="detail.indexes" size="small" stripe>
            <el-table-column prop="name" :label="t('索引名')" min-width="150" />
            <el-table-column :label="t('索引键')" min-width="180">
              <template #default="{ row }">
                <div v-for="key in row.keys" :key="key.field" class="mongo-index-key">
                  <code>{{ key.field }}</code>
                  <el-tag size="small" effect="plain">{{ key.direction }}</el-tag>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="t('属性')" min-width="140">
              <template #default="{ row }">
                <div class="mongo-index-flags">
                  <el-tag v-if="row.unique" size="small" type="warning">{{ t('唯一') }}</el-tag>
                  <el-tag v-if="row.sparse" size="small" effect="plain">{{ t('稀疏') }}</el-tag>
                  <el-tag v-if="row.expireAfterSeconds !== undefined" size="small" type="info">
                    TTL {{ row.expireAfterSeconds }}s
                  </el-tag>
                </div>
                <pre v-if="row.partialFilterExpression" class="mongo-index-partial">{{ formatValue(row.partialFilterExpression) }}</pre>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!detail.indexes.length" :description="t('此集合没有索引')" />
        </el-tab-pane>
      </el-tabs>
    </template>
  </el-drawer>
</template>

<style scoped src="../styles/mongo-collection-inspector.css"></style>
