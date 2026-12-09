| 项 | 内容 |
| --- | --- |
| 状态 | 已实现（分支 `feat/environment-channels`，未合并；`pnpm check`、`pnpm test:e2e`、`pnpm test:coverage` 通过） |
| 日期 | 2026-12-08 |
| 需求 | [PRD](./2026-12-08-prd-environment-channels.md) |
| 范围 | 环境模型与状态迁移、每环境 worktree/锚点/备份栈/自动上传计时/插件数据路径、环境发现与加入、Host 路由与设置页、诊断、文档与测试 |
| 不做 | 权限隔离、环境间迁移/对比、分支重命名、环境级加密；不改变 `SYNCED_FILES` 与合并规则 |

# 环境通道的设计与实施

## 决策记录

### D-1 环境到分支的映射显式记录，默认环境保留原分支名

每个环境登记 `{ id, name, branch, createdAt, builtin }`。默认环境（升级前就存在的通道）的 `id` 与 `branch` 都等于升级前配置的 `branch`，`builtin: true`；新建环境用 `env/<slug>` 作为 `id` 与 `branch`。

依据：D4 要求零迁移——把 `main`/`master`/自定义分支原样当作默认环境，既不改名也不要求重新上传。`id === branch` 让 git 分支本身就是稳定标识，同时 `builtin` 标记说明“这是升级继承的通道”，不依赖命名前缀推断。被否方案：给默认环境起名 `default` 并新建 `env/default` 分支（会让存量设备重新播种、历史断裂）；用 `env/default` 指回原分支（映射需要另存一份，且命名空间与用户分支可能冲突）。

### D-2 每个环境一个本地 worktree，默认环境沿用 `settings-sync/repo`

默认环境的 worktree 仍是 `$DSH_HOME/settings-sync/repo`（零迁移、文档与排障路径不变）；其它环境是 `$DSH_HOME/settings-sync/environments/<slug>/repo`，按需创建。

依据：一个 worktree 只能 checkout 一个分支，切换环境时 checkout 需要干净工作区，而拒绝的上传、合并残留都可能留下未提交内容；每个环境独立 worktree 让“切换”变成换目录，不碰另一个环境的工作区，历史与远端跟踪引用天然分开。被否方案：单 worktree + `git checkout`（切换要处理脏工作区、并发操作会互相踩）；每环境独立 clone（等同 worktree，但重复了远端与对象库，没有收益）。

### D-3 状态按环境分桶，读取时把“当前环境”投影到既有字段

`state.json` 新增 `environments`、`currentEnvironment`、`environmentState`。`environmentState[id]` 存放 `lastApplied`、`rollbackPoints`、`pendingUploadAt` 与该环境的 `dataPaths`；`readState()` 把当前环境的分桶字段投影到返回值顶层，`writeState()` 把这三个字段写回当前环境的分桶。

依据：引擎里所有调用点都在用 `state.lastApplied` / `state.rollbackPoints` / `state.pendingUploadAt`，投影让调用点保持“当前环境”的语义，减少改动面；分桶保证 FR-8/FR-10 与自动上传互不串味。被否方案：把所有调用点改成 `state.environmentState[id].lastApplied`（改动大、容易漏，且将来任何新字段都要再改一遍）；把锚点做成 `id:hash` 的扁平键（删除环境时无法清理，且迁移与调试都更难读）。

### D-4 `config.dataPaths` 按环境存放，默认环境同时镜像到旧字段

`saveConfig` 把 `dataPaths` 写入当前环境的分桶；默认环境同时写回 `config.dataPaths`，让旧版本或直接读 `state.json` 的用户看到同一份值。

依据：FR-7 要求同一路径在不同环境可有不同内容，插件数据的选择也应跟随环境（公司环境同步 MCP 连接器、家用环境不同步就是典型用法）。镜像保证 D4 的“读旧字段仍然正确”。被否方案：只保留全局 `dataPaths`（那 FR-7 只满足内容隔离，不满足选择隔离）。

### D-5 切换 = 换当前环境 + 重置两个环境的等待上传计时

切换成功后清空原环境与新环境的 `pendingUploadAt`，Host 重新读取并重新 arming。

依据：FR-3 与 AE-8 要求“切换后不自动上传”。原环境的改动已被用户显式选择“上传”或“不上传”，计时没有保留的意义；新环境不应继承一个到期的计时。被否方案：保留原环境计时（用户切回来后会被立刻上传，等于绕过“切换后不自动上传”）；只清当前环境（回到原环境时仍会立刻上传）。

