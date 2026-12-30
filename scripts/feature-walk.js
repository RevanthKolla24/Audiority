// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Uses every feature the way a person would, in the real app and in every design. A control only counts
// when it is visible and enabled. Failures are collected, so one run lists everything that is broken.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const phase = (design, name, root) => new Promise(resolve => {
    const child = spawn(require('electron'), [__filename, `--walk=${design}`, `--phase=${name}`, `--root=${root}`], { env });
    let text = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { text += data; });
    child.on('close', code => resolve({ code, text: text.split('\n').filter(line => /^(ok|FAIL|walk)|^ {4}/.test(line)).join('\n') || text }));
  });
  const walk = async design => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `audiority-walk-${design}-`));
    let failed = false;
    try {
      for (const name of ['first', 'reopened']) {
        const { code, text } = await phase(design, name, root);
        console.log(`== ${design} design, ${name} launch\n${text}`); failed ||= code !== 0;
        if (code === 2) break;
      }
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    return failed;
  };
  (async () => {
    const failures = [];
    // Two at a time: every walk converts real movies. Name designs to walk only those.
    const chosen = process.argv.slice(2), pairs = chosen.length ? [chosen] : [['list', 'classic'], ['receiver', 'glass']];
    for (const pair of pairs) failures.push(...await Promise.all(pair.map(walk)));
    if (failures.some(Boolean)) process.exitCode = 1; else console.log(`Feature walk passed: ${pairs.flat().join(', ')}.`);
  })();
} else runPhase();

