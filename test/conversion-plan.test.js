// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { conversionPlan } = require('../src/conversion-plan');
const { audioOutputPreview } = require('../src/audio-output-map');
const { conversionReport } = require('../src/conversion-report');
const { planFile } = require('../src/policy');
const { resolveProfile, newProfileSettings } = require('../src/profiles');

const capabilities = { ac3: { layouts: ['mono', 'stereo', '5.1(side)'], rates: [48000] }, dca: { layouts: ['mono', 'stereo', '5.1(side)'], rates: [48000] } };
const audio = (index, codec_name, channel_layout, channels, language, extra = {}) => ({ index, codec_type: 'audio', codec_name, channel_layout, channels,
  sample_rate: '48000', tags: { language, ...(extra.title ? { title: extra.title } : {}) }, disposition: { default: Number(!!extra.default) } });
function job(streams, settings, options = {}) {
  const profile = resolveProfile({ ...newProfileSettings(), allowRearToSide51: true, ac3Bitrate: 640, ...settings });
  const probe = { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264' }, ...streams] };
  const plan = planFile(probe, capabilities, profile, options);
  for (const track of plan.tracks) if (track.action !== 'copy') track.keepOriginal = profile.retentionMode === 'keep';
  return { probe, duration: 100, size: 1e9, plan };
}
const flacToAc3 = { rules: [{ source: 'flac', scope: 'any', target: 'ac3' }] };
const movie = () => [audio(1, 'flac', '5.1', 6, 'eng', { default: true }), audio(2, 'aac', 'stereo', 2, 'eng')];

test('plan explains kept, added and default tracks with size and speaker changes', () => {
  const plan = conversionPlan(job(movie(), flacToAc3));
  assert.equal(plan.steps.join(' '), 'Keep English FLAC 5.1. Add Dolby Digital 5.1 as default. Keep English AAC.');
  assert.deepEqual(plan.notes, ['Speaker change: the rear channels of English FLAC 5.1 move to the side positions in the Dolby Digital track. All 6 channels stay separate.']);
  assert.equal(plan.addedAudioBytes, 8000000);
});

test('plan discloses replacement, downmixing, mono expansion and per-file skips', () => {
  const replaced = conversionPlan(job(movie(), { ...flacToAc3, retentionMode: 'replace' }));
  assert.equal(replaced.steps.join(' '), 'Convert English FLAC 5.1 to Dolby Digital 5.1 as default. Keep English AAC.');
  assert.ok(replaced.notes.includes('The new file won’t include the original English FLAC 5.1 track.'));
  const downmix = conversionPlan(job([audio(1, 'flac', '7.1', 8, 'jpn', { default: true })],
    { ...flacToAc3, allowDownmix: true, downmixRules: [{ source: '7.1', target: '5.1(side)' }] }));
  assert.equal(downmix.steps.join(' '), 'Keep Japanese FLAC 7.1. Add Dolby Digital 5.1 as default.');
  assert.match(downmix.notes[0], /Japanese FLAC 7\.1 is mixed down from 7\.1 to 5\.1 in the Dolby Digital track/);
  const mono = conversionPlan(job([audio(1, 'aac', 'mono', 1, 'eng')], { rules: [{ source: 'aac', scope: 'any', target: 'pcm' }] }));
  assert.equal(mono.steps.join(' '), 'Keep English AAC. Add PCM stereo as default.');
  assert.match(mono.notes[0], /mono English AAC plays equally from left and right/);
  const skipped = conversionPlan(job([...movie(), audio(3, 'flac', 'stereo', 2, 'fre')], flacToAc3, { copyOnly: [1] }));
  assert.equal(skipped.steps.join(' '), 'Keep English FLAC 5.1 as default. Keep English AAC. Keep French FLAC. Add Dolby Digital stereo.');
  assert.deepEqual(skipped.notes, ['Skipped for this file: English FLAC 5.1 is copied unchanged.']);
});

test('blocked and no-op plans say so without promising an output', () => {
  const item = job([audio(1, 'flac', '7.1', 8, 'eng')], { ...flacToAc3, fitSurround: false }), plan = audioOutputPreview(item);
  assert.equal(plan.blocked, true);
  assert.deepEqual(plan.summary.steps, []);
  assert.deepEqual(plan.summary.notes, ['Can’t convert English FLAC 7.1. No allowed encoder can retain the 7.1 layout in requested AC3.']);
  assert.equal(plan.summary.addedAudioBytes, 0);
  const unchanged = conversionPlan(job([audio(1, 'aac', 'stereo', 2, 'eng')], flacToAc3));
  assert.deepEqual(unchanged, { steps: ['Nothing to convert. No new file will be created.'], notes: [], addedAudioBytes: 0 });
});

test('plan distinguishes similar tracks, names removed languages and tolerates odd metadata', () => {
  const similar = [audio(1, 'flac', '5.1', 6, 'eng', { default: true }), audio(2, 'aac', 'stereo', 2, 'eng', { title: 'Commentary' }), audio(3, 'aac', 'stereo', 2, 'eng')];
  assert.match(conversionPlan(job(similar, flacToAc3)).steps.join(' '), /Keep English AAC “Commentary”\. Keep English AAC \(audio track 3\)\.$/);
  const many = [similar[0], ...Array.from({ length: 5 }, (_, i) => audio(i + 2, 'aac', 'stereo', 2, ['fre', 'ger', 'spa', 'ita', 'jpn'][i]))];
  assert.equal(conversionPlan(job(many, flacToAc3)).steps.join(' '), 'Keep English FLAC 5.1. Add Dolby Digital 5.1 as default. Keep 5 other audio tracks unchanged.');
  const filtered = job([...movie(), audio(3, 'aac', 'stereo', 2, 'jpn')], { ...flacToAc3 });
  filtered.plan.droppedStreams = [3]; filtered.plan.tracks.pop();
  assert.match(conversionPlan(filtered).steps.join(' '), /Remove Japanese AAC \(language filter\)\.$/);
  const odd = job([audio(1, 'flac', '5.1', 6, 'not a language', { default: true }), audio(2, 'aac', undefined, 3, 'und')], flacToAc3);
  odd.duration = 0;
  const plan = conversionPlan(odd);
  assert.equal(plan.steps.join(' '), 'Keep not a language FLAC 5.1. Add Dolby Digital 5.1 as default. Keep AAC 3-channel.');
  assert.equal(plan.addedAudioBytes, null);
});

test('the finished report repeats the plan shown before Start', () => {
  const item = job(movie(), flacToAc3), { steps, notes } = audioOutputPreview(item).summary;
  const output = { streams: ['flac', 'aac', 'ac3'].map((codec_name, index) => ({ index, codec_type: 'audio', codec_name })) };
  assert.equal(conversionReport(item, output).split('\n')[0], `Completed plan: ${[...steps, ...notes].join(' ')}`);
});
