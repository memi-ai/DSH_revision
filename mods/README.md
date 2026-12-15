# dsh mods — 魔改包

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 上加载的一套**四件套插件**。
全部代码都在这个目录里，`packages/` 与 `apps/` 一行未改——`git diff` 对上游为空，随时可弃用、可回滚、可跟上游合并。

## 为什么这么做

dsh 的内核是 Cordis 插件框架（"万物皆插件"），它已经提供了所有需要的扩展点：

| 扩展点 | 用途 |
| --- | --- |
| `ctx.tools.register(defineTool(…))` | 给模型加工具，schema 自动进系统提示词 |
| `ctx.systemPrompt.context({ text: () => … })` | 动态上下文，每次装配重新求值 |
| `ctx.systemPrompt.section({ text: () => … })` | 提示词分段，切换后 `emit('system-prompt/change')` 立即生效 |
| `tools/pre-execute` 瀑布钩子 | 在工具执行前允许 / 询问 / 拒绝 |
| `tools/result` 观察事件 | 拿到冻结后的最终结果，写审计 |
| `ctx.commands.register(…)` | 人类侧 `/` 命令 |

所以四个魔改全是**插件**，没有一个改内核。这也意味着任何一件都可以单独注释掉。

## 插件清单

原本计划"四件套"，实际落成八个：六个 host 插件 + 一个腾讯技能桥，再加两个浏览器半包（广场、皮肤）。

### 1. memoria — 长期记忆体

- **自动注入**：`systemPrompt.context` 每次装配时按 重要度 × 新鲜度 × 命中次数 排前 `maxInject` 条注入，模型不用"想起来去查"。
- **三个工具**：`remember` / `recall` / `forget`。
- **启发式捕获**：用户说「记住…」「以后不要…」「我习惯…」时**不经模型**直接存下——只在三种"漏存比存错更糟"的场景触发。
- **去重**：id 由归一化文本哈希得出，同一句话重复说只会强化，不会堆积。
- 存储：`~/.dsh-mods/memoria.json`（人或脚本可直接读写）。

### 2. persona-stage — 人格剧场

六个人格：`off` / `sharp`（毒舌审阅者）/ `architect`（冷静架构师）/ `mentor`（耐心的老师）/ `translator`（双语同传）/ `nightshift`（深夜搭档）。

- 机制是**一个 section + 一个 provider 函数**：切换只改插件状态并 `emit('system-prompt/change')`，下一轮请求生效，无需重启、无需重放会话。
- 每个人格末尾强制附加一条边界：**人格只改语气与侧重，不得削弱验证与安全约束**——防止风味提示词悄悄盖掉工具纪律。
- `/persona` 列表、`/persona <id>` 切换。
- 选择持久化在 `~/.dsh-mods/persona-stage.json`。

### 3. marshal — 安全官

- **`tools/pre-execute` 风险分级**：18 条规则，分 `deny`（不可恢复：`rm -rf /`、`mkfs`、裸写块设备、格式化卷、删 HKLM）与 `ask`（可恢复但昂贵：递归删除、`git push --force`、`git reset --hard`、`curl | sh`、提权、`drop table`、发版）。
- **工作区边界**：写 `write`/`edit` 到工作区之外的绝对路径时询问。
- **审计**：`tools/result` 把每次调用追加到 `~/.dsh-mods/marshal-audit.jsonl`；`audit_tail` 工具与 `/audit` 命令可回看。
- 三种模式：`ask`（默认，问人）/ `deny`（直接拒）/ `warn`（只记录放行）。

> **诚实的边界**：这是**启发式策略门禁，不是沙箱**。它匹配模型提交的工具参数，挡不住已获批进程内部的代码。真正的隔离是 dsh 的 sandbox 包负责的事。

### 4. patrol — 巡检机器人

