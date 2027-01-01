# DB Studio

DB Studio 是一个使用 Electron 构建的桌面数据库客户端。当前可连接 SQLite、MongoDB 与 Redis，并以驱动能力和数据库查询模型为基础，为不同数据库提供统一的连接、IPC 和独立工作台。

## 技术栈

| 类别 | 技术 |
| --- | --- |
| 桌面运行时 | Electron |
| 前端 | Vue 3、TypeScript |
| UI 组件 | Element Plus、`@element-plus/icons-vue` |
| SQL 编辑器 | CodeMirror 6 |
| 构建与开发 | Vite、esbuild、`@vitejs/plugin-vue` |
| MongoDB 驱动 | MongoDB 官方 Node.js Driver |
| Redis 驱动 | Redis 官方 Node.js 客户端（`redis`） |
| SQLite 驱动 | Node.js 内置 `node:sqlite` |
| 国际化 | Vue I18n |
| 右键菜单 | `@imengyu/vue3-context-menu` |

Electron 主进程与 Preload 由 Vite 配置中的开发插件通过 esbuild 编译；渲染层由 Vite 与 Vue 插件构建。

## 已实现功能

### 数据库与工作台

- **SQLite**
  - SQL 编辑、分页查询和查询取消。
  - 表结构、索引、外键和 DDL 查看。
  - 支持事务预览的结果行内编辑。
  - CSV 导入，以及查询结果流式导出为 CSV、JSON 或 SQL。
- **MongoDB**
  - 集合列表与文档分页查询。
  - Filter、Projection、Sort 查询条件。
  - 卡片与原始 JSON 文档视图。
  - 文档新增、更新和删除。
  - 集合索引信息与文档字段类型采样。
- **Redis**
  - 按 db0–db15 切换数据库，以 `SCAN` / `MATCH` 游标浏览 Key，并批量读取类型与 TTL。
  - 按 string、hash、list、set、zset 类型查看和编辑值；支持 TTL 与 Key 删除。
  - SCAN 可取消；只读连接由主进程拦截所有写入操作。

### 连接和会话

- 多连接管理，连接类型使用独立图标标识。
- 连接列表支持自定义分组、标签、搜索、按数据库类型筛选和最近使用排序。
- 支持只读连接、连接重命名和记住上次使用的连接。
- 连接密码通过 Electron `safeStorage` 加密保存；旧版连接配置会在读取时归一化。
- SQL 页签隔离查询结果、运行状态、取消控制与导出进度。

### 应用体验

- 工作区自动保存与恢复。
- 应用主题和编辑器设置。
- 多语言界面。
- 毛玻璃风格界面与数据库类型图标。

## 数据库支持状态

| 引擎 | 当前状态 |
| --- | --- |
| SQLite | 可连接，驱动和 SQL 工作台已实现 |
| MongoDB | 可连接，驱动和文档工作台已实现 |
| MySQL | 架构与能力描述已预留，尚未实现驱动 |
| PostgreSQL | 架构与能力描述已预留，尚未实现驱动 |
| SQL Server | 架构与能力描述已预留，尚未实现驱动 |
| Redis | 可连接，驱动和 Key/Value 工作台已实现 |

尚未实现驱动的数据库目前不能建立连接；连接配置界面不会将占位能力当作已支持功能。

## 开发与构建

需要安装 Node.js 和 npm。

```bash
npm install
npm run dev
```

常用脚本：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动 Vite 开发服务器、编译 Electron 主进程与 Preload，并启动桌面应用 |
| `npm run typecheck` | 执行 TypeScript 与 Vue 类型检查 |
| `npm run build` | 类型检查并构建渲染层 |
| `npm run pack` | 构建后调用 `electron-builder --dir`；运行环境需提供 `electron-builder` |

## `src` 目录结构

