import { app, safeStorage } from 'electron';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,dirname,} from 'node:path';
import type {
  ConnectionProfile,
  DatabaseConnectionConfigs,
} from '../../shared/database';
import type { DatabaseEngine } from '../../shared/driver';

interface StoredProfileBase {
  id: string;
  name: string;
  groupName: string;
  tags: string[];
  lastUsedAt?: number;
  username?: string;
  readOnly?: boolean;
  encryptedPassword?: string;
}

export type StoredProfile = {
  [Engine in DatabaseEngine]: StoredProfileBase & {
    dialect: Engine;
    config: DatabaseConnectionConfigs[Engine];
  };
}[DatabaseEngine];

export interface ConnectionStore {
  profiles: StoredProfile[];
  lastConnectionId?: string;
}

const databaseEngines: readonly DatabaseEngine[] = [
  'sqlite',
  'mongodb',
  'mysql',
  'postgres',
  'sqlserver',
  'redis',
];

function isDatabaseEngine(value: unknown): value is DatabaseEngine {
  return typeof value === 'string' && databaseEngines.includes(value as DatabaseEngine);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function normalizeStoredProfile(value: unknown): StoredProfile {
  const raw = asRecord(value);
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || !isDatabaseEngine(raw.dialect)) {
    throw new Error('连接配置缺少有效的 ID、名称或数据库引擎');
  }
  const legacy = raw;
  const config = asRecord(raw.config);
  const legacyDatabase = typeof legacy.database === 'string' ? legacy.database : '';
  const host = typeof legacy.host === 'string' ? legacy.host : '';
  const port = typeof legacy.port === 'number' && Number.isInteger(legacy.port)
    ? legacy.port
    : undefined;
  const common = {
    id: raw.id,
    name: raw.name,
    groupName: typeof raw.groupName === 'string' ? raw.groupName.trim() : '',
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean)
      : [],
    ...(typeof raw.lastUsedAt === 'number' && Number.isFinite(raw.lastUsedAt)
      ? { lastUsedAt: raw.lastUsedAt }
      : {}),
    ...(typeof raw.username === 'string' ? { username: raw.username } : {}),
    ...(typeof raw.readOnly === 'boolean' ? { readOnly: raw.readOnly } : {}),
    ...(typeof raw.encryptedPassword === 'string'
      ? { encryptedPassword: raw.encryptedPassword }
      : {}),
  };

  switch (raw.dialect) {
    case 'sqlite':
      return {
        ...common,
        dialect: 'sqlite',
        config: {
        databasePath: typeof config.databasePath === 'string'
          ? config.databasePath
          : legacyDatabase,
        },
      };
    case 'mongodb':
      return {
        ...common,
        dialect: 'mongodb',
        config: {
          uri: typeof config.uri === 'string' ? config.uri : host || 'mongodb://127.0.0.1:27017',
          database: typeof config.database === 'string' ? config.database : legacyDatabase || 'test',
        },
      };
    case 'mysql':
    case 'postgres':
      return raw.dialect === 'mysql'
        ? {
            ...common,
            dialect: 'mysql',
            config: {
              host: typeof config.host === 'string' ? config.host : host || '127.0.0.1',
              port: typeof config.port === 'number' ? config.port : port ?? 3306,
              database: typeof config.database === 'string' ? config.database : legacyDatabase,
              ssl: typeof config.ssl === 'boolean' ? config.ssl : false,
            },
          }
        : {
            ...common,
            dialect: 'postgres',
            config: {
              host: typeof config.host === 'string' ? config.host : host || '127.0.0.1',
              port: typeof config.port === 'number' ? config.port : port ?? 5432,
              database: typeof config.database === 'string' ? config.database : legacyDatabase,
              ssl: typeof config.ssl === 'boolean' ? config.ssl : false,
            },
          };
    case 'sqlserver':
      return {
        ...common,
        dialect: 'sqlserver',
        config: {
          host: typeof config.host === 'string' ? config.host : host || '127.0.0.1',
          port: typeof config.port === 'number' ? config.port : port ?? 1433,
          database: typeof config.database === 'string' ? config.database : legacyDatabase,
          encrypt: typeof config.encrypt === 'boolean' ? config.encrypt : true,
          trustServerCertificate:
            typeof config.trustServerCertificate === 'boolean' ? config.trustServerCertificate : false,
        },
      };
    case 'redis': {
      const legacyDatabaseIndex = Number(legacyDatabase || 0);
      return {
        ...common,
        dialect: 'redis',
        config: {
          host: typeof config.host === 'string' ? config.host : host || '127.0.0.1',
          port: typeof config.port === 'number' ? config.port : port ?? 6379,
          database: typeof config.database === 'number'
            ? config.database
            : Number.isInteger(legacyDatabaseIndex) && legacyDatabaseIndex >= 0
              ? legacyDatabaseIndex
              : 0,
          tls: typeof config.tls === 'boolean' ? config.tls : false,
        },
      };
    }
  }
}

