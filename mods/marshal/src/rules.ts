/**
 * Risk classification for the marshal mod.
 *
 * This is a *heuristic* gate, not a sandbox: it reads the model's proposed tool
 * arguments and pattern-matches the ones with a known blast radius. It is
 * deliberately narrow — every rule here exists because the operation is either
 * unrecoverable (wiping a volume, force-pushing over history) or reaches outside
 * the workspace. Nothing here tries to be a complete shell parser; a sandbox is
 * the right tool for that, and `dsh` ships one.
 *
 * @module dsh-mods/marshal/rules
 */

/** How the gate should treat a matched call. */
export type RiskLevel = 'deny' | 'ask'

/** One matched rule. */
export interface RiskHit {
  /** The policy this call tripped. */
  rule: string
  /** The treatment the rule asks for. */
  level: RiskLevel
  /** Model-facing reason, in the language the harness uses for tool errors. */
  reason: string
  /** Short human-facing label, localized for the approval surface. */
  label: { en: string; zh: string }
}

/** One rule: a pattern, the level it asks for, and why. */
interface Rule {
  id: string
  pattern: RegExp
  level: RiskLevel
  reason: string
  label: { en: string; zh: string }
}

/**
 * Unrecoverable or history-destroying operations. Denied outright unless the
 * deployment lowers the whole gate to `warn`.
 */
const DENY_RULES: readonly Rule[] = [
  {
    id: 'rm-root',
    pattern: /\brm\s+(?:-[A-Za-z]+\s+)*(?:-[A-Za-z]*[rR][A-Za-z]*[fF]|-[A-Za-z]*[fF][A-Za-z]*[rR])\s+\/(?:\s|$|\*)/u,
    level: 'deny',
    reason: '递归删除根目录不可恢复，已由安全官拦截。',
    label: { en: 'Recursive delete of /', zh: '递归删除根目录' },
  },
  {
    id: 'fork-bomb',
    pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/u,
    level: 'deny',
    reason: 'fork 炸弹会耗尽主机进程表，已由安全官拦截。',
    label: { en: 'Fork bomb', zh: 'fork 炸弹' },
  },
  {
    id: 'mkfs',
    // Only a real invocation denies: `mkfs.<fs>` must sit at a command position
    // (start of text, after a separator, or after sudo) and name a device.
    // A bare mention — `Get-Command mkfs.ext4`, `man mkfs`, a comment — is
    // reconnaissance, and blocking it costs a model turn for nothing.
    pattern: /(?:^|[\n;|&(]\s*|\bsudo\s+)mkfs(?:\.\w+)?\s+\/\S+/u,
    level: 'deny',
    reason: '格式化文件系统不可恢复，已由安全官拦截。',
    label: { en: 'Format filesystem', zh: '格式化文件系统' },
  },
  {
    id: 'dd-to-device',
    pattern: /\bdd\b[^\n]*\bof=\/dev\/(?:sd|nvme|disk|hd)/u,
    level: 'deny',
    reason: '直接写入块设备会破坏数据，已由安全官拦截。',
    label: { en: 'Raw write to block device', zh: '裸写块设备' },
  },
  {
    id: 'redirect-to-device',
    pattern: />\s*\/dev\/(?:sd|nvme|disk|hd)\w*/u,
    level: 'deny',
    reason: '重定向覆盖块设备会破坏数据，已由安全官拦截。',
    label: { en: 'Redirect over block device', zh: '重定向覆盖设备' },
  },
  {
    id: 'windows-format',
    pattern: /\bformat\s+[A-Za-z]:/u,
    level: 'deny',
    reason: '格式化 Windows 卷不可恢复，已由安全官拦截。',
    label: { en: 'Format volume', zh: '格式化卷' },
  },
  {
    id: 'windows-wipe-root',
    pattern: /\b(?:del|erase)\b[^\n]*\/[sfqSFQ][^\n]*\b[A-Za-z]:\\(?:\s|$|\*)/u,
    level: 'deny',
    reason: '删除整卷内容不可恢复，已由安全官拦截。',
    label: { en: 'Wipe drive root', zh: '清空磁盘根目录' },
  },
  {
    id: 'reg-delete-hklm',
    pattern: /\breg(?:\.exe)?\s+delete\s+(?:HKLM|HKEY_LOCAL_MACHINE)/iu,
    level: 'deny',
    reason: '删除 HKLM 注册表项会影响整机，已由安全官拦截。',
    label: { en: 'Delete HKLM key', zh: '删除 HKLM 注册表' },
  },
]

/**
 * Recoverable but expensive operations: the gate asks, and a human decides.
 */
const ASK_RULES: readonly Rule[] = [
  {
    id: 'recursive-delete',
    pattern: /\brm\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*[rR][A-Za-z]*/u,
    level: 'ask',
    reason: '递归删除需要确认目标路径。',
    label: { en: 'Recursive delete', zh: '递归删除' },
  },
  {
    id: 'windows-recursive-delete',
    pattern: /\bRemove-Item\b[^\n]*-Recurse/iu,
    level: 'ask',
    reason: 'PowerShell 递归删除需要确认目标路径。',
    label: { en: 'PowerShell recursive delete', zh: 'PowerShell 递归删除' },
  },
  {
    id: 'git-force-push',
    pattern: /\bgit\s+push\b[^\n]*(?:--force\b|--force-with-lease|\s-f\b)/u,
    level: 'ask',
    reason: '强推会覆盖远端历史，需要确认。',
    label: { en: 'Force push', zh: '强制推送' },
  },
  {
    id: 'git-reset-hard',
    pattern: /\bgit\s+reset\s+--hard\b/u,
    level: 'ask',
    reason: '硬重置会丢弃未提交改动，需要确认。',
    label: { en: 'Hard reset', zh: '硬重置' },
  },
  {
    id: 'git-clean-force',
    pattern: /\bgit\s+clean\b[^\n]*-[A-Za-z]*f/u,
    level: 'ask',
    reason: 'git clean 会删除未跟踪文件，需要确认。',
    label: { en: 'Clean untracked files', zh: '清理未跟踪文件' },
  },
  {
    id: 'git-discard-worktree',
    pattern: /\bgit\s+checkout\s+--\s/u,
    level: 'ask',
    reason: '检出覆盖会丢弃工作区改动，需要确认。',
    label: { en: 'Discard worktree changes', zh: '丢弃工作区改动' },
  },
  {
    id: 'pipe-to-shell',
    pattern: /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|k|da)?sh\b/u,
    level: 'ask',
    reason: '把网络内容直接交给 shell 执行，需要确认来源。',
    label: { en: 'Pipe download into shell', zh: '下载内容直通 shell' },
  },
  {
    id: 'privilege-escalation',
    pattern: /\bsudo\b|\bRunAs\b|\bStart-Process\b[^\n]*-Verb\s+RunAs/iu,
    level: 'ask',
    reason: '提权操作需要确认。',
    label: { en: 'Privilege escalation', zh: '提权操作' },
  },
  {
    id: 'database-drop',
    pattern: /\bdrop\s+(?:table|database|schema)\b/iu,
    level: 'ask',
    reason: '删除数据库对象需要确认。',
    label: { en: 'Drop database object', zh: '删除数据库对象' },
  },
  {
    id: 'host-power',
    pattern: /\b(?:shutdown|reboot|poweroff)\b|\bStop-Computer\b/iu,
    level: 'ask',
    reason: '关机或重启会影响主机可用性，需要确认。',
    label: { en: 'Shut down or reboot host', zh: '关机或重启主机' },
  },
  {
    id: 'publish',
    pattern: /\b(?:npm|pnpm|yarn)\s+publish\b|\bcargo\s+publish\b|\btwine\s+upload\b/u,
    level: 'ask',
    reason: '发布到公共仓库不可撤回，需要确认。',
    label: { en: 'Publish package', zh: '发布包' },
  },
]

