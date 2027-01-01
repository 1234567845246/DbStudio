<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { computed, ref, watch } from 'vue';
import type {
  RedisDelKeyRequest,
  RedisKeyDetail,
  RedisSaveValueRequest,
  RedisSetTtlRequest,
} from '../../../shared/driver';
import { useLocale } from '../composables/useLocale';

const props = defineProps<{
  connectionId: string;
  dbIndex: number;
  detail: RedisKeyDetail | null;
  loading: boolean;
  saving: boolean;
  ttlUpdating: boolean;
  busy: boolean;
  readOnly: boolean;
  creating?: boolean;
  newKey?: string;
}>();

const emit = defineEmits<{
  refresh: [];
  'set-ttl': [request: RedisSetTtlRequest];
  'save-value': [request: RedisSaveValueRequest];
  'del-key': [request: RedisDelKeyRequest];
  'update:newKey': [value: string];
}>();

const { t } = useLocale();
const ttlDraft = ref(-1);
const stringText = ref('');
const hashEntries = ref<Array<{ field: string; value: string }>>([]);
const listItems = ref<string[]>([]);
const setMembers = ref<string[]>([]);
const zsetItems = ref<Array<{ member: string; score: number }>>([]);

const isValueTruncated = computed(() => {
  const value = props.detail?.value;
  return Boolean(
    (value?.kind === 'list' || value?.kind === 'set' || value?.kind === 'zset') &&
    value.total > 500,
  );
});
const stringBytes = computed(() => new TextEncoder().encode(stringText.value).length);

function resetEditor(detail: RedisKeyDetail | null): void {
  ttlDraft.value = detail?.ttl === -2 ? -1 : detail?.ttl ?? -1;
  stringText.value = detail?.value.kind === 'string' ? detail.value.text : '';
  hashEntries.value = detail?.value.kind === 'hash'
    ? Object.entries(detail.value.entries).map(([field, value]) => ({ field, value }))
    : [];
  listItems.value = detail?.value.kind === 'list' ? [...detail.value.items] : [];
  setMembers.value = detail?.value.kind === 'set' ? [...detail.value.members] : [];
  zsetItems.value = detail?.value.kind === 'zset'
    ? detail.value.items.map((item) => ({ ...item }))
    : [];
}

watch(() => props.detail, resetEditor, { immediate: true });

function saveValue(): void {
  if (!props.detail || props.readOnly || props.detail.value.kind === 'raw') return;
  if (isValueTruncated.value) {
    ElMessage.warning(t('加载项数超过编辑上限，已阻止不完整覆盖。'));
    return;
  }
  const key = props.creating ? props.newKey ?? '' : props.detail.key;
  if (!key) {
    ElMessage.warning(t('Redis Key 不能为空'));
    return;
  }
  const base = {
    connectionId: props.connectionId,
    dbIndex: props.dbIndex,
    key,
    ...(props.creating ? { createOnly: true, ttl: ttlDraft.value } : {}),
  };
  const value = props.detail.value;
  if (value.kind === 'string') {
    emit('save-value', { ...base, kind: 'string', value: stringText.value });
  } else if (value.kind === 'hash') {
    const entries: Record<string, string> = {};
    for (const entry of hashEntries.value) {
      if (!entry.field.trim()) {
        ElMessage.warning(t('Hash 字段名不能为空'));
        return;
      }
      if (Object.prototype.hasOwnProperty.call(entries, entry.field)) {
        ElMessage.warning(t('Hash 字段名不能重复'));
        return;
      }
      entries[entry.field] = entry.value;
    }
    emit('save-value', { ...base, kind: 'hash', entries });
  } else if (value.kind === 'list') {
    emit('save-value', { ...base, kind: 'list', items: [...listItems.value] });
  } else if (value.kind === 'set') {
    if (new Set(setMembers.value).size !== setMembers.value.length) {
      ElMessage.warning(t('Set 成员不能重复'));
      return;
    }
    emit('save-value', { ...base, kind: 'set', members: [...setMembers.value] });
  } else if (value.kind === 'zset') {
    if (zsetItems.value.some((item) => !item.member || !Number.isFinite(item.score))) {
      ElMessage.warning(t('ZSet 成员和分数必须有效'));
      return;
    }
    emit('save-value', {
      ...base,
      kind: 'zset',
      items: zsetItems.value.map((item) => ({ ...item })),
    });
  }
}

