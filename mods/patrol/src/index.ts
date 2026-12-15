/**
 * Patrol — the background inspector mod.
 *
 * A timer wakes up, runs a fixed set of cheap, read-only environment checks, and
 * writes a timestamped Markdown report. When a session is live it also drops the
 * report's headline into that session as injected context, so a broken build or a
 * burst of blocked tool calls surfaces without anyone asking.
 *
 * Deliberate constraints: every check is read-only and bounded, the report is a
 * plain file the user can read or delete, and a failing check degrades to a line
 * of text rather than failing the run. Nothing here mutates the workspace — an
 * inspector that edits is just an agent with a timer, and that belongs to the
 * scheduler, not to a watchdog.
 *
 * @module dsh-mods/patrol
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { modsDataDir } from '../../shared/paths.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-patrol'

/** Services this plugin requires. */
export const inject = ['tools']

/** Plugin configuration. */
export interface Config {
  /** Start the timer on mount. */
  enabled: boolean
  /** Minutes between automatic runs. */
  intervalMinutes: number
  /** Run one sweep immediately on mount, useful when validating a deployment. */
  runOnStart: boolean
  /** Push the headline of each report into the most recent live session. */
  notifySession: boolean
  /** Directory holding reports. */
  dataDir?: string
  /** Absolute workspace root the git checks run against. */
  workspaceRoot?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  intervalMinutes: z.number().default(30),
  runOnStart: z.boolean().default(false),
  notifySession: z.boolean().default(true),
  dataDir: z.string(),
  workspaceRoot: z.string(),
})

/** How many reports to keep on disk. */
const KEEP_REPORTS = 20

/** One check's outcome. */
interface Finding {
  /** Stable check id. */
  id: string
  /** One-line status. */
  headline: string
  /** Whether this finding should be surfaced to a human prominently. */
  attention: boolean
  /** Optional supporting lines. */
  detail: string[]
}

/** Outcome of one git invocation, with the failure reason kept distinct. */
type GitResult = { ok: true; stdout: string } | { ok: false; reason: string }

/**
 * Run a git command in the workspace.
 *
 * The timeout is generous on purpose: `git status` over a large tree on a cold
 * Windows cache measured 4.2 s here, so a 5 s budget reports a healthy repo as
 * broken. Failures are classified rather than collapsed into "not a repo",
 * because "git is missing", "git timed out", and "not a repository" call for
 * different actions from the reader.
 */
function git(root: string, args: string[]): GitResult {
  try {
    const stdout = execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 20_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    return { ok: true, stdout: stdout.trim() }
  } catch (error) {
    const failure = error as { code?: string; stderr?: unknown; killed?: boolean; message?: string }
    if (failure.code === 'ENOENT') return { ok: false, reason: '未找到 git 可执行文件（PATH 中没有 git）' }
    if (failure.killed === true) return { ok: false, reason: 'git 超时（20 秒），仓库过大或磁盘过慢' }
    const stderr = String(failure.stderr ?? '').trim()
    if (/not a git repository/iu.test(stderr)) return { ok: false, reason: '不是 git 仓库' }
    const first = stderr.split('\n')[0]
    return { ok: false, reason: `git 调用失败：${first !== undefined && first.length > 0 ? first : failure.message ?? 'unknown'}` }
  }
}

/** Count entries in a JSON array document without failing on a missing file. */
function countEntries(file: string): number | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { entries?: unknown }
    return Array.isArray(parsed.entries) ? parsed.entries.length : null
  } catch {
    return null
  }
}

