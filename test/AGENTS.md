# AGENTS.md — 测试

本文件是测试编写细则的**单一事实源**。命令、环境与门禁见 `@../AGENTS.md`（§环境与命令），文档职责与引用规范见 `@../AGENTS.md`（§文档职责）。根 `AGENTS.md` 要求写测试前先加载本文件。

## 技术栈

- `node:test` + `node:assert/strict`，不引入 Vitest/Jest 等依赖。
- UI 层例外：渲染页的浏览器自动化用 `@playwright/test`（devDependency），只用于 `test/ui/`，规则见 §UI 自动化。unit / integration / e2e 仍只用 `node:test`。
- ESM（`"type": "module"`）；ESLint 10 扁平配置（`eslint.config.js`）负责 lint。
- 测试只放在 `test/` 下，不 colocate 到 `lib/`（`package.json` 的 `files` 会发布 `lib/`）。

## 分层与命名

| 层 | 目录 | 边界 |
| --- | --- | --- |
| unit | `test/unit/` | 不 spawn git、不起 HTTP、不启 DSH；允许临时目录与仓库内脚本 |
| integration | `test/integration/` | 真实 git / 假 WebDAV 服务 / 临时 profile / 假 Cordis 上下文与 HTTP 请求 |
| e2e | `test/e2e/` | 真实 `dsh` 进程、真实 plugin install、真实 HTTP |
| ui | `test/ui/` | 真实 `dsh` 进程 + 真实浏览器（Playwright）操作渲染后的设置页 |

