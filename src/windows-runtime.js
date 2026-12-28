// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { retryWindows } = require('./fs-retry');

function validateWindowState(value) {
  if (!value || value.version !== 1 || typeof value.maximized !== 'boolean' || !value.bounds ||
      !['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(value.bounds[key]) && Math.abs(value.bounds[key]) < 1e7) ||
      value.bounds.width < 1 || value.bounds.height < 1) throw new Error('Invalid window state.');
  return { version: 1, maximized: value.maximized, bounds: Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, value.bounds[key]])) };
}

// All geometry is in Electron's logical pixels, including the monitor work area.
function windowGeometry(state, displays) {
  const areas = displays.map(display => display.workArea).filter(area => area && area.width > 0 && area.height > 0);
  if (!areas.length) throw new Error('No usable display.');
  try { state = validateWindowState(state); } catch { state = null; }
  const saved = state?.bounds;
  const overlap = area => saved ? Math.max(0, Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)) *
    Math.max(0, Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y)) : 0;
  const area = [...areas].sort((a, b) => overlap(b) - overlap(a))[0];
  const minWidth = Math.min(960, area.width), minHeight = Math.min(680, area.height);
  const width = Math.min(area.width, Math.max(minWidth, saved?.width || 1240));
  const height = Math.min(area.height, Math.max(minHeight, saved?.height || 850));
  const x = Math.round(Math.max(area.x, Math.min(saved?.x ?? area.x + (area.width - width) / 2, area.x + area.width - width)));
  const y = Math.round(Math.max(area.y, Math.min(saved?.y ?? area.y + (area.height - height) / 2, area.y + area.height - height)));
  return { x, y, width, height, minWidth, minHeight, maximized: !!state?.maximized };
}

function jobProgress(active) {
  let value;
  if (active.status === 'Converting' && active.duration > 0 && active.activity?.durationKnown !== false && !(active.activity?.lastActivitySecondsAgo >= 30) && active.progress < .99) value = active.progress;
  if (active.status === 'Verifying') value = active.verification?.fraction > 0 ? active.verification.fraction : undefined;
  if (active.status === 'Publishing' && active.activity?.totalBytes > 0) value = active.activity.bytesDone / active.activity.totalBytes;
  return value;
}
function taskbarProgress(items, { running, paused, importing, initializing } = {}) {
  const jobs = [...items];
  if (initializing || importing) return { value: 2, mode: 'indeterminate' };
  if (!running) return { value: -1, mode: 'none' };
  const active = jobs.filter(item => ['Converting', 'Verifying', 'Publishing'].includes(item.status));
  if (active.length) {
    // Several movies share one bar, so it shows their average.
    const values = active.map(jobProgress).filter(Number.isFinite);
    return values.length ? { value: Math.min(.99, Math.max(0, values.reduce((sum, value) => sum + value, 0) / values.length)), mode: 'normal' } : { value: 2, mode: 'indeterminate' };
  }
  if (paused) return { value: jobs.length ? jobs.filter(item => item.status === 'Complete').length / jobs.length : 0, mode: 'paused' };
  if (jobs.some(item => item.status === 'Error' || item.status === 'Needs attention')) return { value: 1, mode: 'error' };
  return { value: 2, mode: 'indeterminate' };
}

async function loadWindowState(directory) {
  try { return validateWindowState(JSON.parse(await fs.readFile(path.join(directory, 'window-state.json'), 'utf8'))); }
  catch { return null; }
}

// The Dock and the taskbar share one progress bar. macOS has no colors for paused or failed.
function attachProgress(window, { jobs, activity, platform = process.platform }) {
  let previous = '';
  return { refresh() {
    if (window.isDestroyed()) return;
    let progress = taskbarProgress(jobs(), activity());
    if (platform === 'darwin' && progress.mode === 'error') progress = { value: 2, mode: 'indeterminate' };
    const signature = JSON.stringify(progress);
    if (signature !== previous) { previous = signature; window.setProgressBar(progress.value, { mode: progress.mode }); }
  } };
}

function attachWindowsRuntime(window, { screen, directory, state, jobs, activity, warn = console.warn }) {
  let timer, writes = Promise.resolve();
  const displays = () => [screen.getPrimaryDisplay(), ...screen.getAllDisplays().filter(display => display.id !== screen.getPrimaryDisplay().id)];
  let normal = windowGeometry(state, displays());
  const snapshot = () => ({ version: 1, bounds: Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, normal[key]])), maximized: window.isMaximized() });
  const save = () => {
    clearTimeout(timer);
    const next = snapshot();
    writes = writes.then(async () => {
      const target = path.join(directory, 'window-state.json'), temp = `${target}.${crypto.randomUUID()}.tmp`;
      try { await fs.mkdir(directory, { recursive: true }); await fs.writeFile(temp, JSON.stringify(next), { mode: 0o600 }); await retryWindows(() => fs.rename(temp, target)); }
      finally { await fs.unlink(temp).catch(() => {}); }
    }).catch(error => warn(`Window position could not be saved: ${error.message}`));
    return writes;
  };
  const changed = () => {
    if (!window.isMinimized() && !window.isMaximized() && !window.isFullScreen()) normal = window.getNormalBounds();
    clearTimeout(timer); timer = setTimeout(save, 250); timer.unref?.();
  };
  const fit = () => {
    if (window.isDestroyed()) return;
    const next = windowGeometry(snapshot(), displays());
    normal = next;
    window.setMinimumSize(next.minWidth, next.minHeight);
    if (!window.isMaximized() && !window.isFullScreen()) window.setBounds({ x: next.x, y: next.y, width: next.width, height: next.height });
    changed();
  };
  for (const name of ['move', 'resize', 'maximize', 'unmaximize']) window.on(name, changed);
  for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(name, fit);
  if (normal.maximized) window.maximize();
  return {
    refresh: attachProgress(window, { jobs, activity }).refresh,
    async flush() { if (!window.isDestroyed()) { changed(); await save(); } else await writes; },
    dispose() { clearTimeout(timer); for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(name, fit); }
  };
}

module.exports = { validateWindowState, windowGeometry, taskbarProgress, loadWindowState, attachProgress, attachWindowsRuntime };
