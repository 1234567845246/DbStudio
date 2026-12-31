import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import type { TableColumnInfo, TableSchemaDetail } from '../../../shared/database';

export interface SqlSchemaCompletionInput {
  /** 已加载的表结构详情（表名 -> TableSchemaDetail） */
  tables: Record<string, TableSchemaDetail>;
  /** 兜底表名列表（当某张表尚未打开结构抽屉时仍可补全表名） */
  tableNames?: string[];
}

const SQLITE_KEYWORDS = [
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL',
  'AS', 'ON', 'JOIN', 'LEFT JOIN', 'INNER JOIN', 'GROUP BY', 'HAVING', 'ORDER BY',
  'ASC', 'DESC', 'LIMIT', 'OFFSET', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET',
  'DELETE FROM', 'WITH', 'UNION ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
];

const SQLITE_FUNCTIONS = [
  'COUNT(', 'SUM(', 'AVG(', 'MIN(', 'MAX(', 'COALESCE(', 'IFNULL(',
  'LOWER(', 'UPPER(', 'TRIM(', 'SUBSTR(', 'LENGTH(', 'DATE(', 'DATETIME(',
  'STRFTIME(', 'JSON_EXTRACT(', 'TYPEOF(', 'LAST_INSERT_ROWID(', 'CHANGES(',
];

function buildAliasMap(sqlBeforeCursor: string, knownTables: Set<string>): Map<string, string> {
  const aliases = new Map<string, string>();
  const identifier = '(?:"((?:""|[^"])*)"|`([^`]+)`|\\[([^\\]]+)\\]|([A-Za-z_][\\w$]*))';
  const regex = new RegExp(
    `\\b(?:FROM|JOIN|INTO|UPDATE)\\s+(?:(?:${identifier})\\s*\\.\\s*)?${identifier}(?:\\s+(?:AS\\s+)?${identifier})?`,
    'gi',
  );
  const reserved = new Set([
    'WHERE', 'ON', 'SET', 'VALUES', 'GROUP', 'ORDER', 'LIMIT', 'JOIN',
    'LEFT', 'RIGHT', 'INNER', 'CROSS', 'FULL', 'OUTER', 'UNION',
  ]);
  const unquote = (groups: RegExpMatchArray, start: number) => {
    const raw = groups.slice(start, start + 4).find((value) => value !== undefined);
    return raw?.replace(/""/g, '"');
  };

  for (const match of sqlBeforeCursor.matchAll(regex)) {
    const rawTable = unquote(match, 5);
    const rawAlias = unquote(match, 9);
    if (!rawTable) continue;
    const matchedTable = Array.from(knownTables).find(
      (t) => t.toLowerCase() === rawTable.toLowerCase(),
    );
    if (!matchedTable) continue;

    aliases.set(matchedTable.toLowerCase(), matchedTable);
    if (rawAlias && !reserved.has(rawAlias.toUpperCase())) {
      aliases.set(rawAlias.toLowerCase(), matchedTable);
    }
  }
  return aliases;
}

function columnToCompletion(col: TableColumnInfo, tableName: string): Completion {
  const pkTag = col.primaryKeyOrder > 0 ? ' · PK' : '';
  return {
    label: col.name,
    type: 'property',
    detail: `${col.type || 'ANY'}${pkTag}`,
    info: `${tableName}.${col.name}${col.notNull ? ' NOT NULL' : ''}`,
    boost: col.primaryKeyOrder > 0 ? 2 : 1,
  };
}

export function createSqliteSchemaCompletionSource(
  getInput: () => SqlSchemaCompletionInput,
) {
  return (context: CompletionContext): CompletionResult | null => {
    const { tables, tableNames = [] } = getInput();
    const tableMap = new Map<string, TableSchemaDetail>();

    for (const [key, detail] of Object.entries(tables)) {
      tableMap.set((detail.name || key).toLowerCase(), detail);
    }
    for (const name of tableNames) {
      const lower = name.toLowerCase();
      if (!tableMap.has(lower)) {
        tableMap.set(lower, {
          schema: 'main',
          name,
          type: 'table',
          columns: [],
          indexes: [],
          foreignKeys: [],
          incomingForeignKeys: [],
          ddl: '',
        });
      }
    }

    const knownTableNames = new Set(Array.from(tableMap.values()).map((t) => t.name));
    const docBefore = context.state.sliceDoc(0, context.pos);

    // 1. 点号后补全：table.col 或 alias.col
    const dotMatch = docBefore.match(
      /(?:"((?:""|[^"])*)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w$]*))\s*\.\s*([A-Za-z0-9_]*)$/,
    );
    if (dotMatch) {
      const qualifier = (dotMatch.slice(1, 5).find((value) => value !== undefined) ?? '')
        .replace(/""/g, '"')
        .toLowerCase();
      const typed = dotMatch[5];
      const from = context.pos - typed.length;

      const aliases = buildAliasMap(docBefore, knownTableNames);
      const resolvedTableName = aliases.get(qualifier) ?? qualifier;
      const detail = tableMap.get(resolvedTableName.toLowerCase());
      if (!detail || detail.columns.length === 0) return null;

      return {
        from,
        options: detail.columns.map((col) => columnToCompletion(col, detail.name)),
        validFor: /^[A-Za-z0-9_]*$/,
      };
    }

    // 2. 普通词补全
    const word = context.matchBefore(/[A-Za-z0-9_"]*/);
    if (!word) return null;
    if (word.from === word.to && !context.explicit) return null;

    const isTableClause = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+["`[]?[A-Za-z0-9_]*$/i.test(
      docBefore,
    );

    const tableCompletions: Completion[] = Array.from(tableMap.values()).map((detail) => ({
      label: detail.name,
      type: 'type',
      detail: detail.type === 'view' ? 'VIEW' : `${detail.columns.length || '?'} cols`,
      boost: isTableClause ? 4 : 2,
    }));

    if (isTableClause) {
      return {
        from: word.from,
        options: tableCompletions,
        validFor: /^[A-Za-z0-9_"]*$/,
      };
    }

    const aliases = buildAliasMap(docBefore, knownTableNames);
    const completionTables = aliases.size > 0
      ? Array.from(new Set(aliases.values()))
      : Array.from(tableMap.values()).map((detail) => detail.name);
    const activeTables = completionTables
      .map((name) => tableMap.get(name.toLowerCase()))
      .filter((d): d is TableSchemaDetail => Boolean(d));

    const columnCompletions: Completion[] = [];
    for (const detail of activeTables) {
      for (const col of detail.columns) {
        columnCompletions.push({
          ...columnToCompletion(col, detail.name),
          detail: `${detail.name} · ${col.type || 'ANY'}${col.primaryKeyOrder > 0 ? ' PK' : ''}`,
          boost: 3,
        });
      }
    }

    const keywordCompletions: Completion[] = SQLITE_KEYWORDS.map((kw) => ({
      label: kw,
      type: 'keyword',
      boost: 0,
    }));

    const functionCompletions: Completion[] = SQLITE_FUNCTIONS.map((fn) => ({
      label: fn,
      type: 'function',
      boost: 1,
    }));

    return {
      from: word.from,
      options: [...columnCompletions, ...tableCompletions, ...functionCompletions, ...keywordCompletions],
      validFor: /^[A-Za-z0-9_"]*$/,
    };
  };
}