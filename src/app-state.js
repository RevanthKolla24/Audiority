// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * app-state.js
 * Stores validated preferences, local statistics and restartable queue records. Main.js calls these background helpers. Guide: defaults; validators; job counting; safe writes; ordered inspection; recovery.
 */
const fs = require('node:fs/promises');
// JSON is data, not trusted instructions: validate loaded objects before using paths or counters.
// Promise-based filesystem calls allow the UI/process event loop to keep handling other work.
const path = require('node:path');
const crypto = require('node:crypto');
const { sameSource, validateIdentity } = require('./source-safety');
const { validateFailureReports, uniqueLegacyDiagnostic } = require('./failure-reports');
const { retryWindows } = require('./fs-retry');
const { creationIdentity, matchesCreation, removeOwned } = require('./staging');

const preferencesDefaults = () => ({ version: 1, watchFolder: "", watchEnabled: false, watchConvert: false, notifyFinished: true, background: true, parallelJobs: 0, trashOriginals: false, allowedLanguages: [], keepDefaultTrack: true, keepOriginal: false, normalizeVolume: false, dialogueBoost: false, clearCompletedOnRestart: false, rememberOutput: true, outputDirectory: '', preserveFolders: true, outputSuffix: '.audiority', performanceMode: 'balanced', threads: 0, inspectionConcurrency: 2, preventSleep: true, compact: false, reducedMotion: false, statsEnabled: true, storeFilenames: false });
// Validate preferences: receives value. Returns checked data or throws; do not trust saved/input JSON blindly.
function validatePreferences(value) {
  if (!value || value.version !== 1) throw new Error('Invalid application settings.');
  const result = { clearCompletedOnRestart: false, ...preferencesDefaults(), ...value };
  result.watchFolder = value.watchFolder ?? '';
  result.watchEnabled = value.watchEnabled ?? false;
  if (typeof result.watchEnabled !== 'boolean') throw new Error('Invalid watchEnabled.');
  if (typeof result.watchFolder !== 'string' || result.watchFolder.length > 4096 || (result.watchFolder && !path.isAbsolute(result.watchFolder))) throw new Error('Invalid watch folder.');
  if (result.watchEnabled && !result.watchFolder) throw new Error('Choose a watch folder before enabling automation.');
  result.allowedLanguages = require('./profiles').validateLanguages(value.allowedLanguages ?? []);
  result.keepDefaultTrack = value.keepDefaultTrack ?? true;
  if (typeof result.keepDefaultTrack !== 'boolean') throw new Error('Invalid keepDefaultTrack.');
  result.normalizeVolume = value.normalizeVolume ?? false;
  result.dialogueBoost = value.dialogueBoost ?? false;
  if (typeof result.dialogueBoost !== "boolean") throw new Error("Invalid dialogueBoost.");
  result.keepOriginal = value.keepOriginal ?? false;
  if (typeof result.keepOriginal !== 'boolean') throw new Error('Invalid keepOriginal.');
  if (typeof result.normalizeVolume !== 'boolean') throw new Error('Invalid normalizeVolume.');
  if (typeof result.clearCompletedOnRestart !== 'boolean') throw new Error('Invalid queue preference.');
  for (const key of ['watchConvert', 'notifyFinished', 'background', 'trashOriginals', 'rememberOutput', 'preserveFolders', 'preventSleep', 'compact', 'reducedMotion', 'statsEnabled', 'storeFilenames']) if (typeof result[key] !== 'boolean') throw new Error(`Invalid ${key}.`);
  if (typeof result.outputDirectory !== 'string' || result.outputDirectory.length > 4096 || (result.outputDirectory && !path.isAbsolute(result.outputDirectory))) throw new Error('Invalid output folder.');
  if (typeof result.outputSuffix !== 'string' || !/^\.[a-zA-Z0-9_-]{1,32}$/.test(result.outputSuffix)) throw new Error('Output suffix must start with a dot and contain 1–32 letters, digits, hyphens or underscores.');
  if (![0, 1, 2, 3, 4].includes(result.parallelJobs)) throw new Error('Invalid number of movies at once.');
  if (!Number.isInteger(result.threads) || result.threads < 0 || result.threads > 16) throw new Error('Invalid encoder thread limit.');
  if (![1, 2, 3, 4].includes(result.inspectionConcurrency)) throw new Error('Invalid inspection concurrency.');
  result.performanceMode = value.performanceMode ?? 'balanced';
  if (!['balanced', 'adaptive'].includes(result.performanceMode)) throw new Error('Invalid performance mode.');
  if (!result.rememberOutput) result.outputDirectory = '';
  return Object.fromEntries(Object.keys(preferencesDefaults()).map(key => [key, result[key]]));
}
const counters = () => ({ completed: 0, failed: 0, cancelled: 0, sourceBytes: 0, outputBytes: 0, processingSeconds: 0, mediaSeconds: 0, encoded: 0, extracted: 0, downmixed: 0, copied: 0 });
const statsDefaults = () => ({ version: 1, since: new Date().toISOString(), totals: counters(), codecs: {}, downmixes: {}, profiles: {}, days: {}, recent: [] });
// Validate stats: receives value. Returns checked data or throws; do not trust saved/input JSON blindly.
function validateStats(value) {
  if (!value || value.version !== 1 || !Number.isFinite(Date.parse(value.since)) || !Array.isArray(value.recent) || value.recent.length > 200) throw new Error('Invalid statistics.');
  const validCounters = record => record && Object.keys(counters()).every(k => Number.isFinite(record[k]) && record[k] >= 0);
  if (!validCounters(value.totals)) throw new Error('Invalid statistics totals.');
  for (const key of ['codecs', 'downmixes']) {
    if (!value[key] || Array.isArray(value[key]) || typeof value[key] !== 'object' || Object.values(value[key]).some(n => !Number.isFinite(n) || n < 0)) throw new Error('Invalid statistics breakdown.');
  }
  for (const key of ['profiles', 'days']) {
    if (!value[key] || typeof value[key] !== 'object' || Array.isArray(value[key]) || Object.values(value[key]).some(n => !validCounters(n))) throw new Error('Invalid statistics breakdown.');
  }
  if (Object.keys(value.days).length > 366 || Object.keys(value.profiles).length > 1000) throw new Error('Statistics history exceeds its limit.');
  for (const job of value.recent) {
    if (!job || typeof job.id !== 'string' || !Number.isFinite(Date.parse(job.at)) || !['completed', 'failed', 'cancelled'].includes(job.status) || !validCounters(job.counts) || typeof job.profile !== 'string' || (job.filename !== undefined && typeof job.filename !== 'string')) throw new Error('Invalid recent job.');
  }
  return structuredClone(value);
}
function recordJob(state, { status, item, outputBytes = 0, seconds = 0, profile = '', storeFilenames = false, at = new Date().toISOString(), id = crypto.randomUUID() }) {
  if (!['completed', 'failed', 'cancelled'].includes(status)) throw new Error('Invalid job status.');
  const next = validateStats(state);
  if (next.recent.some(job => job.id === id)) return next;
  const counts = counters(); counts[status] = 1; counts.processingSeconds = Math.max(0, seconds);
  if (status === 'completed') {
    counts.sourceBytes = item.size; counts.outputBytes = outputBytes; counts.mediaSeconds = item.duration;
    for (const track of item.plan.tracks) {
      counts[track.action === 'encode' ? 'encoded' : track.action === 'extract' ? 'extracted' : 'copied']++;
      if (track.downmix) counts.downmixed++;
      if (track.action !== 'copy') {
        const key = `${track.sourceCodec} → ${track.codec === 'dca' ? 'dts' : track.codec}`;
        next.codecs[key] = (next.codecs[key] || 0) + 1;
      }
      if (track.downmix) { const key = `${track.sourceLayout} → ${track.layout}`; next.downmixes[key] = (next.downmixes[key] || 0) + 1; }
    }
  }
  const day = at.slice(0, 10);
  // Profile names are intentionally retained; media paths never are.
  const profileKey = profile || 'Unnamed profile';
  if (!Object.hasOwn(next.profiles, profileKey) && Object.keys(next.profiles).length >= 999) profile = 'Other profiles';
  const key = profile || profileKey;
  if (!Object.hasOwn(next.days, day)) Object.defineProperty(next.days, day, { value: counters(), enumerable: true, writable: true, configurable: true });
  if (!Object.hasOwn(next.profiles, key)) Object.defineProperty(next.profiles, key, { value: counters(), enumerable: true, writable: true, configurable: true });
  for (const target of [next.totals, next.days[day], next.profiles[key]]) for (const field of Object.keys(counts)) target[field] += counts[field];
  for (const old of Object.keys(next.days).sort().slice(0, Math.max(0, Object.keys(next.days).length - 366))) delete next.days[old];
  next.recent.unshift({ id, at, status, profile: key, counts, ...(storeFilenames ? { filename: item.name } : {}) });
  next.recent = next.recent.slice(0, 200);
  return validateStats(next);
}
// Load state: receives directory, name, defaults, validate. Returns loaded state plus recovery/default information.
async function loadState(directory, name, defaults, validate) {
  try { return { state: validate(JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'))), warning: '' }; }
  catch (error) { return { state: defaults(), warning: error.code === 'ENOENT' ? '' : `${name} could not be read. Defaults are shown; the original bytes will be preserved before any replacement.` }; }
}
async function sameArchive(file, bytes) {
  const before = await fs.lstat(file, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.size !== BigInt(bytes.length)) return false;
  const identity = creationIdentity(before), handle = await fs.open(file, 'r');
  try {
    if (!matchesCreation(await handle.stat({ bigint: true }), identity)) return false;
    // Bound comparison memory even for a large damaged queue.
    const chunk = Buffer.alloc(Math.min(65536, Math.max(1, bytes.length)));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, bytes.length - offset), offset);
      if (!bytesRead || !chunk.subarray(0, bytesRead).equals(bytes.subarray(offset, offset + bytesRead))) return false;
      offset += bytesRead;
    }
    if ((await handle.read(chunk, 0, 1, offset)).bytesRead) return false;
    const after = await fs.lstat(file, { bigint: true });
    return matchesCreation(after, identity) && after.size === before.size && after.mtimeNs === before.mtimeNs && after.ctimeNs === before.ctimeNs;
  } finally { await handle.close(); }
}
async function preserveDamagedState(target, bytes) {
  const recovery = `${target}.damaged-${crypto.createHash('sha256').update(bytes).digest('hex')}`;
  let handle;
  try { handle = await fs.open(recovery, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!await sameArchive(recovery, bytes)) throw new Error('Existing damaged-data archive does not match the original bytes.');
    return;
  }
  let creation;
  try {
    creation = creationIdentity(await handle.stat({ bigint: true }));
    await handle.writeFile(bytes); await handle.sync();
    await handle.close(); handle = null;
    if (!await sameArchive(recovery, bytes)) throw new Error('Damaged-data archive changed during preservation.');
  } catch (error) {
    await handle?.close().catch(() => {}); handle = null;
    // Never remove a conflicting archive or a replacement at our reserved path.
    if (creation) await removeOwned(recovery, creation).catch(() => {});
    throw error;
  } finally { await handle?.close(); }
}
// Save state: Completes after validated data has been written; failures reject the Promise.
async function saveState(directory, name, state, validate) {
  const next = validate(state); await fs.mkdir(directory, { recursive: true });
  const target = path.join(directory, name);
  let previous;
  try { previous = await fs.readFile(target); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Cannot save ${name}: previous file unreadable.`, { cause: error });
  }
  if (previous !== undefined) {
    // Only data parsing/validation may fail softly. Never replace a good backup
    // with corrupt text, even during reset. New state was validated above.
    let validPrevious = false;
    try { validate(JSON.parse(previous.toString('utf8'))); validPrevious = true; }
    catch { /* Invalid old state must not prevent saving a valid replacement. */ }
    if (validPrevious) {
      try { await fs.writeFile(`${target}.bak`, previous, { mode: 0o600 }); }
      catch (error) { throw new Error(`Cannot save ${name}: backup failed with OS error.`, { cause: error }); }
    } else {
      try { await preserveDamagedState(target, previous); }
      catch (error) { throw new Error(`Cannot save ${name}: damaged data could not be preserved.`, { cause: error }); }
    }
  }
  const temp = `${target}.${crypto.randomUUID()}.tmp`;
  try { await fs.writeFile(temp, JSON.stringify(next, null, 2), { mode: 0o600 }); await retryWindows(() => fs.rename(temp, target)); }
  finally { await fs.unlink(temp).catch(() => {}); }
  return next;
}
// Bounded work, bounded ordering buffer. Discovery order survives concurrent probes.
// Accepts candidates and inspect/publish callbacks; limits parallel work while publishing in discovery order.
async function inspectInOrder(candidates, inspect, publish, concurrency = 2, signal) {
  const pending = [];
  const flush = async () => { const value = await pending.shift(); await publish(value); };
  try {
    for await (const candidate of candidates) {
      if (signal?.aborted) break;
      pending.push(Promise.resolve().then(() => inspect(candidate)).then(value => ({ candidate, value }), error => ({ candidate, error })));
      if (pending.length >= concurrency) await flush();
    }
  } finally { while (pending.length) await flush(); }
}
const queueDefaults = () => ({ version: 1, items: [] });
// Validate queue: receives value. Returns checked data or throws; do not trust saved/input JSON blindly.
function validateQueue(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.items)) throw new Error('Invalid saved queue.');
  const ids = new Set();
  const result = value.items.map(item => {
    if (!item || typeof item.id !== 'string' || ids.has(item.id) || !path.isAbsolute(item.file || '') ||
        !['Ready', 'Unchanged', 'Needs attention', 'Converting', 'Verifying', 'Publishing', 'Complete', 'Error', 'Cancelled'].includes(item.status)) throw new Error('Invalid saved queue item.');
    ids.add(item.id);
    if (item.priority !== undefined && (!Number.isSafeInteger(item.priority) || item.priority < 0)) throw new Error('Invalid queue priority.');
    for (const key of ['output', 'temporaryOutput']) if (item[key] && !path.isAbsolute(item[key])) throw new Error('Invalid queue output path.');
    if (item.relativeDirectory && (path.isAbsolute(item.relativeDirectory) || item.relativeDirectory.split(process.platform === 'win32' ? /[\\/]/ : '/').includes('..'))) throw new Error('Invalid queue folder.');
    if (item.sidecars && (!Array.isArray(item.sidecars) || item.sidecars.some(s => !path.isAbsolute(s.file || '') || typeof s.suffix !== 'string' || /[\\/]/.test(s.suffix)))) throw new Error('Invalid queue subtitles.');
    const outputSnapshot = item.outputSnapshot === undefined ? undefined : validateIdentity(item.outputSnapshot);
    const finished = item.output ? require('./finished-summary').validateFinished(item.finished) : undefined;
    let trackSelection;
    if (item.trackSelection !== undefined) {
      const selection = item.trackSelection;
      if (!selection || !Array.isArray(selection.copyOnly) || selection.copyOnly.length > 256 || selection.copyOnly.some(index => !Number.isSafeInteger(index) || index < 0) || new Set(selection.copyOnly).size !== selection.copyOnly.length) throw new Error('Invalid queued audio selection.');
      if (selection.skipNormalization !== undefined && typeof selection.skipNormalization !== 'boolean') throw new Error('Invalid normalization override.');
      for (const key of ['leaveOut', 'salvage']) if (selection[key] !== undefined && typeof selection[key] !== 'boolean') throw new Error('Invalid queued file choice.');
      if (selection.replaceOriginal !== undefined && (!Array.isArray(selection.replaceOriginal) || selection.replaceOriginal.length > 256 || selection.replaceOriginal.some(index => !Number.isSafeInteger(index) || index < 0) || new Set(selection.replaceOriginal).size !== selection.replaceOriginal.length)) throw new Error('Invalid original retention selection.');
      trackSelection = { ...(selection.replaceOriginal ? { replaceOriginal: selection.replaceOriginal.filter(index => !selection.copyOnly.includes(index)) } : {}), identity: validateIdentity(selection.identity), copyOnly: [...selection.copyOnly], ...(selection.skipNormalization ? { skipNormalization: true } : {}), ...(selection.leaveOut ? { leaveOut: true } : {}), ...(selection.salvage ? { salvage: true } : {}) };
    }
    const temporaryOutputSnapshot = item.temporaryOutputSnapshot === undefined ? undefined : validateIdentity(item.temporaryOutputSnapshot);
    const temporaryOutputCreation = item.temporaryOutputCreation === undefined ? undefined : require('./staging').validateCreation(item.temporaryOutputCreation);
    const failureReports = item.failureReports === undefined ? undefined : validateFailureReports(item.failureReports);
    if (item.inspectionFailed !== undefined && typeof item.inspectionFailed !== 'boolean') throw new Error('Invalid inspection state.');
    if (item.diagnostic !== undefined && (typeof item.diagnostic !== 'string' || Buffer.byteLength(item.diagnostic) > 256 * 1024)) throw new Error('Invalid diagnostic.');
    const diagnostic = uniqueLegacyDiagnostic(item.diagnostic, failureReports);
    if (item.verificationStage !== undefined && (typeof item.verificationStage !== 'string' || item.verificationStage.length > 1024)) throw new Error('Invalid verification stage.');
    let publicationIntent;
    if (item.publicationIntent !== undefined) {
      const intent = item.publicationIntent;
      if (!intent || typeof intent.destination !== 'string' || typeof intent.temporaryOutput !== 'string' || !path.isAbsolute(intent.destination) || intent.temporaryOutput !== item.temporaryOutput || path.dirname(intent.destination) !== path.dirname(intent.temporaryOutput) || intent.destination === item.file || intent.destination === intent.temporaryOutput) throw new Error('Invalid publication intent.');
      if (!intent.fileId || !['dev', 'ino'].every(key => typeof intent.fileId[key] === 'string' && intent.fileId[key].length <= 32 && /^\d+$/.test(intent.fileId[key])) || typeof intent.fileId.mtimeNs !== 'string' || intent.fileId.mtimeNs.length > 32 || !/^-?\d+$/.test(intent.fileId.mtimeNs)) throw new Error('Invalid exact publication identity.');
      publicationIntent = { destination: intent.destination, temporaryOutput: intent.temporaryOutput, identity: validateIdentity(intent.identity), fileId: { dev: intent.fileId.dev, ino: intent.fileId.ino, mtimeNs: intent.fileId.mtimeNs } };
    }
    let timings;
    if (item.conversionReport !== undefined && (typeof item.conversionReport !== 'string' || item.conversionReport.length > 1024 * 1024)) throw new Error('Invalid conversion report.');
    if (item.timings !== undefined) {
      const stages = ['conversion', 'structure', 'video', 'audio', 'subtitlesAndAttachments', 'publication', 'total'];
      const integrity = Object.hasOwn(item.timings || {}, 'integrity');
      if (!item.timings || typeof item.timings !== 'object' || Array.isArray(item.timings) ||
          Object.keys(item.timings).length !== stages.length + Number(integrity) || stages.some(stage => !Object.hasOwn(item.timings, stage) || !Number.isFinite(item.timings[stage]) || item.timings[stage] < 0) ||
          integrity && (!Number.isFinite(item.timings.integrity) || item.timings.integrity < 0)) throw new Error('Invalid queue timings.');
      timings = Object.fromEntries(stages.map(stage => [stage, item.timings[stage]]));
      if (item.timings.integrity !== undefined) timings.integrity = item.timings.integrity;
    }
    if (item.autoConvert !== undefined && typeof item.autoConvert !== 'boolean') throw new Error('Invalid automatic conversion state.');
    if (item.persistencePending !== undefined && typeof item.persistencePending !== 'boolean') throw new Error('Invalid queue persistence state.');
    for (const key of ['publicationPending', 'outputUnavailable', 'outputChanged']) if (item[key] !== undefined && typeof item[key] !== 'boolean') throw new Error('Invalid queue recovery state.');
    if (item.persistenceWarning !== undefined && typeof item.persistenceWarning !== 'string') throw new Error('Invalid persistence warning.');
    if (item.warnings !== undefined && (!Array.isArray(item.warnings) || item.warnings.some(w => typeof w !== 'string'))) throw new Error('Invalid queue warnings.');
    return { ...(item.autoConvert ? { autoConvert: true } : {}), ...(trackSelection ? { trackSelection } : {}), ...(temporaryOutputCreation ? { temporaryOutputCreation } : {}), ...(failureReports ? { failureReports } : {}), ...(publicationIntent ? { publicationIntent } : {}), ...(item.inspectionFailed !== undefined ? { inspectionFailed: item.inspectionFailed } : {}), ...(diagnostic !== undefined ? { diagnostic } : {}), ...(item.verificationStage !== undefined ? { verificationStage: item.verificationStage } : {}), id: item.id, file: item.file, status: item.status, ...(item.conversionReport !== undefined ? { conversionReport: item.conversionReport } : {}), ...(timings ? { timings } : {}), outputChanged: !!item.outputChanged, publicationPending: !!item.publicationPending, outputUnavailable: !!item.outputUnavailable, persistenceWarning: item.persistenceWarning || '', ...(item.warnings !== undefined ? { warnings: item.warnings } : {}), ...(item.persistencePending !== undefined ? { persistencePending: item.persistencePending } : {}), ...(outputSnapshot ? { outputSnapshot } : {}), ...(finished ? { finished } : {}), ...(temporaryOutputSnapshot ? { temporaryOutputSnapshot } : {}), ...(item.priority !== undefined ? { priority: item.priority } : {}), output: item.output || '', temporaryOutput: item.temporaryOutput || '', relativeDirectory: item.relativeDirectory || '', sidecars: item.sidecars || [], importWarnings: (item.importWarnings || []).filter(w => typeof w === 'string'), error: typeof item.error === 'string' ? item.error : '' };
  });
  return { version: 1, items: result };
}
// Load queue: receives directory, { clearCompletedOnRestart = false } = {}. Returns loaded state plus recovery/default information.
async function loadQueue(directory, { clearCompletedOnRestart = false } = {}) {
  const loaded = await loadState(directory, 'queue.json', queueDefaults, validateQueue);
  if (clearCompletedOnRestart) loaded.state.items = loaded.state.items.filter(item => item.status !== 'Complete' || item.persistencePending || item.publicationPending || item.outputUnavailable);
  return loaded;
}
// Save queue: receives directory, itemsMap. Completes after validated data has been written; failures reject the Promise.
async function saveQueue(directory, itemsMap) {
  return saveState(directory, 'queue.json', { version: 1, items: [...itemsMap.values()] }, validateQueue);
}
// Accepts recovered jobs; removes only recorded validated partial files and returns cleanup warnings.
async function removeRecoveryTemp(file, items, io = fs) {
  // A temp-looking name is not ownership proof. Protect every recovered job's
  // inputs and published path, including paths referenced by a different job.
  const candidate = path.resolve(file);
  // A recognizable name or an output directory is not ownership evidence.
  // Only this profile's persisted temporary paths are eligible for recovery.
  if (!items.some(item => item.temporaryOutput && path.resolve(item.temporaryOutput) === candidate)) return false;
  if (items.some(item => item.publicationIntent && [item.publicationIntent.temporaryOutput, item.publicationIntent.destination].some(file => path.resolve(file) === candidate))) return false;
  for (const item of items) {
    const protectedPaths = [item.file, item.output, ...(item.sidecars || []).map(sidecar => sidecar.file)];
    if (protectedPaths.some(protectedPath => protectedPath && path.resolve(protectedPath) === candidate)) return false;
  }
  const owner = items.find(item => item.temporaryOutput && path.resolve(item.temporaryOutput) === candidate);
  if (!owner?.temporaryOutputSnapshot && !owner?.temporaryOutputCreation) return false;
  const current = await io.lstat(file);
  if (!current.isFile() || current.isSymbolicLink()) return false;
  if (owner.temporaryOutputSnapshot) {
    if (!sameSource(owner.temporaryOutputSnapshot, current)) return false;
  }
  if (owner.temporaryOutputCreation && !require('./staging').matchesCreation(await io.lstat(file, { bigint: true }), owner.temporaryOutputCreation, { recovery: !owner.temporaryOutputSnapshot })) return false;
  const linked = [];
  for (const item of items) {
    if (!item.output) continue;
    let output;
    try { output = await io.lstat(item.output); }
    catch (error) {
      if (error.code === 'ENOENT') continue;
      // An inaccessible output cannot be this alias when its saved inode or
      // device differs. Unknown or potentially matching identities stay guarded.
      const snapshot = item.outputSnapshot;
      if (snapshot && (snapshot.dev !== current.dev || snapshot.ino !== current.ino)) continue;
      throw error;
    }
    if (output.dev !== current.dev || output.ino !== current.ino) continue;
    // Do not refresh away evidence that the output changed before our cleanup.
    if (!output.isFile() || output.isSymbolicLink() || !sameSource(item.outputSnapshot, output)) return false;
    linked.push({ item, before: output });
  }
  const exact = await io.lstat(file, { bigint: true });
  await retryWindows(async attempt => {
    // Antivirus can hold a file briefly. Recheck it before each later attempt.
    if (attempt && !matchesCreation(await io.lstat(file, { bigint: true }), creationIdentity(exact))) throw new Error('Temporary output changed during cleanup.');
    await io.unlink(file);
  });
  for (const { item, before } of linked) {
    const after = await io.lstat(item.output);
    // Unlinking our alias changes ctime, not bytes, mtime or inode identity.
    if (after.isFile() && !after.isSymbolicLink() && ['dev', 'ino', 'size', 'mtimeMs'].every(key => before[key] === after[key])) {
      item.outputSnapshot = validateIdentity(after);
    }
  }
  return true;
}

async function cleanupInterrupted(items) {
  const warnings = [];
  for (const item of items) {
    if (!['Converting', 'Verifying', 'Publishing'].includes(item.status) || !item.temporaryOutput) continue;
    const temp = item.temporaryOutput;
    // Delete only the exact recorded application partial, never a directory or symlink.
    if (!/^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.partial\.mkv$/i.test(path.basename(temp)) || temp === item.file || temp === item.output) continue;
    try { await removeRecoveryTemp(temp, items); }
    catch (error) { if (error.code !== 'ENOENT') warnings.push(`Could not remove interrupted output: ${error.message}`); }
  }
  return warnings;
}
async function reconcileTemporary(item, items) {
  if (!item.temporaryOutput) return;
  const file = item.temporaryOutput;
  try {
    const removed = await removeRecoveryTemp(file, items);
    if (!removed) {
      await fs.lstat(file);
      // An uncertain legacy record or replacement is never deletion authority.
      // Keep its reference until the user reviews/removes this queue entry.
      throw new Error(`Previous temporary output could not be safely removed: ${file}. Original retained. Review the files or remove this queue entry before importing again.`);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Cannot retry while the previous temporary output remains recorded: ${error.message}`, { cause: error });
  }
  delete item.temporaryOutput;
  delete item.temporaryOutputSnapshot;
  delete item.temporaryOutputCreation;
}
// Scan explicitly supplied output roots once at startup. Only queue-recorded
// UUID partials qualify; unrecorded leftovers must be retained, not guessed at.
// Returns a deletion count; missing, disconnected or locked paths are harmless.
async function cleanupOrphanedTempFiles(outputDirectories, { io = fs, items = [] } = {}) {
  const roots = Array.isArray(outputDirectories) ? outputDirectories : [outputDirectories];
  const visited = new Set();
  let removed = 0;
  const walk = async directory => {
    if (!directory || !path.isAbsolute(directory)) return;
    const normalized = path.resolve(directory);
    if (visited.has(normalized)) return;
    visited.add(normalized);
    try {
      const stat = await io.lstat(normalized);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return;
      const entries = await io.readdir(normalized, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const file = path.join(normalized, entry.name);
        // Only scan explicitly supplied destinations, never an entire folder tree.
        if (entry.isDirectory()) continue;
        if (!entry.isFile() || !/^(?:\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.partial\.mkv|\.subtitle-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp)$/i.test(entry.name)) continue;
        try {
          if (await removeRecoveryTemp(file, items, io)) removed++;
        } catch { /* A locked or already removed file must not block startup. */ }
      }
    } catch { /* Missing/unavailable output directories need no user prompt. */ }
  };
  for (const root of roots) await walk(root);
  return removed;
}
module.exports = { preferencesDefaults, validatePreferences, statsDefaults, validateStats, recordJob, loadState, saveState, inspectInOrder, loadQueue, saveQueue, validateQueue, cleanupInterrupted, cleanupOrphanedTempFiles, removeRecoveryTemp, reconcileTemporary };
