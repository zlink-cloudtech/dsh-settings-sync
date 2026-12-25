# AGENTS.md — dsh-settings-sync

DSH（DeepSeek Harness）bundle：把一个 profile 的配置与用户挑选的插件数据存进 git 仓库或 WebDAV 集合，让多台设备之间上传与下载。本文件是 agent 开发本插件的入口：文档地图、结构、不变量、命令、开发流程、发布与文档治理。用户行为细节见 [README.md §How sync works](README.md#how-sync-works) 与 [README.md §Sync backends](README.md#sync-backends)。

## 文档地图

| 文档 | 读者 | 负责 | 进 npm 包 |
| --- | --- | --- | --- |
| `README.md` | 使用者 | 行为与用法的规范来源（英文手册，也是 en 详情页） | 是 |
| `README-zh.md` | 中文使用者 | `README.md` 的中文镜像（也是 zh 详情页） | 是 |
| `AGENTS.md` | agent / 维护者 | 本文件：开发入口 | 否 |
| `test/AGENTS.md` | 测试编写者 | 测试细则唯一事实源 | 否 |
| `.agents/notes/` | agent / 维护者 | 需求与设计记录：一个需求一份 PRD/plan，规则见 §Notes | 否 |
| `locale/*.json` | 插件列表 | `title`、1 句 `description`、`meta.detail` 路径 | 是 |

`README.md` 是行为的规范来源，`README-zh.md` 必须与它结构一致（标题层级、代码块、表格结构一一对应），不引入新事实。`locale/en.json` 的 `meta.detail` 指向 `README.md`，`locale/zh.json` 指向 `README-zh.md`；DSH 按语言链选详情页文档，声明的文件缺失会直接报错。

## 仓库结构

| 路径 | 作用 |
| --- | --- |
| `index.js` | Host 半区：绑定 profile、注册 `/settings-sync/api`、按当前环境监听 profile 目录并按小时/天间隔自动上传、应用配置后调起 profile 安装、切换/创建/删除环境后重读自动上传状态 |
| `client.js` | Client 半区：设置页 `settings.section`，只与本插件同源路由通信 |
| `lib/engine.js` | 同步引擎：按环境分桶的状态与 worktree、快照、reconcile、镜像应用、备份/回滚、版本历史与回溯、漂移锚点、环境发现与加入 |
| `lib/environments.js` | 环境模型（纯函数）：显示名校验、`env/<slug>` 分支生成、环境列表归一化与旧状态迁移、worktree 目录命名 |
| `lib/compat.js` | 插件兼容性：按 `engines.dsh` / DSH peer / 平台限制（`os`、`cpu`、`dsh.bundle.platforms`）/ 本地路径来源判定快照是否能在本机运行 |
| `lib/compat-repair.js` | 兼容性修复（纯函数 + 只读 registry 查询）：每个被拒插件的替换 / 移除 / 豁免选项、可接受全部插件的 DSH 版本、对快照副本的本机改写、解析 DSH 安装拒绝信息 |
| `lib/registry.js` | 只读 registry 查询：在 profile 目录里跑 `pnpm view`，限定精确版本、超时、并发与缓存，永不抛错 |
| `lib/semver.js` | DSH 兼容性所需的 SemVer 范围解析与匹配（无运行时依赖） |
| `lib/data.js` | 插件数据路径：清单校验、目录树摘要、复制与镜像恢复、浏览列表（不 import DSH 包） |
| `lib/git.js` | git 子进程封装（非交互、超时、远端探测） |
| `lib/backends/index.js` | 后端 id（`git` / `webdav`）与能力位、共享助手：`BackendError`、URL 清洗与校验（拒绝 userinfo）、凭据脱敏、远端显示名、对外可见的配置（密码换成「已设置」标记） |
| `lib/backends/git.js` | git 远端传输：抓取与推送分支、列举/删除远端分支、ahead-behind、最新提交；快照语义仍在引擎 |
| `lib/backends/webdav.js` | WebDAV 传输：`PUT` / `GET` / `PROPFIND` / `MKCOL` / `DELETE`、`If-Match` 并发处理与失败分类（用 `node:http` / `node:https`，无运行时依赖） |
| `lib/backends/webdav-tree.js` | WebDAV 纯函数：镜像遍历、`index.json` 构建、上传/下载计划、Multistatus 解析 |
| `lib/zip.js` | 最小 zip 读写：CRC32、store / deflate、中央目录与 EOCD、只读指定条目（列目录用）、体积上限与条目名校验（不新增运行时依赖） |
| `lib/archive.js` | 离线归档布局与校验：`archive.json` 标记、manifest / profile / 文件与数据路径摘要、命名空间 |
| `lib/archive-store.js` | 归档目录（纯 fs，不碰 git）：命名规则、归档 id 校验、按标记与 manifest 列目录并缓存、同字节查重、本机目录浏览 |
| `lib/merge.js` | 按文件语义的合并（patch 行、package.json、lockfile） |
| `lib/diff.js` | 本机与目标配置之间的逐行差异与 patch 组装（纯函数，无 fs/git 依赖） |
| `lib/secrets.js` | 提交前凭据扫描 |
| `README.md` / `README-zh.md` | 英文 / 中文用户手册；分别是 en / zh 详情页正文 |
| `docs/screenshots/` | 手册里引用的界面截图，按用途与语言成对；随 README 一起进包 |
| `AGENTS.md` | 本文件：开发入口（不进包） |
| `test/` | 全部测试；编写测试前必须读 `test/AGENTS.md`（不进包） |
| `scripts/version-check.js` | `pnpm version:check <version>`：release 前校验 tag 与版本一致（不进包） |
| `scripts/docs-check.js` | `pnpm docs:check`：链接、图片、锚点、双语结构、`meta.detail` 与 `.agents/notes/` 归档校验（不进包） |
| `eslint.config.js` | ESLint 扁平配置；只声明代码真正用到的 Node / 浏览器全局（不进包） |
| `.github/workflows/` | `ci.yml`（main 的 PR/push：lint → 文档校验 → tests 与 UI tests 并行）与 `release.yml`（发布门禁见 §发布） |
| `.github/ISSUE_TEMPLATE/` | 设置页「反馈问题」预填的 GitHub issue 表单（`bug_report.yml`）与 `config.yml`；字段 `id` 必须与 `client.js` 预填逻辑一致（不进 npm 包，随仓库发布到 GitHub） |
| `.agents/notes/` | 需求与设计记录：`<type>/<YYYY-MM-DD>/<日期>-<prd\|plan>-<slug>.md`；不进 npm 包，规则见 §Notes |
| `locale/` | bundle 元数据文案与详情页路径 |
| `pnpm-lock.yaml` | 锁定 pnpm 版本与 lint / Playwright 的 devDependencies（没有运行时依赖）；不是被同步的 profile lockfile |
| `playwright.config.js` | UI 自动化层（`pnpm test:ui`）的 Playwright 配置；用例在 `test/ui/`，规则见 `test/AGENTS.md`（不进包） |
| `package.json` | 包清单：`files` 白名单、scripts、`dsh.bundle` / `dsh.client` |

## 不变量

- `lib/engine.js` 不 import 任何 DSH 包，可在没有可用 profile 的机器上直接驱动。
- 配置文件只读写 `SYNCED_FILES` 白名单；插件数据只读写配置里 `dataPaths` 列出的路径，且路径必须是 `$DSH_HOME` 内的相对路径。扩大任何一边的范围都等于改变产品语义，必须同批改测试与文档。
- 环境是逻辑隔离：一个环境只读写自己的分支与 worktree，锚点、回滚栈、待上传计时、`dataPaths` 按环境分桶；默认环境（`builtin`）沿用历史 worktree `settings-sync/repo`，其它环境在 `settings-sync/environments/<branch>/repo`。改动这套映射等于改变同步语义，必须同批改测试与文档。
- 环境是逻辑隔离，不是权限隔离：文档与设置页必须同时说明，不能把“看不串”写成“无权限读取”。
- 后端只负责「快照存到哪里」，快照语义仍归引擎：白名单、数据路径、manifest、锚点、回滚与三方合并与后端无关；本机镜像在两种后端下都是 git 仓库，历史、三方合并与回溯共用这份本地仓库，所以 WebDAV 后端同样需要本机 `git`。
- WebDAV 远端布局与提交点固定为 `<base>/<branch>/{index.json,manifest.json,profiles/<profile>/…}`，分支名里的 `/` 映射成嵌套目录，每段按 URL 编码；`index.json` 最后写入，作为提交点，所以别的设备永远读到完整快照；删除只针对远端 `index.json` 列出的路径，不碰该环境目录下的其它文件（上传中断留下的文件不在 index 中，不会被引用，也不会被删除）。
- 凭据只存本机 `$DSH_HOME/settings-sync/state.json`（`0600`），永不进入快照、manifest、远端、日志或错误文案；错误文案必须脱敏；带 userinfo 的地址一律拒绝并提示把账号填到独立字段。`webdavPassword` 不从 patch 行读取（`cordis.patch.yml` 在被同步白名单里），状态接口只回「是否已设置密码」，不回明文。
- git 后端的行为与存量配置不变：`config.backend` 缺省、以及无法识别的值都按 `git`；仓库地址、分支、环境=分支、历史/回溯/回滚与 ahead-behind 全部照旧，升级不需要迁移。
- 切换后端不改变快照语义：不自动上传，不删除另一个后端已同步的本机快照目录；本机有未上传改动时先确认。远端能力差异（无远端历史、无 ahead/behind、不支持自签证书）必须在界面降级说明，不能假装支持。
- 离线归档与远端同步是两套互不干预的版本库：归档目录（`config.archiveDir`，缺省 `$DSH_HOME/settings-sync/archives`，每台设备一个、不随环境）里的每个 `.zip` 是一个版本；导出、加载、回溯与归档回滚都不读写同步工作树、分支、漂移锚点、远端回滚栈或远端版本历史，远端操作也不读写归档目录与归档回滚栈。导出直接从 profile 生成快照（不经上传合并、不提交、不 fetch/push），仍做凭据扫描；加载只校验并按命名规则 `<profile>_<环境>_<YYYYMMDD-HHmmss>_<设备>.zip` 复制进目录，不应用。两边共用快照核心：`snapshotPlan`（行级比对、漂移、兼容性、行内差异）、`applyRows`（先备份再写，回滚点记下写后指纹）、`summarizeTreeDiff`（差异摘要与上限）与 `rollback`。
- 兼容性判定与 DSH 安装门禁同范围：每个直接依赖（`dependencies` / `devDependencies` / `optionalDependencies`）都参与，不论是否 bundle；记录为第 2 版，第 1 版缺的行在应用与回溯时用本机确切版本或 registry 补查，查不到为 `unknown`。registry 只在会改动包文件的应用及其预览里读，启动检查、状态轮询与版本列表不读。
- 冲突应用的修复只改本机写入的那份副本，不改仓库快照（结果带 `localOnly: true`），改动按普通本机修改走上传；修复由 Host 按 `token`（快照、本机 `package.json`、DSH 版本）重算并校验，豁免在第一次写入前通过 DSH 的 `setProfileVersionExemption` 授予，从不默认选中；插件不能切换 DSH，「切换 DSH 兼容版本」只给版本与命令。
- 应用后的 profile 安装失败时，引擎用这次应用自己的回滚点恢复配置并恢复漂移锚点，返回 `blocked: install-failed` 与解析出的被拒包；不得返回 `ok: true` 留下半套配置。
- `discoverEnvironments` 的 git 行带 `ahead`（本机有、远端没有的提交 = 待上传）与 `behind`（远端有、本机没有的提交 = 待下载）；从未取过的环境 `ahead: 0`、`behind` 为远端提交总数，WebDAV 行不带这两个字段。比较用本次 discovery 取到的远端 tip（另一环境的镜像缺该对象时才 fetch）。
- 版本历史的列表读本机快照库；该环境的本机快照库还没有任何提交且配置了远端时，`history` 先 `reconcile({ fetch: true })` 采用远端分支一次（失败只记 trace，列表为空），否则刚加入的环境会看到空列表。列表本身不再做其它远端读写。
- 远端快照库与远端没有共同历史（换仓库地址、远端重建）时，`reconcile` 不能合并：远端分支带配置快照就原样采用（`reset --hard FETCH_HEAD`，旧本机提示保留在本地 `superseded/<分支>-<哈希>` 分支下），没有快照则不动；合并无法完成时 `pull` 返回 `blocked: merge-failed`，不得退化成“already up to date”。
- 回滚分两个独立栈：远端栈按环境分桶（`environmentState[id].rollbackPoints`），归档栈是设备级的 `archiveRollbackPoints`；每个回滚点记下应用后的指纹 `after`，回滚前当前 profile 与它不符（lockfile 除外）就返回 `blocked: superseded` 并列出文件，只有 `confirm: true` 才继续。归档布局固定为 `archive.json` + `manifest.json` + `profiles/<profile>/…`；读取只接受本插件写出的 `.zip`（store / deflate、非加密、非 zip64、单卷），受单文件 256 MB / 解压合计 1 GB / 归档 512 MB 上限约束，并且不引入加密、签名或运行时依赖。
- 设置页只走本插件自己的同源路由，不依赖其他 Client 包。
- 不新增运行时依赖；devDependencies 只放 lint 工具（`eslint`、`@eslint/js`）与 UI 自动化框架（`@playwright/test`，只供 `test/ui/` 使用）；unit / integration / e2e 不引入测试框架依赖（`node:test` 已够用）。
- 包管理器是 pnpm（版本见 `package.json` 的 `packageManager`）；脚本、文档与命令统一用 pnpm，不要用 npm/npx，也不要提交 npm 生成的 lockfile。
- 任何命令或测试不得写入用户真实的 `$HOME/.dsh` 或 profile；需要 profile 时使用临时 `DSH_HOME`。
- 不要执行会准备用户 profile 的 `dsh` 子命令。`dsh --version` 安全；`dsh web --help`、`dsh --dump-config` 之类必须在显式 `DSH_HOME` 下运行。端测一律通过 `test/support/dsh.js` 启动。
- 不为了测试方便新增产品导出或放宽封装；确需改接口时先说明理由并同批记录到 `test/AGENTS.md`。
- 发布的 tarball 只含 `files` 白名单：两份 README、`docs/screenshots/`、`locale/*.json`、运行文件、patch 与 icon；`test/`、`scripts/`、`eslint.config.js`、`playwright.config.js`、`test-results/`、`AGENTS.md`、`.agents/` 不得进入。
- `.agents/notes/` 全部入库但不进 tarball：它是开发过程的记录，不是运行文件。笔记不写凭据、token、远端地址或 profile 原文，只写路径与字段名。

## 环境与命令

- Node ≥ 22.8（`package.json` 的 `engines.node`）；`pnpm lint` 需要 Node ≥ 22.13（ESLint 10 的要求，运行时下限仍是 22.8）。
- pnpm 版本见 `package.json` 的 `packageManager`；`pnpm-lock.yaml` 只锁工具版本，与被同步的 profile lockfile 无关。

| 命令 | 作用 |
| --- | --- |
| `pnpm lint` | ESLint（`eslint.config.js`，零 warning） |
| `pnpm docs:check` | 文档链接、内嵌图片、章节锚点、双语 README 结构与 `meta.detail` 校验 |
| `pnpm test` | 单测 + 集成测（不需要 `dsh`） |
| `pnpm test:unit` | 纯函数、导出面、设置页静态契约、文档门禁单测 |
| `pnpm test:integration` | 真实 git / 假 WebDAV 服务 + 临时 profile + 假 Host 上下文 |
| `pnpm test:e2e` | 真实 DSH 双设备端测（需要本机 `dsh`） |
| `pnpm test:ui` | Playwright UI 自动化：真实 DSH 实例 + 浏览器操作设置页（需要本机 `dsh` 与浏览器；本机 Chrome 可用 `UI_BROWSER_CHANNEL=chrome`） |
| `pnpm test:ui:install` | 下载 Playwright 自带的 Chromium（首次跑 `pnpm test:ui` 前） |
| `pnpm test:ui:headed` / `pnpm test:ui:debug` / `pnpm test:ui:report` | UI 用例的有头运行、逐步调试与 HTML 报告 |
| `pnpm test:coverage` | 覆盖率闸门（行 90 / 分支 80 / 函数 85） |
| `pnpm test:watch` | 单测 + 集成测的 watch 模式 |
| `pnpm check` | `pnpm lint` + `pnpm docs:check` + `pnpm test` |
| `pnpm version:check <version>` | 校验 tag 与 `package.json` 的版本一致（见 §发布） |
| `pnpm publish` / `pnpm pack --dry-run` | 手工发布与产物检查（见 §发布） |

测试的分层、命名、fixture、稳定性、端测、用例与覆盖率基线以 `test/AGENTS.md` 为准；本表只列命令与门禁。

## 开发流程

1. 先按全局规范建分支 `<type>/<slug>`，再把需求按 §Notes 落成 PRD（实施前或实施中补 plan）；新需求先写笔记，再动代码。
2. 行为、拒绝语义、合并规则或用户可见流程变化：先改 `README.md`，同批改 `README-zh.md`；`meta` 变化同批改 `locale/*.json`；设置页控件、标签或布局变化同批重拍命中的 `docs/screenshots/` 截图（§引用规范）。
3. 命令、分层、fixture、用例或覆盖率基线变化：同批改 `test/AGENTS.md` 与 `package.json`。
4. 目录与模块职责变化：同批改 §仓库结构。
5. 发布流程变化：同批改 §发布 与 `.github/workflows/`。
6. 提交前跑 `pnpm check`；涉及 Host 行为时再跑 `pnpm test:e2e`；涉及设置页渲染或交互时再跑 `pnpm test:ui`。纯文档改动同样要跑：`pnpm docs:check` 抓断链、错锚点、双语结构漂移与笔记归档。
7. 交付时回填笔记的状态与验收结论。分支命名与提交信息遵循全局 `~/.dsh/AGENTS.md`；一个提交只表达一个逻辑变更。

## 文档职责

一条会变化的事实只在一处展开完整解释；其它文档最多一句结论加引用。`README.md` 的行为描述是规范来源，`README-zh.md` 是它的镜像，`AGENTS.md` 与 `test/AGENTS.md` 只服务开发者。

### 引用规范

1. 跨文档引用写成 `[文档路径 §章节](路径#锚点)`，正文里同时出现可 grep 的 `路径 §章节`。例：`[README.md §How sync works](README.md#how-sync-works)`。
2. 中文文档引用中文手册的对应章节，例如 `[README-zh.md §同步行为](README-zh.md#同步行为)`；英文文档引用英文手册。
3. `@路径` 只用于 AGENTS 家族（如 `@test/AGENTS.md`），它是加载语义，不要改成普通链接；需要指某一节时写成 `@test/AGENTS.md`（§质量闸门）。
4. 章节标题就是锚点：被引用的标题保持纯文字、无标点；改名时同批改两份手册与所有引用，并跑 `pnpm docs:check`。
5. 详情页正文是两份 README，它们的互链只放在 H1 之后一行；正文不要链接不会打进 npm 包的 `AGENTS.md` 或 `test/`。
6. 新增文档前先在本节登记职责；不新建平行文档（`CONTRIBUTING.md`、`test/README.md` 之类）。
7. README 里嵌的截图放在 `docs/screenshots/`，按用途与语言成对（`<用途>-en.png` / `<用途>-zh.png`），两份手册只引用本语言版本；`pnpm docs:check` 校验图片存在，`test/unit/publish-manifest.test.js` 校验它们进包。
8. 截图必须与当时的界面一致：设置页的控件、标签、布局或文案一改，就在临时 `DSH_HOME` 的 dev 实例里按同一视角重拍命中的截图，同批替换 en / zh 两版并核对图片说明。`pnpm docs:check` 只认文件存在，发现不了过期截图，所以这是评审项而不是自动门禁。

### 变更 → 文档

| 变更 | 同批更新 |
| --- | --- |
| 行为、拒绝语义、合并规则、回滚/回溯 | `README.md` + `README-zh.md` + 相应测试 |
| 同步后端（新增或改动后端、远端布局、凭据存储、能力降级） | 两份 README 的 §同步后端 + 本文件 §仓库结构 / §不变量 + 对应测试 |
| 离线归档（归档目录、命名、导出/加载/回溯/归档回滚、归档布局与校验、体积上限） | 两份 README 的 §离线归档 + 本文件 §仓库结构 / §不变量 + `lib/zip.js` / `lib/archive.js` / `lib/archive-store.js` + 测试 |
| 安装流程、设置页控件、用户可见标签 | 两份 README + `client.js` 文案 + `test/unit/client-contract.test.js` + `test/support/ui/pages/` 的定位器与命中的 `test/ui/` 用例 + 重拍命中的 `docs/screenshots/` 截图（§引用规范） |
| 配置注入键（`repoUrl` / `backend` / `webdav*` 等） | `README.md` §Configuration + `index.js` / `client.js` + 测试 |
| 命令、分层、fixture、用例与覆盖率基线 | `test/AGENTS.md` + `package.json` |
| 目录与模块职责 | §仓库结构 |
| 发布流程与门禁 | §发布 + `.github/workflows/` |
| 元数据（title/description/detail） | `locale/*.json` + `test/unit/client-contract.test.js` + `test/unit/publish-manifest.test.js` |
| README 截图 | 两份 README 的图片与说明 + `docs/screenshots/` + `package.json` 的 `files` |
| 新需求、设计决策、推翻旧决策 | `.agents/notes/<type>/<日期>/` 的 prd/plan（§Notes）+ 交付时回填状态 |
| 新增、删除或改名文档 | 本节矩阵与引用规则 + 全部引用 + `pnpm docs:check` |

## Notes

`.agents/notes/` 记录**代码与 `AGENTS.md` 承载不了的东西**：需求边界、为什么这样做、放弃了什么、怎么验收。它是开发过程的记录，不是第二份规格书；与代码或本文件冲突时，以代码与 `AGENTS.md` 为准。

### 目录与命名

```
.agents/notes/<type>/<YYYY-MM-DD>/<YYYY-MM-DD>-<kind>-<slug>.md
```

- `<type>`：与分支类型同名，取全局 `~/.dsh/AGENTS.md` 的类型表（`feat`、`fixbug`、`hotfix`、`docs`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`style`、`revert`）；一个需求只落在一个类型目录下。
- 目录 `<YYYY-MM-DD>`：该需求的**起始日期**，一个需求一个目录。目录日期必须与文件名前缀一致，便于按时间检索与排序。
- `<kind>`：`prd`（需求规格）或 `plan`（设计与实施）。同一 slug 的 PRD 与 plan 必须成对、同目录、相互链接。只有 plan 的改动（构建、门禁、流程类，没有独立 PRD）也放同一目录，并在「需求」行写明原因。
- `<slug>`：与分支描述段完全一致，全小写、`-` 连接、2–5 个词（如 `version-history-filters`）；不要用中文、日期或 `update` / `tmp` 之类无信息量命名。
- 示例：`.agents/notes/feat/2026-12-05/2026-12-05-prd-version-history-filters.md` 与同目录的 `2026-12-05-plan-version-history-filters.md`。

### 新需求怎么放

1. 先按全局规范建分支 `<type>/<slug>`；笔记的 `<type>` 与 `<slug>` 直接复用分支，不再另起名字。
2. 开发前写 PRD：`.agents/notes/<type>/<今天>/<今天>-prd-<slug>.md`，目录不存在就创建。
3. plan 在实施前或实施中补，**放进 PRD 所在的那个日期目录**；即使隔了几天，也不新建日期目录，避免同一需求被拆散。
4. 交付时把状态、PR 号 / 分支与验收结论回填到两份文档的头部表格，并修正与实现不一致的描述。
5. 成为长期规则的决策（不变量、同步语义、构建门禁）必须提炼进本文件或 `test/AGENTS.md`；notes 只解释来龙去脉，不作为规则来源。

纯格式化、依赖升级、文案微调、没有设计决策的机械改动不写 notes。

### 文件骨架

两份文档都以头部表格开头：

```md
| 项 | 内容 |
| --- | --- |
| 状态 | 计划（未实施）/ 实施中 / 已实现（PR #N，分支 `<type>/<slug>`） |
| 日期 | YYYY-MM-DD（本文件最近一次修订） |
| 需求 | 同目录 PRD 的相对链接；PRD 自身写「见本文件」；无独立 PRD 的 plan 写「无独立 PRD：<原因>」 |
| 范围 | 本次做什么 |
| 不做 | 明确排除的项 |
```

- **PRD**：背景 → 目标与非目标 → 用户场景与需求落点 → 验收标准（AE-1…AE-n）→ 未排期。回答「做什么、为什么、怎么算完成」，不写实现细节。
- **plan**：决策记录（D-1…D-n，逐条写依据与被否方案）→ 架构与数据流 → 实施步骤 → 风险与回滚 → 验收对照。回答「怎么落、为什么这样落」，与 PRD 的 AE 一一对应。
- 交叉引用只用同目录相对链接（`[plan](./2026-12-05-plan-<slug>.md)`），不写绝对路径；文档改名或移动时同批修复入站链接。
- 笔记不写入凭据、私钥、口令、token、远端地址或 profile 原文；引用配置只写路径与字段名。

### 维护

- 状态必须反映现实：合并前把「计划」改成「已实现（PR #N）」并写验收结论；长期停留在「计划」的笔记，下次开工时先更新范围再继续。
- 一个 slug 一个目录，prd/plan 成对；推翻旧决策时新增「取代」一节并链接后继笔记，不要静默改写历史结论。
- `.agents/notes/` 全部入库，不写 `INDEX.md`：目录树与文件名就是索引。
- `pnpm docs:check` 校验形状：路径 `<type>/<日期>/<日期>-<kind>-<slug>.md`、文件名日期等于目录日期、头部表格五行齐全、prd 与 plan 相互链接（只有 plan 时「需求」行写明无 PRD），以及笔记之间的链接与锚点。它不判断内容真假与状态是否回填，那是评审项。

## 发布

- 发布由 tag 触发：`.github/workflows/release.yml` 在 `v*` tag 上依次做版本一致性校验 → tag 在 `main` 上 → `pnpm check`（lint + 文档校验 + 测试）→ 创建 GitHub Release → `pnpm publish --no-git-checks`。正常流程不要手工 `pnpm publish`，否则会和自动发布重复。
- 已存在的 tag 可手动重放：`workflow_dispatch` 的 `tag` 输入（`gh workflow run release.yml -f tag=vX.Y.Z`）。用于 push 事件没发生（API / 网页建的 tag 不触发 `push`）或发布失败后的重试；重放会 checkout 那个 tag，门禁与自动发布完全一致。
- 包名是 `@zlink-cloudtech/dsh-settings-sync`；`publishConfig.access` 为 `public`，发布账号需要该 npm 组织的写权限。
- 版本只由 `pnpm version patch|minor|major` 提升（它同时提交并打 `vX.Y.Z` tag）；不要手改版本号后打 tag，CI 会拒绝。
- CI 与 release 使用仓库 secret `NPM_TOKEN`（npm automation token，`@zlink-cloudtech` 写权限）；凭据只放 secret 或本机 `~/.npmrc`，不写进仓库。预发布 tag（版本号带 `-`）发到 `next` dist-tag。
- 手工发布仍可用：只在干净的主分支上执行 `pnpm publish`（`prepublishOnly` 会先跑 `pnpm check`）；不用 `npm publish`。
- 发布前用 `pnpm pack --dry-run` 检查 `files` 白名单：`README.md`、`README-zh.md`、`docs/screenshots/`、`locale/*.json`、运行文件、patch 与 icon 必须在内；`test/`、`scripts/`、`eslint.config.js`、`AGENTS.md`、`.agents/`、`node_modules` 不得进入。
- `dsh.bundle.patch` 的 `name`、`client.js` 里 `__ModuleLoader__.load` 的 `id`、`files`/`exports` 都必须与包名对得上（Loader 按包名找 Host 行，Client 模块也按包名查找）；改包名时三处同批改。`test/unit/publish-manifest.test.js` 守着这些契约。
- 版本一旦发布不可覆盖；同一版本重复发布会失败，重试发布时重跑 workflow（Release 创建是幂等的）。
- 想生成 provenance 证明时，给 release workflow 加 `id-token: write` 和 `pnpm publish --provenance`；当前未启用。

## 测试

编写、修改、审查任何测试用例，或改动 `test/**` 之前，**必须先读取并遵循 `@test/AGENTS.md`**。本文件不重复测试细则；命令、分层、fixture、稳定性、端测与覆盖率规则都以 `test/AGENTS.md` 为准。
