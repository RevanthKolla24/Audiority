// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * engine.js
 * Runs FFmpeg and FFprobe in the Node.js background process. Main.js supplies jobs; policy.js supplies decisions. Guide: subprocesses and hashes; capabilities; inspection; verification; conversion; safe publication.
 */
const { spawn } = require('node:child_process');
// fs/promises lets disk operations be awaited instead of blocking the Node.js event loop.
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { planFile } = require('./policy');
const { sourceFormat } = require('./profiles');
const os = require('node:os');
const { resolveOutputDirectory } = require('./imports');
const { validatePreferences, preferencesDefaults } = require('./app-state');
const { sourceIdentity, sameSource, sameContent } = require('./source-safety');
const { checkSpace, outputLimit } = require('./batch-preflight');
const { audioOutputMap, compatibilityTitle } = require('./audio-output-map');
const { isGeneratedAc3, ac3ChecksumArgs, explainAc3Damage } = require('./generated-ac3');
const { compareCoverage, needsDecodedCoverage } = require('./audio-coverage');
const { verificationTimelines, compareTimeline } = require('./verification-timelines');
const { checkToolPair, checkPlanContract } = require('./tool-contract');
const { conversionActivity } = require('./conversion-activity');
const { publicationHelperPath, publishOutput, checkPublicationSupport, fileIdentity } = require('./publication');
const { reserveStaging, assertOwned, assertSnapshot, removeOwned, matchesCreation, changedOutput } = require('./staging');
const { checkNameHeadroom, availableOutputName, hasSeparator } = require('./output-names');
const { verifyCopiedStreams, copiedStreamMap } = require('./copied-streams');
const { prepareArtwork, artworkStreams, artworkTags } = require('./artwork');
const { mediaArguments } = require('./media-paths');
const { matroskaPlan } = require('./matroska-plan');
const { compareTiming } = require('./stream-timing');
const { coverageTolerance } = require('./audio-coverage');
const { hasStoredLength } = require('./stream-types');
const { isTimedVideo } = require('./stream-types');
const { ownedOutputTransport } = require('./owned-output');
const { watchParent } = require('./parent-watch');
const { reportsDamage, withoutVideoStartup, salvageArguments, verifySalvage } = require('./damaged-source');
// A title is a hint only for retained embedded subtitles, never audio or fonts.
function needsForcedSubtitleFlag(stream) {
  return stream.codec_type === 'subtitle' && /\bforced\b/i.test(stream.tags?.title || '') && stream.disposition?.forced !== 1;
}
// Verify a private copy before exposing its playback name. A collision is never overwritten.
async function publishSidecar(sidecar, target, { signal, io = fs, hash = hashFile, helperPath, onActivity = () => {} } = {}) {
  const before = await sourceIdentity(sidecar.file);
  const staging = await reserveStaging(path.dirname(target), { io, prefix: '.subtitle-', suffix: '.tmp', pin: before.size > 0 });
  const temp = staging.file;
  let reader, record;
  try {
    // Reserve our private name before writing so cleanup cannot remove a collision.
    const handle = staging.handle;
    let bytesDone = 0;
    const progress = new Transform({ transform(chunk, _encoding, callback) {
      try { bytesDone += chunk.length; onActivity({ bytesDone, totalBytes: before.size }); callback(null, chunk); }
      catch (error) { callback(error); }
    } });
    try { await pipeline(createReadStream(sidecar.file), progress, handle.createWriteStream(), { signal }); }
    finally { await handle.close().catch(() => {}); }
    reader = await io.open(temp, 'r');
    if (!matchesCreation(await reader.stat({ bigint: true }), staging.creation)) throw changedOutput();
    await assertOwned(temp, staging.creation, io);
    const expected = { identity: await sourceIdentity(temp), fileId: await fileIdentity(temp, io) };
    const digest = await hash(sidecar.file, signal);
    if (digest !== await hash(temp, signal)) throw new Error(`Subtitle copy verification failed: ${target}`);
    if (!sameSource(before, await sourceIdentity(sidecar.file))) throw new Error('Subtitle source changed during copying.');
    await assertSnapshot(temp, expected, io);
    const { published } = await publishOutput(temp, path.dirname(target), path.basename(target), { io, signal, helperPath, suffix: '', maxNames: 1, allowEmpty: true, expected });
    await assertSnapshot(target, published, io, { publication: true });
    record = { file: sidecar.file, output: target, identity: before, hash: digest };
    return record;
  } finally {
    try {
      try { await removeOwned(temp, staging.creation, io); }
      catch (error) {
        if (error.code !== 'ENOENT') {
          if (!record) throw new Error(`Subtitle publication failed; could not remove temporary file ${temp}: ${error.message}`, { cause: error });
          record.warning = `Subtitle published and verified, but temporary file cleanup failed: ${temp} — ${error.message}`;
        }
      }
    } finally { await staging.handle.close().catch(() => {}); await reader?.close().catch(() => {}); }
  }
}
// Accepts a path and cancellation signal; returns a SHA-256 fingerprint using bounded read chunks.
async function hashFile(file, signal) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of require('node:fs').createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex');
}
// Accepts an executable and argument array; returns a Promise for output or rejects on tool failure/cancellation.
function run(binary, args, { signal, onLine, onProgressLine, outputFd, outputTransport, inputStream, outputStream, progressTimeoutMs = 0, idleTimeoutMs = 0, maxOutputBytes = 32 * 1024 * 1024, maxLineBytes = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'));
    if (outputFd !== undefined && (!Number.isSafeInteger(outputFd) || outputFd < 0)) return reject(new Error('Invalid owned output descriptor.'));
    if (outputTransport !== undefined && (outputFd === undefined || ![ownedOutputTransport('win32'), ownedOutputTransport('darwin')].includes(outputTransport))) return reject(new Error('Invalid owned output transport.'));
    const transport = outputFd === undefined ? undefined : outputTransport || ownedOutputTransport();
    if (transport?.stdoutToFile && (outputStream || onLine)) return reject(new Error('Owned stdout output cannot also be read or piped.'));
    const stderrProgress = transport?.stdoutToFile && !!onProgressLine;
    if (![maxOutputBytes, maxLineBytes].every(value => Number.isSafeInteger(value) && value > 0)) return reject(new Error('Invalid tool output limit.'));
    if (!Number.isSafeInteger(progressTimeoutMs) || progressTimeoutMs < 0 ||
        (onProgressLine !== undefined && typeof onProgressLine !== 'function') ||
        (progressTimeoutMs > 0 && typeof onProgressLine !== 'function')) return reject(new Error('Invalid progress watchdog configuration.'));
    // spawn starts a separate OS process. An argument array avoids shell parsing of filenames.
    // Pipes let us read progress/errors; ignored stdin prevents the tool waiting for keyboard input.
    const child = spawn(binary, args, { windowsHide: true, stdio: [inputStream ? 'pipe' : 'ignore', transport?.stdoutToFile ? outputFd : 'pipe', 'pipe', ...(transport && !transport.stdoutToFile ? [onProgressLine ? 'pipe' : 'ignore', outputFd] : onProgressLine && !stderrProgress ? ['pipe'] : [])] });
    watchParent(child);
    let stdout = '', stderr = '', pending = '', progressPending = '', stderrPending = '', lineWork = Promise.resolve();
    // Incremental UTF-8 decoding preserves metadata characters split across chunks.
    if (!outputStream) child.stdout?.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let idleTimer, progressTimer, killTimer, timedOut = false, progressStalled = false, closed = false, callbackError, spawnError, outputBytes = 0;
    const terminate = () => {
      if (closed) return;
      child.kill();
      // A malformed tool/input must not hang cleanup by ignoring SIGTERM.
      if (!killTimer) killTimer = setTimeout(() => { child.kill('SIGKILL'); }, 1000);
    };
    const fail = error => { callbackError ||= error; terminate(); };
    child.stdout?.on('error', fail);
    child.stderr.on('error', fail);
    if (inputStream) { child.stdin.on('error', fail); inputStream.on('error', fail); inputStream.pipe(child.stdin); }
    if (outputStream) { outputStream.on('error', fail); child.stdout.pipe(outputStream); }
    const deliver = line => {
      if (callbackError) return;
      // UTF-8 needs at most three bytes per code unit, so short lines need no count.
      if (line.length * 3 > maxLineBytes && Buffer.byteLength(line) > maxLineBytes) { fail(new Error(`Tool output line exceeded ${maxLineBytes} bytes.`)); return; }
      try { return onLine(line); }
      catch (error) { fail(error); }
    };
    const activity = () => {
      if (!idleTimeoutMs) return;
      if (idleTimer) { idleTimer.refresh(); return; }
      idleTimer = setTimeout(() => { timedOut = true; terminate(); }, idleTimeoutMs);
    };
    const progressActivity = () => {
      if (!progressTimeoutMs) return;
      clearTimeout(progressTimer);
      progressTimer = setTimeout(() => { progressStalled = true; terminate(); }, progressTimeoutMs);
    };
    const deliverProgress = line => {
      if (callbackError || progressStalled || signal?.aborted) return;
      if (Buffer.byteLength(line) > maxLineBytes) { fail(new Error(`Tool progress line exceeded ${maxLineBytes} bytes.`)); return; }
      try {
        // The caller acknowledges advancing work, not just a repeated heartbeat.
        if (onProgressLine(line) === true) progressActivity();
      } catch (error) { fail(error); }
    };
    activity();
    progressActivity();
    const abort = terminate;
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout?.on('data', chunk => {
      activity();
      if (outputStream) return;
      if (callbackError || timedOut || signal?.aborted) return;
      if (!onLine) {
        outputBytes += Buffer.byteLength(chunk);
        if (outputBytes > maxOutputBytes) { fail(new Error(`Tool output exceeded ${maxOutputBytes} bytes.`)); return; }
        stdout += chunk;
      }
      else {
        pending += chunk;
        const lines = pending.split(/\r?\n/); pending = lines.pop();
        const deliverLines = async () => {
          for (const line of lines) {
            if (callbackError || signal?.aborted) break;
            const work = deliver(line);
            if (work?.then) await work;
          }
        };
        child.stdout.pause();
        lineWork = lineWork.then(deliverLines).catch(fail).finally(() => child.stdout.resume());
        if (Buffer.byteLength(pending) > maxLineBytes) { pending = ''; fail(new Error(`Tool output line exceeded ${maxLineBytes} bytes.`)); }
      }
    });
    const deliverStderr = line => {
      if (/^(?:frame|fps|stream_\d+_\d+_q|bitrate|total_size|out_time(?:_us|_ms)?|dup_frames|drop_frames|speed|progress)=/.test(line)) deliverProgress(line);
      else stderr = (stderr + line + '\n').slice(-24000);
    };
    child.stderr.on('data', chunk => {
      activity();
      if (!stderrProgress) { stderr = (stderr + chunk).slice(-24000); return; }
      if (callbackError || signal?.aborted) return;
      stderrPending += chunk;
      const lines = stderrPending.split(/\r?\n/); stderrPending = lines.pop();
      for (const line of lines) {
        if (Buffer.byteLength(line) > maxLineBytes) { fail(new Error(`Tool stderr line exceeded ${maxLineBytes} bytes.`)); break; }
        deliverStderr(line);
      }
      if (Buffer.byteLength(stderrPending) > maxLineBytes) { stderrPending = ''; fail(new Error(`Tool stderr line exceeded ${maxLineBytes} bytes.`)); }
    });
    if (onProgressLine && !stderrProgress) {
      child.stdio[3].setEncoding('utf8');
      child.stdio[3].on('data', chunk => {
        activity();
        if (callbackError || progressStalled || signal?.aborted) return;
        progressPending += chunk;
        const lines = progressPending.split(/\r?\n/); progressPending = lines.pop();
        for (const line of lines) deliverProgress(line);
        if (Buffer.byteLength(progressPending) > maxLineBytes) { progressPending = ''; fail(new Error(`Tool progress line exceeded ${maxLineBytes} bytes.`)); }
      });
      child.stdio[3].on('error', fail);
    }
    // Even spawn failures settle on close, so callers never clean up while a
    // successfully started process or one of its pipes is still alive.
    child.on('error', error => { spawnError = error; terminate(); });
    child.on('close', async (code, exitSignal) => {
      if (inputStream) { inputStream.unpipe(child.stdin); inputStream.removeListener('error', fail); }
      if (outputStream) { child.stdout.unpipe(outputStream); outputStream.removeListener('error', fail); }
      closed = true;
      clearTimeout(idleTimer);
      clearTimeout(progressTimer);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', abort);
      await lineWork;
      if (stderrProgress && stderrPending) deliverStderr(stderrPending);
      if (onLine && pending) { try { await deliver(pending); } catch (error) { callbackError ||= error; } }
      if (onProgressLine && progressPending) deliverProgress(progressPending);
      clearTimeout(progressTimer);
      const rejectWithExit = error => {
        error.toolInvocation = { binary, args: [...args] };
        error.toolOperations = [
          [/Error during demuxing|Error opening input|Error reading/i, 'reading-input'],
          [/Error while encoding|Error encoding|encoding failed/i, 'encoding-audio'],
          [/Error writing|Error submitting.*muxer|Error muxing/i, 'writing-output'],
          [/Error closing file/i, 'closing-output']
        ].filter(([pattern]) => pattern.test(stderr)).map(([, operation]) => operation);
        // Windows exposes negative FFmpeg AVERROR values as unsigned DWORDs.
        error.toolExit = { raw: Number.isInteger(code) ? code : null,
          signed: Number.isInteger(code) ? (code > 0x7fffffff && code <= 0xffffffff ? code - 0x100000000 : code) : null,
          signal: exitSignal || '' };
        reject(error);
      };
      if (signal?.aborted) rejectWithExit(new Error('Cancelled'));
      else if (spawnError) rejectWithExit(spawnError);
      else if (callbackError) rejectWithExit(callbackError);
      else if (progressStalled) rejectWithExit(new Error(`Verification stalled: no advancing tool progress for ${progressTimeoutMs / 1000} seconds. Check that the media drive is connected and readable.${stderr.trim() ? ` ${stderr.trim()}` : ''}`));
      else if (timedOut) rejectWithExit(new Error(`Verification stalled: no tool activity for ${idleTimeoutMs / 1000} seconds. Check that the media drive is connected and readable.${stderr.trim() ? ` ${stderr.trim()}` : ''}`));
      else if (code !== 0) {
        // For a damaged file show only what it means; the tool's own words stay on toolOutput for failure reports.
        const damaged = /^ffprobe/i.test(path.basename(binary)) && /Invalid data found|moov atom not found|EBML header parsing failed/i.test(stderr);
        const output = `Tool ${path.basename(binary)} exited with ${code}. ${stderr.trim() || 'No diagnostic output.'}`;
        const error = new Error(damaged ? 'This file can’t be read. It may be damaged or still downloading.' : output);
        if (damaged) error.toolOutput = output;
        // FFmpeg reports filesystem errors through stderr rather than the child exit code.
        // Only classify explicit disk-full diagnostics; do not guess from other I/O failures.
        if (/\bNo space left on device\b|\bThere is not enough space on the disk\b|\bDisk full\b/i.test(stderr)) error.code = 'ENOSPC';
        rejectWithExit(error);
      }
       else {
         resolve({ stdout, stderr });
       }
    });
  });
}

