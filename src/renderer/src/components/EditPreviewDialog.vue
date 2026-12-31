<script setup lang="ts">
import type { MutationPreviewItem } from '../../../shared/edit';
import { useLocale } from '../composables/useLocale';

defineProps<{
  modelValue: boolean;
  items: MutationPreviewItem[];
  updatedCount: number;
  insertedCount: number;
  deletedCount: number;
  loading: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  confirm: [];
}>();

const { t } = useLocale();
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('提交事务')"
    width="760px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <p class="edit-estimate">
      {{ t('影响行数预估：更新 {updates}，新增 {inserts}，删除 {deletes}。', {
        updates: updatedCount,
        inserts: insertedCount,
        deletes: deletedCount,
      }) }}
    </p>
    <div class="mutation-list">
      <article v-for="(item, index) in items" :key="`${index}-${item.kind}`" class="mutation-item">
        <strong>{{ item.summary }}</strong>
        <code>{{ item.sql }}</code>
        <span>{{ t('参数') }}: {{ JSON.stringify(item.params) }}</span>
      </article>
    </div>
    <template #footer>
      <el-button :disabled="loading" @click="emit('update:modelValue', false)">{{ t('取消') }}</el-button>
      <el-button type="primary" :loading="loading" @click="emit('confirm')">{{ t('确认提交') }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.edit-estimate {
  margin: 0 0 12px;
  color: var(--el-text-color-secondary);
}
.mutation-list {
  display: grid;
  max-height: 52vh;
  gap: 10px;
  overflow: auto;
}
.mutation-item {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-fill-color-light);
}
.mutation-item code,
.mutation-item span {
  overflow-wrap: anywhere;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.mutation-item span {
  color: var(--el-text-color-secondary);
}
</style>