### D-6 环境发现读分支内的 `manifest.json`，不靠命名推断

上传时 manifest 增加 `environment: { id, name, branch, createdAt }`。发现流程：`git ls-remote --heads origin` → 一次 `git fetch` 所有 head 到 `refs/remotes/origin/*` → 对每个分支检查 `profiles/<profile>/package.json` 是否存在（判定“该分支包含本 profile 的快照”）→ 读 `manifest.json` 的 `environment` 得到显示名。没有该字段的旧分支显示为“默认”，并附分支名。

依据：FR-2 要求显示显示名而不是只给分支名，且判定依据是快照存在。manifest 已经在每个快照里，不需要新文件；`environment` 缺省说明是旧版本上传的通道。被否方案：环境清单文件放在仓库根（多环境共用一个文件会互相覆盖）；只按 `env/` 前缀识别（默认环境可以是任意分支，且用户仓库可能有同前缀分支）。

### D-7 新建环境的标识由显示名派生，冲突时拒绝而不是静默改名

`env/<slug>`：显示名转小写、非字母数字折叠为 `-`、去首尾 `-`；没有可用 ASCII 时用 `env/e-<hash6>`。生成后做三层冲突检查：已登记环境、本地分支、远端分支；任一冲突则拒绝并给出分支名。

依据：FR-1 要求标识是合法分支名且不与现有分支冲突；AE-11 要求冲突时拒绝并说明。中文名不能强制用户起拼音，所以用稳定哈希兜底。被否方案：允许用户手填分支（多一个易错输入，且要处理分支名校验/冲突提示）；自动追加序号（用户不知道分支指向什么，且远端同名分支可能已被占用）。

**取代（2026-12-08，见 D-11）**：被否方案里的“允许用户手填分支”已改为支持，但保留“派生”为默认路径——留空才派生，因此 D-7 的生成规则与冲突检查仍然成立。

### D-11 创建环境时可以显式命名分支，留空仍按名称派生

创建动作从“卡片内一个名称输入框”改为弹窗表单：环境名称（必填）+ 分支名（可选）。分支留空 → 沿用 D-7 的 `env/<slug>`；填了就**原样使用**（可以带 `env/` 之外的前缀，如 `team/desk`），只要求是 git 能检出的 ref（`isUsableBranchName`），并在引擎里照旧做三层冲突检查（已登记环境 → `blocked: branch-conflict`、本地分支、远端分支）。非法 ref 在读写任何状态之前返回 `blocked: invalid-branch`，并回带 `branch` 字段，页面把原因显示在表单里、不关弹窗。

依据：`env/` 前缀是自己的命名空间，但真实仓库往往有自己的约定（`team/<name>`、分支保护规则、按设备命名）；让用户只能被动接受派生名会迫使他把约定搬到插件里，或者干脆用别的仓库。把“派生”留给空值，既保留了无需理解 git 的默认路径，又给需要对齐约定的用户一条明路。

被否方案：
- 只接受 `env/` 前缀（要跟随约定时仍然做不到，等于把限制换个地方）。
- 违反约定时静默改写（分支名是数据位置，用户以为指向 A 却写到 B，比拒绝更糟）。
- 在页面里复制一份 slug 规则做实时预览（两处规则会漂移；创建后的结果文案与环境列表都已经显示实际分支）。
- 引擎把错误文案本地化（引擎是库，也被测试与其他调用方使用；由页面把三类可预期拒绝翻译成人话，其余保留引擎原文）。

### D-8 加入远端环境 = 重新读取该分支 manifest 后登记

`joinEnvironment` 接收发现结果里的分支名，服务端重新 fetch 该分支并读取 manifest，确认快照属于本 profile 后才登记（显示名优先取 manifest，缺省为空即“默认”）。同名环境已在本机时拒绝并提示先重命名。

依据：发现结果是网络内容，不能被页面伪造显示名；重新读取把“加入”变成一次可验证的操作。被否方案：直接信任页面回传的 name/branch。

### D-9 所有引擎操作串行，环境切换不会与读取交错

引擎内部用一个 promise 队列包住公开方法；每个方法进入时解析当前环境并设置该环境的 worktree 根。

依据：worktree 根是闭包变量，`status`/`history` 之前不经过 Host 的串行队列；串行化保证一次操作期间环境不会在 await 点被切换。被否方案：把 worktree 根作为参数贯穿全部内部函数（改动面极大）；依赖 Host 的队列（测试与其他调用方不经过 Host）。

