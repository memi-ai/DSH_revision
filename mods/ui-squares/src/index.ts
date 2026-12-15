/**
 * Host half of the sidebar squares.
 *
 * The contribution here is deliberately empty: the squares are a browser-half
 * plugin (`lib/client.js`), and a client bundle is only composed for a package
 * that also holds a Loader row. This stub is that row — it registers nothing, so
 * it cannot fail on a missing host service, and its presence is what makes
 * `dsh.client` discoverable in the composed tree.
 *
 * @module dsh-mods/ui-squares
 */

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mods-ui-squares'

/**
 * No host-side contribution: the panels read the same-origin routes owned by
 * `mods-persona-stage` and `mods-skillhub`.
 */
export function apply(): void {
  // Intentionally empty.
}
