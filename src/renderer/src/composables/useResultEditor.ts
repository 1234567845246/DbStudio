import { computed, ref } from 'vue';
import type { SqlScalarParam } from '../../../shared/database';
import type { RowMutation } from '../../../shared/edit';

export interface TabEditDraft {
  tableName: string;
  schemaName: string;
  primaryKeys: string[];
  baselineRows: Record<string, Record<string, SqlScalarParam>>;
  rowOrder: string[];
  edits: Record<string, Record<string, SqlScalarParam>>;
  deletes: string[];
  inserts: Array<{ tempId: string; values: Record<string, SqlScalarParam> }>;
}

export function makeEditRowKey(
  row: Record<string, unknown>,
  primaryKeys: string[],
): string | null {
  const values = primaryKeys.map((key) => row[key]);
  if (values.some((value) => value === undefined || value === null)) return null;
  return JSON.stringify(values);
}

function isSqlScalar(value: unknown): value is SqlScalarParam {
  return value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean' ||
    value instanceof Uint8Array;
}

function cloneRow(row: Record<string, unknown>): Record<string, SqlScalarParam> {
  const copy: Record<string, SqlScalarParam> = {};
  for (const [column, value] of Object.entries(row)) {
    if (isSqlScalar(value)) copy[column] = value;
  }
  return copy;
}

export function useResultEditor() {
  const draftsByTabId = ref<Record<string, TabEditDraft>>({});
  const submittingByTabId = ref<Record<string, boolean>>({});

  function initBaseline(
    tabId: string,
    tableName: string,
    schemaName: string,
    primaryKeys: string[],
    rows: Record<string, unknown>[],
  ): boolean {
    const baselineRows: Record<string, Record<string, SqlScalarParam>> = {};
    const rowOrder: string[] = [];
    for (const row of rows) {
      const key = makeEditRowKey(row, primaryKeys);
      if (key === null || baselineRows[key]) return false;
      baselineRows[key] = cloneRow(row);
      rowOrder.push(key);
    }

    draftsByTabId.value = {
      ...draftsByTabId.value,
      [tabId]: {
        tableName,
        schemaName,
        primaryKeys: [...primaryKeys],
        baselineRows,
        rowOrder,
        edits: {},
        deletes: [],
        inserts: [],
      },
    };
    return true;
  }

  function stageCellEdit(
    tabId: string,
    rowKey: string,
    column: string,
    value: SqlScalarParam,
  ) {
    const draft = draftsByTabId.value[tabId];
    const baseline = draft?.baselineRows[rowKey];
    if (!draft || !baseline || draft.deletes.includes(rowKey)) return;

    const rowEdits = { ...(draft.edits[rowKey] ?? {}) };
    if (Object.is(baseline[column], value)) delete rowEdits[column];
    else rowEdits[column] = value;

    const edits = { ...draft.edits };
    if (Object.keys(rowEdits).length) edits[rowKey] = rowEdits;
    else delete edits[rowKey];
    draftsByTabId.value = { ...draftsByTabId.value, [tabId]: { ...draft, edits } };
  }

  function toggleDeleteRow(tabId: string, rowKey: string) {
    const draft = draftsByTabId.value[tabId];
    if (!draft?.baselineRows[rowKey]) return;
    const deletes = draft.deletes.includes(rowKey)
      ? draft.deletes.filter((key) => key !== rowKey)
      : [...draft.deletes, rowKey];
    draftsByTabId.value = { ...draftsByTabId.value, [tabId]: { ...draft, deletes } };
  }

  function addInsertRow(tabId: string, values: Record<string, SqlScalarParam>) {
    const draft = draftsByTabId.value[tabId];
    if (!draft) return;
    draftsByTabId.value = {
      ...draftsByTabId.value,
      [tabId]: {
        ...draft,
        inserts: [...draft.inserts, { tempId: crypto.randomUUID(), values: { ...values } }],
      },
    };
  }

  function buildMutations(tabId: string): RowMutation[] {
    const draft = draftsByTabId.value[tabId];
    if (!draft) return [];
    const mutations: RowMutation[] = [];

    for (const rowKey of draft.deletes) {
      const row = draft.baselineRows[rowKey];
      if (!row) continue;
      const pkValues: Record<string, SqlScalarParam> = {};
      for (const key of draft.primaryKeys) pkValues[key] = row[key];
      mutations.push({ kind: 'delete', pkValues });
    }

    for (const [rowKey, changes] of Object.entries(draft.edits)) {
      if (draft.deletes.includes(rowKey)) continue;
      const row = draft.baselineRows[rowKey];
      if (!row) continue;
      const pkValues: Record<string, SqlScalarParam> = {};
      for (const key of draft.primaryKeys) pkValues[key] = row[key];
      mutations.push({ kind: 'update', pkValues, changes });
    }

    for (const insert of draft.inserts) {
      mutations.push({ kind: 'insert', ...insert });
    }
    return mutations;
  }

  const dirtyCountByTabId = computed(() => {
    const counts: Record<string, number> = {};
    for (const [tabId, draft] of Object.entries(draftsByTabId.value)) {
      counts[tabId] =
        new Set([...Object.keys(draft.edits), ...draft.deletes]).size + draft.inserts.length;
    }
    return counts;
  });

  function clearDraft(tabId: string) {
    const drafts = { ...draftsByTabId.value };
    delete drafts[tabId];
    draftsByTabId.value = drafts;
  }

  return {
    draftsByTabId,
    submittingByTabId,
    dirtyCountByTabId,
    initBaseline,
    stageCellEdit,
    toggleDeleteRow,
    addInsertRow,
    buildMutations,
    clearDraft,
  };
}
