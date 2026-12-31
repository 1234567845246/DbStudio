// mutationBuilder.ts 是行内编辑事务提交里的参数化 SQL 生成器（放在 src/shared/mutationBuilder.ts 最合适，因为前后端都能复用）：

// 前端（渲染层）：在提交弹窗里生成待执行的 UPDATE / INSERT / DELETE 预览 SQL 与 params 摘要，让用户确认改了哪些列、定位哪行主键。

// 后端（主进程）：在事务执行前再跑一遍同样的构建逻辑，保证“预览到的 SQL”和“实际落库的 SQL”一致，同时做标识符转义与主键非空校验，降低 SQL 注入和误操作风险。
import type { SqlScalarParam } from './database';
import type { MutationPreviewItem, RowMutation } from './edit';

const IDENT_SAFE_MAX_LENGTH = 128;

/**
 * 双引号转义标识符（适配 SQLite / 标准 SQL），避免列名或表名含空格、关键字时报错
 */
export function quoteIdent(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > IDENT_SAFE_MAX_LENGTH) {
    throw new Error(`INVALID_IDENTIFIER: ${name}`);
  }
  return `"${trimmed.replace(/"/g, '""')}"`;
}

/**
 * 校验主键列是否齐全且非空，防止 WHERE 条件退化导致误改/误删整表
 */
export function assertPrimaryKeysPresent(
  primaryKeys: string[],
  pkValues: Record<string, SqlScalarParam>,
  opKind: 'update' | 'delete',
): void {
  if (primaryKeys.length === 0) {
    throw new Error(`MISSING_PRIMARY_KEYS: ${opKind} requires at least one primary key`);
  }
  for (const pk of primaryKeys) {
    if (!(pk in pkValues) || pkValues[pk] === undefined || pkValues[pk] === null) {
      throw new Error(`MISSING_PK_VALUE: missing primary key "${pk}" for ${opKind}`);
    }
  }
}

/**
 * 将前端收集的行级草稿变更（update / insert / delete）编译为参数化 SQL 列表
 */
export function buildParameterizedMutations(
  tableName: string,
  primaryKeys: string[],
  mutations: RowMutation[],
  options?: {
    /** 是否在校验失败时抛错；预览场景可设为 false 跳过无效项 */
    strict?: boolean;
  },
): MutationPreviewItem[] {
  const strict = options?.strict ?? true;
  const tableIdent = quoteIdent(tableName);
  const items: MutationPreviewItem[] = [];

  for (const m of mutations) {
    if (m.kind === 'update') {
      const changeEntries = Object.entries(m.changes).filter(([, v]) => v !== undefined);
      if (changeEntries.length === 0) {
        continue;
      }

      try {
        assertPrimaryKeysPresent(primaryKeys, m.pkValues, 'update');
      } catch (err) {
        if (strict) throw err;
        continue;
      }

      const setClause = changeEntries
        .map(([col]) => `${quoteIdent(col)} = ?`)
        .join(', ');
      const whereClause = primaryKeys
        .map((pk) => `${quoteIdent(pk)} = ?`)
        .join(' AND ');

      const params: SqlScalarParam[] = [
        ...changeEntries.map(([, val]) => val),
        ...primaryKeys.map((pk) => m.pkValues[pk]),
      ];

      const pkSummary = primaryKeys
        .map((pk) => `${pk}=${String(m.pkValues[pk])}`)
        .join(', ');

      items.push({
        kind: 'update',
        sql: `UPDATE ${tableIdent} SET ${setClause} WHERE ${whereClause}`,
        params,
        summary: `更新 [${pkSummary}]：${changeEntries.map(([col]) => col).join(', ')}`,
      });
      continue;
    }

    if (m.kind === 'insert') {
      const entries = Object.entries(m.values).filter(([, v]) => v !== undefined);
      if (entries.length === 0) {
        if (strict) {
          throw new Error(`EMPTY_INSERT_VALUES: ${m.tempId}`);
        }
        continue;
      }

      const cols = entries.map(([col]) => quoteIdent(col)).join(', ');
      const placeholders = entries.map(() => '?').join(', ');
      const params = entries.map(([, val]) => val);

      items.push({
        kind: 'insert',
        sql: `INSERT INTO ${tableIdent} (${cols}) VALUES (${placeholders})`,
        params,
        summary: `新增行 (${m.tempId}) · ${entries.length} 个字段`,
      });
      continue;
    }

    if (m.kind === 'delete') {
      try {
        assertPrimaryKeysPresent(primaryKeys, m.pkValues, 'delete');
      } catch (err) {
        if (strict) throw err;
        continue;
      }

      const whereClause = primaryKeys
        .map((pk) => `${quoteIdent(pk)} = ?`)
        .join(' AND ');
      const params = primaryKeys.map((pk) => m.pkValues[pk]);
      const pkSummary = primaryKeys
        .map((pk) => `${pk}=${String(m.pkValues[pk])}`)
        .join(', ');

      items.push({
        kind: 'delete',
        sql: `DELETE FROM ${tableIdent} WHERE ${whereClause}`,
        params,
        summary: `删除 [${pkSummary}]`,
      });
    }
  }

  return items;
}