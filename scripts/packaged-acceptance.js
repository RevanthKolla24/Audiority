// External automation of the actual executable. No harness or privileged test
// bridge is bundled in the app. All media and profiles belong to a marked root.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const syncFs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { _electron } = require('playwright-core');
const { run, hashFile } = require('../src/engine');
const { defaultSettings } = require('../src/profiles');
const { validateLibrary } = require('../src/profile-library');
const { validatePreferences } = require('../src/app-state');

const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
async function closePackaged(electron) {
  let timer;
  try { await Promise.race([electron.close(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Packaged app did not finish graceful shutdown.')), 10000); })]); }
  catch (error) {
    const child = electron.process();
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') { try { execFileSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F']); } catch {} }
      else child.kill('SIGKILL');
    }
    throw error;
  } finally { clearTimeout(timer); }
}
async function ownedRoot(directory) {
  directory = path.resolve(directory);
  await fs.mkdir(directory, { recursive: true });
  const marker = path.join(directory, '.audiority-acceptance');
  try { assert.equal(await fs.readFile(marker, 'utf8'), '1\n'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    assert.equal((await fs.readdir(directory)).length, 0, 'Acceptance requires an empty or previously marked directory.');
    await fs.writeFile(marker, '1\n', { flag: 'wx' });
  }
  return fs.realpath(directory);
}

// waitForFunction tests the predicate's immediate return value. A pending
// IPC promise is truthy even when its result will be false.
async function waitForAppState(page, predicate, timeout, description) {
  const deadline = performance.now() + timeout;
  while (!await page.evaluate(predicate)) {
    if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${description}.`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function launchPackaged(executable, root) {
  const profile = path.join(root, 'profile'); await fs.mkdir(profile, { recursive: true });
  const canonicalProfile = await fs.realpath(profile), env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; delete env.AUDIORITY_FFMPEG; delete env.AUDIORITY_FFPROBE;
  let restore, restoreDone;
  try {
    const queue = JSON.parse(await fs.readFile(path.join(profile, 'queue.json'), 'utf8'));
    if (process.platform === 'win32' && queue.items.some(item => !['Complete', 'Unchanged'].includes(item.status))) {
      restore = spawn(powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(__dirname, 'restore-windows-dialog.ps1'), '-Executable', executable, '-Profile', profile], { windowsHide: true });
      restore.stdout.pipe(process.stdout, { end: false });
      restore.stderr.pipe(process.stderr, { end: false });
      restoreDone = new Promise(resolve => {
        restore.once('error', resolve);
        restore.once('close', code => resolve(code === 0 ? null : new Error(`Restore Queue automation exited with ${code}.`)));
      });
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  let electron;
  try {
    electron = await _electron.launch({ executablePath: executable, args: [`--user-data-dir=${profile}`, '--lang=en-US'], env, timeout: process.platform === 'win32' ? 60000 : 45000 });
    const log = syncFs.createWriteStream(path.join(root, 'electron.log'), { flags: 'a' });
    electron.process().stdout?.pipe(log, { end: false }); electron.process().stderr?.pipe(log, { end: false });
    electron.process().once('exit', () => log.end());
    // The native modal can block the renderer before its first animation frame.
    const restoreError = await restoreDone;
    if (restoreError) throw restoreError;
    const page = await electron.firstWindow({ timeout: 30000 });
    await page.waitForFunction(() => !!window.audiority, undefined, { timeout: 30000, polling: 100 });
    const identity = await electron.evaluate(({ app }) => ({ packaged: app.isPackaged, version: app.getVersion(), profile: app.getPath('userData'), archive: app.getAppPath(), resources: process.resourcesPath, executable: process.execPath, platform: process.platform, arch: process.arch, versions: process.versions }));
    assert.equal(identity.packaged, true, 'This test must execute a packaged app.');
    assert.equal(await fs.realpath(identity.profile), canonicalProfile, 'Refusing to operate on a non-test application profile.');
    assert.equal(await fs.realpath(identity.executable), await fs.realpath(executable));
    assert.equal(path.basename(identity.archive), 'app.asar');
    await waitForAppState(page, async () => !window.audiority.getStartupState || !(await window.audiority.getStartupState()).busy, 45000, 'queue recovery');
    await page.waitForFunction(() => typeof setupData !== 'undefined' && !!setupData);
    await electron.evaluate(({ dialog, shell }) => {
      dialog.showMessageBox = async () => ({ response: 1 });
      shell.trashItem = async () => { throw new Error('Acceptance must never move source files to Trash.'); };
    });
    return { electron, page, identity, profile };
  } catch (error) { if (electron) await closePackaged(electron).catch(() => {}); throw error; }
  finally { restore?.kill(); }
}

async function choose(app, operation, files) {
  await app.electron.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); }, files);
  return app.page.evaluate(name => name === 'pickOutput' ? chooseOutputFolder() : window.audiority[name](), operation);
}
async function waitIdle(app) {
  await app.page.waitForFunction(() => !running && !importing, undefined, { timeout: 60000 });
}
async function convertReady(app) {
  await app.page.evaluate(() => { void window.audiority.start(); });
  await app.page.waitForFunction(() => !running && [...items.values()].filter(item => item.needsConversion).every(item => item.status === 'Complete'), undefined, { timeout: 60000 });
}
async function snapshot(app) {
  return { setup: await app.page.evaluate(() => window.audiority.getSetup()),
    preferences: (await app.page.evaluate(() => window.audiority.getAppSettings())).preferences,
    queue: JSON.parse(await fs.readFile(path.join(app.profile, 'queue.json'), 'utf8')) };
}
function assertUpgradeState(before, after) {
  // Compare against migrated defaults while still checking all saved values.
  assert.deepEqual(after.setup.library, validateLibrary(before.setup.library));
  assert.deepEqual(after.preferences, validatePreferences(before.preferences));
  assert.deepEqual(after.queue.items.map(item => [item.id, item.status, item.output]), before.queue.items.map(item => [item.id, item.status, item.output]));
}

async function checkLayout(app, root, report) {
  const original = await app.electron.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; return { size: window.getSize(), minimum: window.getMinimumSize(), zoom: window.webContents.getZoomFactor() }; });
  report.layout = [];
  try {
    await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(640, 440));
    for (const [width, height, zoom] of [[1240, 850, 1], [1024, 700, 1.25], [960, 680, 1.5], [960, 680, 2]]) {
      await app.electron.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows()[0]; window.setSize(size[0], size[1]); window.webContents.setZoomFactor(size[2]); }, [width, height, zoom]);
      await app.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'Horizontal overflow in Windows layout.');
      await app.page.screenshot({ path: path.join(root, `layout-${zoom}.png`) });
      report.layout.push({ width, height, zoom, horizontalOverflow: false });
    }
    await app.page.emulateMedia({ forcedColors: 'active' });
    await app.page.screenshot({ path: path.join(root, 'high-contrast.png') });
    if (app.identity.platform === 'win32') assert.equal(await app.page.locator('#import-files').evaluate(element => getComputedStyle(element).minHeight), '36px');
    report.highContrast = true;
  } finally {
    await app.page.emulateMedia({ forcedColors: 'none' });
    await app.electron.evaluate(({ BrowserWindow }, value) => { const window = BrowserWindow.getAllWindows()[0]; window.webContents.setZoomFactor(value.zoom); window.setMinimumSize(...value.minimum); window.setSize(...value.size); }, original);
  }
}

async function packagedAcceptance(executable, directory, { seedOnly = false, verifyExisting = false, expectedVersion, interrupt = true } = {}) {
  const root = await ownedRoot(directory); executable = await fs.realpath(path.resolve(executable));
  let app = await launchPackaged(executable, root);
  const report = { identity: app.identity, note: 'Actual packaged executable and bundled tools; disposable media. Zoom tests are not physical display-DPI acceptance.', checks: [] };
  try {
    if (expectedVersion) assert.equal(app.identity.version, expectedVersion);
    if (verifyExisting) {
      const before = JSON.parse(await fs.readFile(path.join(root, 'seed-snapshot.json'), 'utf8')), after = await snapshot(app);
      assertUpgradeState(before, after);
      for (const item of after.queue.items.filter(item => item.output)) assert.ok((await fs.stat(item.output)).size > 0);
      report.checks.push('installed upgrade preserved profiles, settings, queue IDs/statuses and completed outputs');
    } else {
      const tools = { ffmpeg: path.join(app.identity.resources, 'tools', `ffmpeg${process.platform === 'win32' ? '.exe' : ''}`), ffprobe: path.join(app.identity.resources, 'tools', `ffprobe${process.platform === 'win32' ? '.exe' : ''}`) };
      const source = path.join(root, 'Media 日本語 ü.mkv'), output = path.join(root, 'output'); await fs.mkdir(output, { recursive: true });
      await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=12', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '2', '-c:v', 'mpeg4', '-c:a', 'flac', source]);
      const sourceHash = await hashFile(source);
      await fs.writeFile(path.join(root, `${seedOnly ? 'Media' : 'media'} 日本語 ü.ENG.srt`), '1\n00:00:00,000 --> 00:00:01,000\nAcceptance subtitle\n');
      await app.page.evaluate(settings => performProfile({ type: 'save', name: 'Windows acceptance', settings }),
        { ...defaultSettings(), advanced: true, conversionMode: 'manual', retentionMode: 'keep', allowed: ['ac3'], layoutPolicy: 'fixed', speakerLayout: 'stereo' });
      const preferences = await app.page.evaluate(() => window.audiority.getAppSettings());
      await app.page.evaluate(preferences => window.audiority.saveAppSettings({ ...preferences, trashOriginals: false }), preferences.preferences);
      await choose(app, 'pickOutput', [output]);
      await choose(app, 'pickFiles', [source]);
      await app.page.waitForFunction(() => [...items.values()].some(item => item.status === 'Ready'));
      if (!seedOnly) {
        await checkLayout(app, root, report);
        // Force the actual bundled native publication helper without altering resources.
        await app.electron.evaluate(() => {
          const io = process.getBuiltinModule('node:fs/promises'); globalThis.acceptanceLink = io.link;
          io.link = async () => { throw Object.assign(new Error('Acceptance native fallback'), { code: 'ENOTSUP' }); };
        });
        if (process.platform === 'win32') await app.electron.evaluate(({ BrowserWindow }) => {
          const window = BrowserWindow.getAllWindows()[0], native = window.setProgressBar.bind(window);
          globalThis.acceptanceTaskbar = [];
          window.setProgressBar = (value, options) => { globalThis.acceptanceTaskbar.push({ value, mode: options?.mode }); return native(value, options); };
        });
      }
      await app.electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
      await convertReady(app);
      await app.electron.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.restore(); window.show(); });
      const converted = await app.page.evaluate(() => [...items.values()].find(item => item.output));
      const probe = JSON.parse((await run(tools.ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', converted.output])).stdout);
      assert.deepEqual(probe.streams.filter(stream => stream.codec_type === 'audio').map(stream => stream.codec_name), ['flac', 'ac3']);
      if (app.identity.platform === 'win32') assert.ok((await fs.stat(converted.output.replace(/\.mkv$/, '.ENG.srt'))).size > 0);
      assert.equal(await hashFile(source), sourceHash);
      report.checks.push('minimized conversion, retained original plus compatibility audio, Unicode input, source hash unchanged');
      if (!seedOnly && process.platform === 'win32') {
        // Exercise the normal NTFS hard-link path on the subsequent jobs too.
        await app.electron.evaluate(() => {
          process.getBuiltinModule('node:fs/promises').link = globalThis.acceptanceLink;
          delete globalThis.acceptanceLink;
        });
        const taskbar = await app.electron.evaluate(() => globalThis.acceptanceTaskbar);
        assert.ok(taskbar.some(event => event.value === -1));
        assert.ok(taskbar.some(event => event.mode === 'normal' || event.mode === 'indeterminate'));
        report.taskbarStates = [...new Set(taskbar.map(event => event.mode))];
        const deep = path.join(root, ...Array.from({ length: 8 }, (_, index) => `Long path 日本語 ${index} ${'x'.repeat(20)}`));
        await fs.mkdir(deep, { recursive: true });
        const deepSource = path.join(deep, 'Long input ü.mkv'), deepOutput = path.join(deep, 'output');
        await fs.mkdir(deepOutput); await fs.copyFile(source, deepSource); assert.ok(deepSource.length > 260);
        await choose(app, 'pickOutput', [deepOutput]); await choose(app, 'pickFiles', [deepSource]); await convertReady(app);
        assert.equal(await hashFile(deepSource), sourceHash);
        const deepJob = await app.page.evaluate(() => [...items.values()].find(item => item.name === 'Long input ü.mkv'));
        assert.ok((await fs.stat(deepJob.output)).size > 0);
        await choose(app, 'pickOutput', [output]);
        report.checks.push('taskbar progress and source/output paths beyond 260 characters');
      }
      if (!seedOnly) {
        const failed = path.join(root, 'Private failed inspection.mkv'); await fs.writeFile(failed, 'not media');
        await choose(app, 'pickFiles', [failed]);
        const id = await app.page.evaluate(() => [...items.values()].find(item => item.inspectionFailed).id);
        await app.page.evaluate(id => window.audiority.retryInspection(id), id);
        const job = await app.page.evaluate(id => items.get(id), id); assert.equal(job.failureReports.length, 2);
        // The new design shows one job's report in the side panel; Classic shows it on the card.
        const row = app.page.locator(`#list tr[data-id="${id}"]`), inPanel = await row.count() > 0;
        if (inPanel) await row.click();
        await app.page.locator(`${inPanel ? '#inspector' : `[data-id="${id}"]`} .export-failure-report`).click();
        await app.page.waitForFunction(() => !document.getElementById('diagnostic-save').disabled);
        const preview = await app.page.locator('#diagnostic-preview').inputValue();
        assert.equal(JSON.parse(preview).pathsRedacted, true); assert.equal(preview.includes('Private failed'), false);
        const reportPath = path.join(root, 'redacted-report.json');
        await app.electron.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, reportPath);
        await app.page.locator('#diagnostic-save').click();
        await app.page.waitForFunction(() => document.getElementById('diagnostic-result').textContent.includes('Report saved.'));
        assert.deepEqual(JSON.parse(await fs.readFile(reportPath, 'utf8')), JSON.parse(preview));
        await app.page.locator('#diagnostic-close').click();
        assert.equal(await app.page.evaluate(({ id, inPanel }) => document.activeElement.matches('.export-failure-report') && (inPanel ? listActiveId : document.activeElement.closest('[data-id]').dataset.id) === id, { id, inPanel }), true);
        await fs.copyFile(source, failed);
        await app.page.evaluate(id => window.audiority.retryInspection(id), id);
        assert.equal(await app.page.evaluate(id => !running && items.get(id).status === 'Ready' && !items.get(id).output, id), true);
        await convertReady(app);
        report.failureReportIds = job.failureReports.map(report => report.id);
        report.checks.push('failed inspection retry requires explicit conversion; exact redacted export and keyboard focus restored');
        if (process.platform === 'win32' && interrupt) {
          const interrupted = path.join(root, 'interrupt.mkv'); await fs.copyFile(source, interrupted);
          await choose(app, 'pickFiles', [interrupted]);
          await app.electron.evaluate(({ app }) => {
            const require = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json');
            const { Engine } = require(require('node:path').join(app.getAppPath(), 'src/engine'));
            const convert = Engine.prototype.convert;
            Engine.prototype.convert = function (item, directory, options) {
              const temporary = options.onTemporaryOutput;
              return convert.call(this, item, directory, { ...options, onTemporaryOutput: async (file, snapshot) => {
                await temporary(file, snapshot);
                if (snapshot) { globalThis.acceptanceInterruptReady = true; await new Promise(() => {}); }
              } });
            };
          });
          await app.page.evaluate(() => { void window.audiority.start(); });
          for (let i = 0; i < 400; i++) { if (await app.electron.evaluate(() => !!globalThis.acceptanceInterruptReady)) break; if (i === 399) throw new Error('Interruption checkpoint not reached.'); await new Promise(resolve => setTimeout(resolve, 25)); }
          execFileSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(app.electron.process().pid), '/T', '/F']);
          await closePackaged(app.electron).catch(() => {}); app = await launchPackaged(executable, root);
          assert.equal(await hashFile(interrupted), sourceHash);
          assert.equal(await app.page.evaluate(() => [...items.values()].find(item => item.name === 'interrupt.mkv').status), 'Ready');
          assert.equal((await fs.readdir(output)).some(name => name.startsWith('interrupt') || name.endsWith('.partial.mkv')), false);
          await convertReady(app);
          assert.equal(await hashFile(interrupted), sourceHash);
          report.checks.push('terminated after private staging; restored pending job; no partial final filename');
        }
      }
      await waitIdle(app);
      await closePackaged(app.electron); app = null;
      if (process.platform === 'win32' && !seedOnly) {
        const geometry = JSON.parse(await fs.readFile(path.join(root, 'profile', 'window-state.json'), 'utf8'));
        assert.equal(geometry.version, 1);
        assert.ok(['x', 'y', 'width', 'height'].every(key => Number.isFinite(geometry.bounds[key])));
        report.checks.push('window geometry persisted during graceful shutdown');
      }
      app = await launchPackaged(executable, root);
      if (report.failureReportIds) {
        const reports = await app.page.evaluate(() => [...items.values()].find(item => item.failureReports?.length)?.failureReports);
        assert.deepEqual(reports.map(report => report.id), report.failureReportIds);
      }
      const state = await snapshot(app);
      if (process.platform === 'win32' && !seedOnly && interrupt) {
        const restored = state.queue.items.find(item => path.basename(item.file) === 'interrupt.mkv');
        assert.equal(restored?.status, 'Complete');
        assert.ok((await fs.stat(restored.output)).size > 0);
      }
      await fs.writeFile(path.join(root, 'seed-snapshot.json'), JSON.stringify(state, null, 2));
      report.checks.push('separate-process restart retained completed media and saved state');
    }
    const output = path.join(root, `packaged-report-${app.identity.version}.json`);
    await fs.writeFile(output, JSON.stringify(report, null, 2));
    console.log(`Packaged acceptance passed (${app.identity.version}): ${report.checks.join('; ')}. Report: ${output}`);
    return report;
  } catch (error) {
    if (app) {
      const diagnostic = await app.page.evaluate(() => ({ currentPage, running, importing, startupBusy: typeof startupBusy !== 'undefined' && startupBusy,
        message: document.getElementById('message').textContent, jobs: [...items.values()].map(item => ({ id: item.id, status: item.status, error: item.error })) })).catch(() => ({}));
      await fs.writeFile(path.join(root, 'failure-state.json'), JSON.stringify({ error: error.message, report, diagnostic }, null, 2));
      await app.page.screenshot({ path: path.join(root, 'failure.png'), timeout: 3000 }).catch(() => {});
    }
    throw error;
  } finally { if (app) await closePackaged(app.electron).catch(() => {}); }
}

if (require.main === module) {
  const args = process.argv.slice(2), option = name => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
  const executable = option('--executable'), root = option('--root');
  if (!executable || !root) { console.error('Usage: node scripts/packaged-acceptance.js --executable PATH --root EMPTY_TEST_DIRECTORY [--seed-only|--verify-existing] [--expected-version VERSION]'); process.exitCode = 1; }
  else packagedAcceptance(executable, root, { seedOnly: args.includes('--seed-only'), verifyExisting: args.includes('--verify-existing'), expectedVersion: option('--expected-version'), interrupt: !args.includes('--no-interruption') }).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { packagedAcceptance, ownedRoot, launchPackaged, closePackaged, snapshot, assertUpgradeState, powershell, waitForAppState };
