import fs from 'node:fs';
import { BrowserWindow, dialog, ipcMain } from 'electron';
import type { ApiResponse } from '../../shared/database';
import { TRANSFER_CHANNELS } from '../../shared/ipc';
import type {
  ExportFormat,
  ExportRequest,
  ImportCsvRequest,
  TransferResult,
  CsvCastType, CsvColumnMapping
} from '../../shared/transfer';
import type { ConnectionManager } from '../db/manager';
import { CsvImporter } from '../transfer/csvImporter';
import { StreamExporter } from '../transfer/exporter';

export interface PickExportPathPayload {
  format: ExportFormat;
  defaultName?: string;
}

export interface CsvPreviewResult {
  headers: string[];
  sampleRows: string[][];
}

function getParentWindow(sender: Electron.WebContents): BrowserWindow | undefined {
  return BrowserWindow.fromWebContents(sender) ?? BrowserWindow.getFocusedWindow() ?? undefined;
}

function toTransferError(code: string, err: unknown): ApiResponse<never> {
  const message = err instanceof Error ? err.message : String(err ?? 'UNKNOWN_ERROR');
  return {
    ok: false,
    error: {
      code: 'QUERY_FAILED',
      message: `${code}: ${message}`,
    },
  };
}

function isReadOnlyExportSql(sql: string): boolean {
  const trimmed = sql.trim();
  if (!trimmed || trimmed.includes(';')) return false;
  return /^(select|with)\b/i.test(trimmed);
}

function parsePreviewRows(text: string, delimiter: string, maxRows = 6): string[][] {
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
      if (rows.length >= maxRows) break;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows) break;
    } else {
      cell += ch;
    }
  }

  if (rows.length < maxRows && (cell.length > 0 || row.length > 0)) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}


// null：无论单元格是什么值，强制写入 null（适合占位列或忽略原值）；

// text：保持字符串（空值走 fallbackValue ?? null）；

// integer：支持整数与带首尾空格的数字字符串，转成 number 或安全整数，若非法则抛错（携带列信息方便定位）；

// real：转浮点数并校验 Number.isFinite；

// auto：保留原字符串（交给 SQLite 亲和类型处理）或为空时回退。
function castCellValue(
  raw: string | undefined,
  mapping: CsvColumnMapping,
  rowIndex: number,
): string | number | bigint | null {
  const mode: CsvCastType = mapping.castType ?? 'auto';

  if (mode === 'null') {
    return null;
  }

  const isEmpty = raw === undefined || raw === '';
  const sourceVal = isEmpty ? mapping.fallbackValue : raw;

  if (sourceVal === undefined || sourceVal === null || sourceVal === '') {
    return null;
  }

  const text = String(sourceVal).trim();

  switch (mode) {
    case 'text':
      return String(sourceVal);

    case 'integer': {
      if (!/^[+-]?\d+$/.test(text)) {
        throw new Error(
          `第 ${rowIndex + 1} 行列「${mapping.csvColumn}」无法转为 INTEGER: "${text}"`,
        );
      }
      const num = Number(text);
      if (Number.isSafeInteger(num)) {
        return num;
      }
      return BigInt(text);
    }

    case 'real': {
      const num = Number(text);
      if (!Number.isFinite(num)) {
        throw new Error(
          `第 ${rowIndex + 1} 行列「${mapping.csvColumn}」无法转为 REAL: "${text}"`,
        );
      }
      return num;
    }

    case 'auto':
    default:
      return sourceVal;
  }
}

