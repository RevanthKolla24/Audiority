// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { resolveProfile, newProfileSettings } = require('../src/profiles');
const { setTrackCopyOnly } = require('../src/queue-actions');
const { trashOriginal } = require('../src/trash-original');

test('decoder-only reference inputs complete verified conversions and protect excluded originals', {
  skip: !process.env.AUDIORITY_AUDIO_SAMPLES, timeout: 600000
}, async t => {
  const directory = process.env.AUDIORITY_AUDIO_SAMPLES;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-references-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new Engine(toolPaths()); await engine.initialize();
  for (const name of (await fs.readdir(directory)).filter(name => /\.(wav|amr|ape|shn|tak|mpc|wma|mp1)$/.test(name))) await t.test(name, async st => {
    const input = path.join(directory, name), before = await hashFile(input);
    for (const target of ['ac3', 'dts', 'pcm']) await st.test(target, async () => {
      engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: '*', scope: 'any', target }] }));
      const item = await engine.inspect(input), track = item.plan.tracks[0];
      assert.equal(track.action, 'encode', track.reason);
      if (name === 'wmalossless.wma') {
        assert.equal(item.plan.blocked, true);
        assert.match(item.probe.streams[0].audiorityInput.decodeError, /non.*monoton/i);
        await assert.rejects(engine.convert(item, root), /Conversion blocked/);
        assert.equal(await hashFile(input), before);
        return;
      }
      if (track.originalIncompatible) {
        assert.equal(item.plan.blocked, true); item.status = 'Needs attention';
        await setTrackCopyOnly(item, track.index, true, { selection: 'replaceOriginal', persist: async () => {}, replan: item => engine.replan(item) });
      }
      assert.equal(item.plan.blocked, false, item.plan.warnings.join('\n'));
      const result = await engine.convert(item, root);
      assert.equal((await engine.probe(result.output)).streams.filter(s => s.codec_type === 'audio').length, track.originalIncompatible ? 1 : 2);
      assert.equal(await hashFile(input), before);
      if (track.originalIncompatible) {
        const warnings = await trashOriginal(item, result, { enabled: true, trashItem: () => assert.fail('Source must remain protected') });
        assert.match(warnings.join(' '), /Original retained/);
      }
    });
  });
});
