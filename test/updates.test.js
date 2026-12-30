// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { startUpdates } = require('../src/updates');
const flush = () => new Promise(resolve => setTimeout(resolve, 5));

test('update state surfaces download progress and errors, retries, and retains Later installs', async () => {
  let prompts = 0;
  const f = fixture({ dialog: { showMessageBox: async () => { prompts++; return { response: 1 }; } } });
  try {
    await flush();
    f.updater.emit('update-available', { version: '2.0.0' });
    f.updater.emit('download-progress', { percent: 42.7 });
    assert.equal(f.stop.getState().percent, 42.7);
    f.updater.emit('error', new Error('HTTP 404'));
    assert.equal(f.stop.getState().status, 'error');
    assert.match(f.stop.getState().error, /404/);
    await f.stop.check();
    assert.equal(f.calls.checks, 2);
    f.updater.emit('update-downloaded', { version: '2.0.0' }); await flush();
    assert.equal(f.stop.getState().status, 'ready');
    assert.equal(prompts, 1);
    await f.stop.install();
    assert.equal(prompts, 2);
    assert.equal(f.calls.checks, 2);
  } finally { f.stop(); }
});

test('manual update checks do not overlap', async () => {
  const f = fixture();
  try {
    await flush();
    let release;
    f.updater.checkForUpdates = () => new Promise(resolve => { release = resolve; f.calls.checks++; });
    const pending = f.stop.check(); await flush();
    await f.stop.check();
    assert.equal(f.calls.checks, 2);
    release(); await pending;
  } finally { f.stop(); }
});

test('a rejected background download reports once and leaves the Windows updater able to retry', async () => {
  for (const emitted of [false, true]) {
    const f = fixture({ startupDelayMs: 60000 });
    try {
      let fail;
      f.updater.checkForUpdates = async () => {
        f.calls.checks++;
        if (f.calls.checks > 1) { f.updater.emit('update-not-available'); return null; }
        f.updater.emit('update-available', { version: '2.0.0' });
        return { downloadPromise: new Promise((_, reject) => { fail = reject; }) };
      };
      assert.equal((await f.stop.check()).status, 'downloading');
      const error = new Error('checksum mismatch');
      if (emitted) f.updater.emit('error', error);
      fail(error);
      await flush();
      assert.equal(f.stop.getState().status, 'error');
      assert.deepEqual(f.calls.warnings, ['Update check failed: checksum mismatch']);
      assert.equal(f.calls.installs, 0);
      assert.equal((await f.stop.check()).status, 'current');
    } finally { f.stop(); }
  }
});

test('Install explains why it has to wait, and errors stay readable', async () => {
  let busy = false;
  const f = fixture({ isBusy: () => busy, dialog: { showMessageBox: async () => ({ response: 1 }) } });
  try {
    await flush(); f.updater.emit('update-downloaded', { version: '2.0.0' }); await flush(); busy = true;
    await assert.rejects(f.stop.install(), /current work to finish/); assert.equal(f.calls.installs, 0);
    f.updater.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED')); assert.match(f.stop.getState().error, /^GitHub could not be reached/);
    f.updater.emit('error', new Error(`404 Not Found.\n${'header '.repeat(400)}`)); assert.equal(f.stop.getState().error, '404 Not Found');
    assert.equal(f.calls.warnings.length, 2);
  } finally { f.stop(); }
});