- 定时（默认 30 分钟）跑一组**只读、有界**检查：git 工作区状态、安全官拦截/待确认数量、记忆库规模、磁盘余量。
- 报告写成 Markdown 落盘 `~/.dsh-mods/patrol/`，只留最近 20 份。
- 有告警时把要点注入当前活跃会话（best-effort）。
- `patrol_run` 工具 + `/patrol` 命令可随时手动触发。
- **刻意不写工作区**：会改文件的定时任务属于调度器，不属于看门狗。

### 5. bazaar — 插件市场

GitHub 的 `dsh-plugin` topic 才是这个生态真正的插件集散地（3.8 万+ 仓库），所以市场索引这个 topic，而不是内置一份一周就过期的清单。

- `market_search` 查**本地缓存**（模型在任务中途不该花一轮去等 GitHub API），`market_refresh` 才联网刷新。
- 缓存 `~/.dsh-mods/bazaar/index.json`，带 `fetchedAt`；超过 `staleHours` 下次搜索时自动刷新，刷新失败则降级用旧缓存而不是让这一轮失败。
- `/market <关键词>` 人类侧也能用。未认证搜索限流 10 次/分钟，设置 `GITHUB_TOKEN` 可放宽。

### 6. skillhub — 腾讯技能市场桥

腾讯 SkillHub（`https://api.skillhub.tencent.com`，约 26 万个技能）接成一个同源路由 + 一个工具：

- `GET /mods/skills?q=` 供侧边栏面板调用，服务端转发，避开浏览器 CORS 与每标签页限流；
- `skillhub_search` 工具让 agent 自己查"有没有现成技能能做这件事"；
- `POST /mods/skills/install` 把选中的技能写进 `~/.dsh/skills/<name>/SKILL.md`；
- `GET /mods/skills/installed`、`POST /mods/skills/uninstall` 供面板显示与卸载。

上游有两个接口，差别很大：`GET /api/skills` 是浏览流，**完全忽略查询参数**、每次随机返回 20 条；真正的搜索是 `POST /api/skills/search {query, limit}`。`q` 为空时才回退到浏览流。

**SkillHub 没有技能文件下载接口**。除了上面两个接口，`/api/skills/<id>`、`/api/skills/<slug>/content`、`/skills/<owner>/<slug>`、门户页 `www.skillhub.cn/<owner>/<slug>` 全部试过：`405` 是该站对**任意不存在路径**的通用兜底（拿一个乱写路径也能拿到 405），门户页则只是 SPA 外壳、无正文。所以「安装」写进去的是**发布者公开的描述文本 + 出处**，属说明型技能，不是作者的原始技能包——面板顶部和生成的 SKILL.md 里都写明了这一点，不装作是完整下载。

安装目录名的冲突要单独处理：slug 只在发布者内唯一（SkillHub 上 `find-skills` 就有两个不同 owner 的条目）。同名且 `skillId` 不同时，第二个装成 `find-skills-<skillId>`，绝不让后装的覆盖先装的；同名目录若没有本 mod 的 `.mods-skill.json` 标记（即别人手写的技能），也一样让它另起名。卸载只删带标记的目录。

### 7. skin — 整站换肤 + 设置分区

改 UI 的正路不是改组件，而是改 `--dsw-*` 自定义属性。整套配色都声明在 `packages/client/ui-theme/src/styles/design-platform.css` 的 `body`（浅色）与 `body[data-ds-dark-theme]`（深色）上；皮肤就是一个追加在它之后的 `<style>`，重声明同名属性。同优先级按文档顺序决胜，所以**不需要 `!important`**，也没有一行组件 CSS 被复制或改写。

因此一条皮肤能改的只有颜色、圆角、品牌字体——改不了行为，坏配色也不会搞坏应用；删掉元素即完全还原。

五套：`factory`（不注入任何 CSS，等于关）、`claude`（暖象牙 + 赤陶橙 + 衬线正文 + 窄阅读列）、`ink`（暖纸 + 朱褐，圆角放大）、`abyss`（深蓝 + 青，两模式都深色）、`neon`（近黑 + 紫粉，两模式都深色）。`forceDark` 的皮肤把深色板同时写进两个选择器——「深海」以浅色呈现只是一张略偏蓝的白纸，等于没改。

