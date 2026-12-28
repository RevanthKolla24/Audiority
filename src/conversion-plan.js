// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { audioLayout } = require('./audio-formats');
const { sourceFormat } = require('./profiles');
const { audioOutputMap } = require('./audio-output-map');
const { estimatedAudioBytes } = require('./conversion-estimates');

const names = { dts: 'DTS', dca: 'DTS', dtshd: 'DTS-HD', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', truehd: 'Dolby TrueHD', opus: 'Opus', vorbis: 'Vorbis' };
const languages = new Intl.DisplayNames(['en'], { type: 'language' });
const codecName = codec => names[codec] || (!codec ? 'Unknown audio' : codec.startsWith('pcm') ? 'PCM' : codec.toUpperCase());
const layoutName = (layout, channels) => layout ? layout.replace(/\(.*\)$/, '') : channels > 0 ? `${channels}-channel` : '';
function languageName(code) {
  if (!code || code === 'und') return '';
  try { return languages.of(code) || code; } catch { return code; }
}

// The plan already says what happens to the track, so keep only the cause.
const cause = reason => reason.replace(/^Unresolved compatibility: (.)/, (_, first) => first.toUpperCase()).replace(' Original retained; playback is not guaranteed.', '');

// Plain-language account of one job, shared by the queue, draft preview and
// report. Steps follow source order so each addition sits beside its original.
function conversionPlan(item) {
  const { plan } = item, streams = item.probe.streams.filter(stream => stream.codec_type === 'audio');
  const base = stream => {
    const layout = layoutName(audioLayout(stream), stream.channels);
    return [languageName(stream.tags?.language), codecName(sourceFormat(stream)), ['mono', 'stereo'].includes(layout) ? '' : layout].filter(Boolean).join(' ');
  };
  const counts = new Map(), titles = new Map();
  for (const stream of streams) {
    const name = base(stream), title = `${name}|${stream.tags?.title || ''}`;
    counts.set(name, (counts.get(name) || 0) + 1); titles.set(title, (titles.get(title) || 0) + 1);
  }
  // Similar tracks need their title or position to be told apart.
  const describe = stream => {
    const name = base(stream), title = stream.tags?.title || '';
    if (counts.get(name) === 1) return name;
    if (!title || titles.get(`${name}|${title}`) > 1) return `${name} (audio track ${streams.indexOf(stream) + 1})`;
    return `${name} “${title.length > 40 ? `${title.slice(0, 39)}…` : title}”`;
  };
  const dropped = item.probe.streams.filter(stream => plan.droppedStreams?.includes(stream.index) && !plan.omittedStreams?.includes(stream.index));
  if (plan.blocked) {
    return { steps: [], addedAudioBytes: 0, notes: plan.tracks.filter(track => track.blocked).map(track =>
      `Can’t convert ${describe(streams.find(stream => stream.index === track.index))}. ${cause(track.reason)}`) };
  }
  const steps = [], notes = [], entries = audioOutputMap(item);
  const kept = [];
  for (const entry of entries.filter(entry => !entry.compatibility)) {
    const { track, source } = entry, name = describe(source), asDefault = entry.default ? ' as default' : '';
    const converted = track.action !== 'copy';
    const target = `${codecName(track.codec)} ${layoutName(track.layout, track.channels)}${track.action === 'extract' ? ' core' : ''}`.replace(/ +/g, ' ');
    const original = !converted || track.keepOriginal;
    if (!original) {
      steps.push(`Convert ${name} to ${target}${asDefault}.`);
      notes.push(`The new file won’t include the original ${name} track.`);
    } else {
      if (!converted && !asDefault) kept.push(steps.length);
      steps.push(`Keep ${name}${asDefault}.`);
      const added = converted && entries.find(other => other.compatibility && other.track === track);
      if (added) steps.push(`Add ${target}${added.default ? ' as default' : ''}.`);
    }
    if (track.assumedLayout) notes.push(`${name} doesn’t say which speakers it uses, so the usual ${layoutName(track.sourceLayout)} order is assumed.`);
    if (track.rearToSide) notes.push(`Speaker change: the rear channels of ${name} move to the side positions in the ${codecName(track.codec)} track. All ${track.channels} channels stay separate.`);
    else if (track.placed && !track.downmix) notes.push(`Speaker change: ${codecName(track.codec)} has no ${layoutName(track.sourceLayout)} layout, so ${name} is stored as ${layoutName(track.layout)}. Unused speakers stay silent.`);
    else if (track.downmix) notes.push(`Speaker change: ${name} is mixed down from ${layoutName(track.sourceLayout)} to ${layoutName(track.layout)} in the ${codecName(track.codec)} track.`);
    else if (track.monoToStereo) notes.push(`Speaker change: mono ${name} plays equally from left and right in the ${codecName(track.codec)} track.`);
    if (track.copyOnly) notes.push(`Skipped for this file: ${name} is copied unchanged.`);
    else if (!converted && track.warning) notes.push(`Not converted: ${name}. ${cause(track.reason)}`);
  }
  if (kept.length > 3) {
    for (const index of kept.toReversed()) steps.splice(index, 1);
    steps.push(`Keep ${kept.length} other audio tracks unchanged.`);
  }
  for (const stream of dropped.filter(stream => stream.codec_type === 'audio')) steps.push(`Remove ${describe(stream)} (language filter).`);
  const subtitles = dropped.filter(stream => stream.codec_type === 'subtitle').length, converted = plan.subtitleConversions?.length || 0;
  if (subtitles) steps.push(`Remove ${subtitles} subtitle ${subtitles === 1 ? 'track' : 'tracks'} (language filter).`);
  if (plan.omittedStreams?.length) notes.push(`Left out: ${plan.omittedStreams.length} hidden or unsupported ${plan.omittedStreams.length === 1 ? 'stream' : 'streams'} MKV can’t hold. Your original file still has ${plan.omittedStreams.length === 1 ? 'it' : 'them'}.`);
  if (converted) steps.push(`Convert ${converted} subtitle ${converted === 1 ? 'track' : 'tracks'} to SRT.`);
  if (plan.needsConversion === false) return { steps: ['Nothing to convert. No new file will be created.'], notes, addedAudioBytes: 0 };
  // Unknown durations have only a disk-space reserve, not a usable estimate.
  return { steps, notes, addedAudioBytes: item.duration > 0 ? estimatedAudioBytes(item) : null };
}

module.exports = { conversionPlan };