test('a newer version replaces one that is waiting, and Later is asked once per version', async () => {
  for (const platform of ['win32', 'darwin']) {
    const asked = [];
    const f = fixture({ platform, dialog: { showMessageBox: async value => { asked.push(value.message.match(/[\d.]+\d/)[0]); return { response: 1 }; } } });
    const publish = version => { f.updater.checkForUpdates = async () => {
      f.calls.checks++; if (!version) return void f.updater.emit('update-not-available');
      f.updater.emit('update-available', { version }); if (platform === 'win32') f.updater.emit('update-downloaded', { version });
    }; };
    try {
      await flush();
      for (const version of ['2.0.0', '2.0.0', '2.1.0']) { publish(version); await f.stop.check(); await flush(); assert.equal(f.stop.getState().version, version); }
      assert.deepEqual(asked, ['2.0.0', '2.1.0']); assert.equal(f.calls.checks, 4);
      // Going offline keeps the waiting version usable; a withdrawn release does not stay installable.
      f.updater.checkForUpdates = async () => { throw new Error('net::ERR_FAILED'); };
      assert.equal((await f.stop.check()).canInstall, true);
      publish(''); assert.equal((await f.stop.check()).status, 'current'); await f.stop.install(); assert.equal(asked.length, 2);
    } finally { f.stop(); }
  }
});

test('installing an older version is abandoned once a newer one starts downloading', async () => {
  let answer;
  const f = fixture({ dialog: { showMessageBox: () => new Promise(resolve => { answer = resolve; }) } });
  try {
    await flush(); f.updater.emit('update-downloaded', { version: '2.0.0' }); await flush();
    f.updater.emit('update-available', { version: '2.1.0' }); answer({ response: 0 }); await flush();
    assert.equal(f.calls.installs, 0); assert.equal(f.stop.getState().status, 'downloading');
  } finally { f.stop(); }
});

test('a download that goes silent is cancelled and can be retried', async () => {
  const f = fixture({ startupDelayMs: 60000, stallMs: 60 });
  try {
    let cancelled = 0;
    f.updater.checkForUpdates = async () => {
      f.calls.checks++; f.updater.emit('update-available', { version: '2.0.0' });
      let fail; const downloadPromise = new Promise((_, reject) => { fail = reject; });
      return { downloadPromise, cancellationToken: { cancel() { cancelled++; fail(new Error('cancelled')); } } };
    };
    await f.stop.check();
    // Progress keeps a slow download alive.
    for (let i = 1; i < 5; i++) { await new Promise(resolve => setTimeout(resolve, 25)); f.updater.emit('download-progress', { percent: i }); }
    assert.equal(cancelled, 0); assert.equal(f.stop.getState().status, 'downloading');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(cancelled, 1); assert.equal(f.stop.getState().status, 'error'); assert.match(f.stop.getState().error, /stopped responding/);
    await f.stop.check(); assert.equal(f.calls.checks, 2); assert.equal(f.stop.getState().status, 'downloading');
    f.updater.emit('update-downloaded', { version: '2.0.0' }); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(cancelled, 1);
  } finally { f.stop(); }
});

test('installer exceptions and emitted errors roll back shutdown locks and allow retry', async () => {
  for (const emitted of [false, true]) {
    let locked = false, rollbacks = 0;
    const f = fixture({ isBusy: () => locked,
      prepareInstall: async () => { locked = true; return true; },
      rollbackInstall: () => { locked = false; rollbacks++; }
    });
    try {
      await flush();
      f.updater.quitAndInstall = () => {
        if (emitted) f.updater.emit('error', new Error('installer failed'));
        else throw new Error('installer failed');
      };
      f.updater.emit('update-downloaded', { version: '2.0.0' }); await flush();
      assert.equal(locked, false);
      assert.equal(rollbacks, 1);
      assert.equal(f.stop.getState().status, 'error');
      assert.equal(f.stop.getState().canInstall, true);
      assert.equal(f.updater.listenerCount('update-downloaded'), 1);
      f.updater.quitAndInstall = () => { f.calls.installs++; };
      await f.stop.install();
      assert.equal(f.calls.installs, 1);
      assert.equal(locked, true);
      assert.equal(f.stop.getState().status, 'installing');
    } finally { f.stop(); }
  }
});

