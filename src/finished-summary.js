// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// What a finished job shows after a restart, when its source is no longer inspected.
// Display only: nothing here decides how a file is converted.
const text = ['action', 'codec', 'layout', 'sourceFormat', 'sourceCodec', 'sourceProfile', 'sourceLayout', 'language', 'title', 'reason', 'compatibility'];
const numbers = ['index', 'channels', 'sourceChannels'];
const flags = ['keepOriginal', 'copyOnly', 'replaceOriginal', 'warning'];
const LIMIT = 256;
const pick = (track, keys, valid) => Object.fromEntries(keys.filter(key => valid(track[key])).map(key => [key, track[key]]));
const amount = value => Number.isFinite(value) && value >= 0;
function finishedSummary(item) {
  return validateFinished({ size: item.size || 0, duration: item.duration || 0,
    tracks: (item.plan?.tracks || []).slice(0, LIMIT).map(track => ({ ...track, ...Object.fromEntries(text.filter(key => typeof track[key] === 'string').map(key => [key, track[key].slice(0, 1000)])) })) });
}
// A damaged summary is left out. It must not cost the user the rest of the queue.
function validateFinished(value) {
  if (!value || !amount(value.size) || !amount(value.duration) || !Array.isArray(value.tracks) || value.tracks.length > LIMIT ||
      value.tracks.some(track => !track || !['copy', 'extract', 'encode'].includes(track.action) || typeof track.codec !== 'string' || !Number.isSafeInteger(track.index))) return undefined;
  return { size: value.size, duration: value.duration, tracks: value.tracks.map(track => ({
    ...pick(track, text, entry => typeof entry === 'string' && entry.length <= 1000), ...pick(track, numbers, amount), ...pick(track, flags, entry => typeof entry === 'boolean') })) };
}
module.exports = { finishedSummary, validateFinished };
