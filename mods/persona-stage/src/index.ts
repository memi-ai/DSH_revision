/**
 * Persona stage — hot-swappable agent personalities for DeepSeek Harness.
 *
 * The whole mechanism is one scoped system-prompt section whose text is a
 * provider function. Switching a persona mutates plugin state and fires
 * `system-prompt/change`, so the next assembly carries the new text: no restart,
 * no session replay, and disposing the plugin restores the factory voice.
 *
 * Two kinds of persona share that mechanism:
 *   - builtins from `personas.ts`, shipped with the mod;
 *   - user-authored ones created from the sidebar square, persisted in their own
 *     document so a hand-written persona never edits the shipped catalogue.
 *
 * Persona choice is persisted separately from the memory library so the two mods
 * stay independent — uninstalling one never corrupts the other's data.
 *
 * @module dsh-mods/persona-stage
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { PERSONAS, PERSONA_OFF, composePersonaSection, findPersona } from './personas.ts'
import type { Persona } from './personas.ts'
import { modsDataDir } from '../../shared/paths.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-persona-stage'

/** Services this plugin requires. */
export const inject = ['systemPrompt']

/** Persona sections lead the prompt, immediately after the deployment prefix. */
const SECTION_ORDER = 1

/** Section name; a later registration with this name replaces it wholesale. */
const SECTION_NAME = 'mods:persona-stage'

/** Upper bounds for a user-authored persona, so one submission cannot bloat the prompt. */
const LIMITS = { label: 40, glyph: 8, summary: 160, system: 6000 } as const

/** Plugin configuration. */
export interface Config {
  /** Persona id to start with; the persisted selection wins over this default. */
  initial: string
  /** Directory holding the selection document. */
  dataDir?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  initial: z.string().default(PERSONA_OFF),
  dataDir: z.string(),
})

/** Selection document on disk. */
interface SelectionFile {
  version: 1
  current: string
}

/** User-authored catalogue document on disk. */
interface CustomFile {
  version: 1
  personas: Persona[]
}

/** Read the persisted selection, falling back to the configured default. */
function loadSelection(file: string, fallback: string, known: (id: string) => boolean): string {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as SelectionFile
    if (typeof parsed.current === 'string' && known(parsed.current)) return parsed.current
  } catch { /* first run, or an unreadable file: use the default */ }
  return known(fallback) ? fallback : PERSONA_OFF
}

/** Write the selection, tolerating a read-only home directory. */
function saveSelection(file: string, current: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const body: SelectionFile = { version: 1, current }
    writeFileSync(file, JSON.stringify(body, null, 2), 'utf8')
  } catch { /* selection is advisory; an unwritable path must not break the turn */ }
}

/** Read the user-authored catalogue, dropping entries that fail validation. */
function loadCustom(file: string): Persona[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return []
  }
  const raw = (parsed as CustomFile).personas
  if (!Array.isArray(raw)) return []
  const seen = new Set(PERSONAS.map(persona => persona.id))
  const kept: Persona[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const candidate = entry as Partial<Persona>
    if (typeof candidate.id !== 'string' || candidate.id.length === 0) continue
    if (typeof candidate.system !== 'string' || candidate.system.trim().length === 0) continue
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    kept.push({
      id: candidate.id,
      label: typeof candidate.label === 'string' && candidate.label.length > 0 ? candidate.label : candidate.id,
      glyph: typeof candidate.glyph === 'string' && candidate.glyph.length > 0 ? candidate.glyph : '✨',
      summary: typeof candidate.summary === 'string' ? candidate.summary : '',
      system: candidate.system,
    })
  }
  return kept
}

/** Persist the user-authored catalogue. Throws so the caller can report a real failure. */
function saveCustom(file: string, personas: Persona[]): void {
  mkdirSync(dirname(file), { recursive: true })
  const body: CustomFile = { version: 1, personas }
  writeFileSync(file, JSON.stringify(body, null, 2), 'utf8')
}

/** Derive a URL-safe id from free text; Chinese labels yield '' and fall through. */
function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
}

