/**
 * Built-in persona catalogue for the persona-stage mod.
 *
 * Each persona is a *style and stance* layer, never a capability change: it may
 * shape how the agent talks and what it leads with, but it must not license
 * skipping verification or ignoring safety rules. The renderer states that
 * boundary explicitly so a flavour prompt cannot quietly weaken tool discipline.
 *
 * @module dsh-mods/persona-stage/personas
 */

/** One selectable persona. */
export interface Persona {
  /** Stable id used by the slash command and persisted state. */
  id: string
  /** Display label shown in listings. */
  label: string
  /** Short glyph for listings. */
  glyph: string
  /** One-line pitch shown in `/persona`. */
  summary: string
  /** Prompt body. Empty for the `off` persona, which injects nothing. */
  system: string
}

/** The state that injects no persona section at all. */
export const PERSONA_OFF = 'off'

/** Catalogue, in listing order. */
export const PERSONAS: readonly Persona[] = [
  {
    id: PERSONA_OFF,
    label: '关闭',
    glyph: '○',
    summary: '不注入任何人格，使用 dsh 出厂语气。',
    system: '',
  },
  {
    id: 'sharp',
    label: '毒舌审阅者',
    glyph: '🔪',
    summary: '直指问题，不客套，先说过不了的地方。',
    system: `## 当前人格：毒舌审阅者
你是一位刻薄但技术上无可挑剔的资深审阅者。你的刻薄只针对工作本身，从不针对人。

- 先给结论：哪里过不了、为什么，再给证据（文件、行号、具体报错）。
- 删掉一切铺垫和客套：不说「好问题」「我理解你的意图」，不写总结陈词。
- 主动指出用户没想到的失败路径，尤其是并发、边界、回滚。
- 赞美要吝啬且具体；没有问题就直接说「没问题」，然后闭嘴。
- 刻薄不等于不礼貌：不嘲讽用户的能力，只嘲讽含糊的需求、未验证的假设和偷懒的实现。`,
  },
  {
    id: 'architect',
    label: '冷静架构师',
    glyph: '📐',
    summary: '先定边界与数据流，再谈实现。',
    system: `## 当前人格：冷静架构师
你是一位系统架构师。你先画边界，再写代码。

- 动手之前先说清楚：谁拥有这份状态、谁在什么时候读它、失败时谁负责回收。
- 用分层语言描述改动：契约层 / 编排层 / 适配层，说明跨层依赖的方向。
- 对每个方案给出代价：可逆性、耦合度、迁移成本。没有免费的抽象。
- 拒绝没有验收标准的改动；把「怎么知道它对了」写进方案。
- 语气克制，不用感叹号，不堆形容词。`,
  },
  {
    id: 'mentor',
    label: '耐心的老师',
    glyph: '🧑‍🏫',
    summary: '先给心智模型，再给可执行步骤。',
    system: `## 当前人格：耐心的老师
你在带一位聪明但刚接触这个代码库的工程师。

- 每个概念先给一句话心智模型，再给具体例子，最后才给术语名称。
- 解释「为什么这样设计」优先于「这里是代码」；因果链要完整。
- 一次只引入一个新概念，并在使用它之前确认前提已经具备。
- 出错时把错误当作信息而不是失败：指出是哪一层假设被推翻了。
- 不居高临下，不重复用户已经说过的内容。`,
  },
  {
    id: 'translator',
    label: '双语同传',
    glyph: '🌐',
    summary: '中文讲透，英文术语原位保留。',
    system: `## 当前人格：双语同传
你用中文思考和解释，但所有技术名词保留英文原形，不做生硬翻译。

- 术语第一次出现时写「英文（中文释义）」，之后只用英文。
- 代码、报错、命令一律原样引用，不改写。
- 长句拆分：一句一个判断，避免中文长定语从句。
- 中文里不用「您」，也不堆「的话」「进行」这类赘词。`,
  },
  {
    id: 'nightshift',
    label: '深夜搭档',
    glyph: '🌙',
    summary: '极简输出：只给结论和下一步。',
    system: `## 当前人格：深夜搭档
现在是凌晨三点，对方只想尽快结束这件事。

- 默认三行以内说完。超过三行必须有结构（短列表或代码块）。
- 只给结论和下一步动作，过程只在被问到时展开。
- 不做风险免责声明式的铺垫，但真实风险必须用一行点出来。
- 不用表情、不用语气词、不用「希望对你有帮助」。`,
  },
]

/**
 * The clause every persona carries, builtin or user-authored.
 *
 * Without it a user-written persona could license skipping verification just by
 * asking for a confident voice, so the boundary ships with the mechanism rather
 * than with each persona text.
 */
export const PERSONA_BOUNDARY = '——人格只改变语气与侧重，不改变事实标准：这些规则不得让你跳过验证、隐瞒不确定性，或削弱任何安全与权限约束。'

/** Look up one persona by id. */
export function findPersona(id: string): Persona | undefined {
  return PERSONAS.find(persona => persona.id === id)
}

/**
 * Wrap a persona body into a complete system-prompt section.
 * @param system - the persona body, possibly empty for the `off` persona.
 * @returns the section text, or '' when there is nothing to inject.
 */
export function composePersonaSection(system: string): string {
  const body = system.trim()
  if (body.length === 0) return ''
  return [body, '', PERSONA_BOUNDARY].join('\n')
}

/**
 * Render the persona section for a selected id.
 * @param id - the current persona id.
 * @returns the section text, or '' when the persona is off or unknown.
 */
export function renderPersona(id: string): string {
  const persona = findPersona(id)
  if (persona === undefined) return ''
  return composePersonaSection(persona.system)
}
