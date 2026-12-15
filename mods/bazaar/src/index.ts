/**
 * Bazaar — a plugin market backed by the real GitHub ecosystem.
 *
 * The `dsh-plugin` topic is where this harness's third-party plugins actually
 * live, so the market indexes that topic instead of shipping a hand-written
 * catalogue that would be stale within a week. Results are cached on disk with a
 * fetch timestamp, which means search keeps working offline and the tools never
 * stall a turn on a slow network.
 *
 * Search is deliberately local against the cache: a model mid-task should not be
 * spending a turn on a GitHub API round trip, and unauthenticated search is rate
 * limited to ten requests a minute. `market_refresh` is the explicit, human-paced
 * way to update the index.
 *
 * @module dsh-mods/bazaar
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands/types'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { modsDataDir } from '../../shared/paths.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-bazaar'

/** Services this plugin requires. */
export const inject = ['tools']

/** Plugin configuration. */
export interface Config {
  /** GitHub topic to index. */
  topic: string
  /** How many repositories to index per refresh. */
  pageSize: number
  /** Hours after which a cached index is considered stale. */
  staleHours: number
  /** Directory holding the cached index. */
  dataDir?: string
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  topic: z.string().default('dsh-plugin'),
  pageSize: z.number().default(50),
  staleHours: z.number().default(6),
  dataDir: z.string(),
})

/** One indexed repository. */
export interface MarketItem {
  /** `owner/name`. */
  repo: string
  /** Star count at index time. */
  stars: number
  /** Repository description, when present. */
  description: string
  /** Canonical HTML URL. */
  url: string
  /** Topics carried by the repository. */
  topics: string[]
  /** ISO timestamp of the last push. */
  pushedAt: string
}

/** Cached index document. */
interface MarketIndex {
  version: 1
  /** ISO timestamp of the successful refresh. */
  fetchedAt: string
  /** Topic the index was built from. */
  topic: string
  /** Total repositories GitHub reported for the topic. */
  total: number
  /** Indexed repositories, star-descending. */
  items: MarketItem[]
}

/** Shape of the subset of the GitHub search response this mod reads. */
interface GithubSearchResponse {
  total_count?: number
  items?: Array<{
    full_name?: string
    stargazers_count?: number
    description?: string | null
    html_url?: string
    topics?: string[]
    pushed_at?: string
  }>
}

/** Read the cached index, or null when absent/unreadable. */
function readIndex(file: string): MarketIndex | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as MarketIndex
    return Array.isArray(parsed.items) ? parsed : null
  } catch {
    return null
  }
}

/** Persist the index, tolerating an unwritable directory. */
function writeIndex(file: string, index: MarketIndex): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(index, null, 2), 'utf8')
  } catch { /* cache is an optimisation; search still works from memory */ }
}

/** Hours since an ISO timestamp. */
function ageHours(iso: string, now: number): number {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return Number.POSITIVE_INFINITY
  return (now - at) / 3_600_000
}

/**
 * Fetch the topic index from the GitHub search API.
 * @param topic - topic name to query.
 * @param pageSize - repositories to request (GitHub caps at 100).
 * @param token - optional token; without one the search rate limit is low.
 * @returns the fresh index.
 * @throws when GitHub answers with a non-2xx status.
 */
async function fetchIndex(topic: string, pageSize: number, token: string | undefined): Promise<MarketIndex> {
  const query = new URLSearchParams({
    q: `topic:${topic}`,
    sort: 'stars',
    order: 'desc',
    per_page: String(Math.min(100, Math.max(1, pageSize))),
  })
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'dsh-mods-bazaar',
    'x-github-api-version': '2022-11-28',
  }
  if (token !== undefined && token.length > 0) headers['authorization'] = `Bearer ${token}`

  const response = await fetch(`https://api.github.com/search/repositories?${query.toString()}`, { headers })
  if (!response.ok) {
    throw new Error(`GitHub 返回 ${response.status} ${response.statusText}（未认证搜索限流为 10 次/分钟）`)
  }
  const body = await response.json() as GithubSearchResponse
  const items: MarketItem[] = (body.items ?? []).flatMap((item) => {
    if (typeof item.full_name !== 'string' || typeof item.html_url !== 'string') return []
    return [{
      repo: item.full_name,
      stars: typeof item.stargazers_count === 'number' ? item.stargazers_count : 0,
      description: item.description ?? '',
      url: item.html_url,
      topics: Array.isArray(item.topics) ? item.topics : [],
      pushedAt: item.pushed_at ?? '',
    }]
  })
  return {
    version: 1,
    fetchedAt: new Date().toISOString(),
    topic,
    total: typeof body.total_count === 'number' ? body.total_count : items.length,
    items,
  }
}