/** Trim a string field to its bound, returning '' for a non-string. */
function bounded(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

/** Read a bounded JSON body; writes the error response itself and returns undefined. */
async function readJsonBody(
  req: IncomingMessage,
  res: ServerResponse,
  limitBytes: number,
): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > limitBytes) {
      res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: 'body too large' }))
      return undefined
    }
    chunks.push(buffer)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object') throw new Error('not an object')
    return parsed as Record<string, unknown>
  } catch {
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, message: 'invalid json' }))
    return undefined
  }
}

/** Answer one JSON payload. */
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/**
 * Mount the persona stage in the calling context.
 * @param ctx - context owning the section and its scope visibility.
 * @param config - initial persona and storage location.
 */
export function apply(ctx: Context, config: Config): void {
  const dir = config.dataDir ?? modsDataDir()
  const file = join(dir, 'persona-stage.json')
  const customFile = join(dir, 'persona-stage.custom.json')

  let customs = loadCustom(customFile)
  /** Builtins first, then user-authored ones in creation order. */
  const listAll = (): Persona[] => [...PERSONAS, ...customs]
  const lookup = (id: string): Persona | undefined => listAll().find(persona => persona.id === id)

  let current = loadSelection(file, config.initial, id => lookup(id) !== undefined)

  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: SECTION_ORDER,
    // Re-read on every assembly: this is what makes switching instant.
    text: () => {
      const persona = lookup(current)
      return persona === undefined ? '' : composePersonaSection(persona.system)
    },
  })

  const select = (id: string): boolean => {
    const persona = lookup(id)
    if (persona === undefined) return false
    current = persona.id
    saveSelection(file, current)
    // Tell every session that the prompt changed so the next request re-admits.
    ctx.emit('system-prompt/change')
    return true
  }

  /** Listing shown by `/persona` and by an invalid id. */
  const renderCatalogue = (): string => [
    `当前人格：${lookup(current)?.label ?? current}（${current}）`,
    '',
    ...listAll().map(persona => `${persona.id === current ? '▸' : ' '} ${persona.glyph} ${persona.id.padEnd(12)} ${persona.label} — ${persona.summary}`),
    '',
    '切换：/persona <id>　关闭：/persona off　删除自定义：/persona del <id>',
  ].join('\n')

  // Same-origin endpoints for the sidebar square. These replace the remote-API
  // path entirely: the browser panel talks to this process directly, so no
  // typert contract, no gateway route, and no new client transport is needed.
  //
  // `ctx.inject` runs this block once the webserver is actually mounted. Reading
  // the service with `ctx.get` at apply time is a trap: the host mounts the
  // webserver and these mods in the same loader pass, so the service is still
  // absent here and the route would silently never exist (a 404 with an empty
  // body, which the panel reports as a JSON parse error).
  ctx.inject(['webServer'], (scope) => {
    const webServer = (scope as unknown as { webServer: {
      register(route: {
        kind: 'exact'
        path: string
        auth: 'required'
        handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
      }): unknown
    } }).webServer

    webServer.register({
      kind: 'exact',
      path: '/mods/personas',
      auth: 'required',
      handler(_req, res) {
        sendJson(res, 200, {
          ok: true,
          current,
          personas: listAll().map(persona => ({
            id: persona.id,
            label: persona.label,
            glyph: persona.glyph,
            summary: persona.summary,
            kind: findPersona(persona.id) === undefined ? 'custom' : 'builtin',
          })),
        })
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/persona',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'use POST' })
          return
        }
        const parsed = await readJsonBody(req, res, 4096)
        if (parsed === undefined) return
        const id = bounded(parsed.id, 64)
        if (!select(id)) {
          sendJson(res, 404, { ok: false, message: `unknown persona: ${id}` })
          return
        }
        sendJson(res, 200, { ok: true, current })
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/persona/create',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'use POST' })
          return
        }
        const parsed = await readJsonBody(req, res, 32 * 1024)
        if (parsed === undefined) return

        const label = bounded(parsed.label, LIMITS.label)
        const system = bounded(parsed.system, LIMITS.system)
        if (label.length === 0) {
          sendJson(res, 400, { ok: false, message: '请填写人格名称' })
          return
        }
        if (system.length < 4) {
          sendJson(res, 400, { ok: false, message: '请填写提示词（至少几个字，说清它该怎么说话）' })
          return
        }

        // Id: honour an explicit one, else derive from the label, else number it.
        const requested = slugify(bounded(parsed.id, 32))
        let id = requested.length > 0 ? requested : slugify(label)
        if (id.length === 0) {
          let index = customs.length + 1
          while (lookup(`custom-${index}`) !== undefined) index += 1
          id = `custom-${index}`
        }
        if (lookup(id) !== undefined || id === PERSONA_OFF) {
          sendJson(res, 409, { ok: false, message: `人格 id「${id}」已存在，换一个名称` })
          return
        }

        const persona: Persona = {
          id,
          label,
          glyph: bounded(parsed.glyph, LIMITS.glyph) || '✨',
          summary: bounded(parsed.summary, LIMITS.summary) || `自定义人格（${system.length} 字提示词）`,
          system,
        }
        const next = [...customs, persona]
        try {
          saveCustom(customFile, next)
        } catch (error) {
          sendJson(res, 500, { ok: false, message: `写入失败：${error instanceof Error ? error.message : String(error)}` })
          return
        }
        customs = next
        // Creating a persona from the square is an intentional act: switch to it.
        if (parsed.select !== false) select(id)
        sendJson(res, 200, { ok: true, persona: { id, label: persona.label, glyph: persona.glyph }, current })
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/persona/delete',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'use POST' })
          return
        }
        const parsed = await readJsonBody(req, res, 4096)
        if (parsed === undefined) return
        const id = bounded(parsed.id, 64)
        if (findPersona(id) !== undefined) {
          sendJson(res, 400, { ok: false, message: '内置人格不能删除' })
          return
        }
        if (!customs.some(persona => persona.id === id)) {
          sendJson(res, 404, { ok: false, message: `没有自定义人格 ${id}` })
          return
        }
        const next = customs.filter(persona => persona.id !== id)
        try {
          saveCustom(customFile, next)
        } catch (error) {
          sendJson(res, 500, { ok: false, message: `写入失败：${error instanceof Error ? error.message : String(error)}` })
          return
        }
        customs = next
        // Deleting the active persona falls back to the factory voice rather than
        // leaving a dangling selection that renders nothing.
        if (current === id) select(PERSONA_OFF)
        sendJson(res, 200, { ok: true, current })
      },
    })
  })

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
    definitionId: 'dsh-mods/persona-stage' as CommandDefinitionId,
    name: 'persona',
    description: '列出、切换或删除人格',
    input: { hint: '[<id> | del <id>]', attachments: false },
    handler: (invocation) => {
      const requested = (invocation.rawInput ?? '').trim()
      const lowered = requested.toLowerCase()
      if (lowered.length === 0) return { kind: 'success', text: renderCatalogue() } as CommandResult

      if (lowered.startsWith('del ')) {
        const target = lowered.slice(4).trim()
        if (findPersona(target) !== undefined) return { kind: 'error', text: '内置人格不能删除。' } as CommandResult
        if (!customs.some(persona => persona.id === target)) {
          return { kind: 'error', text: `没有自定义人格 ${target}。\n\n${renderCatalogue()}` } as CommandResult
        }
        const next = customs.filter(persona => persona.id !== target)
        try {
          saveCustom(customFile, next)
        } catch (error) {
          return { kind: 'error', text: `写入失败：${error instanceof Error ? error.message : String(error)}` } as CommandResult
        }
        customs = next
        if (current === target) select(PERSONA_OFF)
        return { kind: 'success', text: `已删除自定义人格 ${target}。` } as CommandResult
      }

      if (!select(lowered)) {
        return { kind: 'error', text: `没有叫「${requested}」的人格。\n\n${renderCatalogue()}` } as CommandResult
      }
      const persona = lookup(lowered)
      return {
        kind: 'success',
        text: `${persona?.glyph ?? ''} 已切换人格：${persona?.label ?? requested}。下一轮请求生效。`,
      } as CommandResult
    },
  })
}
