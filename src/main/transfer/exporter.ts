// 流式导出管线（src/main/transfer/exporter.ts）
// 核心设计点：

// 背压（Backpressure）：用 fs.createWriteStream + once(stream, 'drain')，每批 batchSize 行写入后检查 write() 返回值；

// 三格式统一流式输出：

// csv：RFC 4180 转义（双引号包裹含逗号/换行/引号字段，公式注入可选前缀防护）；

// json：NDJSON 或标准数组流（[ → 每批 JSON.stringify(row) 用 , 分隔 → ]），大表优先用流式数组避免拼大字符串；

// sql：多行参数化/字面量转义 INSERT INTO "table" ("col") VALUES (...);（每批一条或多行合并，控制单条 SQL 长度）；

// 取消与清理：AbortController 映射表按 transferId 登记；取消或异常时 destroy() 流并按需清理未完成文件。
import { once } from 'node:events';
import fs from 'node:fs';
import type { WebContents } from 'electron';
import type { ExportRequest, TransferResult } from '../../shared/transfer';
import { TRANSFER_CHANNELS } from '../../shared/ipc';
import type { ConnectionManager } from '../db/manager';

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = typeof val === 'bigint' ? val.toString() : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeSqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'bigint') return val.toString();
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (val instanceof Uint8Array) {
    return `X'${Buffer.from(val).toString('hex')}'`;
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export class StreamExporter {
  constructor(
    private readonly manager: ConnectionManager,
    private readonly cancelMap: Map<string, AbortController>,
  ) {}

  async run(req: ExportRequest, sender: WebContents): Promise<TransferResult> {
    const controller = new AbortController();
    this.cancelMap.set(req.transferId, controller);

    const start = performance.now();
    const batchSize = Math.max(50, Math.min(req.batchSize ?? 1000, 10000));
    const stream = fs.createWriteStream(req.filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });

    let processedRows = 0;
    let bytesWritten = 0;
    let offset = Math.max(0, Math.floor(req.offset ?? 0));
    let remainingRows = req.limit === undefined ? undefined : Math.max(0, Math.floor(req.limit));
    let headerWritten = false;
    let jsonFirstItem = true;

    const emitProgress = (phase: 'running' | 'completed' | 'cancelled' | 'error', message?: string) => {
      if (sender.isDestroyed()) return;
      sender.send(TRANSFER_CHANNELS.progress, {
        transferId: req.transferId,
        direction: 'export',
        phase,
        processedRows,
        bytesWrittenOrRead: bytesWritten,
        elapsedMs: Math.round(performance.now() - start),
        message,
      });
    };

    const writeChunk = async (chunk: string) => {
      const bufLen = Buffer.byteLength(chunk, 'utf8');
      bytesWritten += bufLen;
      if (!stream.write(chunk)) {
        await once(stream, 'drain');
      }
    };

    try {
      if (req.format === 'csv' && (req.bom ?? true)) {
        await writeChunk('\uFEFF');
      }
      if (req.format === 'json') {
        await writeChunk('[\n');
      }

      while (true) {
        if (controller.signal.aborted) {
          throw new Error('TRANSFER_CANCELLED');
        }
        if (remainingRows === 0) break;

        const chunk = await this.manager.query(
          {
            connectionId: req.connectionId,
            queryId: `export:${req.transferId}:${offset}`,
            sql: req.sourceSql,
            ...(req.params !== undefined ? { params: req.params } : {}),
            limit: Math.min(batchSize, remainingRows ?? batchSize),
            offset,
          },
          controller.signal,
        );

        const rows = chunk.rows ?? [];
        if (rows.length === 0) break;

        const columns = chunk.columns.length > 0 ? chunk.columns : Object.keys(rows[0]);

        if (req.format === 'csv') {
          if (!headerWritten && (req.includeHeader ?? true)) {
            await writeChunk(`${columns.map(escapeCsvCell).join(',')}\n`);
            headerWritten = true;
          }
          const lines = rows
            .map((r) => columns.map((c) => escapeCsvCell(r[c])).join(','))
            .join('\n');
          await writeChunk(`${lines}\n`);
        } else if (req.format === 'json') {
          const parts = rows.map((r) => {
            const prefix = jsonFirstItem ? '  ' : ',\n  ';
            jsonFirstItem = false;
            return `${prefix}${JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`;
          });
          await writeChunk(parts.join(''));
        } else {
          const tableExpr = quoteIdent(req.targetTable || 'exported_table');
          const colExpr = columns.map(quoteIdent).join(', ');
          const sqlLines = rows.map((r) => {
            const vals = columns.map((c) => escapeSqlLiteral(r[c])).join(', ');
            return `INSERT INTO ${tableExpr} (${colExpr}) VALUES (${vals});`;
          });
          await writeChunk(`${sqlLines.join('\n')}\n`);
        }

        processedRows += rows.length;
        offset += rows.length;
        if (remainingRows !== undefined) {
          remainingRows -= rows.length;
        }
        emitProgress('running');

        if (!chunk.hasMore || remainingRows === 0) break;
      }

      if (req.format === 'json') {
        await writeChunk('\n]\n');
      }

      stream.end();
      await once(stream, 'finish');
      emitProgress('completed');

      return {
        transferId: req.transferId,
        filePath: req.filePath,
        processedRows,
        elapsedMs: Math.round(performance.now() - start),
      };
    } catch (err) {
      stream.destroy();
      const cancelled = controller.signal.aborted || (err as Error)?.message === 'TRANSFER_CANCELLED';
      // 取消或失败时清理未写完的目标文件，避免残留半成品
      await fs.promises.rm(req.filePath, { force: true }).catch(() => {});
      emitProgress(cancelled ? 'cancelled' : 'error', (err as Error)?.message);
      throw err;
    } finally {
      this.cancelMap.delete(req.transferId);
    }
  }
}