// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePacket } = require('../src/packet-records');
const { verificationTimelines } = require('../src/verification-timelines');

test('packet lines parse once and leave unavailable values undefined', () => {
  const hash = `SHA256:${'a'.repeat(64)}`;
  assert.deepEqual(parsePacket(`stream_index=3|pts_time=-0.021000|dts_time=N/A|duration_time=0.032000|pos=48|data_hash=${hash}`),
    { index: 3, pts: -0.021, duration: 0.032, position: 48, hash });
  assert.deepEqual(parsePacket('stream_index=0|pts_time=|duration_time=-1|pos=N/A'), { index: 0 });
  assert.deepEqual(parsePacket('data_hash='), { hash: '' });
  assert.deepEqual(parsePacket(''), {});
});

test('buffered timing records keep their order across interleaved writes', async () => {
  const timelines = await verificationTimelines();
  try {
    const count = 30000;
    let writes = 0;
    for (let index = 0; index < count; index++) {
      const pending = ['first', 'second'].map(key => timelines.append(key, [index, null])).filter(Boolean);
      writes += pending.length; await Promise.all(pending);
    }
    assert.ok(writes > 0 && writes < count / 100);
    for (const key of ['first', 'second']) {
      let expected = 0;
      for await (const [value, missing] of timelines.read(key)) { assert.equal(value, expected++); assert.equal(missing, null); }
      assert.equal(expected, count);
    }
  } finally { await timelines.close(); }
});
