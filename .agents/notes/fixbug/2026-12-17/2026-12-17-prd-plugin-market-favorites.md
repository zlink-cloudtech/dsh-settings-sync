| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `fixbug/plugin-market-favorites`；验收结论见 [plan](./2026-12-17-plan-plugin-market-favorites.md)） |
| 日期 | 2026-12-17 |
| 需求 | 见本文件 |
| 范围 | 在「插件数据」参考清单里加入当前 profile 的 Plugin Market 状态文件 `profiles/<profile>/.dsh-market/state.json`，让 Favorites 里收藏的插件能随手动上传与下载 |
| 不做 | 只同步 favorites 字段；把插件数据纳入自动上传；为市场状态做逐字段合并；跨 profile 名迁移；修改 dshmarket 自己的存储格式；默认勾选该路径 |

# 同步 Plugin Market 收藏

设计与实施取舍见 [plan](./2026-12-17-plan-plugin-market-favorites.md)。

## 背景

「设置 → 配置同步 → 插件数据 → 参考清单」列出了可以挑选的插件数据路径，但其中没有 Plugin Market 的收藏：Favorites 页签里有若干已收藏的插件，换一台设备并下载快照后这份清单不会跟过去。

dshmarket 把收藏存进当前 profile 的 `.dsh-market/state.json` 的 `favorites` 字段（与分组、备注、停用列表等其它市场状态同一个文件），不是单独的收藏文件。插件数据路径按 `$DSH_HOME` 下的相对路径整份读写，所以可同步的单位是这份状态文件。

## 目标与非目标

### 目标

- G1 参考清单中出现当前 profile 的 Plugin Market 状态路径，并带有可翻译的名称，用户能像安装其它参考条目一样点 **Add** 加入。
- G2 加入该路径后，手动上传把状态文件带进快照；另一台从未配置过这条路径的设备下载后，`favorites` 与本机一致。
- G3 路径按运行中的 profile 名称生成，不写死 `web`；它不是「自动重建」的生成数据，加入时不会弹出误导性的警告。

### 非目标

- 不新增只同步 `favorites` 一个字段的机制；沿用「插件数据按整份文件同步、冲突时确认后整份替换」的既有语义。
- 不把路径加入默认清单；不加就不参与同步，决定权仍在用户。
- 不修改 dshmarket 或它的 `state.json` 结构。

## 用户场景与需求落点

- US-1 用户在设备 A 的 Plugin Market 里收藏了 10 个插件：打开 **设置 → 配置同步 → 插件数据 → 参考清单**，看到 `Plugin Market favorites · profiles/web/.dsh-market/state.json`，点 **Add** 后手动上传。
- US-2 设备 B 装好插件后下载并应用同一快照（无需预先配置这条路径）：`profiles/<profile>/.dsh-market/state.json` 写入本机，Plugin Market 的 Favorites 页签出现同样的 10 条收藏。
- US-3 用户没有把这条路径加入清单：下载快照里没有它时不删除本机市场状态；手工修改收藏后也不自动上传。

## 验收标准

- AE-1 参考清单（`status.knownData`）包含 `id: marketFavorites` 的行，路径是 `profiles/<当前 profile 名>/.dsh-market/state.json`，且该行不带警告。
- AE-2 该路径存在时行内显示文件大小，不存在时显示为本地缺失；加入路径后保存的 `dataPaths` 使用的是展开后的实际路径。
- AE-3 设备 A 加入该路径、写入带 `favorites` 的状态文件并上传后，设备 B（未配置路径）下载得到同样的文件内容。
- AE-4 两份 README 的插件数据说明提到这条参考条目与整份状态文件同步的含义；中英文标签同步更新。
- AE-5 `pnpm check`（lint、文档校验、单测与集成测）通过，覆盖率不低于行 90 / 分支 80 / 函数 85。

## 未排期

- 收藏的跨设备合并（例如两边同时收藏不同插件时取并集）。
- 针对 Plugin Market 其它字段的独立同步开关。

