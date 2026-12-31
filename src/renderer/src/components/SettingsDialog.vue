<script setup lang="ts">
import { Setting } from '@element-plus/icons-vue';
import { setAppTheme, useAppSettings, type AppTheme } from '../composables/useAppSettings';
import { useLocale } from '../composables/useLocale';

defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
const settings = useAppSettings();
const { t } = useLocale();

function handleThemeChange(value: unknown) {
  if (value === 'light' || value === 'dark' || value === 'system') {
    void setAppTheme(value);
  }
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    class="settings-dialog"
    modal-class="settings-dialog-overlay"
    :title="t('系统设置')"
    top="10vh"
    width="560px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="settings-intro">
      <el-icon><Setting /></el-icon>
      <span>{{ t('这些设置仅保存在本机。') }}</span>
    </div>

    <section class="settings-group">
      <h3>{{ t('外观') }}</h3>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('主题') }}</strong>
        </div>
        <el-segmented :model-value="settings.theme" :options="[
          { label: t('浅色'), value: 'light' },
          { label: t('深色'), value: 'dark' },
          { label: t('跟随系统'), value: 'system' },
        ]" @change="handleThemeChange" />
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('右键菜单样式') }}</strong>
          <span>{{ t('右键菜单会跟随应用的明暗主题自动切换。') }}</span>
        </div>
        <el-select v-model="settings.contextMenuTheme" class="setting-control">
          <el-option label="Default" value="default" />
          <el-option label="Flat" value="flat" />
          <el-option label="Windows 10" value="win10" />
          <el-option label="macOS" value="mac" />
        </el-select>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('语言') }}</strong>
        </div>
        <el-select v-model="settings.locale" class="setting-control">
          <el-option label="简体中文" value="zh-CN" />
          <el-option label="English" value="en-US" />
          <el-option label="日本語" value="ja-JP" />
          <el-option label="한국어" value="ko-KR" />
          <el-option label="العربية" value="ar" />
        </el-select>
      </div>
    </section>

    <section class="settings-group">
      <h3>{{ t('编辑器') }}</h3>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('编辑器字体') }}</strong>
        </div>
        <el-select v-model="settings.editorFontFamily" class="setting-control">
          <el-option :label="t('等宽字体')" value="monospace" />
          <el-option :label="t('系统字体')" value="system" />
        </el-select>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('编辑器字号') }}</strong>
        </div>
        <el-select v-model="settings.editorFontSize" class="setting-control">
          <el-option v-for="size in [12, 13, 14, 15, 16]" :key="size" :label="`${size}px`" :value="size" />
        </el-select>
      </div>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('运行查询') }}</strong>
        </div>
        <el-select v-model="settings.runShortcut" class="setting-control">
          <el-option :label="t('Ctrl/Cmd + Enter')" value="mod-enter" />
          <el-option :label="t('Ctrl/Cmd + Shift + Enter')" value="mod-shift-enter" />
        </el-select>
      </div>
    </section>

    <section class="settings-group">
      <h3>{{ t('查询') }}</h3>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('默认每页行数') }}</strong>
        </div>
        <el-select v-model="settings.queryPageSize" class="setting-control">
          <el-option v-for="size in [50, 100, 250, 500]" :key="size" :label="String(size)" :value="size" />
        </el-select>
      </div>
    </section>

    <section class="settings-group">
      <h3>{{ t('工作区') }}</h3>
      <div class="setting-row">
        <div class="setting-copy">
          <strong>{{ t('自动保存工作区') }}</strong>
          <span>{{ t('工作区修改后自动保存标签页、SQL 和分页设置。') }}</span>
        </div>
        <el-switch v-model="settings.workspaceAutosave" />
      </div>
    </section>

    <template #footer>
      <el-button type="primary" @click="emit('update:modelValue', false)">{{ t('完成') }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped src="../styles/settings-dialog.css"></style>
