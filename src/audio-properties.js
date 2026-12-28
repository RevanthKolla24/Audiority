// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Prefer valid precision metadata, then the codec and decoded sample format.
function audioPrecision(stream) {
  for (const value of [stream.bits_per_raw_sample, stream.bits_per_sample]) {
    const bits = Number(value);
    if (Number.isInteger(bits) && bits > 0 && bits <= 64) return bits;
  }
  const codec = stream.codec_name?.match(/^pcm_[suf](\d+)/);
  if (codec) return Number(codec[1]);
  const format = stream.sample_fmt || '';
  if (/dbl|64/.test(format)) return 64;
  if (/s16/.test(format)) return 16;
  if (/u8/.test(format)) return 8;
  return 32;
}
module.exports = { audioPrecision };
