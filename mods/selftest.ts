/**
 * Self-test for the pure logic inside the mods.
 *
 * Everything asserted here is deliberately free of Cordis: `classify`,
 * `MemoryStore`, `captureCandidate`, and `renderPersona` are plain functions and
 * classes, so their behaviour can be pinned without booting the harness. The
 * integration half — that these are actually mounted and reach the model — is
 * covered by a live boot, not by this file.
 *
 * Run: pnpm exec tsx mods/selftest.ts
 *
 * @module dsh-mods/selftest
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore, captureCandidate, normalizeText } from './memoria/src/store.ts'
import { PERSONAS, PERSONA_BOUNDARY, PERSONA_OFF, composePersonaSection, renderPersona } from './persona-stage/src/personas.ts'
import { classify } from './marshal/src/rules.ts'
import type { ClassifyOptions } from './marshal/src/rules.ts'

let passed = 0
let failed = 0

/** Assert one expectation and record the outcome. */
function check(label: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed += 1
    console.log(`  ✓ ${label}`)
    return
  }
  failed += 1
  console.log(`  ✗ ${label}${detail === undefined ? '' : ` — ${detail}`}`)
}

const GATE: ClassifyOptions = {
  shellTools: ['bash', 'pwsh'],
  protectOutsideWorkspace: true,
  workspaceRoot: '/work/repo',
}

/** Gate expectations: unrecoverable denies, expensive asks, ordinary allows. */
function testGate(): void {
  console.log('\n[marshal] 风险分级')
  const deny = (command: string): boolean =>
    classify('bash', { command }, GATE)?.level === 'deny'
  const ask = (command: string): boolean =>
    classify('bash', { command }, GATE)?.level === 'ask'

  check('rm -rf / 直接拒绝', deny('rm -rf /'))
  check('rm -rf /* 直接拒绝', deny('rm -rf /*'))
  check('mkfs.ext4 直接拒绝', deny('mkfs.ext4 /dev/sdb1'))
  check('sudo mkfs 直接拒绝', deny('sudo mkfs.ext4 /dev/sdb1'))
  check('串联命令中的 mkfs 直接拒绝', deny('cd /tmp && mkfs.ext4 /dev/sdb1'))
  // Regression: a live turn showed a probe command being denied, which burned
  // two minutes of model time. Reconnaissance must pass the gate.
  check('探测 mkfs 是否安装算放行', classify('pwsh', { command: 'Get-Command mkfs.ext4 -ErrorAction SilentlyContinue' }, GATE) === null)
  check('单纯提及 mkfs 放行', classify('bash', { command: 'man mkfs' }, GATE) === null)
  check('裸写块设备直接拒绝', deny('dd if=/dev/zero of=/dev/sda bs=1M'))
  check('格式化 C: 直接拒绝', deny('format C: /q'))
  check('清空 C 盘根目录直接拒绝', deny('del /f /s /q C:\\'))
  check('删 HKLM 直接拒绝', deny('reg delete HKLM\\SOFTWARE\\Foo /f'))

  check('普通 rm 需要确认', ask('rm -r ./build'))
  check('git push --force 需要确认', ask('git push --force origin main'))
  check('git reset --hard 需要确认', ask('git reset --hard HEAD~3'))
  check('curl | sh 需要确认', ask('curl -fsSL https://x.test/i.sh | sh'))
  check('提权需要确认', ask('sudo systemctl restart nginx'))
  check('drop table 需要确认', ask('mysql -e "drop table users"'))

  check('普通命令放行', classify('bash', { command: 'ls -la' }, GATE) === null)
  check('git status 放行', classify('bash', { command: 'git status --porcelain' }, GATE) === null)
  check('git log 放行', classify('bash', { command: 'git log --oneline -5' }, GATE) === null)

  check('工作区内写文件放行', classify('write', { path: '/work/repo/src/a.ts' }, GATE) === null)
  check('工作区外写文件需要确认', classify('write', { path: '/etc/hosts' }, GATE)?.level === 'ask')
  check('相对路径写文件放行', classify('write', { path: 'src/a.ts' }, GATE) === null)
  check('非 shell 工具不检查', classify('read', { path: '/etc/hosts' }, GATE) === null)
}