```text
src/
├── main/                         # Electron 主进程
│   ├── db/                       # 数据库驱动接口、连接管理器和具体驱动
│   │   └── drivers/              # SQLite、MongoDB、Redis 驱动与 BSON 序列化
│   ├── ipc/                      # 数据库、编辑、导入导出、设置和工作区 IPC 处理器
│   ├── security/                 # 连接配置存储及 safeStorage 密码加解密
│   ├── settings/                 # 应用设置存储
│   ├── transfer/                 # CSV 导入与流式导出实现
│   ├── workspace/                # 工作区状态存储
│   └── index.ts                  # 主进程入口、驱动注册和 BrowserWindow 创建
├── preload/
│   └── preload.ts                # 通过 contextBridge 暴露白名单 API
├── renderer/                     # Vue 渲染层应用
│   ├── index.html                # 渲染层 HTML 入口
│   └── src/
│       ├── App.vue               # 应用主页面与工作区编排
│       ├── components/           # 连接、查询结果、结构查看、导入等 UI 组件
│       ├── composables/          # 查询、设置、编辑、国际化等 Vue 逻辑复用
│       ├── styles/               # 页面与组件样式、主题和毛玻璃公共样式
│       ├── types/                # 渲染层全局类型与 Electron API 类型
│       ├── utils/                # SQL 规范化与 Schema 补全等工具
│       ├── i18n.ts               # Vue I18n 初始化
│       └── main.ts               # Vue 应用挂载与插件注册
└── shared/                       # 主进程、Preload、渲染层共用契约
    ├── app-settings.ts           # 应用设置类型
    ├── database.ts               # 连接配置、查询结果与数据库契约
    ├── driver.ts                 # 引擎类型、数据库家族、查询模型与能力描述
    ├── edit.ts                   # 结果编辑请求与响应类型
    ├── ipc.ts                    # IPC 通道名称
    ├── mutationBuilder.ts        # 参数化行变更语句构建
    ├── transfer.ts               # 导入导出契约
    └── workspace.ts              # 工作区快照契约
```

### 目录职责

- **`src/main/db/`**：驱动抽象与 `ConnectionManager`。驱动按数据库引擎注册和路由；共享能力描述用于表达 SQL、文档型或 Key/Value 工作台及各项功能支持情况。
- **`src/main/ipc/`**：验证渲染层传入的请求，调用主进程服务，并返回统一的 API 响应结构。
- **`src/main/security/`**：保存连接配置、兼容旧配置格式，并管理加密后的连接密码。
- **`src/main/transfer/`**：处理 CSV 导入和查询结果流式导出。
- **`src/preload/`**：渲染层与主进程之间的安全 API 边界；应用启用 `contextIsolation` 且关闭 `nodeIntegration`。
- **`src/renderer/src/components/`**：可复用的界面组件，主要页面逻辑由 `App.vue` 编排。
- **`src/renderer/src/composables/`**：从 Vue 组件中提取的状态和交互逻辑。
- **`src/renderer/src/styles/`**：按组件组织的样式以及应用公共主题样式。
- **`src/renderer/src/types/`**：渲染层与 Preload API 的类型声明。
- **`src/renderer/src/utils/`**：不直接依赖页面状态的前端辅助逻辑。
- **`src/shared/`**：集中定义跨进程使用的数据契约，避免 IPC 两侧各自维护不一致的类型。

## 扩展数据库

新增引擎时，通常需要：

1. 在 `src/shared/driver.ts` 声明引擎、数据库家族、查询模型及能力。
2. 在 `src/shared/database.ts` 定义该引擎专属的连接配置。
3. 实现 `src/main/db/drivers/` 下的驱动，并在 `src/main/index.ts` 注册。
4. 根据查询模型和能力接入对应的 UI、IPC 操作及连接配置表单。

SQL 数据库可以共享 SQL 工作台，但仍可在驱动中实现各自的方言和能力差异；文档型和 Key/Value 数据库则可使用适合自身数据模型的工作台。
