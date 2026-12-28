// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * speaker-layouts.js
 * Fits layouts the target format cannot hold into quad, 5.0 or 5.1 with side speakers. FFmpeg's own
 * mixer skips some speakers without saying so, so each one's destination is written out here.
 */
const CHANNELS = {
  '2.1': 'FL+FR+LFE', '3.0': 'FL+FR+FC', '3.0(back)': 'FL+FR+BC', '3.1': 'FL+FR+FC+LFE', '4.0': 'FL+FR+FC+BC', '4.1': 'FL+FR+FC+LFE+BC',
  '3.1.2': 'FL+FR+FC+LFE+TFL+TFR', '6.0(front)': 'FL+FR+FLC+FRC+SL+SR', '6.1(front)': 'FL+FR+LFE+FLC+FRC+SL+SR', cube: 'FL+FR+BL+BR+TFL+TFR+TBL+TBR',
  '5.1.2(back)': 'FL+FR+FC+LFE+BL+BR+TFL+TFR', '5.1.6': 'FL+FR+FC+LFE+SL+SR+TC+TFL+TFC+TFR+TBL+TBR', '7.1.6': 'FL+FR+FC+LFE+BL+BR+SL+SR+TC+TFL+TFC+TFR+TBL+TBR',
  '7.2.3': 'FL+FR+FC+LFE+BL+BR+SL+SR+TFL+TFR+TBC+LFE2', '9.1.4': 'FL+FR+FC+LFE+BL+BR+FLC+FRC+SL+SR+TFL+TFR+TBL+TBR',
  '9.1.6': 'FL+FR+FC+LFE+BL+BR+FLC+FRC+SL+SR+TFL+TFR+TBL+TBR+TSL+TSR', hexadecagonal: 'FL+FR+FC+BL+BR+BC+SL+SR+TFL+TFC+TFR+TBL+TBC+TBR+WL+WR',
  '22.2': 'FL+FR+FC+LFE+BL+BR+FLC+FRC+BC+SL+SR+TC+TFL+TFC+TFR+TBL+TBC+TBR+LFE2+TSL+TSR+BFC+BFL+BFR'
};
const OUTPUTS = { 'quad(side)': ['FL', 'FR', 'SL', 'SR'], '5.0(side)': ['FL', 'FR', 'FC', 'SL', 'SR'], '5.1(side)': ['FL', 'FR', 'FC', 'LFE', 'SL', 'SR'] };
// Speakers without an exact match play from the nearest ones. Between two speakers, the power is shared equally.
const NEAREST = {
  BL: ['SL'], BR: ['SR'], BC: ['SL', 'SR'], FLC: ['FL'], FRC: ['FR'], WL: ['SL'], WR: ['SR'], LFE2: ['LFE'],
  TFL: ['FL'], TFR: ['FR'], TFC: ['FC'], TC: ['SL', 'SR'], TBL: ['SL'], TBR: ['SR'], TBC: ['SL', 'SR'], TSL: ['SL'], TSR: ['SR'],
  BFL: ['FL'], BFR: ['FR'], BFC: ['FC']
};

// Accepts a layout name, or FFmpeg's "4 channels (FL+FR+LFE+BC)" form. Returns null when any speaker has no known place.
function fitLayout(layout, channels) {
  const names = (CHANNELS[layout] || /^\d+ channels \(([A-Z0-9+]+)\)$/.exec(layout)?.[1])?.split('+');
  if (!names || names.length !== channels) return null;
  const places = names.map(name => OUTPUTS['5.1(side)'].includes(name) ? [name] : NEAREST[name]);
  if (places.includes(undefined)) return null;
  const used = new Set(places.flat()), target = used.has('LFE') ? '5.1(side)' : used.has('FC') ? '5.0(side)' : 'quad(side)';
  const rows = OUTPUTS[target].map(output => places.flatMap((place, index) => !place.includes(output) ? [] :
    [{ index, gain: (names[index] === output ? 1 : Math.SQRT1_2) }]));
  // One shared gain keeps the balance between speakers while leaving room for full-volume peaks.
  const peak = Math.max(1, ...rows.map(row => row.reduce((sum, item) => sum + item.gain, 0)));
  const mix = rows.map((row, output) => `c${output}=${row.map(({ index, gain }) => `${(gain / peak).toFixed(4)}*c${index}`).join('+') || '0*c0'}`);
  return { layout: target, channels: OUTPUTS[target].length, combines: rows.some(row => row.length > 1), filter: `pan=${target}|${mix.join('|')}` };
}

module.exports = { fitLayout };