// Accepts encoder help text; returns supported sample rates and layouts advertised by this FFmpeg build.
function parseCapabilities(text) {
  return {
    layouts: (text.match(/Supported channel layouts:\s*([^\r\n]+)/)?.[1] || '').trim().split(/\s+/).filter(Boolean),
    rates: (text.match(/Supported sample rates:\s*([^\r\n]+)/)?.[1] || '').trim().split(/\s+/).map(Number).filter(Number.isFinite)
  };
}

class Engine {
  // Accepts executable paths; initializes this worker without starting any conversion.
  constructor(tools, { helperPath = publicationHelperPath() } = {}) {
    this.tools = tools; this.helperPath = helperPath; this.capabilities = null; this.profile = null; this.keepOriginal = false;
    this.mediaRun = async (binary, args, options) => {
      const result = await run(binary, mediaArguments(args), options);
      return { ...result, stderr: withoutVideoStartup(result.stderr) };
    };
  }
  // Replaceable, so that tests need not write gigabytes to reach it.
  outputLimit(item) { return outputLimit(item); }
  // Accepts global settings; stores original-retention behavior for later planning.
  setPreferences(preferences) { this.keepOriginal = !!preferences.keepOriginal; this.preferences = preferences; }
  // Profile language lists override global ones; an empty profile list inherits Settings.
  languageProfile(profile = this.profile) {
    if (profile?.languageMode === 'all') return { ...profile, allowedLanguages: [] };
    const options = profile?.languageMode === 'custom' || profile?.allowedLanguages?.length ? profile : this.preferences || {};
    return { ...profile, allowedLanguages: options.allowedLanguages || [], keepDefaultTrack: options.keepDefaultTrack ?? true };
  }
  plan(probe, copyOnly = [], profile = this.profile, leaveOut = false) {
    // Apply language selection independently of codec planning, including when no profile exists.
    const dropped = require('./policy').languageDrops(probe, this.languageProfile(profile)).filter(index => !copyOnly.includes(index));
    // Streams have already been filtered using the effective policy. Do not
    // apply a stale profile language list again inside codec planning.
    const codecProfile = profile ? { ...profile, allowedLanguages: [] } : null;
    const plan = planFile({ ...probe, streams: probe.streams.filter(s => !dropped.includes(s.index)) }, this.capabilities, codecProfile, { copyOnly });
    const container = matroskaPlan(probe, dropped, leaveOut);
    const videoOnly = !plan.tracks.length && probe.streams.some(isTimedVideo) && probe.streams.some(s => s.codec_type === 'audio');
    // Container limits matter only when a new file is needed; otherwise there is simply nothing to do.
    const needsConversion = plan.needsConversion || dropped.length > 0;
    if (!needsConversion && !plan.blocked && plan.tracks.length) Object.assign(container, { subtitleConversions: [], problems: [], omitted: [], canLeaveOut: false });
    const removed = [...dropped, ...container.omitted];
    return { ...plan, videoOnly, subtitleConversions: container.subtitleConversions, blocked: plan.blocked || container.problems.length > 0,
      omittedStreams: container.omitted, canLeaveOut: container.canLeaveOut,
      droppedStreams: removed, streamsToDrop: removed.map(index => `0:${index}`), needsConversion,
      warnings: [...plan.warnings, ...container.problems, ...(needsConversion && probe.audiorityHiddenStart ? [`This movie was trimmed without re-encoding. The ${probe.audiorityHiddenStart.toFixed(1)} seconds of video hidden before the cut will be visible in the new file. Original retained.`] : []), ...(videoOnly ? ['The language filter removes every audio track. This video will be silent.'] : []), ...(container.subtitleConversions.length ? ['MP4 text subtitles become SRT in the new file. Dialogue and timing are checked; styling may be lost.'] : []), ...(dropped.length ? [`Language filter removes ${dropped.length} embedded audio/subtitle stream(s).`] : [])] };
  }
  // Accepts resolved playback constraints; stores them for subsequent jobs.
  setProfile(profile) { this.profile = profile; }
  // Accepts an inspected job; refreshes its plan and returns the job, without converting media.
  retainOriginal(track, profile = this.profile) {
    // A mixed or assumed version must never be the only copy of that audio.
    if (track.keepsOriginal) return true;
    if (profile?.retentionMode === 'replace') return false;
    if (profile?.retentionMode === 'keep') return true;
    return !!(track.keepOriginal || this.keepOriginal);
  }
  replan(item, profile = this.profile) {
    if (item.trackSelection && !sameContent(item.trackSelection.identity, item.inspectionSnapshot)) {
      delete item.trackSelection;
      item.importWarnings = [...(item.importWarnings || []), 'Source changed since individual track choices were saved. Those choices were reset.'];
    }
    item.plan = this.plan(item.probe, item.trackSelection?.copyOnly || [], profile, !!item.trackSelection?.leaveOut);
    for (const track of item.plan.tracks) if (track.action !== 'copy') {
      track.keepOriginal = this.retainOriginal(track, profile);
      track.skipNormalization = !!item.trackSelection?.skipNormalization;
      if (track.skipNormalization) track.reason += ' Volume normalization disabled for this queued file.';
    }
    require('./audio-input-check').applyInputChecks(item.plan, item.probe, item.trackSelection?.replaceOriginal || []);
    return item;
  }
  // Inspects actual tool support; resolves when cached encoder capabilities are ready.
  async initialize({ signal } = {}) {
    this.contract = await checkToolPair(this.tools, this.mediaRun, parseCapabilities, { signal });
    this.capabilities = this.contract.capabilities;
    return this.capabilities;
  }
  // Uses this worker's executables; returns version strings for diagnostics.
  async toolVersions() {
    const versions = {};
    for (const [name, binary] of Object.entries(this.tools)) {
      try { versions[name] = (await run(binary, ['-version'], { idleTimeoutMs: 10000 })).stdout.split('\n')[0]; }
      catch (error) { versions[name] = `Unavailable (${error.code || error.name || 'tool error'})`; }
    }
    return versions;
  }
  async probe(file, signal, idleTimeoutMs = 0) {
    // Probe container, streams and chapters as JSON; -v error hides informational chatter.
    const result = await this.mediaRun(this.tools.ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-show_data_hash', 'sha256', '-of', 'json', file], { signal, idleTimeoutMs })
      .catch(error => { throw /not on whitelist/i.test(error.toolOutput || error.message) ? new Error('This is not a movie or audio format Audiority opens. Its contents do not match its file name.') : error; });
    return JSON.parse(result.stdout);
  }
  // Trimming an MP4 without re-encoding leaves the frames before the cut in the file and hides them.
  // MKV has no way to hide them, so measure how much would come back.
  async measureHiddenStart(file, probe, signal) {
    const video = probe.streams.find(isTimedVideo);
    if (!video || !probe.format?.format_name?.split(',').includes('mov')) return;
    const { parsePacket } = require('./packet-records');
    const result = await this.mediaRun(this.tools.ffprobe, ['-v', 'error', '-select_streams', String(video.index), '-read_intervals', '%+#1',
      '-show_packets', '-show_entries', 'packet=pts_time,flags', '-of', 'compact=p=0:nk=0', file], { signal, idleTimeoutMs: 120000 });
    const first = parsePacket(result.stdout.trim().split(/\r?\n/)[0]);
    const hidden = (Number(video.start_time) || 0) - first.pts;
    if (first.hidden && hidden > 0.04) probe.audiorityHiddenStart = hidden;
  }
  // A late stream may have no packets within FFprobe's initial analysis window.
  // Read a few real encoded frames instead of inferring the bitrate from the request.
  async completeAudioProbe(item, file, output, signal) {
    const audio = output.streams.filter(stream => stream.codec_type === 'audio');
    for (const { track, compatibility, ordinal } of audioOutputMap(item)) {
      if (track.action !== 'encode' || (track.keepOriginal && !compatibility)) continue;
      const stream = audio[ordinal];
      if (!stream || !['ac3', 'dts'].includes(stream.codec_name) || Number(stream.bit_rate) > 0) continue;
      const { Writable, Readable } = require('node:stream');
      const frames = [];
      let size = 0;
      const outputStream = new Writable({ write(chunk, _, done) {
        size += chunk.length;
        if (size > 256 * 1024) return done(new Error('Encoded audio probe exceeded its limit.'));
        frames.push(chunk);
        done();
      } });
      const format = stream.codec_name;
      await this.mediaRun(this.tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-map', '0:a:' + ordinal,
        '-c:a', 'copy', '-frames:a', '8', '-f', format, 'pipe:1'], { signal, idleTimeoutMs: 120000, outputStream });
      if (!size) throw new Error('No encoded audio frames for output track ' + (ordinal + 1) + '.');
      const result = await this.mediaRun(this.tools.ffprobe, ['-v', 'error', '-f', format, '-show_streams', '-of', 'json', 'pipe:0'],
        { signal, idleTimeoutMs: 120000, inputStream: Readable.from(frames) });
      const measured = JSON.parse(result.stdout).streams[0];
      if (measured?.codec_name === format) {
        stream.bit_rate = measured.bit_rate;
        if (!stream.channel_layout) stream.channel_layout = measured.channel_layout;
      }
    }
  }
  async inspectDtsCore(file, index, signal) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-core-'));
    try {
      const sample = path.join(directory, 'core.dts');
      // Select one absolute input stream, copy a two-second sample, strip extensions,
      // and force raw DTS output so we can inspect the legacy core's real properties.
      await this.mediaRun(this.tools.ffmpeg, ['-v', 'error', '-nostdin', '-i', file, '-map', `0:${index}`, '-frames:a', '128', '-c:a', 'copy', '-bsf:a', 'dca_core', '-f', 'dts', sample], { signal, idleTimeoutMs: 120000 });
      const probe = await this.probe(sample, signal, 120000);
      const core = probe.streams.find(s => s.codec_name === 'dts');
      if (!core || sourceFormat(core) !== 'dts' || !core.channel_layout) return null;
      return { channels: core.channels, layout: core.channel_layout, sampleRate: Number(core.sample_rate) };
    } catch (error) {
      if (signal?.aborted) throw error;
      // An unreadable source or a failed probe is inconclusive. Only cache
      // a negative result when a successful probe ruled out a usable core.
      return undefined;
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  }
  // AC-3 encoding decodes the full DTS stream and needs no core sample. Populate
  // missing samples lazily if a pending job later switches to another mode.
  async prepareDtsCores(file, probe, { signal, profile = this.profile } = {}) {
    if (profile?.conversionMode === 'dts-ac3' || profile && !profile.extractDtsCore && profile.conversionMode !== 'dts-core') return;
    for (const stream of probe.streams.filter(s => s.codec_type === 'audio' && sourceFormat(s) === 'dtshd')) {
      if (stream.audiorityCore !== undefined) continue;
      const core = await this.inspectDtsCore(file, stream.index, signal);
      if (core !== undefined) stream.audiorityCore = core;
    }
  }
  async inspect(file, { signal } = {}) {
    const inspectionSnapshot = await sourceIdentity(file);
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error('Please choose a file, not a folder.');
    await this.initialize({ signal });
    const probe = await this.probe(file, signal);
    await require('./audio-input-check').checkAudioInputs(this, file, probe, signal);
    await this.measureHiddenStart(file, probe, signal);
    await this.prepareDtsCores(file, probe, { signal });
    const { plan } = this.replan({ probe });
    if (!probe.streams.some(s => s.codec_type === 'audio')) throw new Error('No audio tracks found.');
    const subtitles = probe.streams.filter(s => s.codec_type === 'subtitle');
    const attachments = probe.streams.filter(s => s.codec_type === 'attachment');
    const fonts = attachments.filter(s => /\.(ttf|otf|ttc)$/i.test(s.tags?.filename || '') || /font|truetype|opentype/i.test(s.tags?.mimetype || ''));
    if (!sameContent(inspectionSnapshot, await sourceIdentity(file))) throw new Error('Source changed during inspection. Import it again once writing has finished.');
    const duration = Number(probe.format?.duration);
    return { file, inspectionSnapshot, name: path.basename(file), size: stat.size, duration: Number.isFinite(duration) && duration > 0 ? duration : 0, probe, plan,
      subtitleInfo: { count: subtitles.length, ass: subtitles.filter(s => ['ass', 'ssa'].includes(s.codec_name)).length, fonts: fonts.length, attachments: attachments.length } };
  }
  // Accepts job/output/signal; compares content and metadata with bounded parallel probes, throwing on mismatch.
  async verifyCopiedStreams(item, outputFile, signal, onVerification, outputProbe) {
    return verifyCopiedStreams(item, outputFile, outputProbe || await this.probe(outputFile, signal, 120000), { tools: this.tools, run: this.mediaRun, signal, onVerification });
  }
  // Hash complete extracted bitstreams, not just their initial probe properties.
  // The hash muxer streams packet payloads without writing another media copy.
  async verifyChangedAudio(item, outputFile, signal, onVerification = () => {}, coverage) {
    const entries = audioOutputMap(item).filter(entry => entry.track.action !== 'copy' &&
      (!entry.track.keepOriginal || entry.compatibility));
    if (!entries.length) return;
    for (const entry of entries.filter(entry => entry.track.action === 'extract')) {
      const digest = async (file, selector, extract) => {
        let lastTime;
        const result = await this.mediaRun(this.tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-i', file,
          '-map', selector, '-c:a', 'copy', ...(extract ? ['-bsf:a', 'dca_core'] : []),
          '-progress', 'pipe:3', '-stats_period', '1', '-nostats',
          '-f', 'hash', '-hash', 'sha256', 'pipe:1'], {
          signal, progressTimeoutMs: 300000, onProgressLine: line => {
            if (!/^out_time_us=-?\d+$/.test(line)) return false;
            const time = Number(line.slice(12));
            if (!Number.isSafeInteger(time) || (lastTime !== undefined && time <= lastTime)) return false;
            lastTime = time;
            onVerification(extract ? sourceLabel : outputLabel, { mediaTimeSeconds: time / 1e6, ...(item.duration > 0 ? { fraction: time / 1e6 / item.duration } : {}) });
            return true;
          }
        });
        const hash = result.stdout.trim();
        if (result.stderr.trim() || !/^SHA256=[a-f0-9]{64}$/i.test(hash) ||
            hash.toLowerCase() === `sha256=${crypto.createHash('sha256').digest('hex')}`) {
          throw new Error('Verification failed: DTS core could not be completely fingerprinted.');
        }
        return hash;
      };
      const sourceLabel = `Checking extracted audio ${entry.ordinal + 1}: source core`;
      const outputLabel = `Checking extracted audio ${entry.ordinal + 1}: output`;
      onVerification(sourceLabel);
      const before = await digest(item.file, `0:${entry.source.index}`, true);
      onVerification(sourceLabel, { done: true });
      onVerification(outputLabel);
      const after = await digest(outputFile, `0:a:${entry.ordinal}`, false);
      if (before !== after) throw new Error('Verification failed: extracted DTS core payload differs from source core.');
      onVerification(outputLabel, { done: true });
    }
    const decodedOutputs = new Set();
    if (entries.length) {
      coverage ||= await this.verifyCopiedStreams(item, outputFile, signal, onVerification);
      const outputAudio = coverage.outputProbe.streams.filter(stream => stream.codec_type === 'audio');
      const decoded = entries.filter(entry => !coverage.clock || needsDecodedCoverage(entry.source) ||
        !coverage.source.get(entry.source.index)?.complete || !coverage.output.get(outputAudio[entry.ordinal].index)?.complete);
      const timelines = await verificationTimelines();
      try {
        let beforeDecoded = new Map(), afterDecoded = new Map();
        if (decoded.length) {
          const { decodedAudio } = require('./decoded-audio');
          const progress = side => frames => onVerification(`Checking encoded audio: ${side} coverage · ${frames.toLocaleString()} frames decoded`);
          const stop = new AbortController(), decodeSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
          let failure;
          const decode = async (side, file, indices, ac3Indices) => {
            try {
              const result = await decodedAudio(this, file, indices, decodeSignal, timelines, side, progress(side), ac3Indices);
              onVerification(`Checking encoded audio: ${side} coverage`, { done: true });
              return result;
            } catch (error) { failure ||= explainAc3Damage(error); stop.abort(); throw failure; }
          };
          const source = () => decode('source', item.file, decoded.map(entry => entry.source.index));
          const output = () => decode('output', outputFile, decoded.map(entry => outputAudio[entry.ordinal].index),
            decoded.filter(isGeneratedAc3).map(entry => outputAudio[entry.ordinal].index));
          // Wait for both so no decoder outlives a failure in the other.
          const results = await Promise.allSettled([source(), output()]);
          if (failure) throw failure;
          [beforeDecoded, afterDecoded] = results.map(result => result.value);
        }
        let clock = coverage.clock;
        if (!clock && decoded.length && !item.probe.streams.some(stream => isTimedVideo(stream) && !(item.plan.droppedStreams || []).includes(stream.index))) {
          const entry = decoded[0], before = beforeDecoded.get(entry.source.index), after = afterDecoded.get(outputAudio[entry.ordinal].index);
          clock = { shift: after.first - before.first, tolerance: .002001 };
        }
        for (const entry of entries) {
          const actual = outputAudio[entry.ordinal], isDecoded = decoded.includes(entry);
          const before = isDecoded ? beforeDecoded.get(entry.source.index) : coverage.source.get(entry.source.index);
          const after = isDecoded ? afterDecoded.get(actual.index) : coverage.output.get(actual.index);
          const track = { ...entry.track, sampleRate: entry.track.sampleRate || Number(actual.sample_rate) };
          const tolerance = coverageTolerance(track, before.sampleRate || entry.source.sample_rate);
          compareCoverage(before, after, track, before.sampleRate || entry.source.sample_rate);
          if (isDecoded) {
            decodedOutputs.add(entry.ordinal);
            await compareTimeline(timelines.read(`source-${entry.source.index}`), timelines.read(`output-${actual.index}`),
              { shift: clock?.shift ?? after.first - before.first, tolerance: tolerance + (clock?.tolerance || 0), audio: true, signal });
          }
          if (clock) compareTiming(before, after, clock, tolerance, `changed audio stream ${entry.source.index}`);
          else throw new Error('Verification failed: relative audio timing could not be established. Original retained.');
        }
      } finally { await timelines.close(); }
    }
    const pendingDecode = entries.filter(entry => !decodedOutputs.has(entry.ordinal));
    if (!pendingDecode.length) { onVerification('Decoding changed audio across full duration…', { done: true }); return; }
    onVerification('Decoding changed audio across full duration…');
    const result = await this.mediaRun(this.tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-err_detect', 'explode',
      ...ac3ChecksumArgs(pendingDecode.filter(isGeneratedAc3).map(entry => `a:${entry.ordinal}`)), '-i', outputFile, ...pendingDecode.flatMap(entry => ['-map', `0:a:${entry.ordinal}`]),
      '-progress', 'pipe:1', '-nostats', '-f', 'null', '-'], {
      signal, idleTimeoutMs: 120000, onLine: line => {
        if (line.startsWith('out_time_us=')) {
          const elapsed = Number(line.slice(12)) / 1e6;
          onVerification('Decoding changed audio across full duration…',
            item.duration > 0 && Number.isFinite(elapsed) ? { fraction: elapsed / item.duration } : Number.isFinite(elapsed) ? { mediaTimeSeconds: elapsed } : undefined);
        }
      }
    }).catch(error => { throw explainAc3Damage(error); });
    if (result.stderr.trim()) throw new Error(`Verification failed: changed audio decode reported errors. ${result.stderr.trim()}`);
    onVerification('Decoding changed audio across full duration…', { done: true });
  }
  async testSample(item, position, { signal, preferences = this.preferences || preferencesDefaults(), registry } = {}) {
    if (item.plan.blocked || !item.plan.needsConversion || !item.plan.tracks.length) throw new Error('Choose a runnable job with audio.');
    await this.initialize({ signal });
    preferences = validatePreferences(preferences);
    checkPlanContract(this.contract, item, track => require('./audio-processing').audioFilters(track, preferences, this.profile));
    return require('./sample').testSample(this, item, position, { signal, preferences, registry, appendAudioOptions, verifyAudioPlan, decoderArguments });
  }
  // Accepts a planned job, folder and callbacks; returns verified output paths, warnings and size after publication.
  async convert(item, directory, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options) || arguments.length > 3) throw new TypeError('Conversion requires an options object.');
    let { signal, onProgress = () => {}, onVerification = () => {}, onStage = () => {}, onActivity = () => {}, onTemporaryOutput = async () => {}, onPublicationIntent = async () => {}, onPublished = async () => {}, preferences = preferencesDefaults() } = options;
    const started = performance.now(), timings = {};
    let executionPhase = 'preflight';
    const measure = async (name, operation) => {
      executionPhase = name;
      const start = performance.now();
      try { return await operation(); }
      finally { timings[name] = (performance.now() - start) / 1000; }
    };
    preferences = validatePreferences(preferences);
    // Use a local plan snapshot; never mutate the displayed queue during execution.
    item = { ...item, plan: { ...item.plan, tracks: item.plan.tracks.map(track => ({ ...track, keepOriginal: !track.replaceOriginal && track.action !== 'copy' && (track.keepsOriginal ? true : this.profile?.retentionMode === 'replace' ? false : this.profile?.retentionMode === 'keep' || !!(track.keepOriginal || preferences.keepOriginal)) })) } };
    require('./audio-input-check').applyInputChecks(item.plan, item.probe, item.trackSelection?.replaceOriginal || []);
    if (item.plan.blocked || item.plan.tracks.some(track => track.blocked)) throw new Error('Conversion blocked: the stream plan cannot be safely fulfilled. Review its warnings; no media was written.');
    if (!item.plan.needsConversion) return { skipped: true, reason: 'No convertible tracks; original unchanged.' };
    if (signal?.aborted) throw new Error('Cancelled');
    await this.initialize({ signal });
    checkPlanContract(this.contract, item, track => require('./audio-processing').audioFilters(track, preferences, this.profile));
    const sourceSnapshot = await sourceIdentity(item.file);
    if (item.inspectionSnapshot && !sameContent(item.inspectionSnapshot, sourceSnapshot)) throw new Error('Source changed since inspection. Remove and re-import this file before converting.');
    directory = await resolveOutputDirectory(directory, preferences.preserveFolders ? item.relativeDirectory || '' : '');
    const directoryStat = await fs.stat(directory);
    if (!directoryStat.isDirectory()) throw new Error('Output destination is not a folder.');
    await fs.access(directory, require('node:fs').constants.W_OK);
    const duration = item.duration;
    const basename = `${path.parse(item.name).name}${preferences.outputSuffix}`;
    checkNameHeadroom(basename, item.sidecars);
    await availableOutputName(directory, basename);
    await checkSpace(directory, item);
    await checkPublicationSupport(directory, { helperPath: this.helperPath, signal });
    let staging, temp, reader, artwork, conversionResult, conversionError;
    let publicationCleanupAttempted = false;
    // -i opens the source; -n refuses overwrite; -nostdin forbids interactive prompts.
    // -map 0 selects ALL streams from input zero, not just FFmpeg's automatic favorites.
    // Metadata/chapters come from input zero; -c copy avoids decoding/encoding by default.
    // -copyinkf keeps the frames before the first full picture, as in a recording that starts mid-scene.
    // Later per-audio options override copy. Extra mappings append compatibility streams,
    // so stream indices must be matched carefully during verification, not assumed unchanged.
    const args = ['-hide_banner', '-nostdin', '-v', 'warning', '-xerror', '-n', ...decoderArguments(item), '-i', item.file, '-map', '0', '-map_metadata', '0', '-map_chapters', '0', '-c', 'copy', '-copyinkf'];
    for (const stream of artworkStreams(item)) args.push('-map', `-0:${stream.index}`);
    // Negative absolute stream maps remove only selected audio/subtitle streams.
    for (const stream of item.plan.streamsToDrop || []) args.push('-map', `-${stream}`);
    const retainedSubtitles = item.probe.streams.filter(stream => stream.codec_type === 'subtitle' && !(item.plan.droppedStreams || []).includes(stream.index));
    retainedSubtitles.forEach((stream, outputIndex) => {
      if (item.plan.subtitleConversions?.includes(stream.index)) args.push(`-c:s:${outputIndex}`, 'subrip');
      // With no audio flags requested, FFmpeg picks a default subtitle itself. Ask for the source flags instead.
      // +forced adds one flag without clearing default, hearing_impaired, etc.
      // s:N is the retained subtitle ordinal, not the input's absolute index.
      const forced = needsForcedSubtitleFlag(stream);
      if (!item.plan.tracks.length) {
        const flags = Object.keys(stream.disposition || {}).filter(key => stream.disposition[key]);
        if (forced) flags.push('forced');
        args.push(`-disposition:s:${outputIndex}`, flags.join('+') || '0');
      } else if (forced) args.push(`-disposition:s:${outputIndex}`, '+forced');
    });
    const duplicated = appendAudioOptions(args, item, preferences, this.profile);
    // Keep added audio with the other audio tracks instead of after the subtitles.
    // Subtitle order is unchanged, so the s:N options above still match.
    if (duplicated.length && retainedSubtitles.length) {
      args.push('-map', '-0:s');
      for (const stream of retainedSubtitles) args.push('-map', `0:${stream.index}`);
    }
    // Put attachments after appended compatibility audio. Newer Matroska muxers
    // can mis-handle attachment streams interleaved before those added tracks.
    if (duplicated.length && item.probe.streams.some(s => s.codec_type === 'attachment')) {
      args.push('-map', '-0:t');
      for (const stream of item.probe.streams.filter(s => s.codec_type === 'attachment')) args.push('-map', `0:${stream.index}`);
    }
    // Explicitly retain attachment codecs even when appended audio changes stream order.
    const outputTransport = ownedOutputTransport();
    args.push('-c:t', 'copy');
    const salvage = !!item.trackSelection?.salvage;
    let sourceDamaged = false;
    const conversionContext = { outputTransport: outputTransport.name, sourceBytes: sourceSnapshot.size,
      sourceDurationSeconds: Number.isFinite(duration) && duration >= 0 ? duration : 0, lastMediaTimeSeconds: 0, outputBytes: 0 };
    const progressHistory = [];
    let lastProgressActivityAt = performance.now();
    const rememberProgress = (force = false) => {
      const now = performance.now(), previous = progressHistory.at(-1);
      if (!force && previous && now / 1000 - started / 1000 - previous.elapsedSeconds < 5) return;
      progressHistory.push({ elapsedSeconds: (now - started) / 1000, mediaTimeSeconds: conversionContext.lastMediaTimeSeconds,
        outputBytes: conversionContext.outputBytes, lastActivitySecondsAgo: (now - lastProgressActivityAt) / 1000 });
      if (progressHistory.length > 32) progressHistory.shift();
    };
    const activity = conversionActivity(onActivity, { duration });
    try {
      if (artworkStreams(item).length) {
        executionPhase = 'artwork';
        onStage('Converting', 'Preserving embedded artwork…');
        activity.start('artwork');
        artwork = await prepareArtwork(item, { tools: this.tools, run: this.mediaRun, signal });
        const attachments = item.probe.streams.filter(stream => stream.codec_type === 'attachment' && !(item.plan.droppedStreams || []).includes(stream.index));
        artwork.entries.forEach((entry, ordinal) => {
          args.push('-attach', entry.file);
          for (const [key, value] of Object.entries(entry.tags)) args.push(`-metadata:s:t:${attachments.length + ordinal}`, `${key}=${value}`);
        });
      }
      const limit = this.outputLimit(item);
      args.push('-fs', String(limit), '-progress', outputTransport.progressUrl, '-nostats', ...outputTransport.args);
      staging = await reserveStaging(directory);
      temp = staging.file;
      // Persist ownership before a child can write, and pass the owned open
      // file to FFmpeg rather than asking it to open a guessable pathname.
      await onTemporaryOutput(temp, undefined, staging.creation);
      await assertOwned(temp, staging.creation);
      onStage('Converting', 'Writing temporary MKV…');
      activity.start('conversion');
      const progressLine = line => {
        const previousTime = conversionContext.lastMediaTimeSeconds, previousBytes = conversionContext.outputBytes;
        if (line.startsWith('out_time_us=')) {
          const elapsed = Number(line.slice(12));
          if (Number.isFinite(elapsed)) conversionContext.lastMediaTimeSeconds = Math.max(conversionContext.lastMediaTimeSeconds, elapsed / 1e6);
          if (Number.isFinite(elapsed)) activity.advance({ mediaTimeSeconds: Math.max(0, elapsed / 1e6) });
          if (Number.isFinite(elapsed)) onProgress(Number.isFinite(duration) && duration > 0 ? Math.min(0.99, conversionContext.lastMediaTimeSeconds / duration) : 0);
        }
        if (line.startsWith('total_size=')) { const bytesDone = Number(line.slice(11)); if (Number.isSafeInteger(bytesDone) && bytesDone >= 0) { conversionContext.outputBytes = Math.max(conversionContext.outputBytes, bytesDone); activity.advance({ bytesDone }); } }
        if (conversionContext.lastMediaTimeSeconds > previousTime || conversionContext.outputBytes > previousBytes) lastProgressActivityAt = performance.now();
        if (line.startsWith('progress=')) rememberProgress(line === 'progress=end');
      };
      conversionContext.invocation = { binary: this.tools.ffmpeg, args: mediaArguments(salvage ? salvageArguments(args) : args) };
      const written = await measure('conversion', () => this.mediaRun(this.tools.ffmpeg, salvage ? salvageArguments(args) : args, { signal, outputFd: staging.handle.fd, outputTransport,
        ...(outputTransport.stdoutToFile ? { onProgressLine: progressLine } : { onLine: progressLine }) }));
      sourceDamaged = reportsDamage(written.stderr);
      if (signal?.aborted) throw new Error('Cancelled');
      reader = await fs.open(temp, 'r');
      if (!matchesCreation(await reader.stat({ bigint: true }), staging.creation)) throw changedOutput();
      await assertOwned(temp, staging.creation);
      // FFmpeg stops at the limit without reporting an error, so what it wrote is incomplete.
      if ((await reader.stat()).size >= limit) throw Object.assign(new Error('The new file grew far larger than expected, so it was stopped. The original is unchanged.'), { code: 'EOUTPUT_LIMIT' });
      // Close the writer before snapshotting: Windows can defer last-write
      // timestamps until the last writable handle closes.
      await staging.handle.close();
      const expected = { identity: await sourceIdentity(temp), fileId: await fileIdentity(temp) };
      // Persist the completed partial's identity before verification. Interrupted
      // writes without a saved identity are retained rather than guessed at.
      await onTemporaryOutput(temp, expected.identity, staging.creation);
      await assertSnapshot(temp, expected);
      // Process exit, not its final timestamp, starts verification. Complete is sent only after publication.
      onProgress(0.99);
      onStage('Verifying', 'Checking output structure…');
      activity.start('verification');
      const trackVerification = require('./verification-progress').verificationPhases({
        integrity: 2,
        changedAudio: item.plan.tracks.filter(track => track.action === 'extract').length * 2 + 3,
        subtitle: 0, attachment: 0
      });
      const reportVerification = onVerification;
      let lastVerificationLabel = '';
      const verificationActivity = new Map();
      onVerification = (label, progress) => {
        const key = label.split(' · ')[0], measured = progress?.fraction ?? progress?.mediaTimeSeconds;
        if (label !== lastVerificationLabel || progress?.done || Number.isFinite(measured) && measured > (verificationActivity.get(key) ?? -Infinity)) activity.touch();
        if (Number.isFinite(measured)) verificationActivity.set(key, Math.max(measured, verificationActivity.get(key) ?? -Infinity));
        lastVerificationLabel = label; reportVerification(label, trackVerification(key, progress));
      };
      onVerification('Checking output structure…');
      const output = await measure('structure', async () => {
        let probe;
        try {
          probe = await this.probe(temp, signal, 120000);
          await this.completeAudioProbe(item, temp, probe, signal);
        } catch (error) {
          // Say which file could not be read. The tool's own words stay on toolOutput.
          if (error.toolOutput) Object.assign(error, { message: 'The new file could not be checked. The original is unchanged.', newFileUnreadable: true });
          throw error;
        }
        verifyOutput(salvage ? { ...item, duration: 0 } : item, probe);
        return probe;
      });
      // Legacy separate stage keys remain readable; these scans are now combined.
      timings.video = 0; timings.subtitlesAndAttachments = 0;
      // A damaged source cannot be compared packet by packet, so only the new file is checked.
      const coverage = salvage ? { packetScans: 0 } : await measure('integrity', () => this.verifyCopiedStreams(item, temp, signal, onVerification, output));
      if (!salvage && !hasStoredLength(item.probe)) verifyScannedLength(item, output, coverage.sourceTiming);
      const salvageWarning = await measure('audio', async () => salvage ? verifySalvage(this, item, temp, { signal, onVerification })
        : this.verifyChangedAudio(item, temp, signal, onVerification, coverage));
      const conversionReport = require('./conversion-report').conversionReport(item, output, preferences, this.profile);
      const unconfirmedPcmLayout = copiedStreamMap(item, output).some(({ source, output: actual, type }) =>
        type === 'audio' && source.codec_name?.startsWith('pcm_') && source.channels > 2 && source.channel_layout && actual.channel_layout !== source.channel_layout);

      await assertSnapshot(temp, expected);
      if (!sameContent(sourceSnapshot, await sourceIdentity(item.file))) throw new Error('Source changed during processing. Output was not published; re-import the source.');
      executionPhase = 'publication';
      onStage('Publishing', 'Publishing verified output…');
      activity.start('publication');
      const publicationStarted = performance.now();
      const { destination, published } = await publishOutput(temp, directory, basename, { signal, helperPath: this.helperPath, onIntent: onPublicationIntent, expected });
      // NTFS can defer the change time from removing a hard link until the
      // last reader of the private name closes. Keep the handle through
      // cleanup, then recheck the verified file before saving its identity.
      publicationCleanupAttempted = true;
      let cleanupWarning;
      try { await removeOwned(temp, staging.creation); }
      catch (error) {
        if (error.code !== 'ENOENT') cleanupWarning = `Media published and verified, but temporary file cleanup failed: ${temp} — ${error.message}`;
      }
      await reader.close();
      reader = undefined;
      await assertSnapshot(destination, published, fs, { publication: true });
      const outputSnapshot = await sourceIdentity(destination);
      // Cleanup trouble must not prevent the published destination being recorded.
      const temporaryOutputSnapshot = cleanupWarning ? await sourceIdentity(temp).catch(() => undefined) : undefined;
      await onPublished({ output: destination, outputSnapshot,
        ...(temporaryOutputSnapshot ? { temporaryOutputSnapshot } : {}) });
      const warnings = [...item.plan.warnings, ...(item.importWarnings || [])];
      if (unconfirmedPcmLayout) warnings.push('Original PCM samples were preserved, but their speaker layout cannot be confirmed in MKV. Source retained.');
      if (cleanupWarning) warnings.push(cleanupWarning);
      if (salvage) warnings.push(salvageWarning);
      // Publish each matching external subtitle without overwriting anything.
      // Sidecar failures do not invalidate a verified media output; report them.
      const sidecars = [];
      const verifiedSidecars = [];
      for (const sidecar of item.sidecars || []) {
        if (signal?.aborted) { warnings.push('Cancelled during external subtitle copy; media output is complete.'); break; }
        try {
          if (typeof sidecar.suffix !== 'string' || hasSeparator(sidecar.suffix) || !/^(\.[\s\S]+)?\.(ass|ssa|srt)$/i.test(sidecar.suffix)) throw new Error('Unsafe subtitle suffix.');
          const target = path.join(directory, `${path.parse(destination).name}${sidecar.suffix}`);
          onStage('Publishing', 'Copying external subtitles…');
          activity.start('subtitles', (await fs.stat(sidecar.file)).size);
          const record = await publishSidecar(sidecar, target, { signal, helperPath: this.helperPath, onActivity: update => activity.advance(update) });
          verifiedSidecars.push(record);
          if (record.warning) warnings.push(record.warning);
          sidecars.push(target);
        } catch (error) { warnings.push(`External subtitle not copied/verified: ${path.basename(sidecar.file)} — ${error.code === 'EEXIST' ? 'A subtitle with that name already exists. It was left unchanged.' : error.message}`); }
      }
      timings.publication = (performance.now() - publicationStarted) / 1000;
      timings.total = (performance.now() - started) / 1000;
      onProgress(1);
      await assertSnapshot(destination, { identity: outputSnapshot, fileId: published.fileId });
      conversionResult = { protectSource: unconfirmedPcmLayout || salvage, output: destination, warnings, sidecars, verifiedSidecars, sourceSnapshot, outputSnapshot, outputBytes: outputSnapshot.size, timings, verificationMetrics: { packetScans: coverage.packetScans }, conversionReport };
      return conversionResult;
    } catch (error) {
      if (/audio coverage has missing|changed audio.*timing changed/.test(error.message) &&
          item.plan.tracks.some(track => require('./audio-processing').audioFilters(track, preferences, this.profile).some(filter => filter.startsWith('dynaudnorm=')))) error.code = 'EAUDIO_NORMALIZATION_TIMING';
      if (!error.code && !salvage && !signal?.aborted && ['conversion', 'structure', 'integrity', 'audio'].includes(executionPhase) && (sourceDamaged || !error.newFileUnreadable && reportsDamage(error.toolOutput || error.message))) error.code = 'EDAMAGED_SOURCE';
      conversionError = error;
      rememberProgress(true);
      conversionContext.phase = executionPhase;
      conversionContext.progressHistory = progressHistory;
      error.conversionContext = conversionContext;
      error.timings = { ...timings, total: (performance.now() - started) / 1000 };
      if (error.publicationUnpublished === false) publicationCleanupAttempted = true;
      if (!signal?.aborted && !publicationCleanupAttempted && !error.newFileUnreadable && error.code !== 'EOUTPUT_LIMIT') error.message += ' Temporary output was not published and is scheduled for cleanup; source media was not modified.';
      throw error;
    } finally {
      activity.close();
      // A second unlink after snapshotting would change the hard-linked output's
      // ctime. Leave a failed cleanup for startup rather than invalidating identity.
      if (staging && !publicationCleanupAttempted) await removeOwned(temp, staging.creation).catch(() => {});
      await staging?.handle.close().catch(() => {});
      await reader?.close().catch(() => {});
      await artwork?.close().catch(error => {
        const warning = `Temporary artwork cleanup failed: ${error.message}`;
        if (conversionError) conversionError.message += ` ${warning}`;
        else conversionResult?.warnings.push(warning);
      });
    }
  }
}

