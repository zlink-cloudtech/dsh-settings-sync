# AGENTS.md — 测试

本文件是测试编写细则的**单一事实源**。命令、环境与门禁见 `@../AGENTS.md`（§环境与命令），文档职责与引用规范见 `@../AGENTS.md`（§文档职责）。根 `AGENTS.md` 要求写测试前先加载本文件。

## 技术栈

- `node:test` + `node:assert/strict`，不引入 Vitest/Jest 等依赖。
- ESM（`"type": "module"`）；ESLint 10 扁平配置（`eslint.config.js`）负责 lint。
- 测试只放在 `test/` 下，不 colocate 到 `lib/`（`package.json` 的 `files` 会发布 `lib/`）。

## 分层与命名

| 层 | 目录 | 边界 |
| --- | --- | --- |
| unit | `test/unit/` | 不 spawn git、不起 HTTP、不启 DSH；允许临时目录与仓库内脚本 |
| integration | `test/integration/` | 真实 git / 假 WebDAV 服务 / 临时 profile / 假 Cordis 上下文与 HTTP 请求 |
| e2e | `test/e2e/` | 真实 `dsh` 进程、真实 plugin install、真实 HTTP |

- 单测/集成测文件命名 `*.test.js`；端测命名 `*.e2e.js`，由 `test:e2e` 的 glob 匹配。
- 新测试必须被对应 pnpm script 的 glob 匹配（glob 见 `package.json`）；新增目录或后缀时同批改 `package.json` 与本文件。
- helper 只放 `test/support/`，不要命名为 `*.test.js`。
- 测试名用完整英文句子描述用户可见行为（例：`a download removes a file the snapshot does not carry`）。
- `test/unit/version-check.test.js` 会 spawn 本仓库的 `node scripts/version-check.js`（不涉及 git/HTTP/DSH），断言 release 命令的退出码与输出；`test/unit/docs-check.test.js` 用临时目录驱动 `scripts/docs-check.js` 的纯函数与 CLI，其中也包括 `.agents/notes/` 归档的形状、头部表格与 prd↔plan 互链校验。这是 unit 层允许的进程调用。
- WebDAV 传输层分两层测：纯函数在 `lib/backends/webdav-tree.js`（镜像遍历、`index.json` 构建、上传/下载计划、Multistatus 解析），由 `test/unit/webdav-tree.test.js` 覆盖；HTTP 行为（方法、`If-Match`、状态码与失败分类）由 `test/integration/webdav-backend.test.js` 用假 WebDAV 服务覆盖。unit 层仍然不起 HTTP。

## 共享 fixture

优先复用，禁止在测试文件里复制一套：

- `support/paths.js`：`makeRoot(label)`、`cleanupRoot(root, t)`、`assertTempRoot()`、`assertTempPath()`、`assertOwned()`、`exists()`。
- `support/env.js`：integration 专用；import 后隔离 git 身份与全局 config，清掉继承的 `DSH_HOME`/`DSH_PROFILE_DIR`/`DSH_PROFILE`/`DSH_INSTALL_DIR`/`DSH_NODE_EXECUTABLE`（防止误绑用户真实 profile，或让安装调用到宿主的 CLI），并 re-export `paths` 的辅助函数。
- `support/fixtures.js`：`PATCH_A`、`PATCH_B`、`packageJson()`、`pluginManifest()`、`LOCKFILE`、`WORKSPACE`。
- `support/profile.js`：`seedProfile()`（`plugins` 会写入 `node_modules/<name>/package.json`）、`makeDevice()`（带 engine；可用 `{ dshVersion, platform, arch }` 固定兼容性判定的运行时）、`makeProfile()`（只建文件，供 host 测试）、`readProfile()`、`writeProfile()`、`removeProfile()`、`profilePath()`、`readStateFile()`、`writeStateFile()`（把 `state.json` 打补丁，用来把自动上传的到期时间改到过去）。
- `support/remote.js`：`makeBareRemote()`、`makeRemoteWithCommit()`、`remoteShow()`、`remoteHeads()`、`remoteBranchExists()`、`syncRepoDir()`、`dropRemoteFile()`。
- `support/webdav.js`：integration 与端测专用（unit 不许起 HTTP）；`startWebdav({ username, password, root })` 在动态端口的 `127.0.0.1` 上起一个假 WebDAV 服务器，`root` 是它的存储目录（用 `makeRoot()` 创建；省略则自建临时目录并在 `close()` 时删掉），返回 `url`、`port`、`root`、请求日志 `log`、`close()` 与 `reset()`；`failNext(method, status)` / `failPath(pathPrefix, status)` 注入下一次 / 指定路径前缀的失败，用来覆盖认证失败（401/403）、方法不支持（405/501）、写入冲突（409/412/423）与空间不足（413/507）等分类。
- `support/wait.js`：`waitFor(predicate, { timeoutMs, intervalMs, label })`。
- `support/host.js`：`fakeContext()`、`startPlugin()`（可传 `{ installAnchor }` 让 Host 读到固定的 DSH 版本）、`call()`、`callRaw()`、`waitForLog()`。
- `support/dsh.js`：端测专用；`findDsh()`、`freePort()`、`installBundle()`、`bootHost()`、`stopHost()`、`api()`、`dumpConfig()`、`bootUrl()`。