function normalizeStoredProfiles(profiles: unknown[]): StoredProfile[] {
  return profiles.map(normalizeStoredProfile);
}

export interface DecryptSecretResult {
  secret?: string;
  shouldReEncrypt: boolean;
}

function getStorePath() {
  return join(app.getPath('userData'), 'connections.json');
}

async function ensureEncryptionReady(): Promise<boolean> {
  if (!app.isReady()) {
    await app.whenReady();
  }
  return safeStorage.isAsyncEncryptionAvailable();
}

export async function encryptSecret(plain?: string): Promise<string | undefined> {
  if (!plain) return undefined;

  const available = await ensureEncryptionReady();
  if (!available) {
    throw new Error('当前系统暂时无法使用异步 safeStorage 加密，已拒绝明文落盘');
  }

  const cipherBuffer = await safeStorage.encryptStringAsync(plain);
  return cipherBuffer.toString('base64');
}

export async function decryptSecret(cipher?: string): Promise<DecryptSecretResult> {
  if (!cipher) return { secret: undefined, shouldReEncrypt: false };

  const available = await ensureEncryptionReady();
  if (!available) {
    // 密钥库暂时不可用时返回空值但不抛毁现有密文，交由上层决定是否提示重试
    return { secret: undefined, shouldReEncrypt: false };
  }

  const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(
    Buffer.from(cipher, 'base64'),
  );

  return { secret: result, shouldReEncrypt };
}

export async function loadProfiles(): Promise<StoredProfile[]> {
  return (await loadConnectionStore()).profiles;
}

export async function loadConnectionStore(): Promise<ConnectionStore> {
  const file = getStorePath();
  try {
    const raw = await readFile(file, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { profiles: normalizeStoredProfiles(parsed) };
    }
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'profiles' in parsed &&
      Array.isArray(parsed.profiles)
    ) {
      const store = parsed as ConnectionStore;
      return {
        profiles: normalizeStoredProfiles(store.profiles),
        ...(typeof store.lastConnectionId === 'string'
          ? { lastConnectionId: store.lastConnectionId }
          : {}),
      };
    }
    throw new Error('连接配置文件格式无效');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { profiles: [] };
    }
    throw err;
  }
}

async function writeConnectionStore(store: ConnectionStore): Promise<void> {
  const file = getStorePath();
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(store, null, 2), 'utf8');
}

let storeMutationQueue = Promise.resolve();

async function mutateConnectionStore<T>(
  mutate: (store: ConnectionStore) => Promise<T> | T,
): Promise<T> {
  const task = storeMutationQueue.then(async () => {
    const store = await loadConnectionStore();
    const result = await mutate(store);
    await writeConnectionStore(store);
    return result;
  });
  storeMutationQueue = task.then(() => undefined, () => undefined);
  return task;
}

export async function saveLastConnectionId(connectionId: string): Promise<void> {
  await mutateConnectionStore((store) => {
    const profile = store.profiles.find((item) => item.id === connectionId);
    if (!profile) {
      throw new Error('不能将未保存的连接设为上次连接');
    }
    store.lastConnectionId = connectionId;
    profile.lastUsedAt = Date.now();
  });
}

