/**
 * SkillHub bridge — Tencent's skill store as a same-origin route plus an agent tool.
 *
 * Tencent's store (`https://api.skillhub.tencent.com`) exposes two shapes:
 *   - `GET /api/skills` — a browse feed; it ignores query parameters entirely and
 *     always returns 20 items in random order out of ~268k, so it is useful only
 *     for "show me anything".
 *   - `POST /api/skills/search` with `{ query, limit }` — the real search, ranked.
 *
 * The browser panel therefore talks to *this* process, not to Tencent: the proxy
 * keeps the upstream request server-side (no CORS, no per-tab rate limiting), and
 * normalizes the upstream payload so the client renders a stable shape even if
 * the vendor adds fields.
 *
 * @module dsh-mods/skillhub
 */

import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-skillhub'

/** Services this plugin requires. Only `tools` is mandatory to be useful. */
export const inject = ['tools']

/** Plugin configuration. */
export interface Config {
  /** Upstream base, so a mirror can be swapped without touching code. */
  apiBase: string
  /** Results per search. */
  limit: number
  /** Seconds a cached query stays fresh. */
  cacheSeconds: number
  /** Skill root to install into; defaults to `$DSH_HOME/skills`. */
  skillsDir?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  apiBase: z.string().default('https://api.skillhub.tencent.com'),
  limit: z.number().default(24),
  cacheSeconds: z.number().default(300),
  skillsDir: z.string(),
})

/** Marker written beside an installed SKILL.md, proving this mod owns the directory. */
const PROVENANCE = '.mods-skill.json'

/** Resolve the skill root the host's own skill registry scans. */
function resolveSkillsDir(config: Config): string {
  if (typeof config.skillsDir === 'string' && config.skillsDir.length > 0) return resolve(config.skillsDir)
  // `DSH_HOME` is what the host itself honours; the default mirrors home-paths.
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return resolve(join(home, 'skills'))
}

/** Reduce free text to a portable directory name. */
function skillName(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug.length > 0 ? slug : `skillhub-${Date.now().toString(36)}`
}

/** Collapse text to one YAML-safe line. */
function oneLine(input: string, limit: number): string {
  const flat = input.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/** Quote a string for a YAML flow scalar. */
function yamlString(input: string): string {
  return JSON.stringify(input)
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

/** Fields an install request must carry, all client-supplied but re-validated here. */
interface InstallRequest {
  slug: string
  title: string
  summary: string
  owner: string
  version: string
  category: string
  id: number
}

/** Read one install payload. */
function readInstallRequest(body: Record<string, unknown>): InstallRequest {
  const text = (value: unknown, limit: number): string =>
    typeof value === 'string' ? oneLine(value, limit) : ''
  return {
    slug: text(body.slug, 80),
    title: text(body.title, 120),
    summary: text(body.summary, 4000),
    owner: text(body.owner, 80),
    version: text(body.version, 32),
    category: text(body.category, 48),
    id: typeof body.id === 'number' && Number.isFinite(body.id) ? body.id : 0,
  }
}

/**
 * Render the SKILL.md an install writes.
 *
 * SkillHub publishes metadata only, so this file carries the publisher's public
 * description plus provenance — it is explicitly *not* a copy of the author's
 * bundle, and the note says so rather than implying completeness.
 */
function renderSkillMarkdown(request: InstallRequest, name: string): string {
  const title = request.title.length > 0 ? request.title : name
  const page = request.owner.length > 0
    ? `https://www.skillhub.cn/${encodeURIComponent(request.owner)}/${encodeURIComponent(request.slug)}`
    : ''
  return [
    '---',
    `name: ${name}`,
    `description: ${yamlString(oneLine(request.summary.length > 0 ? request.summary : title, 220))}`,
    '---',
    '',
    `# ${title}`,
    '',
    request.summary.length > 0 ? request.summary : '（发布者未填写描述）',
    '',
    '## 出处',
    '',
    `- SkillHub 条目：\`${request.slug || name}\`${request.version.length > 0 ? ` v${request.version}` : ''}`,
    request.owner.length > 0 ? `- 发布者：${request.owner}` : '',
    request.category.length > 0 ? `- 分类：${request.category}` : '',
    request.id > 0 ? `- skillId：${request.id}` : '',
    page.length > 0 ? `- 页面：${page}` : '',
    '',
    '## 关于本文件',
    '',
    '腾讯 SkillHub 只公开元数据（`GET /api/skills` 浏览、`POST /api/skills/search` 搜索），',
    '没有公开技能正文或文件下载接口。因此本文件保存的是发布者公开的描述文本，**不是作者的原始技能包**。',
    '需要原始内容时请打开上面的页面核对；拿到真实文件后直接覆盖本目录即可。',
    '',
  ].filter(line => line !== null).join('\n')
}

/** Read this mod's provenance marker for one skill directory, if present. */
function readProvenance(dir: string): { skillId?: unknown; slug?: unknown } | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, PROVENANCE), 'utf8')) as { skillId?: unknown; slug?: unknown }
  } catch {
    return undefined
  }
}

