<script setup lang="ts">
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { autocompletion } from '@codemirror/autocomplete';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { SQLite, sql } from '@codemirror/lang-sql';
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, placeholder as cmPlaceholder } from '@codemirror/view';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { formatSql } from '../utils/sqlNormalizer';
import type { TableSchemaDetail } from '../../../shared/database';
import { createSqliteSchemaCompletionSource } from '../utils/sqlSchemaCompletion';
import type { RunShortcut } from '../composables/useAppSettings';

const props = withDefaults(
  defineProps<{
    tabId: string;
    openTabIds?: string[];
    modelValue: string;
    placeholder?: string;
    readOnly?: boolean;
    minHeight?: number;
    fontSize?: number;
    keywordCase?: 'upper' | 'lower';
    runShortcut?: RunShortcut;
    /** 已加载的表结构详情映射（表名 -> TableSchemaDetail） */
    schemaDetails?: Record<string, TableSchemaDetail>;
    /** 当前连接下所有表名（用于未打开抽屉时的表名补全） */
    tableNames?: string[];
  }>(),
  {
    placeholder: '输入 SQL 语句（支持 ? 或 :name / @name 参数）...',
    readOnly: false,
    minHeight: 160,
    fontSize: 13,
    keywordCase: 'upper',
    runShortcut: 'mod-enter',
    openTabIds: () => [],
    schemaDetails: () => ({}),
    tableNames: () => [],
  },
);

const completionCompartment = new Compartment();
const languageCompartment = new Compartment();
const keymapCompartment = new Compartment();
const placeholderCompartment = new Compartment();
const readOnlyCompartment = new Compartment();

function buildCompletionExtension() {
  const source = createSqliteSchemaCompletionSource(() => ({
    tables: props.schemaDetails,
    tableNames: props.tableNames,
  }));

  return autocompletion({
    override: [source],
    activateOnTyping: true,
    maxRenderedOptions: 60,
  });
}

const emit = defineEmits<{
  'update:modelValue': [value: string];
  execute: [];
}>();

const containerRef = ref<HTMLElement | null>(null);
let view: EditorView | null = null;
let activeTabId = props.tabId;
const statesByTabId = new Map<string, EditorState>();

function buildKeymapExtension() {
  const shortcut = props.runShortcut === 'mod-shift-enter' ? 'Mod-Shift-Enter' : 'Mod-Enter';
  return keymap.of([
    {
      key: shortcut,
      run: () => {
        emit('execute');
        return true;
      },
    },
    {
      key: 'Shift-Alt-f',
      run: () => {
        applyFormat();
        return true;
      },
    },
    ...historyKeymap,
    ...defaultKeymap,
  ]);
}

function buildReadOnlyExtension() {
  return [
    EditorState.readOnly.of(props.readOnly),
    EditorView.editable.of(!props.readOnly),
  ];
}

function createEditorState(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      history(),
      syntaxHighlighting(defaultHighlightStyle),
      languageCompartment.of(sql({
        dialect: SQLite,
        upperCaseKeywords: props.keywordCase === 'upper',
      })),
      completionCompartment.of(buildCompletionExtension()),
      placeholderCompartment.of(cmPlaceholder(props.placeholder)),
      readOnlyCompartment.of(buildReadOnlyExtension()),
      keymapCompartment.of(buildKeymapExtension()),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        statesByTabId.set(activeTabId, update.state);
        emit('update:modelValue', update.state.doc.toString());
      }),
      EditorView.theme({
        '&': {
          minHeight: `${props.minHeight}px`,
          fontSize: 'var(--sql-editor-font-size, 13px)',
          border: '1px solid var(--el-border-color)',
          borderRadius: '6px',
          backgroundColor: 'var(--el-fill-color-blank)',
        },
        '.cm-scroller': {
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          lineHeight: '1.55',
        },
        '.cm-gutters': {
          backgroundColor: 'var(--el-fill-color-lighter)',
          borderRight: '1px solid var(--el-border-color-lighter)',
          color: 'var(--el-text-color-secondary)',
        },
      }),
    ],
  });
}

