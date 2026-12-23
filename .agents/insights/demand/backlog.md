# 候选需求清单

编号稳定、不复用；本文件只放活跃需求（候选、已接纳、已交付）。已废弃的候选移到 `discarded.md`，不在本文件保留。去重键是「需求陈述归一化指纹 + 来源 id」，记在 `state.json` 的 `candidates` 里。

证据条数 = 去重后的来源条数：一个 issue、一个仓库、一条顶层差集各记 1；同一来源再次出现只更新「最近复现」，不累加。

优先级（P0–P3）、价值（1–5）、成本（S/M/L）、复核日由每日复核任务填写，其它任务不要改；已接纳、已交付的这四列记 `—`。候选按优先级 → 价值降序 → 编号升序，已接纳与已交付排在后面。在状态里追加「；人工锁定」可让复核不复评该行。规则见 [复核 plan](../../notes/chore/2026-12-22/2026-12-22-plan-demand-review.md) 的 §评分与废弃规则。

| 编号 | 需求 | 首次发现 | 最近复现 | 证据 | 来源组 | 优先级 | 价值 | 成本 | 复核日 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D-010 | `$DSH_HOME/skills` 新增技能目录不在同步参考清单，换机后已安装技能不会跟走 | 2026-12-17 | 2026-12-23 | 8（E：顶层差集；D：yjwffgsfm 默认扫描 `skills/**`、dsh-config-manager 外部 issue #220、Skystmyr/dsh-simple-sync 技能模块、PaulWangCN/dsh-sync-helper 默认同步技能、catmasks/dsh-settings-sync、lvrgb777/dsh-backup-sync、Jeson-f/dsh-config-vault） | E、D | P0 | 4 | M | 2026-12-23 | 候选 |
| D-012 | 插件数据路径靠手工填写，未读取插件 package.json 的 `dsh.dataDirs` 声明来自动发现 | 2026-12-17 | 2026-12-19 | 2（D：DS-Bot #4061、dsh-mnemon #846） | D | P0 | 4 | M | 2026-12-23 | 候选 |
| D-014 | git 后端没有指定 SSH 私钥 / `GIT_SSH_COMMAND` 的入口，非默认私钥或内网裸仓库只能改系统 ssh 配置 | 2026-12-18 | 2026-12-19 | 1（D：外部同类插件 issue #8） | D | P0 | 4 | M | 2026-12-23 | 候选 |
| D-008 | 插件数据只能按整目录同步：选中父目录（如代码根目录）时无法排除子目录与缓存，整棵子树会被打包 | 2026-12-09 | 2026-12-21 | 3（D：外部同类插件 #5、#6 + 同类项目 #179） | D | P1 | 4 | L | 2026-12-23 | 候选 |
| D-005 | 与五条同名仓库并列，按名字搜索容易装错 | 2026-12-07 | 2026-12-23 | 5（D：同名条目） | D | P1 | 3 | S | 2026-12-23 | 候选 |
| D-007 | Git 后端支持仓库内子目录前缀，便于多个工具共用一个私有仓库 | 2026-12-07 | 2026-12-23 | 1（D：外部 issue #131） | D | P1 | 3 | M | 2026-12-23 | 候选 |
| D-009 | 共享 `~/.agents` 目录（skills、AGENTS.md）不在同步范围，dataPaths 目前只能位于 `$DSH_HOME` 内 | 2026-12-17 | 2026-12-23 | 5（D：dsh-config-manager PR #175 与外部 issue #220、yjwffgsfm/dsh-config-sync、lvrgb777/dsh-backup-sync、misszhang-enfu/dsh-config-migrate） | D | P1 | 3 | L | 2026-12-23 | 候选 |
| D-015 | 模型供应商 API Key 等凭据存放在 `.credentials.yaml`，无法随配置跨机迁移、只能逐台重填；可选方向是默认关闭、口令加密的凭据包同步，而不是明文入库 | 2026-12-22 | 2026-12-23 | 7（D：Skystmyr/dsh-simple-sync、PaulWangCN/dsh-sync-helper、dsh-config-manager 外部 issue #226、Xraytion-Git/DshProfileSync-Open、Jeson-f/dsh-config-vault、nancao-mac/dsh-model-config-sync、GTX300011/synchub-dsh） | D | P1 | 3 | L | 2026-12-23 | 候选 |
| D-016 | 多设备同时修改全局 `AGENTS.md` 时没有内容级合并，只能整份选「用本机 / 用云端」；跨平台同步还会因平台专属分区导致拉取失败 | 2026-12-23 | 2026-12-23 | 1（D：huanyu-a/dsh-profile-config-sync 外部 issue #33） | D | P1 | 3 | L | 2026-12-23 | 候选 |
| D-001 | `$DSH_HOME/dsh-kube.json`（Kube 插件集群配置）不在同步白名单，也不在设置页参考清单 | 2026-12-07 | 2026-12-23 | 1（E：顶层差集） | E | P2 | 2 | S | 2026-12-23 | 候选 |
| D-002 | 全局 `settings.yaml` 不在同步范围，应先评估可同步的非敏感键 | 2026-12-07 | 2026-12-23 | 1（E：顶层差集） | E | P2 | 2 | M | 2026-12-23 | 候选 |
| D-003 | 只能同步当前绑定的 profile，第二个 profile 不随同步走 | 2026-12-07 | 2026-12-23 | 1（E：`profiles/dsh-tui`） | E | P2 | 2 | L | 2026-12-23 | 候选 |
| D-011 | 远端不可达时启动检查只写 warn：无离线降级/退避，也无用户可见状态 | 2026-12-17 | 2026-12-17 | 1（F：本机启动日志 7 次） | F | P2 | 2 | M | 2026-12-23 | 候选 |
| D-013 | 同步清单内的文件带凭据形态字段时（本机为 `dsh-ssh.json` 的主机凭据字段），上传被整轮拒绝；界面只报命中数量，不指出文件与行号，也没有按路径/字段豁免的入口 | 2026-12-18 | 2026-12-23 | 1（F：本机上传被拒 + 扫描复现 2 处） | F | P2 | 2 | M | 2026-12-23 | 候选 |
| D-004 | 后端只有 git，缺 WebDAV / S3 / zip 导出等可选后端 | 2026-12-07 | 2026-12-18 | 10（D：同类插件检索） | D | — | — | — | — | 已交付 WebDAV 后端（v0.8.0，PR #16；任务板 `8971bfd9-38d2-4295-83f2-1de3ecd1b386`） |