**Claude 模式不是换色，是复刻**：皮肤可以带 `extras` 结构层，选择器一律打 dsh 自己发出的 `data-*` 钩子（`data-chat-flow`、`data-message-bubble`、`data-composer-card`），**不用哈希过的 CSS module 类名**，所以应用重新构建也不会失效。

| 复刻点 | 做法 |
| --- | --- |
| 衬线正文 | 必须写成真实属性 `font-family`，不能只改变量：`body` 上 `font-family: var(--dsw-font-family)` 只计算一次，后代继承的是**计算结果**，子树改变量无效 |
| 窄阅读列 | `[data-chat-flow] { --dsh-chat-content-width: 720px }`（默认 748px） |
| 扁平圆角气泡 | `[data-message-bubble]` 去边框、18px 圆角、加内距 |
| 输入卡 | `[data-composer-card]` 大圆角 + 极轻阴影 |
| 去掉品牌绿环境光 | 改 `--dsw-static-deepseek-*` 色阶：环境光和文件类型图标直接读静态色，绕过所有 alias，只改别名会留下一圈薄荷绿 |

**覆盖范围必须包括两层**，这是踩过的坑：

| 层 | 漏掉的后果 |
| --- | --- |
| `--dsw-alias-*` | 页面、卡片、正文色 |
| `--dsw-specific-*`（`bubble`/`input-major`/`menu`/`sidebar-fill`…） | 用户气泡、输入框、菜单停在出厂白，深色底上直接看不见字 |
| `--dsw-alias-markdown-*`（`inline-code`/`code-block`/`banner`…） | 行内代码块与代码块背景仍为浅色，白字白底 |
| `--dsw-radius-*` / `--dsw-font-family-brand` | 圆角与标题字体 |

路由：`GET /mods/skins`、`POST /mods/skin`，落 `~/.dsh-mods/skin.json`；另有 `/skin <id>` 命令。

**设置里新增两个分区**（走 `settings.section` 键控插槽，不替换任何一方组件）：

- **外观** —— 与侧边栏同一个选择器（`SkinPage` 的 `embedded` 模式），点「应用」立刻重绘；
- **魔改总览** —— 当前人格 / 当前皮肤 / 已装技能数与技能目录，一屏看清现在开着什么。

侧边栏「外观」面板保留，和设置里的分区共用同一个组件。

### 8. 侧边栏广场（ui-squares）

人格广场 + 技能广场，注册进 dsh 的侧边栏面板列表 `sidebar.panellist` 与主区 `main` 键控插槽。

**没有用远端 API。** 全部数据通路都是同源路由，由 host 插件提供：

| 路由 | 作用 |
| --- | --- |
| `GET /mods/personas` | 人格目录（含自定义）+ 当前选择 |
| `POST /mods/persona` | 一键切换（host 随即 `emit('system-prompt/change')`） |
| `POST /mods/persona/create` | 新建人格并启用，写 `persona-stage.custom.json` |
| `POST /mods/persona/delete` | 删除自定义人格（内置的拒绝），删到当前则回退 `off` |
| `GET /mods/skills?q=` | 腾讯 SkillHub 代理 |
| `GET /mods/skills/installed` | 本机技能根目录里已装的技能 |
| `POST /mods/skills/install` | 安装到 `~/.dsh/skills/`，registry 热发现 |
| `POST /mods/skills/uninstall` | 卸载（只删带本 mod 标记的目录） |

这比 `docs/cookbook/adding-a-remote-api.md` 那套 typert 契约 + gateway 路由轻得多，代价是路由要自己写鉴权一档（这里用 `auth: 'required'`，跟 `/api` 一样要求已认证 peer）。

**配色用宿主自己的设计 token**，不写死颜色。`ui-theme/src/styles/design-platform.css` 是权威来源；注意两个反直觉的点：

