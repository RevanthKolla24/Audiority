// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * queue-priority.js
 * Orders jobs without interrupting the current conversion. Main.js selects the next eligible job. Guide: newest-priority comparison; attempted-job filtering.
 */
function comparePriority(a, b) {
  return (b.priority || 0) - (a.priority || 0);
}
function nextQueueItem(items, attempted) {
  let next;
  for (const item of items.values()) {
    if (attempted.has(item.id) || item.output || item.inspectionFailed || item.publicationIntent || item.plan?.blocked || !item.plan?.needsConversion || !['Ready', 'Error', 'Cancelled'].includes(item.status)) continue;
    if (!next || comparePriority(item, next) < 0) next = item;
  }
  return next;
}
module.exports = { comparePriority, nextQueueItem };
