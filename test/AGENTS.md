# AGENTS.md — 测试

本文件是测试编写细则的**单一事实源**。根 `@../AGENTS.md` 要求写测试前先加载本文件。

## 技术栈

- 包管理器是 **pnpm**（版本见根 `@../package.json` 的 `packageManager`）；命令、文档都用 pnpm，不要用 npm/npx。
- `node:test` + `node:assert/strict`，不引入 Vitest/Jest 等依赖。
- ESLint 10 扁平配置（`eslint.config.js`）负责 lint；devDependencies 只有 `eslint` 与 `@eslint/js`。
- Node ≥ 22.8（当前开发环境 24.x）；ESLint 10 本身要求 Node ≥ 22.13。ESM，`"type": "module"`。
- 测试只放在 `test/` 下，不 colocate 到 `lib/`（`package.json` 的 `files` 会发布 `lib/`）。

## 命令

| 命令 | 用途 |
| --- | --- |
| `pnpm lint` | ESLint（零 warning）；CI 的 lint 阶段就是它 |
| `pnpm test` | unit + integration；不需要 `dsh`，不碰 `~/.dsh` |
| `pnpm test:unit` | 纯函数、导出面、client 静态契约 |
| `pnpm test:integration` | 真实 git + 临时 profile + 假 Cordis 上下文 |
| `pnpm test:e2e` | 真实 `dsh` 双实例端测（`DSH_E2E=1` 门禁） |
| `pnpm test:coverage` | 覆盖率闸门（lib + index.js） |
| `pnpm check` | `pnpm lint` + `pnpm test` |

**一律用 pnpm scripts 调用测试。** 裸 `node --test` 会把 `test/` 下所有 `.js`（包括 helper）当成测试文件；
E2E 文件有环境门禁，裸跑会 skip，但也别依赖这一点。

## 分层与命名

| 层 | 目录 | 边界 |
| --- | --- | --- |
| unit | `test/unit/` | 不 spawn git、不起 HTTP、不启 DSH；允许临时目录 |
| integration | `test/integration/` | 真实 git / 临时 profile / 假 Cordis 上下文与 HTTP 请求 |
| e2e | `test/e2e/` | 真实 `dsh` 进程、真实 plugin install、真实 HTTP |

- 单测/集成测文件命名 `*.test.js`；端测命名 `*.e2e.js`，并由 `test:e2e` 的 glob 匹配。
- 新测试必须被对应 pnpm script 的 glob 匹配；新增目录或后缀时同批改 `package.json` 与本文件。
- helper 只放 `test/support/`，不要命名为 `*.test.js`。
- 测试名用完整英文句子描述用户可见行为（例：`a download removes a file the snapshot does not carry`）。
- `test/unit/version-check.test.js` 会 spawn 本仓库的 `node scripts/version-check.js`（不涉及 git/HTTP/DSH），
  用来断言 release 命令的退出码与输出；这是 unit 层允许的进程调用。

## 共享 fixture

优先复用，禁止在测试文件里复制一套：

- `support/paths.js`：`makeRoot(label)`、`cleanupRoot(root, t)`、`assertTempRoot()`、`assertTempPath()`、`assertOwned()`、`exists()`。
- `support/env.js`：integration 专用；import 后隔离 git 身份与全局 config，清掉继承的 `DSH_HOME`/`DSH_PROFILE_DIR`/`DSH_PROFILE`（防止误绑用户真实 profile），并 re-export `paths` 的辅助函数。
- `support/fixtures.js`：`PATCH_A`、`PATCH_B`、`packageJson()`、`pluginManifest()`、`LOCKFILE`、`WORKSPACE`。
- `support/profile.js`：`seedProfile()`（`plugins` 会写入 `node_modules/<name>/package.json`）、`makeDevice()`（带 engine；
  可用 `{ dshVersion, platform, arch }` 固定兼容性判定的运行时）、`makeProfile()`（只建文件，供 host 测试）、
  `readProfile()`、`writeProfile()`、`removeProfile()`、`profilePath()`、`readStateFile()`。
- `support/remote.js`：`makeBareRemote()`、`makeRemoteWithCommit()`、`remoteShow()`、`remoteHeads()`、
  `remoteBranchExists()`、`syncRepoDir()`、`dropRemoteFile()`。
- `support/wait.js`：`waitFor(predicate, { timeoutMs, intervalMs, label })`。
- `support/host.js`：`fakeContext()`、`startPlugin()`（可传 `{ installAnchor }` 让 Host 读到固定的 DSH 版本）、
  `call()`、`callRaw()`、`waitForLog()`。
- `support/dsh.js`：端测专用；`findDsh()`、`freePort()`、`installBundle()`、`bootHost()`、`stopHost()`、
  `api()`、`dumpConfig()`、`bootUrl()`。

