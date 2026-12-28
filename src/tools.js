// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * tools.js
 * Finds executables for main.js and engine.js. Guide: packaged resource paths; Windows suffix; development and environment overrides.
 */
const path = require('node:path');
const fs = require('node:fs');
function executableHeader(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const header = Buffer.alloc(4); if (fs.readSync(fd, header, 0, 4, 0) !== 4) return false;
    return ['cffaedfe', 'cefaedfe', 'feedfacf', 'feedface', 'cafebabe', 'bebafeca', '7f454c46'].includes(header.toString('hex')) || header.subarray(0, 2).toString() === 'MZ';
  } catch { return false; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
function toolPaths(resourcesPath) {
  if (resourcesPath) {
    const suffix = process.platform === 'win32' ? '.exe' : '';
    return { ffmpeg: path.join(resourcesPath, 'tools', `ffmpeg${suffix}`), ffprobe: path.join(resourcesPath, 'tools', `ffprobe${suffix}`) };
  }
  const directory = path.join(__dirname, '..', process.platform === 'win32' ? 'legal-tools-win' : 'legal-tools');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const prepared = { ffmpeg: path.join(directory, `ffmpeg${suffix}`), ffprobe: path.join(directory, `ffprobe${suffix}`) };
  const native = process.platform === 'darwin' && process.arch === 'arm64' || process.platform === 'win32' && process.arch === 'x64';
  const base = native && Object.values(prepared).every(executableHeader) ? prepared : { ffmpeg: require('ffmpeg-static'), ffprobe: require('ffprobe-static').path };
  return { ffmpeg: process.env.AUDIORITY_FFMPEG || base.ffmpeg, ffprobe: process.env.AUDIORITY_FFPROBE || base.ffprobe };
}
module.exports = { toolPaths, executableHeader };
