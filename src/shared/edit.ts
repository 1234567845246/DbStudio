import type { SqlScalarParam } from './database';

export type EditOperationKind = 'update' | 'insert' | 'delete';

export interface RowUpdateMutation {
  kind: 'update';
  /** 主键列名 -> 原始主键值（用于 WHERE 精准定位，支持复合主键） */
  pkValues: Record<string, SqlScalarParam>;
  /** 仅包含实际发生变化的列 */
  changes: Record<string, SqlScalarParam>;
}

export interface RowInsertMutation {
  kind: 'insert';
  tempId: string;
  values: Record<string, SqlScalarParam>;
}

export interface RowDeleteMutation {
  kind: 'delete';
  pkValues: Record<string, SqlScalarParam>;
}

export type RowMutation = RowUpdateMutation | RowInsertMutation | RowDeleteMutation;

export interface ApplyResultEditsRequest {
  editId: string;
  connectionId: string;
  tableName: string;
  schemaName?: string; // SQLite 可选 'main'
  primaryKeys: string[];
  mutations: RowMutation[];
  /** 可选：前端校验用，防止并发覆盖 */
  expectedTotalCount?: number;
}

export interface ApplyResultEditsResult {
  editId: string;
  updatedCount: number;
  insertedCount: number;
  deletedCount: number;
  elapsedMs: number;
}

export interface MutationPreviewItem {
  kind: EditOperationKind;
  sql: string;
  params: SqlScalarParam[];
  summary: string;
}