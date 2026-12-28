// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const common = ['ac3', 'eac3', 'dts', 'dtshd', 'truehd', 'pcm', 'flac', 'alac', 'aac', 'mp3', 'opus', 'vorbis'];
const codecs = require('./audio-codecs.json');
const INPUTS = [...common, ...codecs.filter(codec => !common.includes(codec) && !codec.startsWith('pcm_'))];
const audioExtensions = '.flac .wav .wave .mp3 .mp2 .mp1 .aac .m4a .ogg .oga .opus .aiff .aif .aifc .ac3 .eac3 .dts .dtshd .mka .wma .ape .alac .wv .tta .mlp .tak .shn .mpc .mpp .spx .amr .awb .gsm .au .snd .voc .caf .dsf .dff .ra .rm .rmvb .oma .aa3'.split(' ');
function audioLayout(stream) {
  if (stream.channel_layout && stream.channel_layout !== 'unknown') return stream.channel_layout;
  return Number(stream.channels) === 1 ? 'mono' : Number(stream.channels) === 2 ? 'stereo' : undefined;
}
function decoderCodecs(text) {
  const result = new Set();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*A[FSXBD.]{5}\s+([\w.]+)\s+(.*)$/);
    if (match) result.add(match[2].match(/\(codec ([\w.]+)\)/)?.[1] || (match[1] === 'dca' ? 'dts' : match[1]));
  }
  return result;
}
function availableInputs(decoders) {
  return INPUTS.filter(codec => codec === 'dtshd' ? decoders.has('dts') : codec === 'pcm' ? [...decoders].some(name => name.startsWith('pcm_')) : decoders.has(codec));
}
module.exports = { INPUTS, common, audioExtensions, audioLayout, decoderCodecs, availableInputs };