- `--dsw-alias-brand-primary` 是**中性色**（浅色主题下接近纯黑、深色下接近纯白），拿它当强调色只会得到一片灰。真正的蓝色是 `--dsw-alias-state-business-primary`（即 `--dsw-static-deepseek-500`）。
- 曾经把变量名写成 `--dsw-alias-hovercard-label-primary` / `--dsw-alias-bg-l1`，这两个**根本不存在**，于是整页都落回 `inherit` / `transparent`——卡片没有底色、文字用系统默认灰。正确名是 `--dsw-alias-label-primary / secondary / tertiary`、`--dsw-alias-bg-layer-2`、`--dsw-alias-border-l2`。

客户端 `lib/client.js` 是**手写的预构建 bundle**（`window.__ModuleLoader__.load` 格式），不是 tsdown 产物：浏览器加载的就是这份字节，模块加载器只要求文档化的 factory/export 形状。这样魔改就不用进仓库的 client 构建图（`tsconfig.client.json`、逐包 `tsdown.config.ts`、client aggregate gate）。

三个踩过的坑：

- **`ctx.get('webServer')` 在 apply 时是 undefined**。host 把 webserver 和这些插件放在同一趟 loader 里挂载，读服务必须用 `ctx.inject(['webServer'], cb)` 延迟注册，否则路由根本不存在——表现为 404 空体，面板那边报成 JSON 解析错误。
- **受控输入框在自动化打字下会读回旧值**。搜索框改成 `ref` 读 DOM 真值，IME 输入法组字、脚本注入都不会再搜到空字符串。新建人格表单同理：提交时从 DOM 按 `data-field` 取值，不经过 React state。
- **成功后紧跟的刷新会吞掉提示**。`load()` 原本无条件把 `message` 清空，创建成功的绿字一秒就没了；改成 `load(notice)`，把提示带过刷新。

### 9. 余额（balance）

直接看 DeepSeek 账户余额。host 侧 `GET /mods/balance` 通过 `credentials` 服务解析 `DEEPSEEK_API_KEY`（落盘在 `~/.dsh/.credentials.yaml`，失败回退 `process.env`），调 `https://api.deepseek.com/user/balance`，60 秒缓存、`?fresh=1` 跳过缓存；同时注册 `account_balance` 工具给 agent。

客户端两处：

- **输入框底下那排**：注册 `conversation.composer.dock` 插槽的一个条目（id `mods-balance`、order 2），就是「4 轮 47 步 · 196 tok/s … 缓存命中 97% … 14%」那一行，最右边多一个 `余额 ¥6.45`。用插槽而不是手改 DOM——那排是 React 渲染的，手插会被重渲染冲掉。
- 设置 → **账户余额**：总额 / 赠送 / 充值分项、可用状态、更新时间、刷新按钮。

坑：这行**不是** DS-Bot 的 `.bt-run-stats`（那是它自己的，输出「4 轮」不含「步」）；「4 轮 47 步」来自 dsh 原版 `ui-chat` 的 `StatsPills`，接口是 `conversation.composer.dock` 插槽。对 `.bt-run-stats` 动手只会落到 fallback。

## 启用

```bash
# 从仓库根目录，源码直跑（不需要先 build）
pnpm dsh web --patch ./mods/mods.patch.yml
```

`mods.patch.yml` 是**唯一的接入点**，五行 `insert` 各自独立：删掉哪一行，就等于关掉哪个魔改。

这些行插在 **host 层**而不是 agent preset 里。host 作用域注册的工具与提示词段会被所有 agent 继承，所以加一个工具不需要重述 standard preset 那四十多行工具清单。

## 只跑一个入口（3080）

DS-Bot 是**一整层 bundle**，它会替换 dsh 的界面壳，而不是给原界面加个面板。所以「用哪套 UI」等价于「用哪个 profile」：

| UI | profile | bundles | 启动 |
| --- | --- | --- | --- |
| DS-Bot 机器人团队界面 | `web` | `base` + `web-app` + `ds-bot` | `mods/scripts/start-dsbot.sh` |
| dsh 出厂界面 | `webplain` | `base` + `web-app` | `mods/scripts/start-plain.sh` |

