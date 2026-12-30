// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Queue membership only: never touches media files. Restore exact order on save failure.
async function removeQueueItems(items, action, persist) {
  if (!action || !['completed', 'selected'].includes(action.type)) throw new Error('Invalid queue action.');
  if (action.type === 'selected' && (!Array.isArray(action.ids) || action.ids.some(id => typeof id !== 'string' || !items.has(id)))) throw new Error('Unknown queue selection.');
  const selected = new Set(action.ids || []);
  const removed = [...items.values()].filter(item => action.type === 'completed' ? item.status === 'Complete' : selected.has(item.id));
  // An output that can never be confirmed, such as one deleted by hand, would otherwise hold its job forever.
  const reviewed = item => action.type === 'selected' && item.status === 'Needs attention' && !item.output;
  if (removed.some(item => item.persistencePending || item.publicationPending || item.publicationIntent && !reviewed(item) || item.outputUnavailable)) throw new Error('Resolve output recovery and pending saves before removing these jobs.');
  const previous = new Map(items);
  try {
    for (const item of removed) items.delete(item.id);
    await persist();
  } catch (error) {
    items.clear(); for (const [id, item] of previous) items.set(id, item);
    throw error;
  }
  return removed.map(item => item.id);
}
async function setTrackCopyOnly(item, index, copyOnly, { persist, replan, selection = 'copyOnly' }) {
  if (!['copyOnly', 'replaceOriginal'].includes(selection)) throw new Error('Invalid audio selection.');
  if (!item?.probe || item.output || item.inspectionFailed || item.publicationIntent || item.persistencePending || item.publicationPending || !['Ready', 'Unchanged', 'Needs attention', 'Error', 'Cancelled'].includes(item.status)) throw new Error('This queued file cannot be edited.');
  if (!Number.isSafeInteger(index) || typeof copyOnly !== 'boolean' || !item.probe.streams.some(stream => stream.index === index && stream.codec_type === 'audio')) throw new Error('Unknown audio track.');
  const previous = { trackSelection: item.trackSelection, plan: item.plan, status: item.status, error: item.error };
  const indices = new Set(item.trackSelection?.[selection] || []);
  if (copyOnly) indices.add(index); else indices.delete(index);
  if (indices.size > 256) throw new Error('Too many individual audio selections.');
  item.trackSelection = { ...item.trackSelection, identity: { ...item.inspectionSnapshot }, copyOnly: item.trackSelection?.copyOnly || [], [selection]: [...indices] };
  const opposite = selection === 'copyOnly' ? 'replaceOriginal' : 'copyOnly';
  if (copyOnly && item.trackSelection[opposite]) item.trackSelection[opposite] = item.trackSelection[opposite].filter(value => value !== index);
  try {
    replan(item);
    item.status = item.plan.blocked ? 'Needs attention' : item.plan.needsConversion ? 'Ready' : item.plan.unresolved ? 'Needs attention' : 'Unchanged';
    item.error = '';
    await persist();
  } catch (error) { Object.assign(item, previous); throw error; }
  return item;
}
module.exports = { removeQueueItems, setTrackCopyOnly };
