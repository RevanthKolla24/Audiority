// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { setTimeout: sleep } = require('node:timers/promises');
const DELAYS = [100, 250, 500, 1000];
// Retry only sharing/access failures. Every operation must remain independently safe.
async function retryWindows(operation, { platform = process.platform, signal, wait = sleep, retryable = error => ['EPERM', 'EACCES', 'EBUSY'].includes(error.code) } = {}) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try { return await operation(attempt); }
    catch (error) {
      if (platform !== 'win32' || attempt === DELAYS.length || !retryable(error)) throw error;
      await wait(DELAYS[attempt], undefined, { signal });
    }
  }
}
module.exports = { retryWindows, RETRY_DELAYS: DELAYS };