### D-10 页面把环境卡片放在仓库卡片之前，并在动作区显示目标环境

常驻显示当前环境；未选择时上传/检查/下载禁用并给出原因；上传按钮与结果文案带环境名与分支；隔离边界用一句常驻提示说明“逻辑隔离，不是权限隔离”。

依据：FR-11 与 D3。被否方案：只在错误信息里提环境（用户看不到“我现在在哪个通道”）。

### D-12 发现列表用图标表达三种状态，重名的通道在行内直接不可加入

`discoverEnvironments` 给每条结果补 `nameConflict`：该分支发布的名字（`manifest.json` 的 `environment.name`）与本机已登记环境重名时为 true；`known` 优先——已经在本机的分支不再算冲突。页面把行尾动作换成三个内联 SVG 图标：加号（可加入）、绿色对勾（已在本机）、圆加斜线（重名，不可加入）。后两者是带 `title` 与 `aria-label` 的 `role="img"` 元素，悬浮即给出原因；重名行的文案是「本机已有同名环境「X」，重命名后才能加入」。点击加入被拒（列表读完之后又出现了新的重名，或远端在两次读取之间变化）时，拒绝文案显示在被点的那一行下方，同时把该行标成拒绝；加入成功则就地把它标成已在本机，不等下一次发现。

依据：这次反馈里“点了没反应”由两处叠加造成——列表只在页面加载时读一次，所以重名行仍然显示可点的“加入”；而拒绝文案写在页面底部的状态卡片里，按钮却在顶部的环境卡片里，屏幕外看不见。把冲突判定放进引擎（与 `joinEnvironment` 的拒绝同源，页面只渲染 `nameConflict`），并把失败文案放回被点的行，读者不需要滚动就知道发生了什么。三个字形共用同一套 28px 的无边框画法：加号是其中唯一可点的，可点性交给 hover 的浅色底与 focus 环，不靠边框区分——一行里一个带框按钮挨着两个裸标记，会让三个同义状态看起来不是一类东西。图标替换文字是因为每行重复“加入 / 已在本机 / 禁止加入”把分支名挤到右边，而带条件的拒绝原因本来就属于悬浮说明；内联 SVG 而不是 emoji，是为了跟随 `currentColor` 与明暗主题，且不受字体回退影响。

被否方案：
- 让页面自己比较名字判断重名（与引擎两处判定，迟早漂移；引擎已经在 `joinEnvironment` 里拒绝）。
- 重名时自动给新环境加序号（读者看到的名字不再是它命名的那个，且无法预知分支）。
- 保留可点击、点了再弹对话框解释（正是这次要修的“没反应”）。
- 加入成功后重新拉一次远端刷新列表（一次 join 内部已经 fetch 过一遍，再 fetch 一次只为改一个图标）。
### D-13 删除从远端列表的每一行发起，只在远端存在的通道要勾选确认才可移除

状态图标右侧加一个垃圾桶字形（`.dsh-sync__item-actions` 把两个字形排在同一簇里），环境卡片上的 **删除环境** 按钮删除；删除的对象是“这一行”。本机已有的通道走原来的 `deleteEnvironment`（默认保留远端分支，勾选 **同时删除远端分支** 才删），只存在于远端的通道走新加的 `deleteRemoteEnvironment({ branch, confirm })`：它拒绝本机已登记的分支（`known-environment`），要求 `confirm`，然后 `push --delete` 那个分支。两种模式共用一个对话框，远端模式下复选框换成 **确认删除远端分支**（分支名已经写在上面的说明里，不重复），没勾选时 **移除** 保持禁用。删完把该行从列表里去掉（分支真的没了）或改回可加入（分支保留）。

依据：读者要删的是列表里的某个环境，而原来的按钮只能删“当前”那一个，还得先切过去；把入口放到行上之后，删除不再需要先切换，也不会误删别的通道。远端模式必须勾选，是因为这一下没有任何本机残留可以反悔——分支和它的快照是另一台设备可能唯一的一份配置，未确认的调用直接不可发。引擎保留两个动作而不是让 `deleteEnvironment` 在找不到环境时改删远端分支：后者会把“本机没有这个环境”这一拒绝静默变成一次远端删除，也让 `id` 时而表示环境、时而表示分支。

