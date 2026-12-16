| 项 | 内容 |
| --- | --- |
| 状态 | 待合并（分支 `test/playwright-ui-framework`；`pnpm check`、`pnpm test:ui`（本机 Chrome）与 act 本地运行 CI workflow 均通过） |
| 日期 | 2026-12-14 |
| 需求 | 无独立 PRD：测试基础设施改动，不改变产品行为；目标是引入 Playwright UI 自动化框架并定好编写标准 |
| 范围 | `@playwright/test` devDependency、`playwright.config.js`、`test/support/ui/`（fixture 与页面对象）、`test/ui/` 冒烟用例、UI 层静态契约单测、`pnpm test:ui*` 命令、`test/AGENTS.md` §UI 自动化 与根 `AGENTS.md` 的同步更新 |
| 不做 | 业务交互用例（创建/切换环境、上传/下载、回溯等，后续逐批补）；视觉回归截图比对；多浏览器矩阵；从 §端测（E2E）人工清单移除条目（冒烟用例未覆盖其中任何一条完整检查项） |

# Playwright UI 自动化框架：设计与实施

## 决策记录

### D-1 用 `@playwright/test`，只限 UI 层

- 依据：e2e 层明确不验证渲染页，§端测（E2E）的人工 GUI 清单越来越长，只能靠人工。Playwright 自带 runner、web-first 断言、trace 与 `addLocatorHandler`，能直接驱动真实 DSH Web 页面。
- 落法：只作 devDependency，只给 `test/ui/` 用；unit / integration / e2e 仍只用 `node:test`。根 `AGENTS.md` 的不变量同批放宽为「lint 工具 + UI 自动化框架」。
- 被否方案：用 `node:test` + `playwright-core` 自己写 runner。会失去 fixture 作用域、trace、报告与重试，等于重造 `@playwright/test`。
- 被否方案：jsdom / 组件级渲染 `client.js`。它依赖 DSH 的 ModuleLoader、slots 与外壳样式，脱离真实 Host 的渲染证明不了用户看到的页面，且违背「不引入浏览器 mock/renderer」。

### D-2 被测对象是真实 DSH 实例，复用 `test/support/dsh.js`

- 依据：e2e 层已经有隔离 home、`link:` 安装、动态端口、token 换 cookie、进程组清理的完整实现。
- 落法：worker 级 fixture `dsh` 调 `makeRoot` → `installBundle` → `bootHost`，结束时 `stopHost` + `cleanupRoot`；浏览器用 `bootUrl()` 打印的带 token 地址登录。`DSH_E2E_KEEP=1` 与 e2e 层一样保留现场。
- 被否方案：test 级实例。每个用例都装 bundle、起 DSH，单用例要多花十几秒；需要干净状态的用例可以自己声明 test 级 fixture。

### D-3 用例 → fixture → 页面对象 三层

- 依据：DSH 外壳的 class 是构建哈希，文案与结构会随 DSH 版本变化；定位器散在用例里，外壳一改就要改所有用例。
- 落法：用例只从 `test/support/ui/fixtures.js` 取 `test` / `expect` 与页面对象；定位器只在 `test/support/ui/pages/`；外壳只建模到达设置页所需的最少控件（`ShellPage`），本插件区块是 `SettingsSyncPage`。
- 定位用 role + accessible name，文案取 `client.js` 的 `EN` 表，配置固定 `en-US`。

### D-4 首启弹窗由 `ShellPage.open()` 确定性关闭

- 依据：无凭据的 home 每次加载都会弹出 Get started（`loginTitle`，DSH 在账号未登录时总是渲染该弹窗），全新 home 首屏还会先弹 Preview Notice。两者都是 modal，弹出期间点击被 mask 拦下（实测 `element is inert`、`element was detached`）。
- 落法：`open()` 先等第一个可见弹窗出现，再轮询「关掉看得到的那个，直到没有可见 `[role=dialog]`」。可见性是判断依据，因为 DSH 把已关闭的弹窗留在 DOM 里，按数量判断会永远不归零。
- 被否方案：`page.addLocatorHandler`。它会等被拦截的弹窗隐藏才继续；两个弹窗前后脚到达时，第二个在 handler 完成前又盖上来，等待永不结束（实测 `--repeat-each=4` 8 个用例全挂）。
- 被否方案：预写 DSH 的「已读」状态文件或 localStorage。依赖 DSH 内部存储格式，升级即失效。
- 被否方案：按固定时间等首屏稳定。命中率取决于机器，换 CI 就会变。