现在只跑 **3080（`web`）**——它是超集，原版功能一个不少。`webplain` 的启动脚本保留，需要对照原版行为时再开，不必常驻。

> 注意：停服务要按端口杀进程。停掉外壳进程不会带走真正监听端口的 node 子进程，`stop.sh` 就是干这个的；否则下次启动会报 `EADDRINUSE`。

### 换肤是两层，不是一套

| 层 | 谁在用 | 怎么改 |
| --- | --- | --- |
| `--dsw-alias-*` / `--dsw-specific-*` / `--dsw-alias-markdown-*` | dsh 原版组件 | skin 插件（`html body { … !important }`） |
| `--bt-*` | DS-Bot 自绘界面 | 设置 → 外观 → 主题（内置 `纸张` 就是 Claude 配色） |

两个关键点：

- **DS-Bot 的主题层写成 `html body{…}`**，比 `body{…}` 特异性高一层，会静默赢掉级联。所以 skin 的选择器必须是 `html body` 且每个声明带 `!important`，否则原版界面已经变色、机器人界面却还是出厂白。
- **`--bt-*` 是运行时由 JS 生成的**（`mode.bg` / `sidebar` / `card` / `text` / `accent` 一套调色板），不吃 dsh token。想让它变 Claude 风，走它自己的主题切换，而不是硬塞 CSS；skin 只补一条 `--bt-reply-font` 把回复正文换成衬线。

## 与 DS-Bot 融合：角色市场 → 机器人团队

DS-Bot 把每个机器人存成 `~/.dsh/bot/state.json` 里的一个普通对象，其中 `instructions` 字段就是它的长期人格提示词——和人格广场的 persona 是同一个东西。所以融合不需要任何 API，只需要一次谨慎的合并：

```bash
# 先停掉 DS-Bot（脚本会检查 state.lock，进程还在就拒绝写）
pnpm exec tsx mods/dsbot/seed.ts --dry-run   # 先看会加什么
pnpm exec tsx mods/dsbot/seed.ts             # 真正写入
```

五个人格会被写成五个机器人（`🔪 毒舌审阅者`、`📐 冷静架构师`、`🧑‍🏫 耐心的老师`、`🌐 双语同传`、`🌙 深夜搭档`），原有的 Chief 不受影响。

安全措施（因为这是改另一个产品的状态）：

- 写入前把 `state.json` 复制成 `state.json.bak-<时间戳>`；
- 只做新增，同名或同 id 的机器人直接跳过，从不修改或删除任何现有机器人；
- 检查 `state.lock` 里的 pid 是否**真的存活**——被强杀的程序会留下残锁，只看文件存在会永远拒绝运行；
- `--dry-run` 只打印计划，不写文件。

`instructions` 里强制附加了一句边界：人格只改语气，不得削弱验证与安全约束。没有这句，一个「毒舌」人格会让模型觉得顶撞安全官也是角色扮演的一部分。

## 数据与清理

```
~/.dsh-mods/
├── memoria.json          # 记忆条目
├── persona-stage.json    # 当前人格
├── marshal-audit.jsonl   # 审计日志（追加写）
├── patrol/*.md           # 巡检报告（保留最近 20）
└── bazaar/index.json     # 市场索引缓存
```

设 `DSH_MODS_DIR` 可整体改到别处。删掉这个目录即彻底清空所有魔改状态，不影响 dsh 本身。

## 配置项

每个插件都在 `mods.patch.yml` 的 `config:` 下接受配置，默认值见各 `src/index.ts` 的 schemastery `Config`。常用的几个：

```yaml
- id: mods-marshal
  config:
    mode: warn              # 想先观察不拦人，就改这里
    protectOutsideWorkspace: true
- id: mods-patrol
  config:
    intervalMinutes: 10     # 巡检频率
    runOnStart: false       # 启动时是否立刻跑一次
- id: mods-bazaar
  config:
    pageSize: 100           # 索引多少个仓库
```

## 实测记录

不是"写完就算"，以下都在本机真跑过：

