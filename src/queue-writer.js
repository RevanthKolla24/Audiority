// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fields = ['id', 'autoConvert', 'file', 'status', 'output', 'outputSnapshot', 'finished', 'publicationPending', 'outputUnavailable', 'outputChanged', 'persistenceWarning', 'temporaryOutput', 'temporaryOutputSnapshot', 'temporaryOutputCreation', 'relativeDirectory', 'sidecars', 'importWarnings', 'warnings', 'persistencePending', 'error', 'priority', 'timings', 'conversionReport', 'failureReports', 'diagnostic', 'verificationStage', 'inspectionFailed', 'publicationIntent', 'trackSelection'];
function snapshotQueue(items) {
  return new Map([...items].map(([id, item]) => [id, structuredClone(Object.fromEntries(fields.map(key => [key, item[key]])))]));
}
// Advisory changes share one timer and are cloned only when the writer is
// available. Required fences capture immediately and cannot be overtaken.
function createQueueWriter({ snapshot, write, onError = () => {}, delay = 150 }) {
  let tail = Promise.resolve(), timer, generation = 0, dirty = false, advisoryPending = false;
  const enqueue = operation => {
    const result = tail.then(operation);
    tail = result.catch(onError);
    return result;
  };
  function save(required = false) {
    if (required) {
      clearTimeout(timer); timer = undefined; dirty = false; generation++;
      const value = snapshot();
      return enqueue(() => write(value));
    }
    dirty = true;
    if (!timer && !advisoryPending) {
      const scheduled = generation;
      timer = setTimeout(() => {
        timer = undefined;
        advisoryPending = true;
        void enqueue(async () => {
          try {
            if (scheduled !== generation || !dirty) return;
            dirty = false;
            await write(snapshot());
          } finally { advisoryPending = false; if (dirty) void save(); }
        }).catch(() => {});
      }, delay);
      timer.unref?.();
    }
    return Promise.resolve();
  }
  return { save, idle: () => tail };
}
module.exports = { createQueueWriter, snapshotQueue };