/** Count risky decisions in the tail of the marshal audit trail. */
function auditPressure(file: string): { deny: number; ask: number; total: number } | null {
  let body: string
  try {
    body = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const lines = body.split('\n').filter(line => line.trim().length > 0).slice(-500)
  let deny = 0
  let ask = 0
  for (const line of lines) {
    try {
      const record = JSON.parse(line) as { decision?: unknown }
      if (record.decision === 'deny') deny += 1
      else if (record.decision === 'ask') ask += 1
    } catch { /* torn line */ }
  }
  return { deny, ask, total: lines.length }
}

/** Free space on the volume holding a directory, in GiB, or null when unsupported. */
function freeGiB(directory: string): number | null {
  try {
    const stats = statfsSync(directory)
    return Math.round((stats.bavail * stats.bsize) / 1024 ** 3)
  } catch {
    return null
  }
}

/**
 * Run every check once.
 * @param root - workspace root for git and disk checks.
 * @param dataDir - mods data root holding the sibling mods' documents.
 * @returns the findings plus a Markdown rendering.
 */
function sweep(root: string, dataDir: string): { findings: Finding[]; markdown: string; at: string } {
  const findings: Finding[] = []
  const at = new Date().toISOString()

  const status = git(root, ['status', '--porcelain'])
  if (!status.ok) {
    findings.push({ id: 'git', headline: `跳过变更检查：${status.reason}`, attention: false, detail: [] })
  } else {
    const files = status.stdout.length === 0 ? [] : status.stdout.split('\n')
    const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const branchName = branch.ok ? branch.stdout : '(未知分支)'
    findings.push({
      id: 'git',
      headline: `分支 ${branchName}：${files.length === 0 ? '工作区干净' : `${files.length} 个文件有改动`}`,
      attention: files.length > 0,
      detail: files.slice(0, 8).map(line => `- \`${line.trim()}\``),
    })
  }

  const pressure = auditPressure(join(dataDir, 'marshal-audit.jsonl'))
  if (pressure === null) {
    findings.push({ id: 'audit', headline: '尚无审计记录', attention: false, detail: [] })
  } else {
    const attention = pressure.deny > 0
    findings.push({
      id: 'audit',
      headline: `审计近 ${pressure.total} 条：拦截 ${pressure.deny}、待确认 ${pressure.ask}`,
      attention,
      detail: attention ? ['- 存在被安全官拒绝的调用，建议用 audit_tail 复查'] : [],
    })
  }

  const memories = countEntries(join(dataDir, 'memoria.json'))
  findings.push({
    id: 'memory',
    headline: memories === null ? '记忆库尚未建立' : `记忆库 ${memories} 条`,
    attention: false,
    detail: [],
  })

  const free = freeGiB(root)
  if (free !== null) {
    findings.push({
      id: 'disk',
      headline: `磁盘剩余 ${free} GiB`,
      attention: free < 5,
      detail: free < 5 ? ['- 剩余空间偏低，构建可能失败'] : [],
    })
  }

  const attention = findings.filter(finding => finding.attention)
  const headline = attention.length === 0
    ? `巡检正常（${findings.length} 项检查通过）`
    : `巡检发现 ${attention.length} 项需要关注：${attention.map(finding => finding.headline).join('；')}`

  const markdown = [
    `# 巡检报告 ${at}`,
    '',
    `工作区：\`${root}\``,
    '',
    ...findings.flatMap(finding => [`## ${finding.id}`, '', finding.headline, ...finding.detail, '']),
  ].join('\n')

  return { findings, markdown, at }
}

/** Keep only the newest reports. */
function prune(directory: string): void {
  try {
    const files = readdirSync(directory).filter(file => file.endsWith('.md')).sort()
    for (const file of files.slice(0, Math.max(0, files.length - KEEP_REPORTS))) {
      try {
        unlinkSync(join(directory, file))
      } catch { /* best effort */ }
    }
  } catch { /* directory not created yet */ }
}

/**
 * Mount the patrol in the calling context.
 * @param ctx - context owning the timer, tools, and command.
 * @param config - cadence, notification policy, and storage location.
 */
export function apply(ctx: Context, config: Config): void {
  const dataDir = config.dataDir ?? modsDataDir()
  const reportDir = join(dataDir, 'patrol')
  const root = config.workspaceRoot ?? process.cwd()

  // Most recent session observed, used for best-effort notification. Tracked via
  // events rather than by reaching into the agent registry, so patrol works in a
  // headless profile with no web session controller.
  let lastSession: unknown = null
  ctx.on('session/event', (session) => {
    lastSession = session
  })

  const run = (reason: string): { at: string; markdown: string; headline: string } => {
    const { findings, markdown, at } = sweep(root, dataDir)
    try {
      mkdirSync(reportDir, { recursive: true })
      writeFileSync(join(reportDir, `${at.replaceAll(':', '-')}.md`), markdown, 'utf8')
      prune(reportDir)
    } catch { /* a read-only data dir must not break the inspection itself */ }
    const attention = findings.filter(finding => finding.attention)
    const headline = attention.length === 0
      ? `巡检正常（${reason}）`
      : `巡检告警 ${attention.length} 项：${attention.map(finding => finding.headline).join('；')}`
    if (config.notifySession && attention.length > 0 && lastSession !== null) {
      notify(lastSession, headline)
    }
    return { at, markdown, headline }
  }

  /** Push a headline into the live session as injected context, best effort. */
  const notify = (session: unknown, headline: string): void => {
    try {
      const agent = (session as { agent?: { inject?: (payload: unknown) => unknown } }).agent
      agent?.inject?.({
        content: [{ type: 'text', text: `## 巡检机器人\n${headline}` }],
        source: { kind: 'mods-patrol' },
      })
    } catch { /* injection is a courtesy, never a guarantee */ }
  }

  let timer: ReturnType<typeof setInterval> | undefined
  if (config.enabled) {
    const periodMs = Math.max(60_000, config.intervalMinutes * 60_000)
    timer = setInterval(() => { run(`${config.intervalMinutes} 分钟定时`) }, periodMs)
    // Do not hold the process open for a watchdog.
    if (typeof timer === 'object' && timer !== null && 'unref' in timer) (timer as { unref(): void }).unref()
    if (config.runOnStart) run('启动时检查')
  }
  if (timer !== undefined) ctx.on('dispose', () => { clearInterval(timer) })

  ctx.tools.register(defineTool({
    name: 'patrol_run',
    description: 'Run the environment inspection now: git working-tree state, safety-gate pressure, memory size, and free disk. Read-only.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      const { markdown, headline } = run('手动触发')
      return `${headline}\n\n${markdown}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'patrol_reports',
    description: 'List the most recent inspection reports written to disk, newest first.',
    parameters: {
      limit: { type: 'number', description: 'How many report names to return, defaults to 5.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const limit = Number.isFinite(args.limit) ? Math.min(20, Math.max(1, Math.floor(args.limit as number))) : 5
      if (!existsSync(reportDir)) return `还没有巡检报告目录：${reportDir}`
      const files = readdirSync(reportDir).filter(file => file.endsWith('.md')).sort().reverse()
      if (files.length === 0) return `巡检报告目录为空：${reportDir}`
      return [`最近 ${Math.min(limit, files.length)} 份报告（${reportDir}）：`, ...files.slice(0, limit).map(file => `- ${file}`)].join('\n')
    },
  }))

  const commands = ctx.get('commands') as
    | { register(definition: {
      definitionId: CommandDefinitionId
      name: string
      description: string
      input: { hint: string; attachments: boolean }
      handler: (invocation: CommandInvocation) => CommandResult | Promise<CommandResult>
    }): unknown }
    | undefined
  if (commands === undefined) return

  commands.register({
    definitionId: 'dsh-mods/patrol' as CommandDefinitionId,
    name: 'patrol',
    description: '立即运行一次环境巡检',
    // The command takes no arguments, but the registry rejects an empty hint.
    input: { hint: '[run]', attachments: false },
    handler: () => {
      const { headline, markdown } = run('手动触发')
      return { kind: 'success', text: `${headline}\n\n${markdown}` } as CommandResult
    },
  })
}
