| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（[PR #16](https://github.com/zlink-cloudtech/dsh-settings-sync/pull/16)，squash 合并提交 `dd178cf`，2026-12-14 合并；原分支已删除。`pnpm check` / `pnpm test:coverage` / `pnpm test:e2e` 通过，验收对照见文末） |
| 日期 | 2026-12-14 |
| 需求 | [PRD](./2026-12-14-prd-webdav-sync-backend.md) |
| 范围 | 后端抽象边界、WebDAV 传输实现、远端布局与提交点、错误映射、凭据存储、配置与迁移、环境映射、能力降级、测试与文档落点 |
| 不做 | 见 PRD「非目标（首版）」；本文件不重复产品范围，只记录「怎么落、为什么这样落」 |

# WebDAV 同步后端：设计与实施

产品范围与验收标准见 [PRD](./2026-12-14-prd-webdav-sync-backend.md)。

## 决策记录

### D-1 后端边界只包「远端传输」，snapshot 语义仍归引擎

- 依据：引擎现有 3500 行里，快照 = 四个白名单文件 + 插件数据路径 + manifest + 锚点 + 回滚栈 + 三方合并 + 历史，全部是后端无关的策略；真正与 git 绑定的只是「远端在哪里、怎么取、怎么发、怎么列环境」。
- 落法：`lib/backends/` 只放传输实现（git / webdav）、纯函数（镜像遍历、index 计划、Multistatus 解析）与共享助手（BackendError、URL 清洗、能力位、脱敏）。引擎通过 `config.backend` 选择传输，快照写入 / 比对 / 合并 / 锚点 / 回滚一行不变。
- 被否方案：把 46 处 git 调用整体搬进「后端对象」（含 merge / commit / worktree）。理由是回归面最大：现有 327 个用例里 14 个集成文件直接依赖镜像仍是 git 仓（`test/support/remote.js`、`engine-history.test.js` 直接 `git commit` 造历史），搬移会把「行为不变」变成不可验证。
- 被否方案：WebDAV 后端完全不用 git（对象库自研）。首版体积与风险都更大，且会让历史 / 回溯 / 合并断档。

### D-2 本地镜像在两个后端下都是 git 仓库

- 依据：历史、回溯、三方合并、`readAt('HEAD')` 的基线内容、测试都在用本地 git；用户安装 git 本就是插件现有要求（远端传输用 git 时更是）。
- 落法：WebDAV 后端也先 `git init` 本地镜像；拉取远端快照后把「采用远端快照」提交为本机版本；上传时先本地提交再 PUT。于是 `history` / `versionDiff` / `restoreVersion` / `rollback` 无需分叉。
- 代价：WebDAV 下本机历史含「采用远端快照」提交，跨设备历史不完整——写进 README 与设置页说明，不假装有远端历史。

### D-3 首个非 git 后端选 WebDAV，S3 与 zip 不做

- 依据：WebDAV 用户基数最大（坚果云 / Nextcloud / 群晖 / OwnCloud），只需地址 + 账号密码，不需要签名 SDK 或自建服务；S3 需要签名、区域、桶策略与凭据轮换；zip 是导出格式不是持续同步通道。
- 被否方案：S3 首版（无运行时依赖前提下要手写 SigV4，测试面大）；zip 首版（解决不了多设备自动同步）。

### D-4 远端布局与「提交点」

```text
<base>/<branch>/index.json          # 提交点：文件清单 + sha256 + ETag + revision
<base>/<branch>/manifest.json       # 与 git 后端同一份 manifest
<base>/<branch>/profiles/<profile>/…  # 四文件与 data/<key>/…
```

- index.json 是唯一「本次发布可见」的标记：先 PUT 内容、最后 PUT index；读者只认 index 列出的路径，因此中断的上传不会让别的设备读到半个快照。中断留下的文件不在 index 中、不会被引用，也**不会被删除**（只删除 index 列出的路径，不碰未知文件）。
- 只删除远端 index 列出的路径；远端其他文件（其他 profile、用户手工放的说明文件）不碰。
- 远端 manifest 的 `profile` 与本机不一致时拒绝，避免两个 profile 混写同一目录。

### D-5 检查 / 下载：index 差量 + 「采用远端」本机提交

- 检查（`pull({dryRun})`、启动检查）：GET index.json，比较 sha256；没有差异不下载任何文件；`manifest.json` 只用于兼容性判定与显示。
- 下载：只 GET 变化文件，写镜像用 tmp + rename；镜像中属于快照命名空间但 index 未列出的文件删除；随后在本地镜像提交「采用远端快照」，使 `pull` 的 `readAt('HEAD')` 与历史与 git 后端一致；再走现有「首次应用 / 漂移 / 兼容性 / 回滚点」流程。
- 远端没有 index.json 时：`snapshot: false`，`pull` 返回 `no-snapshot`（区分「基地址不存在」与「通道目录不存在」），不删本机任何文件。

### D-6 上传：先合并后发布，ETag 条件写 + 一次重试

- 上传沿用现有流程：以本地镜像 `HEAD` 为基线做三方合并（未改文件保留远端版本、双方都改按 `mergeByKind` 合并、冲突照旧报告），本地提交生成版本。
- 之后调用 WebDAV 发布：读取远端 index；若与本次检查时的 index 不同（别的设备先发布了）→ 返回 conflict。引擎的回退方式是「回到这次上传所基于的提交 → 采用新远端 → 用本机那次提交做一次 `git merge`」：能合并就重新发布一次，合并失败就 `git merge --abort` 并恢复到本机提交，报 `blocked: 'write-conflict'`，本机配置不被改动。首次上传（没有父提交）遇冲突直接报告，不做半途重试。
- 每个 PUT 带 `If-Match`（上次 index 记录的 ETag），412/423 视为冲突；`index.json` 最后写，且只有在内容全部成功后写。
- 被否方案：直接全量覆盖远端（会静默吞掉别的设备的更新）；先写 index 再传内容（读者会看到 404 的清单）。

### D-7 凭据只存本机，全链路脱敏

- `webdavPassword` 存 `state.json` 的 `config`，`writeState` 把文件权限收敛到 0600；`status()` 不返回明文，只返回 `webdavPasswordSet`；`saveConfig` 中 `webdavPassword` 缺省 = 保持，空串 = 清除。
- 地址中的 userinfo（形如 `https://user:<password>@host`）在保存时拒绝并提示把账号填到独立字段；日志、错误、诊断只显示 `scheme://host/path`。
- 快照 / manifest / index 里没有凭据字段，且提交前的 `secrets.js` 扫描照旧；WebDAV 的错误映射函数只输出状态码与动作，不输出响应体（响应体可能回显账号）。

### D-8 错误映射（WebDAV）

| 情况 | 结果 |
| --- | --- |
| 401 / 403 | 抛 `BackendError`，`blocked: 'auth'`，提示检查用户名 / 密码 / 权限 |
| DNS / 连接拒绝 / TLS / 超时 | 抛 `BackendError`，`blocked: 'unreachable'`；自签证书在消息里点名 TLS |
| 基地址 404 | 视为没有快照（`targetMissing`）：首次上传会逐段创建路径；检查提示「远端还没有该环境的快照」 |
| 通道目录 / index 不存在 | 正常状态：`targetMissing` / `remoteEmpty`，上传会播种 |
| 405 / 501、PUT/DELETE/MKCOL 上的 3xx | `blocked: 'unsupported'`，点名不支持的动词（PROPFIND / MKCOL…）；只有 GET/PROPFIND 跟随重定向 |
| 412 / 423 | 冲突：重新检查合并一次，仍失败 → `push failed`，`blocked: 'write-conflict'` |
| 409 / 412 / 423 | 写冲突：按 D-6 重新读取并合并一次，仍失败报 `blocked: 'write-conflict'` |
| 507 / 413 | `blocked: 'quota'` |
| index 非法 JSON 或清单里的文件缺失 | `blocked: 'corrupt'`，提示重新上传该环境 |
| 5xx | `blocked: 'server'` |

业务拒绝仍用 `ok: false + blocked`（沿用现有分界），传输层不可用抛错（与 git 后端的 `could not read origin/<branch>` 对齐）。

### D-9 配置与零迁移

- `defaultConfig()` 新增 `backend: 'git'`、`webdavUrl: ''`、`webdavUsername: ''`、`webdavPassword: ''`；`normalizeConfig` 把未知 `backend` 归为 git，URL 走 `validateWebdavUrl`（仅保存时校验）。
- patch 预置：`index.js` 的 `saveConfig` 白名单与启动种子支持四个新键；已有 `repoUrl` 的存量配置不动。
- 后端切换：`saveConfig` 返回当前状态，设置页在有未上传改动 / 未下载差异时先确认；切换只改配置与镜像目录选择，不自动上传；两个后端的本机快照目录互不覆盖（`settings-sync/repo` 保持 git 专用）。

### D-10 环境映射

- git：环境 = 分支；WebDAV：环境 = `<base>/<branch>/` 目录。`environment.branch` 仍是环境标识与远端路径，校验沿用 `isUsableBranchName`（它已经禁止 `..`、控制字符与不合法 ref 字符，作为目录名同样安全）。
- 发现：从 `<base>/` 做 BFS（最多 3 层）：有 `index.json` 的目录就是一个环境，不再向下；其余目录继续，每个候选 GET manifest.json。只列携带本 profile 快照的目录；显示名来自 manifest.environment。
- 加入：只登记，不切换；切换仍只发生在「当前环境」控件。
- 删除远端环境：DELETE 目录；服务器不支持递归删除时报 `unsupported` 并说明。

### D-11 能力降级

- `capabilities.remoteHistory=false`：版本历史卡片显示「历史来自本机同步记录」说明；`history` / `restoreVersion` / `versionDiff` 仍可用（本机历史）。
- `capabilities.aheadBehind=false`：设置页隐藏 ahead/behind 徽标，避免显示无意义的 0。
- `capabilities.atomicPublish=false`：仅在文档说明（先内容后 index 的近似原子性）。

## 架构与数据流

```text
index.js (Host)           client.js (设置页)
   |  /settings-sync/api       | 同源 POST
   v                           v
lib/engine.js  ── snapshot 语义（白名单、manifest、锚点、合并、回滚、历史）
   |  config.backend
   +--> lib/backends/git.js    远端 = git 分支（fetch / push / 列表 / 删除）
   +--> lib/backends/webdav.js 远端 = WebDAV 目录（PROPFIND / GET / PUT / MKCOL / DELETE）
             |
             +--> lib/backends/webdav-tree.js  纯函数：walkMirror / buildIndex /
                                               planUpload / planDownload / parseMultistatus
本地：$DSH_HOME/settings-sync/
   repo/                                 默认环境镜像（git 仓，两个后端共用）
   environments/<branch>/repo/           其它环境镜像
   state.json                            config（含 webdav 凭据，0600）/ 环境桶 / 锚点 / 回滚栈
   backups/<id>/                         回滚点（后端无关）
```

关键数据流：

1. 检查：`pull({dryRun})` → 引擎 `reconcile` → backend.fetch → WebDAV GET index/manifest → 只 GET 变化文件到镜像 → 本地提交「采用远端快照」→ 现有 diff/drift/兼容性/确认逻辑。
2. 上传：`push` → `reconcile`（同上）→ 三方合并写镜像 → 凭据扫描 → 本地提交 → backend.publish → MKCOL + PUT 内容 + DELETE 多余 + PUT index.json。
3. 自动上传：Host 计时不变；`push` 的 ok/blocked 语义不变，网络失败保留待上传。
4. 环境发现：`discoverEnvironments` → backend.listTargets → PROPFIND + manifest → 现有命名冲突/已在本机判定。

## 实施步骤

1. 分支 `feat/webdav-sync-backend` + PRD / plan（本文件）。
2. 后端共享层：`lib/backends/index.js`（能力位、URL 清洗、脱敏、BackendError）。
3. git 传输抽出：`lib/backends/git.js`（fetch 分类、push、列分支、删分支、ahead/behind、最新提交），引擎 `reconcile` / `push` / `discoverEnvironments` / `deleteEnvironment` / `status` 改走接口；此步必须零行为变化（现有 327 用例全绿）。
4. WebDAV 传输：`webdav-tree.js` + `webdav.js` + 假 WebDAV 服务与测试。
5. 引擎接入 WebDAV：`config.backend` 选择、`ensureRepo` 分支（无 origin）、`reconcile` 采用远端快照并提交、`push` 发布、`pull` 的 no-snapshot 判定、环境发现 / 删除、`status` 的 backend/capabilities/remoteTarget。
6. 配置与凭据：`defaultConfig` / `normalizeConfig` / `saveConfig` 校验与合并、0600、`index.js` 白名单与 patch 种子、诊断字段。
7. 设置页：后端选择、字段切换、切换确认、能力降级文案、密码不回显、locale 描述与截图。
8. 测试与文档：WebDAV 集成测（双设备）、错误分类、凭据脱敏、环境、git 回归；双设备端测补 WebDAV 用例；README / README-zh / AGENTS / test/AGENTS。
9. 门禁：`pnpm check`、`pnpm test:coverage`、`pnpm test:e2e`；临时 `DSH_HOME` 自验后清理。

## 风险与回滚

- 最大风险是 git 回归：第 3 步必须单独可验证（只抽接口、不改语义），任何 git 用例变红都先回到该步排查。
- 并发语义弱于 git：WebDAV 没有快进保护，靠 ETag + 重试一次近似；冲突率更高，文档写明；不静默覆盖本机配置。
- 凭据泄露：四处检查（status、日志、错误、诊断）；`redactSecrets` 兜底。
- 服务器差异：PROPFIND / MKCOL / 递归 DELETE / 中文路径；错误映射覆盖并写手册。
- 回滚：去掉 `config.backend`（或改回 `git`）即回到旧行为；WebDAV 镜像目录独立，不影响 git 快照；不涉及 state 迁移。

## 验收对照

| AE | 落点 |
| --- | --- |
| AE-1 | `test/unit/engine-surface.test.js`（defaultConfig 含 `backend: 'git'`）+ 现有 git 用例全部通过 |
| AE-2 | `test/integration/engine-webdav.test.js` 的「seeds a fresh collection and another device downloads it」；`test/e2e/webdav-two-device.e2e.js`（真实双 Host） |
| AE-3 | `test/integration/webdav-backend.test.js`（auth / unreachable / 405 / 412 / 5xx / corrupt）+ `engine-webdav.test.js` 的 auth / unreachable / no-snapshot / foreign-profile 断言 |
| AE-4 | `engine-webdav.test.js`「the password stays on this device and out of the remote snapshot」（远端文件、状态载荷、错误文案、0600）+ `webdav-backend.test.js` 的 401 不泄露密码 |
| AE-5 | `engine-webdav.test.js`「switching to WebDAV keeps the stored git address and does not upload」+ `test/unit/client-contract.test.js` 的切换确认文案 |
| AE-6 | `engine-webdav.test.js` 的 capabilities 断言 + `test/unit/client-contract.test.js`（ahead/behind 与历史说明的降级）+ README §同步后端 |
| AE-7 | `engine-webdav.test.js` 的「an environment is a directory, discovered and joined by name」（创建 / 切换 / 发现 / 加入；删除远端由传输层 `deleteTarget` 用例覆盖） |
| AE-8 | `engine-webdav.test.js` 的「an upload that loses a race merges once and publishes」（412 → 重新读取 + merge 一次 → 发布）+ `webdav-backend.test.js` 的 stale-index 冲突（失败时远端 index 不变） |
| AE-9 | 见文末「验收结论」 |

## 验收结论（2026-12-14）

- [PR #16](https://github.com/zlink-cloudtech/dsh-settings-sync/pull/16)，squash 合并为 `dd178cf`（2026-12-14）；手工验收在临时 `DSH_HOME` dev 实例进行并通过，验收后已清理临时环境。
- `pnpm check`：通过 —— ESLint 0 warning、`docs:check` 通过、单测 + 集成测 378/378。
- `pnpm test:coverage`：行 94.2 / 分支 83.1 / 函数 91.7（阈值 90 / 80 / 85）。
- `pnpm test:e2e`：11/11 —— git 双设备 10 个 + WebDAV 双设备 1 个（真实 `dsh` 进程、真实 plugin install、进程内假 WebDAV 服务器）。
- `pnpm pack --dry-run`：产物含 `lib/backends/{index,git,webdav,webdav-tree}.js`、两份 README、locale 与截图；`test/`、`scripts/`、`AGENTS.md`、`.agents/` 未进包。
- GUI 自验：临时 `DSH_HOME`（`.dsh-dev-webdav-screenshots`，已 gitignore）起 dev 实例，用 headless Chrome 检查设置页：出现「同步后端」选择器；切到 WebDAV 后显示地址 / 用户名 / 密码与能力说明；非法地址保存显示可读错误；不可达地址检查显示传输层原因且不含密码；切回 git 后已存地址保留；无插件相关 JS 异常。自验发现并修复两处客户端缺陷：保存成功的提示被渲染成错误样式；首屏尚未返回 status 时切后端会用占位 draft 清空已存地址与数据路径（现在后端选择与 Save 在首个 status 返回前禁用）。en/zh 截图按 1648 宽重拍。
- 未覆盖 / 已知限制：真实第三方 WebDAV 服务器与 TLS 证书链、自签证书、代理、超时与重定向跟随没有自动化用例（假服务器只覆盖方法、状态码与冲突分类）；`Find environments` 最多三层；无远端历史与 ahead-behind 是设计限制，已在页面与手册说明。
