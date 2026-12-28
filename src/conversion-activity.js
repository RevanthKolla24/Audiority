// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { performance } = require('node:perf_hooks');
function conversionActivity(callback, { duration = 0, now = () => performance.now(), tickMs = 1000 } = {}) {
  let phase = '', started = now(), last = started, bytesDone = 0, totalBytes = 0, mediaTimeSeconds = 0;
  const emit = () => callback({ phase, elapsedSeconds: Math.max(0, (now() - started) / 1000), lastActivitySecondsAgo: Math.max(0, (now() - last) / 1000), bytesDone, totalBytes, mediaTimeSeconds, durationKnown: Number.isFinite(duration) && duration > 0 });
  const timer = setInterval(() => { try { emit(); } catch { /* UI reporting cannot leave an uncaught timer exception. */ } }, tickMs); timer.unref?.();
  return {
    start(name, size = 0) { phase = name; started = last = now(); bytesDone = mediaTimeSeconds = 0; totalBytes = size; emit(); },
    touch() { last = now(); },
    advance(update) {
      if ((update.bytesDone ?? 0) > bytesDone || (update.mediaTimeSeconds ?? 0) > mediaTimeSeconds) last = now();
      bytesDone = Math.max(bytesDone, update.bytesDone || 0); mediaTimeSeconds = Math.max(mediaTimeSeconds, update.mediaTimeSeconds || 0); emit();
    },
    close() { clearInterval(timer); }
  };
}
module.exports = { conversionActivity };
