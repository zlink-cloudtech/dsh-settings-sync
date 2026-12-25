| 项 | 内容 |
| --- | --- |
| 状态 | 已实现并验收（本地分支 `feat/zip-archive-export-import`，未提交 / 未推送；验收见文末） |
| 日期 | 2026-12-25 |
| 需求 | [PRD](./2026-12-16-prd-zip-archive-export-import.md) |
| 范围 | zip 编解码、归档布局与校验、引擎的导出 / 预览 / 导入、Host 路由、设置页卡片、测试与文档落点 |
| 不做 | 见 PRD「非目标」；本文件只记录「怎么落、为什么这样落」 |

# 离线归档：设计与实施

产品范围与验收标准见 [PRD](./2026-12-16-prd-zip-archive-export-import.md)。

## 决策记录

### D-1 zip 是传输格式，不是第三个后端

- 依据：后端接口（`lib/backends/`）的语义是「远端在哪里、怎么取、怎么发、怎么列环境」，zip 没有远端，也没有并发发布与发现；把它塞进后端会得到一堆永远返回空的能力位。
- 落法：导出复用上传的本地快照化（`push({ tryPush: false, fetch: false })`），导入复用下载的预览 / 备份 / 应用 / 安装流程；zip 只负责「一整份快照 <-> 一个文件」。
- 被否方案：把 zip 做成 `backend: 'zip'`。会让 `remoteConfigured`、自动上传、环境发现、ahead/behind 全部需要特判，而用户得到的价值与「导出 / 导入按钮」完全相同。

### D-2 归档内容就是本机镜像里的一份快照

```text
archive.json                       # 格式标记：format / version / profile / environment / createdAt / entries / bytes
manifest.json                      # 与 git / WebDAV 同一份 manifest
profiles/<profile>/<四文件>
profiles/<profile>/data/<key>/…    # 配置里选中的数据路径
```

- 依据：导入后要把归档写成本机镜像的一次提交，历史、回溯、后续上传都直接复用；归档里放镜像的子树，写入就是复制，不需要再设计一套布局。
- `archive.json` 只做格式识别与版本闸门：没有它或格式名不对，说明这不是本插件导出的文件；`manifest.json` 仍是快照语义的唯一来源。
- 被否方案：把 zip 里再包一层 `<branch>/` 目录。归档是「当前环境的一份快照」，环境归属写在 `archive.json` 里即可；多一层目录只会让导入时的路径改写变复杂。

### D-3 导出先本地快照化，且不联系远端

- 落法：`exportArchive` 内部调用 `push({ tryPush: false, fetch: false })`：合并、manifest、凭据扫描、提交全部复用，但不 push、不 fetch。成功后要求工作树干净并已有快照，再按工作树写 zip。
- 依据：用户点「导出」期望拿到的是「现在的配置」，而不是「上次上传时的配置」；不 fetch 是离线承诺——远端不可达不应让本地导出失败。
- 被否方案：直接读 `HEAD` 导出。会把本机编辑留在包外，用户看到「导出成功」却少了刚改的配置；另外镜像里的二进制数据用 `git show` 读回会被 UTF-8 解码破坏。
- 被否方案：另写一套「从 profile 直接打包」的路径。会复制合并、锚点、manifest 与凭据扫描的全部规则，且导出的包与同步快照可能不一致。

### D-4 导入 = 校验 + 预览 + 采纳为本机版本 + 复用下载应用

- 预览：把归档解到 `$DSH_HOME/settings-sync/imports/<随机>/`，按 `restoreVersion` 的方式与 profile 比对得到 `pending` / `willWrite` / `willDelete` / `drift` / 兼容性 / 可选 patch；`dryRun` 结束即删。
- 应用：`confirm: true` 时先检查本机镜像干净、归档插件兼容，再把 staging 的 `manifest.json` 与 `profiles/<profile>/` 复制进镜像并提交 `sync: import archive <文件名>`；随后调用 `pull({ fetch: false, source: 'archive', confirm: true })` 完成备份、写入、安装、回滚点。
- 依据：把归档采纳为一条本机版本，历史与回溯自然可用，导入后状态不再显示「待上传」；不 fetch 保证导入不会因为远端不可达或远端有别的快照而失败。
- 被否方案：只把归档应用到 profile（类似回溯），不动镜像。导入后状态会显示整份配置与镜像不同、诱导用户上传；历史里也看不到这次导入。
- 被否方案：导入时也 reconcile 远端。会把「离线迁移」变成「先联网」，WebDAV 下还会用远端快照覆盖刚导入的内容。
- 导入必须显式确认：与下载不同，首次导入没有 drift 锚点可依靠，所以不带 `confirm` 的应用一律 `blocked: confirm`（`reason: archive`），不会因为「本机看起来没改过」就直接覆盖。

