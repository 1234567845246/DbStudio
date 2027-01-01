//新建/编辑 SQLite（及后续扩展库）连接、db:test 连通性测试、保存连接。
<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import type { ConnectionProfile } from '../../../shared/database';
import type { DatabaseEngine } from '../../../shared/driver';
import { getDatabaseEngineName } from '../../../shared/driver';
import { useLocale } from '../composables/useLocale';
import DatabaseEngineIcon from './DatabaseEngineIcon.vue';

const { t } = useLocale();

type ConnectionDialogDialect = 'sqlite' | 'mongodb' | 'redis';

const engineOptions: Array<{ value: DatabaseEngine; enabled: boolean }> = [
  { value: 'sqlite', enabled: true },
  { value: 'mongodb', enabled: true },
  { value: 'mysql', enabled: false },
  { value: 'sqlserver', enabled: false },
  { value: 'redis', enabled: true },
];

interface ConnectionDraft {
  id: string;
  name: string;
  dialect: ConnectionDialogDialect;
  databasePath: string;
  mongoUri: string;
  mongoDatabase: string;
  redisHost: string;
  redisPort: number;
  redisDatabase: number;
  redisTls: boolean;
  username: string;
  password: string;
  readOnly: boolean;
}

const props = defineProps<{
  modelValue: boolean;
  initialProfile?: ConnectionProfile | null;
  saving?: boolean;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [profile: ConnectionProfile];
}>();

const testing = ref(false);
const selectingFile = ref(false);
const validatingSave = ref(false);
const form = reactive<ConnectionDraft>({
  id: 'local-sqlite',
  name: 'Local SQLite',
  dialect: 'sqlite',
  databasePath: './dev.sqlite',
  mongoUri: 'mongodb://127.0.0.1:27017',
  mongoDatabase: 'test',
  redisHost: '127.0.0.1',
  redisPort: 6379,
  redisDatabase: 0,
  redisTls: false,
  username: '',
  password: '',
  readOnly: false,
});
const isMongo = computed(() => form.dialect === 'mongodb');
const isRedis = computed(() => form.dialect === 'redis');
const selectedEngineName = computed(() => getDatabaseEngineName(form.dialect));

function toConnectionProfile(): ConnectionProfile {
  if (form.dialect === 'mongodb') {
    return {
      id: form.id,
      name: form.name.trim(),
      dialect: 'mongodb',
      config: { uri: form.mongoUri.trim(), database: form.mongoDatabase.trim() },
      ...(form.username ? { username: form.username } : {}),
      ...(form.password ? { password: form.password } : {}),
      readOnly: form.readOnly,
      persist: true,
    };
  }
  if (form.dialect === 'redis') {
    return {
      id: form.id,
      name: form.name.trim(),
      dialect: 'redis',
      config: {
        host: form.redisHost.trim(),
        port: form.redisPort,
        database: form.redisDatabase,
        tls: form.redisTls,
      },
      ...(form.username ? { username: form.username } : {}),
      ...(form.password ? { password: form.password } : {}),
      readOnly: form.readOnly,
      persist: true,
    };
  }
  return {
    id: form.id,
    name: form.name.trim(),
    dialect: 'sqlite',
    config: { databasePath: form.databasePath.trim() },
    readOnly: form.readOnly,
    persist: true,
  };
}

function setDraft(profile: ConnectionProfile): void {
  if (profile.dialect === 'mongodb') {
    Object.assign(form, {
      id: profile.id,
      name: profile.name,
      dialect: 'mongodb',
      mongoUri: profile.config.uri,
      mongoDatabase: profile.config.database,
      username: profile.username ?? '',
      password: profile.password ?? '',
      readOnly: profile.readOnly ?? false,
    });
    return;
  }
  if (profile.dialect === 'redis') {
    Object.assign(form, {
      id: profile.id,
      name: profile.name,
      dialect: 'redis',
      redisHost: profile.config.host,
      redisPort: profile.config.port,
      redisDatabase: profile.config.database,
      redisTls: profile.config.tls,
      username: profile.username ?? '',
      password: profile.password ?? '',
      readOnly: profile.readOnly ?? false,
    });
    return;
  }
  if (profile.dialect === 'sqlite') {
    Object.assign(form, {
      id: profile.id,
      name: profile.name,
      dialect: 'sqlite',
      databasePath: profile.config.databasePath,
      username: '',
      password: '',
      readOnly: profile.readOnly ?? false,
    });
  }
}

