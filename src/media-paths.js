// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const path = require('node:path');
// Only known media operands are rewritten. Filter graphs, metadata, pipe URLs
// and arbitrary subprocess arguments retain their exact original spelling.
function mediaArguments(args, platform = process.platform) {
  // Generate only missing presentation timestamps from existing decode timestamps.
  const input = args.indexOf('-i');
  const file = input >= 0 ? args[input + 1] : args.at(-1);
  if (typeof file === 'string' && file !== 'pipe:0' && /\.(?:avi|mpg|mpeg|vob)$/i.test(file) && !args.includes('-fflags')) {
    args = [...args];
    args.splice(input >= 0 ? input : args.length - 1, 0, '-fflags', '+genpts');
  }
  if (platform !== 'win32') return args;
  return args.map((value, index) => typeof value === 'string' &&
    (index === args.length - 1 || args[index - 1] === '-i' || args[index - 1] === '-attach') && path.win32.isAbsolute(value) ? path.win32.toNamespacedPath(value) : value);
}
module.exports = { mediaArguments };