被否方案：
- 只保留卡片上的删除按钮，靠下拉切换目标（用户明确要求逐行指定，且要先切换才能删）。
- 远端模式把复选框默认勾上（勾选本身就是确认动作，预勾选等于没确认）。
- 复用 `deleteEnvironment` 并在内部兜底删除远端分支（见上：拒绝语义被吞掉）。
- 远端模式不弹对话框、点垃圾桶直接删（分支是另一台设备可能唯一的副本）。
### D-14 加号只登记通道，切换只走下拉；创建与重命名并排

`joinEnvironment` 不再写 `currentEnvironment`，也不再跑 `switchGuard`：点加号只把该通道登记进本机，页面提示“已加入 X，可在上面的环境菜单里切换过去”，行图标变成对勾。切换（以及“当前有没有没上传的修改”这个问题）只留在 `switchEnvironment`，由“当前环境”下拉触发。已经在本机的分支也照此回答 `alreadyKnown`，不再顺手切过去。界面上把 **创建环境** 从下拉那一行移到 **重命名环境** 右边：下拉那一行只剩下拉本身，卡片底部两个按钮都只改“列表里有什么”，不改“现在用哪个”。

依据：加号原本的语义是“把这个通道加到本机”，切换是另一个决定；原来一次点击同时做了两件事，当前环境有未上传改动时还会弹出切换确认——读者只想加进来，却被问要不要先上传。把两个动作拆开后，切换入口只有一个，未上传改动的询问也只会在真正切换时出现。（创建这条路径后来也改成了同样的形状，见 D-15。）

被否方案：
- 页面层再调一次 `switchEnvironment` 假装切换（等于没分离）。
- 点加号后自动聚焦或高亮下拉提示“去切换”（不解决问题，仍然多一步）。
- 创建也不切换（D-14 当时未做，后来作为 D-15 补上：会话记录见下一条决策）。
- 把创建留在下拉行、只把重命名挪过去（按钮仍与切换控件混在一起，正是这次要拆开的）。
### D-15 创建后先问是否切换，确认才走切换

`createEnvironment` 只登记、不写 `currentEnvironment`，也不再在创建时跑 `switchGuard`。页面在创建成功后关掉表单并弹出确认框：标题「已创建环境 X。」，说明「切换后上传与下载会作用于它；也可以稍后在上面的环境菜单里选中它。」，按钮 **切换过去** / **留在当前环境**。切换过去调用 `switchTo`——与下拉同一条 `switchEnvironment` 路径，未上传改动的询问与自动上传计时重置都在那里；留在当前环境只关对话框，新环境已经在下拉里。

依据：读者要求“创建环境后先让用户确认是否切换，如果切换的话再选择”。把选择留给读者，创建就不会造成“页面已经换了通道而我没注意”；而确认切换复用菜单那条路，避免两套切换逻辑各自演化。

被否方案：
- 在创建表单里加一个“创建后切换”复选框（决定与创建挤在同一个弹窗，读者还没看到新环境就被要求决定）。
- 创建后自动切换、再提供撤销（撤销又是一次切换，反而更绕）。
- 确认框里直接调 `switchEnvironment`，不复用 `switchTo`（未上传询问与提示要复制一份）。
## 架构与数据流

```
state.json
  environments: [{ id, name, branch, createdAt, builtin }]
  currentEnvironment: <id> | null
  environmentState: { <id>: { lastApplied, rollbackPoints, pendingUploadAt, dataPaths } }
  config: { repoUrl, branch(默认环境镜像), autoPush, autoPull, interval, dataPaths(默认镜像) }

engine 公开方法
  → 解析当前环境（无则 blocked: no-environment）
  → worktreeDir = repo（builtin）| environments/<slug>/repo
  → 分支 = environment.branch
  → 分桶读写的 lastApplied / rollbackPoints / pendingUploadAt / dataPaths

上传: 本地文件 → 该环境 worktree → commit → push origin <branch>（manifest.environment 带名字）
下载: fetch origin <branch> → 该环境 worktree → 备份（记录环境）→ 写入 profile
切换: 检查当前环境 pending → 可选先上传 → 改 currentEnvironment → 清空两个环境的 pendingUploadAt
发现: ls-remote → fetch heads → 每分支检查 profiles/<profile>/package.json 与 manifest.environment
```

新增模块 `lib/environments.js`（纯函数）：名称校验、slug/分支生成、环境列表归一化与旧状态迁移、worktree 目录命名、环境查找。

## 实施步骤