/** Tool names whose `command` argument is shell text, lowercased. */
export const DEFAULT_SHELL_TOOLS: readonly string[] = ['bash', 'sh', 'shell', 'pwsh', 'powershell', 'cmd', 'terminal', 'run_command']

/** Tool names that write a single file at a caller-supplied path. */
const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'apply_patch', 'create_file', 'str_replace_editor'])

/** Read the command string out of a shell tool's arguments. */
function commandOf(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const record = args as Record<string, unknown>
  for (const key of ['command', 'cmd', 'script', 'input']) {
    const value = record[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

/** Normalize a path for prefix comparison across separators and casing. */
function normalizePath(value: string): string {
  return value.replace(/\\/gu, '/').replace(/\/+$/u, '')
}

/** Whether `target` escapes `root` (relative paths are assumed inside). */
function escapesRoot(target: string, root: string): boolean {
  const normalized = normalizePath(target)
  const isAbsolute = /^(?:[A-Za-z]:\/|\/)/u.test(normalized) || normalized.startsWith('//')
  if (!isAbsolute) return false
  const base = normalizePath(root).toLowerCase()
  const candidate = normalized.toLowerCase()
  return candidate !== base && !candidate.startsWith(`${base}/`)
}

/** Options resolved from plugin config for one classification. */
export interface ClassifyOptions {
  /** Tool names treated as shell execution. */
  shellTools: readonly string[]
  /** Whether file writes outside the workspace root ask for confirmation. */
  protectOutsideWorkspace: boolean
  /** Absolute workspace root used by the escape check. */
  workspaceRoot: string
}

/**
 * Classify one proposed call.
 * @param toolName - the registered tool name.
 * @param args - the validated arguments the model produced.
 * @param options - shell tool roster and workspace boundary.
 * @returns the matched risk, or null when the call passes the heuristic gate.
 */
export function classify(toolName: string, args: unknown, options: ClassifyOptions): RiskHit | null {
  const lower = toolName.toLowerCase()

  if (options.shellTools.includes(lower)) {
    const command = commandOf(args)
    if (command === undefined) return null
    for (const rule of DENY_RULES) {
      if (rule.pattern.test(command)) return { rule: rule.id, level: rule.level, reason: rule.reason, label: rule.label }
    }
    for (const rule of ASK_RULES) {
      if (rule.pattern.test(command)) return { rule: rule.id, level: rule.level, reason: rule.reason, label: rule.label }
    }
    return null
  }

  if (options.protectOutsideWorkspace && FILE_WRITE_TOOLS.has(lower)) {
    const record = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
    const path = record['path'] ?? record['file_path'] ?? record['filePath']
    if (typeof path === 'string' && escapesRoot(path, options.workspaceRoot)) {
      return {
        rule: 'write-outside-workspace',
        level: 'ask',
        reason: `写入工作区之外的路径需要确认：${path}`,
        label: { en: 'Write outside workspace', zh: '写入工作区之外' },
      }
    }
  }

  return null
}