| 验证项 | 结果 |
| --- | --- |
| `mods/selftest.ts` 纯逻辑自测 | **68 项全通过**（规则分级、记忆去重/排行/持久化、启发式捕获、人格渲染与自定义人格合成） |
| 启动四个插件 | 无 `startup failed`，web 与 webplain 两套 profile 均正常激活 |
| `/persona sharp` | 命令出现在 UI 指令面板 → 执行 → 回复语气变为毒舌审阅者 → `persona-stage.json` 写入 `current: "sharp"` |
| 记忆链路 | 用户一句话被启发式捕获成 `fact`；同一轮模型又自己调用 `remember` 写入 `preference`（含工作区路径，重要度 5） |
| 安全官审计 | `marshal-audit.jsonl` 同时记录 `decision` 与 `outcome`，`remember` 两次调用各两行 |
| 安全官拦截 | 模型提交的 `pwsh` 命令命中 `mkfs` 规则被 `deny`，调用未执行 |
| 巡检 | 启动即生成报告；修掉 git 超时误判后正确报出「分支 master：1 个文件有改动 - `?? mods/`」 |
| DS-Bot 融合 | 5 个人格写入后重启，侧边栏机器人图标从 1 个变 6 个 |
| 侧边栏广场 | 「人格广场」「技能广场」出现在侧边栏面板列表；两套 profile 都有 |
| 广场一键换人格 | 点卡片「切换」→ `POST /mods/persona` → `persona-stage.json` 变成 `current: "architect"`，界面同步为「使用中」 |
| 技能广场 | 默认查询与「报表」搜索都返回腾讯 SkillHub 真实数据（报表助手 6276 下载、论文配图 737974 下载） |
| 新建人格（界面） | 表单填 4 项 → 创建 → `persona-stage.custom.json` 出现 `custom-2 值班医生`，并自动启用 |
| 新建人格（生效） | 下一轮回复开头即为「分诊：能等」＋「最关键的一个问题：……」，人格确实进了 prompt |
| 技能安装（界面） | 点「安装」→ 绿字给出落盘路径 → 按钮变「已安装 · 卸载」→ `~/.dsh/skills/` 出现目录 |
| 技能热发现 | 装完不重启，agent 直接答出 `pdf` ✅、`find-skills` ✅，并注意到旁边的 `find-skills-999999` |
| slug 冲突 | 同名不同 `skillId` 的第二个条目装成 `find-skills-999999`，先装的那份完好未被覆盖 |
| 配色 | 两套 UI 均渲染为蓝色主按钮 / 绿色「使用中」/ 蓝色「自定义」，深色浅色都跟随主题 token |
| 整站换肤 | 深海/Claude/墨韵 逐套实测：页面、用户气泡、输入框、行内代码块、菜单同步变色，无白字白底 |
| 设置分区 | 设置里出现「外观」「魔改总览」两个分区；「外观」里点应用即时重绘，`skin.json` 写入 `claude` |

第 6 行那次拦截同时暴露了一个真问题：模型当时只是 `Get-Command mkfs.ext4` 探测，被 `\bmkfs\b` 误杀，白烧了两分钟。规则已收紧为「必须在命令位置且带设备参数」，并补了回归用例。

本轮又抓到一个真 bug：SkillHub 的 slug 只在发布者内唯一，`find-skills` 有两个不同 owner 的条目，按 slug 命名会让后装的**静默覆盖**先装的（截图里两张卡片同时显示「已安装」才暴露）。已改为按 `skillId` 冲突检测 + 后缀区分，并且只有带本 mod 标记的目录才允许卸载。

换肤也翻出两层容易漏的 token：只覆盖 `--dsw-alias-*` 时，用户气泡与输入框（读 `--dsw-specific-*`）和行内代码（读 `--dsw-alias-markdown-*`）会留在出厂白，深色底上直接白字白底。三层都补上才成套。

## 电脑操控（CUA，2026-12-14 接上）

V4.1-Flash-1214 主打 CUA。**DS-Bot 自己就带这套**，不需要往 patch 里插任何东西：