// FFmpeg loses frames when several threads decode ALAC or FLAC from a trimmed MP4. One thread is still
// far faster than playback, and video is never decoded.
function decoderArguments(item) {
  return item.probe.format?.format_name?.split(',').includes('mov') ? ['-threads', '1'] : [];
}
// Samples and full conversions share the exact audio mappings, filters and dispositions.
function appendAudioOptions(args, item, preferences, profile) {
  let addedAudioCount = 0;
  const duplicated = item.plan.tracks.map((track, i) => track.keepOriginal && track.action !== 'copy' ? i : -1).filter(i => i >= 0);
  // Explicit defaults prevent the muxer from silently choosing the first audio
  // when filtering removed the original default (including copy-only jobs).
  for (const entry of audioOutputMap(item)) {
    const { source } = entry;
    const flags = Object.entries(source.disposition || {}).filter(([key, value]) => key !== 'default' && value).map(([key]) => key);
    if (entry.default) flags.push('default');
    args.push(`-disposition:a:${entry.ordinal}`, flags.join('+') || '0');
  }
  item.plan.tracks.forEach((track, i) => {
    if (track.action === 'copy') return;
    const targetIndex = track.keepOriginal ? item.plan.tracks.length + addedAudioCount++ : i;
    if (track.keepOriginal) {
      args.push('-map', `0:${track.index}`);
      args.push(`-metadata:s:a:${targetIndex}`, `title=${compatibilityTitle(track)}`);
    }
    // A bitstream filter removes DTS extensions without decoding/re-encoding the legacy core.
    if (track.action === 'extract') { args.push(`-bsf:a:${targetIndex}`, 'dca_core'); return; }
    if (track.action !== 'encode') return;
    args.push(`-c:a:${targetIndex}`, track.codec);
    if (preferences.threads) args.push(`-threads:a:${targetIndex}`, String(preferences.threads));
    if (track.codec === 'dca') args.push(`-strict:a:${targetIndex}`, 'experimental');
    if (track.bitrate) args.push(`-b:a:${targetIndex}`, track.bitrate);
    if (track.sampleRate) args.push(`-ar:a:${targetIndex}`, String(track.sampleRate));
    const filters = require('./audio-processing').audioFilters(track, preferences, profile);
    if (filters.length) args.push(`-filter:a:${targetIndex}`, filters.join(','));
    // Explicit layout prevents automatic downmixing to another encoder layout.
    args.push(`-channel_layout:a:${targetIndex}`, track.layout);
  });
  return duplicated;
}

