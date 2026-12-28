// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { isPlayableStream } = require('./stream-types');
const subtitleCodecs = new Set(['ass', 'ssa', 'subrip', 'webvtt', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle']);
// Data streams hold timecodes or chapter text, never picture or sound, so they are left out with a
// note. Losing an unsupported subtitle is a real loss and needs the user's choice for that file.
function matroskaPlan(probe, dropped, leaveOut = false) {
  const retained = probe.streams.filter(stream => !dropped.includes(stream.index));
  const subtitleConversions = [], problems = [], omitted = [];
  let canLeaveOut = false;
  if (!retained.some(isPlayableStream)) problems.push('Language filtering leaves no playable audio or video stream. Change the language selection before converting.');
  for (const stream of retained) {
    const { codec_type: type, codec_name: codec = 'unknown', index } = stream;
    if (type === 'subtitle' && codec === 'mov_text') subtitleConversions.push(index);
    else if (type === 'data') omitted.push(index);
    else if (type === 'subtitle' && !subtitleCodecs.has(codec)) {
      if (leaveOut) omitted.push(index);
      else { canLeaveOut = true; problems.push(`MKV can’t hold this file’s ${codec} subtitles.`); }
    } else if (!['video', 'audio', 'attachment', 'subtitle'].includes(type) || codec === 'rawvideo') problems.push(`Stream ${index} (${type || 'unknown'}/${codec}) cannot be safely copied to MKV. It will not be silently removed.`);
  }
  return { subtitleConversions, problems, omitted, canLeaveOut };
}
module.exports = { matroskaPlan };