function updateTtl(): void {
  if (!props.detail || props.readOnly || props.creating) return;
  const request: RedisSetTtlRequest = ttlDraft.value === -1
    ? {
        connectionId: props.connectionId,
        dbIndex: props.dbIndex,
        key: props.detail.key,
        mode: 'persist',
      }
    : {
        connectionId: props.connectionId,
        dbIndex: props.dbIndex,
        key: props.detail.key,
        mode: 'expire',
        seconds: ttlDraft.value,
      };
  if (
    request.mode === 'expire' &&
    (!Number.isInteger(request.seconds) || request.seconds < 1)
  ) {
    ElMessage.warning(t('TTL 必须为正整数秒数，或选择永不过期。'));
    return;
  }
  emit('set-ttl', request);
}

function removeKey(): void {
  if (!props.detail || props.readOnly || props.creating) return;
  emit('del-key', {
    connectionId: props.connectionId,
    dbIndex: props.dbIndex,
    key: props.detail.key,
  });
}
</script>

<template>
  <main class="redis-inspector glass-panel">
    <header v-if="detail" class="redis-inspector-header">
      <div class="redis-inspector-heading">
        <div class="redis-inspector-key">
          <el-input
            v-if="creating"
            :model-value="newKey"
            :placeholder="t('输入唯一 Key')"
            @update:model-value="emit('update:newKey', $event)"
          />
          <strong v-else>{{ detail.key }}</strong>
          <el-tag size="small" effect="plain">{{ detail.type }}</el-tag>
        </div>
        <span v-if="detail.value.kind === 'string'" class="redis-inspector-meta">
          {{ t('UTF-8 字节数：{bytes}', { bytes: stringBytes }) }}
        </span>
      </div>
      <div class="redis-inspector-actions">
        <div v-if="creating" class="redis-ttl-inline">
          <label>{{ t('TTL 秒') }}</label>
          <el-input-number v-model="ttlDraft" :min="-1" :max="2147483647" :disabled="readOnly" />
        </div>
        <div v-else-if="detail.type !== 'none'" class="redis-ttl-inline">
          <el-tag :type="detail.ttl > 0 ? 'warning' : 'info'" effect="plain">
            {{ detail.ttl === -1 ? t('永久') : detail.ttl === -2 ? t('已过期') : `${detail.ttl}s` }}
          </el-tag>
          <el-input-number
            v-model="ttlDraft"
            :min="-1"
            :max="2147483647"
            :disabled="readOnly || ttlUpdating || saving || busy"
            :aria-label="t('TTL 秒（-1 永不过期）')"
          />
          <el-button
            size="small"
            :loading="ttlUpdating"
            :disabled="readOnly || ttlUpdating || saving || busy"
            @click="updateTtl"
          >
            {{ t('应用 TTL') }}
          </el-button>
        </div>
        <el-button
          v-if="!creating"
          size="small"
          :disabled="loading"
          :loading="loading"
          :title="t('刷新 Key 详情')"
          @click="emit('refresh')"
        >
          {{ t('刷新') }}
        </el-button>
        <el-button
          v-if="detail && !readOnly && !creating"
          size="small"
          type="danger"
          plain
          :disabled="loading || saving || busy"
          @click="removeKey"
        >
          {{ t('删除') }}
        </el-button>
      </div>
    </header>

    <el-skeleton v-if="loading && !detail" :rows="5" animated />
    <el-empty v-else-if="!detail" :description="t('选择一个 Key 查看值')" :image-size="84" />
    <div v-else-if="detail.value.kind === 'raw'" class="redis-inspector-raw-note">
      {{ detail.value.note }}
    </div>
    <section v-else class="redis-value-editor">
      <template v-if="detail.value.kind === 'string'">
        <label>{{ t('字符串值') }}</label>
        <el-input v-model="stringText" type="textarea" :rows="12" :readonly="readOnly" />
      </template>

      <template v-else-if="detail.value.kind === 'hash'">
        <div class="redis-inspector-editor-heading">
          <label>Hash</label>
          <el-button v-if="!readOnly" size="small" @click="hashEntries.push({ field: '', value: '' })">
            {{ t('添加字段') }}
          </el-button>
        </div>
        <div v-for="(entry, index) in hashEntries" :key="index" class="redis-inspector-row">
          <el-input v-model="entry.field" :placeholder="t('字段名')" :readonly="readOnly" />
          <el-input v-model="entry.value" :placeholder="t('字段值')" :readonly="readOnly" />
          <el-button v-if="!readOnly" text type="danger" @click="hashEntries.splice(index, 1)">
            {{ t('移除') }}
          </el-button>
        </div>
      </template>

      <template v-else-if="detail.value.kind === 'list'">
        <div class="redis-inspector-editor-heading">
          <label>List · {{ t('共 {count} 项', { count: detail.value.total }) }}</label>
          <el-button v-if="!readOnly" size="small" @click="listItems.push('')">{{ t('添加元素') }}</el-button>
        </div>
        <div v-for="(item, index) in listItems" :key="index" class="redis-inspector-row">
          <el-input v-model="listItems[index]" :readonly="readOnly" />
          <el-button v-if="!readOnly" text type="danger" @click="listItems.splice(index, 1)">
            {{ t('移除') }}
          </el-button>
        </div>
      </template>

      <template v-else-if="detail.value.kind === 'set'">
        <div class="redis-inspector-editor-heading">
          <label>Set · {{ t('共 {count} 项', { count: detail.value.total }) }}</label>
          <el-button v-if="!readOnly" size="small" @click="setMembers.push('')">{{ t('添加成员') }}</el-button>
        </div>
        <div v-for="(member, index) in setMembers" :key="index" class="redis-inspector-row">
          <el-input v-model="setMembers[index]" :readonly="readOnly" />
          <el-button v-if="!readOnly" text type="danger" @click="setMembers.splice(index, 1)">
            {{ t('移除') }}
          </el-button>
        </div>
      </template>

      <template v-else-if="detail.value.kind === 'zset'">
        <div class="redis-inspector-editor-heading">
          <label>ZSet · {{ t('共 {count} 项', { count: detail.value.total }) }}</label>
          <el-button v-if="!readOnly" size="small" @click="zsetItems.push({ member: '', score: 0 })">
            {{ t('添加成员') }}
          </el-button>
        </div>
        <div v-for="(item, index) in zsetItems" :key="index" class="redis-inspector-row">
          <el-input v-model="item.member" :placeholder="t('成员')" :readonly="readOnly" />
          <el-input-number v-model="item.score" :disabled="readOnly" />
          <el-button v-if="!readOnly" text type="danger" @click="zsetItems.splice(index, 1)">
            {{ t('移除') }}
          </el-button>
        </div>
      </template>

      <el-alert
        v-if="isValueTruncated"
        :title="t('超过当前编辑上限，已阻止保存，以免丢失未加载内容。')"
        type="warning"
        :closable="false"
        show-icon
      />
      <div v-if="!readOnly" class="redis-inspector-footer">
        <el-button type="primary" :loading="saving"         :disabled="saving || loading || busy || isValueTruncated" @click="saveValue">
          {{ t('保存 Key') }}
        </el-button>
      </div>
    </section>
  </main>
</template>

<style scoped src="../styles/redis-key-inspector.css"></style>