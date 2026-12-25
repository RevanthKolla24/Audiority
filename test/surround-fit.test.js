const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { planTrack } = require('../src/policy');
const { audioFilters } = require('../src/audio-processing');
const { newProfileSettings, resolveProfile, validateSettings } = require('../src/profiles');
const { Engine } = require('../src/engine');
const { toolPaths } = require('../src/tools');

const layouts = ['mono', 'stereo', 'quad(side)', '5.0(side)', '5.1(side)'];
const capabilities = { ac3: { layouts, rates: [48000] }, dca: { layouts, rates: [48000] } };
const source = (channel_layout, channels, extra) => ({ index: 1, codec_type: 'audio', codec_name: 'flac', channels, channel_layout, sample_rate: '48000', tags: {}, ...extra });
const profile = (target = 'ac3', extra = {}) => resolveProfile({ ...newProfileSettings(), rules: [{ source: '*', scope: 'any', target }], ...extra });
const plan = (stream, ...options) => planTrack(stream, capabilities, profile(...options));

// Each source speaker plays alone in its own time slot; returns the output speakers that carry it.
function heardFrom(layout, channels, filters) {
  const slot = 0.02, frames = 48000 * slot;
  const signal = Array.from({ length: channels }, (_, i) => `0.5*gte(t\\,${(i * slot).toFixed(2)})*lt(t\\,${((i + 1) * slot).toFixed(2)})`).join('|');
  const pcm = execFileSync(toolPaths().ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', `aevalsrc=${signal}:s=48000:c=${layout}:d=${channels * slot}`, '-af', filters.join(','), '-f', 'f32le', 'pipe:1']);
  const outputs = pcm.length / 4 / (frames * channels);
  return Array.from({ length: channels }, (_, i) => Array.from({ length: outputs }, (_, output) => output)
    .filter(output => Math.abs(pcm.readFloatLE(((i * frames + frames / 2) * outputs + output) * 4)) > 0.05));
}

test('surround fitting is on by default, for older saved profiles too, and can be turned off', () => {
  const { fitSurround, ...older } = newProfileSettings();
  assert.equal(fitSurround, true); assert.equal(validateSettings(older).fitSurround, true);
  assert.throws(() => validateSettings({ ...older, fitSurround: 'yes' }), /fitSurround/);
  for (const stream of [source('7.1', 8), source('5.1', 6), source('quad', 4), source(undefined, 6)]) {
    assert.equal(plan(stream).action, 'encode'); assert.equal(plan(stream, 'ac3', { fitSurround: false }).blocked, true);
  }
});

test('larger layouts become 5.1 with every source speaker still heard', () => {
  const left = [0], right = [1], center = [2], lfe = [3], sideLeft = [4], sideRight = [5], back = [4, 5];
  const expected = {
    '6.0': [left, right, center, back, sideLeft, sideRight], hexagonal: [left, right, center, sideLeft, sideRight, back],
    '6.1': [left, right, center, lfe, back, sideLeft, sideRight], '6.1(back)': [left, right, center, lfe, sideLeft, sideRight, back],
    '7.0': [left, right, center, sideLeft, sideRight, sideLeft, sideRight], '7.0(front)': [left, right, center, left, right, sideLeft, sideRight],
    '7.1': [left, right, center, lfe, sideLeft, sideRight, sideLeft, sideRight],
    '7.1(wide)': [left, right, center, lfe, sideLeft, sideRight, left, right], '7.1(wide-side)': [left, right, center, lfe, left, right, sideLeft, sideRight],
    octagonal: [left, right, center, sideLeft, sideRight, back, sideLeft, sideRight],
    '5.1.2': [left, right, center, lfe, sideLeft, sideRight, left, right], '5.1.4': [left, right, center, lfe, sideLeft, sideRight, left, right, sideLeft, sideRight],
    '7.1.2': [left, right, center, lfe, sideLeft, sideRight, sideLeft, sideRight, left, right],
    '7.1.4': [left, right, center, lfe, sideLeft, sideRight, sideLeft, sideRight, left, right, sideLeft, sideRight]
  };
  for (const [layout, speakers] of Object.entries(expected)) {
    const track = plan(source(layout, speakers.length));
    assert.deepEqual([track.action, track.layout, track.channels, track.keepsOriginal], ['encode', '5.1(side)', 6, true], layout);
    assert.deepEqual(heardFrom(layout, speakers.length, audioFilters(track)), speakers, layout);
  }
  // No center speaker exists here, so a 5.1 version would invent one.
  assert.equal(plan(source('6.1(front)', 7)).blocked, true);
});

test('rear speakers move to the side without combining channels', () => {
  for (const target of ['ac3', 'dts']) for (const [layout, channels] of [['quad', 4], ['5.0', 5], ['5.1', 6]]) {
    const track = plan(source(layout, channels), target);
    assert.deepEqual([track.layout, track.channels, !!track.downmix, !!track.keepsOriginal], [`${layout}(side)`, channels, false, false]);
    assert.deepEqual(heardFrom(layout, channels, audioFilters(track)), Array.from({ length: channels }, (_, i) => [i]));
  }
});

test('a mixed or assumed version never replaces the original', () => {
  const engine = new Engine({}); engine.capabilities = capabilities;
  engine.setProfile(profile('ac3', { retentionMode: 'replace' }));
  const kept = stream => engine.replan({ probe: { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264' }, stream] } }).plan.tracks[0].keepOriginal;
  assert.equal(kept(source('7.1', 8)), true); assert.equal(kept(source(undefined, 6)), true); assert.equal(kept(source(undefined, 8)), true);
  assert.equal(kept(source('5.1', 6)), false); assert.equal(kept(source('stereo', 2)), false);
  // Uncommon channel counts have no usual meaning, so nothing is guessed.
  assert.equal(plan(source(undefined, 7)).blocked, true);
});