1. `lib/environments.js` 与单测：名称/标识/冲突/归一化/迁移/worktree 命名。
2. `lib/engine.js`：状态分桶与投影、每环境 worktree、当前环境解析与拒绝语义、manifest 环境字段、环境 CRUD 与发现、历史/回溯/回滚按环境、串行队列。
3. `index.js`：新路由方法、切换/创建/删除后重读待上传状态与重新 arming、启动检查跳过未选环境、诊断带环境名、patch 预置 `environment`。
4. `client.js`：环境卡片、发现与加入、切换确认、目标环境提示、未选环境禁用、诊断显示、EN/ZH 文案。
5. 测试：单测（纯函数）、集成测（真实 git：隔离、切换、发现、存量迁移、锚点/备份/历史）、Host 路由与自动上传、端测（双设备 US-1）。
6. 文档：两份 README 的环境章节与受影响段落、`locale/*.json` 描述、重拍 `docs/screenshots/` en/zh、`AGENTS.md` 与 `test/AGENTS.md` 的目录/基线、本笔记状态回填。

## 风险与回滚

- 状态迁移写坏 `state.json`：读取时只做形态归一，写回时才落新形状；旧字段保留给默认环境，且 `readState` 对缺字段/坏字段容错。
- 每环境 worktree 增加磁盘占用：只在环境被选中/使用时创建，删除环境时清理；文档写明路径。
- 发现流程的 fetch 成本：一次 fetch 所有 head，候选上限 100 个分支；超出时只考虑 `env/*` 与默认分支。
- 误把逻辑隔离当权限隔离：页面常驻提示 + README 环境章节首段；这是文档/评审项，不是自动门禁。
- 回滚：本需求只新增状态字段与文件目录，不改 `SYNCED_FILES` 与合并规则；回退代码后旧字段仍可读（环境字段被忽略），无需数据修复。

## 验收对照

| 验收 | 落点 |
| --- | --- |
| AE-1 | 引擎 `createEnvironment` 单测/集成测；页面创建流程 |
| AE-2 | 集成测：上传回显 `environment` 与 `branch`，远端只有该分支变化 |
| AE-3 | 集成测：`discoverEnvironments` 返回显示名；`joinEnvironment` 后列表出现 |
| AE-4 | 集成测：两个环境各自 push 后，B 检查只列公司差异 |
| AE-5 | 集成测：下载只写该环境快照；返回 `restartRequired` |
| AE-6 | 集成测：家用环境上传后，公司分支内容不变 |
| AE-7 | 集成测：未选环境时 push/pull/history 的 `blocked`；文件指纹不变 |
| AE-8 | Host 集成测：切换后 `pendingUploadAt` 为空且不自动上传；历史只列当前分支 |
| AE-9 | 集成测：预置 main/master/自定义分支的旧状态，升级后默认环境、检查/下载/历史/回滚可用 |
| AE-10 | 集成测：删除需 `confirm`，默认保留远端分支，删除当前环境后 `currentEnvironment` 为 null |
| AE-11 | 单测：冲突分支/环境拒绝并给出分支名 |
| AE-12 | 集成测：同分支登记第二个环境被拒绝 |
| AE-13 | 集成测 + 单测 `resolveEnvironmentBranch`：填分支名原样使用、留空派生、非法 ref 拒绝且不登记；Host 集成测覆盖路由透传 |
| AE-14 | 集成测：`discoverEnvironments` 对重名通道返回 `nameConflict: true`、对已登记通道不返回；`client-contract` 单测固定三个图标与行内拒绝的静态契约；dev 实例人工核对三种图标与悬浮原因 |
| AE-15 | 集成测 `deleteRemoteEnvironment`：未确认被拒、本机已登记分支被拒、确认后远端分支消失且再发现不再列出；Host 集成测覆盖路由；`client-contract` 固定行内删除图标、远端模式的确认门槛与已删除的旧按钮；dev 实例人工核对两种对话框 |
| AE-16 | 集成测：加入后当前环境不变、`environment.current` 为 false，切换后才是它；Host 与端测同步覆盖；`client-contract` 固定 join 不调 `switchEnvironment`、没有 `kind: 'join'` 确认分支、创建按钮在重命名右边 |
| AE-17 | 集成测：创建后当前环境不变、`environment.current` 为 false，切换后才是它；`client-contract` 固定创建后弹确认、确认走 `switchTo`、旧的“创建前切换”文案已删；dev 实例人工核对两个按钮 |


## 验收结论