function verifyAudioPlan(item, output) {
  const sourceStreams = item.probe.streams;
  const added = item.plan.tracks.filter(t => t.keepOriginal && t.action !== 'copy').length;
  const audio = output.streams.filter(s => s.codec_type === 'audio');
  if (audio.length !== item.plan.tracks.length + added) throw new Error('Verification failed: audio track count changed.');
  for (const entry of audioOutputMap(item)) {
    const actual = audio[entry.ordinal];
    if (Number(!!actual.disposition?.default) !== entry.default) throw new Error(`Verification failed: default audio flag changed for output track ${entry.ordinal + 1}.`);
    if ((actual.tags?.language || 'und') !== entry.language || (actual.tags?.title || '') !== entry.title) throw new Error(`Verification failed: audio language/title changed for output track ${entry.ordinal + 1}.`);
  }
  let addedIndex = item.plan.tracks.length;
  for (const [i, track] of item.plan.tracks.entries()) {
    if (track.keepOriginal && track.action !== 'copy') {
      const source = sourceStreams.find(s => s.index === track.index);
      if (audio[i].codec_name !== source.codec_name || audio[i].channels !== source.channels || audio[i].sample_rate !== source.sample_rate || (audio[i].tags?.language || 'und') !== (source.tags?.language || 'und') || (audio[i].tags?.title || '') !== (source.tags?.title || '')) throw new Error('Verification failed: retained original audio properties changed.');
    }
    const actual = track.keepOriginal && track.action !== 'copy' ? audio[addedIndex++] : audio[i];
    const expectedCodec = track.codec === 'dca' ? 'dts' : track.codec;
    if (actual.codec_name !== expectedCodec || actual.channels !== track.channels) throw new Error(`Verification failed: codec or channel count changed for audio track ${i + 1}.`);
    const original = sourceStreams.find(stream => stream.codec_type === 'audio' && stream.index === track.index);
    if (track.action === 'copy' && Number(original?.sample_rate) > 0 && Number(actual.sample_rate) !== Number(original.sample_rate)) throw new Error(`Verification failed: copied audio sample rate changed for track ${i + 1}.`);
    if (track.action === 'encode' && track.sampleRate && Number(actual.sample_rate) !== Number(track.sampleRate)) throw new Error(`Verification failed: sample rate changed for audio track ${i + 1}.`);
    if (track.action === 'encode' && ['ac3', 'dca', 'dts'].includes(track.codec) && track.bitrate) {
      const requested = String(track.bitrate).match(/^(\d+(?:\.\d+)?)([kKmM]?)$/);
      const bitrate = requested ? Number(requested[1]) * ({ k: 1000, m: 1000000 }[requested[2].toLowerCase()] || 1) : NaN;
      if (!Number.isFinite(bitrate) || Number(actual.bit_rate) !== bitrate) throw new Error(`Verification failed: ${track.codec === 'ac3' ? 'AC-3' : 'DTS'} bitrate differs from the requested ${track.bitrate}.`);
    }
    if (track.action === 'extract' && (sourceFormat(actual) !== 'dts' || Number(actual.sample_rate) !== track.sampleRate)) throw new Error('Verification failed: extracted DTS core properties differ from plan.');
    // Matroska PCM often omits a layout field; its two-channel output uses
    // standard interleaved left/right order. Never infer multichannel layouts.
    const actualLayout = require('./audio-formats').audioLayout(actual);
    // MKV does not store the layout of copied surround PCM. The samples are still compared, and the
    // finished job says the layout cannot be confirmed and keeps the original.
    if (track.action === 'copy' && actual.codec_name.startsWith('pcm_') && actual.channels > 2 && !actualLayout) continue;
    if (track.layout && actualLayout !== track.layout) throw new Error(`Verification failed: channel layout changed for audio track ${i + 1}.`);
  }
}

