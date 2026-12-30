// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Cut-short or scratched files: recognise the damage, and convert the readable part once the user agrees.
const { audioOutputMap } = require('./audio-output-map');
const reportsDamage = text => /File ended prematurely|Packet corrupt|PES packet size mismatch|Invalid data found when processing input|Error submitting packet to decoder|partial file|non-existing [SPV]PS|no frame!|Invalid frame dimensions|mmco: unref short failure/i.test(text || '');
// A recording that starts in the middle of a scene has no picture settings until the next one. The tools
// try to decode a little video when they open a file and complain about that. Audiority never decodes the
// video: it copies and compares every packet, so these messages say nothing about the result.
const videoStartup = /^\s*(?:\[h264 @ [^\]]+\] mmco: unref short failure|\[(?:h264|hevc|mpeg2video|mpegvideo|vc1|mpeg4) @ [^\]]+\] (?:non-existing [SPV]PS \d+ referenced|no frame!|[SPV]PS id out of range(?:: \d+)?|[SPV]PS \d+ does not exist|Invalid frame dimensions 0x0\.?|decode_slice_header error|Missing reference picture.*|Could not find ref with POC -?\d+))\s*$/i;
function withoutVideoStartup(text) {
  let ignored = false;
  return String(text || '').split(/\r?\n/).filter(line => {
    if (/^\s*Last message repeated \d+ times\s*$/.test(line)) return !ignored;
    ignored = videoStartup.test(line);
    return !ignored;
  }).join('\n');
}
// Read past damage instead of stopping at the first error.
const salvageArguments = args => args.filter(arg => arg !== '-xerror');

// The new audio must decode cleanly to its end. Returns the warning that stays with the finished job.
async function verifySalvage(engine, item, file, { signal, onVerification }) {
  const label = 'Decoding the recovered audio…';
  onVerification(label);
  const maps = audioOutputMap(item).filter(entry => entry.track.action !== 'copy' && (!entry.track.keepOriginal || entry.compatibility)).map(entry => entry.ordinal);
  let seconds = 0;
  const result = await engine.mediaRun(engine.tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-err_detect', 'explode', '-i', file,
    ...(maps.length ? maps.flatMap(ordinal => ['-map', `0:a:${ordinal}`]) : ['-map', '0:a?', '-c', 'copy']), '-progress', 'pipe:1', '-nostats', '-f', 'null', '-'], {
    signal, idleTimeoutMs: 120000, onLine: line => {
      if (!/^out_time_us=\d+$/.test(line)) return;
      seconds = Number(line.slice(12)) / 1e6;
      onVerification(label, item.duration > 0 ? { fraction: Math.min(1, seconds / item.duration) } : { mediaTimeSeconds: seconds });
    }
  });
  if (result.stderr.trim()) throw new Error(`Verification failed: recovered audio decode reported errors. ${result.stderr.trim()}`);
  if (seconds < 1) throw new Error('Verification failed: almost nothing could be read from this damaged file.');
  onVerification(label, { done: true });
  const time = value => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
  const cut = item.duration - seconds > 1 ? ` It is ${time(seconds)} long instead of ${time(item.duration)}.` : '';
  return `The original file is damaged, so the new file may skip or glitch where the damage is.${cut} Keep the original.`;
}
module.exports = { reportsDamage, withoutVideoStartup, salvageArguments, verifySalvage };
