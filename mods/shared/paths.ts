/**
 * Shared storage resolution for every mod in this directory.
 *
 * All mods live under one data root so a user can inspect, back up, or delete the
 * whole mods footprint in a single move, while each mod keeps its own file (or
 * directory) inside it — uninstalling one never rewrites another's data.
 *
 * @module dsh-mods/shared/paths
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Root directory for mod state.
 * @returns `$DSH_MODS_DIR` when set, otherwise `~/.dsh-mods`.
 */
export function modsDataDir(): string {
  return process.env.DSH_MODS_DIR ?? join(homedir(), '.dsh-mods')
}
