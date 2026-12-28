// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const path = require('node:path');
// The tools recognise a file by its contents, not its name.
// Open self-contained movie and audio formats and nothing else.
const inputFormats = [
  'matroska', 'webm', 'mov', 'mp4', 'avi', 'mpeg', 'mpegts', 'mpegtsraw', 'mpegvideo', 'm4v', 'ogg', 'asf', 'flv', 'live_flv', 'kux', 'mxf', 'mxg', 'gxf', 'nut', 'wtv', 'dv', 'rm', 'ivr', 'h264', 'hevc', 'vc1',
  'aa', 'aac', 'loas', 'ac3', 'eac3', 'ac4', 'dts', 'dtshd', 'truehd', 'mlp', 'spdif', 'flac', 'wav', 'w64', 'mp3', 'aiff', 'aea', 'caf', 'ape', 'wv', 'tta', 'tak', 'shn', 'mpc', 'mpc8', 'amr', 'amrnb', 'amrwb', 'gsm', 'au', 'nistsphere', 'sol', 'voc', 'dsf', 'iff', 'oma', 'dfpwm', 'xwma', 'bit', 'g722', 'g723_1', 'g726', 'g726le', 'g728', 'g729', 'ilbc', 'codec2', 'codec2raw', 'aptx', 'aptx_hd', 'sbc', 'lc3', 'osq', 'rka', 'bonk', 'qoa', 'vqf', 'adx', 'ast', 'hca', 'brstm', 'bfstm', 'vag', 'xa', 'wsaud', 'qcp', 'ircam', 'avr', 'pvf', 'sox',
  // Older games and recorders, each complete in one file.
  ...'3dostr 4xm aax ace acm act adf adp ads aix alp apac apc apm apv argo_asf argo_brp argo_cvg av1 avs bethsoftvid bfi binka bink bmv boa c93 cdxl daud derf dhav dsicin dss dxa ea ea_cdata epaf film_cpk fsb fwse gdv genh hcom hnm iamf idcin idf ifv ipmovie iss jv kvag laf lmlm4 lvf lxf mca mm mmf mods moflex msf msp mtaf musx mv mvi nc nsp nsv nuv paf pmp pp_bnk psxstr redspark rl2 roq rpl rsd rso s337m sdr2 sds sdx sga siff simbiosis_imx sln smjpeg smk smush svag svs swf thp tiertexseq tmv ty usm vividas vivo vmd vpk wady wavarc wc3movie wsd wsvqa wve xmd xmv xvag yop'.split(' ')
].join(',');
function limitInputs(args) {
  if (args.includes('-i')) return args.flatMap(value => value === '-i' ? ['-format_whitelist', inputFormats, '-i'] : [value]);
  // A probe names its file last. Version and capability queries open nothing.
  return args.some(value => /^-show_(?:streams|format|packets|frames|chapters)$/.test(value)) ? [...args.slice(0, -1), '-format_whitelist', inputFormats, args.at(-1)] : args;
}
// Only known media operands are rewritten. Filter graphs, metadata, pipe URLs
// and arbitrary subprocess arguments retain their exact original spelling.
function mediaArguments(args, platform = process.platform) {
  // Generate only missing presentation timestamps from existing decode timestamps.
  const input = args.indexOf('-i');
  const file = input >= 0 ? args[input + 1] : args.at(-1);
  if (typeof file === 'string' && file !== 'pipe:0' && /\.(?:avi|mpg|mpeg|vob)$/i.test(file) && !args.includes('-fflags')) {
    args = [...args];
    args.splice(input >= 0 ? input : args.length - 1, 0, '-fflags', '+genpts');
  }
  args = limitInputs(args);
  if (platform !== 'win32') return args;
  return args.map((value, index) => typeof value === 'string' &&
    (index === args.length - 1 || args[index - 1] === '-i' || args[index - 1] === '-attach') && path.win32.isAbsolute(value) ? path.win32.toNamespacedPath(value) : value);
}
module.exports = { mediaArguments, inputFormats };
