| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `feat/plugin-data-recommendations`，未开 PR；验收见 plan 的验收对照） |
| 日期 | 2026-12-22 |
| 需求 | 见本文件 |
| 范围 | 插件数据「参考清单」改名「推荐清单」；按 profile 已安装插件过滤推荐条目；纳入 Plugin Market 收藏条目（沿用 [fixbug 笔记](../../fixbug/2026-12-17/2026-12-17-prd-plugin-market-favorites.md)） |
| 不做 | 检测插件是否已启用或可加载；按插件自报的数据路径自动发现；从用户已加入的 `dataPaths` 中移除未安装插件的路径；新增推荐条目 |

# 插件数据推荐清单

设计见 [plan](./2026-12-22-plan-plugin-data-recommendations.md)。

## 背景

设置页「插件数据」下的参考清单固定列出所有已知路径，包括本机根本没装的插件（例如没有 dshmarket 也会出现 Plugin Market 收藏）。用户看到一条与自己无关的路径，容易误以为需要同步。用户同时希望把 Plugin Market 的 Favorites 纳入清单，并把「参考清单」改叫「推荐清单」。

## 目标与非目标

- G1 推荐清单包含 Plugin Market favorites（`profiles/<profile>/.dsh-market/state.json`）。
- G2 属于某个插件的条目，只有该插件出现在当前 profile 的 `package.json`（依赖或 `dsh.profile.bundles`）时才推荐；DSH 自己写的条目（工作区列表、全局指令）始终推荐。
- G3 界面文案「Reference list / 参考清单」改为「Recommended list / 推荐清单」，两份 README 同步。
- 非目标：不改 `dataPaths` 语义，已加入的路径不因插件卸载而被移除或停止同步。

## 用户场景与需求落点

- US-1 profile 只装了 dshmarket：推荐清单显示工作区列表、全局指令与 Plugin Market favorites，不显示任务板、远程主机与 Windows MCP 版本。
- US-2 用户卸载任务板插件：推荐清单不再显示任务板；如果之前已加入 `task-board/ledger-v2.json`，它仍留在数据列表里照常同步。
- US-3 profile 的 `package.json` 缺失或损坏：推荐清单只剩 DSH 自己的条目，设置页不报错。

## 验收标准

- AE-1 `status.knownData` 在安装 dshmarket 时含 `marketFavorites`，未安装时不含。
- AE-2 每个带插件归属的条目，在其任一归属包被列为依赖或 bundle 时出现，否则不出现；无归属条目始终出现。
- AE-3 `package.json` 缺失时 `status` 正常返回，只含无归属条目。
- AE-4 设置页折叠标题为 Recommended list / 推荐清单；两份 README 结构一致并列出条目与归属插件。
- AE-5 `pnpm check` 通过；`pnpm test:ui` 覆盖推荐清单的渲染。

## 未排期

- 由插件在自己的 manifest 里声明数据路径，替代本插件内置的归属表。
