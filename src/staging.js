// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { sameSource } = require('./source-safety');
const { retryWindows } = require('./fs-retry');

// Keep the full filesystem integers. Number-rounded inode values are not
// sufficient ownership evidence, particularly on Windows and external disks.
function creationIdentity(stat) {
  if (!stat.isFile() || stat.isSymbolicLink() || !['dev', 'ino'].every(key => typeof stat[key] === 'bigint')) throw new Error('Temporary file identity is unavailable.');
  return { dev: String(stat.dev), ino: String(stat.ino), ...(stat.birthtimeNs > 0n ? { birthtimeNs: String(stat.birthtimeNs) } : {}) };
}
function validateCreation(value) {
  if (!value || !['dev', 'ino'].every(key => typeof value[key] === 'string' && /^\d{1,32}$/.test(value[key])) ||
      value.birthtimeNs !== undefined && (typeof value.birthtimeNs !== 'string' || !/^[1-9]\d{0,31}$/.test(value.birthtimeNs))) throw new Error('Invalid temporary file ownership.');
  return { dev: value.dev, ino: value.ino, ...(value.birthtimeNs ? { birthtimeNs: value.birthtimeNs } : {}) };
}
function matchesCreation(stat, expected, { recovery = false } = {}) {
  if (!expected || recovery && !expected.birthtimeNs || !stat.isFile() || stat.isSymbolicLink()) return false;
  return ['dev', 'ino', ...(expected.birthtimeNs ? ['birthtimeNs'] : [])].every(key => String(stat[key]) === expected[key]);
}
function changedOutput(message = 'Verified output changed before finalization. Original retained; review the output before retrying.') {
  return Object.assign(new Error(message), { code: 'EOUTPUT_CHANGED' });
}
async function reserveStaging(directory, { io = fs, prefix = '.audiority.', suffix = '.partial.mkv', name = () => crypto.randomUUID(), pin = true } = {}) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const file = path.join(directory, `${prefix}${name()}${suffix}`);
    let handle;
    try { handle = await io.open(file, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') continue; throw error; }
    try {
      // exFAT and FAT give an empty file a placeholder ID until it owns a disk
      // block. One positioned byte settles the ID; the writer replaces it.
      if (pin) await handle.write(Buffer.alloc(1), 0, 1, 0);
      return { file, handle, creation: creationIdentity(await handle.stat({ bigint: true })) };
    }
    catch (error) { await handle.close().catch(() => {}); throw error; }
  }
  throw new Error('Could not reserve an unused temporary filename.');
}
async function assertOwned(file, creation, io = fs) {
  let stat;
  try { stat = await io.lstat(file, { bigint: true }); }
  catch (error) { throw changedOutput(`Temporary output is unavailable: ${error.message}. Original retained.`); }
  if (!matchesCreation(stat, creation)) throw changedOutput('Temporary output was replaced. The replacement was retained; original media was not modified.');
}
// A complete snapshot includes ctime before publication; publication itself can
// change ctime when adding/removing a hard link, so its final check excludes it.
async function assertSnapshot(file, expected, io = fs, { publication = false } = {}) {
  try {
    const stat = await io.lstat(file);
    const exact = await io.lstat(file, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink() || !(publication ? ['dev', 'ino', 'size', 'mtimeMs'].every(key => stat[key] === expected.identity[key]) : sameSource(expected.identity, stat)) ||
        !['dev', 'ino', 'mtimeNs'].every(key => String(exact[key]) === expected.fileId[key])) throw changedOutput();
  } catch (error) { if (error.code === 'EOUTPUT_CHANGED') throw error; throw changedOutput(`Verified output is unavailable: ${error.message}. Original retained.`); }
}
async function removeOwned(file, creation, io = fs) {
  return retryWindows(async () => {
    let stat;
    try { stat = await io.lstat(file, { bigint: true }); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
    if (!matchesCreation(stat, creation)) return false;
    await io.unlink(file);
    return true;
  });
}
module.exports = { creationIdentity, validateCreation, matchesCreation, reserveStaging, assertOwned, assertSnapshot, changedOutput, removeOwned };
