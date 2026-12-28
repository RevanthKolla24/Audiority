// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Isolated, repeatable lifecycle measurements; never opens the user's profile.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const v8 = require('node:v8');
const vm = require('node:vm');
const started = performance.now();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority-resource-soak-'));
app.setPath('userData', root);
app.commandLine.appendSwitch('js-flags', '--expose-gc');
app.commandLine.appendSwitch('enable-precise-memory-info');
v8.setFlagsFromString('--expose_gc');
const collect = vm.runInNewContext('gc');
// Scope the seed so this harness does not itself retain the recovery records.
(() => {
  const items = Array.from({ length: 1000 }, (_, index) => ({ id: `recovered-${index}`, file: path.join(root, `missing-${index}.mkv`), status: 'Error', inspectionFailed: true, diagnostic: `Legacy diagnostic ${index}\n${'x'.repeat(20000)}` }));
  fs.writeFileSync(path.join(root, 'queue.json'), JSON.stringify({ version: 1, items }));
})();
const timeout = setTimeout(() => { console.error('Resource soak timed out. Evidence:', root); app.exit(1); }, 60000);
app.on('browser-window-created', (_event, window) => {
  const errors = [];
  window.webContents.on('console-message', (_event, details) => { if (details.level === 'error') errors.push(details.message); });
  window.webContents.once('did-finish-load', async () => {
    const execute = code => window.webContents.executeJavaScript(code);
    await execute('void (window.confirm = () => true)');
    try {
      for (let attempt = 0; (await execute('api.getStartupState()')).busy; attempt++) {
        if (attempt > 400) throw new Error('Recovery did not finish.');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const recoveredMs = performance.now() - started;
      const measure = async () => {
        collect();
        const renderer = await execute(`(() => { globalThis.gc?.(); return { heapBytes: performance.memory.usedJSHeapSize, jobs: items.size, expanded: expandedTracks.size, selected: selectedJobs.size, diagnosticBytes: $('diagnostic-preview').value.length }; })()`);
        return { mainHeapBytes: process.memoryUsage().heapUsed, mainRssBytes: process.memoryUsage().rss, renderer };
      };
      const recovered = await measure();
      await execute(`showPage('queue'); $('setup').hidden = true; $('workspace').hidden = false; window.confirm = () => true; $('clear').click();`);
      while (await execute('items.size > 0 || recoveryBusy')) await new Promise(resolve => setTimeout(resolve, 10));
      const cleared = await measure(), samples = [];
      for (let cycle = 0; cycle < 30; cycle++) {
        await execute(`(() => {
          for (let index = 0; index < 1000; index++) {
            const id = 'cycle-${cycle}-' + index;
            items.set(id, { id, name: id + '.mkv', status: 'Ready', needsConversion: true, size: 2e9, duration: 1200, tracks: [], warnings: [], outputPreview: { blocked: false, outputs: [] } });
            expandedTracks.add(id); selectedJobs.add(id);
          }
          render(); window.confirm = () => true; $('clear').click();
        })()`);
        while (await execute('items.size > 0 || recoveryBusy')) await new Promise(resolve => setTimeout(resolve, 10));
        if ((cycle + 1) % 5 === 0) samples.push({ cycle: cycle + 1, ...await measure() });
      }
      app.getAppMetrics();
      await new Promise(resolve => setTimeout(resolve, 5000));
      const idle = app.getAppMetrics().map(metric => ({ type: metric.type, cpuPercent: metric.cpu.percentCPUUsage, workingSetKiB: metric.memory.workingSetSize }));
      if (errors.length || samples.some(sample => sample.renderer.jobs || sample.renderer.expanded || sample.renderer.selected || sample.renderer.diagnosticBytes)) throw new Error(`Lifecycle state leaked: ${JSON.stringify({ errors, samples })}`);
      const report = { note: 'Synthetic 1000-job recovery and 30 × 1000-job add/expand/select/clear cycles; forced GC and a five-second idle sample. Not full-movie or native Windows evidence.', platform: process.platform, electron: process.versions.electron, recoveredMs, recovered, cleared, samples, idle, errors };
      const file = path.join(os.tmpdir(), 'audiority-resource-soak-after.json'); fs.writeFileSync(file, JSON.stringify(report, null, 2));
      console.log(JSON.stringify({ report: file, ...report }, null, 2));
      clearTimeout(timeout); fs.rmSync(root, { recursive: true, force: true }); app.exit(0);
    } catch (error) { console.error(error, 'Evidence:', root); clearTimeout(timeout); app.exit(1); }
  });
});
require('../src/main');
