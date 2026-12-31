<script setup lang="ts">
import { Link, Search, Setting } from '@element-plus/icons-vue';
import { computed, ref, watch } from 'vue';
import type { UpdateConnectionOrganizationRequest } from '../../../shared/database';
import { getDatabaseEngineName, type DatabaseEngine } from '../../../shared/driver';
import type { ConnectedSession } from '../types/workspace';
import { useLocale } from '../composables/useLocale';
import DatabaseEngineIcon from './DatabaseEngineIcon.vue';

const props = defineProps<{
  connections: ConnectedSession[];
  activeConnectionId: string;
  connecting: boolean;
}>();

const emit = defineEmits<{
  select: [connectionId: string];
  connect: [connectionId: string];
  updateOrganization: [request: UpdateConnectionOrganizationRequest];
}>();

const { t } = useLocale();
const visible = ref(false);
const keyword = ref('');
const engineFilter = ref<DatabaseEngine | 'all'>('all');
const listMode = ref<'groups' | 'recent'>('groups');
const editing = ref<ConnectedSession | null>(null);
const organizationVisible = ref(false);
const groupDraft = ref('');
const tagsDraft = ref('');

const activeConnection = computed(() =>
  props.connections.find((connection) => connection.profileId === props.activeConnectionId),
);

const engineOptions = computed(() => {
  const engines = new Set(props.connections.map((connection) => connection.dialect));
  return [...engines].sort((a, b) => getDatabaseEngineName(a).localeCompare(getDatabaseEngineName(b)));
});

const filteredConnections = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase();
  return props.connections.filter((connection) => {
    if (engineFilter.value !== 'all' && connection.dialect !== engineFilter.value) return false;
    if (!query) return true;
    return [
      connection.name,
      getDatabaseEngineName(connection.dialect),
      connection.groupName || t('未分组'),
      ...connection.tags,
    ].some((value) => value.toLocaleLowerCase().includes(query));
  });
});

const connectionGroups = computed(() => {
  if (listMode.value === 'recent') {
    return [{
      name: t('最近使用'),
      connections: [...filteredConnections.value].sort(
        (a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.name.localeCompare(b.name),
      ),
    }];
  }

  const grouped = new Map<string, ConnectedSession[]>();
  for (const connection of filteredConnections.value) {
    const name = connection.groupName.trim() || t('未分组');
    const group = grouped.get(name) ?? [];
    group.push(connection);
    grouped.set(name, group);
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, connections]) => ({
      name,
      connections: connections.sort(
        (a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.name.localeCompare(b.name),
      ),
    }));
});

watch(organizationVisible, (isVisible) => {
  if (isVisible || !editing.value) return;
  editing.value = null;
});

function openOrganizationEditor(connection: ConnectedSession): void {
  editing.value = connection;
  groupDraft.value = connection.groupName;
  tagsDraft.value = connection.tags.join(', ');
  organizationVisible.value = true;
}

function saveOrganization(): void {
  if (!editing.value) return;
  const tags = [...new Set(tagsDraft.value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))];
  emit('updateOrganization', {
    connectionId: editing.value.profileId,
    groupName: groupDraft.value.trim(),
    tags,
  });
  organizationVisible.value = false;
}

function selectConnection(connectionId: string): void {
  emit('select', connectionId);
  visible.value = false;
}
</script>

<template>
  <el-popover
    v-model:visible="visible"
    placement="bottom-start"
    :width="370"
    trigger="click"
    popper-class="connection-browser-popper"
  >
    <template #reference>
      <button class="connection-browser-trigger" type="button" :title="t('选择连接')">
        <DatabaseEngineIcon
          :engine="activeConnection?.dialect ?? 'sqlite'"
          :size="20"
        />
        <span class="connection-browser-current">
          <strong>{{ activeConnection?.name ?? t('未连接') }}</strong>
          <small>{{ activeConnection ? getDatabaseEngineName(activeConnection.dialect) : '' }}</small>
        </span>
        <span class="connection-browser-caret">⌄</span>
      </button>
    </template>

    <div class="connection-browser">
      <el-input
        v-model="keyword"
        :placeholder="t('搜索连接、分组或标签')"
        :prefix-icon="Search"
        clearable
        size="small"
      />
      <div class="connection-browser-filters">
        <el-select v-model="engineFilter" size="small" :placeholder="t('所有数据库类型')">
          <el-option :label="t('所有数据库类型')" value="all" />
          <el-option
            v-for="engine in engineOptions"
            :key="engine"
            :label="getDatabaseEngineName(engine)"
            :value="engine"
          >
            <span class="connection-filter-option">
              <DatabaseEngineIcon :engine="engine" :size="17" />
              {{ getDatabaseEngineName(engine) }}
            </span>
          </el-option>
        </el-select>
        <el-radio-group v-model="listMode" size="small">
          <el-radio-button value="groups">{{ t('分组') }}</el-radio-button>
          <el-radio-button value="recent">{{ t('最近使用') }}</el-radio-button>
        </el-radio-group>
      </div>

      <el-scrollbar class="connection-browser-list">
        <section v-for="group in connectionGroups" :key="group.name" class="connection-group">
          <h4>{{ group.name }} <span>{{ group.connections.length }}</span></h4>
          <div
            v-for="connection in group.connections"
            :key="connection.profileId"
            class="connection-browser-row"
            :class="{ 'is-active': connection.profileId === activeConnectionId }"
            role="button"
            tabindex="0"
            :aria-current="connection.profileId === activeConnectionId ? 'true' : undefined"
            @click="selectConnection(connection.profileId)"
            @keydown.enter.stop="selectConnection(connection.profileId)"
            @keydown.space.prevent.stop="selectConnection(connection.profileId)"
          >
            <DatabaseEngineIcon :engine="connection.dialect" :size="20" />
            <span class="connection-row-main">
              <strong>{{ connection.name }}</strong>
              <span class="connection-row-meta">
                {{ getDatabaseEngineName(connection.dialect) }}
                <template v-if="connection.tags.length">
                  · {{ connection.tags.join(', ') }}
                </template>
              </span>
            </span>
            <el-button
              v-if="!connection.connected"
              :icon="Link"
              circle
              text
              size="small"
              :loading="connecting && connection.profileId === activeConnectionId"
              :disabled="connecting"
              :title="t('连接')"
              @click.stop="emit('connect', connection.profileId)"
            />
            <el-button
              :icon="Setting"
              circle
              text
              size="small"
              :title="t('编辑分组和标签')"
              @click.stop="openOrganizationEditor(connection)"
            />
          </div>
          <el-empty
            v-if="group.connections.length === 0"
            :description="t('没有匹配的连接')"
            :image-size="40"
          />
        </section>
        <el-empty
          v-if="connectionGroups.length === 0"
          :description="t('没有匹配的连接')"
          :image-size="48"
        />
      </el-scrollbar>
    </div>
  </el-popover>

  <el-dialog
    v-model="organizationVisible"
    :title="t('编辑分组和标签')"
    width="420px"
    append-to-body
  >
    <el-form label-position="top">
      <el-form-item :label="t('分组名称')">
        <el-input v-model="groupDraft" :placeholder="t('留空则放入未分组')" maxlength="80" />
      </el-form-item>
      <el-form-item :label="t('标签（逗号分隔）')">
        <el-input
          v-model="tagsDraft"
          :placeholder="t('例如：开发、生产、只读')"
          maxlength="660"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="organizationVisible = false">{{ t('取消') }}</el-button>
      <el-button type="primary" @click="saveOrganization">{{ t('保存') }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped src="../styles/connection-browser.css"></style>