### D-5 规则用单测静态守住，UI 层不进 `pnpm test`

- 依据：UI 层需要 `dsh` 与浏览器，不适合每次 `pnpm test` / CI 都跑；但「不 sleep、不按 class 选、只从 fixtures 导入」这类硬规则不应只靠评审。
- 落法：`test/unit/ui-layer.test.js` 在 `pnpm test` 里扫 `test/ui/` 与 `test/support/ui/`；`playwright.config.js` 开 `forbidOnly`。

### D-6 浏览器：默认 Playwright Chromium，可切本机 Chrome

- 依据：本机网络下载 Chromium 失败过一次；本机 Chrome 可直接用。
- 落法：`UI_BROWSER_CHANNEL=chrome` 切到本机 Chrome；`pnpm test:ui:install` 下载 Playwright Chromium。

### D-7 UI 层进 CI：独立 `ui` job，钉住 DSH 版本

- 依据：UI 用例只在本机跑，设置页回归要到人工验收才暴露。
- 落法：`ci.yml` 新增 `ui` job（`needs: lint`，与 `test` 并行）：Node 24（DSH 要求）；`pnpm add --dir $RUNNER_TEMP/dsh @deepseek-ai/dsh@$DSH_VERSION`，用 `--allow-build` 只放行 DSH 的原生模块（`@deepseek-ai/dsh-subprocess-local`、`koffi`、`node-pty`、`protobufjs`），经 `DSH_BIN` 交给 fixture；按 Playwright 版本缓存 `~/.cache/ms-playwright`，命中缓存时只补系统库；失败上传 `test-results/`。
- 被否方案：跟随 DSH 最新版（`@next`）。外壳一改 CI 就红，且与本 PR 无关；钉版本让升级成为有意的改动。
- 被否方案：并入 `test` job。`test` 用 Node 22 验证插件下限，DSH 需要 Node 24，两者不能共用一个 Node。

## 架构与数据流

```
test/ui/*.ui.js ──uses──▶ test/support/ui/fixtures.js ──▶ dsh (worker): makeRoot → installBundle → bootHost
                                    │                                     │
                                    └──▶ shell / settingsSync (test) ◀────┘ loginUrl
                                              │
                                              ▼
                               test/support/ui/pages/*.js（定位器、多步操作）
```

## 实施步骤

1. `pnpm add -D @playwright/test`，新增 `test:ui*` 命令，`.gitignore` / ESLint 忽略 `test-results/`。
2. `playwright.config.js`：`testDir: test/ui`、`testMatch: **/*.ui.js`、单 worker、`forbidOnly`、失败保留 trace 与截图、HTML 报告写到 `test-results/ui-report/`。
3. `test/support/ui/fixtures.js` 与 `pages/shell.js`、`pages/settings-sync.js`。
4. `test/ui/settings-sync-smoke.ui.js` 两个冒烟用例。
5. `test/unit/ui-layer.test.js` 静态契约。
6. `test/AGENTS.md` 新增 §UI 自动化，根 `AGENTS.md` 更新不变量、仓库结构、命令、开发流程与变更矩阵。

## 风险与回滚

- DSH 外壳改版（菜单名、首启弹窗）会让冒烟用例失败：修 `pages/shell.js` 一处。
- 回滚：删除 `test/ui/`、`test/support/ui/`、`playwright.config.js`、`test/unit/ui-layer.test.js` 与 devDependency，还原两份 AGENTS 的对应段落；产品代码没有改动。

## 验收对照

- `UI_BROWSER_CHANNEL=chrome pnpm test:ui`：2 个冒烟用例通过。
- `pnpm check`：lint、文档校验、单测与集成测通过（含 UI 层静态契约）。
- `act pull_request -W .github/workflows/ci.yml -j ui`：本地跑通 `ui` job（装 DSH、装 Chromium、2 个用例通过）。
- `pnpm pack --dry-run`：`playwright.config.js`、`test/`、`test-results/` 不进包。
