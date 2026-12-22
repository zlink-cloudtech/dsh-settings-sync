| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `feat/plugin-data-recommendations`，未开 PR；验收见 plan 的验收对照） |
| 日期 | 2026-12-22 |
| 需求 | 见 [PRD](./2026-12-22-prd-plugin-data-recommendations.md) |
| 范围 | `lib/data.js` 的 `KNOWN_DATA_PATHS` 归属字段、`installedPackages()`、`describeKnownDataPaths()` 过滤；`lib/engine.js` status 读取 profile `package.json`；`client.js` 文案；两份 README；单测、集成测与 UI 用例 |
| 不做 | 读取 `node_modules` 判断是否真正装好；查询插件启用状态；改默认 `dataPaths` |

# 插件数据推荐清单：设计与实施

## 决策记录

### D-1 Plugin Market 收藏沿用既有实现

- 依据：`fixbug/plugin-market-favorites` 已实现 `marketFavorites` 条目、`{profile}` 占位符与 `profiles/` 警告例外，但未合入 main。
- 落法：把该提交 cherry-pick 到本分支，再在其上叠加插件检测与改名；原笔记保留在 `fixbug/2026-12-17/`。
- 被否方案：重写一份。重复劳动，且会与原分支产生冲突。

### D-2 以 profile `package.json` 判定「插件存在」

- 依据：`dependencies` 与 `dsh.profile.bundles` 是 profile 安装了什么的权威来源，引擎本就读这个文件，且不需要 import DSH 包（保持 `lib/engine.js` 无 DSH 依赖的不变量）。
- 落法：`installedPackages(manifest)` 返回依赖名与 bundle 名的并集；文件缺失或格式错误时返回空集，只推荐 DSH 自己的条目。
- 被否方案：检查 `node_modules/<name>` 是否存在。安装中或刚下载快照时会短暂不一致，且多一次文件系统探测；按 bundle 启用状态判断需要问 Host，引擎拿不到。

### D-3 归属写在推荐表里，按「任一包存在」判定

- 依据：`dsh-ssh.json` 由 `@zlink-cloudtech/dsh-ssh` 写入，但用户常通过 `@zlink-cloudtech/dsh-remote` bundle 间接安装它，profile 里只列 bundle 名。
- 落法：条目加可选 `plugins: string[]`；没有该字段的条目（`workspace`、`agents`）属于 DSH 自身，始终推荐。

### D-4 只过滤推荐，不动已加入的路径

- 依据：`dataPaths` 是用户的明确选择；插件卸载后数据文件仍可能有价值，自动移除会丢数据语义。

## 架构与数据流

`status()` → 读 `<profileDir>/package.json` → `installedPackages()` → `describeKnownDataPaths(home, profileName, installed)` 跳过归属包都不在集合里的条目 → `knownData` → 设置页「推荐清单」再滤掉已在 `dataPaths` 里的路径。

## 实施步骤

1. cherry-pick favorites 提交。
2. 给 `KNOWN_DATA_PATHS` 加归属，新增 `installedPackages()`，`describeKnownDataPaths()` 增加第三参数。
3. status 传入已安装集合；`client.js` 改文案。
4. 单测、集成测、UI 用例与页面对象；两份 README 与 `test/AGENTS.md`。

## 风险与回滚

- 归属表写错会把某条推荐藏起来；用户仍可用 **浏览…** 手动加入。单测逐条验证每个归属包都能让条目出现。
- 回滚：撤销本分支提交即可，`dataPaths` 存储格式未变。

## 验收对照

- AE-1 / AE-2：`test/unit/data.test.js`（`a plugin entry is recommended only while one of its plugins is installed`）与 `test/integration/engine-data.test.js`（`the status recommends plugin data only for plugins the profile installs`）。
- AE-3：同一集成用例的缺失 `package.json` 场景。
- AE-4：`client.js` 文案、`test/ui/plugin-data-recommended.ui.js`、两份 README 的 §Plugin data / §插件数据。
- AE-5：`pnpm check`（387 个用例）、`pnpm test:coverage`（行 94.25 / 分支 83.35 / 函数 91.55）、`pnpm test:e2e`（11 个）与 `UI_BROWSER_CHANNEL=chrome pnpm test:ui`（3 个）通过。README 截图是 git LFS 指针，本 worktree 未拉取图片，未核对截图里是否露出旧标题「Reference list」，评审时需确认。
