// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * finish-notice.js
 * Tells people the queue is done when they are looking at something else.
 */
const movies = count => `${count} ${count === 1 ? 'file' : 'files'}`;
// Cancelling is the user's own action, and an empty run has nothing to report.
function finishNotice({ completed = 0, failed = 0, cancelled = false } = {}) {
  if (cancelled || completed + failed === 0) return null;
  if (!failed) return { title: 'Audiority is finished', body: `${movies(completed)} converted.` };
  return { title: completed ? 'Audiority finished with problems' : 'Audiority could not convert your files',
    body: `${completed ? `${movies(completed)} converted. ` : ''}${movies(failed)} failed. Open Audiority to see why.` };
}
let shown; // Kept so a click still works after the function returns.
function announceFinish(result, { window, open, app, Notification, enabled, platform = process.platform }) {
  const notice = finishNotice(result);
  if (!notice || !enabled || !window) return false;
  const closed = window.isDestroyed(); // Still working from the menu bar or tray.
  if (!closed && window.isFocused()) return false;
  // macOS shows notifications only for signed apps, so the Dock icon also asks for attention.
  if (platform === 'darwin') app.dock?.bounce('informational');
  else if (!closed) { window.flashFrame(true); window.once('focus', () => window.flashFrame(false)); }
  if (Notification.isSupported()) {
    shown = new Notification(notice);
    shown.on('click', open);
    shown.on('failed', () => { shown = undefined; });
    shown.show();
  }
  return true;
}
module.exports = { finishNotice, announceFinish };