### D-5 zip 编解码自实现，只支持最小子集

- `lib/zip.js`：CRC32 + store / deflate（`node:zlib` 的 `deflateRawSync` / `inflateRawSync`）、本地文件头 + 中央目录 + EOCD；固定 DOS 时间（1980-01-01），同名快照得到相同字节。
- 读取只接受 store / deflate、UTF-8 名称、非加密、非 zip64、单卷；校验 CRC 与解压尺寸；条目名拒绝绝对路径、`..`、反斜杠、盘符、空段、NUL、重复名；总解压大小与条目数有上限，`inflateRawSync` 带 `maxOutputLength` 防解压炸弹。
- 依据：无运行时依赖是仓库不变量；Node 自带 zlib，zip 的最小可用子集（deflate + CRC）足以覆盖「整包备份」。
- 被否方案：引入 `jszip` / `yauzl`（新增运行时依赖，且 zip64 / 加密会扩大测试面）；被否方案：只写 store（不压缩，插件数据的 JSON 包体积不可接受）。

### D-6 校验在写盘前完成，且不信任归档里的路径

- `lib/archive.js` 是纯函数：解析 `archive.json` / `manifest.json`，核对 profile、manifest 摘要、数据树摘要（`rel\0sha256` 排序后再 sha256，与 `hashPath` 同算法）、条目命名空间；引擎负责把校验过的条目写到 staging。
- 数据路径先经 `dataAbsPath(home, key)` 校验，越界即拒绝；`data/` 下不在 manifest 里的 key 一律拒绝，避免「归档额外塞文件」。
- 依据：导入是唯一一个「外部文件直接决定 profile 内容」的入口；校验必须在任何 profile / 镜像写入之前完成，且错误文案只报路径与原因，不回显内容。

### D-7 首次同步前的离线历史在联网后让位给远端

- 现象（手工验收发现）：从未同步过的设备先导出，导出的本地快照成了一条根提交；远端 `main` 有 112 个版本，但版本历史只列出 1 条，之后上传 / 下载会因为两条历史没有共同祖先而无法合并。
- 落法：导出提交改用 `sync: archive snapshot <设备> <时间>`；git reconcile 抓取远端后，如果本机分支与远端没有共同祖先、且分支上只有 `archive snapshot` / `import archive` 提交、工作树干净，就 `reset --hard FETCH_HEAD` 并清空漂移锚点（`rerooted: true`）。上传随后把这台设备当首次同步处理（仓库已有的文件跳过），下载走首次下载确认。
- 依据：离线提交只记录本机已有的配置，替换它们不丢数据；导出 / 导入仍然完全离线。
- 被否方案：已配置远端时拒绝空仓库离线导出 / 导入。改动最小，但断网的新设备无法导入归档，正是离线归档要解决的场景。
- 被否方案：`merge --allow-unrelated-histories`。会把一条与远端无关的根提交永久并入共享分支，四个文件全部冲突。

## 取代：D-7 与 D-2 / D-3 / D-4（2026-12-17）

验收时发现：导出会在远端同步的镜像里提交 `sync: archive snapshot`，所以导出出现在远端 **版本历史** 里；导入同样提交进镜像并刷新远端漂移锚点，下一次上传会把归档内容推上远端。D-7 的「离线历史让位给远端」只是给这个问题打补丁，D-2 / D-3 / D-4 才是根源。下面三条取代它们，D-7 的代码（`OFFLINE_SUBJECT`、`offlineOnlyHistory`、`rerooted`、`reset --hard FETCH_HEAD`）与对应测试、文档一并删除。

### D-8 离线归档是与远端同步并列的独立版本库

- 依据：用户要求两种版本管理方式数据互不干预；底层的版本历史、差异、apply、回溯共用，区别只在服务层。
- 落地：归档目录（`config.archiveDir`，缺省 `settings-sync/archives`，每台设备一个）里的每个 zip 是一个版本，由 `lib/archive-store.js` 纯 fs 管理（列目录、命名、查重、浏览），从不打开 git 仓库。导出直接从 profile 生成快照目录（`buildLocalSnapshot`），不经上传合并、不提交；加载只校验并复制进目录；回溯解压到暂存目录后与版本回溯走同一条 `snapshotPlan` → `applyStagedSnapshot` → `applyRows`；归档差异把相邻两个归档解压成临时仓库里的两个提交，复用 `summarizeTreeDiff`。
- 被否：继续把归档提交进镜像并在 reconcile 时识别 / 丢弃——这正是两套数据互相干预的来源。为归档单独做一套 diff / apply——与「底层一样」的要求相反，且会重复三份 apply 逻辑。

