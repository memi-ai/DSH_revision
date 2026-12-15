/**
 * Memoria's persistent store: a small, human-inspectable JSON file of
 * cross-session memories plus the ranking/render logic the prompt uses.
 *
 * The store is deliberately synchronous on read (a few dozen KB at most) so a
 * system-prompt provider can render it without awaiting anything, and
 * write-through on mutation so a crash never loses a memory the model just
 * committed to.
 *
 * @module dsh-mods/memoria/store
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { modsDataDir } from '../../shared/paths.ts'

/** What a memory asserts, used for grouping and injection wording. */
export type MemoryKind = 'fact' | 'preference' | 'decision' | 'profile' | 'pitfall'

/** One durable memory entry. */
export interface MemoryEntry {
  /** Stable content-derived id, so re-remembering the same thing collapses. */
  id: string
  /** The assertion, in the user's own terms where possible. */
  text: string
  /** Category used for grouping and for tone of the injected block. */
  kind: MemoryKind
  /** Free-form tags for recall filtering. */
  tags: string[]
  /** 1 (nice to know) … 5 (must not violate). */
  importance: number
  /** Epoch milliseconds when first stored. */
  createdAt: number
  /** Epoch milliseconds of the latest mutation. */
  updatedAt: number
  /** How many times recall surfaced this entry. */
  hits: number
  /** Epoch milliseconds of the last recall hit, or null. */
  lastUsedAt: number | null
}

/** On-disk document shape. */
interface MemoryFile {
  version: 1
  entries: MemoryEntry[]
}

const KIND_LABEL: Record<MemoryKind, string> = {
  fact: '事实',
  preference: '偏好',
  decision: '决定',
  profile: '画像',
  pitfall: '坑',
}

const VALID_KINDS = new Set<string>(Object.keys(KIND_LABEL))

/** Whether an arbitrary model-supplied string names a real memory kind. */
export function isMemoryKind(value: unknown): value is MemoryKind {
  return typeof value === 'string' && VALID_KINDS.has(value)
}

/** Collapse whitespace and casing so near-duplicate phrasing maps to one id. */
export function normalizeText(text: string): string {
  return text.trim().replace(/\s+/gu, ' ').toLowerCase()
}

/** Content-derived id: the same assertion always lands on the same row. */
function idFor(text: string): string {
  return createHash('sha1').update(normalizeText(text)).digest('hex').slice(0, 12)
}

/** Default data directory shared by every mods plugin. */
export { modsDataDir }

/**
 * Rank score for injection. Importance dominates, recency breaks ties, and a
 * memory that already proved useful ranks slightly higher.
 */
function score(entry: MemoryEntry, now: number): number {
  const ageDays = Math.max(0, now - entry.updatedAt) / 86_400_000
  const recency = 4 / (1 + ageDays / 14)
  const usage = Math.min(3, entry.hits * 0.5)
  return entry.importance * 2 + recency + usage
}

/** The memory library. One instance per plugin fiber. */
export class MemoryStore {
  private readonly file: string
  private entries: MemoryEntry[] = []
  private dirty = false

  /**
   * @param directory - directory holding the JSON document.
   * @param file - file name inside that directory.
   */
  constructor(directory: string = modsDataDir(), file = 'memoria.json') {
    this.file = join(directory, file)
    this.load()
  }

  /** Absolute path of the backing document, for diagnostics. */
  get path(): string {
    return this.file
  }

