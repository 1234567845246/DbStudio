<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { SqlQueryParams } from '../../../shared/database';
import { useLocale } from '../composables/useLocale';

const props = defineProps<{
  modelValue?: SqlQueryParams;
  sqlText: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [params: SqlQueryParams | undefined];
}>();

const { t } = useLocale();
const expanded = ref(false);
const rawText = ref('');
const parseError = ref('');

const mode = computed(() => {
  if (Array.isArray(props.modelValue)) return t('位置参数');
  if (props.modelValue && typeof props.modelValue === 'object') return t('具名参数');
  return t('无参数');
});

const parameterCount = computed(() => {
  if (Array.isArray(props.modelValue)) return props.modelValue.length;
  if (props.modelValue && typeof props.modelValue === 'object') {
    return Object.keys(props.modelValue).length;
  }
  return 0;
});

function paramsToText(params?: SqlQueryParams): string {
  return params === undefined ? '' : JSON.stringify(params, null, 2);
}

watch(
  () => props.modelValue,
  (params) => {
    rawText.value = paramsToText(params);
    parseError.value = '';
  },
  { immediate: true, deep: true },
);

function isJsonScalar(value: unknown): boolean {
  return value === null || typeof value === 'string' || typeof value === 'number' ||
    typeof value === 'boolean';
}

function getNamedPlaceholders(sql: string): Set<string> {
  const withoutCommentsAndStrings = sql
    .replace(/'(?:''|[^'])*'/g, ' ')
    .replace(/"(?:[^"]|"")*"/g, ' ')
    .replace(/`(?:[^`]|``)*`/g, ' ')
    .replace(/\[(?:[^\]])*\]/g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  const placeholders = new Set<string>();
  const pattern = /(?<!:)([:@$])([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const match of withoutCommentsAndStrings.matchAll(pattern)) {
    placeholders.add(`${match[1]}${match[2]}`);
  }
  return placeholders;
}

const mismatchHints = computed(() => {
  if (!props.modelValue || Array.isArray(props.modelValue)) return [];
  const placeholders = getNamedPlaceholders(props.sqlText);
  if (placeholders.size === 0) return [];

  const supplied = new Set(Object.keys(props.modelValue));
  const hints: string[] = [];
  const extra = [...supplied].filter((key) => !placeholders.has(key));
  const missing = [...placeholders].filter((key) => !supplied.has(key));
  if (extra.length) hints.push(t('多余的键：{keys}', { keys: extra.join(', ') }));
  if (missing.length) hints.push(t('缺少占位符：{keys}', { keys: missing.join(', ') }));
  return hints;
});

function commitRawText() {
  const text = rawText.value.trim();
  if (!text) {
    parseError.value = '';
    emit('update:modelValue', undefined);
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    parseError.value = t('JSON 格式无效');
    return;
  }

  if (Array.isArray(parsed)) {
    if (!parsed.every(isJsonScalar)) {
      parseError.value = t('位置参数仅支持字符串、数字、布尔值或 null');
      return;
    }
    parseError.value = '';
    emit('update:modelValue', parsed as SqlQueryParams);
    return;
  }

  if (!parsed || typeof parsed !== 'object') {
    parseError.value = t('参数必须是 JSON 数组或具名参数对象');
    return;
  }

  const entries = Object.entries(parsed);
  const invalidKey = entries.find(([key]) => !/^[:@$][A-Za-z_][A-Za-z0-9_]*$/.test(key));
  if (invalidKey) {
    parseError.value = t('具名参数键「{key}」必须使用 :name、@name 或 $name 格式', {
      key: invalidKey[0],
    });
    return;
  }
  if (!entries.every(([, value]) => isJsonScalar(value))) {
    parseError.value = t('具名参数值仅支持字符串、数字、布尔值或 null');
    return;
  }

  parseError.value = '';
  emit('update:modelValue', parsed as SqlQueryParams);
}

function handleInput(value: string) {
  rawText.value = value;
  commitRawText();
}
</script>

<template>
  <section class="sql-params-panel" :class="{ 'is-expanded': expanded }">
    <button
      type="button"
      class="params-toggle"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <span class="toggle-label">
        <span class="toggle-chevron">{{ expanded ? '▾' : '▸' }}</span>
        {{ t('SQL 参数') }}
      </span>
      <span class="params-intro">{{ t('数组绑定 ?；对象键使用 :id / @id / $id') }}</span>
      <span class="params-badges">
        <span class="params-count">{{ parameterCount }} {{ t('个') }}</span>
        <span class="params-mode">{{ mode }}</span>
      </span>
    </button>

    <div v-if="expanded" class="params-content">
      <div class="params-guide">
        <div>
          <strong>{{ t('位置参数') }}</strong>
          <span>{{ t('用 JSON 数组按 SQL 中 ? 的出现顺序填写。') }}</span>
          <code>["alice", 18]</code>
          <small>{{ t('SQL 示例：WHERE name = ? AND age &gt; ?') }}</small>
        </div>
        <div>
          <strong>{{ t('具名参数') }}</strong>
          <span>{{ t('对象键必须带前缀，且与 SQL 占位符完全一致。') }}</span>
          <code>{":name": "alice", "@age": 18}</code>
          <small>{{ t('SQL 示例：WHERE name = :name AND age &gt; @age') }}</small>
        </div>
        <p>{{ t('参数值支持字符串、数字、布尔值和 null；占位符检查仅提示，不会自动修改参数键。') }}</p>
      </div>
      <el-input
        :model-value="rawText"
        type="textarea"
        :rows="5"
        resize="vertical"
        spellcheck="false"
        :placeholder='t("位置参数: [\"value\", 42]\n具名参数: {\":id\": 42, \"@active\": true}")'
        @update:model-value="handleInput"
        @blur="commitRawText"
      />
      <p class="params-help">
        {{ t('使用 JSON 数组绑定 ?；使用 JSON 对象绑定 :name、@name 或 $name。') }}
      </p>
      <p v-if="parseError" class="params-message is-error">{{ parseError }}</p>
      <p v-for="hint in mismatchHints" :key="hint" class="params-message is-warning">{{ hint }}</p>
    </div>
  </section>
</template>

<style scoped src="../styles/sql-params-panel.css"></style>
