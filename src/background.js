// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * background.js
 * Keeps work going from the menu bar or system tray after the window closes. The window's web page is gone
 * by then, which frees its memory; opening Audiority again builds a new one from the live queue.
 */
const { taskbarProgress } = require('./windows-runtime');

function backgroundStatus({ running, paused, importing, watching, jobs }) {
  if (importing) return 'Checking new movies';
  if (running) {
    const count = jobs.filter(item => ['Converting', 'Verifying', 'Publishing'].includes(item.status)).length;
    return count ? `Converting ${count} ${count === 1 ? 'movie' : 'movies'}${paused ? ', then pausing' : ''}` : paused ? 'Paused' : 'Converting';
  }
  return watching ? 'Watching for new movies' : 'Finished';
}

function createBackground({ Tray, Menu, icon, state, open, setPaused, quit, platform = process.platform }) {
  let tray, shown = '', menu = '';
  function refresh() {
    if (!tray) return;
    const now = { ...state(), jobs: [...state().jobs] };
    const text = backgroundStatus(now), { value, mode } = taskbarProgress(now.jobs, now);
    const percent = mode === 'normal' ? `${Math.floor(value * 100)}%` : '';
    // The menu changes only with its words, so an open menu is not rebuilt for every percent.
    const nextMenu = JSON.stringify([text, now.running, now.paused]);
    if (nextMenu !== menu) {
      menu = nextMenu;
      tray.setContextMenu(Menu.buildFromTemplate([{ label: text, enabled: false }, { type: 'separator' }, { label: 'Open Audiority', click: open },
        ...(now.running ? [{ label: now.paused ? 'Resume' : 'Pause after current movies', click: () => setPaused(!state().paused) }] : []),
        { type: 'separator' }, { label: 'Quit Audiority', click: quit }]));
    }
    const nextShown = `Audiority: ${text}${percent && ` (${percent})`}`;
    if (nextShown === shown) return;
    shown = nextShown;
    tray.setToolTip(shown);
    if (platform === 'darwin') tray.setTitle(percent && ` ${percent}`);
  }
  return {
    get active() { return !!tray; },
    refresh,
    start() {
      if (tray) return;
      tray = new Tray(icon());
      // On macOS a click opens the menu. On Windows people expect it to open the app.
      if (platform !== 'darwin') tray.on('click', open);
      shown = menu = ''; refresh();
    },
    stop() { tray?.destroy(); tray = undefined; }
  };
}
module.exports = { backgroundStatus, createBackground };