// Accepts source job and output probe data; throws if stream counts, audio properties or duration disagree.
function verifyOutput(item, output) {
  verifyContainerMetadata(item.probe, output);
  const sourceStreams = item.probe.streams.filter(s => !(item.plan.droppedStreams || []).includes(s.index));
  const added = item.plan.tracks.filter(t => t.keepOriginal && t.action !== 'copy').length;
  if (output.streams.length !== sourceStreams.length + added) throw new Error('Verification failed: stream count changed.');
  verifyAudioPlan(item, output);
  const covers = new Set(artworkStreams(item).map(stream => stream.index));
  for (const { source, output: copy, type } of copiedStreamMap(item, output).filter(entry => entry.type !== 'audio')) {
    if (copy.codec_name !== (item.plan.subtitleConversions?.includes(source.index) ? 'subrip' : source.codec_name)) throw new Error('Verification failed: a copied stream changed.');
    if (type === 'subtitle' && needsForcedSubtitleFlag(source) && copy.disposition?.forced !== 1) throw new Error('Verification failed: expected forced subtitle flag is missing.');
    const actualTags = Object.fromEntries(Object.entries(copy.tags || {}).map(([key, value]) => [key.toLowerCase(), value]));
    if (covers.has(source.index) && (copy.disposition?.attached_pic !== 1 || Object.entries(artworkTags(source)).some(([key, value]) => !['duration', 'encoder'].includes(key.toLowerCase()) && actualTags[key.toLowerCase()] !== value))) throw new Error('Verification failed: cover artwork attachment or metadata changed.');
  }
  const outputDuration = Number(output.format?.duration);
  // MKV cannot hide the frames an MP4 trim leaves before its start, so they add to the length. The
  // writer can count that stretch twice in the header when the hidden part of an audio track is copied too.
  const hidden = item.probe.audiorityHiddenStart || 0;
  const reappeared = hidden > 0 && outputDuration >= item.duration && outputDuration <= item.duration + 2 * hidden + 1;
  const durationTolerance = Math.max(1, item.duration * .001);
  const clockShift = Number(output.format?.start_time || 0) - Number(item.probe.format?.start_time || 0);
  // Filtering can intentionally remove the longest stream. Some containers also
  // report end PTS as duration after a common timestamp shift. The full packet
  // and per-track coverage checks below remain authoritative for those cases.
  // A guessed length is not compared here. The packet scan gives the real one later.
  if (item.duration && hasStoredLength(item.probe) && !reappeared && !item.plan.droppedStreams?.length && !item.plan.subtitleConversions?.length &&
      (!Number.isFinite(outputDuration) || Math.abs(outputDuration - item.duration) > durationTolerance && Math.abs(outputDuration - item.duration - clockShift) > durationTolerance)) throw new Error('Verification failed: output duration differs from input.');
}

