import type { SqlQueryParams } from './database';

export interface WorkspaceTabSnapshot {
  id: string;
  title: string;
  connectionId: string;
  sql: string;
  params?: SqlQueryParams;
  mongoCollection?: string;
  mongoFilterJson?: string;
  mongoProjectionJson?: string;
  mongoSortJson?: string;
  page: number;
  pageSize: number;
}

export interface WorkspaceSnapshot {
  version: 1;
  savedAt: string;
  activeConnectionId: string;
  activeTabId: string;
  tabs: WorkspaceTabSnapshot[];
}