| 事实 | 细节 |
| --- | --- |
| 入口 | 设置 → 工具 → 电脑操控 →「允许 Bot 使用电脑」 |
| 开关落盘 | `~/.dsh/bot/state.json` 的 `computer.enabled`（不是 `prefs`） |
| 用的 provider | `@deepseek-ai/dsh-computer-use` 注册表；Windows driver 是 `dsh-experimental-computer-use-cua-driver-native`（实测 56 个 `cua_driver_native__*` 工具 + `computer_handoff`） |
| 工具出现时机 | 开关打开后的**下一轮**才会进 bot 工具表（上一轮还看不到） |

**踩过的坑：不要再插 `@deepseek-ai/dsh-computer-use` / `dsh-cua-windows`。** 那个注册表是独占的，我们自己插一份后面板显示「另一个电脑操控提供方正在运行」，bot 拿不到任何电脑工具。`mods.patch.yml` 里保留的三行注释就是这件事的记录。

我们为备用构建过一份 `dsh-cua-windows` helper（`packages/experimental/cua-windows/native/bin/win-x64/`，靠 .NET 10 SDK 编的；本机另装了 .NET 10 SDK（不在仓库内），源码检出缺 SDK 时 `dotnet publish` 会报 `CS1617 /langversion 14.0 无效`）。现在不用它。

授权按**应用身份**弹卡：同一个记事本出现过两张卡（一张 aumid，一张 `Notepad.exe`）。选项为 拒绝 / 这一次 / 一直允许 / 完全权限——实测点「这一次」后同一会话内不再弹。

实测记录：让 Chief 用 `cua_driver_native` 打开记事本写三行字 —— `launch_app` → `get_window_state` → 新建空标签页 → `type_text` → 再读回核对，三行内容逐字一致，旧标签页一个没动。

## 已知限制

- 换肤只作用于自定义属性层：直接用 `--dsw-static-*` 写死的少数装饰（如插画、渐变）不跟随皮肤。
- 「深海」「霓虹」自带深色，应用内的浅/深开关对它们不生效；「Claude 模式」「墨韵」两套各有明暗，开关仍有效。
- 设置分区是**追加**，不是替换：原生 5 个分区一行未改。设置标签栏窄的时候新分区会排到最右、需要横向滚动才看得到。
- 技能广场的「安装」写的是**发布者公开描述**，不是原始技能包：SkillHub 没有任何公开的内容/下载接口（详见 §6）。要真实文件只能自己拿到后覆盖目录。
- 安装后的技能由 `skill-filesystem` 热发现（`watch` 默认 `true`，且 root 不存在时会向上监听祖先目录），实测装完不重启即可被 agent 看到；但这依赖 preset 里挂了 `skill-filesystem`，换 preset 不一定有。
- 人格广场的切换是**全局**的，不区分会话：所有会话共享一个人格选择。
- 新建人格只写进 `persona-stage.custom.json`，**不会**同步成 DS-Bot 的机器人；DS-Bot 的 `state.json` 由它自己持锁管理，混着写有被内存旧状态覆盖的风险。
- 所有检查与拦截都是**进程内、基于模式匹配**的；不做 AST 解析，因此混淆过的等价命令能绕过 `marshal`。
- `patrol` 的会话注入是 best-effort：`MessageSourceMap` 未声明 `mods-patrol` 这个 source kind 时注入会被拒绝，此时只有落盘报告。
- `persona-stage` 只改提示词与语气，不裁剪工具集（按人格限制工具需要 per-scope `ToolRestriction`，未纳入本次范围）。
- 除了 `ui-squares/lib/client.js` 是手写预构建 bundle，其余插件都通过**文件路径**加载（`name: './xxx/src/index.ts'`），不发布 npm 包，因此不参与 dsh 的插件市场安装流程。
- DS-Bot 融合是**一次性播种**，不是持续同步：改了 persona 文案要重新跑 `seed.ts`，且已存在的同名机器人会被跳过。
