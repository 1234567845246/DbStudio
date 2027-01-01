//把每个 SQL 页签看作一个独立会话，绑定一个 connectionId，各自维护 SQL 文本、分页、耗时、结果与错误：
import type { ApiErrorPayload, QueryChunkResult, SqlQueryParams } from '../../../shared/database';
import type { DbDialect } from '../../../shared/database';
import type { DriverCapabilities, MongoFindResult } from '../../../shared/driver';

export interface SqlTab {
  id: string;
  title: string;
  connectionId: string;
  sql: string;
  page: number;
  pageSize: number;
  loading: boolean;
  activeQueryId: string | null;
  params?: SqlQueryParams;
  mongoCollection?: string;
  mongoFilterJson?: string;
  mongoProjectionJson?: string;
  mongoSortJson?: string;
  result: QueryChunkResult | null;
  mongoResult?: MongoFindResult | null;
  error: ApiErrorPayload | null;
}

export interface ConnectedSession extends DriverCapabilities {
  profileId: string;
  name: string;
  dialect: DbDialect;
  groupName: string;
  tags: string[];
  lastUsedAt?: number;
  connected: boolean;
  readOnly: boolean;
  redisDatabase?: number;
  loadingTables: boolean;
  tables: Array<{ schema: string; name: string; type: 'table' | 'view' }>;
}