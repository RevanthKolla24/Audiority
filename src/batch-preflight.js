// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const { outputFolderParts } = require('./imports');
const { MAX_NAMES, checkNameHeadroom, outputName } = require('./output-names');
const { estimatedAudioBytes } = require('./conversion-estimates');
const { hasStoredLength } = require('./stream-types');
const reserveBytes = 64 * 1024 * 1024;

function storageBudget(item) {
  const outputBytes = Math.ceil(Math.max(0, item.size || 0) + estimatedAudioBytes(item));
  const uncertainDuration = !(Number.isFinite(item.duration) && item.duration > 0);
  const requiredBytes = uncertainDuration ? outputBytes * 2 + reserveBytes : outputBytes + Math.max(reserveBytes, Math.ceil(outputBytes * .05));
  if (!Number.isSafeInteger(outputBytes) || outputBytes < 0 || !Number.isSafeInteger(requiredBytes)) throw new Error('Cannot safely estimate storage for this job. Re-import the source.');
  return { outputBytes, requiredBytes, uncertainDuration };
}

// Writing stops here, so a file with a wrong header cannot fill the drive. It is the space checked
// before the job starts, plus what that figure leaves out.
function outputLimit(item) {
  const guessed = !(item.duration > 0) || !hasStoredLength(item.probe) || item.trackSelection?.salvage;
  // A guessed length says little about how much audio there is, so allow for a source as low as 8 kbit/s.
  const duration = guessed ? Math.max(item.duration || 0, (item.size || 0) / 1000) : item.duration;
  // A kept DTS core is extra audio that the estimate does not count. It is smaller than the source.
  const cores = item.plan.tracks.some(track => track.action === 'extract' && track.keepOriginal) ? item.size || 0 : 0;
  return storageBudget({ ...item, duration }).requiredBytes + cores;
}

async function checkSpace(directory, item, io = fs) {
  const stat = await io.statfs(directory);
  const freeBytes = Number(stat.bavail) * Number(stat.bsize);
  if (!Number.isFinite(freeBytes) || freeBytes < 0) throw new Error('Could not determine destination free space.');
  const budget = storageBudget(item);
  if (freeBytes < budget.requiredBytes) {
    const error = new Error('Insufficient free space for the conservative conversion storage budget. Choose another destination or free space.');
    error.code = 'ENOSPC';
    throw error;
  }
  return { freeBytes, ...budget };
}

async function previewBatch(items, base, preferences, io = fs) {
  if (!base) throw new Error('Choose an output folder first.');
  const root = await io.realpath(base);
  if (!(await io.stat(root)).isDirectory()) throw new Error('Output destination is not a folder.');
  const stat = await io.statfs(root);
  const freeBytes = Number(stat.bavail) * Number(stat.bsize);
  if (!Number.isFinite(freeBytes) || freeBytes < 0) throw new Error('Could not determine destination free space.');
  const reserved = new Set(), rows = [];
  let retainedBytes = 0, peakBytes = 0;
  const key = file => process.platform === 'win32' ? file.toLowerCase() : file;
  for (const item of items) {
    if (item.output || item.plan?.blocked || !item.plan?.needsConversion || !['Ready', 'Error', 'Cancelled'].includes(item.status)) continue;
    const relative = preferences.preserveFolders ? item.relativeDirectory || '' : '';
    let directory = root;
    // Inspect existing ancestors without creating directories or following symlinks.
    for (const part of outputFolderParts(relative)) {
      directory = path.join(directory, part);
      try {
        const entry = await io.lstat(directory);
        if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error('Output subfolders must be real directories.');
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const basename = `${path.parse(item.name).name}${preferences.outputSuffix}`;
    checkNameHeadroom(basename, item.sidecars);
    let destination, conflicts = 0;
    for (let index = 0; index < MAX_NAMES; index++) {
      const candidate = path.join(directory, outputName(basename, index));
      let exists = reserved.has(key(candidate));
      if (!exists) {
        try { await io.lstat(candidate); exists = true; }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      if (!exists) { destination = candidate; break; }
      conflicts++;
    }
    if (!destination) throw new Error('Too many output filename conflicts.');
    reserved.add(key(destination));
    const subtitleConflicts = [];
    for (const { suffix } of item.sidecars || []) {
      const subtitle = path.join(directory, outputName(path.parse(destination).name, 0, suffix));
      if (reserved.has(key(subtitle))) subtitleConflicts.push(subtitle);
      else {
        try { await io.lstat(subtitle); subtitleConflicts.push(subtitle); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      reserved.add(key(subtitle));
    }
    const budget = storageBudget(item);
    peakBytes = Math.max(peakBytes, retainedBytes + budget.requiredBytes);
    retainedBytes += budget.outputBytes;
    rows.push({ id: item.id, name: item.name, destination, conflicts, subtitleConflicts, ...budget });
  }
  return { freeBytes, outputBytes: retainedBytes, requiredBytes: peakBytes, sufficient: freeBytes >= peakBytes, rows };
}

module.exports = { storageBudget, outputLimit, checkSpace, previewBatch };
