/**
 * Seed DS-Bot's bot roster from the persona catalogue.
 *
 * DS-Bot stores each bot as a plain object in `~/.dsh/bot/state.json`:
 * `{ id, name, role, color, avatar, instructions, kickoff }`. `instructions` is
 * the bot's standing prompt, which is exactly what a persona is — so the
 * persona market needs no API to become a bot team, only a careful merge into
 * that document.
 *
 * Safety rules this script follows, because it writes another product's state:
 *   - refuses to run while DS-Bot holds `state.lock` (a running app would
 *     overwrite the merge on its next save, or read a half-written file);
 *   - copies `state.json` to a timestamped backup before writing;
 *   - only adds bots whose name is not already present, never edits or removes;
 *   - `--dry-run` prints the plan and writes nothing.
 *
 * Run: pnpm exec tsx mods/dsbot/seed.ts [--dry-run]
 *
 * @module dsh-mods/dsbot/seed
 */

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { PERSONAS, PERSONA_OFF } from '../persona-stage/src/personas.ts'

/** One bot as DS-Bot persists it (only the fields this seed sets are typed). */
interface BotRecord {
  id: string
  name: string
  role: string
  color: string
  avatar: { shape: string }
  instructions: string
  createdAt: number
  createdBy: null
  capabilities: string[]
  packs: string[]
  kickoff: { text: string; from: null }
}

/** The subset of DS-Bot's state document this script reads and writes. */
interface BotState {
  version: number
  mainBotIds: string[]
  bots: Record<string, BotRecord>
  revision?: number
  [key: string]: unknown
}

/** Resolve DS-Bot's home, honouring the same override the app does. */
function dsBotHome(): string {
  return process.env['DS_BOT_HOME'] ?? join(homedir(), '.dsh', 'bot')
}

/**
 * Whether the owning app is genuinely running.
 *
 * A hard-killed app leaves `state.lock` behind, so mere existence proves
 * nothing. The lock records its owner pid; the app is live only if that pid
 * still exists. `process.kill(pid, 0)` sends no signal — it only asks the OS
 * whether the process is there.
 * @param dir - DS-Bot data directory.
 * @returns `'live'`, `'stale'`, or `'absent'`.
 */
function lockState(dir: string): 'live' | 'stale' | 'absent' {
  const path = join(dir, 'state.lock')
  if (!existsSync(path)) return 'absent'
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown }
    const pid = typeof parsed.pid === 'number' ? parsed.pid : undefined
    if (pid === undefined) return 'live'
    process.kill(pid, 0)
    return 'live'
  } catch (error) {
    // ESRCH: no such process. EPERM would mean it exists but belongs to
    // someone else, which still counts as live for our purposes.
    const code = (error as { code?: string }).code
    return code === 'ESRCH' ? 'stale' : 'live'
  }
}

/**
 * Build the bot record for one persona.
 * @param persona - catalogue entry to project.
 * @param now - creation timestamp shared by the batch.
 * @returns the record to insert into `bots`.
 */
function botForPersona(persona: (typeof PERSONAS)[number], now: number): BotRecord {
  return {
    // Namespaced so a later run recognises its own bots and never duplicates.
    id: `mods-persona-${persona.id}`,
    name: `${persona.glyph} ${persona.label}`,
    role: persona.summary,
    color: 'deepseek',
    avatar: { shape: 'whale' },
    instructions: [
      persona.system,
      '',
      '——你的人格只改变语气与侧重，不改变事实标准：不得跳过验证、隐瞒不确定性，或削弱任何安全与权限约束。',
    ].join('\n'),
    createdAt: now,
    createdBy: null,
    capabilities: [],
    packs: [],
    kickoff: {
      text: `用一句话向主人报到，说明你是什么角色、擅长什么。保持你的人格，不要自我介绍成通用助手。用简体中文。`,
      from: null,
    },
  }
}

const dryRun = process.argv.includes('--dry-run')
const dir = dsBotHome()
const statePath = join(dir, 'state.json')
const lock = lockState(dir)

console.log(`DS-Bot 数据目录：${dir}`)

if (!existsSync(statePath)) {
  console.log('未找到 state.json —— 先启动一次 DS-Bot，让它建立初始状态，再运行本脚本。')
  process.exitCode = 1
} else if (lock === 'live') {
  console.log('DS-Bot 正在运行（state.lock 的持有进程仍存活）。')
  console.log('请先停掉 DS-Bot（Web 或桌面端）再运行，否则它会用内存里的旧状态覆盖这次合并。')
  process.exitCode = 1
} else {
  if (lock === 'stale') console.log('注意：state.lock 为上次强杀留下的残锁（持有进程已不存在），按未运行处理。')
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as BotState
  const existingNames = new Set(Object.values(state.bots).map(bot => bot.name))
  const pending: BotRecord[] = []
  for (const persona of PERSONAS) {
    if (persona.id === PERSONA_OFF || persona.system.length === 0) continue
    const bot = botForPersona(persona, Date.now())
    if (existingNames.has(bot.name) || state.bots[bot.id] !== undefined) {
      console.log(`跳过 ${bot.name}（已存在）`)
      continue
    }
    pending.push(bot)
  }

  if (pending.length === 0) {
    console.log('没有需要新增的机器人。')
  } else {
    console.log(`将新增 ${pending.length} 个机器人：`)
    for (const bot of pending) console.log(`  + ${bot.name} — ${bot.role}`)

    if (dryRun) {
      console.log('\n--dry-run：未写入任何文件。')
    } else {
      const backup = `${statePath}.bak-${new Date().toISOString().replaceAll(':', '-')}`
      copyFileSync(statePath, backup)
      console.log(`\n已备份：${backup}`)

      for (const bot of pending) state.bots[bot.id] = bot
      state.revision = (state.revision ?? 0) + 1
      writeFileSync(statePath, JSON.stringify(state), 'utf8')
      console.log(`已写入 ${statePath}（机器人总数 ${Object.keys(state.bots).length}）`)
      console.log('重启 DS-Bot 即可在机器人列表里看到它们。')
    }
  }
}
