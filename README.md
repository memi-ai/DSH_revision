# DSH_revision / dsh-mods

> DSH 官方版本的魔改版：增加 DS_BOT 互相切换、整站换肤与其它外观样式。

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）用的一套插件包：长期记忆、人格切换、安全官、巡检机器人、插件市场、腾讯 SkillHub 技能桥、侧边栏广场、整站换肤（含 Claude 模式）和账户余额。

所有能力都以 **cordis 插件** 形式挂在 dsh 上：不改 `packages/`、不改 `apps/`，接入点只有一个 `mods/mods.patch.yml`。删掉某一行就等于关掉对应插件；升级上游 dsh 不需要合并任何补丁。

> English: A plugin pack for DeepSeek Harness — memory, personas, a safety gate, patrol, marketplaces, whole-app skins (including a Claude-style theme) and account balance. Everything is loaded through a single profile patch file; no upstream source file is modified.

## 包含的插件

| 插件 | 作用 |
| --- | --- |
| **memoria** | 长期记忆：自动注入相关条目，提供 `remember` / `recall` / `forget` 工具，并从「记住…」这类话里启发式捕获事实 |
| **persona-stage** | 人格剧场：内置 6 个人格，支持自定义人格的新建与删除，`/persona` 切换，下一轮请求立即生效 |
| **marshal** | 安全官：执行前按规则分级（拒绝 / 询问），记录 JSONL 审计日志，`/audit` 回看 |
| **patrol** | 巡检机器人：定时做只读环境检查，产出 Markdown 报告，可 `/patrol` 手动触发 |
| **bazaar** | 插件市场：索引 GitHub `dsh-plugin` topic，`market_search` 查本地缓存 |
| **skillhub** | 腾讯 SkillHub 桥：搜索技能、安装到 `~/.dsh/skills/`（由 `skill-filesystem` 热发现）、卸载 |
| **ui-squares** | 侧边栏「人格广场」与「技能广场」面板（预构建浏览器 bundle） |
| **skin** | 整站换肤：`factory` / `claude` / `ink` / `abyss` / `neon`，含设置里的「外观」「魔改总览」两个分区 |
| **balance** | 账户余额：输入框底部状态行里的余额药丸、设置 →「账户余额」分区、`account_balance` 工具 |

### 换肤与 Claude 模式

换肤只重声明 dsh 的 `--dsw-*` 自定义属性，不复制、不改写任何组件样式：

- `claude`：暖象牙底 + 赤陶橙强调、衬线正文、720px 窄阅读列、圆角无边框气泡、大圆角输入卡；同时替换掉默认的薄荷绿环境光
- `ink`：暖纸底 + 朱褐强调，圆角放大
- `abyss` / `neon`：常驻深色
- 设置 →「外观」即时切换，落盘在 `~/.dsh-mods/skin.json`；也可用 `/skin <id>`

若使用 DS-Bot 界面，它有自己的主题层（`--bt-*`），在 设置 → 外观 → 主题 里选「纸张」即可得到同一套 Claude 配色；skin 会额外把 DS-Bot 回复正文的字体切成衬线。

## 环境要求

- 一份可运行的 `deepseek-harness` 源码检出（已完成 `pnpm install`，`pnpm dsh` 可用）
- Node.js / pnpm
- 可选：`ds-bot` profile（机器人界面）；`DEEPSEEK_API_KEY`（余额插件需要，从 `~/.dsh/.credentials.yaml` 或环境变量读取）
- 支持 Windows / macOS / Linux（浏览器端为 Web UI）

## 安装

### 一键安装

```bash
git clone https://github.com/<你的 GitHub 账号>/dsh-mods.git
cd dsh-mods
./install.sh /path/to/dsh
```

Windows PowerShell：

```powershell
git clone https://github.com/<你的 GitHub 账号>/dsh-mods.git
cd dsh-mods
.\install.ps1 -DshRepo "C:\path\to\dsh"
```

安装脚本只做一件事：把本仓库的 `mods/` 复制到 `<dsh>/mods/`。如果目标已有 `mods/`，默认拒绝覆盖；带 `--force` / `-Force` 会先备份成 `mods.bak-<时间戳>`。先用 `--dry-run` / `-DryRun` 可预览。

### 手动安装

把仓库里的 `mods/` 目录复制到 dsh 仓库根目录，然后：

```bash
cd /path/to/dsh
pnpm dsh web --patch ./mods/mods.patch.yml --no-open --port 3080
```

打开终端打印的 `http://127.0.0.1:3080/?token=...` 链接即可。首次加载可能需要几十秒。

## 使用

- **侧边栏**：人格广场、技能广场、外观
- **设置**：外观（换肤）、魔改总览（当前人格 / 皮肤 / 已装技能）、账户余额
- **斜杠命令**：`/persona`、`/skin`、`/patrol`、`/audit`、`/market <关键词>`
- **模型工具**：`remember`、`recall`、`forget`、`account_balance`、`audit_tail`、`patrol_run`、`market_search` / `market_refresh`、`skillhub_search`

所有配置都在 `mods/mods.patch.yml` 里，逐插件 `config:` 可调；状态数据集中存放在 `~/.dsh-mods/`（可用环境变量 `DSH_MODS_DIR` 改位置），删除该目录即可清空所有插件状态，不影响 dsh 本身。

## 只跑一个 profile 还是两个？

- `web`：DS-Bot 机器人团队界面（`base + web-app + ds-bot`，原版功能是它的子集），推荐只跑这个
- `webplain`：dsh 出厂界面，可选对照；在 `~/.dsh/profiles/` 里复制 `web` 并把 `ds-bot` 从 `package.json` 的 `dsh.profile.bundles` 中去掉即可

启动脚本见 `mods/scripts/`：`start-dsbot.sh`、`start-plain.sh`、`stop.sh`。

## 安全与边界（请先读）

- `marshal` 是**启发式的执行前策略门禁，不是沙箱**：它只匹配模型提交的工具参数，挡不住已获批进程内部代码；真正的隔离由 dsh 的 sandbox 负责。
- SkillHub 只公开了浏览与搜索接口，**没有技能文件下载接口**。所以技能广场的「安装」写入的是发布者公开描述 + 出处（说明型技能），不是作者原始技能包，界面与生成的 `SKILL.md` 里都写明了这一点。
- 人格（含自定义人格）只会改变语气与侧重，渲染时会强制附加边界声明，不得削弱验证与安全约束。
- 电脑操控（CUA）是 DS-Bot 自带能力，通过 设置 → 工具 → 电脑操控 开启；**不要**再往 profile 里插 `@deepseek-ai/dsh-computer-use`，它的注册表是独占的，会产生冲突。
- 余额需要有效的 `DEEPSEEK_API_KEY`，插件不会把密钥写到日志或前端。

更完整的设计说明、每个坑的来龙去脉和实测记录见 [`mods/README.md`](mods/README.md)。

## 许可

[MIT](LICENSE)