/** Render one item for a tool result. */
function formatItem(item: MarketItem): string {
  const stars = item.stars >= 1000 ? `${(item.stars / 1000).toFixed(1)}k` : String(item.stars)
  const description = item.description.length > 0 ? ` — ${item.description}` : ''
  return `★${stars.padStart(5)}  ${item.repo}${description}\n         ${item.url}`
}

/**
 * Mount the bazaar in the calling context.
 * @param ctx - context owning the tools and command.
 * @param config - topic, page size, staleness window, and cache location.
 */
export function apply(ctx: Context, config: Config): void {
  const file = join(config.dataDir ?? modsDataDir(), 'bazaar', 'index.json')
  let cached = readIndex(file)

  /** Refresh from GitHub and update the in-memory cache. */
  const refresh = async (): Promise<MarketIndex> => {
    const token = process.env['GITHUB_TOKEN'] ?? process.env['GH_TOKEN']
    const index = await fetchIndex(config.topic, config.pageSize, token)
    writeIndex(file, index)
    cached = index
    return index
  }

  /** Search the cache, refreshing first when it is missing or stale. */
  const search = async (query: string, limit: number): Promise<{ index: MarketIndex; hits: MarketItem[] }> => {
    const stale = cached === null || ageHours(cached.fetchedAt, Date.now()) > config.staleHours
    if (stale) {
      try {
        await refresh()
      } catch (error) {
        if (cached === null) throw error
        // Serve the stale cache rather than failing the turn.
      }
    }
    const index = cached as MarketIndex
    const needle = query.trim().toLowerCase()
    const hits = index.items
      .filter(item => needle.length === 0
        || item.repo.toLowerCase().includes(needle)
        || item.description.toLowerCase().includes(needle)
        || item.topics.some(topic => topic.toLowerCase().includes(needle)))
      .slice(0, Math.max(1, limit))
    return { index, hits }
  }

  ctx.tools.register(defineTool({
    name: 'market_search',
    description: `Search the third-party plugin market (GitHub topic \`${config.topic}\`) by repository name, description, or topic. Uses a local cache and refreshes it when stale.`,
    parameters: {
      query: { type: 'string', description: 'Words to match; omit to list the most-starred plugins.' },
      limit: { type: 'number', description: 'Maximum results, defaults to 10.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const limit = Number.isFinite(args.limit) ? Math.min(50, Math.max(1, Math.floor(args.limit as number))) : 10
      const { index, hits } = await search(args.query ?? '', limit)
      const age = Math.round(ageHours(index.fetchedAt, Date.now()))
      if (hits.length === 0) return `没有匹配「${args.query ?? ''}」的插件（索引 ${index.items.length} 条，${age} 小时前更新）。`
      return [
        `插件市场：${hits.length} 条结果（索引 ${index.items.length} 条，GitHub 共 ${index.total} 个 \`${index.topic}\` 仓库，${age} 小时前更新）`,
        '',
        ...hits.map(formatItem),
      ].join('\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'market_refresh',
    description: 'Force a refresh of the plugin market index from GitHub. Costs one search API request.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      try {
        const index = await refresh()
        return `索引已刷新：${index.items.length} 个仓库（GitHub 报告 \`${index.topic}\` 共 ${index.total} 个）。`
      } catch (error) {
        return `刷新失败：${error instanceof Error ? error.message : String(error)}`
      }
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
    definitionId: 'dsh-mods/bazaar' as CommandDefinitionId,
    name: 'market',
    description: '搜索第三方插件市场（GitHub dsh-plugin）',
    input: { hint: '[<关键词>|refresh]', attachments: false },
    handler: async (invocation) => {
      const raw = (invocation.rawInput ?? '').trim()
      if (raw.toLowerCase() === 'refresh') {
        try {
          const index = await refresh()
          return { kind: 'success', text: `索引已刷新：${index.items.length} 个仓库（共 ${index.total} 个）。` } as CommandResult
        } catch (error) {
          return { kind: 'error', text: `刷新失败：${error instanceof Error ? error.message : String(error)}` } as CommandResult
        }
      }
      try {
        const { index, hits } = await search(raw, 10)
        const age = Math.round(ageHours(index.fetchedAt, Date.now()))
        if (hits.length === 0) return { kind: 'success', text: `没有匹配「${raw}」的插件。` } as CommandResult
        return {
          kind: 'success',
          text: [
            `插件市场（索引 ${index.items.length} 条，${age} 小时前更新）：`,
            '',
            ...hits.map(formatItem),
          ].join('\n'),
        } as CommandResult
      } catch (error) {
        return { kind: 'error', text: `查询失败：${error instanceof Error ? error.message : String(error)}` } as CommandResult
      }
    },
  })
}
