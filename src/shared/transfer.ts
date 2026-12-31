import type { SqlQueryParams } from './database';

export type ExportFormat = 'csv' | 'json' | 'sql';
export type TransferPhase = 'idle' | 'running' | 'completed' | 'cancelled' | 'error';

export interface ExportRequest {
  transferId: string;
  connectionId: string;
  sourceSql: string; // 支持表名或 SELECT 查询，在 main 中校验只读
  params?: SqlQueryParams;
  targetTable: string; // SQL INSERT 导出时使用
  format: ExportFormat;
  filePath: string;
  offset?: number;
  limit?: number;
  batchSize?: number; // 默认 1000
  includeHeader?: boolean; // CSV 默认 true
  bom?: boolean; // CSV UTF-8 BOM，默认 true（Excel 友好）
}

export type CsvCastType = 'auto' | 'text' | 'integer' | 'real' | 'null';

export interface CsvColumnMapping {
  csvColumn: string;
  dbColumn: string;
  enabled: boolean;
  fallbackValue?: string | number | null;
  castType?: CsvCastType;
}

export interface ImportCsvRequest {
  transferId: string;
  connectionId: string;
  targetTable: string;
  filePath: string;
  delimiter?: string; // 默认 ','
  hasHeader?: boolean; // 默认 true
  mappings: CsvColumnMapping[];
  batchSize?: number; // 默认 500
  onConflict?: 'error' | 'ignore' | 'replace';
}

export interface TransferProgressEvent {
  transferId: string;
  direction: 'export' | 'import';
  phase: TransferPhase;
  processedRows: number;
  totalRows?: number;
  bytesWrittenOrRead: number;
  elapsedMs: number;
  message?: string;
}

export interface TransferResult {
  transferId: string;
  filePath: string;
  processedRows: number;
  elapsedMs: number;
}