watch(
  () => form.dialect,
  (dialect, previous) => {
    if (form.name === 'New SQLite' || form.name === 'New MongoDB' || form.name === 'New Redis') {
      form.name = dialect === 'mongodb' ? 'New MongoDB' : dialect === 'redis' ? 'New Redis' : 'New SQLite';
    }
    if (dialect === 'mongodb' && previous !== 'mongodb') {
      form.mongoUri = form.mongoUri || 'mongodb://127.0.0.1:27017';
      form.mongoDatabase = form.mongoDatabase || 'test';
    } else if (dialect === 'sqlite' && previous !== 'sqlite') {
      form.password = '';
    }
  },
);

watch(
  () => props.initialProfile,
  (val) => {
    if (!val) return;
    setDraft(val);
  },
  { immediate: true },
);

async function validateDatabaseFile(): Promise<boolean> {
  const filePath = form.databasePath.trim();
  if (form.dialect !== 'sqlite' || filePath === ':memory:') return true;

  try {
    const res = await window.dbApi.validateDatabasePath(filePath);
    if (!res.ok) {
      ElMessage.error(t('校验数据库路径失败：{message}', { message: res.error.message }));
      return false;
    }
    if (!res.data.exists) {
      ElMessage.warning(t('数据库文件不存在：{path}', { path: res.data.resolvedPath }));
      return false;
    }
    if (!res.data.isFile) {
      ElMessage.warning(t('所选路径不是文件：{path}', { path: res.data.resolvedPath }));
      return false;
    }
    return true;
  } catch (error) {
    ElMessage.error(t('校验数据库路径失败：{message}', {
      message: error instanceof Error ? error.message : String(error),
    }));
    return false;
  }
}

async function handlePickDatabaseFile() {
  selectingFile.value = true;
  try {
    const res = await window.dbApi.pickDatabaseFile();
    if (!res.ok) {
      ElMessage.error(t('选择数据库文件失败：{message}', { message: res.error.message }));
      return;
    }
    if (res.data.filePath) {
      form.databasePath = res.data.filePath;
      if (!form.name.trim()) {
        form.name = res.data.filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? '';
      }
    }
  } catch (error) {
    ElMessage.error(t('选择数据库文件失败：{message}', {
      message: error instanceof Error ? error.message : String(error),
    }));
  } finally {
    selectingFile.value = false;
  }
}

async function handleTest() {
  testing.value = true;
  try {
    if (!(await validateDatabaseFile())) return;
    const res = await window.dbApi.testConnection(toConnectionProfile());
    if (res.ok && res.data.ok) {
      ElMessage.success(t('连接可用（{version}，{latency}ms）', {
        version: res.data.serverVersion ?? form.dialect,
        latency: res.data.latencyMs,
      }));
    } else {
      ElMessage.error(res.ok ? t('测试未通过') : res.error.message);
    }
  } finally {
    testing.value = false;
  }
}

