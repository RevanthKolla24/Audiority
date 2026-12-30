// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// Never alter a developer's actual playback settings during a smoke test.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority-ui-'));
app.setPath('userData', userData);
// This suite covers the Classic design; list-design-smoke.js covers the new one.
fs.writeFileSync(path.join(userData, 'appearance.json'), JSON.stringify({ version: 1, design: 'classic', activeId: 'warm-light', custom: [] }));
app.on('will-quit', () => fs.rmSync(userData, { recursive: true, force: true }));
const started = Date.now();
let currentOperation = 'waiting for browser window';
function checkpoint(operation) {
  currentOperation = operation;
  console.log(`[smoke +${Date.now() - started}ms] ${operation}`);
}
const timeout = setTimeout(() => { console.error(`UI smoke test timed out after ${Date.now() - started}ms during: ${currentOperation}`); app.exit(1); }, process.platform === 'win32' ? 180000 : 60000);
app.on('browser-window-created', (_event, window) => {
  checkpoint('waiting for did-finish-load');
  // Automated tests must advance animation-frame assertions even when another
  // desktop window occludes the smoke window. Production throttling is unchanged.
  window.webContents.setBackgroundThrottling(false);
  const errors = [];
  window.webContents.on('render-process-gone', (_event, details) => console.error('Smoke renderer exited:', details));
  const evaluate = async code => {
    checkpoint(`execute: ${code}`);
    return window.webContents.executeJavaScript(code);
  };
  const capture = async label => {
    checkpoint(`capturePage: ${label}`);
    return window.webContents.capturePage();
  };
  window.webContents.on('console-message', (_event, details) => { if (details.level === 'error') errors.push(details.message); });
  window.webContents.once('did-finish-load', async () => {
    try {
      // Exercise Windows presentation on macOS too, without a production platform override.
      // This validates DOM/layout, not Windows DPI rendering or native menus.
      if (process.argv.includes('--windows-layout') && process.platform !== 'win32') {
        await evaluate(`document.documentElement.dataset.platform = 'win32'`);
        const source = fs.readFileSync(path.join(__dirname, '../src/ui/windows-desktop.js'), 'utf8');
        await evaluate(source.replace("if (api.platform === 'win32')", 'if (true)'));
      }
      const state = await evaluate(`({ title: document.title, bridge: typeof window.audiority.start, queue: document.getElementById('count').textContent, startDisabled: document.getElementById('start').disabled, node: typeof require })`);
      assert.deepEqual(state, { title: 'Audiority', bridge: 'function', queue: '0', startDisabled: true, node: 'undefined' });
      for (let i = 0; i < (process.platform === 'win32' ? 1200 : 200); i++) {
        if (!(await evaluate('window.audiority.getStartupState()')).busy) break;
        if (i === 199) throw new Error('Initial queue recovery did not finish.');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      await evaluate('window.audiority.clear()');
      const execute = code => evaluate(code).catch(error => { throw new Error(`${error.message}\nSmoke script: ${code}`); });
      await execute('void (window.confirm = () => true)');
      const waitFor = async code => {
        for (let i = 0; i < (process.platform === 'win32' ? 1200 : 200); i++) { if (await execute(code)) return; await new Promise(resolve => setTimeout(resolve, 50)); }
        const diagnostic = await execute(`({ running, importing, message: $('message').textContent, summary: $('summary').textContent, items: [...items.values()].map(i => ({ id: i.id, status: i.status, output: i.output, needsConversion: i.needsConversion })) })`);
        throw new Error(`Timed out waiting for ${code}: ${JSON.stringify(diagnostic)}`);
      };
      await waitFor(`document.getElementById('catalog-count').textContent.includes('126')`);
      // The first-run heading keeps its name after navigating back to it.
      assert.equal(await execute(`navigatePage('queue').then(() => $('view-title').textContent)`), 'Create an audio profile');
      if (process.platform === 'win32' || process.argv.includes('--windows-layout')) {
        assert.equal(await evaluate(`document.querySelector('.app-nav').parentElement.classList.contains('sidebar') && !!document.getElementById('import-files') && getComputedStyle(document.getElementById('profile-name')).fontSize === '14px'`), true);
      }
      assert.equal(await execute(`$('queue-section').hidden && !$('drop').hidden && $('import-files').classList.contains('primary') && $('convert-bar').hidden && $('cancel').hidden`), true);
      const brandTypography = await execute(`(() => {
        const mark = document.querySelector('.brand-mark');
        const style = getComputedStyle(mark);
        return { text: mark.textContent, family: style.fontFamily, style: style.fontStyle, weight: style.fontWeight };
      })()`);
      assert.equal(brandTypography.text, 'a');
      assert.match(brandTypography.family, /Georgia/i);
      assert.equal(brandTypography.style, 'italic');
      assert.equal(brandTypography.weight, '400');
      const usability = await execute(`(() => {
        const previousOutput = output;
        output = ''; syncOutputFolder(); render();
        const folderPrompt = $('start').disabled && $('destination').textContent.includes('Choose output folder');
        output = previousOutput; syncOutputFolder(); render();
        const durations = remainingText(125) === '2m 5s' && remainingText(3661) === '1h 1m 1s' && remainingText(9) === '9s';
        const selected = $('playback-device').value;
        $('device-search').value = 'firestick'; $('device-search').dispatchEvent(new Event('input', { bubbles: true }));
        const matching = [...$('playback-device').options].filter(option => option.textContent.includes('Fire TV Stick'));
        const search = matching.length >= 10 && $('playback-device').value === selected;
        $('device-search').value = ''; $('device-search').dispatchEvent(new Event('input', { bubbles: true }));
        const caret = getComputedStyle($('profile-name')).caretColor === getComputedStyle($('profile-name')).color;
        const cursor = getComputedStyle($('profile-name')).cursor.includes('text-cursor.svg');
        return { folderPrompt, durations, search, caret, cursor };
      })()`);
      assert.ok(Object.values(usability).every(Boolean), JSON.stringify(usability));
      const progressChecks = await execute(`(() => {
        const item = { id: 'progress-test', name: 'ETA test', status: 'Converting', progress: 0.5, progressStart: Date.now() - 10000 };
        items.set(item.id, item);
        const card = element('article'); card.dataset.id = item.id; card.append(element('span', 'status')); $('queue').append(card);
        patchProgress({ id: item.id, status: 'Converting', progress: 0.5 });
        const eta = /^50% · ~(10|11)s writing remaining · checks follow$/.test(card.querySelector('.progress-text').textContent);
        const thickness = getComputedStyle(card.querySelector('progress')).height === '6px';
        item.status = 'Verifying'; patchProgress({ id: item.id, status: 'Verifying', progress: 0.99 });
        const verifying = card.querySelector('.progress-text').textContent.includes('Estimating check time') && !card.querySelector('progress').hasAttribute('value');
        item.verificationStage = 'Checking video 1: output · 200 packets checked';
        patchProgress({ id: item.id, status: 'Verifying', progress: 0.99 });
        item.verification = { fraction: 0.5, completed: 1, total: 4, remainingLow: 60, remainingHigh: 240 };
        patchProgress({ id: item.id, status: 'Verifying', progress: 0.99 });
        const stage = card.querySelector('.progress-text').textContent.includes('50% of checks') && card.querySelector('.progress-text').textContent.includes('1m 0s–4m 0s') && card.querySelector('progress').value === 0.5;
        item.status = 'Complete'; item.progress = 1;
        const complete = createProgress(item).querySelector('.progress-text').textContent === 'Complete';
        item.status = 'Converting'; item.progress = 0; patchProgress({ id: item.id, status: 'Converting', progress: 0 });
        const reset = !item.progressStart && card.querySelector('.progress-text').textContent.includes('0% · Estimating… · writing only');
        const originalPage = currentPage; currentPage = 'settings'; item.progress = 0.1; patchProgress({ id: item.id, status: 'Converting', progress: 0.1 });
        const offscreen = !!item.progressStart; currentPage = originalPage;
        items.delete(item.id); card.remove();
        return { eta, thickness, verifying, stage, complete, reset, offscreen };
      })()`);
      assert.ok(Object.values(progressChecks).every(Boolean), JSON.stringify(progressChecks));
      const updateControls = await execute(`(() => {
        renderUpdateState({ status: 'downloading', version: '2.0.0', percent: 42 });
        const downloading = $('update-status').textContent.includes('42%') && $('update-check').disabled;
        renderUpdateState({ status: 'error', error: 'HTTP 404' });
        const retry = $('update-status').textContent.includes('HTTP 404') && !$('update-check').disabled && $('update-check').textContent.includes('Retry');
        renderUpdateState({ status: 'ready', version: '2.0.0' });
        const install = !$('update-install').hidden;
        renderUpdateState({ status: 'disabled' });
        return { downloading, retry, install };
      })()`);
      assert.ok(Object.values(updateControls).every(Boolean), JSON.stringify(updateControls));
      {
        const checks = await execute(`(() => {
          const original = readDraft();
          const results = ['manual', 'dts-core'].map(conversionMode => {
            fillDraft({ ...original, receiverId: '', conversionMode, retentionMode: 'replace', languageMode: 'custom', allowedLanguages: ['jpn'], keepDefaultTrack: false, ac3Bitrate: 384 });
            $('reset-advanced').click();
            const value = readDraft();
            return value.conversionMode === conversionMode && value.receiverId === '' && value.retentionMode === 'replace' && value.languageMode === 'custom' && value.allowedLanguages.join(',') === 'jpn' && !value.keepDefaultTrack && value.ac3Bitrate === setupData.defaults.ac3Bitrate;
          });
          renderUpdateState({ status: 'error', error: 'Installer launch failed', canInstall: true });
          results.push(!$('update-install').hidden && !$('update-install').disabled);
          renderUpdateState({ status: 'disabled' });
          fillDraft(original);
          return results;
        })()`);
        assert.ok(checks.every(Boolean), JSON.stringify(checks));
      }
      const languageRoundTrip = await execute(`(() => {
        const original = readDraft();
        fillDraft({ ...original, allowedLanguages: ['eng', 'jpn'], keepDefaultTrack: false });
        const value = readDraft();
        const correct = value.allowedLanguages.join(',') === 'eng,jpn' && value.keepDefaultTrack === false;
        fillDraft(original);
        return correct && !!$('pref-allowedLanguages') && !!$('pref-keepDefaultTrack');
      })()`);
      assert.equal(languageRoundTrip, true);
      const workflowGating = await execute(`(() => {
        const original = readDraft();
        fillDraft({ ...original, receiverId: '', advanced: false, conversionMode: 'playback' });
        const playbackBlocked = $('receiver-next').disabled;
        const customReceiverHelp = $('avr-detail').textContent === 'Custom receiver: open ' + $('advanced-rules-open').textContent + ' and confirm your receiver’s supported formats.';
        $('conversion-mode').value = 'dts-core';
        $('conversion-mode').dispatchEvent(new Event('change', { bubbles: true }));
        const coreEnabled = !$('receiver-next').disabled;
        $('receiver-next').click();
        const advancedWithoutReceiver = !$('dts-core-page').hidden && $('receiver-page').hidden && !$('setup-save').hidden;
        $('playback-back').click();
        $('conversion-mode').value = 'manual';
        $('conversion-mode').dispatchEvent(new Event('change', { bubbles: true }));
        const manualEnabled = !$('receiver-next').disabled;
        $('conversion-mode').value = 'playback';
        $('conversion-mode').dispatchEvent(new Event('change', { bubbles: true }));
        const playbackBlockedAgain = $('receiver-next').disabled;
        fillDraft(original);
        previewProfile();
        return { playbackBlocked, customReceiverHelp, coreEnabled, advancedWithoutReceiver, manualEnabled, playbackBlockedAgain };
      })()`);
      assert.ok(Object.values(workflowGating).every(Boolean), JSON.stringify(workflowGating));
      const reconciliationChecks = await execute(`(() => {
        const originalPage = currentPage; currentPage = 'queue';
        const make = i => ({ id: 'reconcile-' + i, name: 'Episode ' + i, status: 'Inspecting', tracks: [] });
        items.set('reconcile-0', make(0)); render();
        const first = $('queue').querySelector('article');
        const head = first.querySelector('.item-head');
        for (let i = 1; i < 55; i++) { items.set('reconcile-' + i, make(i)); render(); }
        const retained = first === $('queue').querySelector('article') && head === first.querySelector('.item-head');
        const pagination = $('queue').querySelector('.queue-pagination');
        render(); const stableNav = pagination === $('queue').querySelector('.queue-pagination');
        items.get('reconcile-54').priority = 100;
        items.get('reconcile-53').priority = 101; render();
        const priorityOrder = $('queue').children[0].dataset.id === 'reconcile-53' && $('queue').children[1].dataset.id === 'reconcile-54';
        delete items.get('reconcile-54').priority; delete items.get('reconcile-53').priority; render();
        const item = items.get('reconcile-0'); item.status = 'Ready'; item.needsConversion = true;
        item.tracks = [{ sourceCodec: 'flac', codec: 'dca', action: 'encode', channels: 6, language: 'eng', reason: 'First plan' }]; render();
        const readyButton = !first.querySelector('.prioritize-item');
        const second = items.get('reconcile-1'); second.status = 'Ready'; second.needsConversion = true; second.tracks = item.tracks;
        render();
        const reorderButtons = !first.querySelector('.prioritize-item') && !!$('queue').querySelector('[data-id="reconcile-1"] .prioritize-item');
        second.status = 'Inspecting'; second.tracks = []; render();
        if (!reorderButtons) throw new Error('Queue reorder controls should appear only for a runnable job behind another');
        const details = first.querySelector('details'); details.open = true; expandedTracks.add(item.id);
        render(); const retainedDetails = details === first.querySelector('details') && details.open;
        item.tracks[0].reason = 'Changed profile'; render();
        const refreshed = first.textContent.includes('Changed profile') && first.querySelector('details').open;
        item.status = 'Complete'; item.output = '/test/output.mkv'; item.progress = 1; render();
        const complete = first.querySelector('.progress-text').textContent === 'Complete' && !!first.querySelector('.reveal-output') && !first.querySelector('.prioritize-item');
        item.status = 'Error'; item.error = 'Test failure'; item.warnings = ['Test warning']; render(); render();
        const messages = first.querySelectorAll('.item-messages .error').length === 1 && first.textContent.includes('Test warning');
        delete item.error; item.warnings = []; delete item.output; delete item.progress; item.status = 'Ready'; render();
        const cleared = !first.querySelector('.item-messages .error') && !first.querySelector('.reveal-output') && !first.querySelector('.progress-wrap');
        pagination.lastElementChild.click();
        const nextPage = $('queue').querySelectorAll('article').length === 5 && $('queue').querySelector('article').dataset.id === 'reconcile-50';
        for (let i = 0; i < 55; i++) items.delete('reconcile-' + i);
        expandedTracks.delete(item.id); render();
        const empty = !$('queue').querySelector('article') && !!$('queue').querySelector('.queue-empty');
        currentPage = originalPage;
        return { retained, stableNav, priorityOrder, readyButton, retainedDetails, refreshed, complete, messages, cleared, nextPage, empty };
      })()`);
      assert.ok(Object.values(reconciliationChecks).every(Boolean), JSON.stringify(reconciliationChecks));
      assert.equal(await execute(`$('conversion-mode').value === 'manual' && !$('manual-page').hidden && $('receiver-page').hidden && $('manual-fallback').value === 'copy' && $('retention-mode').value === 'keep' && !$('setup-save').hidden && !$('rule-list').closest('dialog')`), true);
      await execute(`fillDraft({ ...readDraft(), conversionMode: 'playback', advanced: true })`);
      assert.equal(await execute(`!!$('rules-editor') && !$('matrix-other')`), true);
      await execute(`document.getElementById('advanced-rules-open').click()`);
      assert.equal(await execute(`document.getElementById('advanced-rules-dialog').open && document.getElementById('rule-list').closest('dialog').id === 'advanced-rules-dialog' && document.getElementById('downmix-list').closest('dialog').id === 'advanced-rules-dialog'`), true);
      await window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      await window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await waitFor(`!document.getElementById('advanced-rules-dialog').open`);
      await execute(`document.getElementById('advanced-rules-open').click(); document.getElementById('advanced-rules-done').click()`);
      assert.equal(await execute(`!document.getElementById('advanced-rules-dialog').open`), true);
      const originalSize = window.getSize();
      const originalZoom = window.webContents.getZoomFactor();
      try {
        for (const [width, height, zoom] of [[960, 700, 1], [1280, 800, 1.25], [1440, 900, 1.5]]) {
          window.setSize(width, height);
          window.webContents.setZoomFactor(zoom);
          await execute(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
          const layout = await execute(`(() => {
            const item = { status: 'Verifying', verification: { phase: 'Video checks', fraction: 0.5, completed: 1, total: 2, remainingLow: 3600, remainingHigh: 14400, pending: ['Subtitle checks', 'Font / attachment checks'] } };
            const card = element('article'); card.append(createProgress(item));
            $('receiver-page').append(card);
            const text = card.querySelector('.progress-text'), bar = card.querySelector('progress');
            const visible = text.scrollWidth <= text.clientWidth + 1 && text.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1 && bar.getBoundingClientRect().height === 6;
            card.remove();
            return { visible, pageFits: document.documentElement.scrollWidth <= innerWidth + 1 };
          })()`);
          assert.ok(Object.values(layout).every(Boolean), JSON.stringify({ width, height, zoom, ...layout }));
        }
      } finally { window.setSize(...originalSize); window.webContents.setZoomFactor(originalZoom); }
      const ruleChecks = await execute(`(() => {
        const original = readDraft();
        try {
          const legacy = { ...original, advanced: true, extractDtsCore: false, allowDownmix: true,
            excludedFormats: ['eac3', 'mp3'], downmixRules: [{ source: '7.1', target: '3.1' }],
            rules: [{ source: 'opus', scope: 'any', target: 'dts' }, { source: 'aac', scope: 'stereo', target: 'pcm' }] };
          fillDraft(legacy);
          const roundTrip = JSON.stringify(readDraft()) === JSON.stringify(legacy);
          const opus = $('rule-list').children[0].querySelector('[data-field=target]');
          opus.value = 'ac3'; opus.dispatchEvent(new Event('change', { bubbles: true }));
          const result = readDraft();
          const independent = result.rules[0].target === 'ac3' && result.rules[1].target === 'pcm' && result.rules[1].source === 'aac';
          const retained = result.excludedFormats.join(',') === 'eac3,mp3' && result.downmixRules[0].target === '3.1';
          fillDraft(result);
          const reload = JSON.stringify(readDraft()) === JSON.stringify(result);
          $('allow-rear-to-side').checked = true;
          $('conversion-mode').value = 'manual'; updateWorkflowControls();
          const approval = readDraft().allowRearToSide51 && !$('allow-rear-to-side').disabled;
          return { roundTrip, independent, retained, reload, approval };
        } finally { fillDraft(original); }
      })()`);
      assert.ok(Object.values(ruleChecks).every(Boolean), JSON.stringify(ruleChecks));
      const workflowChecks = await execute(`(async () => {
        const original = readDraft();
        try {
          fillDraft({ ...original, conversionMode: 'dts-core', retentionMode: 'replace', languageMode: 'all', receiverId: '', advanced: false });
          const value = readDraft();
          const profile = await api.previewProfile(value);
          const independent = profile.allowed.join(',') === 'dts' && profile.conversionMode === 'dts-core';
          const policies = value.retentionMode === 'replace' && value.languageMode === 'all' && effectivePolicyText(profile).includes('profile overrides global');
          ruleRow({ source: 'dtshd', scope: 'surround', target: 'ac3' });
          const reset = readDraft().rules.some(rule => rule.source === 'dtshd') && !profile.rules.length;
          return { independent, policies, reset };
        } finally { fillDraft(original); }
      })()`);
      assert.ok(Object.values(workflowChecks).every(Boolean), JSON.stringify(workflowChecks));
      const dtsAc3Checks = await execute(`(async () => {
        const original = readDraft();
        try {
          const stored = { ...original, conversionMode: 'dts-ac3', receiverId: '', advanced: false, allowed: ['pcm'],
            retentionMode: 'replace', keepOriginal: false, allowDownmix: false, excludedFormats: ['dts', 'dtshd'],
            rules: [{ source: 'dts', scope: 'surround', target: 'copy' }] };
          fillDraft(stored); showStep(1);
          const profile = await api.previewProfile(readDraft());
          const singleStep = !$('dts-ac3-page').hidden && $('receiver-page').hidden && $('playback-page').hidden &&
            $('receiver-next').hidden && $('playback-back').hidden && !$('setup-save').hidden && !$('profile-preview').hidden;
          const controls = $('ac3-bitrate').closest('#explicit-options') !== null && $('allow-downmix').closest('#explicit-options') !== null &&
            !$('allow-downmix').checked && !$('allow-downmix').disabled && $('retention-mode').disabled &&
            document.activeElement.id === 'profile-name' && document.querySelectorAll('#ac3-bitrate').length === 1;
          const effective = profile.allowed.join(',') === 'ac3' && profile.retentionMode === 'keep' && profile.keepOriginal && !profile.extractDtsCore;
          const preserved = JSON.stringify(readDraft()) === JSON.stringify(stored);
          $('ac3-bitrate').value = '448'; $('ac3-bitrate').dispatchEvent(new Event('change', { bubbles: true }));
          $('allow-downmix').checked = true; $('allow-downmix').dispatchEvent(new Event('change', { bubbles: true }));
          const changed = readDraft(), approved = await api.previewProfile(changed);
          const editable = approved.ac3Bitrate === 448 && approved.allowDownmix;
          fillDraft(changed);
          const reloaded = $('conversion-mode').value === 'dts-ac3' && $('ac3-bitrate').value === '448' && $('allow-downmix').checked;
          $('conversion-mode').value = 'manual'; $('conversion-mode').dispatchEvent(new Event('change', { bubbles: true }));
          const manual = readDraft();
          const restored = $('dts-ac3-page').hidden && !$('retention-mode').disabled && $('retention-mode').value === 'replace' &&
            $('ac3-bitrate').closest('#explicit-options') !== null && $('allow-downmix').closest('#explicit-options') !== null &&
            JSON.stringify(manual.rules) === JSON.stringify(stored.rules) && JSON.stringify(manual.excludedFormats) === JSON.stringify(stored.excludedFormats);
          return { singleStep, controls, effective, preserved, editable, reloaded, restored };
        } finally { fillDraft(original); showStep(1); }
      })()`);
      assert.ok(Object.values(dtsAc3Checks).every(Boolean), JSON.stringify(dtsAc3Checks));
      const systemChecks = await execute(`(async () => {
        const original = readDraft();
        try {
          fillDraft({ ...original, conversionMode: 'playback', advanced: true, layoutPolicy: 'fixed', speakerLayout: 'stereo' });
          const fixed = readDraft(), profile = await api.previewProfile(fixed);
          const roundTrip = fixed.layoutPolicy === 'fixed' && fixed.speakerLayout === 'stereo';
          const mappings = profile.allowDownmix && profile.downmixRules.some(rule => rule.source === '7.1' && rule.target === 'stereo');
          $('layout-policy').value = 'receiver';
          const receiver = await api.previewProfile(readDraft());
          return { roundTrip, mappings, receiver: !receiver.allowDownmix && receiver.preserve && receiver.systemExplanation.includes('Playback system manages') };
        } finally { fillDraft(original); }
      })()`);
      assert.ok(Object.values(systemChecks).every(Boolean), JSON.stringify(systemChecks));
      assert.equal(await execute(`document.getElementById('workspace').hidden`), true);
      assert.equal(await execute(`document.getElementById('profile-options').closest('#advanced-rules-dialog') !== null && !document.getElementById('advanced-rules-dialog').open`), true);
      await execute(`document.getElementById('advanced-rules-open').click()`);
      assert.equal(await execute(`document.getElementById('advanced-rules-dialog').open`), true);
      await execute(`document.getElementById('advanced-rules-done').click()`);
      await waitFor(`!document.getElementById('advanced-rules-dialog').open && document.activeElement.id === 'advanced-rules-open'`);
      await execute(`$('avr-search').value = 'Denon'; $('avr-search').dispatchEvent(new Event('input')); $('avr-search').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))`);
      assert.equal(await execute(`activeOption === $('avr-results').querySelectorAll('button').length - 1 && $('avr-search').getAttribute('aria-activedescendant') === $('avr-results').querySelectorAll('button')[activeOption].id`), true);
      // A long receiver list scrolls down only, never sideways.
      assert.deepEqual(await execute(`[$('avr-results').clientWidth > 0, $('avr-results').scrollWidth - $('avr-results').clientWidth]`), [true, 0]);
      assert.deepEqual(await execute(`[$('tv-model').placeholder, $('tv-model').parentElement.querySelector('.meta')?.textContent]`), ['Optional', 'The model alone does not confirm passthrough.']);
      await execute(`document.getElementById('avr-search').value='bose v20'; document.getElementById('avr-search').dispatchEvent(new Event('input'));`);
      assert.equal(await execute(`document.querySelectorAll('#avr-results button').length`), 1);
      await execute(`document.querySelector('#avr-results button').click(); document.getElementById('receiver-next').click();`);
      await execute(`document.getElementById('allow-downmix').checked=true; document.getElementById('extract-dts-core').checked=true; document.querySelector('#excluded-formats input[value="eac3"]').checked=true; document.querySelector('#downmix-list select[data-field="target"]').value='3.1';`);
      assert.equal(await execute(`document.getElementById('playback-page').hidden`), false);
      await execute(`document.getElementById('media-platform').value='jellyfin'; document.getElementById('playback-device').value='shield-tv-pro'; document.getElementById('passthrough').value='enabled'; document.getElementById('path-confirmed').checked=true; for(const el of document.querySelectorAll('#path-formats input')) el.checked=['dts','ac3','pcm'].includes(el.value); document.getElementById('path-confirmed').dispatchEvent(new Event('change',{bubbles:true}));`);
      await waitFor(`document.getElementById('profile-preview').textContent.includes('Bose Lifestyle V20') && !document.getElementById('setup-save').disabled`);
      await execute(`document.getElementById('profile-name').value='Living room'; document.getElementById('setup-save').click()`);
      await waitFor(`!document.getElementById('workspace').hidden`);
      const stored = JSON.parse(fs.readFileSync(path.join(userData, 'playback-profiles.json'), 'utf8'));
      assert.equal(stored.profiles[0].settings.receiverId, 'bose-lifestyle-v20'); assert.equal(stored.profiles[0].settings.platform, 'jellyfin');
      assert.equal(stored.profiles[0].settings.extractDtsCore, true); assert.equal(stored.profiles[0].settings.allowDownmix, true);
      await execute(`$('change-setup').click(); $('speaker-layout').value = 'stereo'; $('layout-policy').value = 'fixed'; previewProfile()`);
      await waitFor(`!$('setup-save').disabled && $('profile-preview').textContent.includes('Fixed-layout compatibility')`);
      await execute(`$('setup-save').click()`);
      await waitFor(`!$('workspace').hidden`);
      const systemStored = JSON.parse(fs.readFileSync(path.join(userData, 'playback-profiles.json'), 'utf8')).profiles[0].settings;
      assert.equal(systemStored.layoutPolicy, 'fixed'); assert.equal(systemStored.speakerLayout, 'stereo');
      await execute(`location.reload()`);
      await waitFor(`document.readyState === 'complete' && typeof setupData !== 'undefined' && setupData?.settings?.layoutPolicy === 'fixed' && !$('workspace').hidden`);
      assert.equal(await execute(`setupData.profile.speakerLayout === 'stereo' && setupData.profile.downmixRules.some(rule => rule.source === '7.1' && rule.target === 'stereo')`), true);
      // Restore legacy policy for the remaining independent smoke scenarios.
      await execute(`$('change-setup').click(); $('layout-policy').value = 'legacy'; previewProfile()`);
      await waitFor(`!$('setup-save').disabled`);
      await execute(`$('setup-save').click()`);
      await waitFor(`!$('workspace').hidden`);
      assert.deepEqual(stored.profiles[0].settings.excludedFormats, ['eac3']);
      assert.deepEqual(stored.profiles[0].settings.downmixRules, [{ source: '7.1', target: '3.1' }]);
      window.show(); window.focus(); window.webContents.focus();
      await execute(`$('profile-actions-menu').querySelector('summary').focus()`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
      await waitFor(`$('profile-actions-menu').open`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await waitFor(`!$('profile-actions-menu').open && document.activeElement === $('profile-actions-menu').querySelector('summary')`);
      await execute(`$('profile-actions-menu').querySelector('summary').click(); $('duplicate-profile').click(); $('dialog-name').value='Bedroom'; $('profile-dialog-form').requestSubmit()`);
      await waitFor(`$('profile-picker').options.length === 2 && !$('profile-dialog').open`);
      await execute(`$('profile-actions-menu').querySelector('summary').click(); $('rename-profile').click(); $('dialog-name').value='Bedroom TV'; $('profile-dialog-form').requestSubmit()`);
      await waitFor(`$('profile-picker').selectedOptions[0]?.textContent === 'Bedroom TV'`);
      await execute(`$('profile-picker').selectedIndex = 0; $('profile-picker').dispatchEvent(new Event('change'))`);
      await waitFor(`$('profile-picker').selectedOptions[0]?.textContent === 'Living room' && !$('profile-picker').disabled`);
      // New profile is a direct control beside Edit and opens from the keyboard.
      assert.equal(await execute(`$('change-setup').nextElementSibling === $('new-profile') && !$('profile-actions-menu').contains($('new-profile')) && $('new-profile').getClientRects().length > 0 && $('new-profile').offsetWidth < 200`), true);
      await execute(`$('new-profile').focus()`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
      await waitFor(`profileEditing && !$('setup').hidden`);
      assert.equal(await execute(`document.getElementById('profile-name').value`), '');
      await execute(`$('profile-name').value = 'Unsaved draft'; $('nav-queue').click()`);
      assert.equal(await execute(`profileEditing && !$('setup').hidden && $('workspace').hidden && $('profile-name').value === 'Unsaved draft'`), true);
      await execute(`document.getElementById('setup-cancel').click()`);
      await waitFor(`document.activeElement === $('new-profile')`);
      await execute(`$('profile-actions-menu').querySelector('summary').click(); $('delete-profile').click(); $('profile-dialog-form').requestSubmit()`);
      await waitFor(`$('profile-picker').options.length === 1 && !$('profile-dialog').open`);
      await execute(`document.getElementById('change-setup').click(); document.getElementById('custom-receiver').click(); document.getElementById('add-rule').click();`);
      assert.equal(await execute(`document.querySelectorAll('#rule-list .rule-row').length`), 1);
      assert.equal(await execute(`document.getElementById('advanced-enabled').checked`), true);
      await execute(`document.getElementById('setup-cancel').click()`);
      assert.equal(await execute(`document.getElementById('workspace').hidden`), false);
      await waitFor(`!document.getElementById('advanced-rules-dialog').open`);
      await waitFor(`document.getElementById('theme-select').options.length === 15`);
      await waitFor(`api.platform === 'win32' || paintedIconColors.length > 0`);
      const iconChecks = await execute(`(async () => {
        const originalExport = HTMLCanvasElement.prototype.toDataURL;
        const originalTheme = activeTheme();
        const images = [];
        HTMLCanvasElement.prototype.toDataURL = function(...args) { const data = originalExport.apply(this, args); images.push(data); return data; };
        try {
          paintedIconColors = '';
          applyTheme(appearanceData.builtins[0]);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          applyTheme(appearanceData.builtins.find(t => t.id === 'graphite'));
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          let rejected = false;
          try { await api.updateThemeIcon('data:image/png;base64,AAAA'); } catch { rejected = true; }
          return { changed: api.platform === 'win32' ? images.length === 0 : images.length === 2 && images[0] !== images[1], png: images.every(data => data.startsWith('data:image/png;base64,')), rejected, images };
        } finally {
          HTMLCanvasElement.prototype.toDataURL = originalExport;
          paintedIconColors = ''; applyTheme(originalTheme);
        }
      })()`);
      const { images: iconImages, ...iconResults } = iconChecks;
      assert.ok(Object.values(iconResults).every(Boolean), JSON.stringify(iconResults));
      for (const data of iconImages) assert.deepEqual(require('electron').nativeImage.createFromDataURL(data).getSize(), { width: 256, height: 256 });
      await execute(`document.getElementById('nav-settings').click()`);
      await waitFor(`!document.getElementById('settings-page').hidden`);
      await execute(`api.getAppSettings().then(data => api.saveAppSettings({ ...data.preferences, threads: 3 })).then(fillPreferences)`);
      assert.equal(await execute(`$('pref-threads').value`), '3');
      await execute(`$('app-settings-form').requestSubmit()`);
      await waitFor(`!preferencesDirty && !$('settings-save').disabled`);
      assert.equal(await execute(`api.getAppSettings().then(data => data.preferences.threads)`), 3);

      assert.equal(await execute(`$('appearance-panel').hidden && $('about-panel').hidden && !$('pref-outputSuffix').closest('[data-settings-panel]').hidden`), true);
      await execute(`document.querySelector('[data-settings="privacy"]').click()`);
      assert.equal(await execute(`!$('about-panel').hidden && $('pref-outputSuffix').closest('[data-settings-panel]').hidden`), true);
      assert.doesNotMatch(await execute(`$('about-panel').textContent`), /one file at a time/i);
      assert.match(await execute(`$('about-panel').textContent`), /Several movies can run at once, depending on your processor and drive\./);
      await execute(`document.querySelector('[data-settings="appearance"]').click()`);
      assert.equal(await execute(`!$('appearance-panel').hidden && $('about-panel').hidden && !$('theme-form').closest('#app-settings-form')`), true);
      await execute(`document.getElementById('theme-select').value='graphite'; document.getElementById('theme-select').dispatchEvent(new Event('change'))`);
      await waitFor(`document.documentElement.dataset.theme === 'graphite' && !document.getElementById('theme-edit').disabled`);
      await execute(`document.getElementById('theme-edit').click(); document.getElementById('theme-name').value='Custom smoke theme'; document.querySelector('#theme-colors input[data-token="accent"]').value='#77bbcc'; document.getElementById('theme-form').dispatchEvent(new Event('input')); document.getElementById('theme-form').requestSubmit()`);
      await waitFor(`document.getElementById('theme-select').options.length === 16 && document.getElementById('theme-form').hidden`);
      assert.equal(await execute(`document.documentElement.style.getPropertyValue('--theme-accent')`),'#77bbcc');
      await execute(`document.getElementById('theme-edit').click(); document.getElementById('theme-name').value='Edited smoke theme'; document.getElementById('theme-form').requestSubmit()`);
      await waitFor(`document.getElementById('theme-select').selectedOptions[0].textContent === 'Edited smoke theme'`);
      await execute(`document.getElementById('nav-queue').click()`);
      const layoutLabel = process.platform === 'win32' || process.argv.includes('--windows-layout') ? 'windows' : 'mac';
      const captureLayout = async state => {
        await execute(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        fs.writeFileSync(path.join(os.tmpdir(), `audiority-review-${layoutLabel}-${state}.png`), (await capture(state)).toPNG());
      };
      await waitFor(`currentPage === 'queue' && !$('workspace').hidden && !$('drop').hidden`);
      await execute('window.scrollTo(0, 0)');
      await captureLayout('empty');
      const { run } = require('../src/engine'); const { toolPaths } = require('../src/tools');
      const show = path.join(userData,'Anime','Season 01'); fs.mkdirSync(show,{recursive:true});
      await run(toolPaths().ffmpeg,['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','0.1','-c:a','flac',path.join(show,'Episode 01.mkv')]);
      fs.writeFileSync(path.join(show,'Episode 01.eng.srt'),'1\n00:00:00,000 --> 00:00:00,100\nTest\n');
      const originalDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({canceled:false,filePaths:[path.dirname(show)]});
      await execute(`document.getElementById('import-folder').click()`);
      await waitFor(`document.getElementById('count').textContent === '1' && document.getElementById('cancel-import').hidden`);
      assert.ok(await execute(`document.getElementById('queue').textContent.includes('Anime') && document.getElementById('queue').textContent.includes('1 external subtitle')`));
      assert.equal(await execute(`!$('queue-section').hidden && $('drop').hidden && !$('import-files').hidden && !$('queue-options').open && !$('queue').querySelector('.job-details').open && getComputedStyle($('queue').querySelector('.select-job')).display === 'none'`), true);
      assert.equal(await execute(`$('start').hidden && $('folder').classList.contains('primary') && !document.querySelector('.item-messages').textContent.includes([...profileWarningSet][0])`), true);
      assert.equal(await execute(`getComputedStyle($('folder')).backgroundColor === getComputedStyle($('start')).backgroundColor`), true);
      await captureLayout('ready');
      await execute(`window.reviewJob = { id: 'visual-review', name: 'Second episode.mkv', status: 'Needs attention', needsConversion: true, outputPreview: { blocked: true, summary: { steps: [], notes: ['Can’t convert English FLAC 7.1.'], addedAudioBytes: 0 }, outputs: [] }, warnings: ['This file needs a different audio rule.'] }; items.set(reviewJob.id, reviewJob); render()`);
      assert.equal(await execute(`(() => { const card = document.querySelector('[data-id="visual-review"]'); return card.querySelector('.status').textContent === 'Blocked' && card.innerText.includes('Can’t convert English FLAC 7.1.') && card.innerText.includes('This file is blocked until') && card.innerText.includes('different audio rule'); })()`), true);
      await captureLayout('blocked');
      await execute(`reviewJob.blocked = true; reviewJob.outputPreview = null; render()`);
      assert.equal(await execute(`document.querySelector('[data-id="visual-review"] .status').textContent`), 'Blocked');
      await execute(`items.delete(reviewJob.id); delete window.reviewJob; render(); $('change-setup').click()`);
      const reviewSize = window.getSize(), reviewZoom = window.webContents.getZoomFactor();
      try {
        window.setSize(960, 680); window.webContents.setZoomFactor(1.5);
        await execute(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const controlsFit = async id => {
          const bounds = await execute(`(() => { const rect = $('${id}').getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, height: rect.height, innerHeight, innerWidth, scrollWidth: document.documentElement.scrollWidth }; })()`);
          assert.ok(bounds.height > 0 && bounds.top >= 0 && bounds.bottom <= bounds.innerHeight + 1 && bounds.scrollWidth <= bounds.innerWidth + 1, JSON.stringify({ id, ...bounds }));
        };
        await controlsFit('receiver-next');
        await captureLayout('setup');
        await execute(`$('receiver-next').click()`);
        await controlsFit('playback-back');
        await controlsFit('setup-save');
        await execute(`$('conversion-mode').value = 'dts-ac3'; $('conversion-mode').dispatchEvent(new Event('change', { bubbles: true }))`);
        await waitFor(`!$('setup-save').disabled && $('profile-preview').textContent.includes('original DTS retained')`);
        for (const zoom of [1, 1.25, 1.5, 2]) {
          window.webContents.setZoomFactor(zoom);
          await execute(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
          await controlsFit('setup-save');
          assert.equal(await execute(`$('receiver-next').hidden && $('playback-back').hidden && $('receiver-page').hidden && $('playback-page').hidden && !$('allow-downmix').disabled && getComputedStyle($('ac3-bitrate')).display !== 'none'`), true);
        }
        window.webContents.setZoomFactor(1);
        await captureLayout('dts-ac3');
        window.webContents.debugger.attach();
        try {
          await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
          assert.equal(await execute(`matchMedia('(forced-colors: active)').matches && getComputedStyle($('ac3-bitrate')).color !== getComputedStyle($('ac3-bitrate')).backgroundColor`), true);
          await captureLayout('dts-ac3-high-contrast');
        } finally {
          await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
          window.webContents.debugger.detach();
        }
      } finally { window.setSize(...reviewSize); window.webContents.setZoomFactor(reviewZoom); }
      await execute(`$('setup-cancel').click(); window.scrollTo(0,0)`);
      if (process.platform === 'win32' || process.argv.includes('--windows-layout')) {
        const image = await capture('Windows workspace');
        fs.writeFileSync(path.join(os.tmpdir(), 'audiority-windows-workspace.png'), image.toPNG());
      }
      assert.equal(await execute(`document.querySelector('#queue .prioritize-item') === null`), true);
      // A one-job queue needs no reorder control; priority IPC still persists safely.
      await execute(`api.prioritizeItem(items.values().next().value.id)`);
      await waitFor(`items.values().next().value.priority > 0`);
      const priorityState = JSON.parse(fs.readFileSync(path.join(userData, 'queue.json'), 'utf8'));
      assert.ok(priorityState.items[0].priority > 0);
      assert.equal(await execute(`window.audiority.prioritizeItem('missing-id').then(() => false, () => true)`), true);
      await execute(`document.getElementById('import-folder').click()`);
      await waitFor(`document.getElementById('import-result').textContent.includes('1 already queued') && !importing`);
      const overflow = await execute(`(() => {
        const node = document.querySelector('#queue .name');
        const original = node.textContent;
        node.textContent = 'The.Lord.Of.The.Rings.The.Return.Of.The.King.Extended.Edition.2160p.TrueHD.7.1.Atmos.MKV'.repeat(3);
        const style = getComputedStyle(node);
        const valid = style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap' && node.scrollWidth > node.clientWidth;
        node.textContent = original;
        return valid;
      })()`);
      assert.equal(overflow, true);
      // Paths and errors must remain readable without widening the entire workspace.
      const pathLayout = await execute(`(() => {
        const previousPage = currentPage;
        const nodes = [$('message'), $('settings-output'), $('settings-watch-folder')];
        const originals = nodes.map(node => node.textContent);
        const longPath = 'C:/' + 'VeryLongMediaFolderName'.repeat(24) + '/movie.mkv';
        try {
          for (const node of nodes) node.textContent = longPath;
          showPage('settings'); showSettingsCategory('files');
          const outputWraps = $('settings-output').scrollWidth <= $('settings-output').clientWidth + 1;
          showSettingsCategory('advanced');
          return { fits: document.documentElement.scrollWidth <= innerWidth + 1,
            wraps: outputWraps && [$('message'), $('settings-watch-folder')].every(node => node.scrollWidth <= node.clientWidth + 1) };
        } finally {
          nodes.forEach((node, index) => { node.textContent = originals[index]; });
          showSettingsCategory('files'); showPage(previousPage);
        }
      })()`);
      assert.ok(Object.values(pathLayout).every(Boolean), JSON.stringify(pathLayout));
      dialog.showOpenDialog = originalDialog;
      await execute(`document.getElementById('nav-settings').click()`);
      await waitFor(`!document.getElementById('settings-page').hidden && document.querySelectorAll('#theme-select optgroup').length === 3`);
      await execute(`$('pref-outputSuffix').value='.unsaved-test'; $('pref-outputSuffix').dispatchEvent(new Event('input', { bubbles: true }))`);
      assert.equal(await execute(`$('settings-dirty').textContent === 'Unsaved changes' && !$('settings-discard').hidden`), true);
      await execute(`showSettingsCategory('audio'); showSettingsCategory('files')`);
      assert.equal(await execute(`$('pref-outputSuffix').value === '.unsaved-test' && !$('settings-discard').hidden`), true);
      await execute(`$('nav-queue').click(); $('nav-settings').click()`);
      await waitFor(`currentPage === 'settings'`);
      assert.equal(await execute(`$('pref-outputSuffix').value === '.unsaved-test'`), true);
      await execute(`$('settings-discard').click()`);
      await waitFor(`$('settings-discard').hidden && $('pref-outputSuffix').value !== '.unsaved-test'`);
      const settingsSize = window.getSize();
      try {
        window.setSize(960, 700);
        await execute(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        assert.equal(await execute(`document.documentElement.scrollWidth <= innerWidth + 1`), true);
        await execute(`$('settings-save').scrollIntoView({ block: 'nearest' })`);
        assert.equal(await execute(`$('settings-save').getBoundingClientRect().bottom <= innerHeight + 1`), true);
      } finally { window.setSize(...settingsSize); }
      // Spacing and motion are saved as soon as they are ticked.
      for (const id of ['pref-compact', 'pref-reducedMotion']) { await execute(`$('${id}').click()`); await waitFor(`!themePending && $('${id}').checked`); }
      await execute(`document.getElementById('pref-outputSuffix').value='.compatible'; document.getElementById('pref-inspectionConcurrency').value='3'; document.getElementById('app-settings-form').requestSubmit()`);
      await waitFor(`document.getElementById('settings-result').textContent === 'Settings saved.'`);
      fs.writeFileSync(path.join(os.tmpdir(), 'audiority-settings-preview.png'), (await capture('settings')).toPNG());
      const prefs = JSON.parse(fs.readFileSync(path.join(userData, 'app-settings.json'), 'utf8'));
      assert.equal(prefs.compact, true); assert.equal(prefs.inspectionConcurrency, 3); assert.equal(prefs.storeFilenames, false);
      const outputFolder = path.join(userData, 'Converted'); fs.mkdirSync(outputFolder);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [outputFolder] });
      await execute(`document.getElementById('settings-pick-output').click()`);
      await waitFor(`document.getElementById('settings-output').textContent === ${JSON.stringify(outputFolder)}`);
      assert.equal(await execute(`document.getElementById('destination').textContent === ${JSON.stringify(outputFolder)} && document.getElementById('folder').closest('footer') !== null`), true);
      await execute(`document.getElementById('nav-queue').click(); chooseOutputFolder()`);
      await waitFor(`document.getElementById('settings-output').textContent === ${JSON.stringify(outputFolder)} && !document.getElementById('folder').disabled`);
      dialog.showOpenDialog = originalDialog;
      // Hold the active conversion briefly so pause/resume IPC tests are deterministic,
      // even when the real FFmpeg fixture finishes in a fraction of a second.
      const { Engine } = require('../src/engine');
      // Never send fixture files to the real OS Trash during automated tests.
      const { shell } = require('electron');
      const originalTrashItem = shell.trashItem;
      const originalMessageBox = dialog.showMessageBox;
      dialog.showMessageBox = async (_window, options) => {
        assert.equal(options.title, 'Enable Auto-Trash?');
        assert.equal(options.defaultId, 0);
        return { response: 1 };
      };
      const trashedSources = [];
      shell.trashItem = async file => { trashedSources.push(file); };
      await execute(`$('nav-settings').click()`);
      await waitFor(`!$('settings-page').hidden`);
      assert.equal(await execute(`$('pref-trashOriginals').checked`), false);
      const watchDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [userData] });
      await execute(`$('settings-pick-watch').click()`);
      await waitFor(`$('settings-watch-folder').textContent === ${JSON.stringify(userData)}`);
      dialog.showOpenDialog = watchDialog;
      await execute(`$('pref-watchEnabled').checked = true; $('app-settings-form').requestSubmit()`);
      await waitFor(`$('settings-result').textContent === 'Settings saved.' && !$('settings-save').disabled`);
      const watchPreferences = JSON.parse(fs.readFileSync(path.join(userData, 'app-settings.json'), 'utf8'));
      assert.equal(watchPreferences.watchEnabled, true);
      assert.equal(watchPreferences.watchFolder, userData);
      await execute(`$('nav-queue').click(); $('nav-settings').click()`);
      await waitFor(`!$('settings-page').hidden && $('pref-watchEnabled').checked`);
      await execute(`$('settings-clear-watch').click()`);
      assert.equal(await execute(`!$('pref-watchEnabled').checked && $('settings-clear-watch').disabled && !preferencesData.preferences.watchFolder`), true);
      await execute(`$('pref-trashOriginals').checked = true; $('app-settings-form').requestSubmit()`);
      await waitFor(`$('settings-result').textContent === 'Settings saved.' && !$('settings-save').disabled`);
      assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'app-settings.json'), 'utf8')).trashOriginals, true);
      assert.equal(await execute(`!$('trash-warning').hidden && $('trash-warning').textContent.includes('Auto-Trash is enabled')`), true);
      const originalConvert = Engine.prototype.convert;
      let releaseConversion;
      const conversionGate = new Promise(resolve => { releaseConversion = resolve; });
      Engine.prototype.convert = async function (...args) { await conversionGate; return originalConvert.apply(this, args); };
      await execute(`document.getElementById('nav-queue').click()`);
      await waitFor(`!$('start').disabled && currentPage === 'queue'`);
      await execute(`document.getElementById('start').click()`);
      await waitFor(`running && !$('pause').hidden`);
      await execute(`$('nav-settings').click()`);
      await waitFor(`currentPage === 'settings'`);
      assert.equal(await execute(`$('import-folder').disabled && $('settings-pick-output').disabled`), true);
      await execute(`$('nav-queue').click()`);
      await execute(`$('pause').click()`);
      await waitFor(`queuePaused && !pauseRequestPending && $('pause').textContent === 'Resume'`);
      assert.equal(await execute(`$('summary').textContent === 'Queue Paused. Movies already converting will finish.'`), true);
      // Repeated pause requests must not replace the resolver and strand the runner.
      await execute(`window.audiority.pause()`);
      await execute(`$('pause').click()`);
      await waitFor(`!queuePaused && !pauseRequestPending && $('pause').textContent === 'Pause'`);
      await execute(`$('pause').click()`);
      await waitFor(`queuePaused && !pauseRequestPending`);
      releaseConversion();
      Engine.prototype.convert = originalConvert;
      await waitFor(`[...items.values()].some(item => item.status === 'Complete')`);
      // Queue events update state before the next animation frame renders it.
      await waitFor(`(() => {
        const item = [...items.values()].find(item => item.status === 'Complete');
        const report = [...document.querySelectorAll('textarea')].find(node => node.getAttribute('aria-label') === 'Verified audio mapping');
        return Number.isFinite(item.timings?.total) && report?.readOnly && report.value === item.conversionReport && report.value.includes('Output audio ordinal');
      })()`);
      // A paused final job must finish the run without requiring Resume or Cancel.
      await waitFor(`!running && !queuePaused && $('pause').hidden`);
      // Native resolution expands Windows 8.3 aliases consistently on both sides.
      assert.deepEqual(trashedSources.map(file => fs.realpathSync.native(file)), [path.join(show, 'Episode 01.mkv')].map(file => fs.realpathSync.native(file)));
      assert.ok(fs.existsSync(path.join(show, 'Episode 01.eng.srt')));
      dialog.showMessageBox = originalMessageBox;
      assert.ok(fs.existsSync(trashedSources[0]));
      shell.trashItem = originalTrashItem;
      await execute(`window.audiority.pause()`);
      assert.equal(await execute(`queuePaused`), false);
      assert.equal(await execute(`window.audiority.start().then(() => false, error => error.message.includes('No runnable jobs'))`), true);
      await waitFor(`!running && !queuePaused`);
      await execute(`document.getElementById('nav-statistics').click()`);
      await waitFor(`!document.getElementById('statistics-page').hidden && document.getElementById('stats-recent').textContent.includes('completed')`);
      fs.writeFileSync(path.join(os.tmpdir(), 'audiority-statistics-preview.png'), (await capture('statistics')).toPNG());
      const stats = JSON.parse(fs.readFileSync(path.join(userData, 'statistics.json'), 'utf8'));
      assert.equal(stats.totals.completed, 1); assert.equal(stats.totals.encoded, 1);
      // Each profile line counts cancelled movies as the daily lines do.
      await execute(`renderStatistics({ enabled: true, warning: '', stats: ${JSON.stringify({ ...stats, profiles: { Counted: { ...stats.totals, completed: 1, failed: 2, cancelled: 3, sourceBytes: 0 } } })} })`);
      assert.match(await execute(`$('stats-profiles').textContent`), /^Counted1 completed · 0\.0 kB · 2 failed · 3 cancelled$/);
      await execute(`api.getStatistics().then(renderStatistics)`);
      assert.ok(stats.totals.outputBytes > 0); assert.equal(stats.recent[0].filename, undefined);
      assert.ok(fs.existsSync(path.join(outputFolder, 'Anime', 'Season 01', 'Episode 01.compatible.mkv')));
      const savedJob = JSON.parse(fs.readFileSync(path.join(userData, 'queue.json'), 'utf8')).items.find(item => item.output);
      assert.ok(Number.isFinite(savedJob.timings.total));
      assert.match(savedJob.conversionReport, /Output audio ordinal/);
      await execute(`document.getElementById('nav-queue').click()`);
      await execute(`location.reload()`);
      await waitFor(`document.readyState === 'complete' && !document.getElementById('workspace').hidden && document.getElementById('active-profile').textContent.includes('Bose Lifestyle V20')`);
      await waitFor(`document.getElementById('theme-select').selectedOptions[0]?.textContent === 'Edited smoke theme'`);
      await waitFor(`!!document.querySelector('textarea[aria-label="Verified audio mapping"]')`);
      assert.equal(await execute(`document.querySelector('textarea[aria-label="Verified audio mapping"]').value`), savedJob.conversionReport);
      assert.equal(await execute(`document.documentElement.classList.contains('compact') && document.documentElement.classList.contains('reduced-motion')`), true);
      assert.equal(await execute(`document.getElementById('destination').textContent`), outputFolder);
      await execute(`document.getElementById('change-setup').click()`);
      assert.equal(await execute(`document.getElementById('allow-downmix').checked && document.getElementById('extract-dts-core').checked && document.querySelector('#excluded-formats input[value="eac3"]').checked && document.querySelector('#downmix-list select[data-field="target"]').value === '3.1'`), true);
      await execute(`document.getElementById('setup-cancel').click()`);
      assert.equal(await execute(`document.documentElement.style.getPropertyValue('--theme-accent')`),'#77bbcc');
      assert.deepEqual(errors, []);
      const screenshot = await capture('final workspace');
      fs.writeFileSync(path.join(os.tmpdir(), 'audiority-desktop-preview.png'), screenshot.toPNG());
      await execute(`$('batch-preview').open = true; $('refresh-preview').click()`);
      await waitFor(`$('batch-space').textContent.includes('peak space budget')`);
      await execute(`$('queue-filter').value = 'failed'; $('queue-filter').dispatchEvent(new Event('change'))`);
      assert.equal(await execute(`!$('queue').querySelector('article') && $('queue').textContent.includes('No jobs match')`), true);
      await execute(`$('queue-filter').value = 'complete'; $('queue-filter').dispatchEvent(new Event('change'))`);
      await waitFor(`!!$('queue').querySelector('.select-job input')`);
      await execute(`$('queue-options').open = true; $('select-jobs').click(); $('queue').querySelector('.select-job input').click()`);
      assert.equal(await execute(`!$('remove-selected').hidden && !$('remove-selected').disabled && selectedJobs.size === 1 && $('filter-indicator').textContent.includes('Complete')`), true);
      await execute(`$('remove-selected').click()`);
      await waitFor(`items.size === 0 && !$('queue').querySelector('article')`);
      assert.ok(fs.existsSync(savedJob.output), 'Removing a queue entry must preserve its media output');
      await execute(`$('queue-filter').value = 'all'; $('queue-filter').dispatchEvent(new Event('change'))`);
      // Exercise durable import failures, exact redacted export and inspection retry
      // against production IPC and a disposable source. Retry must never start encoding.
      await execute(`api.getAppSettings().then(data => api.saveAppSettings({ ...data.preferences, trashOriginals: false })).then(fillPreferences)`);
      const failedFile = path.join(userData, 'Private failure ü.mkv');
      fs.writeFileSync(failedFile, 'not a media file');
      const failedCanonical = fs.realpathSync.native(failedFile);
      const failureDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [failedFile] });
      await execute(`api.pickFiles()`);
      dialog.showOpenDialog = failureDialog;
      await waitFor(`[...items.values()].some(item => item.inspectionFailed && item.failureReports?.length === 1)`);
      const failedId = await execute(`[...items.values()].find(item => item.inspectionFailed).id`);
      await execute(`document.querySelector('[data-id="${failedId}"] .retry-inspection').click()`);
      await waitFor(`items.get(${JSON.stringify(failedId)}).failureReports.length === 2 && !importing`);
      await execute(`document.querySelector('[data-id="${failedId}"] .export-failure-report').click()`);
      await waitFor(`$('diagnostic-dialog').open && !$('diagnostic-save').disabled`);
      const redactedPreview = await execute(`JSON.parse($('diagnostic-preview').value)`);
      assert.equal(redactedPreview.pathsRedacted, true);
      assert.equal(JSON.stringify(redactedPreview).includes('Private failure'), false);
      assert.equal(await execute(`$('diagnostic-paths').checked`), false);
      assert.equal(await execute(`$('diagnostic-attempt').options.length`), 2);
      const reportPath = path.join(userData, 'failure-report.json'), originalSaveDialog = dialog.showSaveDialog;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: reportPath });
      await execute(`$('diagnostic-save').click()`);
      await waitFor(`$('diagnostic-result').textContent.includes('Report saved.')`);
      dialog.showSaveDialog = originalSaveDialog;
      assert.deepEqual(JSON.parse(fs.readFileSync(reportPath, 'utf8')), redactedPreview);
      await execute(`$('diagnostic-paths').checked = true; $('diagnostic-paths').dispatchEvent(new Event('change'))`);
      await waitFor(`!$('diagnostic-save').disabled && JSON.parse($('diagnostic-preview').value).paths?.includes(${JSON.stringify(failedCanonical)})`);
      await captureLayout('failure-report');
      assert.equal(await execute(`(() => {
        $('diagnostic-paths').checked = false; $('diagnostic-paths').dispatchEvent(new Event('change'));
        return $('diagnostic-preview').value === '' && $('diagnostic-save').disabled && $('diagnostic-result').textContent.includes('Loading');
      })()`), true);
      await waitFor(`!$('diagnostic-save').disabled && JSON.parse($('diagnostic-preview').value).pathsRedacted`);
      const diagnosticSize = window.getSize(), diagnosticZoom = window.webContents.getZoomFactor();
      try {
        window.setSize(960, 680); window.webContents.setZoomFactor(1.5);
        await execute(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const bounds = await execute(`(() => { const rect = $('diagnostic-save').getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, innerHeight }; })()`);
        assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.innerHeight, JSON.stringify(bounds));
      } finally { window.setSize(...diagnosticSize); window.webContents.setZoomFactor(diagnosticZoom); }
      await execute(`$('diagnostic-close').click()`);
      await waitFor(`!$('diagnostic-dialog').open && $('diagnostic-preview').value === '' && diagnosticOpener === null && diagnosticJobId === ''`);
      await execute(`location.reload()`);
      await waitFor(`items.get(${JSON.stringify(failedId)})?.inspectionFailed && !!document.querySelector('[data-id="${failedId}"] .retry-inspection')`);
      assert.equal(await execute(`items.get(${JSON.stringify(failedId)}).failureReports.length`), 2);
      await run(toolPaths().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1', '-c:a', 'flac', failedFile]);
      await execute(`document.querySelector('[data-id="${failedId}"] .retry-inspection').click()`);
      await waitFor(`!importing && items.get(${JSON.stringify(failedId)}).status === 'Ready'`);
      assert.equal(await execute(`!running && !items.get(${JSON.stringify(failedId)}).output && !items.get(${JSON.stringify(failedId)}).inspectionFailed`), true);
      await execute(`$('queue-options').open = true; $('select-jobs').click(); document.querySelector('[data-id="${failedId}"] .select-job input').click(); $('remove-selected').click()`);
      await waitFor(`items.size === 0`);
      assert.equal(fs.existsSync(failedFile), true);
      const pendingFiles = [failedFile, path.join(userData, 'Pending 2.mkv'), path.join(userData, 'Pending 3.mkv')];
      for (const file of pendingFiles.slice(1)) fs.copyFileSync(failedFile, file);
      const priorityDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: pendingFiles });
      await execute(`api.pickFiles()`); dialog.showOpenDialog = priorityDialog;
      await waitFor(`items.size === 3 && [...items.values()].every(item => item.status === 'Ready') && !importing`);
      const priorityOriginalConvert = Engine.prototype.convert;
      let releasePriority;
      const priorityGate = new Promise(resolve => { releasePriority = resolve; });
      Engine.prototype.convert = async function (...args) { await priorityGate; return priorityOriginalConvert.apply(this, args); };
      try {
        await execute(`$('start').click()`);
        await waitFor(`running && [...items.values()].some(item => item.status === 'Converting')`);
        const priorityId = await execute(`[...items.values()].at(-1).id`);
        await execute(`document.querySelector('[data-id="${priorityId}"] .job-details-toggle').click()`);
        assert.equal(await execute(`!document.querySelector('[data-id="${priorityId}"] .prioritize-item').disabled`), true);
        assert.equal(await execute(`(() => {
          const button = document.querySelector('[data-id="${priorityId}"] .prioritize-item');
          button.click(); render();
          return priorityRequestPending && button.disabled && !$('pause').disabled && !$('cancel').disabled;
        })()`), true);
        await waitFor(`items.get(${JSON.stringify(priorityId)}).priority > 0`);
        await execute(`api.cancel()`); releasePriority();
        await waitFor(`!running && [...items.values()].some(item => item.status === 'Cancelled')`);
      } finally { releasePriority(); Engine.prototype.convert = priorityOriginalConvert; }
      await execute(`$('queue-options').open = true; window.confirm = () => true; $('clear').click()`);
      await waitFor(`items.size === 0`);
      assert.ok(pendingFiles.every(file => fs.existsSync(file)));
      // Import under the old profile, then save the simple mode through the UI.
      // This exercises pending-job replanning, reload and real DTS encoding together.
      const dtsFile = path.join(userData, 'DTS surround ü.mkv');
      await run(toolPaths().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '2', '-c:a', 'dca', '-strict', 'experimental', '-metadata:s:a:0', 'language=eng', '-disposition:a:0', 'default', dtsFile]);
      const { hashFile } = require('../src/engine');
      const dtsBefore = await hashFile(dtsFile), dtsDialog = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dtsFile] });
      try { await execute(`api.pickFiles()`); } finally { dialog.showOpenDialog = dtsDialog; }
      await waitFor(`items.size === 1 && !importing && [...items.values()][0].status === 'Unchanged'`);
      assert.equal(await execute(`[...items.values()][0].needsConversion`), false);
      await execute(`$('change-setup').click(); $('profile-name').value = 'Dolby Digital TV'; $('conversion-mode').value = 'dts-ac3'; $('conversion-mode').dispatchEvent(new Event('change', { bubbles: true })); $('ac3-bitrate').value = '448'; $('ac3-bitrate').dispatchEvent(new Event('change', { bubbles: true })); $('allow-downmix').checked = false; $('allow-downmix').dispatchEvent(new Event('change', { bubbles: true }))`);
      await waitFor(`!$('setup-save').disabled && !$('setup-save').hidden`);
      window.show(); window.focus(); window.webContents.focus();
      await execute(`$('quality-options').open = false; $('profile-name').focus()`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      await waitFor(`document.activeElement === $('quality-options').querySelector('summary')`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
      await waitFor(`$('quality-options').open`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      await waitFor(`document.activeElement.id === 'ac3-bitrate'`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      await waitFor(`document.activeElement.id === 'fit-surround' && $('fit-surround').checked && $('rear-to-side-control').hidden`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      await waitFor(`document.activeElement.id === 'skip-covered' && !$('skip-covered').checked`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      await waitFor(`document.activeElement.id === 'allow-downmix'`);
      await execute(`$('setup-save').click()`);
      await waitFor(`!$('workspace').hidden && [...items.values()][0].tracks[0].codec === 'ac3' && [...items.values()][0].tracks[0].keepOriginal`);
      assert.equal(await execute(`setupData.profile.retentionMode === 'keep' && setupData.profile.allowed.join(',') === 'ac3' && !$('start').disabled`), true);
      assert.match(await execute(`document.querySelector('.job-plan').textContent`), /^Keep .*DTS.*\. Add Dolby Digital .* as default\./);
      await execute(`location.reload()`);
      await waitFor(`!recoveryBusy && items.size === 1 && !$('workspace').hidden && $('active-profile').textContent.includes('DTS → Dolby Digital')`);
      await execute(`$('change-setup').click()`);
      await waitFor(`!$('setup-save').disabled`);
      assert.equal(await execute(`$('conversion-mode').value === 'dts-ac3' && !$('dts-ac3-page').hidden && $('receiver-page').hidden && $('playback-page').hidden && $('ac3-bitrate').value === '448' && !$('allow-downmix').checked`), true);
      await execute("$('setup-cancel').click(); document.querySelector('.job-details-toggle').click()");
      const realSample = Engine.prototype.testSample;
      try {
        Engine.prototype.testSample = (_item, _position, { signal }) => new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
        });
        await execute("document.querySelector('.test-sample').click()");
        await waitFor("recoveryBusy && !$('sample-banner').hidden");
        await execute("queueFilter = 'complete'; render(); $('nav-settings').click()");
        await waitFor("!$('settings-page').hidden");
        assert.equal(await execute("!document.querySelector('.test-sample') && $('settings-pick-watch').disabled && $('cancel-sample').getClientRects().length > 0"), true);
        await execute("$('cancel-sample').click()");
        await waitFor("!recoveryBusy && $('sample-banner').hidden");
        await execute("queueFilter = 'all'; $('nav-queue').click()");
        await waitFor("document.querySelector('.sample-test .meta')?.textContent === 'Test cancelled.'");
      } finally { Engine.prototype.testSample = realSample; }
      await execute("document.querySelector('.test-sample').click()");
      await waitFor("!recoveryBusy && document.querySelector('.sample-test .meta').textContent.includes('Sample passed')");
      assert.equal(await execute("[...items.values()][0].status === 'Ready' && ![...items.values()][0].output"), true);
      await execute("$('start').click()");
      await waitFor(`!running && [...items.values()][0].status === 'Complete'`);
      const dtsOutput = await execute(`[...items.values()][0].output`);
      const dtsProbe = await new Engine(toolPaths()).probe(dtsOutput);
      const dtsAudio = dtsProbe.streams.filter(stream => stream.codec_type === 'audio');
      assert.deepEqual(dtsAudio.map(stream => [stream.codec_name, stream.channels, stream.disposition.default]), [['dts', 6, 0], ['ac3', 6, 1]]);
      assert.equal(await hashFile(dtsFile), dtsBefore);
      await execute(`$('queue-options').open = true; window.confirm = () => true; $('clear').click()`);
      await waitFor(`items.size === 0`);
      // Exercise the actual manual editor, preview IPC and saved per-file choices.
      await execute(`$('change-setup').click(); fillDraft(setupData.newProfileDefaults); $('profile-name').value = 'Opus to Dolby Digital'; $('add-rule').click()`);
      await waitFor(`!$('setup-save').disabled && !$('rules-editor').hidden`);
      fs.writeFileSync(path.join(os.tmpdir(), 'audiority-profile-rules.png'), (await capture('audio rules')).toPNG());
      assert.equal(await execute(`(() => {
        const source = $('rule-list').querySelector('[data-field=source]');
        const initial = $('downmix-list').childElementCount;
        for (let i = 0; i < 10; i++) $('add-downmix').click();
        const layouts = [...$('downmix-list').querySelectorAll('[data-field=source]')].map(s => s.value);
        if (!$('add-downmix').disabled || new Set(layouts).size !== 8) return false;
        while ($('downmix-list').childElementCount > initial) $('downmix-list').lastElementChild.querySelector('button').click();
        const search = $('audio-format-search');
        search.value = 'ac3'; search.dispatchEvent(new Event('input'));
        const alias = !!source.querySelector('option[value=ac3]');
        search.value = 'wma'; search.dispatchEvent(new Event('input'));
        const grouped = !!source.querySelector('optgroup option[value=wmav2]');
        search.value = ''; search.dispatchEvent(new Event('input'));
        return alias && grouped && !!source.querySelector('optgroup') && source.value === 'opus';
      })()`), true);
      await execute(`$('setup-save').click()`);
      await waitFor(`!$('workspace').hidden && setupData.profile.manualFallback === 'copy'`);
      const mixedFile = path.join(userData, 'Opus languages and AAC.mkv');
      await run(toolPaths().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:a', '-map', '0:a', '-map', '0:a', '-t', '1.237', '-c:a', 'libopus', '-c:a:2', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=jpn', '-metadata:s:a:2', 'language=eng', '-disposition:a:0', 'default', '-disposition:a:1', '0', '-disposition:a:2', '0', mixedFile]);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [mixedFile] });
      try { await execute(`api.pickFiles()`); } finally { dialog.showOpenDialog = dtsDialog; }
      await waitFor(`items.size === 1 && !importing && [...items.values()][0].tracks.map(track => track.action).join(',') === 'encode,encode,copy'`);
      await execute(`$('queue').querySelector('.job-details-toggle').click(); $('queue').querySelectorAll('.copy-only')[1].click()`);
      await waitFor(`[...items.values()][0].tracks[1].copyOnly && [...items.values()][0].outputPreview.outputs.length === 4`);
      await execute(`location.reload()`);
      await waitFor(`!recoveryBusy && items.size === 1 && [...items.values()][0].tracks[1].copyOnly`);
      await execute(`$('change-setup').click()`);
      await waitFor(`!$('setup-save').disabled && $('profile-track-preview').textContent.includes('Dolby Digital')`);
      await execute(`$('rule-list').querySelector('[data-field=target]').value = 'dts'; $('rule-list').querySelector('[data-field=target]').dispatchEvent(new Event('change', { bubbles: true }))`);
      await waitFor(`!$('setup-save').disabled && $('profile-track-preview').textContent.includes('DTS')`);
      assert.equal(await execute(`[...items.values()][0].tracks[0].codec === 'ac3' && [...items.values()][0].tracks[1].copyOnly`), true);
      fs.writeFileSync(path.join(os.tmpdir(), 'audiority-profile-preview.png'), (await capture('queued audio preview')).toPNG());
      await execute(`$('setup-cancel').click(); $('start').click()`);
      await waitFor(`!running && [...items.values()][0].status === 'Complete'`);
      const mixedOutput = await execute(`[...items.values()][0].output`);
      assert.deepEqual((await new Engine(toolPaths()).probe(mixedOutput)).streams.map(stream => stream.codec_name), ['opus', 'opus', 'aac', 'ac3']);
      await execute(`$('queue-options').open = true; window.confirm = () => true; $('clear').click()`);
      await waitFor(`items.size === 0`);
      // A real timing failure offers one per-file retry and preserves the profile.
      const gapFile = path.join(userData, 'Normalization gap.mkv');
      await run(toolPaths().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=4', '-af', 'aselect=not(between(t\\,1\\,1.5))', '-ac', '2', '-c:a', 'flac', gapFile]);
      await execute(`performProfile({ type: 'save', id: setupData.library.activeId, name: 'Normalization test', settings: { ...savedSettings, normalizeVolume: true, rules: [{ source: 'flac', scope: 'any', target: 'pcm' }] } })`);
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [gapFile] });
      try { await execute(`api.pickFiles()`); } finally { dialog.showOpenDialog = dtsDialog; }
      await execute(`$('start').click()`);
      await waitFor(`!running && [...items.values()][0].status === 'Error' && !!$('queue').querySelector('.file-choice')`);
      await execute(`$('queue').querySelector('.file-choice').click()`);
      await waitFor(`!running && [...items.values()][0].status === 'Complete'`);
      assert.equal(await execute(`savedSettings.normalizeVolume && [...items.values()][0].tracks[0].skipNormalization`), true);
      await execute(`window.confirm = () => true; $('clear').click()`);
      await waitFor(`items.size === 0`);
      await execute(`$('profile-actions-menu').querySelector('summary').click(); $('delete-profile').click(); $('profile-dialog-form').requestSubmit()`);
      // Deleting the last profile requests a fresh preview. Let that IPC finish before exiting.
      await waitFor(`$('profile-picker').options.length === 0 && !$('setup').hidden && !$('profile-dialog').open && !$('setup-save').disabled`);
      assert.equal(await execute(`document.getElementById('workspace').hidden`), true);
      assert.deepEqual(errors, []);
      console.log('UI smoke test passed: independent format rules, draft previews, per-file audio skips/reload/encoding, profiles, DTS → AC-3 setup/replanning/reload/encoding, keyboard navigation, zoom/high contrast, imports/retry, redacted failure export, themes, and settings/statistics.');
      clearTimeout(timeout); app.exit(0);
    } catch (error) { console.error(error, errors); clearTimeout(timeout); app.exit(1); }
  });
});
require('../src/main');
