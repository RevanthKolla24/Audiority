const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { audioOutputMap } = require('./audio-output-map');
const { audioCoverage } = require('./audio-coverage');
const { packetTiming, timingTolerance, clockReference, compareTiming } = require('./stream-timing');
const { coverageTolerance, needsDecodedCoverage } = require('./audio-coverage');
const { streamReference, filteredReference } = require('./stream-reference');
const { isAttachedPicture, isPlayableStream } = require('./stream-types');
const { verificationTimelines, compareTimeline, comparePacketTimeline } = require('./verification-timelines');

const videoFields = ['codec_name', 'width', 'height', 'pix_fmt', 'extradata_hash', 'color_range', 'color_space', 'color_transfer', 'color_primaries'];
const subtitleTags = ['language', 'title', 'filename', 'mimetype'];
function sameFields(before, after, fields) { return fields.every(field => field === 'language' ? (before[field] || 'und') === (after[field] || 'und') : before[field] === after[field]); }
function copiedStreamMap(item, outputProbe) {
  const result = [];
  for (const type of ['video', 'subtitle', 'attachment']) {
    const before = item.probe.streams.filter(stream => stream.codec_type === type && !(item.plan.droppedStreams || []).includes(stream.index));
    let after = outputProbe.streams.filter(stream => stream.codec_type === type);
    if (before.length !== after.length) throw new Error(`Verification failed: copied ${type} count changed.`);
    if (type === 'video' && before.filter(isAttachedPicture).length === after.filter(isAttachedPicture).length &&
        before.filter(isAttachedPicture).every((stream, ordinal) => stream.codec_name === after.filter(isAttachedPicture)[ordinal].codec_name)) {
      const artwork = after.filter(isAttachedPicture), video = after.filter(stream => !isAttachedPicture(stream));
      after = before.map(stream => (isAttachedPicture(stream) ? artwork : video).shift());
    }
    before.forEach((source, ordinal) => result.push({ source, output: after[ordinal], type }));
  }
  const audio = outputProbe.streams.filter(stream => stream.codec_type === 'audio');
  for (const entry of audioOutputMap(item)) {
    if (entry.track.action === 'copy' || entry.track.keepOriginal && !entry.compatibility) {
      if (!audio[entry.ordinal]) throw new Error('Verification failed: copied audio mapping is missing.');
      result.push({ source: entry.source, output: audio[entry.ordinal], type: 'audio' });
    }
  }
  return result;
}

function checkCopiedHeaders(entries, { normalization = false, converted = [] } = {}) {
  for (const { source, output, type } of entries) {
    const convertedSubtitle = type === 'subtitle' && converted.includes(source.index);
    const fields = normalization && ['h264', 'hevc', 'theora'].includes(source.codec_name) ? videoFields.filter(field => field !== 'extradata_hash') : videoFields;
    if (type === 'video' && !sameFields(source, output, fields)) throw new Error(`Verification failed: copied video format changed (stream ${source.index}).`);
    if (type === 'subtitle' || type === 'attachment') {
      if (!(convertedSubtitle ? source.codec_name === 'mov_text' && output.codec_name === 'subrip' : sameFields(source, output, ['codec_name', 'extradata_hash'])) || !sameFields(source.tags || {}, output.tags || {}, subtitleTags)) {
        throw new Error(`Verification failed: ${type} content or metadata changed (stream ${source.index}).`);
      }
      const flags = type === 'subtitle' && /\bforced\b/i.test(source.tags?.title || '') && source.disposition?.forced !== 1 ? ['default'] : ['default', 'forced'];
      if (!sameFields(source.disposition || {}, output.disposition || {}, flags)) throw new Error(`Verification failed: ${type} disposition changed (stream ${source.index}).`);
    }
    if (type !== 'audio') for (const stream of [source, output]) {
      if (stream.extradata_hash !== undefined && !/^SHA256:[a-f0-9]{64}$/i.test(stream.extradata_hash) || stream.extradata_size > 0 && !stream.extradata_hash) throw new Error(`Verification failed: missing or malformed ${type} header hash.`);
    }
  }
}