// For sources without a stored length: the new file must be as long as the packets read from the source.
function verifyScannedLength(item, output, timing) {
  const spans = item.plan.tracks.map(track => timing.get(track.index)).map(state => state.end - state.first);
  const expected = Math.max(...spans), actual = Number(output.format?.duration);
  if (!Number.isFinite(expected) || !(expected > 0) || !Number.isFinite(actual) || Math.abs(actual - expected) > Math.max(1, expected * .001)) throw new Error('Verification failed: output duration differs from input.');
}

// Muxer-written encoder/duration tags are not user metadata. Preserve all other
// source global/chapter tags case-insensitively; Matroska normalizes tag spelling.
function verifyContainerMetadata(source, output) {
  // FFmpeg's ff_mkv_metadata_conv maps only these generic/native aliases.
  const aliases = { lead_performer: 'performer', part_number: 'track' };
  const creationTime = value => {
    // Explicit timezone and calendar validation avoid Date.parse silently fixing
    // invalid dates or interpreting timezone-less values in the host timezone.
    const match = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/i);
    if (!match) return value;
    const [, year, month, day, hour, minute, second, fraction = '', zone] = match;
    const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== `${year}-${month}-${day}T${hour}:${minute}:${second}`) return value;
    let offset = 0;
    if (zone.toUpperCase() !== 'Z') {
      const parts = zone.slice(1).replace(':', '');
      const hours = Number(parts.slice(0, 2)), minutes = Number(parts.slice(2));
      if (hours > 23 || minutes > 59) return value;
      offset = (hours * 60 + minutes) * 60000 * (zone[0] === '+' ? 1 : -1);
    }
    // FFmpeg timestamps have microsecond precision. Truncate excess fractional
    // digits explicitly, without discarding meaningful sub-millisecond changes.
    return BigInt(date.getTime() - offset) * 1000n + BigInt(fraction.padEnd(6, '0').slice(0, 6));
  };
  const tags = value => {
    const normalized = new Map();
    for (const [key, raw] of Object.entries(value || {})) {
      // The MKV writer stores spaces as underscores.
      const lower = key.toLowerCase().replaceAll(' ', '_'), canonical = Object.hasOwn(aliases, lower) ? aliases[lower] : lower;
      const entry = canonical === 'creation_time' ? creationTime(raw) : raw;
      if (!normalized.has(canonical)) normalized.set(canonical, []);
      normalized.get(canonical).push(entry);
    }
    return normalized;
  };
  const checkTags = (before, after) => {
    const actual = tags(after);
    for (const [key, values] of actual) if (values.some(value => value !== values[0])) throw new Error(`Verification failed: conflicting metadata aliases (${key}).`);
    for (const [key, values] of tags(before)) {
      if (['encoder', 'encoding_tool', 'duration', 'major_brand', 'minor_version', 'compatible_brands'].includes(key)) continue;
      // Two source names can share one MKV field, which then holds one of their values.
      const kept = name => actual.has(name) && values.includes(actual.get(name)[0]);
      // A language ending may come back as the other code for the same language, such as fra and fre.
      const language = key.match(/^(.+)-[a-z]{2,3}$/)?.[1];
      if (!kept(key) && !(language && [...actual.keys()].some(name => (name === language || name.startsWith(`${language}-`) && /^[a-z]{3}$/.test(name.slice(language.length + 1))) && kept(name)))) throw new Error(`Verification failed: container/chapter metadata changed (${key}).`);
    }
  };
  checkTags(source.format?.tags, output.format?.tags);
  // Copying moves every stream so the file starts at zero, and chapters move with them.
  const start = Number(source.format?.start_time) || 0, moved = (Number(output.format?.start_time) || 0) - start;
  const after = output.chapters || [], before = (source.chapters || []).filter(chapter => !(Number(chapter.end_time) < start));
  if (before.length !== after.length) throw new Error('Verification failed: chapter count changed.');
  const timed = shift => before.every((chapter, index) => ['start_time', 'end_time'].every(key =>
    Math.abs(Math.max(0, Number(chapter[key]) + shift) - Number(after[index][key])) <= 0.002));
  if (![-start, moved].some(timed)) throw new Error('Verification failed: chapter timing changed.');
  before.forEach((chapter, index) => checkTags(chapter.tags, after[index].tags));
}

module.exports = { Engine, run, parseCapabilities, verifyOutput, hashFile, publishOutput, publishSidecar };