function applyFormat() {
  if (!view || props.readOnly) return;
  const current = view.state.doc.toString();
  const formatted = formatSql(current, props.keywordCase);
  if (formatted === current) return;

  view.dispatch({
    changes: { from: 0, to: current.length, insert: formatted },
  });
}

onMounted(() => {
  if (!containerRef.value) return;

  const state = createEditorState(props.modelValue);
  statesByTabId.set(activeTabId, state);
  view = new EditorView({ state, parent: containerRef.value });
});

watch(
  () => [props.tabId, props.modelValue] as const,
  ([nextTabId, nextDoc]) => {
    if (!view) return;
    if (nextTabId !== activeTabId) {
      if (props.openTabIds.length === 0 || props.openTabIds.includes(activeTabId)) {
        statesByTabId.set(activeTabId, view.state);
      } else {
        statesByTabId.delete(activeTabId);
      }
      let nextState = statesByTabId.get(nextTabId);
      if (!nextState) {
        nextState = createEditorState(nextDoc);
      } else if (nextState.doc.toString() !== nextDoc) {
        nextState = nextState.update({
          changes: { from: 0, to: nextState.doc.length, insert: nextDoc },
          selection: EditorSelection.cursor(nextDoc.length),
        }).state;
      }

      activeTabId = nextTabId;
      statesByTabId.set(nextTabId, nextState);
      view.setState(nextState);
      view.dispatch({
        effects: [
          readOnlyCompartment.reconfigure(buildReadOnlyExtension()),
          completionCompartment.reconfigure(buildCompletionExtension()),
          keymapCompartment.reconfigure(buildKeymapExtension()),
          placeholderCompartment.reconfigure(cmPlaceholder(props.placeholder)),
          languageCompartment.reconfigure(sql({
            dialect: SQLite,
            upperCaseKeywords: props.keywordCase === 'upper',
          })),
        ],
      });
      return;
    }

    const current = view.state.doc.toString();
    if (nextDoc !== current) {
      view.dispatch({
        changes: {
          from: 0,
          to: current.length,
          insert: nextDoc,
        },
        selection: EditorSelection.cursor(nextDoc.length),
      });
    }
  },
  { flush: 'sync' },
);

watch(
  () => [props.schemaDetails, props.tableNames],
  () => {
    if (!view) return;
    view.dispatch({
      effects: completionCompartment.reconfigure(buildCompletionExtension()),
    });
  },
  { deep: false, flush: 'post' },
);

watch(
  () => props.readOnly,
  () => {
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.reconfigure(buildReadOnlyExtension()),
    });
  },
);

watch(
  () => props.runShortcut,
  () => {
    if (!view) return;
    view.dispatch({ effects: keymapCompartment.reconfigure(buildKeymapExtension()) });
  },
);

watch(
  () => props.placeholder,
  (next) => {
    if (!view) return;
    view.dispatch({ effects: placeholderCompartment.reconfigure(cmPlaceholder(next)) });
  },
);

watch(
  () => props.keywordCase,
  (next) => {
    if (!view) return;
    view.dispatch({
      effects: languageCompartment.reconfigure(sql({
        dialect: SQLite,
        upperCaseKeywords: next === 'upper',
      })),
    });
  },
);

watch(
  () => props.openTabIds,
  (tabIds) => {
    const open = new Set(tabIds);
    for (const tabId of statesByTabId.keys()) {
      if (tabId !== activeTabId && !open.has(tabId)) statesByTabId.delete(tabId);
    }
  },
  { deep: true },
);

onBeforeUnmount(() => {
  view?.destroy();
  view = null;
  statesByTabId.clear();
});

defineExpose({ format: applyFormat });
</script>

<template>
  <div
    ref="containerRef"
    class="sql-cm-editor"
    :style="{ '--sql-editor-font-size': `${fontSize}px` }"
  />
</template>