- `pnpm check`：lint、文档校验、单测 + 集成测 327 个用例通过（并入 main 的版本历史分页后）。
- `pnpm test:e2e`：双设备真实 DSH 10 个用例通过，其中 `a named environment travels to the other device as its own channel` 覆盖 US-1 / AE-2…AE-5。
- `pnpm test:coverage`：行 94.1 / 分支 85.2 / 函数 91.5，高于 90 / 80 / 85 的门槛。
- AE-1…AE-12 的落点见上方「验收对照」；AE-6 的“家用环境上传不改公司分支”由 `engine-environments.test.js` 的隔离用例与 Host 自动上传用例共同覆盖。
- 设置页分区沿用 **设置 → 通用设置** 的章节样式：标题在卡片外（13px/22、字重 500），属性在卡片内（`--dsw-alias-settings-card-stroke` / `-fill`、0.5px 描边、`--dsw-radius-xl`、每行 16px 纵向留白与 0.5px 分隔线），页面标题 18px/28。
- 环境卡片的说明收在标题旁的 **?** 里：悬浮即显示深色说明气泡，点击保持显示、样式与悬浮态一致，再次点击或点击别处收起（Esc 留给设置页本身）；细节见 [README.md §Environments](../../../../README.md#environments)。
- 截图 `docs/screenshots/settings-sync-{en,zh}.png` 已在临时 `DSH_HOME` 的 dev 实例中按同一视角重拍，包含环境卡片、目标环境提示与版本历史筛选区。
- 创建环境改为弹窗（名称 + 可选分支）：`resolveEnvironmentBranch` 单测覆盖“留空派生 / 命名原样 / 非法拒绝”，集成测覆盖 `team/work` 命名分支的播种、`invalid-branch` 与两类 `branch-conflict`，Host 集成测覆盖路由透传；dev 实例实测三类拒绝都在表单内就地显示（中文）。撞名、分支占用、非法 ref 的文案由页面翻译，其余保留引擎原文。
- 发现列表改为三态图标（AE-14）：重名通道在引擎里标记为 `nameConflict`，页面用圆加斜线拒绝并悬浮说明；加入的拒绝文案显示在被点行下方，成功后就地标记已在本机。dev 实例实测：用户留下的“测试环境 + env/e-d1992a”组合直接显示为拒绝图标，悬浮给出「本机已有同名环境「测试环境」，重命名后才能加入。」；先建同名环境再点旧列表里的加号，拒绝文案出现在该行下方、图标同步变为拒绝；重命名后 **查找环境** 该行恢复为加号并可加入。手册截图不受影响：远端列表默认折叠，卡片默认视图未变。
- 删除逐行化（AE-15）：每行状态图标右侧一个垃圾桶；本机已有的通道沿用 `deleteEnvironment`（默认保留远端分支），只在远端的通道走新增的 `deleteRemoteEnvironment`（未确认被拒、本机已登记分支被拒、确认后 `push --delete`）。dev 实例实测：6 行列表各有垃圾桶；「家里」打开本机删除对话框（复选框默认不勾、移除可用）；`测试环境 / env/e-d1992a`（不在本机）打开「删除远端环境」对话框，移除在勾选前禁用、勾选后可用。环境卡片上的独立删除按钮已移除；`docs/screenshots/settings-sync-{en,zh}.png` 已按同一视角重拍（en / zh 均为此状态，版本条数因截图时的上传记录差一条）。
- 加入与切换分开（AE-16）：`joinEnvironment` 不再写 `currentEnvironment`、不再跑 `switchGuard`，已登记分支也只回答 `alreadyKnown`；页面提示「已加入 X，可在上面的环境菜单里切换过去」，行图标变对勾。dev 实例实测：点 `外部通道 / qa/desk` 的加号后，下拉里多了「外部通道 · qa/desk」，当前环境仍是「默认 · main」，列表该行变绿色对勾；随后用垃圾桶把它从本机移除（保留远端分支），该行回到加号。创建按钮移到重命名右边，下拉那一行只剩下拉。
- 创建后确认切换（AE-17）：`createEnvironment` 只登记、不写 `currentEnvironment`；页面弹「已创建环境 X。」并提供 **切换过去** / **留在当前环境**，确认后走 `switchTo`（与下拉同一条 `switchEnvironment`）。dev 实例实测：创建「验收A」后当前环境仍是原来的「测试环境5 · test」，选 **留在当前环境** 对话框关闭、下拉里已有「验收A · env/a」；再创建「验收B」并选 **切换过去**，当前环境变为「验收B · env/b」（两个临时环境随后用接口清掉，当前环境回到「测试环境5」）。
- 尚未执行：向用户交付前的可选手工验收；合并与发布。