export function registerTransferIpc(manager: ConnectionManager): () => void {
  const cancelMap = new Map<string, AbortController>();
  const exporter = new StreamExporter(manager, cancelMap);
  const importer = new CsvImporter(manager, cancelMap);

  const handlePickExport = async (
    event: Electron.IpcMainInvokeEvent,
    payload: PickExportPathPayload,
  ): Promise<ApiResponse<{ filePath: string | null }>> => {
    try {
      const win = getParentWindow(event.sender);
      const format = payload?.format ?? 'csv';
      const baseName = (payload?.defaultName || 'export').replace(/[\\/:*?"<>|]/g, '_');

      const extMap: Record<ExportFormat, { ext: string; label: string }> = {
        csv: { ext: 'csv', label: 'CSV 文件' },
        json: { ext: 'json', label: 'JSON 文件' },
        sql: { ext: 'sql', label: 'SQL 脚本' },
      };
      const spec = extMap[format];

      const options: Electron.SaveDialogOptions = {
        title: `导出为 ${spec.label}`,
        defaultPath: `${baseName}.${spec.ext}`,
        filters: [
          { name: spec.label, extensions: [spec.ext] },
          { name: '所有文件', extensions: ['*'] },
        ],
      };

      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);

      return {
        ok: true,
        data: { filePath: result.canceled ? null : (result.filePath ?? null) },
      };
    } catch (err) {
      return toTransferError('PICK_EXPORT_FAILED', err);
    }
  };

  const handlePickImportCsv = async (
    event: Electron.IpcMainInvokeEvent,
  ): Promise<ApiResponse<{ filePath: string | null }>> => {
    try {
      const win = getParentWindow(event.sender);
      const options: Electron.OpenDialogOptions = {
        title: '选择要导入的 CSV 文件',
        properties: ['openFile'],
        filters: [
          { name: 'CSV 文件', extensions: ['csv', 'tsv', 'txt'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      };

      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);

      const filePath = result.canceled ? null : (result.filePaths[0] ?? null);
      return { ok: true, data: { filePath } };
    } catch (err) {
      return toTransferError('PICK_IMPORT_FAILED', err);
    }
  };

  const handlePreviewCsv = async (
    _event: Electron.IpcMainInvokeEvent,
    payload: { filePath: string; delimiter?: string; hasHeader?: boolean },
  ): Promise<ApiResponse<CsvPreviewResult>> => {
    try {
      if (!payload?.filePath) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: '缺少 filePath' } };
      }

      const handle = await fs.promises.open(payload.filePath, 'r');
      try {
        // 仅读取前 128KB 做表头与样例预览，避免大文件整读
        const buf = Buffer.alloc(128 * 1024);
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
        const text = buf.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '');
        const delimiter = payload.delimiter || ',';
        const rows = parsePreviewRows(text, delimiter, 6);
        const hasHeader = payload.hasHeader ?? true;

        const headers = hasHeader
          ? (rows[0] ?? [])
          : (rows[0] ?? []).map((_c, idx) => `column_${idx + 1}`);
        const sampleRows = hasHeader ? rows.slice(1, 6) : rows.slice(0, 5);

        return { ok: true, data: { headers, sampleRows } };
      } finally {
        await handle.close();
      }
    } catch (err) {
      return toTransferError('PREVIEW_CSV_FAILED', err);
    }
  };

  const handleExport = async (
    event: Electron.IpcMainInvokeEvent,
    req: ExportRequest,
  ): Promise<ApiResponse<TransferResult>> => {
    try {
      if (!req?.transferId || !req?.connectionId || !req?.filePath || !req?.sourceSql) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: '导出参数不完整' } };
      }
      if (!isReadOnlyExportSql(req.sourceSql)) {
        return {
          ok: false,
          error: { code: 'UNSAFE_EXPORT_SQL', message: '仅支持单条 SELECT / WITH 只读查询导出' },
        };
      }
      const data = await exporter.run(req, event.sender);
      return { ok: true, data };
    } catch (err) {
      const code = (err as Error)?.message === 'TRANSFER_CANCELLED' ? 'CANCELLED' : 'EXPORT_FAILED';
      return toTransferError(code, err);
    }
  };

  const handleImportCsv = async (
    event: Electron.IpcMainInvokeEvent,
    req: ImportCsvRequest,
  ): Promise<ApiResponse<TransferResult>> => {
    try {
      if (!req?.transferId || !req?.connectionId || !req?.targetTable || !req?.filePath) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: '导入参数不完整' } };
      }
      const data = await importer.run(req, event.sender);
      return { ok: true, data };
    } catch (err) {
      const code = (err as Error)?.message === 'TRANSFER_CANCELLED' ? 'CANCELLED' : 'IMPORT_FAILED';
      return toTransferError(code, err);
    }
  };

  const handleCancel = async (
    _event: Electron.IpcMainInvokeEvent,
    transferId: string,
  ): Promise<ApiResponse<void>> => {
    const controller = cancelMap.get(transferId);
    if (controller) {
      controller.abort();
    }
    return { ok: true, data: undefined };
  };

  ipcMain.handle(TRANSFER_CHANNELS.pickExportPath, handlePickExport);
  ipcMain.handle(TRANSFER_CHANNELS.pickImportCsv, handlePickImportCsv);
  ipcMain.handle(TRANSFER_CHANNELS.previewCsvHeaders, handlePreviewCsv);
  ipcMain.handle(TRANSFER_CHANNELS.exportStream, handleExport);
  ipcMain.handle(TRANSFER_CHANNELS.importCsv, handleImportCsv);
  ipcMain.handle(TRANSFER_CHANNELS.cancel, handleCancel);

  return () => {
    for (const controller of cancelMap.values()) {
      controller.abort();
    }
    cancelMap.clear();
    ipcMain.removeHandler(TRANSFER_CHANNELS.pickExportPath);
    ipcMain.removeHandler(TRANSFER_CHANNELS.pickImportCsv);
    ipcMain.removeHandler(TRANSFER_CHANNELS.previewCsvHeaders);
    ipcMain.removeHandler(TRANSFER_CHANNELS.exportStream);
    ipcMain.removeHandler(TRANSFER_CHANNELS.importCsv);
    ipcMain.removeHandler(TRANSFER_CHANNELS.cancel);
  };
}