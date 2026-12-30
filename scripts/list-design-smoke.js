// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Drives the New design in the real app: list, side panel, conversion and switching to Classic.
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { toolPaths } = require('../src/tools');
const { newProfileSettings } = require('../src/profiles');
const { Engine } = require('../src/engine');
// Records the order movies start in, and can hold one open so the queue stays running.
const started = [];
let hold;
const convert = Engine.prototype.convert;
Engine.prototype.convert = async function (item, ...rest) { started.push(item.name); await hold; return convert.call(this, item, ...rest); };
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority-list-'));
app.setPath('userData', userData);
app.on('will-quit', () => fs.rmSync(userData, { recursive: true, force: true }));
const windows = process.platform === 'win32';
let step = 'starting';
const timeout = setTimeout(() => { console.error(`List design smoke test timed out during: ${step}`); app.exit(1); }, windows ? 180000 : 60000);
const media = path.join(userData, 'media'), output = path.join(userData, 'converted');
fs.mkdirSync(media); fs.mkdirSync(output);
function movie(name, ...audio) {
  const inputs = audio.flatMap(([channels]) => ['-f', 'lavfi', '-i', `aevalsrc=${Array(channels).fill('0.05*sin(400*t)').join('|')}:s=48000:c=${{ 2: 'stereo', 6: '5.1', 8: '7.1' }[channels]}:d=2`]);
  const file = path.join(media, name);
  execFileSync(toolPaths().ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=s=64x64:r=24:d=2', ...inputs, '-map', '0:v', ...audio.flatMap((_, i) => ['-map', `${i + 1}:a`]), '-c:v', 'mpeg4', ...audio.flatMap(([, codec, language], i) => [`-c:a:${i}`, codec, `-metadata:s:a:${i}`, `language=${language}`]), '-strict', '-2', file]);
  return file;
}
app.on('browser-window-created', (_event, window) => {
  window.webContents.setBackgroundThrottling(false);
  const errors = [];
  window.webContents.on('console-message', (_event, details) => { if (details.level === 'error') errors.push(details.message); });
  const run = code => { step = code; return window.webContents.executeJavaScript(code).catch(error => { throw new Error(`${error.message}\nScript: ${code}`); }); };
  const check = async code => assert.equal(await run(code), true, code);
  const waitFor = async code => {
    for (let i = 0; i < (windows ? 1200 : 400); i++) { if (await run(code)) return; await new Promise(resolve => setTimeout(resolve, 50)); }
    throw new Error(`Timed out waiting for ${code}: ${JSON.stringify(await run(`({ running, importing, message: $('message').textContent, items: [...items.values()].map(i => [i.name, i.status, i.error]) })`))}`);
  };
  const row = name => `[...$('list').tBodies[0].rows].find(row => row.cells[0].textContent.includes('${name}'))`;
  const key = (name, extra = '') => run(`void document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${name}', bubbles: true, cancelable: true${extra} }))`);
  // Names every control outside the window, so a failure on another system explains itself.
  const outside = `[...(document.documentElement.scrollWidth > innerWidth + 1 ? ['page is ' + document.documentElement.scrollWidth + ' wide in ' + innerWidth] : []),
    ...[...document.querySelectorAll('#list-tools button, #list-menu > summary, #start, #folder, #inspector select, #library-nav button, #deck button, #inspector .track-choice button, #profile-picker, #import-files')].filter(node => node.checkVisibility({ contentVisibilityAuto: true })).map(node => [node.id || node.textContent.slice(0, 20), node.getBoundingClientRect()])
      .filter(([, box]) => box.left < -1 || box.right > innerWidth + 1).map(([name, box]) => name + ' ' + Math.round(box.left) + '–' + Math.round(box.right) + ' in ' + innerWidth)]`;
  // Header controls that cover each other, or whose label no longer fits.
  const covered = `[...document.querySelectorAll('.sidebar, #inspector')].filter(node => node.checkVisibility() && node.scrollWidth > node.clientWidth + 1).map(node => (node.id || node.className) + ' scrolls sideways').concat([$('view-title'), ...document.querySelectorAll('#list-tools :is(button, input, #import-progress), #list-menu > summary, #deck-keys button')].filter(node => node.checkVisibility()).flatMap((node, i, all) => {
    const name = node.id || node.textContent, box = node.getBoundingClientRect();
    return [...(node.tagName === 'BUTTON' && node.id !== 'folder' && node.scrollWidth > node.clientWidth + 1 ? [name + ' is cut off'] : []),
      ...all.slice(i + 1).filter(other => { const b = other.getBoundingClientRect(); return box.right - 1 > b.left && b.right - 1 > box.left && box.bottom - 1 > b.top && b.bottom - 1 > box.top; }).map(other => name + ' covers ' + (other.id || other.textContent))];
  }))`;
  window.webContents.once('did-finish-load', async () => {
    try {
      const files = [movie('Harbor Lights S01E01.mkv', [6, 'dca', 'eng']), movie('Harbor Lights S01E02.mkv', [6, 'dca', 'eng'], [2, 'aac', 'eng']),
        movie('The Long Voyage (2019).mkv', [8, 'flac', 'eng'], [6, 'dca', 'fre'], ...Array(4).fill([2, 'aac', 'eng'])), movie('Simple Clip.mkv', [2, 'aac', 'eng'])];
      let picked = files;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked });
      await waitFor(`typeof setupData !== 'undefined' && !!setupData && !startupBusy && !!appearanceData`);
      await run('void (window.confirm = () => true)');
      await check(`document.documentElement.dataset.design === 'list' && document.documentElement.dataset.theme === 'clean-light' && !$('setup').hidden && $('list-tools').hidden`);
      await run(`performProfile({ type: 'save', name: 'Living room', settings: ${JSON.stringify({ ...newProfileSettings(), fitSurround: false, allowRearToSide51: true, retentionMode: 'keep', rules: [{ source: 'flac', scope: 'any', target: 'ac3' }, { source: 'dts', scope: 'any', target: 'ac3' }] })} })`);
      await waitFor(`!$('workspace').hidden && !$('drop').hidden && $('list-view').hidden && $('inspector').hidden`);
      await run('api.pickFiles()');
      await waitFor(`!importing && items.size === 4 && $('list').tBodies[0].rows.length === 4`);

      // Rows state the plan in a few words, and only one card's worth of detail is on screen.
      assert.deepEqual(await run(`[...${row('S01E01')}.cells].slice(0, 3).map(cell => cell.textContent)`), ['Harbor Lights S01E01', 'DTS 5.1', 'Dolby Digital 5.1']);
      await check(`${row('Simple Clip')}.cells[4].textContent === 'Skipped' && ${row('Voyage')}.cells[4].textContent === 'Can’t convert' && $('queue').childElementCount === 0`);
      await check(`document.querySelector('[data-view=attention] span').textContent === '1'`);

      // Keyboard movement, ranges and the panel stay in step.
      await run(`$('list').tBodies[0].rows[0].click()`);
      await key('ArrowDown');
      await check(`listActiveId === $('list').tBodies[0].rows[1].dataset.id && document.activeElement === $('list').tBodies[0].rows[1] && $('inspector').querySelector('h2').textContent === $('list').tBodies[0].rows[1].cells[0].textContent`);
      await key('ArrowDown', ', shiftKey: true');
      await check(`selectedJobs.size === 2 && $('inspector').textContent.includes('2 movies selected')`);

      // A track that cannot convert is fixed next to where the problem is shown.
      await run(`${row('Voyage')}.click()`);
      await check(`$('inspector').querySelectorAll('select[data-track]').length === 2 && $('inspector').textContent.includes('4 other tracks kept as they are') && !$('inspector').textContent.includes('Unresolved compatibility')`);
      const choose = (index, value) => run(`(() => { const select = $('inspector').querySelectorAll('select[data-track]')[${index}]; select.value = '${value}'; select.dispatchEvent(new Event('change')); })()`);
      await choose(0, 'keep');
      await waitFor(`${row('Voyage')}.cells[4].textContent === 'Ready' && $('inspector').querySelector('select[data-track]').value === 'keep'`);
      await choose(0, 'profile');
      await waitFor(`${row('Voyage')}.cells[4].textContent === 'Can’t convert'`);
      await choose(0, 'keep');
      await waitFor(`${row('Voyage')}.cells[4].textContent === 'Ready' && !recoveryBusy`);

      // At the smallest window, a long import summary scrolls by itself, and “Cancel import” stays inside its button.
      const usual = window.getContentSize(); window.setContentSize(960, 680); await new Promise(r => setTimeout(r, 200));
      for (const design of ['list', 'classic', 'receiver', 'glass']) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        await waitFor(`document.documentElement.dataset.design === '${design}' && !themePending`);
        await run(`void ($('import-report').hidden = false, $('import-report').open = true, $('import-result').textContent = Array.from({ length: 80 }, (_, i) => 'Movie ' + i + '.mkv could not be read.').join('\\n'))`);
        if (design === 'list' || design === 'receiver') await check(`$('import-report').getBoundingClientRect().height <= innerHeight * .35 && $('import-report').scrollHeight > $('import-report').clientHeight`);
        if (design === 'list') await check(`$('folder').getBoundingClientRect().bottom <= innerHeight`);
        await run(`void (importing = true, updateControls())`);
        await check(`(() => { const button = $('cancel-import'), box = button.getBoundingClientRect(); return !button.hidden && box.width > 0 && button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight && box.right <= innerWidth; })()`);
        await run(`void (importing = false, updateControls(), $('import-report').open = false, $('import-report').hidden = true)`);
      }
      await run(`changeTheme({ type: 'design', design: 'list' })`);
      await waitFor(`document.documentElement.dataset.design === 'list' && !themePending`);
      window.setContentSize(...usual);

      // Profile editing hides the queue tools and returns to the same list.
      await run(`$('change-setup').click()`);
      await check(`!$('setup').hidden && $('list-tools').hidden && !document.querySelector('main').classList.contains('with-inspector')`);
      await run(`$('setup-cancel').click()`);
      await check(`!$('workspace').hidden && !$('list-tools').hidden && $('view-title').textContent === 'Queue'`);

      await run(`$('list-search').value = 'voyage'; $('list-search').dispatchEvent(new Event('input'))`);
      await check(`$('list').tBodies[0].rows.length === 1`);
      await run(`$('list-search').value = ''; $('list-search').dispatchEvent(new Event('input'))`);
      await run(`$('list-menu').open = true`);
      await check(`$('clear-completed').offsetParent !== null && $('refresh-preview').closest('details').offsetParent !== null`);
      await run(`document.body.click()`); await check(`!$('list-menu').open`);
      // The smallest allowed window is the hardest case, and smaller displays start there.
      const size = window.getSize(); window.setSize(960, 680);
      await check(`$('import-folder').offsetParent !== null`);
      // Every one of these again with the largest text.
      for (const size of ['normal', 'large']) {
      await run(`changeTheme({ type: 'textSize', size: '${size}' })`); window.setSize(960, 680);
      for (const design of ['receiver', 'glass', 'list']) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        await check(`document.documentElement.dataset.design === '${design}' && $('list').tBodies[0].rows.length === 4 && $('inspector').textContent.includes('Audio tracks')`);
        for (const zoom of [1, 1.5, 2, 3]) {
          window.webContents.setZoomFactor(zoom); await new Promise(resolve => setTimeout(resolve, 150));
          for (const open of [false, true]) {
            await run(`$('list-menu').open = ${open}`);
            assert.deepEqual(await run(outside), [], `${design}, ${size} text: controls leave the window at ${zoom * 100}% zoom, menu ${open ? 'open' : 'closed'}`);
          }
        }
        window.webContents.setZoomFactor(1);
      }
      // The widths between a normal window and the stacked layout, as at 125% or 150% zoom.
      await run(`$('list-menu').open = false`); window.setMinimumSize(400, 400);
      for (const design of ['receiver', 'glass', 'list']) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        for (const width of [1240, 960, 900, 860, 827, 810]) {
          window.setSize(width, 680); await new Promise(resolve => setTimeout(resolve, 100));
          assert.deepEqual(await run(covered), [], `${design} header at ${width}, ${size} text`);
        }
      }
      }
      await run(`changeTheme({ type: 'textSize', size: 'normal' })`);
      // "New track" must show enough to tell stereo from 5.1, with the side panel open, in the Windows layout.
      const platform = await run(`document.documentElement.dataset.platform`), cut = [];
      await run(`document.documentElement.dataset.platform = 'win32'`);
      for (const design of ['receiver', 'list']) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        for (const width of [960, 1240]) {
          window.setSize(width, 680); await new Promise(resolve => setTimeout(resolve, 150));
          await check(`!$('inspector').hidden`);
          cut.push(...await run(`['Dolby Digital stereo', 'Dolby Digital 5.1'].flatMap(text => {
            const cell = $('list').tBodies[0].rows[0].cells[2], before = cell.textContent;
            cell.textContent = text; const hidden = cell.scrollWidth - cell.clientWidth; cell.textContent = before;
            return hidden > 0 ? ['${design} at ${width}: ' + text + ' cut by ' + hidden] : [];
          })`));
        }
      }
      assert.deepEqual(cut, []);
      await run(`document.documentElement.dataset.platform = '${platform}'; changeTheme({ type: 'design', design: 'list' })`);
      // Adding files shows a count and Cancel, which must not push the other controls over each other.
      await run(`$('list-menu').open = false; importing = true; render(); $('import-progress').textContent = '1,204 found · 1,180 inspected · 24 skipped'`);
      for (const width of [960, 1240]) {
        window.setSize(width, 680); await new Promise(resolve => setTimeout(resolve, 150));
        assert.deepEqual(await run(`${covered}.concat(${outside})`), [], `header while adding files at ${width}`);
      }
      await run(`importing = false; $('import-progress').textContent = ''; render()`); window.setSize(...size);

      // Glass draws the ring and the selection bar on the row itself. Its cells stay clean.
      await run(`changeTheme({ type: 'design', design: 'glass' })`);
      // Focus styles apply even when this window is behind another one.
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      assert.deepEqual(await run(`(() => { const row = $('list').tBodies[0].rows[0]; row.click(); const chosen = $('list').querySelector('tr[aria-selected=true]'); chosen.focus({ focusVisible: true });
        return [chosen.matches(':focus-visible'), [...new Set([...chosen.cells].map(cell => getComputedStyle(cell).boxShadow))]]; })()`), [true, ['none']], 'Glass cells of the selected, focused row have no shadow');
      window.webContents.debugger.detach();
      await run(`changeTheme({ type: 'design', design: 'list' })`);

      // Files can be dropped anywhere on the queue page, and nowhere else.
      for (const [design, target] of [['receiver', '#deck-detail'], ['glass', '.sidebar'], ['list', '#view-title']]) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        await check(`[...$('appearance-panel').querySelectorAll('button, select')].every(control => !control.disabled)`);
        const drop = () => run(`(() => { const add = importFiles; let dropped = 0; importFiles = () => { dropped++; };
          const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(['x'], 'movie.mkv'));
          for (const type of ['dragover', 'drop']) document.querySelector('${target}').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
          importFiles = add; return dropped; })()`);
        assert.equal(await drop(), 1, design);
        if (design === 'receiver') {
          // The label is white, so the key has to stay dark under the pointer.
          const at = await run(`(() => { const key = $('start'); key.hidden = key.disabled = false; key.classList.add('primary'); const box = key.getBoundingClientRect(); return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }; })()`);
          window.webContents.sendInputEvent({ type: 'mouseMove', ...at }); await waitFor(`$('start').matches(':hover')`);
          await check(`(() => { const style = getComputedStyle($('start')); return style.backgroundImage.match(/\\d+, \\d+, \\d+/g).every(color => contrastRatio('#' + color.split(', ').map(value => Number(value).toString(16).padStart(2, '0')).join(''), '#ffffff') >= 4.5); })()`);
          window.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 }); await run('render()');
        }
        await run(`$('nav-settings').click()`); await waitFor(`!$('settings-page').hidden`);
        assert.equal(await drop(), 0, `${design} settings`);
        await run(`$('nav-queue').click()`); await waitFor(`!$('workspace').hidden`);
      }

      // Classic and back: same queue, shared controls return to their places.
      await run(`$('nav-settings').click()`); await waitFor(`!$('settings-page').hidden`);
      await run(`document.querySelector('#design-choice [data-design=classic]').click()`);
      await waitFor(`document.documentElement.dataset.design === 'classic' && document.documentElement.dataset.theme === 'warm-light' && !themePending`);
      assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'appearance.json'), 'utf8')).design, 'classic');
      await run(`$('nav-queue').click()`);
      await waitFor(`$('queue').querySelectorAll('.item').length === 4`);
      // An error stays on screen however far down the page it happens.
      await run(`document.body.style.minHeight = '4000px'; document.querySelector('main').style.minHeight = '4000px'; $('message').textContent = 'Something went wrong'; scrollTo(0, 2000)`);
      await check(`(() => { const box = $('message').getBoundingClientRect(); return scrollY > 1000 && box.top >= 0 && box.bottom <= innerHeight; })()`);
      await run(`document.body.style.minHeight = document.querySelector('main').style.minHeight = ''; $('message').textContent = ''; scrollTo(0, 0)`);
      await check(`!!$('workspace').querySelector('.workspace-profile') && !!$('workspace').querySelector('.import-controls') && !!$('queue-section').querySelector('.queue-tools') && $('list-view').offsetParent === null && $('view-title').textContent === 'Queue'`);
      await run(`$('nav-settings').click()`); await waitFor(`!$('settings-page').hidden`);
      await run(`document.querySelector('#design-choice [data-design=list]').click()`);
      await waitFor(`document.documentElement.dataset.design === 'list' && !themePending`);
      await run(`document.querySelector('[data-view=queue]').click()`);
      await waitFor(`$('list').tBodies[0].rows.length === 4 && $('queue').childElementCount === 0`);

      // Convert everything and look at the result the way a person would.
      picked = [output]; await run(`$('folder').click()`);
      await waitFor(`!!output && !$('start').hidden && $('start').textContent === 'Convert 3' && $('destination').textContent === 'Saving to converted'`);
      // A waiting movie can be moved up during a run and while paused, without touching the one being converted.
      await run(`api.getAppSettings().then(({ preferences }) => api.saveAppSettings({ ...preferences, parallelJobs: 1 }))`);
      let release; hold = new Promise(resolve => { release = resolve; });
      const moveToTop = `[...$('inspector').querySelectorAll('button')].find(button => button.textContent === 'Move to top')`;
      await run(`$('start').click()`);
      await waitFor(`running && [...items.values()].some(item => item.status === 'Converting')`);
      await run(`${row('Voyage')}.click()`);
      await check(`${moveToTop}.disabled === false && $('inspector').querySelector('.inspector-remove').disabled`);
      await run('api.pause()'); await waitFor(`queuePaused`);
      await check(`${moveToTop}.disabled === false`);
      await run('api.resume()'); await waitFor(`!queuePaused && !pauseRequestPending`);
      await run(`${moveToTop}.click()`);
      await waitFor(`!priorityRequestPending && !${moveToTop}`);
      assert.deepEqual(started, ['Harbor Lights S01E01.mkv']);
      release(); hold = undefined;
      await waitFor(`!running && [...items.values()].filter(item => item.output).length === 3`);
      assert.deepEqual(started, ['Harbor Lights S01E01.mkv', 'The Long Voyage (2019).mkv', 'Harbor Lights S01E02.mkv']);
      await run(`document.querySelector('[data-view=finished]').click()`);
      await waitFor(`$('list').tBodies[0].rows.length === 3 && [...$('list').tBodies[0].rows].every(row => row.cells[4].textContent === 'Done')`);
      await run(`${row('S01E01')}.click()`);
      await check(`$('inspector').textContent.includes('Kept, Dolby Digital 5.1 added') && $('inspector').textContent.includes('Show in folder')`);
      await run(`${row('S01E01')}.focus()`); await key('Delete');
      await waitFor(`items.size === 3 && $('list').tBodies[0].rows.length === 2`);
      assert.equal(fs.readdirSync(output).length, 3);
      assert.equal(files.every(file => fs.existsSync(file)), true);

      // Tab reaches the movies on every page, and Delete never removes one that is out of sight.
      await run(`{ window.realJobs = new Map(items); const [job] = items.values(); for (let i = 0; i < 250; i++) items.set('page-' + i, { ...job, id: 'page-' + i, name: 'Paged ' + i + '.mkv', output: '', status: 'Ready' }); document.querySelector('[data-view=queue]').click(); }`);
      await waitFor(`$('list').tBodies[0].rows.length === 200 && $('list').tBodies[0].querySelectorAll('[tabindex="0"]').length === 1`);
      await run(`$('list-pages').children[2].click()`);
      await check(`$('list').tBodies[0].rows.length === items.size - 200 - [...items.values()].filter(item => item.output).length && $('list').tBodies[0].querySelectorAll('[tabindex="0"]').length === 1 && $('list').tBodies[0].rows[0].tabIndex === 0`);
      await run(`$('list').tBodies[0].rows[0].focus()`); await key('Delete');
      await check(`items.size === 250 + realJobs.size && $('message').textContent === ''`);
      await key('ArrowDown');
      await check(`listActiveId === $('list').tBodies[0].rows[0].dataset.id`);
      // Finished movies saved by an older version have no track details, so none are claimed.
      await check(`newAudio({ output: '/a.mkv', tracks: [] }) === '' && changeCount({ output: '/a.mkv', tracks: [] }) === ''`);
      await run(`{ items.clear(); for (const [id, job] of realJobs) items.set(id, job); listPage = 0; render(); }`);

      // A file cut short in the middle fails with a plain explanation and converts once the user agrees.
      const whole = movie('Cut Short.mkv', [6, 'dca', 'eng']); fs.truncateSync(whole, Math.floor(fs.statSync(whole).size * .7));
      picked = [whole]; await run('api.pickFiles()');
      await waitFor(`!importing && $('start').textContent === 'Convert'`);
      await run(`document.querySelector('[data-view=queue]').click(); $('start').click()`);
      await waitFor(`!running && [...items.values()].some(item => item.damagedSource)`);
      await run(`document.querySelector('[data-view=attention]').click(); ${row('Cut Short')}.click()`);
      await check(`$('inspector').textContent.includes('damaged or incomplete') && !$('inspector').textContent.includes('Tool ffmpeg')`);
      await run(`[...$('inspector').querySelectorAll('.file-choice')].find(button => button.textContent === 'Convert what can be read').click()`);
      await waitFor(`!running && [...items.values()].some(item => item.name === 'Cut Short.mkv' && item.output && item.warnings.some(text => /may skip or glitch/.test(text)))`);
      // A file that cannot be read is listed, explains itself and offers its report in the panel.
      const broken = path.join(media, 'Broken.mkv'); fs.writeFileSync(broken, 'not media');
      picked = [broken]; await run('api.pickFiles()');
      await waitFor(`!importing && [...items.values()].some(item => item.inspectionFailed)`);
      await run(`document.querySelector('[data-view=queue]').click(); ${row('Broken')}.click()`);
      await check(`!!$('inspector').querySelector('.export-failure-report') && !!$('inspector').querySelector('.retry-inspection')`);
      await check(`$('inspector').textContent.includes('This file can’t be read.') && !$('inspector').textContent.includes('Tool ffprobe')`);
      // Closing the report returns to its button even when the panel was rebuilt meanwhile.
      await run(`$('inspector').querySelector('.export-failure-report').focus(); $('inspector').querySelector('.export-failure-report').click()`);
      await run(`{ const old = $('inspector').querySelector('.export-failure-report'); old.replaceWith(old.cloneNode(true)); $('diagnostic-close').click(); }`);
      await waitFor(`document.activeElement.matches('#inspector .export-failure-report')`);
      assert.deepEqual(errors, []);
      console.log('List design smoke test passed: rows, keyboard, track choices, search, menu, zoom, design switches, conversion, removal and a damaged file.');
      clearTimeout(timeout); app.exit(0);
    } catch (error) { console.error(error, errors); clearTimeout(timeout); app.exit(1); }
  });
});
require('../src/main');
