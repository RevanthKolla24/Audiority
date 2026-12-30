// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * updates.js
 * Runs in Electron's main process. Checks packaged apps for GitHub releases.
 * Windows downloads updates; unsigned macOS offers a manual release download.
 * Tests inject a fake updater without contacting GitHub or installing software.
 */
const releasesPage = 'https://github.com/RevanthKolla24/Audiority/releases/latest';

// The download is checked when it arrives, but it can wait on disk for days before it is installed.
// True only when the file still matches one of the published checksums. Never throws.
async function verifyDownload(info) {
  try {
    const hash = require('node:crypto').createHash('sha512');
    for await (const chunk of require('node:fs').createReadStream(info.downloadedFile)) hash.update(chunk);
    return [info.sha512, ...(info.files || []).map(file => file.sha512)].includes(hash.digest('base64'));
  } catch { return false; }
}

// Receives OS services and queue guards; returns a shutdown cleanup function.
function startUpdates({ app, updater, dialog, shell, platform = process.platform, isBusy, prepareInstall, rollbackInstall = () => {}, onState = () => {}, warn = console.warn, startupDelayMs = 1000, stallMs = 3 * 60 * 1000, verifyDownload: stillPublished = verifyDownload }) {
  const supported = app.isPackaged && ['darwin', 'win32'].includes(platform);
  let state = { status: supported ? 'idle' : 'disabled', version: '', percent: 0, error: '' };
  const publish = change => { state = { ...state, ...change }; onState(state); };
  if (!supported) {
    const disabled = () => {};
    disabled.getState = () => state;
    disabled.check = disabled.install = async () => state;
    return disabled;
  }
  let stopped = false, pending = null, prompting = false, dismissed = false, checking = null, lastCheck = 0;
  let timer, stallTimer, cancelDownload, offered = '';
  // The updater's own time limit never fires inside Electron, so a silent server would hang it.
  const watchDownload = () => {
    clearTimeout(stallTimer);
    if (stopped || state.status !== 'downloading') return;
    stallTimer = setTimeout(() => {
      if (stopped || state.status !== 'downloading') return;
      const cancel = cancelDownload; cancelDownload = null;
      report(new Error('The download stopped responding'));
      cancel?.();
    }, stallMs);
    stallTimer.unref?.();
  };
  // Each version is offered once; Later stays Later until a newer one arrives.
  const wait = info => { if (info.version !== offered) dismissed = false; offered = info.version; pending = info; };
  const schedule = delay => { clearTimeout(timer); if (!stopped) { timer = setTimeout(tick, delay); timer.unref?.(); } };
  const tick = async () => {
    if (stopped) return;
    if (isBusy()) { schedule(30000); return; }
    await offer();
    if (Date.now() - lastCheck >= 4 * 60 * 60 * 1000) await check();
    schedule(pending ? 30000 : Math.max(1000, lastCheck + 4 * 60 * 60 * 1000 - Date.now()));
  };
  updater.autoDownload = platform === 'win32';
  // Queue persistence must finish before installation; never install on ordinary quit.
  updater.autoInstallOnAppQuit = false;
  let lastError = '';
  const report = error => {
    const message = String(error?.message || error);
    // electron-updater can both emit an error and reject the same download.
    if (stopped || (state.status === 'error' && lastError === message)) return;
    if (state.status === 'installing') {
      rollbackInstall();
      dismissed = true;
    }
    lastError = message;
    // Update servers answer with whole pages of headers; Settings needs one readable line.
    const offline = /net::ERR_|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONN/.test(message);
    publish({ status: 'error', error: offline ? 'GitHub could not be reached. Check your internet connection' : message.split('\n')[0].slice(0, 200).replace(/\.$/, ''), canInstall: !!pending });
    warn(`Update check failed: ${message}`);
  };
  // Nothing is deleted here. Forgetting the download makes the updater check the file again,
  // instead of handing the same one back without looking at it.
  const refuse = async () => {
    rollbackInstall();
    pending = null;
    updater.downloadedUpdateHelper = null;
    const message = 'The downloaded update changed after it was checked, so it was not installed.';
    report(new Error(message));
    await dialog.showMessageBox({ type: 'error', title: 'Audiority update', message: 'The update was not installed.', detail: `${message} You can download it again in Settings → Privacy & updates.`, buttons: ['OK'] });
  };
  const offer = async () => {
    if (stopped || !pending || prompting || dismissed || state.status === 'installing' || isBusy()) return;
    prompting = true;
    const info = pending;
    try {
      const mac = platform === 'darwin';
      const result = await dialog.showMessageBox({
        type: 'info', title: 'Audiority update',
        message: `Audiority ${info.version} ${mac ? 'is available' : 'is ready to install'}.`,
        detail: mac ? 'This macOS build is unsigned. Download the new version from the release page, open the file and choose Install.' : 'Audiority closes, installs the update and opens again by itself. Your queue will be saved. Windows may ask for permission.',
        buttons: [mac ? 'Open release page' : 'Install and restart', 'Later'],
        defaultId: 1, cancelId: 1
      });
      if (stopped) return;
      if (result.response !== 0) { dismissed = true; return; }
      if (mac) { dismissed = true; await shell.openExternal(releasesPage); }
      // A newer version may have replaced this one while the question was open.
      else if (pending?.version !== info.version || isBusy()) return;
      else if (await prepareInstall()) {
        if (await stillPublished(info)) { publish({ status: 'installing', error: '', canInstall: false }); updater.quitAndInstall(true, true); }
        else await refuse();
      }
    } catch (error) { dismissed = true; report(error); }
    finally { prompting = false; }
  };
  const available = info => {
    // Windows downloads first. Until that finishes, nothing older can be installed.
    if (platform === 'win32') { pending = null; publish({ status: 'downloading', version: info.version, error: '', percent: 0, canInstall: false }); watchDownload(); return; }
    wait(info); publish({ status: 'available', version: info.version, error: '', percent: 0 }); void offer(); schedule(30000);
  };
  const downloaded = info => {
    if (platform !== 'win32') return;
    clearTimeout(stallTimer); wait(info); publish({ status: 'ready', version: info.version, percent: 100, error: '' }); void offer(); schedule(30000);
  };
  const progress = info => { publish({ status: 'downloading', percent: Math.max(0, Math.min(100, Number(info.percent) || 0)) }); watchDownload(); };
  const notAvailable = () => { pending = null; publish({ status: 'current', error: '', canInstall: false }); };
  updater.on('error', report);
  updater.on('update-available', available);
  updater.on('update-downloaded', downloaded);
  updater.on('download-progress', progress);
  updater.on('update-not-available', notAvailable);
  const check = async () => {
    if (stopped || checking || state.status === 'downloading' || state.status === 'installing') return state;
    lastCheck = Date.now(); publish({ status: 'checking', error: '' });
    // The check resolves before the Windows download. Handle both promises
    // directly and let offer() prompt only when the queue is idle.
    checking = Promise.resolve().then(async () => {
      if (stopped) return;
      const result = await updater.checkForUpdates();
      const cancel = () => result.cancellationToken?.cancel();
      cancelDownload = cancel;
      // A download cancelled for going silent has already been reported.
      result?.downloadPromise?.catch(error => { if (cancelDownload === cancel) report(error); });
    }).catch(report);
    try { await checking; } finally { checking = null; }
    return state;
  };
  // Builder-generated app-update.yml supplies the feed. Never embed a token.
  // Let queue recovery and the first paint finish before background networking.
  schedule(startupDelayMs);
  const stop = () => {
    stopped = true; clearTimeout(timer); clearTimeout(stallTimer);
    // Keep the quiet error listener: an in-flight network request may fail on quit.
    updater.removeListener('update-available', available);
    updater.removeListener('update-downloaded', downloaded);
    updater.removeListener('download-progress', progress);
    updater.removeListener('update-not-available', notAvailable);
  };
  stop.getState = () => state;
  stop.check = check;
  stop.install = async () => {
    if (pending && !prompting && isBusy()) throw new Error('Wait for the current work to finish, then install the update.');
    dismissed = false; await offer(); return state;
  };
  return stop;
}
module.exports = { startUpdates };