- 单测/集成测文件命名 `*.test.js`；端测命名 `*.e2e.js`，由 `test:e2e` 的 glob 匹配；UI 用例命名 `*.ui.js`，由 `playwright.config.js` 的 `testMatch` 匹配。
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
- `support/dsh.js`：端测与 UI 层专用；`findDsh()`、`freePort()`、`installBundle()`、`bootHost()`、`stopHost()`、`api()`、`dumpConfig()`、`bootUrl()`、`logTail()`。
- `support/ui/fixtures.js`：UI 层专用；导出 `test` 与 `expect`，提供 worker 级 `dsh`（隔离 home + 已装 bundle + 已启动实例，含 `loginUrl`、`port`、`home`、`root`）与用例级 `shell`、`settingsSync` 页面对象。
- `support/ui/pages/`：页面对象（Page Object）。`shell.js` 是 DSH 外壳（登录、关闭首启提示、打开设置），`settings-sync.js` 是本插件的设置区块。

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
- 人工 GUI 验证：`DSH_E2E_KEEP=1 pnpm test:e2e` 后打开两个实例 URL，在 **设置 → 配置同步** 检查：当前环境常驻显示、环境标题旁的问号悬浮即显示说明气泡、点击后保持显示且与悬浮态样式一致（再次点击或点击别处收起，Esc 仍归设置页）、环境下拉（切换只在这里发生；点加号加入后当前环境不变、需要在这里选中）、**创建环境** 与 **重命名环境** 并排（创建按钮在重命名右边）且弹窗可用（名称必填、分支名可选且留空按名称派生、填了就原样使用、非法分支名在表单内就地提示且不登记/不关窗、创建成功后先弹“是否切换”确认：切换过去走正常切换并可能出现未上传改动的询问，留在当前环境则当前通道不变）、**远端可加入的环境** 环境名后按需显示 ↑待上传 / ↓待下载 的版本数（列表下方有图例）、每行只用一个状态图标（加号 = 加入、绿色对勾 = 已在本机、圆加斜线 = 名字已被占用且不可加入，三者同一套无边框画法，加号只在 hover/focus 时出现底色）、后两者悬浮即给出原因、状态图标右侧的垃圾桶删除该行环境（本机已有 → 本机删除对话框，默认保留远端分支；只在远端 → 「删除远端环境」对话框，未勾选「确认删除远端分支」时「移除」禁用）、环境卡片上不再有独立的「删除环境」按钮、加入被拒时文案显示在该行下方而不是只在页面底部、重命名环境可用、仓库卡片不显示工作树路径、“上传到 <环境>”与目标环境提示正确、未选环境时三个动作禁用并提示、上传按钮下方写明目标环境与分支、远端/分支显示正确、状态与按钮可用、分支最新提交说明过长时截断且悬浮可看完整、首次下载确认框内容完整、回滚提示正确、**插件数据** 列表与浏览框可用（目录进出、选文件、选当前目录）、**版本历史** 列表（时间 · 短哈希与兼容性标记，起始/结束日期与三个判定勾选、**筛选**/**全部版本**、范围内空结果与扫描上限提示）与回溯确认框可用（正常/冲突/未知状态、冲突详情、写入/删除清单、漂移提示、强制回溯勾选）、**查看差异** 对话框可用（版本自身的差异：文件清单与增删行数、二进制提示、patch 的增删着色与滚动、截断提示）、**待同步差异**（待同步清单上方的 **View diff**）与回溯确认框内的差异都默认折叠：摘要展开是文件清单，点某个文件才出它自己的 patch，二进制或被上限丢弃的文件行不可展开，回落有「改动过大」提示、下载冲突版本时的 **仍然下载** 确认、告警弹窗文案完整、明暗主题下颜色与间距正常；下载后确认设置页显示「依赖已安装。」、没有安装失败提示，且 **插件数据 → 参考清单** 里能看到「全局指令 · AGENTS.md」并能加入；另外打开插件详情页，确认中/英文分别显示 `README-zh.md` / `README.md` 的正文。`test/e2e/` 不声称验证了渲染页，也不引入浏览器 mock/renderer；渲染页的自动化只在 UI 层（§UI 自动化）。这份清单里被 UI 用例覆盖的条目，在用例落地的同一批从清单移除。

## UI 自动化

UI 层用 Playwright 驱动**真实 DSH Web 实例里渲染出来的设置页**。它补的是 e2e 层明确不做的那部分（渲染、交互、文案、禁用态），不替代 HTTP 层的行为测试。

### 目录与职责

| 路径 | 职责 |
| --- | --- |
| `playwright.config.js` | 唯一配置：`testDir`、`testMatch`、超时、reporter、trace/截图策略、浏览器 |
| `test/ui/<区域>-<主题>.ui.js` | 用例；只写用户可见的步骤与断言 |
| `test/support/ui/fixtures.js` | 唯一 fixture 入口：实例生命周期与页面对象注入 |
| `test/support/ui/pages/<页面>.js` | 页面对象：定位器与多步操作；一个页面或一个区块一个类 |
| `test-results/`（gitignore） | 失败截图、trace、HTML 报告（`test-results/ui-report/`） |

### 用例规则

- 用例只从 `../support/ui/fixtures.js` 导入 `test` / `expect`，不直接 import `@playwright/test`；需要新的前置状态时加 fixture，不在用例里起实例或改 profile。
- 用例不直接写 `page.locator()` / `page.getBy*()`：定位器放进页面对象，用例只调页面对象的属性与方法。断言（`expect`）留在用例里，页面对象不做断言。
- 定位优先级：`getByRole`（带 accessible name）→ `getByLabel` / `getByPlaceholder` → `getByText` → `getByTestId`。禁止按 CSS class 选（DSH 外壳的 class 是构建哈希，插件的 class 是样式实现）。确需 test id 时在 `client.js` 加 `data-testid`，并同批记入本节。
- 文案定位用 `client.js` 的 `EN` 表里的英文；配置固定 `locale: 'en-US'`。`client.js` 改文案时同批改页面对象，只改页面对象一处。中文文案的覆盖另写专门用例，在用例里新建 `zh-CN` context，不改全局 locale。
- 禁止 `waitForTimeout` 与固定 sleep；用 web-first 断言（`toBeVisible`、`toHaveText`…）或 `locator.waitFor()` 等状态。
- 会挡住点击的外壳弹窗（首启 Preview Notice、无凭据 home 的 Get started）由 `ShellPage.open()` 统一关掉，不在用例里各自处理。做法是「等第一个弹窗出现 → 关掉看得到的那个 → 轮询到没有可见 `[role=dialog]`」：两个弹窗都在首屏之后才到，顺序不固定。不要用 `page.addLocatorHandler`：它要求被拦截的弹窗先消失才继续，两个弹窗排队时这个等待会卡死；也不要按固定时间等待。关闭状态以**可见**的 `[role=dialog]` 为准，DSH 会把已关闭的弹窗留在 DOM 里。
- 测试名同其它层：完整英文句子描述用户可见行为；`test.describe` 按页面或区块分组。断言消息写用户看到的行为（`expect(locator, '...')`）。
- 只验证本插件拥有的界面。DSH 外壳只建模“到达设置页”所需的最少控件；外壳改版导致的失败修在 `pages/shell.js`。
- 同一行为能在 HTTP 层（integration / e2e）证明时就不写 UI 用例；UI 用例证明的是“用户在页面上能看到、能操作”。需要远端或数据前置时，优先在 fixture 里通过 `support/dsh.js` 的 `api()` 或文件准备，而不是在页面上点出来。
- 不做截图像素比对（视觉回归）：字体与平台差异会让它不稳定；需要时另立决策再引入。

### 隔离与运行

- 每个 worker 一个 lab：`makeRoot('ui-w<n>')` 下的独立 `DSH_HOME`，`installBundle()` 以 `link:` 装入本仓库，`bootHost()` 在 `freePort()` 的动态端口启动（`--no-open`）；结束 `stopHost()` + `cleanupRoot()`。与 e2e 层同一套 `support/dsh.js`，不使用 `~/.dsh`、固定端口或日常实例（3080）。
- worker 内的用例共享同一实例，所以用例不能依赖执行顺序，也不能留下影响其它用例的状态；会改配置或同步状态的用例必须自带还原，或改用 test 级 fixture 起独立实例。
- 当前 `workers: 1`：每个 worker 一个 DSH 实例，成本高；用例多到需要并行时再调大，并同批更新本节。
- 浏览器：默认用 Playwright 自带的 Chromium（`pnpm test:ui:install` 下载）；本机已装 Chrome 时可用 `UI_BROWSER_CHANNEL=chrome pnpm test:ui` 免下载。
- 需要本机 `dsh`（或 `DSH_BIN`）；找不到时 `dsh` fixture 直接失败并提示，不静默跳过。`DSH_E2E_KEEP=1 pnpm test:ui` 保留实例与 lab 并打印登录地址，供人工查看。
- 排障：`pnpm test:ui:headed` 看浏览器、`pnpm test:ui:debug` 逐步执行、`pnpm test:ui:report` 打开 HTML 报告；失败用例自动保留 trace（`pnpm exec playwright show-trace <trace.zip>`）。
- CI：`.github/workflows/ci.yml` 的 `ui` job 在 lint 之后跑 `pnpm test:ui`。它用 Node 24（DSH 的 `engines.node`）、把 `DSH_VERSION` 钉住的 `@deepseek-ai/dsh` 装进 `$RUNNER_TEMP/dsh` 并经 `DSH_BIN` 交给 fixture（只放行 DSH 原生模块的构建脚本），按 Playwright 版本缓存 Chromium，失败时上传 `test-results/`（报告与 trace，保留 7 天）。升级 DSH 时改 `DSH_VERSION`，外壳变了同批改 `pages/shell.js`。
- `pnpm test` 不跑 UI 层（它需要 `dsh` 与浏览器）；`test/unit/ui-layer.test.js` 在 `pnpm test` 里静态守住本节的硬规则（fixture 入口、不 sleep、不按 class 选、用例不直接写定位器、无 `test.only`）。涉及设置页的改动在提交前跑 `pnpm test:ui`。

### 新增一个 UI 用例

1. 先确认 HTTP 层测不到（渲染、交互、文案、禁用态）。
2. 页面对象里没有的控件，先在 `test/support/ui/pages/` 补定位器或操作方法。
3. 在 `test/ui/` 下新建或扩充 `<区域>-<主题>.ui.js`，从 fixtures 取 `shell` / `settingsSync`。
4. 跑 `pnpm test:ui` 通过，再跑 `pnpm test` 确认静态契约；若覆盖了 §端测（E2E）人工清单里的条目，同批从清单移除。

## 写测试的流程

1. 先写会失败的用例，再改产品代码；不要为了让测试通过而放宽断言。
2. 从公开入口测（engine 的 `createEngine`、`apply` 的 HTTP 路由），不直接碰内部函数。
3. 产品行为需要新导出才可测时，先在本文件记录理由，再改接口。
4. 同一行为若 unit 与 integration 都能覆盖，优先 unit；integration 只验证跨模块/真实 git 语义；E2E 只验证真实进程与安装链路。
5. 提交前跑 `pnpm check`（含 `pnpm docs:check`）；涉及 host 行为时再跑 `pnpm test:e2e`。

## 质量闸门

- 覆盖率：行 ≥ 90%、分支 ≥ 80%、函数 ≥ 85%（`pnpm test:coverage`）。`client.js` 是浏览器脚本，Node 覆盖率无法插桩，由 `test/unit/client-contract.test.js` 静态契约覆盖；`scripts/version-check.js` 与 `scripts/docs-check.js` 同样不在采集范围（`--test-coverage-include` 只含 `lib/**` 与 `index.js`），分别由 `test/unit/version-check.test.js`、`test/unit/docs-check.test.js` 覆盖。
- UI 层基线：`test/ui/settings-sync-smoke.ui.js` 7 个冒烟用例（设置导航能打开本区块，标题旁的 GitHub 图标在新标签页打开仓库；环境 / 远端同步 / 离线归档 / 插件数据四张卡片与同步按钮都渲染；同步动作是图标，悬浮显示名称，禁用时也显示；版本历史默认收起、点开才出现列表控件；连接设置在未配置远端时默认展开、可收起，远端同步标题旁的状态图标名称为「Not configured」；导出后出现在离线归档自己的版本历史里，归档目录选择框能打开与关闭；配置远端后「查找环境」在「远端可加入的环境」这一行上，点它不会把列表收起）与 `test/ui/plugin-data-recommended.ui.js` 1 个用例（推荐清单显示全局指令，未安装 dshmarket 时不显示 Plugin Market favorites），单 worker 约 26s（不含首次 bundle 安装）。图标按钮的名称在 `aria-label` 里，页面对象用 `getByRole('button', { name })` 定位，断言名称用 `toHaveAccessibleName`，不要用 `toHaveText`。
- 当前基线：单测 + 集成测 464 个用例（含 `test/unit/ui-layer.test.js` 4 个 UI 层静态契约）（约 40s，并行；离线归档：unit `zip` 9 + `archive` 12 + `archive-store` 6，integration `engine-archive` 13 + `engine-unrelated-history` 7 + `host-route` 1，client-contract 新增两版本库契约 2、合并失败文案契约 1、发现行计数与三处布局契约 2；兼容性修复：integration `engine-compat-repair` 9、client-contract 修复弹窗契约 1 与提示框不被裁切契约 1，以及 `compat` / `engine-compat` 覆盖第 2 版记录、平台、来源与 registry 补查）；Plugin Market favorites 推荐条目与按已安装插件过滤新增 unit 4 + integration 1，以及 `plugin-data-recommended.ui.js` UI 用例 1；端测 12 个用例（约 25s）；覆盖率行 94.3 / 分支 83.2 / 函数 90.5。用例数或耗时明显变化时更新本段；其他文档不重复这些数字。
- WebDAV 后端的用例分布在 `test/unit/webdav-tree.test.js`（纯函数）、`test/unit/backends.test.js`（后端共享助手与能力位）、`test/integration/webdav-backend.test.js`（HTTP 与失败分类）与 `test/integration/engine-webdav.test.js`（引擎的跨后端语义）；端测见 `test/e2e/webdav-two-device.e2e.js`；用例数与覆盖率基线统一回填在上一条，不在其他文档重复。
- 离线归档的用例分布在 `test/unit/zip.test.js`（zip 编解码、CRC、越界名、加密 / zip64 / 方法 / 截断、只读指定条目）、`test/unit/archive.test.js`（标记、profile、manifest 与数据摘要、命名空间）、`test/unit/archive-store.test.js`（命名规则、id 校验、列目录与缓存、查重、本机浏览）、`test/integration/engine-archive.test.js`（与远端互不干预、导出 / 加载 / 历史 / 差异 / 回溯 / 两个回滚栈与覆盖检查 / 拒绝 / 离线）、`test/integration/engine-unrelated-history.test.js`（本机快照库与远端没有共同历史时采用远端、版本历史列全、刚加入的环境打开列表先取一次远端、合并失败不报“已是最新”、之后的归档回溯能看到差异）与 `test/integration/host-route.test.js`（归档动作与 `browseFs` 的路由转发）；UI 冒烟覆盖归档卡片、归档历史与目录选择框。
- 不提交 `test.only`、无理由的 `skip`、调试 `console.log`、临时目录或 `TEST_KEEP_TMP` 产物。
- 新增/删除命令、层或 helper 时，同批更新本文件；命令说明见 `@../AGENTS.md`（§环境与命令）。
- 不创建 `test/README.md`；测试规范只维护本文件。