// Hash only packet payloads, never file offsets, timestamps or container indices.
// One small hash/count record per selected stream; no packet list is retained.
function packetFingerprints(indices) {
  const states = new Map(indices.map(index => [index, { hash: crypto.createHash('sha256'), count: 0 }]));
  return {
    packet(line) {
      if (!line.trim()) return;
      const index = line.match(/(?:^|\|)stream_index=(\d+)(?:\||$)/);
      if (!index) throw new Error('Verification failed: packet stream index is missing.');
      const state = states.get(Number(index[1])); if (!state) return;
      const hash = line.match(/(?:^|\|)data_hash=(SHA256:[a-fA-F0-9]{64})(?:\||$)/);
      if (!hash) throw new Error('Verification failed: copied stream packet hash is missing or malformed.');
      state.hash.update(`${hash[1]}\n`); state.count++;
    },
    finish() { return new Map([...states].map(([index, state]) => [index, { count: state.count, hash: state.hash.digest('hex') }])); }
  };
}

async function verifyCopiedStreams(item, outputFile, outputProbe, { tools, run, signal, budget, onVerification = () => {} }) {
  const entries = copiedStreamMap(item, outputProbe);
  const converted = item.plan.subtitleConversions || [];
  checkCopiedHeaders(entries, { normalization: true, converted });
  const audio = outputProbe.streams.filter(stream => stream.codec_type === 'audio');
  const changed = audioOutputMap(item).filter(entry => entry.track.action !== 'copy' && (!entry.track.keepOriginal || entry.compatibility));
  const controller = new AbortController(), abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  let failure, timelines, verificationError;
  const scan = async (file, source) => {
    const hashes = packetFingerprints(entries.filter(entry => entry.type !== 'attachment').map(entry => (source ? entry.source : entry.output).index));
    const side = source ? 'source' : 'output';
    const coverage = audioCoverage(changed.map(entry => source ? entry.source.index : audio[entry.ordinal].index),
      (index, interval) => timelines.append(`${side}-audio-${index}`, interval));
    const subtitles = new Set(entries.filter(entry => entry.type === 'subtitle' && !converted.includes(entry.source.index)).map(entry => (source ? entry.source : entry.output).index));
    const copied = new Set(entries.filter(entry => ['video', 'audio'].includes(entry.type) && !isAttachedPicture(entry.source)).map(entry => (source ? entry.source : entry.output).index));
    const streams = (source ? item.probe : outputProbe).streams.filter(stream => ['video', 'audio', 'subtitle'].includes(stream.codec_type));
    const timing = packetTiming(streams.map(stream => stream.index), entries.filter(entry => converted.includes(entry.source.index)).map(entry => (source ? entry.source : entry.output).index));
    const label = `Checking copied streams: ${source ? 'source' : 'output'}`;
    let packets = 0, position = 0, reported = 0;
    try {
      const size = (await fs.stat(file)).size;
      const result = await run(tools.ffprobe, ['-v', 'error', '-show_packets', '-show_data_hash', 'sha256', '-show_entries',
        'packet=stream_index,pos,pts_time,dts_time,duration_time,data_hash:packet_side_data=', '-of', 'compact=p=0:nk=0', file], {
        signal: controller.signal, idleTimeoutMs: 120000, onLine: line => {
          if (!line.trim()) return;
          hashes.packet(line); const writing = coverage.packet(line); timing.packet(line); packets++;
          const index = Number(line.match(/(?:^|\|)stream_index=(\d+)/)?.[1]);
          let cue, packet;
          if (copied.has(index)) {
            const time = name => { const value = line.match(new RegExp(`(?:^|\\|)${name}=(-?[\\d.]+)`))?.[1]; return value === undefined ? null : Number(value); };
            packet = timelines.append(`${side}-packet-${index}`, [time('pts_time'), time('dts_time')]);
          }
          if (subtitles.has(index)) {
            const pts = Number(line.match(/(?:^|\|)pts_time=(-?[\d.]+)/)?.[1]);
            const duration = Number(line.match(/(?:^|\|)duration_time=([\d.]+)/)?.[1]);
            if (!Number.isFinite(pts)) throw new Error('Verification failed: subtitle cue timestamp is missing.');
            cue = timelines.append(`${side}-subtitle-${index}`, [pts, Number.isFinite(duration) ? duration : null]);
          }
          const offset = line.match(/(?:^|\|)pos=(\d+)(?:\||$)/); if (offset) position = Math.max(position, Number(offset[1]));
          if (Date.now() - reported >= 1000) {
            reported = Date.now(); onVerification(`${label} · ${packets.toLocaleString()} packets checked`, { fraction: size ? position / size : 0 });
          }
          if (writing || cue || packet) return Promise.all([writing, cue, packet]);
        }
      });
      if (result.stderr.trim()) throw new Error(`Verification failed: packet scan reported a media error. ${result.stderr.trim()}`);
      await coverage.flush();
      onVerification(label, { done: true });
      return { hashes: hashes.finish(), coverage: coverage.finish(), timing: timing.finish() };
    } catch (error) { failure ||= error; controller.abort(); throw error; }
  };
  let source, output;
  try {
    timelines = await verificationTimelines();
    if ((budget?.limit() || 2) > 1) {
      const results = await Promise.allSettled([scan(item.file, true), scan(outputFile, false)]);
      if (failure) throw failure;
      [source, output] = results.map(result => { if (result.status === 'rejected') throw result.reason; return result.value; });
    } else { source = await scan(item.file, true); output = await scan(outputFile, false); }
    const normalized = [], filtered = [];
    for (const entry of entries.filter(entry => entry.type !== 'attachment')) {
      const before = source.hashes.get(entry.source.index), after = output.hashes.get(entry.output.index);
      const different = !before || !after || before.count !== after.count || before.hash !== after.hash;
      if (different && (entry.type === 'audio' && entry.source.codec_name === 'aac' || entry.type === 'subtitle' && entry.source.codec_name === 'hdmv_pgs_subtitle')) { filtered.push(entry); continue; }
      if (entry.type === 'audio' && (entry.source.codec_name === 'wavpack' || entry.source.codec_name === 'flac' && item.probe.format?.format_name === 'nut') && different || converted.includes(entry.source.index) || entry.type === 'video' && ['h264', 'hevc', 'theora'].includes(entry.source.codec_name) && (different || entry.source.extradata_hash !== entry.output.extradata_hash)) { normalized.push(entry); continue; }
      if (!before || !after || entry.type !== 'subtitle' && before.count === 0 || before.count !== after.count || before.hash !== after.hash) {
        throw new Error(`Verification failed: copied ${entry.type} content changed or is empty (stream ${entry.source.index}).`);
      }
    }
    if (normalized.length) {
      const reference = await streamReference(item, normalized, { tools, run, signal: controller.signal, fingerprints: packetFingerprints, timelines, onVerification });
      normalized.forEach((entry, ordinal) => {
        const before = reference.hashes.get(ordinal), after = output.hashes.get(entry.output.index), header = reference.headers.get(ordinal);
        if (!header || !sameFields(header, entry.output, entry.type === 'video' ? videoFields : ['codec_name', 'extradata_hash']) || !before || !after || before.count !== after.count || before.hash !== after.hash || entry.type === 'video' && !before.count) throw new Error(`Verification failed: normalized ${entry.type} content or format changed (stream ${entry.source.index}).`);
        if (entry.type === 'audio') source.timing.set(entry.source.index, reference.timing.get(ordinal));
        if (entry.type === 'subtitle') {
          const expected = reference.timing.get(ordinal), actual = output.timing.get(entry.output.index);
          if (expected.cueHash !== actual.cueHash || expected.timestamps === false || actual.timestamps === false) throw new Error(`Verification failed: converted subtitle cue timing changed (stream ${entry.source.index}).`);
          source.timing.set(entry.source.index, expected);
        }
      });
    }
    if (filtered.length) {
      const reference = await filteredReference(item, filtered, { tools, run, signal: controller.signal, fingerprints: packetFingerprints, timelines, onVerification });
      filtered.forEach((entry, ordinal) => {
        const before = reference.hashes.get(ordinal), after = output.hashes.get(entry.output.index);
        if (!before?.count || before.count !== after?.count || before.hash !== after.hash) throw new Error(`Verification failed: normalized ${entry.type} content changed (stream ${entry.source.index}).`);
        source.timing.set(entry.source.index, reference.timing.get(ordinal));
      });
    }
    const clocks = entries.filter(entry => isPlayableStream(entry.source) || entry.type === 'subtitle').map(entry => ({ ...entry, clockType: entry.type === 'video' ? 'video' : 'copy' }));
    for (const entry of changed) clocks.push({ source: entry.source, output: audio[entry.ordinal], clockType: 'encode', tolerance: coverageTolerance({ ...entry.track, sampleRate: entry.track.sampleRate || Number(audio[entry.ordinal].sample_rate) }, entry.source.sample_rate) });
    // A primed codec's packet origin is not its decoded audio origin. When no
    // copied clock exists, establish the clock from decoded samples below.
    const clock = !clocks.some(entry => entry.clockType !== 'encode') && changed.some(entry => needsDecodedCoverage(entry.source)) ? null : clockReference(clocks, source.timing, output.timing);
    for (const entry of changed) {
      const index = audio[entry.ordinal].index;
      if (clock && !needsDecodedCoverage(entry.source) && source.coverage.get(entry.source.index)?.complete && output.coverage.get(index)?.complete) {
        await compareTimeline(timelines.read(`source-audio-${entry.source.index}`), timelines.read(`output-audio-${index}`), {
          shift: clock.shift, tolerance: coverageTolerance({ ...entry.track, sampleRate: entry.track.sampleRate || Number(audio[entry.ordinal].sample_rate) }, entry.source.sample_rate) + clock.tolerance, audio: true, signal: controller.signal
        });
      }
    }
    for (const entry of entries.filter(entry => entry.type !== 'attachment' && !isAttachedPicture(entry.source))) {
      const before = source.timing.get(entry.source.index), after = output.timing.get(entry.output.index);
      if (entry.type === 'subtitle' && !before.packets && !after.packets) continue;
      // A copied audio packet's final duration can include container-specific
      // discard padding. Its payload count and first/last PTS must still match.
      compareTiming(before, after, clock, timingTolerance(entry.source, entry.output), `copied ${entry.type} stream ${entry.source.index}`, { packetEnds: entry.type === 'audio' });
      const filteredIndex = filtered.indexOf(entry), normalizedIndex = normalized.indexOf(entry);
      if (['video', 'audio'].includes(entry.type)) await comparePacketTimeline(
        timelines.read(normalizedIndex >= 0 && entry.type === 'audio' ? `normalized-packet-${normalizedIndex}` : filteredIndex < 0 ? `source-packet-${entry.source.index}` : `reference-packet-${filteredIndex}`), timelines.read(`output-packet-${entry.output.index}`),
        { shift: clock.shift, tolerance: timingTolerance(entry.source, entry.output) + clock.tolerance, signal: controller.signal });
      if (entry.type === 'subtitle' && !converted.includes(entry.source.index)) await compareTimeline(
        timelines.read(filteredIndex < 0 ? `source-subtitle-${entry.source.index}` : `reference-subtitle-${filteredIndex}`), timelines.read(`output-subtitle-${entry.output.index}`),
        { shift: clock.shift, tolerance: timingTolerance(entry.source, entry.output) + clock.tolerance, signal: controller.signal });
    }
    return { source: source.coverage, output: output.coverage, outputProbe, clock, packetScans: 2 + Number(normalized.length > 0) + Number(filtered.length > 0) };
  } catch (error) { verificationError = error; throw error; }
  finally {
    signal?.removeEventListener('abort', abort);
    await timelines?.close().catch(error => {
      if (verificationError) verificationError.message += ` Timing-record cleanup failed: ${error.message}`;
      else throw error;
    });
  }
}

module.exports = { copiedStreamMap, checkCopiedHeaders, packetFingerprints, verifyCopiedStreams };
