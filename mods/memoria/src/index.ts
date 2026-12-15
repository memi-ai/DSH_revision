/**
 * Memoria — cross-session memory for DeepSeek Harness.
 *
 * Three cooperating surfaces, all inside one Cordis plugin:
 *   1. A durable JSON store the user can read and edit by hand.
 *   2. `remember` / `recall` / `forget` tools so the model can commit and look
 *      things up deliberately.
 *   3. A dynamic prompt context that injects the highest-ranked memories into
 *      every request, so recall is automatic rather than something the model
 *      has to remember to do.
 *
 * Plus narrow heuristic capture: when the user says "记住…" or states a durable
 * preference in their own message, it is stored without an extra model round
 * trip.
 *
 * @module dsh-mods/memoria
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { MemoryStore, captureCandidate, isMemoryKind, modsDataDir } from './store.ts'
import type { MemoryKind } from './store.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-memoria'

/** Services this plugin cannot work without. */
export const inject = ['tools', 'systemPrompt']

/** Where the injection block sits in the assembled prompt (dynamic context band). */
const CONTEXT_ORDER = 110

/** Plugin configuration. */
export interface Config {
  /** How many memories the automatic injection block may carry. */
  maxInject: number
  /** Store explicit asks-to-remember and standing preferences without a model round trip. */
  autoCapture: boolean
  /** Override the JSON document directory; defaults to `$DSH_MODS_DIR` or `~/.dsh-mods`. */
  dataDir?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  maxInject: z.number().default(10),
  autoCapture: z.boolean().default(true),
  dataDir: z.string(),
})

/** Flatten a message's text blocks without assuming any other block kind. */
function messageText(message: unknown): string {
  if (typeof message !== 'object' || message === null) return ''
  const content = (message as { content?: unknown }).content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      if (typeof block !== 'object' || block === null) return ''
      const typed = block as { type?: unknown; text?: unknown }
      return typed.type === 'text' && typeof typed.text === 'string' ? typed.text : ''
    })
    .join('\n')
    .trim()
}

/** Render one memory for a tool result. */
function formatEntry(entry: { id: string; text: string; kind: MemoryKind; importance: number; tags: string[]; hits: number }): string {
  const tags = entry.tags.length > 0 ? ` {${entry.tags.join(',')}}` : ''
  return `${entry.id} · [${entry.kind}·${entry.importance}·命中${entry.hits}] ${entry.text}${tags}`
}

/**
 * Mount memoria in the calling context.
 * @param ctx - context owning the registrations and their scope visibility.
 * @param config - injection size, capture policy, and storage location.
 */
export function apply(ctx: Context, config: Config): void {
  const store = new MemoryStore(config.dataDir ?? modsDataDir(), 'memoria.json')

  // 1. Automatic injection: re-evaluated on every assembly, so a memory stored
  //    in one turn is visible to the very next request.
  ctx.systemPrompt.context({
    name: 'mods:memoria',
    order: CONTEXT_ORDER,
    text: () => store.render(config.maxInject),
  })

  // 2. Deliberate tools.
  ctx.tools.register(defineTool({
    name: 'remember',
    description: 'Store one durable fact, preference, decision, or pitfall so you still know it in future sessions. Re-remembering the same assertion reinforces it instead of duplicating it.',
    parameters: {
      text: { type: 'string', required: true, description: 'The assertion to remember, written so it stands alone out of context.' },
      kind: { type: 'string', description: 'fact | preference | decision | profile | pitfall. Defaults to fact.' },
      importance: { type: 'number', required: true, description: '1 (nice to know) to 5 (must not violate).' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const kind = isMemoryKind(args.kind) ? args.kind : 'fact'
      const { entry, merged } = store.add({ text: args.text, kind, importance: args.importance })
      const head = merged ? `已强化既有记忆 ${entry.id}` : `已记住 ${entry.id}`
      return `${head}：[${entry.kind}·${entry.importance}] ${entry.text}（库中共 ${store.size} 条）`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'recall',
    description: 'Search stored cross-session memories by substring or tag. An empty query returns the highest-ranked memories.',
    parameters: {
      query: { type: 'string', description: 'Words to match against memory text and tags; omit for the top-ranked entries.' },
      limit: { type: 'number', description: 'Maximum entries to return, defaults to 8.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const limit = Number.isFinite(args.limit) && (args.limit ?? 0) > 0 ? Math.min(50, Math.floor(args.limit as number)) : 8
      const hits = store.search(args.query ?? '', limit)
      if (hits.length === 0) {
        return store.size === 0
          ? '记忆库为空。'
          : `没有匹配「${args.query ?? ''}」的记忆（库中共 ${store.size} 条，可换关键词或留空查看最相关条目）。`
      }
      return [`匹配 ${hits.length} 条（库中共 ${store.size} 条）：`, ...hits.map(formatEntry)].join('\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'forget',
    description: 'Delete one stored memory by id, or every memory when all is true. Use when the user retracts a fact or asks to be forgotten.',
    parameters: {
      id: { type: 'string', description: 'Entry id as returned by remember or recall.' },
      all: { type: 'boolean', description: 'Set true to erase the whole library.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      if (args.all === true) {
        const count = store.clear()
        return `已清空记忆库，删除 ${count} 条。`
      }
      if (args.id === undefined || args.id.trim().length === 0) {
        return '需要提供 id，或把 all 设为 true 清空全部。'
      }
      return store.remove(args.id.trim()) ? `已删除 ${args.id}` : `没有找到 id 为 ${args.id} 的记忆。`
    },
  }))

  // 3. Heuristic capture from the user's own wording.
  if (config.autoCapture) {
    ctx.on('session/event', (_session, event) => {
      if (event.type !== 'user/message') return
      const data = event.data as { source?: { kind?: string }; role?: string }
      // Skip context this harness injected on the user's behalf; only act on
      // messages a human actually typed.
      if (data.source?.kind !== undefined && data.source.kind !== 'user') return
      const text = messageText(event.data)
      if (text.length === 0) return
      const candidate = captureCandidate(text)
      if (candidate === null) return
      try {
        store.add(candidate)
      } catch { /* capture is best-effort and must never break a turn */ }
    })
  }

  // 4. Human-facing slash command. Commands are optional: a headless profile
  //    may mount memoria without the interaction layer.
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
    definitionId: 'dsh-mods/memoria' as CommandDefinitionId,
    name: 'memory',
    description: '查看、清空跨会话记忆库',
    input: { hint: '[clear]', attachments: false },
    handler: (invocation) => {
      const input = (invocation.rawInput ?? '').trim().toLowerCase()
      if (input === 'clear') {
        const count = store.clear()
        return { kind: 'success', text: `已清空记忆库，删除 ${count} 条。` } as CommandResult
      }
      const entries = store.list()
      if (entries.length === 0) return { kind: 'success', text: '记忆库为空。' } as CommandResult
      return {
        kind: 'success',
        text: [
          `记忆库共 ${entries.length} 条（${store.path}）：`,
          ...entries.slice(0, 30).map(formatEntry),
          entries.length > 30 ? `…另有 ${entries.length - 30} 条` : '',
          '用 /memory clear 清空。',
        ].filter(Boolean).join('\n'),
      } as CommandResult
    },
  })
}
