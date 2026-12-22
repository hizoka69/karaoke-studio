const fs = require('fs')
const path = require('path')

/**
 * Linux-only afterPack hook for electron-builder.
 * Wraps the main binary so virgin Linux PCs with AppArmor unprivileged userns
 * restrictions (e.g. Ubuntu 24.04+ running an AppImage where chrome-sandbox
 * cannot be SUID root) automatically launch with --no-sandbox instead of crashing.
 * On systems where SUID chrome-sandbox or unprivileged userns work normally,
 * Kantora launches with Chromium's full sandbox intact.
 */
async function linuxAfterPack(context) {
  if (context.electronPlatformName !== 'linux') return

  const executableName = context.packager.executableName || 'kantora'
  const binPath = path.join(context.appOutDir, executableName)
  const realBinPath = path.join(context.appOutDir, `${executableName}.bin`)

  if (!fs.existsSync(binPath)) {
    throw new Error(`[linuxAfterPack] Executable not found at ${binPath}`)
  }

  fs.renameSync(binPath, realBinPath)

  const wrapperScript = [
    '#!/bin/sh',
    'HERE="$(dirname "$(readlink -f "$0")")"',
    'EXTRA_ARGS=""',
    'if [ ! -u "$HERE/chrome-sandbox" ]; then',
    '  if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = "1" ] || \\',
    '     [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = "0" ]; then',
    '    EXTRA_ARGS="--no-sandbox"',
    '  fi',
    'fi',
    `exec "$HERE/${executableName}.bin" $EXTRA_ARGS "$@"`,
    '',
  ].join('\n')

  fs.writeFileSync(binPath, wrapperScript, { encoding: 'utf8', mode: 0o755 })
  fs.chmodSync(binPath, 0o755)
  console.log(`[linuxAfterPack] Installed Linux sandbox-aware launcher wrapper at ${binPath}`)
}

module.exports = linuxAfterPack
module.exports.default = linuxAfterPack
