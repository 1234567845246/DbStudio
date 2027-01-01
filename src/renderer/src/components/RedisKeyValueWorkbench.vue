<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type {
  RedisDelKeyRequest,
  RedisKeyDetail,
  RedisSaveValueRequest,
  RedisScanRequest,
  RedisSetTtlRequest,
  RedisValueType,
} from '../../../shared/driver';
import { useLocale } from '../composables/useLocale';
import RedisKeyInspector from './RedisKeyInspector.vue';

const props = defineProps<{
  connectionId: string;
  defaultDbIndex: number;
  readOnly: boolean;
}>();

const { t } = useLocale();
const dbIndex = ref(props.defaultDbIndex);
const match = ref('*');
const cursor = ref(0);
const scanned = ref(false);
const keys = ref<Array<{ key: string; type: RedisValueType; ttl: number }>>([]);
const selectedKey = ref('');
const detail = ref<RedisKeyDetail | null>(null);
const loading = ref(false);
const detailLoading = ref(false);
const saving = ref(false);
const ttlUpdating = ref(false);
const deleting = ref(false);
const creating = ref(false);
const newKey = ref('');
const newKeyType = ref<'string' | 'hash' | 'list' | 'set' | 'zset'>('string');
const scanGeneration = ref(0);
const detailGeneration = ref(0);
const operationGeneration = ref(0);
const activeScanId = ref<string | null>(null);
const hasMore = computed(() => cursor.value !== 0);

function resetDatabase(index: number): void {
  scanGeneration.value += 1;
  detailGeneration.value += 1;
  operationGeneration.value += 1;
  if (activeScanId.value) void cancelQuery(activeScanId.value);
  activeScanId.value = null;
  loading.value = false;
  detailLoading.value = false;
  saving.value = false;
  ttlUpdating.value = false;
  deleting.value = false;
  dbIndex.value = index;
  cursor.value = 0;
  scanned.value = false;
  keys.value = [];
  selectedKey.value = '';
  detail.value = null;
  creating.value = false;
  newKey.value = '';
}

watch(
  () => props.connectionId,
  () => resetDatabase(props.defaultDbIndex),
);
watch(
  () => props.defaultDbIndex,
  (index) => resetDatabase(index),
);
watch(dbIndex, (index, previous) => {
  if (index !== previous) resetDatabase(index);
});
onBeforeUnmount(() => {
  operationGeneration.value += 1;
  if (activeScanId.value) void cancelQuery(activeScanId.value);
});

async function cancelQuery(queryId: string): Promise<void> {
  try {
    const response = await window.dbApi.cancel(queryId);
    if (!response.ok) ElMessage.error(response.error.message);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  }
}

async function scan(reset = false): Promise<void> {
  if (loading.value) return;
  if (reset) {
    cursor.value = 0;
    scanned.value = false;
    keys.value = [];
    selectedKey.value = '';
    detail.value = null;
    detailGeneration.value += 1;
    detailLoading.value = false;
    creating.value = false;
  }
  const generation = ++scanGeneration.value;
  const queryId = crypto.randomUUID();
  activeScanId.value = queryId;
  loading.value = true;
  const request: RedisScanRequest = {
    connectionId: props.connectionId,
    queryId,
    dbIndex: dbIndex.value,
    cursor: cursor.value,
    match: match.value.trim() || '*',
    count: 100,
  };
  try {
    const response = await window.dbApi.redisScan(request);
    if (generation !== scanGeneration.value || activeScanId.value !== queryId) return;
    if (!response.ok) {
      if (response.error.code !== 'QUERY_CANCELLED') ElMessage.error(response.error.message);
      return;
    }
    cursor.value = response.data.cursor;
    scanned.value = true;
    const existing = new Set(keys.value.map((item) => item.key));
    keys.value = [
      ...keys.value,
      ...response.data.keys.filter((item) => !existing.has(item.key)),
    ];
  } catch (error) {
    if (generation === scanGeneration.value) {
      ElMessage.error(error instanceof Error ? error.message : String(error));
    }
  } finally {
    if (activeScanId.value === queryId) {
      activeScanId.value = null;
      loading.value = false;
    }
  }
}