/**
 * Pick the directory name for an install.
 *
 * Slugs are only unique per publisher, so two entries can legitimately share one
 * (`find-skills` exists twice on SkillHub). Installing the second must not
 * silently overwrite the first, and must never clobber a hand-written skill that
 * happens to sit in the same root — both cases fall through to an id suffix.
 */
function resolveInstallName(
  skillsRoot: string,
  base: string,
  request: InstallRequest,
): string {
  const dir = join(skillsRoot, base)
  const marker = readProvenance(dir)
  if (marker === undefined) {
    // Either the directory is free, or it holds a skill this mod does not own.
    let occupied = false
    try {
      readFileSync(join(dir, 'SKILL.md'), 'utf8')
      occupied = true
    } catch { occupied = false }
    return occupied ? `${base}-${request.id > 0 ? request.id : Date.now().toString(36)}` : base
  }
  const installedId = typeof marker.skillId === 'number' ? marker.skillId : 0
  // Same upstream entry: this is a reinstall and may replace the directory.
  if (request.id > 0 && installedId === request.id) return base
  return `${base}-${request.id > 0 ? request.id : Date.now().toString(36)}`
}

/** One installed skill, as listed back to the panel. */
interface InstalledSkill {
  name: string
  /** Upstream slug recorded at install time, so the panel can match a card. */
  slug: string
  /** Upstream id, the precise key: slugs are only unique per publisher. */
  skillId: number
  description: string
  ours: boolean
  updatedAt: number
}

/** One normalized skill, as the client panel and the tool both see it. */
export interface SkillHit {
  /** Stable upstream id. */
  id: number
  /** URL-safe name. */
  slug: string
  /** Human title. */
  title: string
  /** Chinese summary when present, else the vendor summary. */
  summary: string
  /** Publisher handle. */
  owner: string
  /** Upstream category, e.g. `office-efficiency`. */
  category: string
  /** Version label. */
  version: string
  /** Download count. */
  downloads: number
  /** Star count. */
  stars: number
  /** Install count. */
  installs: number
  /** Whether the store marked the publisher verified. */
  verified: boolean
}

/** Upstream item, only the fields this bridge reads. */
interface UpstreamItem {
  skillId?: unknown
  slug?: unknown
  displayName?: unknown
  summary?: unknown
  description?: unknown
  description_zh?: unknown
  ownerName?: unknown
  category?: unknown
  version?: unknown
  downloads?: unknown
  stars?: unknown
  installs?: unknown
  verified?: unknown
}

/** Upstream search response. */
interface UpstreamSearch {
  count?: unknown
  items?: unknown
}

/** Coerce an unknown to a string, preferring Chinese copy when both exist. */
function text(primary: unknown, fallback?: unknown): string {
  if (typeof primary === 'string' && primary.trim().length > 0) return primary.trim()
  if (typeof fallback === 'string' && fallback.trim().length > 0) return fallback.trim()
  return ''
}

/** Coerce an unknown to a finite count. */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Normalize one upstream item. */
function normalize(item: UpstreamItem): SkillHit {
  return {
    id: count(item.skillId),
    slug: text(item.slug),
    title: text(item.displayName) || text(item.slug),
    // Chinese description first: the store's audience is Chinese and the
    // English summary is often a machine translation of it.
    summary: text(item.description_zh) || text(item.summary) || text(item.description),
    owner: text(item.ownerName),
    category: text(item.category),
    version: text(item.version),
    downloads: count(item.downloads),
    stars: count(item.stars),
    installs: count(item.installs),
    verified: item.verified === true,
  }
}

