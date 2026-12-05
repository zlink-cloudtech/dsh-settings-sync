# 引入 notes 归档规范与门禁 · 2026-12-05

| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（PR #13，分支 `docs/notes-archive-convention`） |
| 日期 | 2026-12-05 |
| 需求 | 无独立 PRD：只引入开发过程的归档约定与文档门禁，插件运行时行为不变 |
| 范围 | `AGENTS.md` 新增 §Notes；`scripts/docs-check.js` 校验归档形状与互链；`test/unit` 配套用例；本仓库第一份笔记 |
| 不做 | 不改 `index.js` / `client.js` / `lib/**`；不动两份 README 与 `locale/*.json`；不迁移历史笔记（本仓库此前没有）；不新增第二份文档门禁脚本 |

## 背景

需求与设计只留在了会话与 PR 描述里：为什么这样设计、放弃了哪些方案、验收结论是什么，代码与 `AGENTS.md` 都承载不了。同类插件仓库 `agent-remote-host` 已用 `.agents/notes/` 归档这些信息，本仓库沿用同一形状，并把它从「写在文档里的约定」变成可校验的门禁，避免规范实际无人执行。

## 决策记录

| 编号 | 决策 | 依据 / 被否方案 |
| --- | --- | --- |
| D-1 | `<type>` 取全局 `~/.dsh/AGENTS.md` 的完整分支类型表，不只 `feat` | 本仓库的分支历史里 `fixbug/*`、`docs/*` 很常见，只允许 `feat` 会逼着把修 bug 的设计记录塞进错误的目录。被否：照抄参考仓库只要 `feat` |
| D-2 | 校验写进现有的 `scripts/docs-check.js`，不新建脚本 | 归档校验本质是文档形状校验，复用 `linksOf` / `anchorsOf` / `headingsOf` 与同一份 `pnpm docs:check` 门禁；多一个脚本就多一个 CI 步骤与一处文档。被否：`scripts/notes-check.js` 独立门禁 |
| D-3 | notes 并入 `checkLinks` / `checkImages` 的默认文档集合 | 笔记里的相对链接与截图必须和手册一样不许断；把它放在同一次遍历里，报错格式与行号天然一致。被否：让笔记自己再走一遍链接检查 |
| D-4 | 目录与文件名的日期必须一致，且只认 `feat/<日期>/` 这种三层形状 | 日期是唯一的排序维度；文件名前缀和目录不一致时 `rg` 与目录树会给出矛盾的线索 |
| D-5 | 只在「有 prd 没 plan」时放过，不对「有 plan 没 prd」沉默 | plan 常常先于 PRD 落地（构建、门禁类改动），所以允许只有 plan，但要求「需求」行写明「无独立 PRD：<原因>」，免得读者以为漏了 PRD |
| D-6 | 不改 `.gitignore` | `.agents/worktrees/.gitignore` 已经是 `*`，只忽略工作树；notes 与 `docs/` 同级入库。被否：在根 `.gitignore` 里加忽略规则（会让归档进不了仓库） |
| D-7 | 校验只覆盖形状、头部表格、互链与链接锚点，不判断内容质量与状态真实性 | 内容真假需要一个读者判断；把「状态是否回填」写成自动门禁只能靠关键字，容易诱发敷衍的通过。这一条按评审项处理，和截图是否过期同类 |
| D-8 | 笔记不链接 `README.md` 的具体章节，需要时链接 `AGENTS.md` | notes 不进 npm 包，反过来把行为规格重复一遍会制造第二个事实源；行为仍以两份 README 为准 |

## 架构与数据流

```
.agents/notes/<type>/<YYYY-MM-DD>/<YYYY-MM-DD>-<kind>-<slug>.md
        │
        ├─ checkNotes   → 路径形状 / 日期一致 / kind / slug / H1 / 头部表格五行 / prd↔plan 互链
        └─ checkLinks + checkImages（默认文档集合）→ 断链、错锚点、缺图
                          │
                     pnpm docs:check ─→ CI lint job
```

- `listNotes({ root })` 递归 `.agents/notes`，跳过点文件（`.DS_Store` 之类），返回仓库相对路径；目录不存在时返回空数组，所以干净 clone 与还没建笔记的仓库都检查通过。
- `checkNotes` 先把每个文件读一次，再做配对校验；一个文件的多处问题一次性全报，不中断在第一条。
- `checkLinks` / `checkImages` 的 `documents` 入参仍然可覆盖：单测用临时目录驱动它们，仓库级 `run()` 才追加笔记。

## 实施步骤

1. 建分支 `docs/notes-archive-convention`。
2. `scripts/docs-check.js`：新增 `NOTES_ROOT`、类型表、`NOTE_ROWS`、日期与文件名正则；导出 `listNotes`、`checkNotes`；`checkLinks` / `checkImages` 默认集合追加笔记；`run()` 与 CLI 文案带上 notes。
3. `AGENTS.md`：文档地图、仓库结构、不变量、开发流程、§变更 → 文档 各加一行或一条，并新增 §Notes（目录与命名、新需求怎么放、文件骨架、维护）。
4. `test/unit/docs-check.test.js`：形状与互链的 8 条用例；`test/unit/publish-manifest.test.js`：断言 `.agents/notes/` 不进 tarball。
5. `test/AGENTS.md`：说明 docs-check 单测同时驱动笔记校验，并按实测更新用例基线。
6. 本文件入库后跑 `pnpm check` 与 `pnpm pack --dry-run`。

## 风险与回滚

- 风险：形状校验过严会让将来的笔记卡门禁。缓解：错误信息直接给出期望形状；只有「有 plan 无 prd」这类真实歧义才需要作者补一句说明。
- 风险：`checkLinks` 默认集合变大，笔记里的外部链接会被当作相对路径报错。缓解：`SCHEME` 判断已跳过 `http(s):` 等带协议的目标；笔记引用外部仓库时写完整 URL 即可。
- 回滚：三个文件的改动互相独立，回退 `scripts/docs-check.js` 与 `AGENTS.md` 的 §Notes 即可恢复原状；已归档的笔记本身不影响运行。

## 验收对照

| 验收 | 手段 | 结果 |
| --- | --- | --- |
| 规范可执行 | `test/unit/docs-check.test.js` 的 9 条新用例覆盖形状、日期、kind/slug、头部表格、H1、prd↔plan 互链、无 PRD 声明、空归档与笔记链接 | 全部通过 |
| 不回归 | `pnpm check`（lint + docs:check + test） | 278 个用例全通过，`docs:check` 通过 |
| 覆盖率不降 | `pnpm test:coverage` | 行 94.6 / 分支 85.7 / 函数 91.5，闸门保持 |
| 不进包 | `pnpm pack --dry-run` | 清单里没有 `.agents/` |
| 归档可用 | 本文件即按新规范写成的第一份笔记 | 本文件 |

## 未排期

- 把「状态是否回填」做成提醒（例如 PR 模板里加一条勾选）而不是自动门禁。
- 在 CI 里对 `.agents/notes/**` 单独跑一次 `code --diff` 之类的可读性检查——目前认为收益不抵维护成本。