for (const newline of ['\n', '\r\n']) test(`main-process install rollback restores shutdown gates and polling (${JSON.stringify(newline)})`, async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, newline).replace(/\r\n/g, '\n');
  let options, polls = 0, stopped = 0, saved = 0;
  const context = vm.createContext({ failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} },
    startUpdates: value => { options = value; return () => stopped++; },
    app: {}, autoUpdater: {}, dialog: {}, shell: {}, send() {},
    initializing: false, running: false, importing: false, watchBusy: false, profileBusy: false, appStateBusy: false, appearanceBusy: false,
    queueQuitPending: false, queueQuitReady: false, watchStopping: false, watchTimer: 1,
    clearInterval() {}, setInterval: () => { polls++; return polls; }, pollWatchFolder() {},
    persistQueue: async () => saved++, queuePersistence: { idle: async () => {} }, scheduleWatchFolder: () => { polls++; }
  });
  context.previewJobs = new Set();
  vm.runInContext(source.slice(source.indexOf('function isBusy()'), source.indexOf('const startupController')), context);
  vm.runInContext(source.slice(source.indexOf('stopUpdates = startUpdates('), source.indexOf('\n});\nlet queueQuitReady')), context);
  assert.equal(await options.prepareInstall(), true);
  assert.equal(saved, 1);
  assert.equal(context.watchStopping, true);
  assert.equal(context.queueQuitReady, true);
  assert.equal(options.isBusy(), true);
  options.rollbackInstall();
  assert.equal(options.isBusy(), false);
  assert.equal(context.queueQuitReady, false);
  assert.equal(context.watchStopping, false);
  assert.equal(polls, 2);
  assert.equal(stopped, 0);
  assert.equal(await options.prepareInstall(), true);
});

test('a downloaded update that no longer matches what was published is not installed', async t => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'audiority-update-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const downloadedFile = path.join(directory, 'setup.exe');
  const sha512 = crypto.createHash('sha512').update('published installer').digest('base64');
  const info = { version: '2.0.0', sha512, files: [{ url: 'setup.exe', sha512 }], downloadedFile };
  let rollbacks = 0;
  // The dialog is answered only after the file has been changed.
  let answer;
  const messages = [];
  const f = fixture({ verifyDownload: undefined, rollbackInstall: () => rollbacks++,
    dialog: { showMessageBox: value => { messages.push(value); return value.type === 'error' ? Promise.resolve({ response: 0 }) : new Promise(resolve => { answer = resolve; }); } } });
  const settle = () => new Promise(resolve => setTimeout(resolve, 50));
  try {
    await flush();
    f.updater.downloadedUpdateHelper = { file: downloadedFile };
    await fs.writeFile(downloadedFile, 'published installer');
    f.updater.emit('update-downloaded', info); await flush();
    await fs.writeFile(downloadedFile, 'something else');
    answer({ response: 0 }); await settle();
    assert.equal(f.calls.installs, 0);
    assert.equal(rollbacks, 1);
    assert.equal(f.stop.getState().status, 'error');
    assert.equal(f.stop.getState().canInstall, false);
    assert.match(f.stop.getState().error, /was not installed/);
    assert.equal(messages.at(-1).type, 'error');
    assert.equal(await fs.readFile(downloadedFile, 'utf8'), 'something else', 'nothing is deleted');
    // The next download must be checked again, not taken from what the updater remembers.
    assert.equal(f.updater.downloadedUpdateHelper, null);
    await f.stop.install(); assert.equal(f.calls.installs, 0);
    // An unchanged file still installs.
    await fs.writeFile(downloadedFile, 'published installer');
    f.updater.emit('update-downloaded', info); await flush();
    answer({ response: 0 }); await settle();
    assert.equal(f.calls.installs, 1);
    assert.equal(rollbacks, 1);
  } finally { f.stop(); }
});

