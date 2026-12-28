// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { fitLayout } = require('./speaker-layouts');
// Shared by command construction and reporting, so reports describe applied filters.
function audioFilters(track, preferences = {}, profile) {
  if (track.action !== 'encode') return [];
  const filters = [];
  if (track.monoToStereo) {
    if (track.sourceLayout !== 'mono' || track.layout !== 'stereo' || track.channels !== 2) throw new Error('Invalid mono to stereo mapping.');
    filters.push('pan=stereo|c0=c0|c1=c0');
  }
  if (track.rearToSide) {
    const kept = { '5.1': ['FL', 'FR', 'FC', 'LFE'], '5.0': ['FL', 'FR', 'FC'], quad: ['FL', 'FR'] }[track.sourceLayout];
    if (!kept || track.layout !== `${track.sourceLayout}(side)` || track.channels !== kept.length + 2 || track.downmix) throw new Error('Invalid rear-to-side surround mapping.');
    filters.push(`channelmap=map=${[...kept.map(name => `${name}-${name}`), 'BL-SL', 'BR-SR'].join('|')}:channel_layout=${track.layout}`);
  }
  // A layout the file did not state is named here, by channel order, when nothing below does it.
  if (track.plainStereo || track.assumedLayout && !track.placed && !track.downmix && !track.rearToSide) {
    filters.push(`channelmap=map=${Array.from({ length: track.channels }, (_, index) => index).join('|')}:channel_layout=${track.layout}`);
  }
  if (track.placed) {
    const placed = fitLayout(track.sourceLayout, track.sourceChannels);
    if (placed?.layout !== track.layout || placed.channels !== track.channels) throw new Error('Invalid speaker placement.');
    filters.push(placed.filter);
  } else if (track.downmix) {
    if (track.sourceLayout === '6.1(front)' && track.layout !== 'stereo') {
      throw new Error('6.1(front) has no discrete center; conversion to a center-equipped layout is not supported.');
    }
    filters.push(`aresample=${track.assumedLayout ? `in_chlayout=${track.sourceLayout}:` : ''}out_chlayout=${track.layout}:rematrix_maxval=1:lfe_mix_level=0`);
  }
  if (track.downmix && track.sourceLayout?.startsWith('7.1') && ['5.1', '5.1(side)'].includes(track.layout) &&
      (preferences.dialogueBoost || profile?.dialogueBoost || profile?.settings?.dialogueBoost)) {
    const surround = track.layout === '5.1(side)' ? ['SL', 'SR'] : ['BL', 'BR'];
    filters.push(`pan=${track.layout}|FL=FL|FR=FR|FC=1.5*FC|LFE=LFE|${surround[0]}=${surround[0]}|${surround[1]}=${surround[1]}`);
  }
  if (!track.skipNormalization && (preferences.normalizeVolume || profile?.normalizeVolume || profile?.settings?.normalizeVolume)) filters.push('dynaudnorm=f=150:g=15');
  return filters;
}

module.exports = { audioFilters };
