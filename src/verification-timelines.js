// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const readline = require('node:readline');
const { finished } = require('node:stream/promises');
const os = require('node:os');
const path = require('node:path');
const { onSystemDrive } = require('./system-drive');

// Store compact timing records, never media or packet payloads.
// Callers await append so even a file with millions of gaps stays bounded.
async function verificationTimelines() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-timelines-')).catch(onSystemDrive);
  const handles = new Map();
  const buffers = new Map();
  let buffered = 0;
  const file = key => path.join(directory, key);
  let pending = Promise.resolve();
  const flush = async key => {
    const buffer = buffers.get(key);
    if (!buffer) return;
    // Detach first: records arriving during this write belong to the next buffer.
    buffered -= buffer.bytes; buffers.delete(key);
    if (!handles.has(key)) handles.set(key, await fs.open(file(key), 'wx', 0o600).catch(onSystemDrive));
    await handles.get(key).writeFile(buffer.text).catch(onSystemDrive);
  };
  return {
    // Returns a promise only when a write is due; most records just join a buffer.
    append(key, values) {
      const line = JSON.stringify(values) + '\n', bytes = line.length;
      let buffer = buffers.get(key);
      if (!buffer) buffers.set(key, buffer = { text: '', bytes: 0 });
      buffer.text += line; buffer.bytes += bytes; buffered += bytes;
      if (buffer.bytes < 64 * 1024 && buffered < 512 * 1024) return;
      const work = pending.then(async () => {
        if (buffers.get(key)?.bytes >= 64 * 1024) await flush(key);
        // Bound aggregate buffering even with hundreds of streams. Batching
        // avoids a filesystem write for every video/audio packet.
        if (buffered >= 512 * 1024) for (const candidate of [...buffers.keys()]) { await flush(candidate); if (buffered < 256 * 1024) break; }
      });
      pending = work.catch(() => {});
      return work;
    },
    async *read(key) {
      const work = pending.then(() => flush(key)); pending = work.catch(() => {}); await work;
      if (!handles.has(key)) return;
      const stream = createReadStream(file(key), { highWaterMark: 16 * 1024 });
      const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
      try { for await (const line of lines) yield JSON.parse(line); }
      finally { lines.close(); stream.destroy(); await finished(stream).catch(() => {}); }
    },
    async close() {
      await pending;
      buffers.clear(); buffered = 0;
      await Promise.all([...handles.values()].map(handle => handle.close()));
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  };
}
async function *mergedRuns(records, tolerance) {
  let previous;
  for await (const next of records) {
    if (previous && next[0] - previous[1] <= tolerance) previous[1] = Math.max(previous[1], next[1]);
    else { if (previous) yield previous; previous = next; }
  }
  if (previous) yield previous;
}
async function compareTimeline(before, after, { shift = 0, tolerance, audio = false, signal } = {}) {
  // Encoder padding applies at the boundaries. Applying that allowance between
  // every packet would hide repeated missing frames throughout the movie.
  const source = (audio ? mergedRuns(before, .002001) : before)[Symbol.asyncIterator]();
  const output = (audio ? mergedRuns(after, .002001) : after)[Symbol.asyncIterator]();
  try {
    while (true) {
      if (signal?.aborted) throw new Error('Cancelled');
      const [a, b] = await Promise.all([source.next(), output.next()]);
      if (a.done || b.done) {
        if (a.done !== b.done) throw new Error(`Verification failed: ${audio ? 'audio coverage has missing intervals' : 'subtitle cue count changed'}.`);
        return;
      }
      if (Math.abs(b.value[0] - a.value[0] - shift) > tolerance ||
          (audio || a.value[1] !== null) && (b.value[1] === null || Math.abs(b.value[1] - a.value[1] - (audio ? shift : 0)) > tolerance)) {
        throw new Error(`Verification failed: ${audio ? 'audio coverage has missing or shifted intervals' : 'subtitle cue timing changed'}.`);
      }
    }
  } finally { await Promise.all([source.return?.(), output.return?.()]); }
}
async function comparePacketTimeline(before, after, { shift = 0, tolerance, signal } = {}) {
  const source = before[Symbol.asyncIterator](), output = after[Symbol.asyncIterator]();
  try {
    for (let packet = 0; ; packet++) {
      if (signal?.aborted) throw new Error('Cancelled');
      const [a, b] = await Promise.all([source.next(), output.next()]);
      if (a.done || b.done) {
        if (a.done !== b.done) throw new Error('Verification failed: copied packet count changed.');
        return;
      }
      for (let i = 0; i < a.value.length; i++) {
        if (a.value[i] === null && b.value[i] === null) continue;
        // MKV stores no decode times. Readers work them out from the display times checked here,
        // and get the first few wrong until they have seen enough reordered frames.
        if (i > 0 && (a.value[i] === null || b.value[i] === null || packet < 16)) continue;
        if (a.value[i] === null || b.value[i] === null || Math.abs(b.value[i] - a.value[i] - shift) > tolerance) {
          throw new Error('Verification failed: copied packet timing changed within the stream.');
        }
      }
    }
  } finally { await Promise.all([source.return?.(), output.return?.()]); }
}
module.exports = { verificationTimelines, compareTimeline, comparePacketTimeline };
