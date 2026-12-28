// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * quick-setup.js
 * Answers to "What do you watch on?" for people who do not know audio formats. Each answer fills the
 * normal profile form. Dolby Digital is added beside the original, so an unconfirmed device loses nothing.
 */
const { newProfileSettings, validateSettings } = require('./profiles');

const toDolbyDigital = (sources, scope = 'any') => sources.map(source => ({ source, scope, target: 'ac3' }));
const unusual = toDolbyDigital(['dts', 'dtshd', 'truehd', 'flac', 'alac', 'pcm', 'opus', 'vorbis']);
// Optical and coaxial cables cannot carry Dolby Digital Plus or surround AAC.
const cable = [...unusual, ...toDolbyDigital(['eac3', 'aac'], 'surround')];
const summary = 'Movies with sound that often won’t play, such as DTS or TrueHD, get a Dolby Digital track. The original sound and video stay in the new file, so it is a little bigger. Movies that already have Dolby Digital are skipped. Most devices like yours play Dolby Digital, but check one movie before converting the rest.';
const answers = [
  { id: 'tv', label: 'Smart TV', hint: 'Apps on the TV itself', name: 'Smart TV', summary, rules: unusual },
  { id: 'streamer', label: 'Streaming stick or box', hint: 'Fire TV, Roku, Apple TV, Google TV', name: 'Streaming device', summary, rules: unusual },
  { id: 'soundbar', label: 'Soundbar', hint: 'Connected to your TV by HDMI', name: 'Soundbar', summary, rules: unusual },
  { id: 'cable', label: 'Speakers on an optical cable', hint: 'Older surround systems and soundbars', name: 'Surround system', rules: cable,
    summary: 'Surround sound that an optical cable can’t carry gets a Dolby Digital track. The original sound and video stay in the new file, so it is a little bigger. Movies that already have Dolby Digital are skipped. Check one movie before converting the rest.' },
  { id: 'receiver', label: 'Home theater receiver', hint: 'Find your model next', name: '', summary: '', rules: null },
  { id: 'unsure', label: 'Something else', hint: 'Uses the safe choice', name: 'My movies', summary, rules: unusual }
];
// available: the formats this copy of FFmpeg can read; a rule for anything else would block saving.
function quickSetups(available) {
  return answers.map(({ rules, ...answer }) => ({ ...answer, settings: validateQuick(rules, available) }));
}
function validateQuick(rules, available) {
  if (!rules) return null;
  return validateSettings({ ...newProfileSettings(), skipCovered: true, rules: rules.filter(rule => available.includes(rule.source)) });
}
module.exports = { quickSetups };
