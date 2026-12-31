import { ipcMain } from 'electron';
import type { ApiResponse } from '../../shared/database';
import type { ApplyResultEditsRequest, ApplyResultEditsResult } from '../../shared/edit';
import { EDIT_CHANNELS } from '../../shared/ipc';
import { buildParameterizedMutations } from '../../shared/mutationBuilder';
import type { ConnectionManager } from '../db/manager';

export function registerEditIpc(manager: ConnectionManager): () => void {
  ipcMain.handle(
    EDIT_CHANNELS.applyMutations,
    async (
      _e,
      req: ApplyResultEditsRequest,
    ): Promise<ApiResponse<ApplyResultEditsResult>> => {
      const startedAt = Date.now();
      if (
        !req ||
        typeof req.connectionId !== 'string' ||
        typeof req.tableName !== 'string' ||
        !Array.isArray(req.primaryKeys) ||
        !Array.isArray(req.mutations) ||
        !req.primaryKeys.every((key) => typeof key === 'string' && key.length > 0)
      ) {
        return {
          ok: false,
          error: { code: 'INVALID_INPUT', message: '行编辑提交参数无效' },
        };
      }
      const session = manager.getSession(req.connectionId);

      if (!session?.connected || !session.driver) {
        return {
          ok: false,
          error: { code: 'NOT_CONNECTED', message: '数据库未连接' },
        };
      }

      if (session.profile.readOnly) {
        return {
          ok: false,
          error: { code: 'READONLY_VIOLATION', message: '当前连接已开启只读保护，禁止提交修改' },
        };
      }

      if (!req.tableName.trim() || req.primaryKeys.length === 0) {
        return {
          ok: false,
          error: { code: 'INVALID_INPUT', message: '缺少目标表名或主键列，无法安全提交行内编辑' },
        };
      }

      try {
        if (session.profile.dialect !== 'sqlite' || (req.schemaName && req.schemaName !== 'main')) {
          throw new Error('仅支持编辑 SQLite main schema 中的表');
        }
        const detail = await manager.inspectTable(req.connectionId, req.tableName, 'main');
        const actualPrimaryKeys = detail.columns
          .filter((column) => column.primaryKeyOrder > 0)
          .sort((a, b) => a.primaryKeyOrder - b.primaryKeyOrder)
          .map((column) => column.name);
        if (detail.type !== 'table' || actualPrimaryKeys.length === 0) {
          throw new Error('目标对象不是具有主键的普通数据表');
        }
        if (
          actualPrimaryKeys.length !== req.primaryKeys.length ||
          actualPrimaryKeys.some((key, index) => key !== req.primaryKeys[index])
        ) {
          throw new Error('提交的主键定义与数据库表结构不一致');
        }

        const columns = new Set(detail.columns.map((column) => column.name));
        for (const mutation of req.mutations) {
          const names = mutation.kind === 'update'
            ? Object.keys(mutation.changes)
            : mutation.kind === 'insert'
              ? Object.keys(mutation.values)
              : [];
          if (names.some((name) => !columns.has(name))) {
            throw new Error('修改内容包含目标表中不存在的列');
          }
        }

        const statements = buildParameterizedMutations(
          req.tableName,
          actualPrimaryKeys,
          req.mutations,
        );
        if (
          req.expectedTotalCount !== undefined &&
          req.expectedTotalCount !== statements.length
        ) {
          throw new Error('预览的修改数量已变化，请重新检查后提交');
        }
        if (statements.length === 0) {
          return {
            ok: true,
            data: {
              editId: req.editId,
              updatedCount: 0,
              insertedCount: 0,
              deletedCount: 0,
              elapsedMs: Date.now() - startedAt,
            },
          };
        }

        let updatedCount = 0;
        let insertedCount = 0;
        let deletedCount = 0;
        manager.runInTransaction(req.connectionId, (tx) => {
          for (const stmt of statements) {
            const res = tx.execute(stmt.sql, stmt.params);
            const changes = Number(res.changes ?? 0);

            if (stmt.kind === 'update' || stmt.kind === 'delete' || stmt.kind === 'insert') {
              if (changes !== 1) {
                throw new Error(
                  `${stmt.kind.toUpperCase()} 影响行数为 ${changes}（预期 1），可能数据已变化，事务已回滚`,
                );
              }
            }

            if (stmt.kind === 'update') {
              updatedCount += changes;
            } else if (stmt.kind === 'insert') {
              insertedCount += changes;
            } else {
              deletedCount += changes;
            }
          }
        });

        return {
          ok: true,
          data: {
            editId: req.editId,
            updatedCount,
            insertedCount,
            deletedCount,
            elapsedMs: Date.now() - startedAt,
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'TRANSACTION_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    },
  );

  return () => {
    ipcMain.removeHandler(EDIT_CHANNELS.applyMutations);
  };
}