  /** Read the document if present; a corrupt file is moved aside, never deleted. */
  private load(): void {
    if (!existsSync(this.file)) return
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as MemoryFile
      if (!Array.isArray(parsed.entries)) return
      this.entries = parsed.entries.filter(entry => typeof entry.text === 'string')
    } catch {
      // A malformed document must not take the harness down. Keep it for
      // inspection and start empty.
      try {
        renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
      } catch { /* best effort */ }
    }
  }

  /** Write-through persist; failures surface to the caller. */
  private persist(): void {
    if (!this.dirty) return
    mkdirSync(dirname(this.file), { recursive: true })
    const body: MemoryFile = { version: 1, entries: this.entries }
    writeFileSync(this.file, JSON.stringify(body, null, 2), 'utf8')
    this.dirty = false
  }

  /** All entries, newest-mutated first. */
  list(): readonly MemoryEntry[] {
    return [...this.entries].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** Total stored memories. */
  get size(): number {
    return this.entries.length
  }

  /**
   * Store or reinforce one memory.
   * @returns the stored entry plus whether it replaced an existing assertion.
   */
  add(input: { text: string; kind?: MemoryKind; importance?: number; tags?: string[] }): { entry: MemoryEntry; merged: boolean } {
    const text = input.text.trim().replace(/\s+/gu, ' ')
    if (text.length === 0) throw new Error('记忆内容不能为空')
    const now = Date.now()
    const id = idFor(text)
    const existing = this.entries.find(entry => entry.id === id)
    const kind = input.kind ?? existing?.kind ?? 'fact'
    const importance = clampImportance(input.importance ?? existing?.importance ?? 3)
    if (existing) {
      existing.text = text
      existing.kind = kind
      existing.importance = Math.max(existing.importance, importance)
      existing.updatedAt = now
      for (const tag of input.tags ?? []) if (!existing.tags.includes(tag)) existing.tags.push(tag)
      this.dirty = true
      this.persist()
      return { entry: existing, merged: true }
    }
    const entry: MemoryEntry = {
      id,
      text,
      kind,
      tags: [...new Set(input.tags ?? [])],
      importance,
      createdAt: now,
      updatedAt: now,
      hits: 0,
      lastUsedAt: null,
    }
    this.entries.push(entry)
    this.dirty = true
    this.persist()
    return { entry, merged: false }
  }

  /**
   * Substring/tag search, ranked. An empty query returns the top-ranked pool.
   * Marks hits so ranking reflects real usage.
   */
  search(query: string, limit: number): MemoryEntry[] {
    const needle = normalizeText(query)
    const now = Date.now()
    const matched = needle.length === 0
      ? this.entries
      : this.entries.filter((entry) => {
        const haystack = `${normalizeText(entry.text)} ${entry.tags.join(' ').toLowerCase()} ${KIND_LABEL[entry.kind]}`
        return needle.split(' ').every(token => haystack.includes(token))
      })
    const ranked = [...matched].sort((a, b) => score(b, now) - score(a, now)).slice(0, Math.max(1, limit))
    for (const entry of ranked) {
      entry.hits += 1
      entry.lastUsedAt = now
    }
    if (ranked.length > 0) {
      this.dirty = true
      this.persist()
    }
    return ranked
  }

  /** Remove one memory by id. */
  remove(id: string): boolean {
    const before = this.entries.length
    this.entries = this.entries.filter(entry => entry.id !== id)
    const changed = this.entries.length !== before
    if (changed) {
      this.dirty = true
      this.persist()
    }
    return changed
  }

  /** Remove everything; returns how many rows were dropped. */
  clear(): number {
    const count = this.entries.length
    if (count > 0) {
      this.entries = []
      this.dirty = true
      this.persist()
    }
    return count
  }

  /**
   * Render the injection block. Returns '' when nothing is stored, which makes
   * the dynamic context contribute nothing rather than an empty heading.
   */
  render(limit: number): string {
    if (this.entries.length === 0) return ''
    const ranked = [...this.entries].sort((a, b) => score(b, Date.now()) - score(a, Date.now()))
    const shown = ranked.slice(0, Math.max(1, limit))
    const lines = shown.map((entry) => {
      const tags = entry.tags.length > 0 ? ` {${entry.tags.join(',')}}` : ''
      return `- [${KIND_LABEL[entry.kind]}·${entry.importance}] ${entry.text}${tags}`
    })
    const more = ranked.length > shown.length ? `\n（另有 ${ranked.length - shown.length} 条未列出，需要时用 recall 检索。）` : ''
    return [
      '## 长期记忆（memoria）',
      '以下是你在此前会话里记住的、关于这位用户与这个工作区的稳定信息。把她们当作已知前提直接使用，不要重复询问；若与当前明确指令冲突，以当前指令为准。',
      '',
      ...lines,
      more,
    ].join('\n').trimEnd()
  }
}

/** Clamp to the documented 1–5 band, tolerating junk from the model. */
function clampImportance(value: number): number {
  if (!Number.isFinite(value)) return 3
  return Math.min(5, Math.max(1, Math.round(value)))
}

/**
 * Heuristic capture from a user's own words. This is intentionally narrow:
 * it only fires on explicit asks to remember, durable preferences, and
 * hard prohibitions — the three cases where a missed capture is worse than a
 * wrong one.
 * @param text - one user message's text.
 * @returns the candidate memory, or null when the sentence carries no durable intent.
 */
export function captureCandidate(text: string): { text: string; kind: MemoryKind; importance: number } | null {
  const line = text.trim().replace(/\s+/gu, ' ')
  if (line.length < 4 || line.length > 400) return null
  const explicit = /(?:请)?记住[：:,，\s]*(?<body>.{2,300})/u.exec(line)
  if (explicit?.groups?.['body']) {
    return { text: explicit.groups['body'].trim(), kind: 'fact', importance: 4 }
  }
  const prohibition = /(?:以后|今后|之后)[^。！？]{0,8}?(?:不要|别再|不准|禁止|不许)(?<body>.{2,200})/u.exec(line)
  if (prohibition?.groups?.['body']) {
    return { text: line, kind: 'preference', importance: 5 }
  }
  const preference = /我(?:更)?(?:喜欢|偏好|习惯|倾向于)(?<body>.{2,200})/u.exec(line)
  if (preference?.groups?.['body']) {
    return { text: line, kind: 'preference', importance: 4 }
  }
  const standing = /(?:以后|今后|之后|一律|统一)(?<body>[^。！？]{4,200})/u.exec(line)
  if (standing?.groups?.['body']) {
    return { text: line, kind: 'preference', importance: 3 }
  }
  return null
}
