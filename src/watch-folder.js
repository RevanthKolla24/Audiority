// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * Watch-folder stability tracking, used by the main process's polling timer.
 * Two matching observations reduce incomplete imports; a stalled copy can
 * still look stable. This helper never modifies or converts media itself.
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const { discoverMedia } = require('./imports');
const fileKey = file => process.platform === 'win32' ? file.toLowerCase() : file;
class WatchFolder {
  constructor() { this.reset(); }
  // Changing the watched path clears observations and everything already added.
  reset() { this.previous = new Map(); this.added = new Map(); }
  async scan(folder, options = {}) {
    let stat;
    try { stat = await fs.lstat(folder); }
    catch (error) { throw new Error('The folder can’t be opened. Reconnect its drive, or choose another folder in Settings.', { cause: error }); }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Watch folder must be a real directory.');
    const current = new Map(), ready = [], outputs = [];
    for await (const candidate of discoverMedia([folder], { ...options, onGenerated: file => outputs.push(file) })) {
      if (!/\.mkv$/i.test(candidate.file)) continue;
      let info;
      // Downloads are renamed or removed at any moment; the next scan sees the result.
      try { info = await fs.stat(candidate.file); } catch { continue; }
      const key = fileKey(candidate.file);
      const stamp = `${info.size}:${info.mtimeMs}`;
      current.set(key, stamp);
      // Show and season folders are kept, but not the name of the watched folder itself.
      if (info.size > 0 && this.previous.get(key) === stamp && this.added.get(key) !== stamp) ready.push({ file: candidate.file, relativeDirectory: candidate.relativeDirectory.split(path.sep).slice(1).join(path.sep), changed: this.added.has(key) });
    }
    // Converted files are recognized by their name, so remember them before that name setting changes.
    for (const file of outputs) {
      if (!/\.mkv$/i.test(file)) continue;
      try { const info = await fs.stat(file), key = fileKey(file), stamp = `${info.size}:${info.mtimeMs}`; if (info.isFile()) { current.set(key, stamp); this.added.set(key, stamp); } } catch { /* Moved away since. */ }
    }
    this.previous = current;
    // Forget removed files after a successful scan; a failed scan keeps history.
    for (const key of this.added.keys()) if (!current.has(key)) this.added.delete(key);
    return ready;
  }
  // Mark only files that actually reached the queue. A file that changes later counts as new.
  mark(files) {
    for (const file of files) { const key = fileKey(file), stamp = this.previous.get(key); if (stamp) this.added.set(key, stamp); }
  }
  // Queued files keep the version they were added with, so a change is still noticed once it is stable.
  markQueued(files) { this.mark(files.filter(file => !this.added.has(fileKey(file)))); }
  // Saved between launches, so movies that were converted and cleared do not come back.
  memory(folder) { return { version: 1, folder, added: Object.fromEntries(this.added) }; }
  restore(memory, folder) { if (memory.folder === folder) this.added = new Map(Object.entries(memory.added)); }
}
function validateMemory(value) {
  if (value?.version !== 1 || typeof value.folder !== 'string' || !value.added || typeof value.added !== 'object' || Array.isArray(value.added) ||
      Object.values(value.added).some(stamp => typeof stamp !== 'string')) throw new Error('Invalid watch folder memory.');
  return { version: 1, folder: value.folder, added: value.added };
}
module.exports = { WatchFolder, validateMemory };
