/**
 * Skin host half — persists which skin the browser should paint.
 *
 * The painting itself is browser-side (`lib/client.js`): a skin is a block of
 * custom-property overrides injected after the theme sheet. Keeping the choice
 * on the host means every tab and both profiles open on the same skin, and
 * `dsh` restarting does not reset the look.
 *
 * Why tokens and not component styles: `packages/client/ui-theme` defines the
 * whole palette as `--dsw-alias-*` custom properties on `body` (light) and
 * `body[data-ds-dark-theme]` (dark). Overriding those repaints every component
 * the app ships without touching one line of its CSS, so a skin cannot break
 * behaviour, only colour, radius and brand font.
 *
 * @module dsh-mods/skin
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { modsDataDir } from '../../shared/paths.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-skin'

/** Skins the browser half knows how to paint; must match `client.js`. */
export const SKINS = [
  { id: 'factory', label: '出厂', glyph: '○', summary: 'dsh 原样，不加任何覆盖。' },
  { id: 'claude', label: 'Claude 模式', glyph: '🟠', summary: '暖象牙底 + 赤陶橙强调，衬线标题，冷静克制。' },
  { id: 'ink', label: '墨韵', glyph: '🖌️', summary: '暖纸底、朱褐强调、圆角放大——像纸上的界面。' },
  { id: 'abyss', label: '深海', glyph: '🌊', summary: '深蓝底、青色强调，暗色阅读更省眼。' },
  { id: 'neon', label: '霓虹', glyph: '🟣', summary: '近黑底、紫粉强调，对比拉满。' },
] as const

/** Skin id type, kept as `string` so an unknown persisted value degrades. */
export type SkinId = string

/** Plugin configuration. */
export interface Config {
  /** Skin used when nothing is persisted yet. */
  initial: SkinId
  /** Directory holding the selection document. */
  dataDir?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  initial: z.string().default('factory'),
  dataDir: z.string(),
})

/** Selection document on disk. */
interface SelectionFile {
  version: 1
  current: string
}

/** Whether an id names a known skin. */
function isKnown(id: string): boolean {
  return SKINS.some(skin => skin.id === id)
}

/** Read the persisted skin, falling back to the configured default. */
function loadSelection(file: string, fallback: string): string {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as SelectionFile
    if (typeof parsed.current === 'string' && isKnown(parsed.current)) return parsed.current
  } catch { /* first run, or an unreadable file */ }
  return isKnown(fallback) ? fallback : 'factory'
}

/** Write the selection, tolerating a read-only home directory. */
function saveSelection(file: string, current: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const body: SelectionFile = { version: 1, current }
    writeFileSync(file, JSON.stringify(body, null, 2), 'utf8')
  } catch { /* cosmetic preference: never break a turn over it */ }
}

/** Answer one JSON payload. */
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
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
      sendJson(res, 413, { ok: false, message: 'body too large' })
      return undefined
    }
    chunks.push(buffer)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    if (parsed === null || typeof parsed !== 'object') throw new Error('not an object')
    return parsed as Record<string, unknown>
  } catch {
    sendJson(res, 400, { ok: false, message: 'invalid json' })
    return undefined
  }
}

/**
 * Mount the skin selection service.
 * @param ctx - context owning the routes and the command.
 * @param config - initial skin and storage location.
 */
export function apply(ctx: Context, config: Config): void {
  const file = join(config.dataDir ?? modsDataDir(), 'skin.json')
  let current = loadSelection(file, config.initial)

  const select = (id: string): boolean => {
    if (!isKnown(id)) return false
    current = id
    saveSelection(file, current)
    return true
  }

  // Same-origin routes for the browser half. `ctx.inject` defers registration
  // until the webserver is mounted: `ctx.get` at apply time finds nothing here
  // because the host mounts webserver and these mods in the same loader pass.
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
      path: '/mods/skins',
      auth: 'required',
      handler(_req, res) {
        sendJson(res, 200, { ok: true, current, skins: SKINS })
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/skin',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'use POST' })
          return
        }
        const parsed = await readJsonBody(req, res, 4096)
        if (parsed === undefined) return
        const id = typeof parsed.id === 'string' ? parsed.id : ''
        if (!select(id)) {
          sendJson(res, 404, { ok: false, message: `unknown skin: ${id}` })
          return
        }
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
    definitionId: 'dsh-mods/skin' as CommandDefinitionId,
    name: 'skin',
    description: '列出或切换界面皮肤',
    input: { hint: '[<id>]', attachments: false },
    handler: (invocation) => {
      const requested = (invocation.rawInput ?? '').trim().toLowerCase()
      const catalogue = [
        `当前皮肤：${SKINS.find(skin => skin.id === current)?.label ?? current}（${current}）`,
        '',
        ...SKINS.map(skin => `${skin.id === current ? '▸' : ' '} ${skin.glyph} ${skin.id.padEnd(8)} ${skin.label} — ${skin.summary}`),
        '',
        '切换：/skin <id>',
      ].join('\n')
      if (requested.length === 0) return { kind: 'success', text: catalogue } as CommandResult
      if (!select(requested)) {
        return { kind: 'error', text: `没有叫「${requested}」的皮肤。\n\n${catalogue}` } as CommandResult
      }
      return {
        kind: 'success',
        text: `已切换皮肤：${SKINS.find(skin => skin.id === requested)?.label ?? requested}。界面会立即重绘。`,
      } as CommandResult
    },
  })
}
