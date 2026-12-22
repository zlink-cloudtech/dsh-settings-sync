| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `fixbug/plugin-market-favorites`；`pnpm check`、`pnpm test:coverage`、`pnpm test:e2e`（11 个用例）与 `UI_BROWSER_CHANNEL=chrome pnpm test:ui`（3 个用例）通过，AE-1…AE-5 见文末验收对照） |
| 日期 | 2026-12-17 |
| 需求 | 见 [PRD](./2026-12-17-prd-plugin-market-favorites.md) |
| 范围 | `lib/data.js` 的参考清单与警告规则、引擎 status 传入 profile 名、`client.js` 标签与中英文词典、两份 README、对应单测与集成测 |
| 不做 | 字段级合并、自动上传、改默认 `dataPaths`、改 dshmarket 状态格式、跨 profile 名迁移 |

# 同步 Plugin Market 收藏：设计与实施

## 决策记录

### D-1 复用插件数据路径，不新增同步类型

- 依据：favorites 写在当前 profile 的 `.dsh-market/state.json` 里；现有 `dataPaths` 已能整份同步 `$DSH_HOME` 下的文件，上传 / 下载 / 回滚 / 冲突确认与净空规则都是现成的。
- 落法：只在参考清单里增加一条 `KNOWN_DATA_PATHS` 条目；用户点 **Add** 后照常写入 `dataPaths`，由既有的手动上传携带、下载镜像恢复。
- 被否方案：把 favorites 抽成新的独立同步文件。需要读写 dshmarket 的文件并在下载时合并回 `state.json`，等于在通用数据路径之外新增一套语义，超出这次缺陷修复。

### D-2 用 `{profile}` 占位符在生成参考清单时展开当前 profile 名

- 依据：`KNOWN_DATA_PATHS` 是模块级静态清单，而路径里的 profile 目录名（常见为 `web`）取决于当前实例。写死 `web` 会让其它 profile 看到一条不存在的路径。
- 落法：条目写成 `profiles/{profile}/.dsh-market/state.json`；`describeKnownDataPaths(home, profileName)` 用运行中的 profile 名替换 `{profile}` 后再计算 `exists` / `bytes`，`engine.status()` 传入自己的 `profileName`。存进 `dataPaths` 的是展开后的实际路径（与其它参考条目一致），引擎其余路径完全不用改。
- 被否方案：在引擎的所有 `dataAbsPath` 调用处统一替换占位符，让模板可跨设备解析。当前快照本来就按 `profiles/<profile>/` 隔离，profile 名不同的快照会被拒绝（WebDAV）或不在同一命名空间；为这个边界新增一层模板语义不值当。

### D-3 同步的是整个 `state.json`，不是只有 favorites 字段

- 依据：`favorites` 与 `disabled`、`groups`、`notes` 等写在同一个 `state.json` 里，没有单独的 favorites 文件；插件数据路径的语义是整份文件。
- 落法：参考条目标签按用户诉求叫 **Plugin Market favorites**，README 明确说明这条路径同步的是整份市场状态文件——收藏之外还包括分组、备注、停用的插件等其它选择。冲突沿用既有插件数据规则：两边都改过时下载先确认、然后整份替换。

### D-4 `profiles/...` 的 generated 警告对 `.dsh-market/state.json` 豁免

- 依据：`warningsFor` 目前把所有 `profiles/` 路径判为 generated（「插件会自动重建」）。但市场状态文件是用户的持久选择，不会自动重建；存在的警告弹窗也与「参考清单里的路径不带警告」的既有约定冲突。
- 落法：`profiles/` 仍触发 generated，唯独 `profiles/<name>/.dsh-market/state.json` 豁免；加入该路径不弹警告。

### D-5 不加入 `DEFAULT_DATA_PATHS`

- 依据：默认清单只在首次安装预置 `storages/workspace.json`，其它常用路径都通过参考清单让用户选择；自动同步的范围扩大需要单独评审。
- 落法：只增加参考条目，不加就不参与同步。

## 架构与数据流

```
dshmarket: profiles/<profile>/.dsh-market/state.json { favorites: [...] }
        │
        ▼
describeKnownDataPaths(home, profileName) → status.knownData[marketFavorites]
        │  Add（无警告）
        ▼
saveConfig(dataPaths 加入 'profiles/<profile>/.dsh-market/state.json')
        │  手动 Upload
        ▼
快照 profiles/<profile>/data/profiles/<profile>/.dsh-market/state.json
        │  另一台设备 Download and apply（无需先配置路径）
        ▼
设备 B 的 profiles/<profile>/.dsh-market/state.json → Favorites 与 A 一致
```

## 实施步骤

1. `lib/data.js`：`KNOWN_DATA_PATHS` 增加 `marketFavorites` 条目；`describeKnownDataPaths` 接收 `profileName` 并展开 `{profile}`；`WARNING_RULES` 的 generated 规则豁免这份状态文件。
2. `lib/engine.js`：`status()` 调用 `describeKnownDataPaths(home, profileName)`。
3. `client.js`：`KNOWN_LABEL.marketFavorites` 与 EN / ZH 词典增加 `Plugin Market favorites` / `插件市场收藏`。
4. `README.md` / `README-zh.md`：插件数据说明加入这条参考条目，并说明整份状态文件的同步含义。
5. 单测与集成测：路径按 profile 生成、无警告、`exists` 随文件变化；加路径后双设备上传 / 下载得到相同的 favorites。

## 风险与回滚

- 风险：用户看到标签只写 favorites，却同步了市场状态里的其它字段。README 明确说明整份文件语义；冲突仍走既有的确认流程。
- 风险：profile 名不同时路径指向另一目录。快照本身按 profile 隔离，本改动只影响当前运行 profile 的参考条目，不引入跨 profile 的路径映射。
- 回滚：删除参考条目、标签与文档段落，恢复警告规则；没有数据迁移，也没有已发布的配置变更。

## 验收对照

- AE-1：`describeKnownDataPaths(home, 'web')` 的 `marketFavorites` 行为 `profiles/web/.dsh-market/state.json`，`warnings` 为空；换成另一个 profile 名得到对应路径。
- AE-2：存在状态文件时 `exists: true`、`kind: 'file'`；不存在时为 `false`；加入后 `saveConfig` 保存的是展开后的实际路径。
- AE-3：集成测中设备 A 保存该路径并 upload，设备 B 未配置路径下载后读到同样的 `favorites`。
- AE-4：两份 README 的插件数据段与中英文标签已更新；`pnpm docs:check` 通过。
- AE-5：`pnpm check`、`pnpm test:coverage` 通过；`pnpm test:e2e` 11 个用例通过，`UI_BROWSER_CHANNEL=chrome pnpm test:ui` 3 个用例通过（新增的 UI 用例验证渲染后的参考清单显示 `Plugin Market favorites · profiles/web/.dsh-market/state.json`）。

