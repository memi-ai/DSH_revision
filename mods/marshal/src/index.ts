/**
 * Marshal — the safety officer mod.
 *
 * Two responsibilities over one tool pipeline:
 *   1. A `tools/pre-execute` gate that classifies each proposed call and either
 *      allows it, asks a human, or denies it outright.
 *   2. A `tools/result` observer that appends every call to an append-only JSONL
 *      audit trail, so "what did it actually run" is answerable after the fact.
 *
 * The gate is a policy layer, not a sandbox: it can be lowered to `warn` for a
 * session, and it never claims to stop code that runs inside an already-approved
 * process. `dsh`'s sandbox packages own that boundary.
 *
 * @module dsh-mods/marshal
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { DEFAULT_SHELL_TOOLS, classify } from './rules.ts'
import type { RiskHit } from './rules.ts'
import { modsDataDir } from '../../shared/paths.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-marshal'

/** Services this plugin requires. */
export const inject = ['tools']

/** Plugin configuration. */
export interface Config {
  /** Master switch; false passes every call through untouched. */
  enabled: boolean
  /**
   * `ask` defers to a human, `deny` refuses matched calls, `warn` lets them run
   * and only records the finding.
   */
  mode: 'ask' | 'deny' | 'warn'
  /** Ask before a file write lands outside the workspace root. */
  protectOutsideWorkspace: boolean
  /** Tool names treated as shell execution. */
  shellTools: string[]
  /** Absolute workspace root; defaults to the process working directory. */
  workspaceRoot?: string
  /** Append every call to the JSONL audit trail. */
  audit: boolean
  /** Directory holding the audit trail. */
  dataDir?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  // Deliberately a plain string: an invalid mode falls back to `ask` in
  // `apply` rather than failing plugin load on a schema error.
  mode: z.string().default('ask'),
  protectOutsideWorkspace: z.boolean().default(true),
  shellTools: z.array(z.string()).default([...DEFAULT_SHELL_TOOLS]),
  workspaceRoot: z.string(),
  audit: z.boolean().default(true),
  dataDir: z.string(),
})

/** Narrow a configured mode, falling back to the safe default. */
function resolveMode(value: string): 'ask' | 'deny' | 'warn' {
  return value === 'deny' || value === 'warn' ? value : 'ask'
}

/** One audit line. */
interface AuditRecord {
  /** ISO timestamp of the decision. */
  ts: string
  /** Execution id shared with the pipeline. */
  callId: string
  /** Tool name. */
  tool: string
  /** What the gate decided. */
  decision: 'allow' | 'ask' | 'deny'
  /** Matched policy id, when any. */
  rule?: string
  /** Shell text, truncated for storage. */
  command?: string
  /** Terminal outcome, recorded by the result observer. */
  outcome?: 'ok' | 'error'
}

/** Append one record, tolerating an unwritable directory. */
function appendRecord(file: string, record: AuditRecord): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8')
  } catch { /* auditing must never break the call it observes */ }
}

