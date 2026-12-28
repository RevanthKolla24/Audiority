// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { Writable } = require('node:stream');
const { common } = require('./audio-formats');
const { sourceFormat } = require('./profiles');
// Only an explicit muxer rejection justifies offering to omit an original.
function checkInspectionError(error, signal) {
  if (signal?.aborted || error.code || /timed? out|timeout|stalled|no such file|permission denied|input\/output error|access is denied|no space left|device is not ready|error reading input|error during demuxing|output limit/i.test(error.message)) throw error;
}
function copyDuration(stream) {
  if (!stream.codec_name.startsWith('pcm_')) return 2;
  const bytesPerSecond = Number(stream.channels) * Number(stream.sample_rate) * 8;
  return bytesPerSecond > 0 ? Math.min(2, 16 * 1024 ** 2 / bytesPerSecond) : 0.5;
}
// A short check establishes decoder and muxer feasibility. Full-file verification
// still runs after conversion and detects damage outside the sampled beginning.
async function checkAudioInputs(engine, file, probe, signal) {
  for (const stream of probe.streams.filter(s => s.codec_type === 'audio')) {
    const codec = stream.codec_name;
    if (codec === 'comfortnoise') { stream.audiorityInput = { decodeError: 'Comfort-noise signaling does not contain recoverable program audio. Retain the source or choose an audio track.' }; continue; }
    if (!engine.contract.decoders.has(codec)) {
      stream.audiorityInput = { decodeError: `No bundled decoder for ${codec || 'unknown audio'}. Choose a build with this decoder or retain the source.` };
      continue;
    }
    if (common.includes(sourceFormat(stream)) && !codec.startsWith('pcm_')) continue;
    const check = codec === 'dfpwm' ? { copyError: 'This DFPWM original cannot be embedded reliably in MKV. Approve conversion without embedding it; the source file will be retained.' } : {};
    const base = ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-map', `0:${stream.index}`, '-t', '2'];
    try {
      const result = await engine.mediaRun(engine.tools.ffmpeg, [...base, '-c:a', 'pcm_s16le', '-f', 'framecrc', 'pipe:1'], { signal, idleTimeoutMs: 20000 });
      if (result.stderr.trim()) throw new Error(result.stderr);
    } catch (error) {
      checkInspectionError(error, signal);
      check.decodeError = `Cannot decode ${codec}. Retry inspection after checking the source. ${String(error.message).slice(0, 350)}`;
    }
    if (!check.decodeError && !check.copyError) {
      let bytes = 0;
      const sink = new Writable({ write(chunk, _encoding, done) {
        bytes += chunk.length;
        done(bytes > 32 * 1024 ** 2 ? Object.assign(new Error('Audio sample exceeded the inspection limit. Original compatibility is unknown.'), { code: 'ESAMPLE_LIMIT' }) : null);
      } });
      try {
        const result = await engine.mediaRun(engine.tools.ffmpeg, [...base.slice(0, -1), String(copyDuration(stream)), '-c', 'copy', '-f', 'matroska', 'pipe:1'], { signal, outputStream: sink, idleTimeoutMs: 20000 });
        if (result.stderr.trim()) throw new Error(result.stderr);
      } catch (error) {
        checkInspectionError(error, signal);
        if (!/can only be written to WAVE with a constant frame size|invalid block_align or bps|not supported|does not (?:yet )?support|unsupported|could not find tag|no wav codec|no bmp codec|codec .* incompatible|only audio, video, and subtitles/i.test(error.message)) throw error;
        check.copyError = `The original ${codec} track cannot be embedded safely in MKV. Approve conversion without embedding this original, or retain the source without converting. ${String(error.message).slice(0, 250)}`;
      }
    }
    stream.audiorityInput = check;
  }
}
function applyInputChecks(plan, probe, replaceOriginal = []) {
  for (const track of plan.tracks) {
    const check = probe?.streams?.find(stream => stream.index === track.index)?.audiorityInput;
    if (!check) continue;
    track.replaceOriginal = replaceOriginal.includes(track.index);
    track.originalIncompatible = !!check.copyError;
    if (track.replaceOriginal && track.action !== 'copy') track.keepOriginal = false;
    const error = track.action !== 'copy' && check.decodeError || check.copyError && (track.action === 'copy' || track.keepOriginal) && check.copyError;
    if (error) {
      track.blocked = true; track.warning = true; track.reason = error;
      plan.blocked = true; plan.warnings.push(error);
    }
  }
  return plan;
}
module.exports = { checkAudioInputs, applyInputChecks };