### D-9 两个独立回滚栈，回滚前检查是否被后来的应用覆盖

- 依据：用户建议远端与离线各有一个回滚按钮。两个栈写同一份 profile，各自撤销时可能盖掉另一边后来的写入。
- 落地：远端栈仍按环境分桶；归档栈是设备级的 `archiveRollbackPoints`。`applyRows` 在写完后把触及路径的指纹记为 `after`；回滚前若当前 profile 与 `after` 不符（lockfile 除外，因为安装会重写它）返回 `blocked: superseded` 并列出文件，页面给出「仍然回滚」。旧回滚点没有 `after`，行为不变。
- 被否：共用一个栈（按钮放哪都会让另一张卡片的语义含糊）；完全不检查（可能静默撤销另一边的回溯）。

### D-10 归档命名规范

- 依据：界面不提供改名 / 删除，文件名要直接看出来源。
- 落地：`<profile>_<环境显示名>_<本机时间 YYYYMMDD-HHmmss>_<设备>.zip`；环境段保留各文字与数字、其它字符换 `-`、最长 40；`.local` 从设备名去掉；重名追加 `-2`。加载时按归档自身记录的信息重命名。

### D-11 与远端没有共同历史时采用远端，合并失败时明说

- 依据：验收中默认环境的本机快照库只有一个与远端无关的提交，`reconcile` 的 `git merge` 因 “unrelated histories” 失败，调用方既没看到失败，也没有新历史，于是下载显示“已是最新”、版本历史只有 1 条。同样的状态在换仓库地址或远端被重建后也会出现，与离线归档无关，只是被验收暴露。
- 落地：`reconcile` 在 `merge-base` 找不到共同祖先且远端分支带配置快照时，把旧本机提示记在本地 `superseded/<分支>-<哈希>` 分支下，再 `reset --hard FETCH_HEAD` 采用远端；本机快照库有未提交内容时只记说明，不采用。没有配置快照的远端不动。其它合并失败（一边删除、一边修改）置 `mergeFailed`，`pull` 返回 `blocked: merge-failed`，页面显示原因。
- 被否：加 `--allow-unrelated-histories` 强行合并（两边的 manifest、四个配置文件全是 add/add 冲突，结果是人工合并）；静默删除旧历史（用户的本机版本会丢）；只在页面提示（引擎调用方仍会误判）。

### D-12 空快照库的版本历史先读一次远端

- 依据：版本历史只读本机快照库，设计上“别的设备上传的版本要下载后才出现”；但用户切到一个从别的设备加入、本机从未下载过的环境时，看到的是空列表，与“远端明明有很多版本”的直觉冲突。
- 落地：`history` 在本机快照库没有任何提交且配置了远端时，先 `reconcile({ fetch: true })` 采用远端分支一次（与 `pull` 的首次采用是同一条路径；失败只记 trace，列表保持为空）；已有提交时行为不变，仍只读本机。
- 被否：只在页面切环境时预取（`history` 的其它调用方拿到的还是空列表）；每次 `history` 都 fetch（页面轮询/翻页会反复读远端）。

### D-13 发现行的版本计数与三处位置调整