async function loadDetail(key: string, clear = true): Promise<void> {
  const generation = ++detailGeneration.value;
  if (clear) detail.value = null;
  detailLoading.value = true;
  try {
    const response = await window.dbApi.redisKeyDetail({
      connectionId: props.connectionId,
      dbIndex: dbIndex.value,
      key,
    });
    if (generation !== detailGeneration.value || selectedKey.value !== key) return;
    if (!response.ok) {
      ElMessage.error(response.error.message);
      return;
    }
    detail.value = response.data;
  } catch (error) {
    if (generation === detailGeneration.value) {
      ElMessage.error(error instanceof Error ? error.message : String(error));
    }
  } finally {
    if (generation === detailGeneration.value) detailLoading.value = false;
  }
}

async function selectKey(key: string): Promise<void> {
  creating.value = false;
  selectedKey.value = key;
  await loadDetail(key);
}

function beginCreate(): void {
  if (props.readOnly) return;
  creating.value = true;
  newKey.value = '';
  selectedKey.value = '';
  detailGeneration.value += 1;
  detailLoading.value = false;
  const emptyDetail: RedisKeyDetail = newKeyType.value === 'string'
    ? { key: '', type: 'string', ttl: -1, value: { kind: 'string', text: '', bytes: 0 } }
    : newKeyType.value === 'hash'
      ? { key: '', type: 'hash', ttl: -1, value: { kind: 'hash', entries: {} } }
      : newKeyType.value === 'list'
        ? { key: '', type: 'list', ttl: -1, value: { kind: 'list', items: [], total: 0 } }
        : newKeyType.value === 'set'
          ? { key: '', type: 'set', ttl: -1, value: { kind: 'set', members: [], total: 0 } }
          : { key: '', type: 'zset', ttl: -1, value: { kind: 'zset', items: [], total: 0 } };
  detail.value = emptyDetail;
}

async function refreshDetail(): Promise<void> {
  if (!selectedKey.value || creating.value) {
    await scan(true);
    return;
  }
  await loadDetail(selectedKey.value, false);
}

async function saveValue(request: RedisSaveValueRequest): Promise<void> {
  if (props.readOnly || saving.value) return;
  const generation = operationGeneration.value;
  saving.value = true;
  try {
    const response = await window.dbApi.redisSaveValue(request);
    if (!response.ok) {
      ElMessage.error(response.error.message);
      return;
    }
    ElMessage.success(t('Redis Key 已保存'));
    if (generation !== operationGeneration.value) return;
    creating.value = false;
    await scan(true);
    selectedKey.value = request.key;
    await loadDetail(request.key);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  } finally {
    if (generation === operationGeneration.value) saving.value = false;
  }
}

async function setTtl(request: RedisSetTtlRequest): Promise<void> {
  if (props.readOnly || ttlUpdating.value) return;
  const generation = operationGeneration.value;
  ttlUpdating.value = true;
  try {
    const response = await window.dbApi.redisSetTtl(request);
    if (!response.ok) {
      ElMessage.error(response.error.message);
      return;
    }
    if (generation !== operationGeneration.value) return;
    const updatedTtl = response.data.ttl;
    if (detail.value?.key === request.key) {
      detail.value.ttl = updatedTtl;
    }
    keys.value = keys.value.map((item) =>
      item.key === request.key ? { ...item, ttl: updatedTtl } : item,
    );
    ElMessage.success(t('TTL 已更新'));
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error));
  } finally {
    if (generation === operationGeneration.value) ttlUpdating.value = false;
  }
}

async function delKey(request: RedisDelKeyRequest): Promise<void> {
  if (props.readOnly || deleting.value) return;
  const generation = operationGeneration.value;
  deleting.value = true;
  try {
    await ElMessageBox.confirm(
      t('确定删除 Redis Key「{key}」吗？', { key: request.key }),
      t('删除 Redis Key'),
      { type: 'warning', confirmButtonText: t('删除'), cancelButtonText: t('取消') },
    );
    const response = await window.dbApi.redisDelKey(request);
    if (!response.ok) {
      ElMessage.error(response.error.message);
      return;
    }
    ElMessage.success(t('Redis Key 已删除'));
    if (generation !== operationGeneration.value) return;
    selectedKey.value = '';
    detail.value = null;
    await scan(true);
  } catch (reason) {
    if (reason !== 'cancel' && reason !== 'close') {
      ElMessage.error(reason instanceof Error ? reason.message : String(reason));
    }
  } finally {
    if (generation === operationGeneration.value) deleting.value = false;
  }
}
</script>

