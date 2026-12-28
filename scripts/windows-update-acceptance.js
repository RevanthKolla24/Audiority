// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { launchPackaged, closePackaged, waitForAppState } = require('./packaged-acceptance');
const { validateUpdateAssets } = require('./validate-update-assets');

// Test updater delivery and the real queue-save/rollback guards. Native NSIS
// installation follows in the coordinator; this handoff is deliberately captured
// so no unattended process can relaunch into a non-test user profile.
async function windowsUpdateAcceptance(executable, root, directory, version) {
  if (process.platform !== 'win32') throw new Error('Native Windows required.');
  const installer = validateUpdateAssets(directory, version), names = new Set(['latest.yml', installer, `${installer}.blockmap`]);
  let corrupt = true, app;
  const server = http.createServer(async (request, response) => {
    try {
      const name = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname.slice(1));
      if (!names.has(name)) { response.writeHead(404); response.end(); return; }
      if (corrupt && name === installer) { response.writeHead(200, { 'Content-Length': 10 }); response.end('bad-update'); return; }
      const file = path.join(directory, name), size = (await fs.stat(file)).size;
      response.writeHead(200, { 'Content-Length': size }); createReadStream(file).pipe(response);
    } catch { response.writeHead(500); response.end(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const configuration = path.join(path.dirname(executable), 'resources', 'app-update.yml');
  const original = await fs.readFile(configuration), cache = `audiority-acceptance-${crypto.randomUUID()}`;
  try {
    await fs.writeFile(configuration, `provider: generic\nurl: http://127.0.0.1:${server.address().port}/\nupdaterCacheDirName: ${cache}\n`);
    app = await launchPackaged(executable, root);
    await waitForAppState(app.page, async () => (await window.audiority.getUpdateState()).status === 'error', 60000, 'the corrupt update to be rejected');
    assert.ok((await app.page.evaluate(() => window.audiority.getUpdateState())).error);
    corrupt = false;
    await app.page.evaluate(() => window.audiority.checkUpdates());
    await waitForAppState(app.page, async () => (await window.audiority.getUpdateState()).status === 'ready', 90000, 'the verified update to download');
    const candidate = await app.electron.evaluate(({ app }) => {
      const require = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json');
      const updater = require('electron-updater').autoUpdater;
      updater.quitAndInstall = (silent, runAfter) => { globalThis.acceptanceInstallRequest = { silent, runAfter }; };
      return updater.installerPath;
    });
    assert.ok(candidate && candidate.includes(cache), 'Downloaded installer must use the unique acceptance cache.');
    const hash = crypto.createHash('sha512'); for await (const chunk of createReadStream(candidate)) hash.update(chunk);
    const expected = crypto.createHash('sha512'); for await (const chunk of createReadStream(path.join(directory, installer))) expected.update(chunk);
    assert.equal(hash.digest('hex'), expected.digest('hex'));
    await app.electron.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
    await app.page.evaluate(() => window.audiority.installUpdate());
    // This is the public 1.8.0's own updater, which still shows the wizard. Unit tests cover the current one.
    assert.deepEqual(await app.electron.evaluate(() => globalThis.acceptanceInstallRequest), { silent: false, runAfter: true });
    assert.ok(JSON.parse(await fs.readFile(path.join(root, 'profile', 'queue.json'), 'utf8')).items.length > 0);
    await app.electron.evaluate(({ app }) => {
      const require = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json');
      require('electron-updater').autoUpdater.emit('error', new Error('Acceptance: simulated installer launch failure'));
    });
    assert.equal((await app.page.evaluate(() => window.audiority.getUpdateState())).status, 'error');
    await app.page.evaluate(() => window.audiority.getAppSettings());
    const report = { corruptedDownloadRejected: true, exactInstallerDownloaded: true, queuePersistedBeforeHandoff: true, launchFailureRolledBack: true,
      handoff: 'Captured; coordinator separately executes the native installer. Interactive UAC/wizard behavior remains manual acceptance.' };
    await fs.writeFile(path.join(root, 'update-report.json'), JSON.stringify(report, null, 2));
    return report;
  } finally {
    if (app) await closePackaged(app.electron).catch(() => {});
    await fs.writeFile(configuration, original);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    if (process.env.LOCALAPPDATA) await fs.rm(path.join(process.env.LOCALAPPDATA, cache), { recursive: true, force: true, maxRetries: 3 });
  }
}
module.exports = { windowsUpdateAcceptance };
