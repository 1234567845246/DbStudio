import { ElMessage } from 'element-plus';
import { toRaw } from 'vue';
import type { SqlTab } from '../types/workspace';
import { useLocale } from './useLocale';

interface QueryState {
  runningByTabId: Record<string, boolean>;
  activeQueryIdByTabId: Record<string, string | null>;
  queryOwnerByQueryId: Map<string, string>;
  querySeqByTabId: Map<string, number>;
}

export function useQuery(state: QueryState) {
  const { t } = useLocale();
  async function runTabSql(tab: SqlTab, nextSql?: string, nextPage = 0, pageSize = tab.pageSize) {
    if (!tab.connectionId || state.activeQueryIdByTabId[tab.id]) return;

    if (nextSql !== undefined) {
      tab.sql = nextSql;
    }
    tab.page = nextPage;
    tab.pageSize = pageSize;

    const queryId = crypto.randomUUID();
    const querySeq = (state.querySeqByTabId.get(tab.id) ?? 0) + 1;
    state.querySeqByTabId.set(tab.id, querySeq);
    state.activeQueryIdByTabId[tab.id] = queryId;
    state.queryOwnerByQueryId.set(queryId, tab.id);
    state.runningByTabId[tab.id] = true;
    tab.activeQueryId = queryId;
    tab.loading = true;
    tab.error = null;

    try {
      const res = await window.dbApi.query({
        connectionId: tab.connectionId,
        queryId,
        sql: tab.sql,
        ...(tab.params !== undefined ? { params: structuredClone(toRaw(tab.params)) } : {}),
        offset: nextPage * pageSize,
        limit: pageSize,
      });

      if (
        state.queryOwnerByQueryId.get(queryId) !== tab.id ||
        state.activeQueryIdByTabId[tab.id] !== queryId ||
        state.querySeqByTabId.get(tab.id) !== querySeq
      ) {
        return;
      }

      if (res.ok) {
        tab.result = res.data;
      } else {
        tab.result = null;
        tab.error = res.error;
      }
    } finally {
      if (state.activeQueryIdByTabId[tab.id] === queryId) {
        state.activeQueryIdByTabId[tab.id] = null;
        state.runningByTabId[tab.id] = false;
        tab.activeQueryId = null;
        tab.loading = false;
      }
      if (state.queryOwnerByQueryId.get(queryId) === tab.id) {
        state.queryOwnerByQueryId.delete(queryId);
      }
    }
  }

  async function cancelTabSql(tab: SqlTab) {
    const queryId = state.activeQueryIdByTabId[tab.id];
    if (!queryId) return;

    state.activeQueryIdByTabId[tab.id] = null;
    state.runningByTabId[tab.id] = false;
    tab.activeQueryId = null;
    tab.loading = false;
    state.queryOwnerByQueryId.delete(queryId);

    const res = await window.dbApi.cancel(queryId);
    if (!res.ok) {
      ElMessage.error(t('取消查询失败：{message}', { message: res.error.message }));
    }
  }

  return {
    runTabSql,
    cancelTabSql,
  };
}