export interface SqlNormalizeOptions {
  keywordCase?: 'upper' | 'lower';
  /** 折叠连续空行并清理行尾空格 */
  trimLines?: boolean;
  /** 末尾是否保留单个分号（执行前建议 'strip' 或 'keep'，视驱动是否支持多语句） */
  semicolon?: 'keep' | 'strip' | 'ensure';
}

interface SqlSegment {
  protected: boolean;
  text: string;
  comment?: boolean;
}

const SQL_KEYWORDS = [
  'select', 'distinct', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null',
  'as', 'on', 'join', 'left', 'right', 'inner', 'outer', 'cross', 'full',
  'group', 'by', 'having', 'order', 'asc', 'desc', 'limit', 'offset',
  'insert', 'into', 'values', 'update', 'set', 'delete', 'create', 'table',
  'alter', 'drop', 'index', 'view', 'with', 'union', 'all', 'case', 'when',
  'then', 'else', 'end', 'between', 'like', 'glob', 'exists', 'pragma',
  'begin', 'transaction', 'commit', 'rollback', 'primary', 'key', 'foreign',
  'references', 'constraint', 'unique', 'check', 'default', 'returning',
  'recursive', 'window', 'over', 'partition', 'filter', 'cast', 'collate',
  'true', 'false', 'integer', 'text', 'real', 'blob',
];

const KEYWORD_REGEX = new RegExp(
  `\\b(${SQL_KEYWORDS.sort((a, b) => b.length - a.length).join('|')})\\b`,
  'gi',
);

/** 将 SQL 拆分为 [保护段(字符串/注释), 普通代码段]，避免误伤字面量 */
function splitProtectedSegments(sql: string): SqlSegment[] {
  const pattern =
    /(--[^\r\n]*(?:\r?\n|$))|(\/\*[\s\S]*?\*\/)|('(?:''|[^'])*')|("(?:""|[^"])*")|(`(?:``|[^`])*`)|(\[(?:[^\]]|\]\])*\])/g;
  const parts: SqlSegment[] = [];
  let lastIndex = 0;

  for (const match of sql.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push({ protected: false, text: sql.slice(lastIndex, idx) });
    }
    parts.push({
      protected: true,
      comment: Boolean(match[1] || match[2]),
      text: match[0],
    });
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < sql.length) {
    parts.push({ protected: false, text: sql.slice(lastIndex) });
  }
  return parts;
}

export function normalizeKeywordCase(sql: string, mode: 'upper' | 'lower' = 'upper'): string {
  return splitProtectedSegments(sql)
    .map((seg) => {
      if (seg.protected) return seg.text;
      return seg.text.replace(KEYWORD_REGEX, (kw) =>
        mode === 'upper' ? kw.toUpperCase() : kw.toLowerCase(),
      );
    })
    .join('');
}

function normalizeTrailingSemicolon(text: string, mode: 'strip' | 'ensure'): string {
  const segments = splitProtectedSegments(text);
  let suffixStart = text.length;
  let cursor = text.length;
  let hasTrailingComment = false;

  for (let index = segments.length - 1; index >= 0; index--) {
    const segment = segments[index];
    const segmentStart = cursor - segment.text.length;
    cursor = segmentStart;
    if (segment.protected && segment.comment) {
      suffixStart = segmentStart;
      hasTrailingComment = true;
      continue;
    }
    if (!segment.protected && segment.text.trim() === '') {
      suffixStart = segmentStart;
      continue;
    }
    break;
  }

  if (!hasTrailingComment) {
    const trimmed = text.trimEnd();
    const withoutTrailingSemicolons = trimmed.replace(/;+$/, '');
    return mode === 'strip'
      ? withoutTrailingSemicolons
      : withoutTrailingSemicolons ? `${withoutTrailingSemicolons};` : '';
  }

  const prefix = text.slice(0, suffixStart);
  const suffix = text.slice(suffixStart);
  const statement = prefix.replace(/[;\s]+$/, '');
  if (!statement) return suffix;
  return mode === 'strip'
    ? `${statement}${prefix.slice(statement.length).replace(/;+/g, '')}${suffix}`
    : `${statement}; ${suffix.trimStart()}`;
}

export function normalizeSql(raw: string, options: SqlNormalizeOptions = {}): string {
  const {
    keywordCase = 'upper',
    trimLines = true,
    semicolon = 'keep',
  } = options;

  let text = raw.replace(/\r\n?/g, '\n');

  if (trimLines) {
    text = text
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  text = normalizeKeywordCase(text, keywordCase);

  if (semicolon !== 'keep') text = normalizeTrailingSemicolon(text, semicolon);

  return text;
}

export function formatSql(raw: string, keywordCase: 'upper' | 'lower' = 'upper'): string {
  const base = normalizeSql(raw, { keywordCase, trimLines: true, semicolon: 'strip' });
  if (!base) return '';

  const clauses = [
    'GROUP\\s+BY', 'ORDER\\s+BY', 'INSERT\\s+INTO', 'DELETE\\s+FROM',
    'SELECT', 'FROM', 'WHERE', 'HAVING', 'LIMIT', 'OFFSET', 'VALUES',
    'UPDATE', 'SET', 'RETURNING', 'ON',
  ];
  const clauseRegex = new RegExp(`\\s+\\b(${clauses.join('|')})\\b`, 'gi');
  const joinRegex = /\s+\b((?:(?:LEFT|RIGHT|INNER|FULL|CROSS)\s+)?(?:OUTER\s+)?JOIN)\b/gi;
  const conjunctionRegex = /\s+\b(AND|OR)\b/gi;

  const formatted = splitProtectedSegments(base)
    .map((segment) => {
      if (segment.protected) return segment.text;

      return normalizeKeywordCase(segment.text, keywordCase)
        .replace(/\s+/g, ' ')
        .replace(/\s*,\s*/g, ', ')
        .replace(/\s*(<=|>=|<>|!=|=|<|>)\s*/g, ' $1 ')
        .replace(/\s*\(\s*/g, '(')
        .replace(/\s*\)/g, ')')
        .replace(clauseRegex, (_match, clause: string) => `\n${clause.toUpperCase()}`)
        .replace(joinRegex, (_match, clause: string) => `\n  ${clause.toUpperCase()}`)
        .replace(conjunctionRegex, (_match, clause: string) => `\n  ${clause.toUpperCase()}`);
    })
    .join('');

  return normalizeSql(formatted, { keywordCase, trimLines: true, semicolon: 'ensure' });
}