规则：

- 临时目录一律 `makeRoot()` 创建、`cleanupRoot()` 清理；每个 `test()` 用 `t.after()` 注册清理，
  suite 用 `after()`。排障时用 `TEST_KEEP_TMP=1` 保留并打印路径。
- integration 文件必须 import `support/env.js`；端测**不要** import 它（避免影响 `dsh plugin` 的 pnpm/git 行为）。
- 任何测试不得使用 `~/.dsh`、用户真实 profile 或固定端口。
- 不要依赖开发者全局 git config；`env.js` 已把 `GIT_CONFIG_GLOBAL` 指向空文件。

## 稳定性

- 禁止固定 `setTimeout` 等待；用 `waitFor()` 轮询状态（文件、日志、远端分支）。
- 不依赖测试执行顺序；每个文件独立进程，不能跨文件共享可变状态。
- 断言消息写清楚“用户看到的行为”，失败时无需读实现即可判断哪条语义坏了。
- 覆盖 `ok: false` / `blocked` 分支时，同时断言 profile 未被写坏。
- 时间相关测试给足超时（如自动上传 30s），但用轮询而非 sleep 占满。

## 端测（E2E）

- 只有 `DSH_E2E=1`（由 `test/e2e/e2e.env` 注入）才执行；未设置时整组 skip。显式执行但找不到 `dsh` 时
  必须失败并给出安装/`DSH_BIN` 提示，不能静默通过。
- 单个 lab 根目录，两个 `DSH_HOME` 都在根下；每条 `dsh` 命令显式传 `DSH_HOME`，并清掉继承的
  `DSH_PROFILE_DIR`/`DSH_PROFILE`（`support/dsh.js` 的 `labEnv`），启动前用 `assertTempPath` 校验。
- 动态端口（`freePort()`），不要用 3099/3100；启动后轮询 `/settings-sync/api` 的 status。
- Web Host 启动后先用 URL 里的 token 换一个会话 cookie，`support/dsh.js` 会自动完成这一步并带上 cookie；
  需要手工 curl 时也要先访问 `/?token=...`。
- 结束用 `stopHost()`（SIGTERM → 5s → SIGKILL）；实例以 detached + unref 启动，normal 模式必须显式停掉，
  keep 模式则让实例活过测试进程；进程退出时按进程组兜底清理；失败时保留 lab 并打印日志路径。
- 人工 GUI 验证：`DSH_E2E_KEEP=1 pnpm test:e2e` 后打开两个实例 URL，在
   **Settings → 配置同步** 检查：远端/分支显示正确、状态与按钮可用、首次下载确认框内容完整、
   回滚提示正确、**插件数据** 列表与浏览框可用（目录进出、选文件、选当前目录）、
   **版本历史** 列表与回溯确认框可用（正常/冲突/未知状态、冲突详情、写入/删除清单、漂移提示、强制回溯勾选）、
   下载冲突版本的「仍然下载」确认、告警弹窗文案完整、
   明暗主题下颜色与间距正常。自动端测不声称验证了渲染页，也不引入浏览器 mock/renderer。

## 写测试的流程

1. 先写会失败的用例，再改产品代码；不要为了让测试通过而放宽断言。
2. 从公开入口测（engine 的 `createEngine`、`apply` 的 HTTP 路由），不直接碰内部函数。
3. 产品行为需要新导出才可测时，先在 `test/AGENTS.md` 记录理由，再改接口。
4. 同一行为若 unit 与 integration 都能覆盖，优先 unit；integration 只验证跨模块/真实 git 语义；
   E2E 只验证真实进程与安装链路。
5. 提交前跑 `pnpm check`；涉及 host 行为时再跑 `pnpm test:e2e`。

## 质量闸门

- 覆盖率：行 ≥ 90%、分支 ≥ 80%、函数 ≥ 85%（`pnpm test:coverage`）。`client.js` 是浏览器脚本，
  Node 覆盖率无法插桩，由 `test/unit/client-contract.test.js` 静态契约覆盖；`scripts/version-check.js`
  同样不在采集范围（`--test-coverage-include` 只含 `lib/**` 与 `index.js`），由 `test/unit/version-check.test.js` 覆盖。
- 当前基线：单测 + 集成测 186 个用例（约 11s，并行）；端测 9 个用例（约 11s）；覆盖率
  行 94.5 / 分支 85.5 / 函数 91.0。用例数或耗时明显变化时更新本段。
- 不提交 `test.only`、无理由的 `skip`、调试 `console.log`、临时目录或 `TEST_KEEP_TMP` 产物。
- 新增/删除命令、层或 helper 时，同批更新本文件与 `package.json`。
- 不创建 `test/README.md`；测试规范只维护本文件。
