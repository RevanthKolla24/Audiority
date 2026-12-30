// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ownedOutputTransport } = require('./owned-output');
const cache = new Map();
function ebmlSize(bytes, offset) {
  const first = bytes[offset];
  let width = 1, marker = 0x80;
  while (width <= 8 && !(first & marker)) { width++; marker >>= 1; }
  if (width > 8 || offset + width > bytes.length) throw new Error('Invalid Matroska segment header.');
  let value = BigInt(first & (marker - 1));
  for (let i = 1; i < width; i++) value = value * 256n + BigInt(bytes[offset + i]);
  return { width, value, unknown: value === (1n << BigInt(width * 7)) - 1n };
}
async function checkFinalizedSegment(output) {
  const handle = await fs.open(output, 'r');
  try {
    const prefix = Buffer.alloc(256), { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    const bytes = prefix.subarray(0, bytesRead);
    if (bytes.length < 16 || bytes.readUInt32BE(0) !== 0x1a45dfa3) throw new Error('Invalid Matroska header.');
    const header = ebmlSize(bytes, 4), offset = 4 + header.width + Number(header.value);
    if (header.unknown || offset + 5 > bytes.length || bytes.readUInt32BE(offset) !== 0x18538067) throw new Error('Invalid Matroska segment.');
    const segment = ebmlSize(bytes, offset + 4);
    // A streamed/unseekable mux can still decode and report an estimated
    // duration. A regular owned file must let the muxer finalize its size.
    if (segment.unknown || BigInt(offset + 4 + segment.width) + segment.value !== (await handle.stat({ bigint: true })).size) throw new Error('Owned Matroska output has no finalized seekable segment.');
  } finally { await handle.close(); }
}
function wavFixture() {
  const bytes = Buffer.alloc(44 + 48000); // Half a second, mono 48 kHz/16-bit.
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(48000, 24); bytes.writeUInt32LE(96000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  for (let sample = 0; sample < 24000; sample++) bytes.writeInt16LE((sample * 977) % 65536 - 32768, 44 + sample * 2);
  return bytes;
}
async function checkToolPair(tools, run, parseCapabilities, { signal } = {}) {
  const outputTransport = ownedOutputTransport();
  const signature = outputTransport.name + '\n' + (await Promise.all(['ffmpeg', 'ffprobe'].map(async name => {
    try {
      const stat = await fs.stat(tools[name]);
      return `${name}:${tools[name]}:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    } catch (error) { return `${name}:${tools[name]}:unavailable:${error.code}`; }
  }))).join('\n');
  if (cache.has(signature)) return cache.get(signature);
  const work = (async () => {
    const versions = {};
    for (const name of ['ffmpeg', 'ffprobe']) {
      try { versions[name] = (await run(tools[name], ['-version'], { signal, idleTimeoutMs: 10000 })).stdout.split('\n')[0]; }
      catch (error) { versions[name] = `Unavailable: ${error.message}`; }
    }
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-tool-check-'));
    try {
      const fixture = path.join(directory, 'capability.wav'), fixtureBytes = wavFixture(); await fs.writeFile(fixture, fixtureBytes);
      const probe = await run(tools.ffprobe, ['-v', 'error', '-show_streams', '-show_packets', '-show_data_hash', 'sha256', '-show_entries', 'stream=codec_name,width,height,pix_fmt,extradata_hash,color_range,color_space,color_transfer,color_primaries:stream_tags=:stream_disposition=:stream_side_data=:packet=stream_index,pos,pts_time,duration_time,data_hash:packet_side_data=', '-of', 'json', fixture], { signal, idleTimeoutMs: 10000 });
      const data = JSON.parse(probe.stdout);
      if (probe.stderr.trim() || !data.streams?.length || !data.packets?.some(packet => /^SHA256:[a-f0-9]{64}$/i.test(packet.data_hash || ''))) throw new Error('Probe cannot provide complete packet hashes.');
      const requests = [['muxers', ['-hide_banner', '-muxers']], ['protocols', ['-hide_banner', '-protocols']], ['filters', ['-hide_banner', '-filters']], ['bsfs', ['-hide_banner', '-bsfs']], ['encoders', ['-hide_banner', '-encoders']], ['decoders', ['-hide_banner', '-decoders']], ['dca', ['-hide_banner', '-h', 'encoder=dca']], ['ac3', ['-hide_banner', '-h', 'encoder=ac3']]];
      const results = await Promise.allSettled(requests.map(async ([name, args]) => { const result = await run(tools.ffmpeg, args, { signal, idleTimeoutMs: 10000 }); return [name, result.stdout + result.stderr]; }));
      const failed = results.find(result => result.status === 'rejected'); if (failed) throw failed.reason;
      const text = Object.fromEntries(results.map(result => result.value));
      const names = value => new Set(value.split(/\r?\n/).map(line => line.match(/^\s*[A-Z.]{1,6}\s+(\S+)/)?.[1]).filter(Boolean));
      const result = { versions, paths: { ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe }, decoders: require('./audio-formats').decoderCodecs(text.decoders), capabilities: { dca: parseCapabilities(text.dca), ac3: parseCapabilities(text.ac3) }, muxers: names(text.muxers), filters: names(text.filters), encoders: names(text.encoders), bsfs: new Set(text.bsfs.split(/\s+/)) };
      if (!result.muxers.has('framecrc') || !result.encoders.has('pcm_s16le')) throw new Error('Full audio verification requires framecrc and PCM decoding output.');
      if (!result.muxers.has('matroska')) throw new Error('FFmpeg has no Matroska muxer.');
      if (outputTransport.stdoutToFile && !text.protocols.split(/\bOutput:\s*/)[1]?.split(/\s+/).includes('handle')) throw new Error('Windows conversion requires FFmpeg with the handle output protocol. Use the prepared Windows tools.');
      result.encoderThreading = Object.fromEntries(['ac3', 'dca', 'pcm_s16le', 'pcm_s24le'].map(codec => {
        const flags = text.encoders.split(/\r?\n/).find(line => new RegExp(`^\\s*[A-Z.]{6}\\s+${codec}\\s`).test(line))?.trim().split(/\s+/)[0];
        return [codec, flags ? flags[1] === 'F' || flags[2] === 'S' : null];
      }));
      const output = path.join(directory, 'owned-fd.mkv'), handle = await fs.open(output, 'wx', 0o600);
      try {
        await run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-i', fixture, '-c:a', 'pcm_s16le', ...outputTransport.args], { signal, outputFd: handle.fd, outputTransport, idleTimeoutMs: 10000 });
      } finally { await handle.close(); }
      await checkFinalizedSegment(output);
      const written = await run(tools.ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', output], { signal, idleTimeoutMs: 10000 });
      const checked = JSON.parse(written.stdout), audio = checked.streams?.[0];
      if (written.stderr.trim() || checked.streams?.length !== 1 || !checked.format?.format_name?.split(',').includes('matroska') ||
          audio?.codec_type !== 'audio' || audio.codec_name !== 'pcm_s16le' || audio.channels !== 1 || Number(audio.sample_rate) !== 48000 ||
          Math.abs(Number(checked.format.duration) - 0.5) > 0.002 || !Number.isFinite(Number(checked.format.duration))) throw new Error('Owned output is not a complete, seekable Matroska audio file.');
      // Nonempty headers are insufficient: decode every sample, then seek into
      // the file and check the tail. The seek falls on an exact packet boundary.
      for (const [seek, firstSample] of [[[], 0], [['-ss', '0.256'], 12288]]) {
        const decoded = await run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', ...seek, '-i', output, '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 'hash', '-hash', 'sha256', '-'], { signal, idleTimeoutMs: 10000 });
        const expected = crypto.createHash('sha256').update(fixtureBytes.subarray(44 + firstSample * 2)).digest('hex');
        if (decoded.stderr.trim() || decoded.stdout.trim().toLowerCase() !== `sha256=${expected}`) throw new Error('Owned Matroska output failed full decode or seek verification.');
      }
      return result;
    } catch (error) {
      if (signal?.aborted) throw new Error('Cancelled');
      throw Object.assign(new Error(`Media tools do not support safe conversion. ${error.toolOutput || error.message}\nFFmpeg: ${tools.ffmpeg} (${versions.ffmpeg})\nFFprobe: ${tools.ffprobe} (${versions.ffprobe}). Use the prepared tools or configure supported AUDIORITY_FFMPEG/AUDIORITY_FFPROBE paths.`, { cause: error }), { code: 'ETOOL_CONTRACT', toolVersions: versions, ...(error.toolExit ? { toolExit: error.toolExit } : {}) });
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  })();
  cache.set(signature, work);
  try { return await work; } catch (error) { cache.delete(signature); throw error; }
}
function checkPlanContract(contract, item, filters) {
  if (item.plan.subtitleConversions?.length && !contract.encoders.has('subrip')) throw new Error('Text subtitle conversion requires the SubRip encoder. Use the prepared media tools.');
  for (const track of item.plan.tracks) {
    if (track.action === 'encode') {
      if (!contract.encoders.has(track.codec)) throw new Error(`Required encoder is unavailable: ${track.codec}.`);
      const cap = contract.capabilities[track.codec];
      if (cap && (!cap.layouts.includes(track.layout) || !cap.rates.includes(Number(track.sampleRate)))) throw new Error('Media-tool capabilities changed. Re-import this file to review its plan.');
      for (const filter of filters(track)) if (!contract.filters.has(filter.split('=')[0])) throw new Error(`Required audio filter is unavailable: ${filter.split('=')[0]}.`);
    }
    if (track.action === 'extract' && (!contract.bsfs.has('dca_core') || !contract.muxers.has('hash'))) throw new Error('DTS core extraction requires dca_core and the hash muxer.');
  }
}
module.exports = { checkToolPair, checkPlanContract };