export async function recordProfileUsage(connectionId: string): Promise<void> {
  await mutateConnectionStore((store) => {
    const profile = store.profiles.find((item) => item.id === connectionId);
    if (profile) profile.lastUsedAt = Date.now();
  });
}

export async function deleteProfile(profileId: string): Promise<boolean> {
  return mutateConnectionStore((store) => {
    const nextProfiles = store.profiles.filter((item) => item.id !== profileId);
    if (nextProfiles.length === store.profiles.length) return false;
    store.profiles = nextProfiles;
    if (store.lastConnectionId === profileId) {
      store.lastConnectionId = nextProfiles[0]?.id;
    }
    return true;
  });
}

export async function saveProfile(profile: ConnectionProfile): Promise<void> {
  await mutateConnectionStore(async (store) => {
    const list = store.profiles;
    const existing = list.find((item) => item.id === profile.id);

    // 未传新密码时保留原密文；传了新密码则异步加密覆盖
    const encryptedPassword =
      profile.password !== undefined
        ? await encryptSecret(profile.password)
        : existing?.encryptedPassword;

    const { password: _password, persist: _persist, ...profileData } = profile;
    const nextItem: StoredProfile = {
      ...profileData,
      groupName: existing?.groupName ?? '',
      tags: existing?.tags ?? [],
      ...(existing?.lastUsedAt !== undefined ? { lastUsedAt: existing.lastUsedAt } : {}),
      encryptedPassword,
    };

    const idx = list.findIndex((item) => item.id === profile.id);
    if (idx >= 0) list[idx] = nextItem;
    else list.push(nextItem);

  });
}

export async function updateProfileOrganization(
  connectionId: string,
  groupName: string,
  tags: string[],
): Promise<void> {
  const normalizedGroup = groupName.trim();
  const normalizedTags = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
  if (!connectionId.trim() || normalizedGroup.length > 80) {
    throw new Error('连接 ID 无效或分组名称过长');
  }
  if (normalizedTags.length > 20 || normalizedTags.some((tag) => tag.length > 32)) {
    throw new Error('标签数量不能超过 20 个，且单个标签不能超过 32 个字符');
  }
  await mutateConnectionStore((store) => {
    const profile = store.profiles.find((item) => item.id === connectionId);
    if (!profile) throw new Error('已保存的连接配置不存在');
    profile.groupName = normalizedGroup;
    profile.tags = normalizedTags;
  });
}

export async function renameProfile(connectionId: string, name: string): Promise<void> {
  const normalizedName = name.trim();
  if (!connectionId.trim() || !normalizedName) {
    throw new Error('连接 ID 和连接名称不能为空');
  }
  await mutateConnectionStore((store) => {
    const profile = store.profiles.find((item) => item.id === connectionId);
    if (!profile) throw new Error('已保存的连接配置不存在');
    profile.name = normalizedName;
  });
}

/**
 * 读取连接配置并在需要时执行密钥轮换重加密。
 * 返回运行时使用的明文密码（不写回内存中的 Profile 结构）。
 */
export async function getProfileWithRotatedSecret(
  connectionId: string,
): Promise<{ profile: StoredProfile; password?: string } | null> {
  const list = await loadProfiles();
  const target = list.find((item) => item.id === connectionId);
  if (!target) return null;

  if (!target.encryptedPassword) {
    return { profile: target, password: undefined };
  }

  const { secret, shouldReEncrypt } = await decryptSecret(target.encryptedPassword);
  if (secret !== undefined && shouldReEncrypt) {
    const rotatedCipher = await encryptSecret(secret);
    if (rotatedCipher) {
      await mutateConnectionStore((store) => {
        const current = store.profiles.find((item) => item.id === connectionId);
        if (current) current.encryptedPassword = rotatedCipher;
      });
      target.encryptedPassword = rotatedCipher;
    }
  }

  return { profile: target, password: secret };
}