function fixture(overrides = {}) {
  const updater = new EventEmitter();
  const calls = { checks: 0, installs: 0, prepared: 0, dialogs: [], pages: [], warnings: [] };
  updater.checkForUpdates = async () => { calls.checks++; };
  updater.quitAndInstall = (silent, restart) => { assert.equal(silent, true); assert.equal(restart, true); calls.installs++; };
  const options = {
    startupDelayMs: 0, app: { isPackaged: true }, updater, platform: 'win32',
    verifyDownload: async () => true,
    dialog: { showMessageBox: async value => { calls.dialogs.push(value); return { response: 0 }; } },
    shell: { openExternal: async url => { calls.pages.push(url); } },
    isBusy: () => false,
    prepareInstall: async () => { calls.prepared++; return true; },
    warn: message => calls.warnings.push(message), ...overrides
  };
  return { calls, updater, stop: startUpdates(options) };
}

test('development and unsupported platforms never check for updates', async () => {
  for (const overrides of [{ app: { isPackaged: false } }, { platform: 'linux' }]) {
    const f = fixture(overrides); await flush();
    assert.equal(f.calls.checks, 0); assert.equal(f.updater.listenerCount('update-available'), 0); f.stop();
  }
});

test('Windows downloads updates but installs only after confirmation and queue preparation', async () => {
  const f = fixture();
  try {
    await flush(); assert.equal(f.calls.checks, 1);
    assert.equal(f.updater.autoDownload, true); assert.equal(f.updater.autoInstallOnAppQuit, false);
    f.updater.emit('update-available', { version: '1.0.4' }); await flush();
    assert.equal(f.calls.dialogs.length, 0);
    f.updater.emit('update-downloaded', { version: '1.0.4' }); await flush();
    assert.equal(f.calls.prepared, 1); assert.equal(f.calls.installs, 1);
    assert.deepEqual(f.calls.dialogs[0].buttons, ['Install and restart', 'Later']);
  } finally { f.stop(); }
});

test('unsigned macOS checks but never downloads or installs and opens only the fixed release page', async () => {
  const f = fixture({ platform: 'darwin' });
  try {
    await flush(); assert.equal(f.updater.autoDownload, false);
    f.updater.emit('update-available', { version: '1.0.4', url: 'https://untrusted.invalid' }); await flush();
    assert.deepEqual(f.calls.pages, ['https://github.com/RevanthKolla24/Audiority/releases/latest']);
    assert.equal(f.calls.installs, 0); assert.equal(f.calls.prepared, 0);
  } finally { f.stop(); }
});

test('busy work defers prompts and rechecks work started while a dialog was open', async () => {
  let busy = true;
  const f = fixture({ isBusy: () => busy, dialog: { showMessageBox: async () => { busy = true; return { response: 0 }; } } });
  try {
    f.updater.emit('update-downloaded', { version: '1.0.4' }); await flush();
    assert.equal(f.calls.installs, 0);
    busy = false; f.updater.emit('update-downloaded', { version: '1.0.4' }); await flush();
    assert.equal(f.calls.prepared, 0); assert.equal(f.calls.installs, 0);
  } finally { f.stop(); }
});

test('Later never installs, and persistence failure leaves installation blocked', async () => {
  for (const overrides of [
    { dialog: { showMessageBox: async () => ({ response: 1 }) } },
    { prepareInstall: async () => { throw new Error('Queue save failed'); } }
  ]) {
    const f = fixture(overrides);
    try { f.updater.emit('update-downloaded', { version: '1.0.4' }); await flush(); assert.equal(f.calls.installs, 0); }
    finally { f.stop(); }
  }
});

test('network errors and shutdown are safe and do not reject app startup', async () => {
  const f = fixture();
  await flush(); f.updater.emit('error', new Error('Offline')); assert.match(f.calls.warnings[0], /Offline/);
  f.stop(); f.updater.emit('error', new Error('Request aborted')); f.updater.emit('update-downloaded', { version: '1.0.4' });
  await flush(); assert.equal(f.calls.warnings.length, 1); assert.equal(f.calls.installs, 0);
});
