// Historical verifier kept only for repeatable benchmark comparisons.
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { Engine, run } = require('../src/engine');
const { mediaArguments } = require('../src/media-paths');
const { audioOutputMap } = require('../src/audio-output-map');
const { audioCoverage } = require('../src/audio-coverage');
const { verificationWorkers } = require('./legacy-verification-workers');
const { audioFingerprints } = require('./legacy-audio-fingerprints');
function needsForcedSubtitleFlag(stream) { return stream.codec_type === 'subtitle' && /\bforced\b/i.test(stream.tags?.title || '') && stream.disposition?.forced !== 1; }
// Accepts probe executable/arguments/signal; returns a hash of its output without storing a huge JSON string.
async function hashProbe(binary, args, signal, onActivity = () => {}) {
  const hash = crypto.createHash('sha256');
  // Include scan offsets solely for progress. Never fingerprint container offsets:
  // remuxing necessarily changes them while retaining identical payloads.
  args = args.map(arg => typeof arg === 'string' ? arg.replace(/packet=/g, 'packet=pos,') : arg);
  // Progress is optional; the probe remains responsible for reporting read errors.
  const size = await fs.stat(args[args.length - 1]).then(stat => stat.size, () => 0);
  let packets = 0, lastReport = 0, position = 0;
  await run(binary, mediaArguments(args), { signal, idleTimeoutMs: 120000, onLine: line => {
    const offset = line.match(/^\s*"pos":/);
    if (offset) {
      const value = line.match(/:\s*"?(\d+)/);
      if (value) position = Math.max(position, Number(value[1]));
    }
    else hash.update(`${line}\n`);
    if (line.includes('"data_hash"')) packets++;
    if (Date.now() - lastReport >= 1000) { lastReport = Date.now(); onActivity(packets, { fraction: size ? position / size : 0 }); }
  } });
  onActivity(packets, { fraction: 1, done: true });
  return hash.digest('hex');
}

class LegacyVerification extends Engine {
  async verifyVideo(item, outputFile, signal, onVerification = () => {}) {
    for (const [ordinal, source] of item.probe.streams.filter(stream => stream.codec_type === 'video').entries()) {
      onVerification(`Checking video ${ordinal + 1}…`);
      const args = ['-v', 'error', '-select_streams', String(source.index), '-show_streams', '-show_packets', '-show_data_hash', 'sha256',
        '-show_entries', 'stream=codec_name,width,height,pix_fmt,extradata_hash,color_range,color_space,color_transfer,color_primaries:stream_tags=:stream_disposition=:stream_side_data=:packet=data_hash:packet_side_data=', '-of', 'json'];
      const outputArgs = [...args]; outputArgs[outputArgs.indexOf('-select_streams') + 1] = `v:${ordinal}`;
      const hashes = await Promise.allSettled([
        hashProbe(this.tools.ffprobe, [...args, item.file], signal, (count, activity) => onVerification(`Checking video ${ordinal + 1}: source · ${count.toLocaleString()} packets checked`, activity)),
        hashProbe(this.tools.ffprobe, [...outputArgs, outputFile], signal, (count, activity) => onVerification(`Checking video ${ordinal + 1}: output · ${count.toLocaleString()} packets checked`, activity))
      ]);
      const failure = hashes.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
      if (hashes[0].value !== hashes[1].value) throw new Error(`Verification failed: copied video content or format changed (stream ${source.index}).`);
    }
  }
  async verifySubtitles(item, outputFile, signal, onVerification = () => {}, budget) {
    // Stream copy must preserve ASS style headers, subtitle packets and all
    // attachment payloads. No decode/render step is used or implied here.
    if (!item.plan.needsConversion) return;
    const targets = item.probe.streams.filter(s => ['subtitle', 'attachment'].includes(s.codec_type) && !(item.plan.droppedStreams || []).includes(s.index));
    if (!targets.length) return;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let failure;
    const verify = async source => {
      onVerification(`Checking ${source.codec_type === 'subtitle' ? 'subtitle' : 'attachment'} stream ${source.index}…`);
      // Select one stream; fingerprint codec header/font data and retain only relevant
      // tags/dispositions. Subtitle packet hashes additionally check the actual text/events.
      const args = ['-v', 'error', '-select_streams', String(source.index), '-show_streams', '-show_data_hash', 'sha256', '-show_entries', 'stream=codec_name,extradata_hash:stream_tags=language,title,filename,mimetype:stream_disposition=default,forced'];
      if (source.codec_type === 'subtitle') args.push('-show_packets', '-show_entries', 'stream=codec_name,extradata_hash:stream_tags=language,title,filename,mimetype:stream_disposition=default,forced:packet=data_hash');
      // The intentional forced-bit change is checked explicitly by verifyOutput.
      // Keep hashing default, content, headers, tags and attachment data unchanged.
      if (needsForcedSubtitleFlag(source)) {
        for (let i = 0; i < args.length; i++) if (args[i] === '-show_entries') args[i + 1] = args[i + 1].replace('stream_disposition=default,forced', 'stream_disposition=default');
      }
      // Container side data is not subtitle text/font payload and may be rewritten.
      for (let i = 0; i < args.length; i++) if (args[i] === '-show_entries') args[i + 1] += ':stream_side_data=:packet_side_data=';
      args.push('-of', 'json');
      const ordinal = targets.filter(s => s.codec_type === source.codec_type).findIndex(s => s.index === source.index);
      const outputArgs = [...args]; outputArgs[outputArgs.indexOf('-select_streams') + 1] = `${source.codec_type === 'subtitle' ? 's' : 't'}:${ordinal}`;
      const [before, after] = await Promise.all([
        track(hashProbe(this.tools.ffprobe, [...args, item.file], controller.signal, (count, activity) => onVerification(`Checking ${source.codec_type} stream ${source.index}: source · ${count.toLocaleString()} packets checked`, activity))),
        track(hashProbe(this.tools.ffprobe, [...outputArgs, outputFile], controller.signal, (count, activity) => onVerification(`Checking ${source.codec_type} stream ${source.index}: output · ${count.toLocaleString()} packets checked`, activity)))
      ]);
      if (before !== after) throw new Error(`Verification failed: subtitle/attachment content or metadata changed (stream ${source.index}).`);
    };
    const worker = async source => {
      try { await verify(source); }
      catch (error) { if (!failure) failure = error; controller.abort(); throw error; }
    };
    // Limit simultaneous readers: each stream launches an input/output pair.
    // Drain every child before conversion cleanup can remove the temporary MKV.
    const pending = new Set();
    const track = promise => {
      pending.add(promise);
      promise.then(() => pending.delete(promise), () => pending.delete(promise));
      return promise;
    };
    // A task can fail before its peer hash exits; separately drain those children.
    try {
      await verificationWorkers(targets, worker, { limit: () => budget?.limit() || 2, signal: controller.signal });
    } catch (error) {
      failure ||= error;
    } finally {
      await Promise.allSettled([...pending]);
      signal?.removeEventListener('abort', abort);
    }
    if (failure) throw failure;
    if (signal?.aborted) throw new Error('Cancelled');
  }
  // One demux pass per file for every copied audio stream, with bounded hash state.
  async verifyCopiedAudio(item, outputFile, signal, onVerification = () => {}, budget, outputProbe) {
    const tracks = item.plan.tracks.map((track, ordinal) => ({ ...track, ordinal }))
      .filter(track => track.action === 'copy' || track.keepOriginal);
    const encoded = audioOutputMap(item).filter(entry => entry.track.action === 'encode' && (!entry.track.keepOriginal || entry.compatibility));
    if (!tracks.length && !encoded.length) return;
    outputProbe ||= await this.probe(outputFile, signal, 120000);
    const outputAudio = outputProbe.streams.filter(stream => stream.codec_type === 'audio');
    const scan = async (file, source) => {
      const fingerprints = audioFingerprints(tracks.map(track => source ? track.index : outputAudio[track.ordinal].index));
      const coverage = audioCoverage(encoded.map(entry => source ? entry.source.index : outputAudio[entry.ordinal].index));
      const size = await fs.stat(file).then(stat => stat.size);
      const key = `Checking copied audio: ${source ? 'source' : 'output'}`;
      let packets = 0, last = 0;
      // FFprobe hashes all audio in this pass; filtering here preserves a single
      // demux scan. Avoiding unselected hashes needs a separately benchmarked path.
      await this.mediaRun(this.tools.ffprobe, ['-v', 'error', '-select_streams', 'a', '-show_packets', '-show_data_hash', 'sha256',
        '-show_entries', 'packet=stream_index,pos,pts_time,duration_time,data_hash:packet_side_data=', '-of', 'compact=p=0:nk=0', file], { signal, idleTimeoutMs: 120000, onLine: line => {
        coverage.packet(line);
        fingerprints.packet(line);
        packets++;
        if (Date.now() - last >= 1000) {
          last = Date.now();
          const position = Number(line.match(/(?:^|\|)pos=(\d+)/)?.[1]);
          onVerification(`${key} · ${packets} packets checked`, Number.isFinite(position) && size ? { fraction: position / size } : undefined);
        }
      } });
      onVerification(key, { done: true });
      return { fingerprints: fingerprints.finish(), coverage: coverage.finish() };
    };
    let before, after;
    if ((budget?.limit() || 2) > 1) {
      const results = await Promise.allSettled([scan(item.file, true), scan(outputFile, false)]);
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      [before, after] = results.map(result => result.value);
    } else { before = await scan(item.file, true); after = await scan(outputFile, false); }
    if (before.fingerprints.some((entry, i) => entry.count !== after.fingerprints[i].count || entry.hash !== after.fingerprints[i].hash)) throw new Error('Verification failed: copied or retained original audio changed.');
    return { source: before.coverage, output: after.coverage, outputProbe };
  }
}
module.exports = { LegacyVerification, hashProbe };