## 备注

- D-008：同类插件 QcWyGm/dsh-config-sync-plugin 已在 0.4.61（2026-12-09）实现「工作区单项排除 + 默认排除 cache 与历史快照目录」，其回复说明被排除对象仍保留登记与归属合并、只是不抓不铺目录内容。需求被外部实现验证；来源未变，证据条数不累加，但优先级应按「竞品已有、本插件缺失」提高。
- D-008 后续（2026-12-12）：该插件 #4–#7 已全部关闭，12-11 连发 0.4.63–0.4.65，均未再改排除逻辑；排除粒度在 0.4.61 后保持稳定。
- D-008 后续（2026-12-13）：12-12 又发 0.4.66–0.4.68（分支分叉一键处理、路径占位符正则修复、回退说明改云端拉取），仍未再改排除逻辑；证据维持 2。
- 观察（未立候选）：该插件 0.4.63 新增「同步内容每组每项体积与总大小」与「推送失败时自动清理仓库历史并重试」。属维护者自身迭代、没有对应 issue，暂不作为需求证据；若后续出现用户侧同类诉求或本仓库推送因体积失败，可据此立候选。
- 观察（未立候选，2026-12-13）：同类检索新增 `mobius-2046/dsh-config-sync-lite`（12-12 创建，git-only，只同步 profile 四文件与全局 `AGENTS.md`，同步清单 / AGENTS 开关 / 备份保留数量可配）。其差异化能力本插件已有或属参数细节，也未增加非 git 后端证据，故只作竞品观测。
- D-008 后续（2026-12-14）：新增一条去重来源——同类项目 `xiajiajun516/dsh-config-manager` 的用户诉求 #179（12-12 14:52 创建、14:56 关闭）：插件数据整块 all-or-nothing、没有体积与条目上限，实测单目录可达 902 MB / 1317 文件；期望按插件列出体积与文件数、逐项独立开关、超限项默认排除并列出。证据 2→3。该条早于上轮游标，属关键字未命中的漏计，补记而非本窗口新增。同向的“体积展示 / 超限默认排除 / 逐项开关”并入 D-008 作为子项，不另立编号。
- D-006 后续（2026-12-14）：窗口内登记仓库为另外两条插件（`dsh-owned-skills`、`dsh-memory-lite`）移除了同类“路由风险”说明，说明按维护者请求修正这条描述是已验证可走的路径；本仓库条目自 12-03 未改，仍带过期句子，收录本身未丢（条目文件与 README 生成结果都在）。
- 观察（未立候选，2026-12-14）：同类项目 #186（维护者经 AI triage 提出）：加密通道“是否加密”只看本机凭据槽位，清空密码或换机未迁凭据后会把明文推到已有密文的远端。属竞品自身 fail-open 缺陷，不是用户诉求；记录一条语义参考：若将来引入加密通道，“远端已有密文”必须纳入 fail-closed 判据。
- 观察（未立候选，2026-12-14）：DSH 0.3.0-rc.1 在生态扩散，多个插件因 `engines.dsh` / peer 上限把 0.3.0-rc.1 排除而无法加载；本插件 `engines.dsh` 只设下限、无上限，不受影响，其兼容性检查已覆盖“快照插件在本机跑不起来”的提示。
- 周复盘（2026-12-14）：无重复候选可合并、无失效候选；前三优先级与排序口径见 `2026-12-14.md` §周复盘（D-006、D-005、D-008）。
- D-009（2026-12-17）：dsh-config-manager 0.16.0（12-15 发布，12-16 合并 PR #175）新增默认关闭的 `sharedAgents` 分区，覆盖 `~/.agents` 下的 skills 与 AGENTS.md；同窗口新建的 yjwffgsfm/dsh-config-sync 默认把 agentsHome 列为根。两个独立来源同向；本插件 dataPaths 只能读 `$DSH_HOME` 内路径，需要单独设计边界与排除规则。
- D-010（2026-12-17）：宿主升级后发现 `$DSH_HOME/skills` 新顶层目录（3 个技能，约 400 KB，含 `.skillkit-meta.json`），不在同步参考清单；yjwffgsfm 默认扫描 `skills/**`，同向。
- D-011（2026-12-17）：12-14 至 12-16 共 7 个启动日志出现 settings-sync 启动检查失败，均为远端不可达（DNS 解析失败）；状态文件没有 lastError，页面也不展示失败状态。仅记本机日志 1 个来源。
- D-012（2026-12-17）：12-15，dsh-config-manager 维护者在 DS-Bot #4061、dsh-mnemon #846 提出 `dsh.dataDirs`：由插件在 package.json 声明数据目录，供备份/迁移工具自动发现；两个 issue 各记 1。本仓库没有 `dataDirs` 支持。
- 观察（未立候选，2026-12-17）：DSH 0.3.0-rc.3 已安装；dsh-config-manager #196 暴露 0.3.0-rc.2 的 engines 上界兼容事故（12-14 提、12-15 关）。本插件 engines.dsh 只有下限，0.3.0-rc.3 下加载正常，不立候选。
- 观察（未立候选，2026-12-17）：QcWyGm/dsh-config-sync-plugin 0.4.69–0.4.81（12-14 至 12-16）以稳定性修复为主，新增云端待拉取提示（0.4.73）与 DSH 更新期间抑制自动同步（0.4.75）；未改排除语义，也无对应 user issue，不立候选。
- 观察（未立候选，2026-12-17）：新同类仓库 yjwffgsfm/dsh-config-sync（12-16 创建）有默认根 agentsHome、skills/**、事务 apply / verify / rollback / CLI 等能力；不支持 WebDAV，不增 D-004 证据。
- 观察（未立候选，2026-12-17）：dpskk2/dsh-chatsync 12-15 更新，主打会话、附件与工作区文件同步；本插件按 plan D-8 不同步 sessions，不立候选。
- 观察（未立候选，2026-12-17）：dsh-config-manager #207（12-16 新开）报 desktop 档案下三通道凭据槽位缺失，属竞品自身作用域缺陷；记录一条语义参考：若本插件引入按档案隔离的凭据槽位，必须带上档案作用域。
- D-013（2026-12-18）：12-17 10:08 的自动上传被凭据扫描整轮拒绝（`refused to commit: 2 credential-shaped value(s) found`）；用 `lib/secrets.js` 对当前同步清单复现，2 处命中都在 `dsh-ssh.json` 第 81、97 行（inline-credential），即该文件里的 SSH 主机凭据字段。设置页只显示命中数量，不指出文件与行号，也没有按路径或字段豁免的入口；`pendingUploadAt` 停在 12-17 10:35，本机快照仓库最后一次成功提交是 12-12。需求不是「放宽扫描」，而是「命中可定位 + 可逐项豁免」。
- D-014（2026-12-18）：同类插件外部 issue #8（12-17，外部用户）：面板里的 `sshKey` 只用于探测，推送/拉取执行链不读它；私钥不在默认文件名、又没有对应 ssh 配置时 push 失败。本插件 README 写明凭据须事先可用、插件既不提示也不存储，所以等价缺口是「没有指定私钥或 `GIT_SSH_COMMAND` 的入口」，失败文案只能依赖 git 原文。
- 观察（未立候选，2026-12-18）：dsh-config-manager #213（12-17，外部用户）报空 WebDAV 远端首次同步被判成 `remote-manifest-corrupt`，根因是父集合不存在的 409 被当成清单损坏。本插件 `ensureCollection` 逐段 MKCOL 并容忍 405 / 301 / 409，空远端首传无需手工建目录，需求在本插件已成立。
- 观察（未立候选，2026-12-18）：QcWyGm/dsh-config-sync-plugin 0.4.82–0.4.87（12-17）以远端配额与分包含量为题（清理陈旧指纹包、静态大目录分包改默认关闭、push 被拒给分叉清单、同步后重启开关）；仍属维护者自驱、无对应 user issue，按 2026-12-10 的口径不立候选，排除粒度未变。
- 观察（未立候选，2026-12-18）：x-man97/dsh-remote-workspace（12-17 创建）是远程工作区单品，附带配置/数据同步，不改变同类后端与排除粒度的分布。
- 勘误（2026-12-18）：D-006 的「条目仍称路由无访问校验」表述与条目现状不符——该句在本窗口之前就已消失，前几轮属沿抄；登记仓库的 README 是营销页、不逐条列插件，此前把「README 生成结果」当作收录证据的写法不成立。本轮只以条目文件为据，证据条数不变（条目内容仍过期：英文描述为空、中文只提 Git）。
- D-014 后续（2026-12-19）：来源 issue #8 已被竞品 0.4.92（12-18）修复并关闭，做法是在推送/拉取执行链注入 `GIT_SSH_COMMAND`。需求被外部实现验证；来源未变，证据维持 1，优先级按「竞品已有、本插件缺失」参考。
- D-008 后续（2026-12-19）：竞品 0.4.94 把排除名单收编为高级开关，含插件数据排除通配、一级目录跳过、单文件体积上限；同类项目维护者在 #179 回复，以 `dsh.dataDirs` 声明作为「按插件分项、可单独勾选」的基础。D-008 与 D-012 在竞品侧被同一设计串起来，立项时宜一起评估。证据维持 3。
- D-012 后续（2026-12-19）：同类项目 v0.17.0 发布 `dsh.dataDirs` 第 2 版（数据目录可声明在 `$DSH_HOME` 下、换机按新位置落位、补英文规范），并由维护者开 #218 征集适配；#218 属维护者推广，不计证据。
- D-013 后续（2026-12-19）：重跑扫描仍是 `dsh-ssh.json` 2 处命中；`pendingUploadAt` 前移到 12-18，本机快照仓库最后一次成功提交仍是 12-12，本机与远端已分叉 6 天以上。
- 观察（未立候选，2026-12-19）：竞品 0.4.93 把 git stderr 透传到面板、0.4.97 单文件被占用时跳过并记录；均为维护者自驱、无 user issue。
- 观察（未立候选，2026-12-19）：插件提交渠道出现 `dsh-backup` 的收录证据补充（会话与设置备份、恢复、迁移，可选同步到 GitHub 私有仓库），只作竞品观测。
- 运行连续性（2026-12-21）：12-20 那次运行只写出日报，未更新台账、游标与本清单，也未提交；本轮从 12-19 游标起覆盖两天，12-20 日报原文随本轮入库。
- D-006 后续（2026-12-21）：`awesome-dsh-plugin/awesome-dsh-plugin` 的条目自 12-03 未改，中英文都还写「HTTP 路由没有 DSH 的访问检查」；`Werewolf-Wu/awesome-dsh-plugin-status` 12-20 的每日快照照搬了这段中文描述，记为新的去重来源，证据 2→3。12-18 勘误说该句「已消失」只对 `2BingLing/dsh-market` 成立，口径已在 2026-12-21 日报更正。
- 观察（未立候选，2026-12-21）：同类项目 #219（外部用户，v0.17.0 + DSH 0.3.0-rc.4）报导出包超过 64 MiB JSON 上限导致导入失败，用户导出前不知道哪一项体积大。本插件快照不走单 JSON 文件、不受影响；与 D-008 的「按项展示体积、超限默认排除」同向，不计证据。该 issue 评论区出现诱导执行远程脚本的评论，维护者已警告，本轮只记录现象。
- 观察（未立候选，2026-12-21）：`yjwffgsfm/dsh-config-sync` 12-20 发布 1.0.4（快照布局扁平化），维护者自驱、无 user issue。
- 周复盘（2026-12-21）：无可合并、无失效候选；D-006 吸收状态快照来源。前三优先级 D-006（3 / 0.5 人日）、D-005（4 / 1 人日）、D-010（2 / 1 人日）；D-013 按公式不进前三，但按影响应优先，详见 `2026-12-21.md` §周复盘。
- 宿主漂移观察（2026-12-22）：`$DSH_HOME` 顶层新增 `dsh-kube.active`（12-21 16:58 写入，普通文件 51 字节，单行）。内容是 `dsh-kube.json` 的 `activation.files[0]`，也等于 `clusters[2].kubeconfigPaths[0]`，为指向 `~/.kube/configs/` 下某个 kubeconfig 的机器本地绝对路径，位于 `$DSH_HOME` 之外。它是 kube 插件的当前激活集群指针，不是可移植配置，不单独立候选、不计 D-001 证据；D-001 本身复现，证据维持 1。同日 `dsh-kube.json` 于 11:01 有写入并留了一份备份，仍为 version / 3 条 clusters / activation。边界提示：若将来推进 D-001，其引用的 kubeconfig 不在 `$DSH_HOME` 内，受数据路径不变量限制，需另行设计，不能把 `.active` 当同步入口。
- D-009 / D-010 后续（2026-12-22）：`xiajiajun516/dsh-config-manager` 外部用户 #220（12-21 创建，0.17.0，Windows，sync-v2 Git）报 `skills` 分区把 `ctx.skills.list()` 枚举到、但不在 `$DSH_HOME/skills/` 磁盘上的虚拟技能（来自 `~/.agents/skills/`、目录名不同或经 Junction 挂载）合成为 `skills/<name>/SKILL.md`；远端更新后每轮条件写冲突（本机路径不存在，期望哈希恒不等），还被误标为 `both-modified-same-region`、`retryable: false`。用户建议 `skills` 分区只管理 `$DSH_HOME/skills/` 下的真实物理文件，`~/.agents` 由 `sharedAgents` 分区覆盖，或让读写端采用同一口径且不要把外部技能落盘成副本。作为新 issue 来源：D-010 证据 2→3；`~/.agents` 共享目录已被真实使用且与 `skills` 交叉，D-009 证据 2→3。若本插件扩展技能或共享目录同步，须先定义唯一归属、只收真实文件、对 Junction / 符号链接显式拒绝或处理，避免双份与误报冲突。
- D-010 后续（2026-12-22）：窗口内出现两个新同类仓库，均把技能同步作为默认/可开关模块。`Skystmyr/dsh-simple-sync`（12-21 创建，零第三方依赖，GitHub Git + 坚果云 WebDAV）有 7 大可开关模块（插件清单、会话、工作区、技能、核心配置、插件数据、会话附件），技能模块默认开启且只收集 `$DSH_HOME/skills` 下真实文件；另有可选中止并保留检查点续传、三方基线 + 墓碑、LWW、7 天回收站、50% 删除熔断、WebDAV 限流退避、可选 AES-256-GCM 加密凭据同步；会话附件默认关闭。`PaulWangCN/dsh-sync-helper`（创建早于游标约 1 小时 45 分，首笔功能与文档提交在游标后，上轮未记录，本轮补记）默认同步用户级 `$DSH_HOME/skills` 与勾选工作区的 `.dsh/skills`，还同步技能启停状态、标签与来源分组，以及插件精确版本、MCP、Agent 预设、模型与设置；记忆、插件私有数据、加密凭据包默认关闭，支持 Git、本地文件夹/USB、网盘同步目录，要求 DSH ≥ 0.3.0-rc.4。两独立仓库各记 1，D-010 证据 3→5（连同 #220）。两者的类别/模块开关不是选定父目录后排除子目录，D-008 证据不增；README 与相关扫描源码未见使用 `dsh.dataDirs` 声明协议，D-012 证据不增；Skystmyr 的会话模块按 plan D-8 不立候选，PaulWangCN 明确不同步会话与隐私数据。
- D-015（2026-12-22）：两个新同类仓库独立加入可选加密凭据同步：`Skystmyr/dsh-simple-sync` 的模块之一是可选 AES-256-GCM 加密凭据同步，读取 `$DSH_HOME/.credentials.yaml`，先解密再落盘，口令错误或缺失不动本机文件；`PaulWangCN/dsh-sync-helper` 提供默认关闭、实验性的加密凭据包，把 `.credentials.yaml` 里的 API Key 等服务凭据用口令加密后同步，不明文入库。两者共同点是默认关闭/可选、口令加密，说明缺口是「凭据不能随配置安全迁移」而非要求明文同步；本插件目前完全不同步 `.credentials.yaml`，也没有加密凭据入口。按两个独立仓库来源立候选，证据 2；尚无外部用户 issue 直接提出。
- D-013 后续（2026-12-22）：用 `lib/secrets.js` 对当前 4 条数据路径重跑扫描，只有 `dsh-ssh.json` 第 81、97 行 2 处 `inline-credential`，其余 3 条 0 命中。`~/.dsh/settings-sync/state.json` 的 `pendingUploadAt` 由空重新变为 12-21 10:24，`lastRun` 为 12-21 16:58 的 `pull`（`ok: true`，`8 file(s) would change`）；本机快照仓库最后提交仍是 12-12 16:45、工作区干净，约 9 天 10 小时没有新的成功上传，pending 重新出现也未带来上传，D-013 阻塞仍在，证据维持 1。
- D-011 后续（2026-12-22）：日志目录 18,055 个文件游标后 0 个修改，最新启动日志仍在 12-16 19:39，无新样本，证据维持 1，不因没有新日志而标失效。
- D-006 复现（2026-12-22）：`awesome-dsh-plugin/awesome-dsh-plugin` 本插件条目最后改动仍是 12-03，英文与中文仍写路由无访问检查；该仓库 12-21 16:49 UTC 提交 68687ce 为另外 22 个条目修订路由披露，不含本插件。`Werewolf-Wu/awesome-dsh-plugin-status` 12-21 09:07 UTC 每日快照仍照抄过期中文描述（既有来源不累加）；`2BingLing/dsh-market` 12-20 22:28 UTC 自动收录重写后 `description` 仍为空、`descriptionZh` 仍只提 Git、`updatedAt` 仍为 12-03。三个来源均复现，证据维持 3。
- 观察（未立候选，2026-12-22）：`QcWyGm/dsh-config-sync-plugin` 12-21 发布 0.4.102（说明称合并 0.4.100–0.4.102），新增默认关闭的配额满自动建新仓续推（`autoCreateRepoOnQuota`）与旧仓清理（保留最近 N 个、活跃仓不删），建仓/清仓改由退出后执行体直连 Gitee REST，含 429 退避、设置回写、指针与配额标记。无对应 user issue，属维护者自驱；排除粒度未变，D-008 证据维持 3，不立候选。
- 观察（未立候选，2026-12-22）：`xiajiajun516/dsh-config-manager` 外部用户 #221（12-21，DSH 0.3.0-rc.2，Windows 局域网访问）报面板 API 全部 403，根因是竞品访问围栏仍调用已被宿主移除的 `connection.requestRejection`、取不到后回退仅回环。属竞品自身旧 API 适配缺陷；本插件路由只声明 `auth: 'required'`，未调用该接口，不立候选。维护者同日提交 78858f3 修正 sync-v2 测试工作目录仓库根判据，属内部维护。
- 观察（未立候选，2026-12-22）：`thaoba/dsh-sync-fixed` 为 `weibaohui/dsh-sync` 0.4.12 的他人修改版，窗口内两次提交，适配 DSH 0.3.0-rc.4 认证并改名 0.4.12-fix.2，另有 Gitee 直推基线分支绕过 PR 审查门槛；属 fork 维护而非用户诉求，只记录 DSH rc.4 生态适配信号。`shangshuo/dsh-sync` 与 `shipyard-products/dsh-profile-backup-rollback-and-cloud-sync` 仅元数据更新时间变化，游标后无新提交或 release。

- D-005 补记（2026-12-23）：同名检索 `dsh-settings-sync in:name` 得 5 条同名仓库（不含本仓库），比上轮多出 `catmasks/dsh-settings-sync`（12-07 创建，12-22 01:57 UTC 三次提交：孤儿文件补回、首次同步定时备份限制、React 升级与文档）。此前漏计，本轮补记；D-005 证据 4→5，需求陈述的「四条」改「五条」。该仓库同步 `~/.dsh/skills` 等九类内容，另记 D-010 来源。
- D-009 后续（2026-12-23）：新增两个来源：`lvrgb777/dsh-backup-sync` 默认备份 `<agentsHome>/skills`（`includeAgentsSkills` 默认 true），`misszhang-enfu/dsh-config-migrate` 默认导出 `~/.agents/skills`。证据 3→5。
- D-010 后续（2026-12-23）：新增三个来源：`catmasks/dsh-settings-sync` 同步 `~/.dsh/skills`（含伴随脚本）、`lvrgb777/dsh-backup-sync` 备份 `$DSH_HOME/skills`、`Jeson-f/dsh-config-vault` 默认备份 `skills/`。证据 5→8。
- D-015 后续（2026-12-23）：新增 5 个来源：`xiajiajun516/dsh-config-manager` 外部用户 #226（v2 手动推送不带凭据载荷，预览仍显示「含凭据」）；`Xraytion-Git/DshProfileSync-Open`（可选凭据同步默认关闭，明文写自己的私有仓库，未加密）；`Jeson-f/dsh-config-vault`（整包 AES-256-GCM，含 `.credentials.yaml`）；`nancao-mac/dsh-model-config-sync`（模型供应商 / API Key / 默认模型配置码，可选口令加密）；`GTX300011/synchub-dsh`（可选 `.credentials.yaml` 端到端加密）。证据 2→7。
- D-016（2026-12-23）：`huanyu-a/dsh-profile-config-sync` 外部用户 issue #33（12-22，0.9.1，Windows↔macOS）报云端 `AGENTS.md` 不能与本地合并、冲突只能整份选「用本机 / 用云端」，且 macOS 先推送后 Windows 拉取会因平台分区（`profile/darwin/*`、`prompt/darwin/AGENTS.md`）失败。本插件的 `mergeByKind` 对 `AGENTS.md` 也没有专用规则（冲突时保留本机并报告），同样缺少内容级合并；平台分区不适用于本插件，但「一份备份双端可用」的诉求仍成立。记 1 条 D 组 issue 来源。
- 观察（未立候选，2026-12-23）：`xiajiajun516/dsh-config-manager` 窗口内新增 #223–#227：产物库只读 v1 快照并附通道选择 / 基线问题（#223）、Gitee 的 `Authorization: basic` 大小写（#224）、v1→v2 Git 仓库升级卡在 `git-remote-branch-missing`（#225）、v2 手动推送不带「导出密钥」载荷（#226，已记 D-015）、启动备份持有环境锁阻塞启动（#227）；另有 #222（npm 11 把 UUID 插件 tarball 文件名脱敏成 `***` 后漏备）。都是竞品自身 sync-v2 实现或适配缺陷，本插件不经过这些路径，不立候选。#219–#221 于 12-21 20:55Z 前后关闭，维护者说明 #220 的修复把 `skills` 分区限定为 `$DSH_HOME/skills` 下真实物理文件、`sharedAgents` 仍覆盖 `~/.agents/skills`；#222 也已修复。
- 观察（未立候选，2026-12-23）：`QcWyGm/dsh-config-sync-plugin` 连发 0.4.103–0.4.105 测试版：测试版徽章、修复无 upstream 时「本机一致检查未检测」、告警分类与推送可观测性、`gc --aggressive` 降级与仓库体积闸门改为增量、zstd 会话字节保真。仍无对应用户 issue，排除粒度未变，D-008 证据不增。外部用户 #10（12-22）问云端领先一版、没法拉也没法推、如何清空云端数据换链，作者本人当天关闭，无评论；只作竞品观测。
- 观察（未立候选，2026-12-23）：`Skystmyr/dsh-simple-sync` 窗口内 3 次提交（`workspaces.json` 结构合并、两阶段会话同步、默认排除 `mnemon-run-*`、重建 session projection cache、工作区增删生命周期）；按 plan D-8 会话 / 工作区不在候选范围。
- 观察（未立候选，2026-12-23）：窗口内新出现的同类 / 相邻仓库：`Xraytion-Git/DshProfileSync-Open`（12-22，2.1.1→2.1.2，git 私有仓库，插件级同步范围、可选凭据同步默认关闭、只做快进合并）、`Jeson-f/dsh-config-vault`（AES-256-GCM 整包加密备份到 Cloudflare R2，含 `.credentials.yaml` 与 `skills/`）、`nancao-mac/dsh-model-config-sync`（模型供应商 / API Key / 默认模型配置码，可选口令加密）、`GTX300011/synchub-dsh`（WebSocket 同步到 SyncHub，配置 / 插件状态 / 可选加密凭据）、`lvrgb777/dsh-backup-sync`（启动时增量备份，含 `$DSH_HOME/skills` 与 `<agentsHome>/skills`）、`misszhang-enfu/dsh-config-migrate`（离线导出 `~/.agents/skills`）、`Li-chuang-wang/dshm-backup`（DSHM 数据备份含 skills）、`Arkee-Z/dsh-lan-sync-plugin`（SSH 备份会话 / 附件 / 工作区文件）、`Salixialu/dsh-cross-profile`（跨 profile 插件管理）。前六条已分别记入 D-015 / D-010 / D-009；其余只作观测。`lingdawork/dsh-plugin-vault` 与旧仓 `lingda-ai/dsh-plugin-vault` 的迁移、`xiaoyuyu6420/dsh-backup` 窗口内的更新只作观测，不立候选。
- 观察（未立候选，2026-12-23）：登记渠道：`awesome-dsh-plugin/awesome-dsh-plugin` 窗口内 371 次提交，但本插件条目路径最后改动仍是 12-03；`Werewolf-Wu/awesome-dsh-plugin-status` 12-22 09:07 UTC 的每日快照仍照抄过期中文描述；`2BingLing/dsh-market` 12-22 01:32 UTC 的每日更新没有改本插件条目，`description` 仍为空、`descriptionZh` 仍只提 Git、`updatedAt` 仍为 12-03。三个 D-006 来源均复现，证据维持 3（该编号已废弃，只改 `discarded.md` 的证据与最近复现）。`unStone/dsh-xray` 12-22 扫描刷新没有改本插件页面或徽章（`C3 · 2 flags`，12-01）。
- D-013 后续（2026-12-23）：用 `lib/secrets.js` 对当前 4 条数据路径重跑扫描，`dsh-ssh.json` 第 81、97 行 2 处 `inline-credential`，其余 0；`~/.dsh/settings-sync/state.json` 的 `lastRun` 为 12-22 10:24 的 push、`ok: false`、`refused to commit: 2 credential-shaped value(s) found`，`pendingUploadAt` 10:45；快照仓库最后提交仍是 12-12 16:45、工作区干净，约 10 天 10 小时没有新的成功上传。证据维持 1。
- D-011 后续（2026-12-23）：日志目录 18,055 个文件，游标后 0 个修改；最新启动日志仍是 12-16 19:39，无新样本，证据维持 1。
- 补记（2026-12-23）：本地快照仓库的远端 refs 还有 `origin/env/dev`（另一设备的「个人开发」环境，5 次提交，最新 12-21 14:40），本机 `environments` 只有 `main`，未加入该环境；该分支早于本轮游标，此前未记录，属补记观察，不立候选。
- 观察（未立候选，2026-12-23）：A 组新 PR #19（插件数据推荐清单：加入 Plugin Market 收藏、按已安装插件过滤并改名）与 #20（建立每日候选需求复核任务）均为维护者自驱，无关联外部 issue，不立候选；#19 还带入了 5 个此前未推送的 12-17–12-22 日报提交。
