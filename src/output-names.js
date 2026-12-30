// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const path = require('node:path');
const fs = require('node:fs/promises');
const MAX_NAMES = 10000;
// A backslash is an ordinary character in a Mac filename and a folder separator on Windows.
const hasSeparator = (name, platform = process.platform) => (platform === 'win32' ? /[\\/]/ : /\//).test(name);
function outputName(basename, index = 0, suffix = '.mkv', platform = process.platform) {
  const name = `${basename}${index ? ` (${index})` : ''}${suffix}`;
  if (!name || name !== path.basename(name) || /[\x00]/.test(name)) throw new Error('Unsafe output filename.');
  if (platform === 'win32' && (name.length > 255 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[ .]$/.test(name) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name))) {
    throw new Error('Output filename is not supported by Windows. Shorten the source name or output suffix, then retry.');
  }
  return name;
}
// A late collision can force publication to use the longest numbered suffix.
function checkNameHeadroom(basename, sidecars = [], platform = process.platform) {
  if (platform !== 'win32') return;
  outputName(basename, MAX_NAMES - 1, '.mkv', platform);
  for (const { suffix } of sidecars) outputName(basename, MAX_NAMES - 1, suffix, platform);
}
async function availableOutputName(directory, basename, { io = fs, platform = process.platform, maxNames = MAX_NAMES } = {}) {
  for (let index = 0; index < maxNames; index++) {
    const candidate = path.join(directory, outputName(basename, index, '.mkv', platform));
    try { await io.lstat(candidate); }
    catch (error) { if (error.code === 'ENOENT') return candidate; throw error; }
  }
  throw new Error('Could not find an unused output filename.');
}
module.exports = { MAX_NAMES, hasSeparator, checkNameHeadroom, outputName, availableOutputName };
