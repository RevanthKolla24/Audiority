// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Matroska may expose copied artwork as ordinary video. Classify it from the
// source disposition, never from the output flags or a one-frame heuristic.
function isAttachedPicture(stream) { return stream.codec_type === 'video' && stream.disposition?.attached_pic === 1; }
function isTimedVideo(stream) { return stream.codec_type === 'video' && !isAttachedPicture(stream); }
function isPlayableStream(stream) { return stream.codec_type === 'audio' || isTimedVideo(stream); }
// Raw audio streams store no length. FFprobe guesses one from the bitrate, which can be far off.
const lengthlessFormats = ['aac', 'loas', 'mp3', 'ac3', 'eac3', 'dts', 'truehd', 'mlp'];
const hasStoredLength = probe => !lengthlessFormats.includes(probe.format?.format_name);
module.exports = { isAttachedPicture, isTimedVideo, isPlayableStream, hasStoredLength };