function runPhase() {
  const { app, BrowserWindow, dialog, shell, powerSaveBlocker, nativeTheme } = require('electron');
  const assert = require('node:assert/strict');
  const { execFileSync } = require('node:child_process');
  const { toolPaths } = require('../src/tools');
  const option = name => process.argv.find(value => value.startsWith(`--${name}=`)).slice(name.length + 3);
  const root = fs.realpathSync.native(option('root')), design = option('walk'), first = option('phase') === 'first', list = design !== 'classic';
  const windows = process.platform === 'win32', folder = (...names) => { const made = path.join(root, ...names); fs.mkdirSync(made, { recursive: true }); return made; };
  app.setPath('userData', folder('state'));
  const media = folder('media'), out = folder('converted'), trashed = folder('trashed'), exportsFolder = folder('exports'), watched = folder('watched');
  // The watch folder is checked every 30 seconds; the walk only shortens that wait.
  const interval = global.setInterval; global.setInterval = (run, delay, ...args) => interval(run, delay === 30000 ? 500 : delay, ...args);
  const revealed = [], opened = [], awake = [];
  shell.showItemInFolder = file => { revealed.push(file); };
  shell.openExternal = async url => { opened.push(url); };
  shell.trashItem = async file => { fs.renameSync(file, path.join(trashed, path.basename(file))); };
  const block = powerSaveBlocker.start.bind(powerSaveBlocker); powerSaveBlocker.start = type => { awake.push(type); return block(type); };
  let picked = [], saveTo = '', answer = 1, asked = [];
  dialog.showOpenDialog = async () => ({ canceled: !picked.length, filePaths: picked });
  dialog.showSaveDialog = async () => ({ canceled: !saveTo, filePath: saveTo });
  dialog.showMessageBox = async (_window, options) => { asked.push(options.message); return { response: answer }; };
  const { ffmpeg, ffprobe } = toolPaths();
  const layouts = { 1: 'mono', 2: 'stereo', 6: '5.1(side)', 8: '7.1' };
  function movie(file, ...audio) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=128x96:r=24:d=2',
      ...audio.flatMap(([channels]) => ['-f', 'lavfi', '-i', `aevalsrc=${Array(channels).fill('0.1*sin(900*t)').join('|')}:s=48000:c=${layouts[channels]}:d=2`]),
      '-map', '0:v', ...audio.flatMap((_, index) => ['-map', `${index + 1}:a`]), '-c:v', 'mpeg4',
      ...audio.flatMap(([, codec, language], index) => [`-c:a:${index}`, codec, `-metadata:s:a:${index}`, `language=${language}`, `-disposition:a:${index}`, index ? '0' : 'default']), '-strict', '-2', file]);
    return file;
  }
  const tracks = file => JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file])).streams.filter(stream => stream.codec_type === 'audio').map(stream => `${stream.codec_name} ${stream.channels}`);
  const walkTimeout = setTimeout(() => { console.log('FAIL The walk itself ran out of time.'); app.exit(2); }, windows ? 420000 : 200000);
  let failures = 0, step = '', adopt;
  app.on('browser-window-created', (_event, window) => {
    if (adopt) { adopt(window); return; }
    const errors = [];
    // Opening Audiority again after background work makes a new window; the walk moves on to it.
    adopt = created => { window = created; window.webContents.setBackgroundThrottling(false); window.webContents.on('console-message', (_event, details) => { if (details.level === 'error') errors.push(details.message); }); };
    adopt(window);
    const ready = `typeof setupData !== 'undefined' && !!setupData && !startupBusy && !!appearanceData && !!preferencesData`;
    const run = code => { step = code; return window.webContents.executeJavaScript(`(async () => (${code}))()`).catch(error => { throw new Error(`${error.message} in ${code}`); }); };
    const until = async (code, what = code) => {
      for (const end = Date.now() + (windows ? 60000 : 20000); Date.now() < end;) { if (await run(code)) return; await new Promise(resolve => setTimeout(resolve, 40)); }
      throw new Error(`Waited too long for ${what}. ${await run(`JSON.stringify({ message: $('message').textContent, running, importing, jobs: [...items.values()].map(item => [item.name, item.status, item.error]) })`)}`);
    };
    // Presses a control exactly when a person could: on screen and not greyed out.
    const press = async (selector, describe = selector) => {
      await until(`(node => !!node && node.checkVisibility() && !node.disabled)(document.querySelector(${JSON.stringify(selector)}))`, `${describe} to be usable`);
      await run(`void document.querySelector(${JSON.stringify(selector)}).click()`);
    };
    const set = async (id, value) => {
      await until(`$('${id}').checkVisibility() && !$('${id}').disabled`, `${id} to be usable`);
      await run(`void (node => { if (node.type === 'checkbox') { if (node.checked !== ${JSON.stringify(value)}) node.click(); } else { node.value = ${JSON.stringify(value)}; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); } })($('${id}'))`);
    };
    // A real key press, for controls a person must be able to use without a mouse.
    const enter = async selector => {
      await until(`(node => !!node && node.checkVisibility() && !node.disabled)(document.querySelector(${JSON.stringify(selector)}))`, `${selector} to be usable`);
      await run(`void document.querySelector(${JSON.stringify(selector)}).focus()`);
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    };
    const get = id => run(`$('${id}').type === 'checkbox' ? $('${id}').checked : $('${id}').value`);
    const idle = () => until('!running && !importing && !recoveryBusy && !managingProfiles', 'the app to be idle');
    const feature = async (name, body) => {
      try { await body(); await idle(); assert.deepEqual(errors.splice(0), []); assert.equal(await run(`$('message').textContent`), ''); console.log(`ok ${name}`); }
      catch (error) {
        failures++; console.log(`FAIL ${name}\n    ${String(error.message).split('\n').join('\n    ')}`); errors.length = 0;
        await run(`(() => { for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close(); if (profileEditing && !$('setup-cancel').hidden) $('setup-cancel').click(); $('message').textContent = ''; })()`).catch(() => {});
        await idle().catch(() => {});
      }
    };
    const tools = async () => { await run(list ? `void ($('list-menu').open = true)` : `void ($('queue-options').open = true)`); };
    const settings = async panel => { await press('#nav-settings'); await until(`currentPage === 'settings'`); await press(`[data-settings="${panel}"]`); };
    const save = async () => { await until('!themePending'); await run(`void ($('settings-result').textContent = '')`); await press('#settings-save'); await until(`$('settings-result').textContent === 'Settings saved.'`); };
    const queue = async () => { await press(list ? '[data-view=queue]' : '#nav-queue'); await until(`!$('workspace').hidden`); };
    const add = async (...files) => { await queue(); picked = files; const before = await run('items.size'); await press('#import-files'); await until(`!importing && items.size === ${before + files.length}`); };
    const job = name => `[...items.values()].find(item => item.name === ${JSON.stringify(name)})`;
    const open = async name => {
      if (list) {
        const view = await run(`(item => item.output ? 'finished' : ['Error', 'Needs attention'].includes(item.status) || item.blocked ? 'attention' : 'queue')(${job(name)})`);
        await press(`[data-view=${view}]`); await until(`!![...$('list').tBodies[0].rows].find(row => row.dataset.id === ${job(name)}.id)`);
        await run(`void [...$('list').tBodies[0].rows].find(row => row.dataset.id === ${job(name)}.id).click()`); return '#inspector';
      }
      const id = await run(`${job(name)}.id`), card = `#queue [data-id="${id}"]`;
      await until(`!!document.querySelector(${JSON.stringify(card)})`);
      await run(`void (node => { if (node && node.getAttribute('aria-expanded') === 'false') node.click(); })(document.querySelector(${JSON.stringify(card + ' .job-details-toggle')}))`);
      return card;
    };
    const convert = async () => { await queue(); await press('#start'); await until(`!running && ![...items.values()].some(isRunnable)`, 'the queue to finish'); };
    const empty = async () => { await queue(); if (await run('items.size')) { await tools(); await press('#clear'); await until('items.size === 0'); } };
    const rules = (...targets) => run(`performProfile({ type: 'save', id: setupData.library.activeId, name: 'Walk', settings: { ...setupData.newProfileDefaults, rules: ${JSON.stringify(targets.map(([source, target]) => ({ source, scope: 'any', target })))} } })`);
    const profileMenu = async id => { await run(`void ($('profile-actions-menu').open = true)`); await press(`#${id}`); await until(`$('profile-dialog').open`); };

    const exported = async () => {
      for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(saveTo, 'utf8')); } catch (error) { if (i === 200) throw error; await new Promise(resolve => setTimeout(resolve, 25)); } }
    };
    const steps = {
      async first() {
        await feature('First launch opens on creating a profile', () => until(`!$('setup').hidden && $('workspace').hidden`));
        await feature('Pick a look at the first start, or skip it', async () => {
          await until(`$('pick-look').checkVisibility()`);
          // Skipping writes nothing. The list design is the one that needs no picking.
          if (design === 'list') { await press('#pick-look-skip'); assert.equal(fs.existsSync(path.join(root, 'state', 'appearance.json')), false); }
          else await press(`[data-pick=${design}]`);
          await until(`!themePending && !$('pick-look').checkVisibility() && document.documentElement.dataset.design === '${design}'`);
        });
        await feature('The first question sets up a profile, or steps aside', async () => {
          await until(`$('quick-answers').children.length === 6 && !$('profile-name').checkVisibility() && !$('setup-save').checkVisibility()`);
          await press('[data-answer=receiver]'); assert.equal(await run(`$('receiver-page').checkVisibility() && document.activeElement.id === 'avr-search'`), true);
          for (const id of ['streamer', 'cable']) {
            if (await run(`$('setup').hidden`)) await press('#new-profile'); else await run(`quickSetup('ask')`);
            await press(`[data-answer=${id}]`); await until(`$('quick-summary').checkVisibility() && $('profile-name').checkVisibility() && !$('conversion-mode').checkVisibility()`);
            await press('#setup-save'); await until(`!$('workspace').hidden && savedSettings.rules.some(rule => rule.source === 'eac3') === ${id === 'cable'} && savedSettings.retentionMode === 'keep'`);
            await profileMenu('delete-profile'); await press('#dialog-confirm'); await until(`!$('profile-dialog').open && $('profile-picker').options.length === 0 && $('quick-answers').checkVisibility()`);
          }
          await press('#quick-manual'); assert.equal(await run(`$('conversion-mode').checkVisibility() && !$('quick-setup').checkVisibility() && !$('rules-empty').hidden`), true);
        });
        await feature('Create a profile with a conversion rule', async () => {
          await set('profile-name', 'Walk'); await press('#add-rule');
          await run(`void (selects => { selects[0].value = 'dts'; selects.at(-1).value = 'ac3'; for (const select of selects) select.dispatchEvent(new Event('change', { bubbles: true })); })([...$('rule-list').lastElementChild.querySelectorAll('select')])`);
          await press('#setup-save'); await until(`!$('workspace').hidden && savedSettings.rules[0].source === 'dts' && savedSettings.rules[0].target === 'ac3'`);
        });
        await feature('Every profile option is still there after saving and reopening', async () => {
          const choices = { 'fit-surround': false, 'skip-covered': true, 'manual-fallback': 'auto', 'retention-mode': 'replace', 'ac3-bitrate': '448', 'dts-bitrate': '768000', 'pcm-bits': '24', 'pcm-rate': '96000', 'allow-rear-to-side': true, 'allow-downmix': true,
            'extract-dts-core': true, 'lossless-target': 'ac3', 'lossy-target': 'dts', 'stereo-target': 'ac3', 'language-mode': 'custom', 'profile-allowedLanguages': 'eng, jpn', 'profile-keepDefaultTrack': false, 'profile-normalize': true, 'profile-dialogue-boost': true };
          const reopen = async () => { await press('#change-setup'); await until(`!$('setup').hidden`); await run(`void document.querySelectorAll('#profile-options details').forEach(node => { node.open = true; })`); };
          await reopen();
          for (const [id, value] of Object.entries(choices)) await set(id, value);
          await press('#setup-save'); await until(`!$('workspace').hidden`); await reopen();
          const saved = {}; for (const id of Object.keys(choices)) saved[id] = await get(id);
          assert.deepEqual(saved, choices);
          await press('#setup-cancel'); await until(`!$('workspace').hidden`);
        });
        await feature('Rename, duplicate, switch and delete a profile', async () => {
          await profileMenu('rename-profile'); await set('dialog-name', 'Bedroom'); await press('#dialog-confirm'); await until(`!$('profile-dialog').open && $('profile-picker').selectedOptions[0].textContent === 'Bedroom'`);
          await profileMenu('duplicate-profile'); await press('#dialog-confirm'); await until(`!$('profile-dialog').open && $('profile-picker').options.length === 2`);
          const other = await run(`[...$('profile-picker').options].find(option => option.value !== $('profile-picker').value).value`);
          await set('profile-picker', other); await until(`!managingProfiles && setupData.library.activeId === ${JSON.stringify(other)}`);
          await profileMenu('delete-profile'); await press('#dialog-cancel'); await until(`!$('profile-dialog').open`); assert.equal(await run(`$('profile-picker').options.length`), 2);
          await profileMenu('delete-profile'); await press('#dialog-confirm'); await until(`!$('profile-dialog').open && $('profile-picker').options.length === 1`);
        });
        await feature('Playback equipment profile: receiver, device, connection and confirmed formats', async () => {
          await press('#new-profile'); await until(`!$('setup').hidden`); await press('#quick-manual'); await set('conversion-mode', 'playback'); await set('profile-name', 'Equipment');
          await set('avr-search', await run(`setupData.receivers.find(receiver => receiver.sources?.length).name`)); await until(`$('avr-results').querySelectorAll('button').length > 0`); await run(`void $('avr-results').querySelector('button').click()`);
          await until(`!!$('avr-detail').querySelector('button')`); await run(`void $('avr-detail').querySelectorAll('details').forEach(node => { node.open = true; })`); const links = opened.length;
          await press('#avr-detail .catalog-reference'); for (let i = 0; i < 100 && opened.length === links; i++) await new Promise(resolve => setTimeout(resolve, 20)); assert.match(opened.at(-1), /^https?:/);
          await press('#receiver-next'); await set('media-platform', 'plex'); await set('device-search', 'fire'); await until(`$('playback-device').options.length > 1`);
          await set('player-app', 'Plex'); await set('audio-connection', 'earc'); await set('tv-model', 'Test TV'); await set('passthrough', 'enabled'); await set('path-confirmed', true);
          await until(`!$('path-formats').querySelector('input').disabled`); await run(`void $('path-formats').querySelector('input').click()`);
          await press('#setup-save'); await until(`!$('workspace').hidden && savedSettings.conversionMode === 'playback'`);
          assert.equal(await run(`[savedSettings.playerApp ?? savedSettings.appName ?? JSON.stringify(savedSettings).includes('"Plex"'), JSON.stringify(savedSettings).includes('Test TV'), JSON.stringify(savedSettings).includes('earc')].every(Boolean)`), true);
          await profileMenu('delete-profile'); await press('#dialog-confirm'); await until(`$('profile-picker').options.length === 1`);
        });
        await rules(['dts', 'ac3'], ['flac', 'ac3']);

        const loose = movie(path.join(media, 'Loose.mkv'), [6, 'dca', 'eng'], [2, 'aac', 'jpn']);
        const show = path.join(media, 'Show'); movie(path.join(show, 'Season 1', 'Episode 1.mkv'), [6, 'dca', 'eng']); movie(path.join(show, 'Season 1', 'Episode 2.mkv'), [8, 'flac', 'eng']);
        fs.writeFileSync(path.join(show, 'Season 1', 'Episode 1.eng.srt'), '1\n00:00:00,100 --> 00:00:01,000\nHello\n'); fs.writeFileSync(path.join(show, 'notes.txt'), 'not media');
        await feature('Add files, and adding one twice changes nothing', async () => { await add(loose); await press('#import-files'); await until('!importing'); assert.equal(await run('items.size'), 1); });
        await feature('Add a folder with its seasons', async () => { picked = [show]; await press('#import-folder'); await until('!importing && items.size === 3'); });
        await feature('Drag a file into the window', async () => {
          const dropped = movie(path.join(media, 'Dropped.mkv'), [6, 'dca', 'eng']), contents = window.webContents;
          await run(`void (input => { input.type = 'file'; input.id = 'walk-file'; document.body.append(input); })(document.createElement('input'))`);
          contents.debugger.attach('1.3');
          try { const { root: page } = await contents.debugger.sendCommand('DOM.getDocument'); const { nodeId } = await contents.debugger.sendCommand('DOM.querySelector', { nodeId: page.nodeId, selector: '#walk-file' }); await contents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [dropped] }); }
          finally { contents.debugger.detach(); }
          await run(`void (() => { const data = new DataTransfer(); data.items.add($('walk-file').files[0]); $('walk-file').remove(); $('workspace').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); })()`);
          await until('!importing && items.size === 4');
        });
        await feature('Preview a profile against a queued file', async () => {
          await press('#change-setup'); await set('profile-preview-file', await run(`${job('Loose.mkv')}.id`));
          await until(`/Dolby Digital/.test($('profile-track-preview').textContent)`); await press('#setup-cancel'); await until(`!$('workspace').hidden`);
        });
        await feature('Choose the output folder and see destinations and free space', async () => {
          picked = [out]; await press('#folder'); await until(`output === ${JSON.stringify(out)}`);
          await tools(); await run(`void ($('batch-preview').open = true)`); await press('#refresh-preview'); await until(`/GB free/.test($('batch-space').textContent) && $('batch-paths').children.length === 4`);
        });
        await feature('Leave one track alone, then follow the profile again', async () => {
          const place = await open('Loose.mkv'), index = await run(`${job('Loose.mkv')}.tracks[0].index`);
          const toggle = async keep => {
            const button = { receiver: '#deck-dial', glass: '#inspector' }[design];
            if (button) await press(`${button} [data-choice=${keep ? 'keep' : 'profile'}]`);
            else if (list) await run(`void (node => { node.value = '${keep ? 'keep' : 'profile'}'; node.dispatchEvent(new Event('change', { bubbles: true })); })($('inspector').querySelector('select[data-track="${index}"]'))`);
            else { await open('Loose.mkv'); await press(`${place} .copy-only`); }
            await until(`!!${job('Loose.mkv')}.tracks[0].copyOnly === ${keep}`);
          };
          await toggle(true); await toggle(false);
        });
        await feature('Test a movie before converting it', async () => {
          const place = await open('Loose.mkv'); await run(`void document.querySelectorAll(${JSON.stringify(place + ' details')}).forEach(node => { node.open = true; })`);
          await press(`${place} .test-sample`); await until(`!$('sample-banner').hidden || /passed|worked|success|complete/i.test([...document.querySelectorAll('.sample-test')].map(node => node.textContent).join(' '))`);
          await until(`$('sample-banner').hidden && !recoveryBusy`); assert.deepEqual(fs.readdirSync(out), []);
          assert.match(await run(`[...document.querySelectorAll('.sample-test [role=status]')].map(node => node.textContent).join(' ')`), /pass|work|success|ready|complete/i);
        });
        await feature(list ? 'Search the queue' : 'Filter the queue', async () => {
          if (list) { await set('list-search', 'episode'); await until(`$('list').tBodies[0].rows.length === 2`); await set('list-search', ''); await until(`$('list').tBodies[0].rows.length === 4`); }
          else { await tools(); await set('queue-filter', 'complete'); await until(`$('queue').querySelectorAll('article').length === 0`); await set('queue-filter', 'all'); await until(`$('queue').querySelectorAll('article').length === 4`); }
        });
        await feature('Move a movie to the top', async () => {
          const place = await open('Dropped.mkv');
          await until(`[...document.querySelectorAll(${JSON.stringify(place + ' button')})].some(button => /move to top/i.test(button.textContent) && button.checkVisibility() && !button.disabled)`, 'Move to top');
          await run(`void [...document.querySelectorAll(${JSON.stringify(place + ' button')})].find(button => /move to top/i.test(button.textContent)).click()`); await until(`${job('Dropped.mkv')}.priority > 0`);
        });
        await feature('Convert everything, keeping season folders and subtitles', async () => {
          await convert();
          assert.deepEqual(tracks(await run(`${job('Loose.mkv')}.output`)), ['dts 6', 'aac 2', 'ac3 6']);
          assert.deepEqual(tracks(await run(`${job('Episode 2.mkv')}.output`)), ['flac 8', 'ac3 6']);
          assert.equal(path.relative(out, await run(`${job('Episode 1.mkv')}.output`)).split(path.sep).slice(-3, -1).join('/'), 'Show/Season 1');
          assert.equal(fs.readdirSync(path.dirname(await run(`${job('Episode 1.mkv')}.output`))).filter(name => name.endsWith('.eng.srt')).length, 1);
          assert.equal(awake.length > 0, true, 'The computer should stay awake while converting.'); assert.equal(fs.existsSync(loose), true);
        });
        await feature('Show a finished movie in its folder', async () => {
          const place = await open('Loose.mkv'), before = revealed.length;
          await run(`void [...document.querySelectorAll(${JSON.stringify(place + ' button')})].find(button => /show in|show converted|reveal|open folder/i.test(button.textContent)).click()`);
          for (let i = 0; i < 100 && revealed.length === before; i++) await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(revealed.at(-1), await run(`${job('Loose.mkv')}.output`));
          assert.match(await run(`document.querySelector(${JSON.stringify(place)}).textContent + [...document.querySelectorAll(${JSON.stringify(place + ' textarea')})].map(node => node.value).join('')`), /Completed plan/);
        });
        await feature('Clear completed movies without touching files', async () => { await queue(); if (list) await press('[data-view=finished]'); await tools(); await press('#clear-completed'); await until('items.size === 0'); assert.equal(fs.existsSync(loose), true); });
        await feature('Converting the same movie again never overwrites the first copy', async () => {
          const before = fs.readdirSync(out).filter(name => name.startsWith('Loose')); await add(loose); await convert();
          assert.equal(fs.readdirSync(out).filter(name => name.startsWith('Loose')).length, before.length + 1); await empty();
        });
        await feature('Select and remove movies', async () => {
          await add(loose, path.join(media, 'Dropped.mkv'));
          if (list) { await run(`void $('list').tBodies[0].rows[0].click()`); await press('#inspector .inspector-remove'); }
          else { await tools(); await press('#select-jobs'); await press('#queue .select-job input'); await tools(); await press('#remove-selected'); }
          await until('items.size === 1');
          if (!list) { await tools(); await press('#clear-selection'); await until('!selectingJobs'); }
          await empty();
        });
        await feature('Pause, resume and cancel', async () => {
          await add(loose, path.join(media, 'Dropped.mkv')); await press('#start'); await press('#pause'); await until(`$('pause').getAttribute('aria-pressed') === 'true'`);
          // A window that reloads mid-conversion must come back with Pause and Cancel.
          const loaded = new Promise(resolve => window.webContents.once('did-finish-load', resolve)); window.webContents.reload(); await loaded;
          await until(ready, 'the reloaded window'); await run('void (window.confirm = () => true)'); await until(`running && items.size > 0 && $('cancel').checkVisibility() && $('pause').checkVisibility() && $('pause').getAttribute('aria-pressed') === 'true'`, 'Pause and Cancel after a reload');
          await press('#pause'); await until(`$('pause').getAttribute('aria-pressed') !== 'true'`); await press('#cancel'); await until('!running');
          assert.equal(fs.readdirSync(out, { recursive: true }).some(name => String(name).includes('partial')), false);
          await convert(); assert.equal(await run(`[...items.values()].every(item => item.output)`), true); await empty();
        });
        await feature('Several movies convert at once, and keep going with the window closed', async () => {
          await settings('performance'); await set('pref-parallelJobs', '2'); await save();
          const names = ['Together 1.mkv', 'Together 2.mkv', 'Together 3.mkv']; await add(...names.map(name => movie(path.join(media, name), [6, 'dca', 'eng'])));
          await press('#start'); await until(`[...items.values()].filter(item => ['Converting', 'Verifying', 'Publishing'].includes(item.status)).length === 2`, 'two movies at once');
          window.close(); const waitFor = async (check, what) => { for (const end = Date.now() + 60000; !check();) { if (Date.now() > end) throw new Error(`Waited too long for ${what}.`); await new Promise(resolve => setTimeout(resolve, 50)); } };
          await waitFor(() => !BrowserWindow.getAllWindows().length, 'the window to close');
          await waitFor(() => names.every(name => fs.readdirSync(out, { recursive: true }).some(file => path.basename(String(file)).startsWith(path.parse(name).name))), 'the movies to finish without a window');
          app.emit('activate'); await waitFor(() => BrowserWindow.getAllWindows().length === 1, 'the window to open again');
          await until(ready, 'the new window'); await run('void (window.confirm = () => true)'); await until(`!running && items.size === 3 && [...items.values()].every(item => item.status === 'Complete')`);
          await settings('performance'); assert.equal(await get('pref-parallelJobs'), '2'); await set('pref-parallelJobs', '0'); await save(); await empty();
        });
        await feature('Retry failed movies', async () => {
          // The output drive disappears and comes back.
          await add(loose); fs.renameSync(out, `${out}-away`);
          try { await press('#start'); await until(`!running && ${job('Loose.mkv')}.status === 'Error'`); } finally { fs.renameSync(`${out}-away`, out); }
          await run(`void ($('message').textContent = '')`);
          if (list) await press('[data-view=attention]'); await tools(); await press('#retry-failed'); await until(`!running && !!${job('Loose.mkv')}.output`); await empty();
        });
        await feature('Dismiss a message', async () => { await run(`void safe(async () => { throw new Error('Walk message'); })`); await until(`$('message').textContent !== ''`); await press('#dismiss-message'); await until(`$('message').textContent === ''`); });

        await feature('Every setting is saved, and Discard changes puts the old ones back', async () => {
          const changes = { files: { rememberOutput: true, preserveFolders: false, outputSuffix: '.walk', clearCompletedOnRestart: true }, audio: { allowedLanguages: 'eng', keepDefaultTrack: false, keepOriginal: true, normalizeVolume: true, dialogueBoost: true },
            performance: { parallelJobs: '3', threads: '2', inspectionConcurrency: '2', preventSleep: false }, privacy: { statsEnabled: true, storeFilenames: true }, appearance: { compact: true, reducedMotion: true } };
          await settings('files'); await set('pref-outputSuffix', '.gone'); await press('#settings-discard'); await until(`$('pref-outputSuffix').value !== '.gone'`);
          for (const [panel, values] of Object.entries(changes)) { await press(`[data-settings="${panel}"]`); for (const [key, value] of Object.entries(values)) if (key !== 'threads' || !await run(`$('pref-threads').disabled`)) await set(`pref-${key}`, value); }
          await save(); await queue(); await settings('files');
          for (const values of Object.values(changes)) for (const [key, value] of Object.entries(values)) if (key !== 'threads' || !await run(`$('pref-threads').disabled`)) assert.equal(await get(`pref-${key}`), value, key);
          await until(`document.documentElement.classList.contains('compact') && document.documentElement.classList.contains('reduced-motion')`);
        });
        await feature('Those settings change the next conversion', async () => {
          awake.length = 0; await run(`performProfile({ type: 'save', id: setupData.library.activeId, name: 'Walk', settings: { ...setupData.newProfileDefaults, languageMode: 'inherit', retentionMode: 'inherit', rules: [{ source: 'dts', scope: 'any', target: 'ac3' }] } })`);
          picked = [show]; await queue(); await press('#import-folder'); await until('!importing && items.size === 2'); await add(loose); await convert();
          const file = await run(`${job('Loose.mkv')}.output`); assert.equal(path.basename(file).startsWith('Loose.walk'), true, file); assert.deepEqual(tracks(file), ['dts 6', 'ac3 6']);
          assert.equal(path.dirname(await run(`${job('Episode 1.mkv')}.output`)), out); assert.deepEqual(awake, []);
        });
        await feature('Activity counts, refreshes, exports and resets', async () => {
          await press('#nav-statistics'); await until(`currentPage === 'statistics' && $('stats-cards').children.length > 4`); assert.match(await run(`$('stats-recent').textContent`), /Loose\.mkv/);
          // Each action redraws the cards once the app is done with it; only then is the next one allowed.
          const act = async id => { await run(`void ($('stats-cards').firstElementChild.id = 'walk-before')`); await press(id); await until(`!$('walk-before')`, `${id} to finish`); };
          await act('#stats-refresh'); saveTo = path.join(exportsFolder, 'stats.json'); await act('#stats-export');
          assert.equal((await exported()).totals.completed > 5, true);
          answer = 0; await act('#stats-reset'); assert.notEqual(await run(`$('stats-cards').querySelector('strong').textContent`), '0');
          answer = 1; await press('#stats-reset'); await until(`$('stats-cards').querySelector('strong').textContent === '0'`);
        });
        await feature('Auto-Trash asks first, then moves only the original', async () => {
          await empty(); await settings('files'); answer = 0; await set('pref-trashOriginals', true); await press('#settings-save'); await until(`/^Auto-Trash was not enabled/.test($('message').textContent) && $('settings-result').textContent === $('message').textContent`); await press('#dismiss-message');
          answer = 1; await save(); await queue(); await until(`!$('trash-warning').hidden`);
          await run(`performProfile({ type: 'save', id: setupData.library.activeId, name: 'Walk', settings: { ...setupData.newProfileDefaults, rules: [{ source: 'dts', scope: 'any', target: 'ac3' }] } })`);
          const file = movie(path.join(media, 'Trash me.mkv'), [6, 'dca', 'eng']); await add(file); await convert();
          const kept = await run(`JSON.stringify(${job('Trash me.mkv')})`); assert.equal(fs.existsSync(await run(`${job('Trash me.mkv')}.output`)), true);
          // An original leaves only when playback is confirmed; otherwise the app must say why it stayed.
          if (fs.existsSync(file)) assert.match(kept, /Auto-Trash|original (?:was )?kept|retained/i); else assert.deepEqual(fs.readdirSync(trashed), ['Trash me.mkv']);
          await settings('files'); await set('pref-trashOriginals', false); await save(); await empty();
        });
        await feature('Watch folder adds a finished download by itself', async () => {
          await settings('files'); picked = [watched]; await press('#settings-pick-watch'); await until(`$('settings-watch-folder').textContent === ${JSON.stringify(watched)}`); await set('pref-watchEnabled', true); await save();
          movie(path.join(watched, 'Show', 'Arrived.mkv'), [6, 'dca', 'eng']); await until(`!!${job('Arrived.mkv')}`, 'the watched file'); await idle();
          assert.equal(await run(`${job('Arrived.mkv')}.relativeDirectory`), 'Show');
          assert.equal(await run(`${job('Arrived.mkv')}.output || ''`), ''); await settings('files'); await press('#settings-clear-watch'); await save(); assert.equal(await get('pref-watchEnabled'), false); await empty();
        });
        await feature('Watch folder converts new movies by itself, and nothing else', async () => {
          await add(movie(path.join(media, 'Mine.mkv'), [6, 'dca', 'eng'])); await settings('files'); picked = [folder('auto')]; await press('#settings-pick-watch'); await until(`$('settings-watch-folder').textContent === ${JSON.stringify(folder('auto'))}`);
          await set('pref-watchEnabled', true); await set('pref-watchConvert', true); await save();
          movie(path.join(folder('auto'), 'Hands free.mkv'), [6, 'dca', 'eng']); await until(`!!${job('Hands free.mkv')}?.output && !running`, 'the automatic conversion');
          assert.equal(await run(`${job('Mine.mkv')}.status`), 'Ready'); await settings('files'); await set('pref-watchConvert', false); await press('#settings-clear-watch'); await save(); await empty();
        });
        await feature('Every theme can be picked', async () => {
          await settings('appearance');
          const ids = await run(`[...$('theme-select').options].map(option => option.value)`); assert.equal(ids.length, 15);
          for (const id of ids) { await set('theme-select', id); await until(`!themePending && document.documentElement.dataset.theme === '${id}'`); }
          assert.equal(await run(`$('theme-error').textContent`), '');
        });
        await feature('Make, change, share, delete and open a theme, then reset', async () => {
          const name = value => `!themePending && $('theme-select').selectedOptions[0].textContent === '${value}'`;
          const save = () => run(`void $('theme-form').requestSubmit()`);
          await press('#theme-edit'); await set('theme-name', 'Walk theme'); await set('theme-mode', 'dark'); await save(); await until(name('Walk theme'));
          await press('#theme-edit'); await set('theme-name', 'Discarded'); await press('#theme-discard'); await until(name('Walk theme'));
          await press('#theme-edit'); await set('theme-name', 'Walk two'); await save(); await until(name('Walk two'));
          saveTo = path.join(exportsFolder, 'look.json'); await press('#look-share'); await until('!themePending');
          const look = await exported(); assert.deepEqual([look.theme.name, look.design], ['Walk two', design]);
          assert.equal(JSON.stringify(look).includes(root), false);
          await press('#theme-edit'); await press('#theme-delete'); await until(`!themePending && ![...$('theme-select').options].some(option => option.textContent === 'Walk two')`);
          picked = [saveTo]; await press('#look-open'); await until(name('Walk two'));
          // A theme file from an earlier version.
          const old = path.join(exportsFolder, 'old-theme.json'); fs.writeFileSync(old, JSON.stringify({ ...look.theme, name: 'Old file' }));
          picked = [old]; await press('#look-open'); await until(name('Old file'));
          const broken = path.join(exportsFolder, 'broken.json'); fs.writeFileSync(broken, JSON.stringify({ ...look, accent: 'url(x)' }));
          picked = [broken]; await press('#look-open'); await until(`!themePending && $('theme-error').textContent !== ''`); await until(name('Old file'));
          await press('#theme-reset'); await until(`!themePending && document.documentElement.dataset.design === 'list' && document.documentElement.dataset.theme === 'clean-light'`);
          assert.equal(await run(`$('theme-error').textContent`), '');
        });
        await feature('Switch to the other designs and back', async () => {
          for (const next of [...['classic', 'receiver', 'list', 'glass'].filter(other => other !== design), design]) { await press(`[data-design=${next}]`); await until(`!themePending && document.documentElement.dataset.design === '${next}'`); }
        });
        const drawn = name => run(`getComputedStyle(document.documentElement).getPropertyValue('${name}').trim()`);
        await feature('Accent color and text size by keyboard', async () => {
          await settings('appearance'); await enter('[data-accent="#b23b2e"]'); await until(`!themePending && document.querySelector('[data-accent="#b23b2e"]').getAttribute('aria-pressed') === 'true'`);
          assert.notEqual(await drawn('--theme-accent'), await run(`activeTheme().colors.accent`));
          await enter('[data-size=large]'); await until(`!themePending && document.documentElement.style.getPropertyValue('--text-size') === '1.15'`);
          assert.equal(await run(`document.activeElement.dataset.size`), 'large', 'the keyboard keeps its place');
        });
        await feature('Follow my computer switches with the system', async () => {
          nativeTheme.themeSource = 'light';
          try {
            await set('theme-follow', true); await until(`!themePending && $('follow-themes').checkVisibility()`);
            await set('theme-light', 'paper'); await until('!themePending'); await set('theme-dark', 'slate'); await until(`!themePending && document.documentElement.dataset.theme === 'paper'`);
            nativeTheme.themeSource = 'dark'; await until(`document.documentElement.dataset.theme === 'slate' && $('theme-select').value === 'slate'`);
            assert.equal(nativeTheme.listenerCount('updated'), 1);
            nativeTheme.themeSource = 'light'; await until(`document.documentElement.dataset.theme === 'paper'`);
            await set('theme-follow', false); await until(`!themePending && !$('follow-themes').checkVisibility()`);
            assert.equal(nativeTheme.listenerCount('updated'), 0);
            nativeTheme.themeSource = 'dark'; await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(await run(`document.documentElement.dataset.theme`), 'paper');
          } finally { nativeTheme.themeSource = 'system'; }
        });
        await feature('Large text fits at 150% zoom in the smallest window', async () => {
          // Every control stays inside the window's width, and no button's label is wider than its button.
          const misfits = `[...document.querySelectorAll('button, select, input, summary')].filter(node => node.checkVisibility({ contentVisibilityAuto: true }) && node.getBoundingClientRect().width).flatMap(node => {
            const box = node.getBoundingClientRect(), name = node.id || node.textContent.trim().slice(0, 30);
            if (box.left < -1 || box.right > innerWidth + 1) return [name + ' leaves the window at ' + Math.round(box.right) + ' of ' + innerWidth];
            return node.matches('button') && node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).textOverflow !== 'ellipsis' ? [name + ' spills'] : [];
          })`;
          const size = window.getSize(), found = [];
          window.setSize(960, 680); window.webContents.setZoomFactor(1.5);
          try {
            for (const page of ['appearance', 'queue']) {
              if (page === 'queue') await queue(); else await settings('appearance');
              await new Promise(resolve => setTimeout(resolve, 300));
              found.push(...(await run(misfits)).map(problem => `${page}: ${problem}`));
            }
          } finally { window.webContents.setZoomFactor(1); window.setSize(...size); }
          assert.deepEqual(found, []);
          await settings('appearance');
        });
        await feature('Privacy: version, updates and a diagnostic export without media paths', async () => {
          await press('[data-settings=privacy]'); assert.match(await run(`$('app-version').textContent`), /Audiority \d/); assert.match(await run(`$('update-status').textContent`), /installed|Ready|up to date/);
          saveTo = path.join(exportsFolder, 'diagnostics.json'); await press('#settings-diagnostics'); const text = JSON.stringify(await exported()); assert.equal(!!JSON.parse(text).version, true); assert.equal(text.includes('Loose'), false);
        });
        await feature('Edit the active profile from Settings', async () => { await press('[data-settings=audio]'); await press('#settings-edit-profile'); await until(`!$('setup').hidden && $('profile-name').value === 'Walk'`); await press('#setup-cancel'); await until(`!$('workspace').hidden`); });
        // Left for the second launch: two movies on a drive that gets unplugged and one whose new file is deleted.
        await feature('Leave three finished movies and a used watch folder for the next launch', async () => {
          await settings('files'); picked = [watched]; await press('#settings-pick-watch'); await until(`$('settings-watch-folder').textContent === ${JSON.stringify(watched)}`); await set('pref-watchEnabled', true); await save();
          await until(`!!${job('Arrived.mkv')}`, 'the watched file'); await idle(); await empty(); await settings('files'); await set('pref-clearCompletedOnRestart', false); await save(); await add(movie(path.join(media, 'Deleted.mkv'), [6, 'dca', 'eng'])); await convert(); const file = await run(`${job('Deleted.mkv')}.output`);
          picked = [folder('drive')]; await press('#folder'); await until(`output === ${JSON.stringify(picked[0])}`); await add(loose, path.join(media, 'Dropped.mkv')); await convert();
          // The look set above has to be there again after quitting.
          await settings('appearance'); await set('pref-compact', true); await until('!themePending'); await queue();
          fs.writeFileSync(path.join(root, 'left.json'), JSON.stringify(file));
        });
      },
      async reopened() {
        await feature('Everything is still there after quitting', async () => {
          await until('items.size === 3', `all finished movies (saved: ${fs.readFileSync(path.join(root, 'state', 'queue.json'), 'utf8').slice(0, 600)})`); assert.deepEqual(await run(`[output, $('profile-picker').selectedOptions[0].textContent, document.documentElement.dataset.design, preferencesData.preferences.outputSuffix, !!${job('Loose.mkv')}.output]`), [path.join(root, 'drive'), 'Walk', design, '.walk', true]);
        });
        await feature('The look is the same after quitting, from the first frame', async () => {
          assert.deepEqual(await run(`[document.documentElement.style.getPropertyValue('--text-size'), document.documentElement.classList.contains('compact'), appearanceData.state.accent, window.audiority.theme.textSize, window.audiority.theme.colors.accent === getComputedStyle(document.documentElement).getPropertyValue('--theme-accent').trim(), !$('pick-look').checkVisibility()]`), ['1.15', true, '#b23b2e', 'large', true, true]);
        });
        await feature('The watch folder adds new downloads but not ones it added before', async () => {
          movie(path.join(watched, 'New.mkv'), [6, 'dca', 'eng']); await until(`!!${job('New.mkv')}`, 'the new download'); await idle(); assert.equal(await run('items.size'), 4);
          await settings('files'); await press('#settings-clear-watch'); await save(); await queue();
        });
        await feature('A movie whose new file was deleted can be converted again', () => until(`!${job('Deleted.mkv')}.output && ${job('Deleted.mkv')}.status === 'Ready'`));
        await feature('An unplugged drive is reported, and one of its files can be forgotten', async () => {
          await until(`${job('Dropped.mkv')}.outputUnavailable === true && ${job('Loose.mkv')}.outputUnavailable === true`); const place = await open('Dropped.mkv'); answer = 1;
          const button = `[...document.querySelectorAll(${JSON.stringify(place + ' button')})].find(button => /forget/i.test(button.textContent))`;
          await until(`!!${button} && ${button}.checkVisibility() && !${button}.disabled`, 'Forget output'); await run(`void ${button}.click()`); await until(`!${job('Dropped.mkv')}.output && ${job('Dropped.mkv')}.inspectionFailed`);
        });
        await feature('Plugging the drive back in recovers the rest', async () => {
          fs.renameSync(path.join(root, 'unplugged'), path.join(root, 'drive'));
          const again = await open('Dropped.mkv'); await press(`${again} .retry-inspection`); await until(`!importing && ${job('Dropped.mkv')}.status === 'Ready'`); await convert();
          await until(`$('start').textContent === 'Recheck outputs'`); await press('#start');
          await until(`!${job('Loose.mkv')}.outputUnavailable && [...items.values()].every(item => item.output)`);
        });
      }
    };
    window.webContents.once('did-finish-load', async () => {
      try {
        await until(ready, 'the app to open');
        await run('void (window.confirm = () => true)');
        await steps[first ? 'first' : 'reopened']();
        console.log(`walk finished with ${failures} failed`);
        // Quits the way a person does, so saving on the way out is part of the walk.
        app.on('will-quit', event => {
          clearTimeout(walkTimeout);
          if (first && fs.existsSync(path.join(root, 'left.json'))) { fs.rmSync(JSON.parse(fs.readFileSync(path.join(root, 'left.json'), 'utf8'))); fs.renameSync(path.join(root, 'drive'), path.join(root, 'unplugged')); }
          event.preventDefault(); app.exit(failures ? 1 : 0);
        });
        app.quit();
      } catch (error) { console.log(`FAIL The walk stopped at ${step}\n    ${error.stack}`); app.exit(2); }
    });
  });
  require('../src/main');
}