- 依据：验收要求「查找环境」能看出本地与远端差多少版本；同时「查找环境」单独一行、「查看差异」在清单后面、「浏览…」被长清单挤到末尾，都显得突兀。
- 落地：\`discoverEnvironments\` 的 git 行带 \`ahead\` / \`behind\`（用本次 discovery 取到的远端 tip 与本机该环境分支的 HEAD 比较，另一环境的镜像缺该对象时才 fetch）；从没取过的环境 \`behind\` 是远端提交总数，WebDAV 行不带。页面在环境名后画 \`↑N\` / \`↓N\`（全是 0 不画），下方一行图例；刷新按钮进 summary 行，点它 \`preventDefault\` 不折叠；「查看差异」移到待同步清单上方；插件数据的「浏览…」并进提示行（row--between），位于清单上方。
- 被否：给非当前环境逐个 `fetch`（慢）；把计数也放进环境下拉 `<option>`（原生 select 里无法表现箭头/样式）。

## 架构与数据流

```text
client.js（离线归档卡片） --POST exportArchive/importArchive--> index.js --serial--> lib/engine.js
                                                                        |
                                     export: push(tryPush:false, fetch:false) -> 工作树
                                             -> lib/zip.js 写 exports/*.zip
                                                                        |
                                     import: lib/zip.js 读 -> lib/archive.js 校验 -> staging
                                             -> 预览（dryRun / blocked confirm）
                                             -> 采纳进镜像并提交 -> pull(fetch:false, source:'archive')
                                                                        |
本地：$DSH_HOME/settings-sync/{repo,environments/<branch>/repo,exports,imports}
```

关键约束：

- 导出不 fetch、不 push；导入不 fetch、不 push。两者都不改变 `config.backend` 与远端配置。
- staging 与 exports 都在 `$DSH_HOME/settings-sync/` 下；导入路径可以指向该目录外的文件，但只读、只接受普通 `.zip`。
- 导入后的镜像提交是普通本机版本，`history` / `versionDiff` / `restoreVersion` / `rollback` 不改。

## 实施步骤

1. 分支 `feat/zip-archive-export-import` + PRD / plan（本文件）+ 需求账本（D-004 修订、D-009 拆分）。
2. `lib/zip.js`：写 zip、读 zip、CRC32、上限与错误码；`test/unit/zip.test.js`。
3. `lib/archive.js`：归档标记、manifest / profile / 摘要 / 命名空间校验；`test/unit/archive.test.js`。
4. 引擎：`exportArchive`、`importArchive`；`pull` 支持 `fetch: false` 与 `source: 'archive'`；`status` 暴露 `exportDir`；`test/integration/engine-archive.test.js`。
5. Host：`exportArchive` / `importArchive` 两个 dispatch 分支，导入走 `serial`。
6. 设置页：新增「离线归档」卡片（导出按钮、路径输入、预览、导入）、EN/ZH 文案、下载式确认块；更新 UI 页面对象与冒烟用例。
7. 文档：两份 README 新增「离线归档」章节与设置页 / 要求条目；`AGENTS.md` 的仓库结构与变更矩阵；`test/AGENTS.md` 的基线；`locale/*.json` 的描述。
8. 门禁：`pnpm check`、`pnpm test:coverage`、`pnpm test:ui`；临时 `DSH_HOME` 自验后清理。

## 风险与回滚

| 风险 | 缓解 | 回滚 |
| --- | --- | --- |
| zip 解析被构造包攻击（路径穿越 / 解压炸弹 / 超大文件） | `lib/zip.js` 只接受最小子集、校验条目名、限制条目数 / 单条 / 总大小、`maxOutputLength` | 拒绝即返回 `blocked: archive-corrupt`，不写任何文件 |
| 导入覆盖本机配置 | 预览 + `confirm` + 兼容性先拒绝 + 备份点先落盘；`dirty` 镜像拒绝 | 删除本次提交（`git reset`）或页面「回滚」；本次实现不自动删除历史 |
| 导出把未预期文件打进包 | 只走 `manifest.json` + `profiles/<profile>/` 子树；导出前凭据扫描 | 删除 `exports/` 下的文件 |
| 大插件数据导致内存峰值 | 单文件 / 总大小上限，超限拒绝并提示改用远端；写 zip 逐条落盘 | 同上 |
| `pull` 新增 `fetch: false` 影响既有路径 | 只在 `source: 'archive'` 时走；其余调用保持原参数 | 移除该分支即回到旧行为 |

## 验收对照

| AE | 落点 |
| --- | --- |
| AE-1 | `test/integration/engine-archive.test.js` 的导出用例（含 `no-snapshot`） |
| AE-2 | 同文件的「exports on one device and imports on another」 |
| AE-3 | 同文件的 dry-run 用例（profile / 镜像 mtime 或内容不变） |
| AE-4 | 同文件的 confirm / rollback 用例 |
| AE-5 | 同文件的 compatibility 用例 |
| AE-6 | `test/unit/archive.test.js` + 集成测的 corrupt / foreign-profile / secrets / unknown data path |
| AE-7 | `test/unit/zip.test.js`（round-trip、CRC、加密、zip64、方法、重复名、越界名、上限） |
| AE-8 | 集成测分别用无远端、git 远端与假 WebDAV 跑导出 / 导入；断言远端未被读写 |
| D-7 | 已被 D-8 取代，用例删除 |
| D-8 | `test/integration/engine-archive.test.js`「an export lands in the archive history and never in the remote version history」「restoring an archive asks first, then writes it and leaves remote sync alone」等 13 例；`test/unit/archive-store.test.js` |
| D-9 | 同文件「the archive and remote rollback stacks are independent」「a rollback stops and names the files another apply changed since, until confirmed」 |
| D-10 | `test/unit/archive-store.test.js`「an archive name carries…」；集成「an export names the profile, the environment, the local time and the device」 |
| D-13 / AE-17..18 | `test/integration/engine-environments.test.js`「discovery reports the versions each environment would upload and download」；`test/unit/client-contract.test.js` 的发现行计数与三处布局契约；`test/ui/settings-sync-smoke.ui.js` 第 7 例 |
| D-11 / AE-13..15 | `test/integration/engine-unrelated-history.test.js` 5 例；`test/e2e/two-device.e2e.js`「a remote with its own history is adopted…」 |
| AE-9 | `pnpm check` / `pnpm test:coverage` / `pnpm test:ui`，见文末验收结论 |

## 验收结论（2026-12-16）

### 兼容性验收修复（2026-12-24）

- D-14：兼容性记录 v2 覆盖所有直接依赖。应用与回溯预检可限时查询当前 profile 配置的 registry，列表刷新和轮询使用可离线取得的元数据。
- D-15：修复方案绑定快照和当前配置，选择由 Host 重新验证。使用修复后的包清单和目标快照 lockfile 进行本机安装。装包失败时使用应用前备份恢复配置并尝试恢复依赖。
- D-16：兼容 DSH 版本建议根据完整的包声明计算，运行时切换遵循当前安装方式。插件修复与现有同步入口共用备份、回滚和上传行为。

验收对应 AE-19 至 AE-21，覆盖旧快照漏报、未确认和过期方案、插件版本更换或移除、失败回滚以及实际 Host 安装。

自验（2026-12-24）：`pnpm check` 458/458、`pnpm test:e2e` 12/12、`pnpm test:ui` 7/7、覆盖率 94.3 / 83.2 / 90.5。用 dev 实例的「个人开发」快照复现：检测判为冲突（`@deepseek-ai/dsh-hook-protocol` 的 peer 要求与 `dsh-remote` 的 Windows `link:` 路径）；选「替换为 0.3.0-rc.3」与「移除 dsh-remote」后安装成功，仓库快照不变，改动显示为待上传；随后回滚恢复原配置。未覆盖：真实 DSH 版本切换（插件无此能力，只给命令）、桌面端更新器、真实豁免写入 `compatibility.json`（集成测用注入的授予函数）。

### 验收结论（2026-12-25）

- 手工验收通过（用户确认）。验收前修掉一处界面问题：图标提示框在设置页滚动容器内靠近左右边缘时被裁切，改为出现前量面板边界，横向不够就移进面板、下方不够就翻到上方；`pnpm check` 459/459、`pnpm test:ui` 7/7。
- dev 实例 `.dsh-dev-zip-archive` 与它的 Web 服务已停止并删除。
- `docs/screenshots/` 的 8 张手册截图已按当前界面重拍：设置页 en/zh（1648 宽）、下载确认 en/zh、插件数据选择器 en/zh、回溯确认 en/zh，并替换了 LFS 中的旧图。
- 提交尚未进行；拟按逻辑拆分（归档核心、引擎与设置页、兼容性与修复、工具类增强、发现与页面布局、提示框裁切、文档与笔记）提交前提交拆分与信息待用户确认。
- 分支 `feat/zip-archive-export-import`（本地；未提交、未推送）。
- `pnpm check`：通过 —— ESLint 0 warning、`docs:check` 通过、单测 + 集成测 414/414。
- `pnpm test:coverage`：行 93.5 / 分支 82.9 / 函数 90.1（阈值 90 / 80 / 85）。
- `pnpm test:ui`：2/2（`UI_BROWSER_CHANNEL=chrome`）。真实 DSH 0.3.0-rc.2 + 临时 `DSH_HOME`；新卡片与导出 / 预览按钮渲染，导入行为由 HTTP 层覆盖。
- `pnpm test:e2e`：11/11（git 双设备 10 + WebDAV 双设备 1），Host 行为无回归。
- `pnpm pack --dry-run`：`lib` 整目录随包发布，`lib/zip.js` / `lib/archive.js` 在内；`test/`、`.agents/` 未进包。
- 自验范围：双设备导出 / 导入往返、预览不落盘、确认前不写入、导入后回滚、插件兼容性拒绝与强制、脏工作树 / 损坏包 / 错 profile / 凭据形态内容 / 未知数据路径的拒绝、无远端与不可达 WebDAV 下仍可导出；均由 `test/integration/engine-archive.test.js` 覆盖。
- 未覆盖 / 已知限制：只保证本插件自写自读，未与第三方 zip 工具互验；不支持加密、zip64、分卷；体积上限只在逻辑层断言，没有构造接近上限的大文件；截图已按当前界面重拍并通过 docs:check。