<template>
  <section class="redis-workbench">
    <header class="redis-toolbar glass-panel">
      <div class="redis-db-selector">
        <label>{{ t('数据库编号') }}</label>
        <el-select
          v-model="dbIndex"
          size="small"
          :disabled="loading || saving || ttlUpdating || deleting"
          aria-label="Redis database index"
        >
          <el-option v-for="index in 16" :key="index - 1" :label="`db${index - 1}`" :value="index - 1" />
        </el-select>
      </div>
      <el-input
        v-model="match"
        class="redis-match"
        :placeholder="t('Key 前缀或 MATCH 模式，例如 cache:*')"
        :disabled="saving"
        clearable
        @keyup.enter="scan(true)"
      />
      <el-button type="primary" :loading="loading" :disabled="saving || ttlUpdating || deleting" @click="scan(true)">
        {{ t('扫描 Key') }}
      </el-button>
      <el-button v-if="loading" @click="activeScanId && cancelQuery(activeScanId)">
        {{ t('取消扫描') }}
      </el-button>
      <el-button :disabled="loading || saving || ttlUpdating || deleting || !scanned || !hasMore" @click="scan()">
        {{ t('继续扫描') }}
      </el-button>
      <el-tag v-if="scanned" effect="plain">{{ t('已加载 {count} 个 Key', { count: keys.length }) }}</el-tag>
    </header>

    <div class="redis-browser">
      <aside class="redis-key-list glass-panel">
        <div class="redis-list-header">
          <strong>{{ t('Key 空间') }}</strong>
          <div v-if="!readOnly" class="redis-create-controls">
            <el-select v-model="newKeyType" size="small" :disabled="creating || saving">
              <el-option label="string" value="string" />
              <el-option label="hash" value="hash" />
              <el-option label="list" value="list" />
              <el-option label="set" value="set" />
              <el-option label="zset" value="zset" />
            </el-select>
            <el-button size="small" :disabled="saving" @click="beginCreate">{{ t('新增 Key') }}</el-button>
          </div>
        </div>
        <el-scrollbar class="redis-key-scroll">
          <button
            v-for="item in keys"
            :key="item.key"
            type="button"
            class="redis-key-row"
            :class="{ 'is-selected': selectedKey === item.key }"
            :disabled="saving"
            @click="selectKey(item.key)"
          >
            <span class="redis-key-name">{{ item.key }}</span>
            <span class="redis-key-meta">
              <el-tag size="small" effect="plain">{{ item.type }}</el-tag>
              <span>{{ item.ttl === -1 ? t('永久') : item.ttl === -2 ? t('已过期') : `${item.ttl}s` }}</span>
            </span>
          </button>
          <el-empty v-if="scanned && !keys.length" :description="t('未找到匹配的 Key')" :image-size="64" />
          <el-empty v-if="!scanned" :description="t('输入 MATCH 模式并开始扫描')" :image-size="64" />
        </el-scrollbar>
        <div class="redis-scan-footer">
          <span>{{ cursor === 0 && scanned ? t('当前扫描已完成') : t('SCAN 游标：{cursor}', { cursor }) }}</span>
          <el-button v-if="hasMore" size="small" text :disabled="loading || saving" @click="scan()">
            {{ t('继续扫描') }}
          </el-button>
        </div>
      </aside>

      <RedisKeyInspector
        :connection-id="connectionId"
        :db-index="dbIndex"
        :detail="detail"
        :loading="detailLoading"
        :saving="saving"
        :ttl-updating="ttlUpdating"
        :busy="loading || deleting"
        :read-only="readOnly"
        :creating="creating"
        :new-key="newKey"
        @update:new-key="newKey = $event"
        @refresh="refreshDetail"
        @set-ttl="setTtl"
        @save-value="saveValue"
        @del-key="delKey"
      />
    </div>
  </section>
</template>

<style scoped src="../styles/redis-key-value-workbench.css"></style>
