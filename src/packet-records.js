// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Parse one FFprobe compact packet line once, then share it between checks.
// Unavailable values such as N/A stay undefined; callers decide if that matters.
function parsePacket(line) {
  const packet = {};
  let start = 0;
  while (start < line.length) {
    let end = line.indexOf('|', start);
    if (end < 0) end = line.length;
    const split = line.indexOf('=', start);
    if (split > start && split < end) {
      const key = line.slice(start, split), value = line.slice(split + 1, end);
      if (key === 'data_hash') packet.hash = value;
      // Marked by the container as never shown or played.
      else if (key === 'flags') packet.hidden = value.includes('D');
      else {
        const number = value === '' ? NaN : Number(value);
        if (Number.isFinite(number)) {
          if (key === 'stream_index') packet.index = number;
          else if (key === 'pts_time') packet.pts = number;
          else if (key === 'dts_time') packet.dts = number;
          else if (key === 'duration_time') { if (number >= 0) packet.duration = number; }
          else if (key === 'pos') { if (number >= 0) packet.position = number; }
        }
      }
    }
    start = end + 1;
  }
  return packet;
}
module.exports = { parsePacket };
