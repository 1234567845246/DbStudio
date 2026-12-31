//SQLite 驱动与连接管理器,因为better-sqlite3编译不出对应二进制文件，暂时用node原生的sqlite了
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';

import type {
  ConnectionProfile,
  QueryChunkResult,
  QueryRequest,
  SqlQueryParams,
  SqlScalarParam,
  TableRef,
  TableColumnInfo,
  TableSchemaDetail,
  TableForeignKeyInfo,
  TableIndexInfo,
  IncomingForeignKeyRef,
} from '../../../shared/database';
import { getDatabaseEngineDescriptor, type DriverCapabilities } from '../../../shared/driver';
import type { DbDriver, MutationTransaction } from '../driver';

//contextBridge 克隆结构化数据时，BigInt 在部分场景不如字符串稳妥，
function normalizeCell(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Uint8Array) {
    return `[BLOB ${value.byteLength} bytes]`;
  }
  return value;
}


function normalizeRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      next[k] = normalizeCell(v);
    }
    return next;
  });
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('QUERY_CANCELLED');
  }
}

function toSafeRowCount(changes: number | bigint | undefined): number {
  if (typeof changes === 'bigint') {
    return Number.isSafeInteger(Number(changes)) ? Number(changes) : Number.MAX_SAFE_INTEGER;
  }
  return changes ?? 0;
}

function normalizeSqlParam(param: SqlScalarParam): string | number | bigint | null | Uint8Array {
  return typeof param === 'boolean' ? (param ? 1 : 0) : param;
}

function runStatement(
  stmt: StatementSync,
  params: SqlQueryParams | undefined,
): { changes?: number | bigint; lastInsertRowid?: number | bigint } {
  if (Array.isArray(params)) {
    return stmt.run(...params.map(normalizeSqlParam)) as {
      changes?: number | bigint;
      lastInsertRowid?: number | bigint;
    };
  }
  if (params && typeof params === 'object') {
    const namedParams = Object.fromEntries(
      Object.entries(params).map(([key, value]) => [key, normalizeSqlParam(value)]),
    );
    return stmt.run(namedParams) as {
      changes?: number | bigint;
      lastInsertRowid?: number | bigint;
    };
  }
  return stmt.run() as {
    changes?: number | bigint;
    lastInsertRowid?: number | bigint;
  };
}

function queryAllRows(
  stmt: StatementSync,
  params: SqlQueryParams | undefined,
  paginationArgs: [limitPlusOne: number, offset: number],
): Record<string, unknown>[] {
  if (Array.isArray(params)) {
    const args = [...params.map(normalizeSqlParam), ...paginationArgs];
    return stmt.all(...args) as Record<string, unknown>[];
  }
  if (params && typeof params === 'object') {
    const namedParams = Object.fromEntries(
      Object.entries(params).map(([key, value]) => [key, normalizeSqlParam(value)]),
    );
    const usedNames = new Set(Object.keys(namedParams).map((key) => key.slice(1)));
    let suffix = 0;
    let limitName = '__dbstudio_limit';
    let offsetName = '__dbstudio_offset';
    while (usedNames.has(limitName) || usedNames.has(offsetName)) {
      suffix++;
      limitName = `__dbstudio_limit_${suffix}`;
      offsetName = `__dbstudio_offset_${suffix}`;
    }

    return stmt.all({
      ...namedParams,
      [`:${limitName}`]: paginationArgs[0],
      [`:${offsetName}`]: paginationArgs[1],
    }) as Record<string, unknown>[];
  }
  return stmt.all(...paginationArgs) as Record<string, unknown>[];
}