/** Read the tail of the audit trail as raw lines. */
function readTail(file: string, limit: number): AuditRecord[] {
  let body: string
  try {
    body = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const lines = body.split('\n').filter(line => line.trim().length > 0)
  const tail = lines.slice(Math.max(0, lines.length - Math.max(1, limit)))
  const records: AuditRecord[] = []
  for (const line of tail) {
    try {
      records.push(JSON.parse(line) as AuditRecord)
    } catch { /* skip a torn final line after a crash */ }
  }
  return records
}

/** One-line rendering of an audit record. */
function formatRecord(record: AuditRecord): string {
  const mark = record.decision === 'deny' ? '⛔' : record.decision === 'ask' ? '✋' : '·'
  const rule = record.rule === undefined ? '' : ` [${record.rule}]`
  const outcome = record.outcome === undefined ? '' : ` → ${record.outcome}`
  const command = record.command === undefined ? '' : ` ${record.command.slice(0, 90)}`
  return `${mark} ${record.ts} ${record.tool}${rule}${outcome}${command}`
}

/** Truncate a command for storage without splitting a surrogate pair. */
function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

/**
 * Mount the safety officer in the calling context.
 * @param ctx - context owning the hooks and the audit tool.
 * @param config - gate mode, shell roster, workspace boundary, audit location.
 */
export function apply(ctx: Context, config: Config): void {
  const file = join(config.dataDir ?? modsDataDir(), 'marshal-audit.jsonl')
  const workspaceRoot = config.workspaceRoot ?? process.cwd()
  const mode = resolveMode(config.mode)

  const record = (entry: AuditRecord): void => {
    if (config.audit) appendRecord(file, entry)
  }

  if (config.enabled) {
    ctx.on('tools/pre-execute', async (exec, next) => {
      const hit: RiskHit | null = classify(exec.name, exec.arguments, {
        shellTools: config.shellTools.map(entry => entry.toLowerCase()),
        protectOutsideWorkspace: config.protectOutsideWorkspace,
        workspaceRoot,
      })

      if (hit === null) {
        record({ ts: new Date().toISOString(), callId: exec.callId, tool: exec.name, decision: 'allow' })
        return next()
      }

      const command = config.shellTools.includes(exec.name.toLowerCase())
        ? clip(JSON.stringify(exec.arguments ?? {}), 400)
        : undefined

      // `warn` records the finding and lets the call proceed: the point is an
      // audit trail a reviewer can grep, not a second opinion nobody sees.
      if (mode === 'warn') {
        record({ ts: new Date().toISOString(), callId: exec.callId, tool: exec.name, decision: 'allow', rule: hit.rule, command })
        return next()
      }

      const deny = mode === 'deny' || hit.level === 'deny'
      record({
        ts: new Date().toISOString(),
        callId: exec.callId,
        tool: exec.name,
        decision: deny ? 'deny' : 'ask',
        rule: hit.rule,
        command,
      })
      if (deny) return { kind: 'deny', reason: hit.reason }
      return { kind: 'ask', reason: hit.reason, displayReason: hit.label }
    })
  }

  // Outcome observer: fills in the result half of each audit line.
  if (config.audit) {
    ctx.on('tools/result', (exec, result) => {
      const isError = (result as { isError?: unknown }).isError === true
      record({
        ts: new Date().toISOString(),
        callId: exec.callId,
        tool: exec.name,
        decision: 'allow',
        outcome: isError ? 'error' : 'ok',
      })
    })
  }

  ctx.tools.register(defineTool({
    name: 'audit_tail',
    description: 'Read the most recent entries of the safety officer audit trail: which tool ran, what policy it tripped, and whether it succeeded.',
    parameters: {
      limit: { type: 'number', description: 'How many trailing records to read, defaults to 20, capped at 200.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const requested = Number.isFinite(args.limit) ? Math.floor(args.limit as number) : 20
      const limit = Math.min(200, Math.max(1, requested))
      const records = readTail(file, limit)
      if (records.length === 0) return `审计日志为空或尚未写入：${file}`
      return [`审计日志最近 ${records.length} 条（${file}）：`, ...records.map(formatRecord)].join('\n')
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
    definitionId: 'dsh-mods/marshal' as CommandDefinitionId,
    name: 'audit',
    description: '查看安全官的审计日志',
    input: { hint: '[<条数>]', attachments: false },
    handler: (invocation) => {
      const raw = (invocation.rawInput ?? '').trim()
      const parsed = Number.parseInt(raw, 10)
      const limit = Number.isFinite(parsed) ? Math.min(200, Math.max(1, parsed)) : 20
      const records = readTail(file, limit)
      if (records.length === 0) return { kind: 'success', text: `审计日志为空：${file}` } as CommandResult
      return {
        kind: 'success',
        text: [`最近 ${records.length} 条：`, ...records.map(formatRecord)].join('\n'),
      } as CommandResult
    },
  })
}