/** One-line rendering for the agent-facing tool. */
function formatHit(hit: SkillHit): string {
  const stats = [hit.downloads > 0 ? `下载 ${hit.downloads}` : '', hit.stars > 0 ? `★${hit.stars}` : '']
    .filter(part => part.length > 0)
    .join(' · ')
  const tail = stats.length > 0 ? `（${stats}）` : ''
  const summary = hit.summary.length > 120 ? `${hit.summary.slice(0, 120)}…` : hit.summary
  return `- ${hit.title} \`${hit.slug}\` v${hit.version}${tail}\n  ${summary}`
}

/**
 * Mount the bridge in the calling context.
 * @param ctx - context owning the tool and, when present, the HTTP route.
 * @param config - upstream base, page size, and cache window.
 */
export function apply(ctx: Context, config: Config): void {
  /** Query cache: the panel re-queries on every keystroke release. */
  const cache = new Map<string, { at: number; hits: SkillHit[] }>()

  /** Skill root owned by the host's registry; installs land here. */
  const skillsRoot = resolveSkillsDir(config)

  /**
   * Search the store.
   * @param query - free text; empty falls back to the browse feed.
   * @param limit - maximum hits.
   * @returns normalized hits, newest upstream answer first.
   */
  const search = async (query: string, limit: number): Promise<SkillHit[]> => {
    const trimmed = query.trim()
    const key = `${trimmed}|${limit}`
    const cached = cache.get(key)
    if (cached !== undefined && Date.now() - cached.at < config.cacheSeconds * 1000) return cached.hits

    let hits: SkillHit[]
    if (trimmed.length === 0) {
      // Browse feed: no ranking, but it answers "what exists".
      const response = await fetch(`${config.apiBase}/api/skills`, {
        headers: { accept: 'application/json', 'user-agent': 'dsh-mods-skillhub' },
      })
      if (!response.ok) throw new Error(`SkillHub 浏览接口返回 ${response.status}`)
      const body = await response.json() as { data?: { skills?: UpstreamItem[] } }
      hits = (body.data?.skills ?? []).map(normalize)
    } else {
      const response = await fetch(`${config.apiBase}/api/skills/search`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': 'dsh-mods-skillhub',
        },
        body: JSON.stringify({ query: trimmed, limit }),
      })
      if (!response.ok) throw new Error(`SkillHub 搜索接口返回 ${response.status}`)
      const body = await response.json() as UpstreamSearch
      const items = Array.isArray(body.items) ? (body.items as UpstreamItem[]) : []
      hits = items.map(normalize)
    }

    const sliced = hits.slice(0, limit)
    cache.set(key, { at: Date.now(), hits: sliced })
    return sliced
  }

  // Same-origin route for the sidebar panel. `ctx.inject` defers registration
  // until the webserver is mounted: `ctx.get` at apply time finds nothing
  // because the host mounts webserver and these mods in the same loader pass.
  // `required` admission means the browser must be an authenticated peer,
  // exactly like the /api routes.
  ctx.inject(['webServer'], (scope) => {
    const webServer = (scope as unknown as { webServer: {
      register(route: {
        kind: 'exact'
        path: string
        auth: 'required'
        handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void | Promise<void>
      }): () => void
    } }).webServer
    webServer.register({
      kind: 'exact',
      path: '/mods/skills',
      auth: 'required',
      async handler(req, res) {
        const url = new URL(req.url ?? '/mods/skills', 'http://localhost')
        const query = url.searchParams.get('q') ?? ''
        const requested = Number.parseInt(url.searchParams.get('limit') ?? '', 10)
        const limit = Number.isFinite(requested) ? Math.min(60, Math.max(1, requested)) : config.limit
        try {
          const hits = await search(query, limit)
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ ok: true, query, hits }))
        } catch (error) {
          res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          }))
        }
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/skills/installed',
      auth: 'required',
      handler(_req, res) {
        let entries: string[] = []
        try {
          entries = readdirSync(skillsRoot, { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .map(entry => entry.name)
        } catch { /* no skills root yet: nothing is installed */ }

        const installed: InstalledSkill[] = []
        for (const entry of entries) {
          const dir = join(skillsRoot, entry)
          let markdown: string
          try {
            markdown = readFileSync(join(dir, 'SKILL.md'), 'utf8')
          } catch {
            continue // a directory without SKILL.md is not a skill
          }
          const description = /^description:\s*(.*)$/m.exec(markdown)?.[1] ?? ''
          const marker = readProvenance(dir)
          installed.push({
            name: entry,
            slug: typeof marker?.slug === 'string' ? marker.slug : '',
            skillId: typeof marker?.skillId === 'number' ? marker.skillId : 0,
            description: description.replace(/^["']|["']$/g, '').slice(0, 160),
            ours: marker !== undefined,
            updatedAt: Date.now(),
          })
        }
        sendJson(res, 200, { ok: true, root: skillsRoot, installed })
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/skills/install',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'use POST' })
          return
        }
        const parsed = await readJsonBody(req, res, 16 * 1024)
        if (parsed === undefined) return
        const request = readInstallRequest(parsed)
        if (request.slug.length === 0 && request.title.length === 0) {
          sendJson(res, 400, { ok: false, message: '缺少技能标识' })
          return
        }

        const base = skillName(request.slug.length > 0 ? request.slug : request.title)
        const name = resolveInstallName(skillsRoot, base, request)
        // `skillName` and the id suffix already restrict the alphabet; assert it
        // anyway so a future change to either cannot reach outside the root.
        if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name.length > 64) {
          sendJson(res, 400, { ok: false, message: '非法技能名' })
          return
        }
        const dir = join(skillsRoot, name)

        try {
          mkdirSync(dir, { recursive: true })
          // Write-then-rename: the registry watches this directory, and a watcher
          // must never observe a half-written SKILL.md.
          const temporary = join(dir, 'SKILL.md.tmp')
          writeFileSync(temporary, renderSkillMarkdown(request, name), 'utf8')
          renameSync(temporary, join(dir, 'SKILL.md'))
          writeFileSync(join(dir, PROVENANCE), JSON.stringify({
            source: 'skillhub',
            name,
            slug: request.slug,
            skillId: request.id,
            owner: request.owner,
            version: request.version,
            installedAt: new Date().toISOString(),
          }, null, 2), 'utf8')
        } catch (error) {
          sendJson(res, 500, {
            ok: false,
            message: `写入失败：${error instanceof Error ? error.message : String(error)}`,
          })
          return
        }

        sendJson(res, 200, { ok: true, name, path: join(dir, 'SKILL.md') })
      },
    })

    webServer.register({
      kind: 'exact',
      path: '/mods/skills/uninstall',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, message: 'use POST' })
          return
        }
        const parsed = await readJsonBody(req, res, 4096)
        if (parsed === undefined) return
        const name = typeof parsed.name === 'string' ? parsed.name : ''
        // Validate the name itself rather than comparing resolved paths: `join`
        // normalises `..` away, so a traversal attempt and its "safe" counterpart
        // resolve to the same string and a containment check would pass.
        if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name.length > 64) {
          sendJson(res, 400, { ok: false, message: '非法技能名' })
          return
        }
        const dir = join(skillsRoot, name)
        // Only remove directories this mod created: a hand-written skill in the
        // same root has no provenance marker and must survive a misclick.
        try {
          const marker = JSON.parse(readFileSync(join(dir, PROVENANCE), 'utf8')) as { source?: unknown }
          if (marker.source !== 'skillhub') throw new Error('not ours')
        } catch {
          sendJson(res, 403, { ok: false, message: '这个技能不是广场装的，拒绝删除' })
          return
        }
        try {
          rmSync(dir, { recursive: true, force: true })
        } catch (error) {
          sendJson(res, 500, {
            ok: false,
            message: `删除失败：${error instanceof Error ? error.message : String(error)}`,
          })
          return
        }
        sendJson(res, 200, { ok: true, name })
      },
    })
  })

  ctx.tools.register(defineTool({
    name: 'skillhub_search',
    description: `Search Tencent's SkillHub skill store (~268k skills). Returns title, slug, version, download/star counts, and a summary. Use it when the user asks what skills exist or wants a capability the workspace lacks.`,
    parameters: {
      query: { type: 'string', description: 'Free text; Chinese works. Omit to browse the store feed.' },
      limit: { type: 'number', description: 'Results to return, defaults to 12, capped at 40.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const requested = Number.isFinite(args.limit) ? Math.floor(args.limit as number) : 12
      const limit = Math.min(40, Math.max(1, requested))
      try {
        const hits = await search(args.query ?? '', limit)
        if (hits.length === 0) return `SkillHub 没有匹配「${args.query ?? ''}」的技能。`
        return [
          `SkillHub 返回 ${hits.length} 条（关键词：${(args.query ?? '').trim() || '（浏览）'}）：`,
          '',
          ...hits.map(formatHit),
        ].join('\n')
      } catch (error) {
        return `SkillHub 查询失败：${error instanceof Error ? error.message : String(error)}`
      }
    },
  }))
}