function getEditableTarget(
  db: DatabaseSync,
  sql: string,
): QueryChunkResult['editTarget'] {
  const match = /^\s*SELECT\s+\*\s+FROM\s+(?:"((?:""|[^"])*)"|`((?:``|[^`])*)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_$]*))([\s\S]*)$/i.exec(sql);
  if (!match) return undefined;

  const tableName = (match[1] ?? match[2] ?? match[3] ?? match[4])
    .replace(/""/g, '"')
    .replace(/``/g, '`');
  const tail = match[5] ?? '';
  if (
    /\b(?:JOIN|UNION|INTERSECT|EXCEPT|GROUP\s+BY|HAVING|WINDOW|DISTINCT)\b/i.test(tail) ||
    /,\s*(?:"|`|\[|[A-Za-z_])/i.test(tail)
  ) {
    return undefined;
  }

  const table = db
    .prepare("SELECT type FROM sqlite_master WHERE name = ? AND type IN ('table', 'view') LIMIT 1")
    .get(tableName) as { type?: string } | undefined;
  if (table?.type !== 'table') return undefined;

  const columns = db.prepare(`PRAGMA table_info("${tableName.replace(/"/g, '""')}")`).all() as Array<{
    name: string;
    pk: number;
  }>;
  const primaryKeys = columns
    .filter((column) => column.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((column) => column.name);
  if (primaryKeys.length === 0) return undefined;

  return {
    schema: 'main',
    tableName,
    primaryKeys,
    columns: columns.map((column) => column.name),
  };
}


export class SqliteDriver implements DbDriver {
  readonly dialect = 'sqlite' as const;
  readonly capabilities: DriverCapabilities = getDatabaseEngineDescriptor('sqlite');
  private connections = new Map<string, DatabaseSync>();

  private quoteIdent(ident: string): string {
    return `"${ident.replace(/"/g, '""')}"`;
  }

  async connect(profile: ConnectionProfile): Promise<void> {
    if (profile.dialect !== 'sqlite') throw new Error('SQLite 驱动不能使用非 SQLite 连接配置');
    if (this.connections.has(profile.id)) return;

    let databasePath = profile.config.databasePath;
    if (databasePath !== ':memory:') {
      databasePath = path.resolve(databasePath);
      try {
        const info = await stat(databasePath);
        if (!info.isFile()) {
          throw new Error(`SQLite 数据库路径不是文件: ${databasePath}`);
        }
      } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
          throw new Error(`SQLite 数据库文件不存在: ${databasePath}`);
        }
        throw err;
      }
    }

    const db = new DatabaseSync(databasePath, {
      timeout: 5000,
      readOnly: profile.readOnly ?? false,
    });
    db.exec('PRAGMA foreign_keys = ON;');
    this.connections.set(profile.id, db);
  }

  async disconnect(connectionId: string): Promise<void> {
    const db = this.connections.get(connectionId);
    if (!db) return;
    db.close();
    this.connections.delete(connectionId);
  }

  async listTables(connectionId: string, signal?: AbortSignal): Promise<TableRef[]> {
    if (signal) throwIfAborted(signal);
    const db = this.getDb(connectionId);
    const stmt = db.prepare(
      `SELECT name, type FROM sqlite_master
       WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`,
    );
    const rows = stmt.all() as Array<{ name: string; type: 'table' | 'view' }>;
    return rows.map((r) => ({ schema: 'main', name: r.name, type: r.type }));
  }

  async query(req: QueryRequest, signal: AbortSignal): Promise<QueryChunkResult> {
    throwIfAborted(signal);

    const db = this.getDb(req.connectionId);
    const start = performance.now();
    const trimmed = req.sql.trim();
    const isSelect = /^(select|pragma|explain|with)\b/i.test(trimmed);

    if (!isSelect) {
      const stmt = db.prepare(trimmed);
      stmt.setReadBigInts(true);

      throwIfAborted(signal);
      const info = runStatement(stmt, req.params);
      throwIfAborted(signal);

      return {
        columns: ['changes', 'lastInsertRowid'],
        rows: [
          {
            changes: normalizeCell(info.changes ?? 0),
            lastInsertRowid: normalizeCell(info.lastInsertRowid ?? 0),
          },
        ],
        hasMore: false,
        elapsedMs: Math.round(performance.now() - start),
        rowCount: toSafeRowCount(info.changes),
      };
    }

    const limit = req.limit ?? 100;
    const offset = req.offset ?? 0;
    const cleanSql = trimmed.replace(/;+\s*$/, '');
    let wrappedSql: string;
    if (req.params && !Array.isArray(req.params)) {
      const usedNames = new Set(Object.keys(req.params).map((key) => key.slice(1)));
      let suffix = 0;
      let limitName = '__dbstudio_limit';
      let offsetName = '__dbstudio_offset';
      while (usedNames.has(limitName) || usedNames.has(offsetName)) {
        suffix++;
        limitName = `__dbstudio_limit_${suffix}`;
        offsetName = `__dbstudio_offset_${suffix}`;
      }
      wrappedSql = `SELECT * FROM (${cleanSql}) AS _q LIMIT :${limitName} OFFSET :${offsetName}`;
    } else {
      wrappedSql = `SELECT * FROM (${cleanSql}) AS _q LIMIT ? OFFSET ?`;
    }

    const stmt = db.prepare(wrappedSql);
    stmt.setReadBigInts(true);

    throwIfAborted(signal);
    const rawRows = queryAllRows(stmt, req.params, [limit + 1, offset]);
    throwIfAborted(signal);

    const hasMore = rawRows.length > limit;
    const sliced = hasMore ? rawRows.slice(0, limit) : rawRows;
    const rows = normalizeRows(sliced);
    const editTarget = getEditableTarget(db, cleanSql);
    const columns = rows.length > 0 ? Object.keys(rows[0]) : editTarget?.columns ?? [];

    return {
      columns,
      rows,
      hasMore,
      elapsedMs: Math.round(performance.now() - start),
      ...(editTarget ? { editTarget } : {}),
    };
  }

  runInTransaction(
    connectionId: string,
    operation: (tx: MutationTransaction) => void,
  ): void {
    const db = this.getDb(connectionId);
    db.exec('BEGIN IMMEDIATE');
    try {
      operation({
        execute: (sql, params) => {
          const stmt = db.prepare(sql);
          stmt.setReadBigInts(true);
          return runStatement(stmt, params);
        },
      });
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], '事务失败且回滚失败');
      }
      throw error;
    }
  }
  async inspectTable(connectionId: string, tableName: string, schema = 'main'): Promise<TableSchemaDetail> {
    const db = this.getDb(connectionId);
    const quotedSchema = this.quoteIdent(schema);
    const objects = db.prepare(
      `SELECT name, type, sql FROM ${quotedSchema}.sqlite_master
       WHERE type IN ('table', 'view') AND name NOT GLOB 'sqlite_*'
       ORDER BY name`,
    ).all() as Array<{ name: string; type: 'table' | 'view'; sql: string | null }>;
    const normalizedTableName = tableName.toLowerCase();
    const currentObject = objects.find((object) => object.name.toLowerCase() === normalizedTableName);
    const type = currentObject?.type ?? 'table';
    const ddl = (currentObject?.sql ?? '').trim();

    const rawForeignKeysByTable = new Map<string, Array<{
      id: number;
      seq: number;
      table: string;
      from: string;
      to: string | null;
      on_update: string;
      on_delete: string;
    }>>();
    for (const object of objects) {
      if (object.type !== 'table') continue;
      const rows = db.prepare(
        `PRAGMA ${quotedSchema}.foreign_key_list(${this.quoteIdent(object.name)})`,
      ).all() as Array<{
        id: number;
        seq: number;
        table: string;
        from: string;
        to: string | null;
        on_update: string;
        on_delete: string;
      }>;
      rawForeignKeysByTable.set(object.name, rows);
    }

    const incomingByTarget = new Map<string, IncomingForeignKeyRef[]>();
    for (const [fromTable, rows] of rawForeignKeysByTable) {
      for (const fk of rows) {
        const targetKey = fk.table.toLowerCase();
        const refs = incomingByTarget.get(targetKey) ?? [];
        refs.push({
          id: fk.id,
          seq: fk.seq,
          fromTable,
          fromColumn: fk.from,
          toColumn: fk.to ?? '',
          onUpdate: fk.on_update,
          onDelete: fk.on_delete,
        });
        incomingByTarget.set(targetKey, refs);
      }
    }

    const incomingUnique = new Map<string, IncomingForeignKeyRef>();
    for (const ref of incomingByTarget.get(normalizedTableName) ?? []) {
      const key = [
        ref.fromTable.toLowerCase(),
        ref.fromColumn.toLowerCase(),
        ref.toColumn.toLowerCase(),
      ].join('\0');
      if (!incomingUnique.has(key)) incomingUnique.set(key, ref);
    }
    const incomingForeignKeys = [...incomingUnique.values()].sort((a, b) =>
      a.fromTable.localeCompare(b.fromTable) ||
      a.fromColumn.localeCompare(b.fromColumn) ||
      a.toColumn.localeCompare(b.toColumn),
    );

    if (type === 'view') {
      return {
        schema,
        name: tableName,
        type,
        columns: [],
        indexes: [],
        incomingForeignKeys,
        foreignKeys: [],
        ddl,
      };
    }

    const physicalTableName = currentObject?.name ?? tableName;
    const quotedTable = this.quoteIdent(physicalTableName);
    const rawCols = db.prepare(
      `PRAGMA ${quotedSchema}.table_info(${quotedTable})`,
    ).all() as Array<{
      cid: number;
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }>;

    const columns: TableColumnInfo[] = rawCols.map((c) => ({
      cid: c.cid,
      name: c.name,
      type: c.type || 'ANY',
      notNull: Boolean(c.notnull),
      defaultValue: c.dflt_value,
      primaryKeyOrder: c.pk,
    }));

    const rawIndexes = db.prepare(
      `PRAGMA ${quotedSchema}.index_list(${quotedTable})`,
    ).all() as Array<{
      name: string;
      unique: number;
      origin: string;
    }>;

    const indexes: TableIndexInfo[] = rawIndexes.map((idx) => {
      const quotedIdx = this.quoteIdent(idx.name);
      const infoRows = db.prepare(
        `PRAGMA ${quotedSchema}.index_info(${quotedIdx})`,
      ).all() as Array<{
        name: string | null;
      }>;
      return {
        name: idx.name,
        unique: Boolean(idx.unique),
        origin: idx.origin,
        columns: infoRows.map((r) => r.name).filter((n): n is string => Boolean(n)),
      };
    });

    const rawFks = rawForeignKeysByTable.get(physicalTableName) ?? [];

    const foreignKeys: TableForeignKeyInfo[] = rawFks.map((fk) => ({
      id: fk.id,
      seq: fk.seq,
      fromColumn: fk.from,
      toTable: fk.table,
      toColumn: fk.to ?? '',
      onUpdate: fk.on_update,
      onDelete: fk.on_delete,
    }));

    return {
      schema,
      name: tableName,
      type,
      columns,
      indexes,
      incomingForeignKeys,
      foreignKeys,
      ddl,
    };
  }

  private getDb(connectionId: string): DatabaseSync {
    const db = this.connections.get(connectionId);
    if (!db) {
      throw new Error(`连接不存在或未建立: ${connectionId}`);
    }
    return db;
  }
}