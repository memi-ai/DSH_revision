/**
 * Account balance — the one number the harness never showed.
 *
 * DeepSeek exposes it at `GET https://api.deepseek.com/user/balance`, keyed by
 * the same `DEEPSEEK_API_KEY` credential the `llm-deepseek-api-key` provider
 * already uses. This mod reads that credential through the `credentials`
 * service (falling back to the launch environment), calls the endpoint, and
 * publishes one snapshot in two shapes:
 *
 *   - `GET /mods/balance` for the browser half: the on-screen badge and the
 *     settings page. `?fresh=1` skips the 60 s cache when the user clicks refresh.
 *   - the `account_balance` tool for the agent, so "how much is left" is
 *     answered from the same live call instead of a guess.
 *
 * Nothing here touches a first-party package: it is a host plugin loaded from
 * `mods.patch.yml`, and the client half is discovered through the same row.
 *
 * @module dsh-mods/balance
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-balance'

/** Services this plugin expects before `apply` runs. */
export const inject = ['tools']

const BALANCE_URL = 'https://api.deepseek.com/user/balance'
const KEY_REF = 'DEEPSEEK_API_KEY'
const CACHE_MS = 60_000
const TIMEOUT_MS = 8_000

/** One currency pocket as the official endpoint reports it. */
interface BalanceEntry {
  currency: string
  /** Total = granted + topped-up, exactly as the API prints it. */
  total: string
  granted: string
  toppedUp: string
}

/** The single shape both the route and the tool consume. */
interface BalanceSnapshot {
  ok: boolean
  isAvailable: boolean
  balances: BalanceEntry[]
  /** ISO timestamp of the call that produced this snapshot. */
  fetchedAt: string
  /** Present only when `ok` is false: a sentence the UI can show verbatim. */
  message?: string
}

let cached: { at: number; snapshot: BalanceSnapshot } | undefined
let inflight: Promise<BalanceSnapshot> | undefined

function nowIso(): string {
  return new Date().toISOString()
}

/**
 * Resolve the DeepSeek API key without leaking it.
 *
 * The harness stores credentials behind the `credentials` service (a
 * `.credentials.yaml` document); the environment is the fallback for shells
 * that launched dsh with `DEEPSEEK_API_KEY` exported. Both are checked at call
 * time so a key entered in the web Models page takes effect without a restart.
 */
async function resolveApiKey(ctx: Context): Promise<string | undefined> {
  const credentials = (ctx as unknown as {
    get(service: string): unknown
  }).get('credentials') as
    | { resolve(ref: string): Promise<{ value?: string } | undefined> }
    | undefined
  if (credentials !== undefined) {
    try {
      const resolved = await credentials.resolve(KEY_REF)
      if (typeof resolved?.value === 'string' && resolved.value.length > 0) return resolved.value
    } catch {
      // Unreadable store: fall through to the environment rather than fail the request.
    }
  }
  const ambient = process.env[KEY_REF]
  return ambient !== undefined && ambient.length > 0 ? ambient : undefined
}

/** Call the official endpoint once and normalise its answer. */
async function fetchBalance(ctx: Context): Promise<BalanceSnapshot> {
  const fetchedAt = nowIso()
  const key = await resolveApiKey(ctx)
  if (key === undefined) {
    return { ok: false, isAvailable: false, balances: [], fetchedAt, message: '没有配置 DEEPSEEK_API_KEY（设置 → 模型里填 API key，或导出该环境变量）' }
  }

  let response: Response
  try {
    response = await fetch(BALANCE_URL, {
      method: 'GET',
      headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, isAvailable: false, balances: [], fetchedAt, message: `连接 api.deepseek.com 失败：${reason}` }
  }

  if (response.status === 401) {
    return { ok: false, isAvailable: false, balances: [], fetchedAt, message: 'DEEPSEEK_API_KEY 无效或已失效（HTTP 401）' }
  }
  if (!response.ok) {
    return { ok: false, isAvailable: false, balances: [], fetchedAt, message: `DeepSeek 返回 HTTP ${response.status}` }
  }

  let raw: {
    is_available?: boolean
    balance_infos?: Array<{
      currency?: string
      total_balance?: string
      granted_balance?: string
      topped_up_balance?: string
    }>
  }
  try {
    raw = await response.json() as typeof raw
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, isAvailable: false, balances: [], fetchedAt, message: `余额响应不是合法 JSON：${reason}` }
  }

  const balances = (raw.balance_infos ?? []).map(entry => ({
    currency: typeof entry.currency === 'string' && entry.currency.length > 0 ? entry.currency : 'CNY',
    total: typeof entry.total_balance === 'string' ? entry.total_balance : '0',
    granted: typeof entry.granted_balance === 'string' ? entry.granted_balance : '0',
    toppedUp: typeof entry.topped_up_balance === 'string' ? entry.topped_up_balance : '0',
  }))
  if (balances.length === 0) {
    return { ok: false, isAvailable: raw.is_available === true, balances: [], fetchedAt, message: 'DeepSeek 返回了空余额列表' }
  }
  return { ok: true, isAvailable: raw.is_available === true, balances, fetchedAt }
}

/** Cached snapshot; `fresh` bypasses the 60 s window the badge polls inside. */
async function snapshot(ctx: Context, fresh: boolean): Promise<BalanceSnapshot> {
  const now = Date.now()
  if (!fresh && cached !== undefined && now - cached.at < CACHE_MS) return cached.snapshot
  if (inflight !== undefined) return inflight
  inflight = fetchBalance(ctx)
    .then((result) => {
      cached = { at: Date.now(), snapshot: result }
      return result
    })
    .finally(() => { inflight = undefined })
  return inflight
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

/** One folklore-free amount: keep the API's two decimals, add the symbol. */
function money(currency: string, value: string): string {
  const amount = Number(value)
  const shown = Number.isFinite(amount) ? amount.toFixed(2) : value
  if (currency === 'CNY') return `¥${shown}`
  if (currency === 'USD') return `$${shown}`
  return `${currency} ${shown}`
}

export function apply(ctx: Context): void {
  ctx.inject(['webServer'], (scope) => {
    const webServer = (scope as unknown as {
      webServer: {
        register(route: {
          kind: 'exact'
          path: string
          auth: 'required'
          handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
        }): unknown
      }
    }).webServer

    webServer.register({
      kind: 'exact',
      path: '/mods/balance',
      auth: 'required',
      async handler(req, res) {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, message: 'use GET' })
          return
        }
        let fresh = false
        try {
          const url = new URL(req.url ?? '/', 'http://dsh.invalid')
          fresh = url.searchParams.get('fresh') === '1'
        } catch { /* malformed URL: treat as cached read */ }
        const result = await snapshot(ctx, fresh)
        sendJson(res, 200, result)
      },
    })
  })

  ctx.tools.register(defineTool({
    name: 'account_balance',
    description: 'Read the DeepSeek API account balance from the official /user/balance endpoint: total, granted and topped-up amounts per currency, plus whether the account can still make calls. Use when the user asks how much credit is left or whether the balance is enough.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      const result = await snapshot(ctx, true)
      if (!result.ok) return `查余额失败：${result.message ?? '未知错误'}`
      const lines = result.balances.map(entry =>
        `- ${money(entry.currency, entry.total)}（赠送 ${money(entry.currency, entry.granted)} / 充值 ${money(entry.currency, entry.toppedUp)}）`)
      return [
        `DeepSeek 账户${result.isAvailable ? '有余量，可继续调用' : '余额不足，可能已无法调用'}（${result.fetchedAt}）：`,
        ...lines,
      ].join('\n')
    },
  }))
}