规则：

- 临时目录一律 `makeRoot()` 创建、`cleanupRoot()` 清理；每个 `test()` 用 `t.after()` 注册清理，suite 用 `after()`。排障时用 `TEST_KEEP_TMP=1` 保留并打印路径。
- integration 文件必须 import `support/env.js`；端测**不要** import 它（避免影响 `dsh plugin` 的 pnpm/git 行为）。
- 任何测试不得使用 `~/.dsh`、用户真实 profile 或固定端口。
- 假 WebDAV 服务器同样只用动态端口并监听 `127.0.0.1`，存储目录挂在临时根下；测试结束必须 `close()`（用 `t.after()` 注册），不要跨用例复用一个实例。
- 不要依赖开发者全局 git config；`env.js` 已把 `GIT_CONFIG_GLOBAL` 指向空文件。

## 稳定性

- 禁止固定 `setTimeout` 等待；用 `waitFor()` 轮询状态（文件、日志、远端分支）。
- 不依赖测试执行顺序；每个文件独立进程，不能跨文件共享可变状态。
- 断言消息写清楚“用户看到的行为”，失败时无需读实现即可判断哪条语义坏了。
- 覆盖 `ok: false` / `blocked` 分支时，同时断言 profile 未被写坏。
- 时间相关测试给足超时（如自动上传 30s），但用轮询而非 sleep 占满。

## 端测（E2E）

