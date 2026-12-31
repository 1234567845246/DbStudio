<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import type { MongoFindResult } from '../../../shared/driver';
import { useLocale } from '../composables/useLocale';

const props = defineProps<{
  collection: string;
  result: MongoFindResult | null;
  error: string | null;
  loading: boolean;
  readOnly: boolean;
  page: number;
  pageSize: number;
  filterJson: string;
  projectionJson: string;
  sortJson: string;
}>();

const emit = defineEmits<{
  run: [page: number];
  cancel: [];
  'update:filterJson': [value: string];
  'update:projectionJson': [value: string];
  'update:sortJson': [value: string];
  'update:pageSize': [value: number];
  insert: [documentJson: string];
  update: [idKey: string, updateJson: string];
  delete: [idKey: string];
}>();

const { t } = useLocale();
const viewMode = ref<'cards' | 'raw'>('cards');
const documents = computed(() => props.result?.documents ?? []);

async function addDocument() {
  try {
    const raw = await ElMessageBox.prompt(
      t('输入要插入的 MongoDB JSON 文档'),
      t('新增文档'),
      {
        inputType: 'textarea',
        inputValue: '{\n  \n}',
        confirmButtonText: t('新增'),
        cancelButtonText: t('取消'),
        inputValidator: (value) => {
          try {
            const parsed: unknown = JSON.parse(value);
            return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ||
              t('文档必须是 JSON 对象');
          } catch {
            return t('JSON 格式无效');
          }
        },
      },
    );
    emit('insert', raw);
  } catch (reason) {
    if (reason !== 'cancel' && reason !== 'close') throw reason;
  }
}

async function editDocument(document: { idKey: string; doc: Record<string, unknown> }) {
  const editable = { ...document.doc };
  delete editable._id;
  try {
    const raw = await ElMessageBox.prompt(
      t('编辑文档字段 JSON（_id 不可修改）'),
      t('编辑文档'),
      {
        inputType: 'textarea',
        inputValue: JSON.stringify(editable, null, 2),
        confirmButtonText: t('保存'),
        cancelButtonText: t('取消'),
        inputValidator: (value) => {
          try {
            const parsed: unknown = JSON.parse(value);
            return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ||
              t('文档必须是 JSON 对象');
          } catch {
            return t('JSON 格式无效');
          }
        },
      },
    );
    emit('update', document.idKey, raw);
  } catch (reason) {
    if (reason !== 'cancel' && reason !== 'close') throw reason;
  }
}

async function deleteDocument(idKey: string) {
  try {
    await ElMessageBox.confirm(t('确定删除此 MongoDB 文档吗？'), t('删除文档'), {
      type: 'warning',
      confirmButtonText: t('删除'),
      cancelButtonText: t('取消'),
    });
    emit('delete', idKey);
  } catch (reason) {
    if (reason !== 'cancel' && reason !== 'close') throw reason;
  }
}

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
</script>

<template>
  <section class="mongo-workspace">
    <header class="mongo-toolbar">
      <div class="mongo-collection">
        <strong>{{ collection || t('选择集合') }}</strong>
        <span>{{ t('MongoDB 集合查询') }}</span>
      </div>
      <el-button type="primary" :loading="loading" :disabled="!collection" @click="emit('run', 0)">
        {{ t('运行查询') }}
      </el-button>
      <el-button v-if="loading" @click="emit('cancel')">
        {{ t('取消') }}
      </el-button>
      <el-button
        v-if="!readOnly"
        :disabled="!collection || loading"
        @click="addDocument"
      >
        {{ t('新增文档') }}
      </el-button>
      <el-segmented v-model="viewMode" :options="[
        { label: t('卡片'), value: 'cards' },
        { label: t('原始 JSON'), value: 'raw' },
      ]" />
    </header>

    <div class="mongo-query-options">
      <label>
        <span>Filter</span>
        <el-input
          :model-value="filterJson"
          type="textarea"
          :rows="2"
          resize="vertical"
          :disabled="loading"
          @update:model-value="emit('update:filterJson', $event)"
        />
      </label>
      <label>
        <span>Projection</span>
        <el-input
          :model-value="projectionJson"
          type="textarea"
          :rows="2"
          resize="vertical"
          :disabled="loading"
          @update:model-value="emit('update:projectionJson', $event)"
        />
      </label>
      <label>
        <span>Sort</span>
        <el-input
          :model-value="sortJson"
          type="textarea"
          :rows="2"
          resize="vertical"
          :disabled="loading"
          @update:model-value="emit('update:sortJson', $event)"
        />
      </label>
      <label class="mongo-limit">
        <span>{{ t('每页行数') }}</span>
        <el-input-number
          :model-value="pageSize"
          :min="1"
          :max="500"
          :disabled="loading"
          @update:model-value="(value: number | undefined) => value && emit('update:pageSize', value)"
        />
      </label>
    </div>

    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <div v-else-if="!result && !loading" class="mongo-empty">
      {{ t('选择集合或运行查询以查看文档。') }}
    </div>
    <div v-else class="mongo-result" v-loading="loading">
      <div class="mongo-result-summary">
        {{ t('第 {page} 页 · 每页 {size} 条', { page: page + 1, size: pageSize }) }}
        <span v-if="result">{{ result.documents.length }} {{ t('文档') }} · {{ result.elapsedMs }} ms</span>
      </div>
      <div v-if="viewMode === 'cards'" class="mongo-document-list">
        <article v-for="item in documents" :key="item.idKey" class="mongo-document-card">
          <div class="mongo-document-actions">
            <code>_id: {{ item.idKey }}</code>
            <span />
            <el-button v-if="!readOnly" size="small" text @click="editDocument(item)">
              {{ t('编辑') }}
            </el-button>
            <el-button v-if="!readOnly" size="small" text type="danger" @click="deleteDocument(item.idKey)">
              {{ t('删除') }}
            </el-button>
          </div>
          <div class="mongo-document-content">{{ pretty(item.doc) }}</div>
        </article>
        <el-empty v-if="!documents.length" :description="t('没有匹配的文档')" />
      </div>
      <pre v-else class="mongo-raw-view">{{ pretty(documents.map((item) => item.doc)) }}</pre>

      <footer class="mongo-pagination">
        <el-button size="small" :disabled="page <= 0 || loading" @click="emit('run', page - 1)">
          {{ t('上一页') }}
        </el-button>
        <el-button size="small" :disabled="!result?.hasMore || loading" @click="emit('run', page + 1)">
          {{ t('下一页') }}
        </el-button>
      </footer>
    </div>
  </section>
</template>

<style scoped src="../styles/mongo-document-viewer.css"></style>