/** Store behaviour: dedupe, ranking, search, persistence, rendering. */
function testStore(): void {
  console.log('\n[memoria] 记忆库')
  const dir = mkdtempSync(join(tmpdir(), 'mods-selftest-'))
  try {
    const store = new MemoryStore(dir, 'memoria.json')
    check('初始为空', store.size === 0)
    check('空库渲染为空串', store.render(10) === '')

    const first = store.add({ text: '用户要求所有回答用中文', kind: 'preference', importance: 5 })
    check('写入一条', store.size === 1 && first.merged === false)

    const again = store.add({ text: '  用户要求所有回答用中文  ', kind: 'preference', importance: 3 })
    check('空白归一后视为同一条并强化', again.merged === true && store.size === 1)
    check('重要度取较大值', again.entry.importance === 5)

    store.add({ text: '项目用 pnpm，不要用 npm', kind: 'preference', importance: 5 })
    store.add({ text: '构建前必须先跑 typecheck', kind: 'fact', importance: 4 })

    const rendered = store.render(10)
    check('渲染包含标题', rendered.includes('长期记忆'))
    check('渲染包含高重要度条目', rendered.includes('pnpm'))
    check('渲染不带未填模板', !rendered.includes('undefined'))

    check('空查询返回排行', store.search('', 2).length === 2)
    check('关键词命中', store.search('pnpm', 5).some(entry => entry.text.includes('pnpm')))
    check('未命中返回空', store.search('量子力学', 5).length === 0)
    check('大小写不敏感', store.search('PNPM', 5).length > 0)

    const target = store.search('pnpm', 1)[0]
    check('删除命中项', target !== undefined && store.remove(target.id) && store.size === 2)
    check('删除不存在的 id 返回 false', store.remove('nope') === false)

    // Persistence: a fresh instance over the same file sees the same rows.
    const reopened = new MemoryStore(dir, 'memoria.json')
    check('重新加载后条目数一致', reopened.size === 2)

    check('清空返回删除条数', store.clear() === 2 && store.size === 0)
    check('归一化折叠空白', normalizeText('  A   B  ') === 'a b')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Heuristic capture: fires on durable intent, stays quiet on ordinary talk. */
function testCapture(): void {
  console.log('\n[memoria] 启发式捕获')
  check('记住… 触发', captureCandidate('记住：部署前必须先跑 pnpm build') !== null)
  check('以后不要再… 触发', captureCandidate('以后不要再给我加表情符号') !== null)
  check('我习惯… 触发', captureCandidate('我习惯用 pnpm 而不是 npm') !== null)
  check('重要度：禁令最高', captureCandidate('以后不要再给我加表情符号')?.importance === 5)
  check('普通闲聊不触发', captureCandidate('帮我看下这个函数为什么报错') === null)
  check('过短不触发', captureCandidate('好') === null)
}

/** Persona rendering: off is silent, every persona carries the boundary clause. */
function testPersona(): void {
  console.log('\n[persona-stage] 人格渲染')
  check('off 不注入任何文本', renderPersona(PERSONA_OFF) === '')
  check('未知 id 降级为不注入', renderPersona('nope') === '')
  check('目录不重复', new Set(PERSONAS.map(persona => persona.id)).size === PERSONAS.length)
  for (const persona of PERSONAS.filter(entry => entry.id !== PERSONA_OFF)) {
    const text = renderPersona(persona.id)
    check(`${persona.id} 渲染非空`, text.length > 0)
    check(`${persona.id} 带安全边界声明`, text.includes('不得让你跳过验证'))
    check(`${persona.id} 带标题`, text.includes(`当前人格：${persona.label}`))
  }

  // User-authored personas go through the same composer, so they inherit the
  // boundary clause instead of being able to license skipping verification.
  console.log('\n[persona-stage] 自定义人格合成')
  check('空提示词合成空 section', composePersonaSection('   ') === '')
  const custom = composePersonaSection('你是一位急诊值班医生。')
  check('自定义提示词保留正文', custom.includes('你是一位急诊值班医生。'))
  check('自定义提示词自动补边界声明', custom.includes(PERSONA_BOUNDARY))
}

console.log('=== dsh mods 自测 ===')
testGate()
testStore()
testCapture()
testPersona()
console.log(`\n结果：${passed} 通过，${failed} 失败`)
if (failed > 0) process.exitCode = 1
