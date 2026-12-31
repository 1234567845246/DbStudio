// 主进程 CSV 列映射导入管线（src/main/transfer/csvImporter.ts）
// 核心设计点：

// 状态机逐字符解析 CSV：正确处理引号内换行与转义双引号，不依赖脆弱的 split(',')；

// 事务分批写入：每 batchSize 行包在一个事务里（BEGIN IMMEDIATE / COMMIT / 出错 ROLLBACK），兼顾吞吐与回滚粒度；

// 列映射与冲突策略：按 mappings（enabled === true）过滤列，支持 onConflict: 'error' | 'ignore' | 'replace'（对应 INSERT / INSERT OR IGNORE / INSERT OR REPLACE）。
import fs from 'node:fs';
import type { WebContents } from 'electron';
import type { CsvColumnMapping, ImportCsvRequest, TransferResult } from '../../shared/transfer';
import { TRANSFER_CHANNELS } from '../../shared/ipc';
import type { ConnectionManager } from '../db/manager';

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export class CsvImporter {
  constructor(
    private readonly manager: ConnectionManager,
    private readonly cancelMap: Map<string, AbortController>,
  ) {}

  async run(req: ImportCsvRequest, sender: WebContents): Promise<TransferResult> {
    const controller = new AbortController();
    this.cancelMap.set(req.transferId, controller);

    const start = performance.now();
    const activeMappings = req.mappings.filter((m) => m.enabled && m.dbColumn.trim());
    if (activeMappings.length === 0) {
      throw new Error('至少需要启用一个 CSV 列映射');
    }

    const rawText = (await fs.promises.readFile(req.filePath, 'utf8')).replace(/^\uFEFF/, '');
    const delimiter = req.delimiter || ',';
    const parsed = parseCsvRows(rawText, delimiter);

    const hasHeader = req.hasHeader ?? true;
    const headers = hasHeader ? parsed[0] ?? [] : [];
    const dataRows = hasHeader ? parsed.slice(1) : parsed;

    const headerIndex = new Map<string, number>();
    headers.forEach((h, idx) => headerIndex.set(h, idx));

    const conflictClause =
      req.onConflict === 'ignore'
        ? 'OR IGNORE'
        : req.onConflict === 'replace'
          ? 'OR REPLACE'
          : '';
    const colsSql = activeMappings.map((m) => quoteIdent(m.dbColumn)).join(', ');
    const placeholders = activeMappings.map(() => '?').join(', ');
    const insertSql = `INSERT ${conflictClause} INTO ${quoteIdent(req.targetTable)} (${colsSql}) VALUES (${placeholders})`;

    const batchSize = Math.max(50, Math.min(req.batchSize ?? 500, 5000));
    let processedRows = 0;

    const emitProgress = (phase: 'running' | 'completed' | 'cancelled' | 'error', message?: string) => {
      if (sender.isDestroyed()) return;
      sender.send(TRANSFER_CHANNELS.progress, {
        transferId: req.transferId,
        direction: 'import',
        phase,
        processedRows,
        totalRows: dataRows.length,
        bytesWrittenOrRead: Buffer.byteLength(rawText, 'utf8'),
        elapsedMs: Math.round(performance.now() - start),
        message,
      });
    };

    const resolveRowParams = (row: string[], mapList: CsvColumnMapping[]) =>
      mapList.map((m) => {
        const idx = headerIndex.get(m.csvColumn);
        const raw = idx !== undefined ? row[idx] : undefined;
        if (raw === undefined || raw === '') {
          return m.fallbackValue ?? null;
        }
        return raw;
      });

    try {
      for (let i = 0; i < dataRows.length; i += batchSize) {
        if (controller.signal.aborted) {
          throw new Error('TRANSFER_CANCELLED');
        }
        const batch = dataRows.slice(i, i + batchSize);

        await this.manager.query(
          { connectionId: req.connectionId, queryId: `tx-begin:${req.transferId}:${i}`, sql: 'BEGIN IMMEDIATE' },
          controller.signal,
        );

        try {
          for (const row of batch) {
            const params = resolveRowParams(row, activeMappings);
            await this.manager.query(
              {
                connectionId: req.connectionId,
                queryId: `imp:${req.transferId}:${processedRows}`,
                sql: insertSql,
                params,
              },
              controller.signal,
            );
            processedRows += 1;
          }
          await this.manager.query(
            { connectionId: req.connectionId, queryId: `tx-commit:${req.transferId}:${i}`, sql: 'COMMIT' },
            controller.signal,
          );
        } catch (batchErr) {
          await this.manager
            .query(
              { connectionId: req.connectionId, queryId: `tx-rollback:${req.transferId}:${i}`, sql: 'ROLLBACK' },
              new AbortController().signal,
            )
            .catch(() => {});
          throw batchErr;
        }

        emitProgress('running');
      }

      emitProgress('completed');
      return {
        transferId: req.transferId,
        filePath: req.filePath,
        processedRows,
        elapsedMs: Math.round(performance.now() - start),
      };
    } catch (err) {
      const cancelled = controller.signal.aborted || (err as Error)?.message === 'TRANSFER_CANCELLED';
      emitProgress(cancelled ? 'cancelled' : 'error', (err as Error)?.message);
      throw err;
    } finally {
      this.cancelMap.delete(req.transferId);
    }
  }
}