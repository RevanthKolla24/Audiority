// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');

// A conservative change detector, not a content hash. Never follow a replaced symlink.
async function sourceIdentity(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Source is no longer a regular file.');
  return Object.fromEntries(['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].map(key => [key, stat[key]]));
}

function sameSource(before, after) {
  return !!before && ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => before[key] === after[key]);
}

// A file is still the same movie when only its details change. Finder tags, "last opened" dates and
// permissions move ctime, and a remounted drive can get a new device number, without touching the media.
function sameContent(before, after) {
  return !!before && ['ino', 'size', 'mtimeMs'].every(key => before[key] === after[key]);
}

async function outputState(file, snapshot, io = fs, same = sameContent) {
  if (!file) return 'invalid';
  try {
    const stat = await io.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0) return 'invalid';
    return !snapshot || same(snapshot, stat) ? 'valid' : 'invalid';
  } catch (error) {
    if (error.code === 'ENOENT') {
      // A disconnected mount can look like a missing file. Only conclude that
      // the file is missing when its containing directory is accessible.
      try { await io.access(require('node:path').dirname(file)); return 'invalid'; }
      catch { return 'unavailable'; }
    }
    return 'unavailable';
  }
}

// The strict check, for steps that act on the original such as moving it to the Trash.
async function validOutput(file, snapshot) {
  return await outputState(file, snapshot, fs, sameSource) === 'valid';
}

function validateIdentity(value) {
  if (!value || !['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].every(key => Number.isFinite(value[key])) || value.size <= 0) throw new Error('Invalid output identity.');
  return Object.fromEntries(['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].map(key => [key, value[key]]));
}

module.exports = { sourceIdentity, sameSource, sameContent, validOutput, outputState, validateIdentity };