- 只有 `DSH_E2E=1`（由 `test/e2e/e2e.env` 注入）才执行；未设置时整组 skip。显式执行但找不到 `dsh` 时必须失败并给出安装/`DSH_BIN` 提示，不能静默通过。
- 单个 lab 根目录，两个 `DSH_HOME` 都在根下；每条 `dsh` 命令显式传 `DSH_HOME`，并清掉继承的 `DSH_PROFILE_DIR`/`DSH_PROFILE`/`DSH_INSTALL_DIR`/`DSH_NODE_EXECUTABLE`（`support/dsh.js` 的 `labEnv`），启动前用 `assertTempPath` 校验。`labEnv` 还把 pnpm store 指向该 home 下的 `pnpm-store`，所以 bundle 安装和下载触发的 profile 安装都不碰用户共享 store。
- 动态端口（`freePort()`），不要用 3099/3100；启动后轮询 `/settings-sync/api` 的 status。
- Web Host 启动后先用 URL 里的 token 换一个会话 cookie，`support/dsh.js` 会自动完成这一步并带上 cookie；需要手工 curl 时也要先访问 `/?token=...`。
- 结束用 `stopHost()`（SIGTERM → 5s → SIGKILL）；实例以 detached + unref 启动，normal 模式必须显式停掉，keep 模式则让实例活过测试进程；进程退出时按进程组兜底清理；失败时保留 lab 并打印日志路径。
- 人工 GUI 验证：`DSH_E2E_KEEP=1 pnpm test:e2e` 后打开两个实例 URL，在 **设置 → 配置同步** 检查：当前环境常驻显示、环境标题旁的问号悬浮即显示说明气泡、点击后保持显示且与悬浮态样式一致（再次点击或点击别处收起，Esc 仍归设置页）、环境下拉（切换只在这里发生；点加号加入后当前环境不变、需要在这里选中）、**创建环境** 与 **重命名环境** 并排（创建按钮在重命名右边）且弹窗可用（名称必填、分支名可选且留空按名称派生、填了就原样使用、非法分支名在表单内就地提示且不登记/不关窗、创建成功后先弹“是否切换”确认：切换过去走正常切换并可能出现未上传改动的询问，留在当前环境则当前通道不变）、**远端可加入的环境** 每行只用一个状态图标（加号 = 加入、绿色对勾 = 已在本机、圆加斜线 = 名字已被占用且不可加入，三者同一套无边框画法，加号只在 hover/focus 时出现底色）、后两者悬浮即给出原因、状态图标右侧的垃圾桶删除该行环境（本机已有 → 本机删除对话框，默认保留远端分支；只在远端 → 「删除远端环境」对话框，未勾选「确认删除远端分支」时「移除」禁用）、环境卡片上不再有独立的「删除环境」按钮、加入被拒时文案显示在该行下方而不是只在页面底部、重命名环境可用、仓库卡片不显示工作树路径、“上传到 <环境>”与目标环境提示正确、未选环境时三个动作禁用并提示、上传按钮下方写明目标环境与分支、远端/分支显示正确、状态与按钮可用、分支最新提交说明过长时截断且悬浮可看完整、首次下载确认框内容完整、回滚提示正确、**插件数据** 列表与浏览框可用（目录进出、选文件、选当前目录）、**版本历史** 列表（时间 · 短哈希与兼容性标记，起始/结束日期与三个判定勾选、**筛选**/**全部版本**、范围内空结果与扫描上限提示）与回溯确认框可用（正常/冲突/未知状态、冲突详情、写入/删除清单、漂移提示、强制回溯勾选）、**查看差异** 对话框可用（版本自身的差异：文件清单与增删行数、二进制提示、patch 的增删着色与滚动、截断提示）、**待同步差异**（待同步清单下方的 **View diff**）与回溯确认框内的差异都默认折叠：摘要展开是文件清单，点某个文件才出它自己的 patch，二进制或被上限丢弃的文件行不可展开，回落有「改动过大」提示、下载冲突版本时的 **仍然下载** 确认、告警弹窗文案完整、明暗主题下颜色与间距正常；下载后确认设置页显示「依赖已安装。」、没有安装失败提示，且 **插件数据 → 参考清单** 里能看到「全局指令 · AGENTS.md」并能加入；另外打开插件详情页，确认中/英文分别显示 `README-zh.md` / `README.md` 的正文。自动端测不声称验证了渲染页，也不引入浏览器 mock/renderer。

## 写测试的流程

1. 先写会失败的用例，再改产品代码；不要为了让测试通过而放宽断言。
2. 从公开入口测（engine 的 `createEngine`、`apply` 的 HTTP 路由），不直接碰内部函数。
3. 产品行为需要新导出才可测时，先在本文件记录理由，再改接口。
4. 同一行为若 unit 与 integration 都能覆盖，优先 unit；integration 只验证跨模块/真实 git 语义；E2E 只验证真实进程与安装链路。
5. 提交前跑 `pnpm check`（含 `pnpm docs:check`）；涉及 host 行为时再跑 `pnpm test:e2e`。

## 质量闸门

- 覆盖率：行 ≥ 90%、分支 ≥ 80%、函数 ≥ 85%（`pnpm test:coverage`）。`client.js` 是浏览器脚本，Node 覆盖率无法插桩，由 `test/unit/client-contract.test.js` 静态契约覆盖；`scripts/version-check.js` 与 `scripts/docs-check.js` 同样不在采集范围（`--test-coverage-include` 只含 `lib/**` 与 `index.js`），分别由 `test/unit/version-check.test.js`、`test/unit/docs-check.test.js` 覆盖。
- 当前基线：单测 + 集成测 378 个用例（约 37s，并行；同步后端新增 unit 29 = `webdav-tree` 12 + `backends` 9 + `client-contract` 8，integration 22 = `webdav-backend` 13 + `engine-webdav` 9）；端测 11 个用例（约 25s；新增 `test/e2e/webdav-two-device.e2e.js` 一个 WebDAV 双实例用例）；覆盖率行 94.2 / 分支 83.1 / 函数 91.7。用例数或耗时明显变化时更新本段；其他文档不重复这些数字。
- WebDAV 后端的用例分布在 `test/unit/webdav-tree.test.js`（纯函数）、`test/unit/backends.test.js`（后端共享助手与能力位）、`test/integration/webdav-backend.test.js`（HTTP 与失败分类）与 `test/integration/engine-webdav.test.js`（引擎的跨后端语义）；端测见 `test/e2e/webdav-two-device.e2e.js`；用例数与覆盖率基线统一回填在上一条，不在其他文档重复。
- 不提交 `test.only`、无理由的 `skip`、调试 `console.log`、临时目录或 `TEST_KEEP_TMP` 产物。
- 新增/删除命令、层或 helper 时，同批更新本文件；命令说明见 `@../AGENTS.md`（§环境与命令）。
- 不创建 `test/README.md`；测试规范只维护本文件。