async function handleSave() {
  const requiredValue = form.dialect === 'sqlite'
    ? form.databasePath
    : form.dialect === 'mongodb'
      ? form.mongoDatabase
      : form.redisHost;
  if (!form.name.trim() || !requiredValue.trim()) {
    ElMessage.warning(t('请填写连接名称与数据库路径'));
    return;
  }
  validatingSave.value = true;
  try {
    if (!(await validateDatabaseFile())) return;
    emit('saved', toConnectionProfile());
  } finally {
    validatingSave.value = false;
  }
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('数据库连接配置')"
    width="480px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-form label-width="96px">
      <el-form-item :label="t('连接名称')">
        <el-input v-model="form.name" :disabled="saving || validatingSave || testing || selectingFile" :placeholder="t('例如：本地业务库')" />
      </el-form-item>
      <el-form-item :label="t('驱动类型')">
        <el-select v-model="form.dialect" :disabled="saving || validatingSave || testing || selectingFile" style="width: 100%">
          <el-option
            v-for="engine in engineOptions"
            :key="engine.value"
            :label="getDatabaseEngineName(engine.value)"
            :value="engine.value"
            :disabled="!engine.enabled"
          >
            <div class="engine-option">
              <DatabaseEngineIcon :engine="engine.value" :size="19" />
              <span>{{ getDatabaseEngineName(engine.value) }}</span>
            </div>
          </el-option>
        </el-select>
        <div class="selected-engine">
          <DatabaseEngineIcon :engine="form.dialect" :size="18" />
          <span>{{ selectedEngineName }}</span>
        </div>
      </el-form-item>
      <template v-if="isMongo">
        <el-form-item :label="t('MongoDB 地址')">
          <el-input
            v-model="form.mongoUri"
            :disabled="saving || validatingSave || testing"
            placeholder="mongodb://127.0.0.1:27017"
          />
        </el-form-item>
        <el-form-item :label="t('数据库名')">
          <el-input v-model="form.mongoDatabase" :disabled="saving || validatingSave || testing" placeholder="test" />
        </el-form-item>
        <el-form-item :label="t('用户名')">
          <el-input v-model="form.username" :disabled="saving || validatingSave || testing" autocomplete="off" />
        </el-form-item>
        <el-form-item :label="t('密码')">
          <el-input
            v-model="form.password"
            type="password"
            show-password
            :disabled="saving || validatingSave || testing"
            autocomplete="new-password"
          />
        </el-form-item>
      </template>
      <template v-else-if="isRedis">
        <el-form-item :label="t('Redis 主机')">
          <el-input v-model="form.redisHost" :disabled="saving || validatingSave || testing" placeholder="127.0.0.1" />
        </el-form-item>
        <el-form-item :label="t('端口')">
          <el-input-number v-model="form.redisPort" :min="1" :max="65535" :disabled="saving || validatingSave || testing" style="width: 100%" />
        </el-form-item>
        <el-form-item :label="t('数据库编号')">
          <el-input-number v-model="form.redisDatabase" :min="0" :max="15" :disabled="saving || validatingSave || testing" style="width: 100%" />
        </el-form-item>
        <el-form-item :label="t('TLS')">
          <el-switch v-model="form.redisTls" :disabled="saving || validatingSave || testing" />
        </el-form-item>
        <el-form-item :label="t('用户名')">
          <el-input v-model="form.username" :disabled="saving || validatingSave || testing" autocomplete="off" />
        </el-form-item>
        <el-form-item :label="t('密码')">
          <el-input v-model="form.password" type="password" show-password :disabled="saving || validatingSave || testing" autocomplete="new-password" />
        </el-form-item>
      </template>
      <el-form-item v-else-if="form.dialect === 'sqlite'" :label="t('数据库文件')" class="database-path-item">
        <div class="database-file-picker">
          <el-input
            v-model="form.databasePath"
            :disabled="saving || validatingSave || testing || selectingFile"
            :placeholder="t('选择已存在的 SQLite 文件或 :memory:')"
          />
          <el-button :loading="selectingFile" :disabled="saving || validatingSave || testing" @click="handlePickDatabaseFile">
            {{ t('浏览') }}
          </el-button>
        </div>
      </el-form-item>
      <el-form-item :label="t('只读模式')">
        <el-switch v-model="form.readOnly" :disabled="saving || validatingSave || testing || selectingFile" />
      </el-form-item>
    </el-form>

    <template #footer>
      <el-button :loading="testing" :disabled="saving || validatingSave || selectingFile" @click="handleTest">{{ t('测试连接') }}</el-button>
      <el-button :disabled="saving || validatingSave || testing || selectingFile" @click="emit('update:modelValue', false)">{{ t('取消') }}</el-button>
      <el-button type="primary" :loading="saving || validatingSave" :disabled="testing || selectingFile" @click="handleSave">
        {{ saving ? t('正在连接...') : t('保存并连接') }}
      </el-button>
    </template>

  </el-dialog>
</template>

<style scoped src="../styles/connection-dialog.css"></style>