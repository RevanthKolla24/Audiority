// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { validateIdentity } = require('./source-safety');
const { retryWindows } = require('./fs-retry');
const { MAX_NAMES, outputName } = require('./output-names');
const { assertSnapshot } = require('./staging');

function publicationSnapshot(stat, allowEmpty = false) {
  if (allowEmpty && stat.size === 0) {
    const result = Object.fromEntries(['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].map(key => [key, stat[key]]));
    if (!Object.values(result).every(Number.isFinite)) throw new Error('Invalid publication identity.');
    return result;
  }
  return validateIdentity(stat);
}

function publicationHelperPath(resourcesPath) {
  const target = process.platform === 'darwin' ? 'mac-arm64' : process.platform === 'win32' ? 'win-x64' : 'unsupported';
  return path.join(resourcesPath ? path.join(resourcesPath, 'native') : path.join(__dirname, '..', 'build', 'native', target), `audiority-publish${process.platform === 'win32' ? '.exe' : ''}`);
}
function invokeHelper(binary, args, signal) {
  return new Promise((resolve, reject) => execFile(binary, args, { encoding: 'utf8', windowsHide: true, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 4096, signal }, (error, stdout, stderr) => {
    if (error) {
      let details; try { details = JSON.parse(stderr); } catch { /* Keep a useful startup error. */ }
      reject(Object.assign(new Error(`Safe publication failed: ${details?.code || error.message}`, { cause: error }), { code: details?.code || error.code, nativeCode: details?.nativeCode }));
    } else {
      try { const result = JSON.parse(stdout); if (result.ok !== true) throw new Error('Invalid publication helper response.'); resolve(result); }
      catch (error) { reject(error); }
    }
  }));
}
async function renameExclusive(source, destination, { helperPath = publicationHelperPath(), signal } = {}) {
  if (path.resolve(path.dirname(source)) !== path.resolve(path.dirname(destination))) throw Object.assign(new Error('Publication requires staging in the destination directory.'), { code: 'EXDEV' });
  const names = [source, destination].map(file => process.platform === 'win32' ? path.toNamespacedPath(file) : file);
  return invokeHelper(helperPath, ['rename-exclusive', ...names], signal);
}
function stableIdentity(expected, current) {
  return !!expected && current?.isFile() && !current.isSymbolicLink() && ['dev', 'ino', 'size', 'mtimeMs'].every(key => current[key] === expected[key]);
}
async function fileIdentity(file, io = fs) {
  const stat = await io.lstat(file, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink() || !['dev', 'ino', 'mtimeNs'].every(key => typeof stat[key] === 'bigint')) throw new Error('Exact publication identity is unavailable.');
  return Object.fromEntries(['dev', 'ino', 'mtimeNs'].map(key => [key, stat[key].toString()]));
}
async function matchesFileIdentity(file, expected, io) {
  if (!expected) return false;
  try { const actual = await fileIdentity(file, io); return ['dev', 'ino', 'mtimeNs'].every(key => actual[key] === expected[key]); }
  catch { return false; }
}
async function inspectPublicationIntent(intent, io = fs) {
  let destination, temporary;
  try { destination = await io.lstat(intent.destination); }
  catch (error) { if (error.code !== 'ENOENT') return { state: 'ambiguous' }; }
  if (stableIdentity(intent.identity, destination) && await matchesFileIdentity(intent.destination, intent.fileId, io)) return { state: 'published', output: intent.destination, outputSnapshot: publicationSnapshot(destination, intent.allowEmpty) };
  try { temporary = await io.lstat(intent.temporaryOutput); } catch { /* An unrecorded move must stay guarded. */ }
  return { state: stableIdentity(intent.identity, temporary) && await matchesFileIdentity(intent.temporaryOutput, intent.fileId, io) ? 'unpublished' : 'ambiguous' };
}
async function recoverPublicationIntents(items, io = fs) {
  const warnings = [];
  for (const item of items) {
    if (!item.publicationIntent) continue;
    const result = await inspectPublicationIntent(item.publicationIntent, io);
    if (result.state === 'published') {
      Object.assign(item, { output: result.output, outputSnapshot: result.outputSnapshot, status: 'Complete', publicationPending: true });
      try {
        const temporary = await io.lstat(item.publicationIntent.temporaryOutput);
        if (stableIdentity(item.publicationIntent.identity, temporary) && await matchesFileIdentity(item.publicationIntent.temporaryOutput, item.publicationIntent.fileId, io)) item.temporaryOutputSnapshot = validateIdentity(temporary);
      } catch { /* A successful exclusive rename consumes the temporary name. */ }
      delete item.publicationIntent;
      warnings.push('Recovered verified media publication. Original retained; external subtitles or finalization may be incomplete.');
    } else if (result.state === 'unpublished') {
      delete item.publicationIntent;
      item.status = 'Error';
      item.error = 'Publication was interrupted before completion. Original retained; retry the conversion.';
    } else {
      item.status = 'Needs attention';
      item.error = 'Publication could not be confirmed. Original retained. Reconnect the output drive and choose Recheck outputs, or look at the files yourself and remove this queue entry. Removing it does not delete any files.';
      warnings.push(item.error);
    }
  }
  return warnings;
}
// Windows changes a file's ID when renaming it on exFAT or FAT. Accept a new ID
// only when the helper held our recorded file open across that rename.
function movedIdentity(expected, moved) {
  if (moved?.from !== expected.fileId.ino || !/^\d{1,20}$/.test(moved.to)) return expected;
  return { identity: { ...expected.identity, ino: Number(moved.to) }, fileId: { ...expected.fileId, ino: moved.to } };
}
// Returns the destination and the identity that proves it is the verified file.
async function publishOutput(temp, directory, basename, { io = fs, signal, suffix = '.mkv', maxNames = MAX_NAMES, helperPath, rename = renameExclusive, onIntent = async () => {}, allowEmpty = false, expected } = {}) {
  if (expected) await assertSnapshot(temp, expected, io);
  const source = await io.lstat(temp);
  if (!source.isFile() || source.isSymbolicLink()) throw new Error('Publication staging must be a regular file.');
  const identity = publicationSnapshot(source, allowEmpty);
  const fileId = await fileIdentity(temp, io);
  let renameOnly = false, published = expected || { identity, fileId };
  for (let i = 0; i < maxNames; i++) {
    if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { publicationUnpublished: true });
    const destination = path.join(directory, outputName(basename, i, suffix));
    const intent = { temporaryOutput: temp, destination, identity, fileId, ...(allowEmpty ? { allowEmpty: true } : {}) };
    try { await onIntent(intent); await assertSnapshot(temp, published, io); }
    catch (error) { error.publicationUnpublished = true; throw error; }
    try {
      if (!renameOnly) {
        try {
          if (signal?.aborted) throw new Error('Cancelled');
          await io.link(temp, destination);
          await assertSnapshot(destination, published, io, { publication: true });
          return { destination, published, copied: false, method: 'link' };
        }
        catch (error) {
          if (error.code === 'EEXIST') continue;
          // Windows reports EISDIR when exFAT or FAT32 cannot create hard links.
          if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL', 'ENOSYS'].includes(error.code) && !(process.platform === 'win32' && ['EACCES', 'EISDIR'].includes(error.code))) throw error;
          renameOnly = true;
        }
      }
      let recovered = false;
      await retryWindows(async attempt => {
        if (attempt) {
          const state = await inspectPublicationIntent(intent, io);
          if (state.state === 'published') { recovered = true; return; }
          if (state.state !== 'unpublished') throw Object.assign(new Error('Publication identity changed during retry.'), { publicationAmbiguous: true });
        }
        if (signal?.aborted) throw new Error('Cancelled');
        try { published = movedIdentity(published, await rename(temp, destination, { helperPath, signal })); }
        catch (error) {
          if (error.code === 'EEXIST') throw error;
          const state = await inspectPublicationIntent(intent, io);
          if (state.state === 'published') { recovered = true; return; }
          error.publicationAmbiguous = state.state !== 'unpublished'; throw error;
        }
      }, { signal, retryable: error => !error.publicationAmbiguous && ['EPERM', 'EACCES', 'EBUSY'].includes(error.code) });
      await assertSnapshot(destination, published, io, { publication: true });
      return { destination, published, copied: false, method: 'rename', ...(recovered ? { recovered: true } : {}) };
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      // Cancellation/pipe failure can arrive after the filesystem committed the move.
      const result = await inspectPublicationIntent(intent, io);
      if (result.state === 'published' && error.code !== 'EOUTPUT_CHANGED') return { destination, published, copied: false, method: 'rename', recovered: true };
      throw Object.assign(new Error(`Cannot safely publish output: ${error.message}`, { cause: error }), { code: error.code, publicationUnpublished: result.state === 'unpublished' });
    }
  }
  throw Object.assign(new Error('Could not find an unused output filename.'), { code: 'EEXIST', publicationUnpublished: true });
}
async function checkPublicationSupport(directory, { helperPath, signal } = {}) {
  const source = path.join(directory, `.audiority-publication-${crypto.randomUUID()}.tmp`);
  const destination = `${source}.published`;
  let identity, fileId;
  try {
    await fs.writeFile(source, 'publication probe', { flag: 'wx', mode: 0o600 });
    identity = validateIdentity(await fs.lstat(source));
    fileId = await fileIdentity(source);
    const { published } = await publishOutput(source, directory, path.basename(destination), { suffix: '', maxNames: 1, helperPath, signal, expected: { identity, fileId } });
    ({ identity, fileId } = published);
  } catch (error) {
    throw Object.assign(new Error(`Output folder cannot safely publish files: ${error.message}. Prepare the native publication helper or choose another destination.`, { cause: error }), { code: error.code });
  } finally {
    for (const file of [source, destination]) {
      try { if (stableIdentity(identity, await fs.lstat(file)) && await matchesFileIdentity(file, fileId, fs)) await fs.unlink(file); } catch { /* Retain replacements and unavailable paths. */ }
    }
  }
}
module.exports = { publicationHelperPath, renameExclusive, stableIdentity, fileIdentity, inspectPublicationIntent, recoverPublicationIntents, publishOutput, checkPublicationSupport };
