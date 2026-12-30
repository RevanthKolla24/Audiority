// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Themes in the real app. First the window's first color and the theme editor. Then the colors really drawn,
// for every built-in theme in every design: warning text, sidebar counts, focus rings, field borders and the selected row. Translucent layers and the Glass picture are included,
// because the background is read from the painted pixels. AUDIORITY_CONTRAST_REPORT=file.json keeps the numbers.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { toolPaths } = require('../src/tools');
const { newProfileSettings } = require('../src/profiles');
const { builtins } = require('../src/themes');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority-themes-'));
app.setPath('userData', userData);
app.on('will-quit', () => fs.rmSync(userData, { recursive: true, force: true }));
// A dark custom theme is in use before the app starts, so its colors must be there from the first frame.
// Its name is as long and as odd as a name may be: the colors reach the page in a launch argument.
const own = { ...builtins.find(theme => theme.id === 'graphite'), version: 1, id: 'own-dark', name: `Own "dark" = 100% 'é' ✓ <b> & \\ --audiority-design=glass ${'long '.repeat(9)}`.slice(0, 80).trim() };
own.colors = { ...own.colors, background: '#102030', accent: '#20304a' };
delete own.field;
fs.writeFileSync(path.join(userData, 'appearance.json'), JSON.stringify({ version: 1, design: 'list', activeId: own.id, chosen: true, custom: [own] }));
const windows = process.argv.includes('--windows-layout');
let step = 'starting';
const timeout = setTimeout(() => { console.error(`Theme contrast test timed out during: ${step}`); app.exit(1); }, 600000);

function movie(name, channels) {
  const file = path.join(userData, name), layout = { 6: '5.1', 8: '7.1' }[channels];
  execFileSync(toolPaths().ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=s=64x64:r=24:d=2', '-f', 'lavfi', '-i',
    `aevalsrc=${Array(channels).fill('0.05*sin(400*t)').join('|')}:s=48000:c=${layout}:d=2`, '-map', '0:v', '-map', '1:a', '-c:v', 'mpeg4', '-c:a', 'flac', '-metadata:s:a:0', 'language=eng', file]);
  return file;
}

// Runs in the page. Colors are read back from computed styles; backgrounds come from screenshots.
const helpers = `
  window.__visible = node => { const r = node.getBoundingClientRect(), s = getComputedStyle(node);
    if (r.width < 2 || r.height < 2 || s.visibility !== 'visible' || !node.checkVisibility() || r.bottom > innerHeight || r.right > innerWidth || r.top < 0 || r.left < 0) return false;
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (node.contains(hit) || hit.contains(node)); };
  window.__rgba = value => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const c = canvas.getContext('2d');
    c.fillStyle = value; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  window.__name = node => node.id ? '#' + node.id : (node.closest('[id]') ? '#' + node.closest('[id]').id + ' ' : '') + node.tagName.toLowerCase() + (node.classList[0] ? '.' + node.classList[0] : '');
  window.__texts = () => {
    const warning = __rgba(getComputedStyle(document.documentElement).getPropertyValue('--theme-warning').trim()).join();
    const found = [];
    for (const node of document.querySelectorAll('body *')) {
      const own = [...node.childNodes].filter(child => child.nodeType === 3 && child.textContent.trim());
      if (!own.length || !__visible(node) || node.closest(':disabled')) continue;
      const color = __rgba(getComputedStyle(node).color);
      const kind = node.matches('#library-nav button span, #count') ? 'count' : node.closest('#folder') ? 'folder button' : color.join() === warning ? 'warning'
        : node.closest('#list tbody tr[aria-selected=true]') ? 'selected text' : '';
      if (!kind) continue;
      const rects = own.flatMap(child => { const range = document.createRange(); range.selectNodeContents(child); return [...range.getClientRects()]; })
        .map(r => { const box = node.getBoundingClientRect(); const x = Math.max(r.x, box.x), right = Math.min(r.right, box.right); return [x, r.y, right - x, r.height]; }).filter(r => r[2] > 1);
      node.dataset.contrast = found.length;
      found.push({ kind, name: __name(node), color, rects });
    }
    return found;
  };
  window.__fields = () => [...document.querySelectorAll('input:not([type=checkbox],[type=radio],[type=color],[type=file]), select, textarea')]
    .filter(node => __visible(node) && !node.disabled).map(node => { const r = node.getBoundingClientRect(); return { name: __name(node), rect: [r.x, r.y, r.width, r.height], radius: parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0 }; });
  window.__focusTargets = () => ['#list tbody tr[tabindex="0"]', '#profile-picker', '#list-search', '#library-nav button', '#nav-settings', '#import-files', '#list-menu > summary',
    '#inspector button', '#inspector select', '#deck-keys button.primary', '#deck-keys button:not(.primary)', '#deck-dial button', '.settings-nav button', '#settings-page select', '#settings-page input:not([type=checkbox])',
    '#settings-page input[type=checkbox]', '.job-details-toggle', '#select-jobs', '#folder']
    .filter(selector => { const node = document.querySelector(selector); return node && __visible(node) && !node.disabled; });
`;

const luminance = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

app.on('browser-window-created', (_e, window) => {
  window.webContents.setBackgroundThrottling(false);
  const run = code => window.webContents.executeJavaScript(code);
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const waitFor = async code => { for (let i = 0; i < 600; i++) { if (await run(code)) return; await pause(100); } throw new Error('timeout ' + code); };
  // Only the part asked for is captured, which is much quicker than the whole window.
  async function picture(part) {
    // Two frames, so the change asked for is the one captured. One was not always enough.
    await run('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))))');
    const [width, height] = await run('[innerWidth, innerHeight]');
    const x = part ? Math.max(0, Math.floor(part[0])) : 0, y = part ? Math.max(0, Math.floor(part[1])) : 0;
    const w = part ? Math.min(width - x, Math.ceil(part[2])) : width, h = part ? Math.min(height - y, Math.ceil(part[3])) : height;
    const data = (await window.webContents.capturePage(part ? { x, y, width: w, height: h } : undefined)).toBitmap();
    // The bitmap is in device pixels, and callers ask with page positions in the same unit.
    const scale = Math.sqrt(data.length / 4 / (w * h)), stride = Math.round(w * scale), left = Math.round(x * scale), top = Math.round(y * scale);
    return { scale, data, at(px, py) { const column = Math.round(px) - left, i = ((Math.round(py) - top) * stride + column) * 4; return column >= 0 && column < stride && i >= 0 && i < data.length ? [data[i + 2], data[i + 1], data[i]] : null; } };
  }

  // The page refuses added <style> elements, so this goes in through Electron.
  let inserted;
  const style = async css => {
    if (inserted) await window.webContents.removeInsertedCSS(inserted);
    inserted = css ? await window.webContents.insertCSS(css) : null;
  };
  const still = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';

  const results = [];
  const record = (where, kind, name, value, need) => results.push({ ...where, kind, name, ratio: Math.round(value * 100) / 100, need });

  // Focus rings and borders do not depend on which movie is selected, so the second selection measures only text.
  async function measure(where, textOnly) {
    await run(`void document.activeElement?.blur()`); await style('');
    // Text: hide the letters, then compare their color with what is painted behind them.
    const texts = await run('__texts()');
    await style('[data-contrast], [data-contrast] * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important }');
    const behind = await picture();
    await run(`document.querySelectorAll('[data-contrast]').forEach(node => delete node.dataset.contrast)`);
    await style('');
    for (const text of texts) {
      let worst = Infinity;
      for (const [x, y, w, h] of text.rects) for (let py = y + 2; py < y + h - 2; py += 1) for (let px = x + 1; px < x + w - 1; px += 2) {
        const back = behind.at(px * behind.scale, py * behind.scale);
        if (!back) continue;
        const drawn = text.color.slice(0, 3).map((v, i) => v * text.color[3] + back[i] * (1 - text.color[3]));
        worst = Math.min(worst, ratio(drawn, back));
      }
      if (worst < Infinity) record(where, text.kind, text.name, worst, 4.5);
    }
    if (textOnly) return;
    // Field borders: the painted edge against what is painted just outside it.
    const fields = await run('__fields()'), shown = await picture(), s = shown.scale;
    for (const { name, rect: [x, y, w, h], radius } of fields) {
      const samples = [];
      const inset = Math.min(radius + 2, w / 4);
      for (let px = x + inset; px < x + w - inset; px += 3) samples.push([[px, y], [px, y - 2], [0, 1]], [[px, y + h - 1], [px, y + h + 1], [0, -1]]);
      for (let py = y + Math.min(radius + 2, h / 3); py < y + h - Math.min(radius + 2, h / 3); py += 3) samples.push([[x, py], [x - 2, py], [1, 0]], [[x + w - 1, py], [x + w + 1, py], [-1, 0]]);
      const values = samples.map(([[ex, ey], [ox, oy], [dx, dy]]) => {
        const outside = shown.at(ox * s, oy * s);
        // The line is one CSS pixel wide; take the strongest of the device pixels that cover it.
        const line = [0, 1, 2].map(i => shown.at(ex * s + dx * i, ey * s + dy * i)).filter(Boolean);
        return outside && line.length ? Math.max(...line.map(color => ratio(color, outside))) : null;
      }).filter(v => v !== null).sort((a, b) => a - b);
      if (values.length) record(where, 'field border', name, values[Math.floor(values.length * .05)], 3);
    }
    // Focus rings: the pixels that change when an element is focused.
    for (const selector of await run('__focusTargets()')) {
      await run(`void document.activeElement?.blur()`);
      const [x, y, w, h] = await run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
      const around = [x - 8, y - 8, w + 16, h + 16], before = await picture(around);
      await run(`void document.querySelector(${JSON.stringify(selector)}).focus({ focusVisible: true, preventScroll: true })`);
      const after = await picture(around), k = after.scale, changed = [];
      for (let py = Math.round((y - 7) * k); py < (y + h + 7) * k; py++) for (let px = Math.round((x - 7) * k); px < (x + w + 7) * k; px++) {
        const a = before.at(px, py), b = after.at(px, py);
        if (a && b && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 12) changed.push(ratio(a, b));
      }
      changed.sort((a, b) => b - a);
      // A ring covers at least one CSS pixel of the element's width; rate the weakest of its strongest pixels.
      const ring = Math.round(w * k * k);
      record(where, 'focus ring', selector, changed.length >= ring ? changed[Math.floor(ring * .8)] : 1, 3);
    }
    await run(`void document.activeElement?.blur()`);
  }

  // The selected row must differ from the same row unselected by more than a tint: a fill or an edge at 3:1.
  async function measureSelection(where) {
    const box = await run(`(() => { const node = document.querySelector('#list tbody tr[aria-selected=true]'); if (!node || !__visible(node)) return null; const r = node.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
    if (!box) return;
    await style('');
    const selected = await picture(box);
    await run(`void document.querySelector('#list tbody tr[aria-selected=true]').setAttribute('aria-selected', 'false')`);
    const plain = await picture(box), k = plain.scale, strong = [];
    await run(`render()`);
    const [x, y, w, h] = box;
    for (let py = Math.round(y * k); py < (y + h) * k; py++) for (let px = Math.round(x * k); px < (x + w) * k; px++) {
      const a = plain.at(px, py), b = selected.at(px, py);
      if (a && b) strong.push(ratio(a, b));
    }
    strong.sort((a, b) => b - a);
    // At least a 2 px line the height of the row.
    record(where, 'selected row', 'edge or fill', strong[Math.min(strong.length - 1, Math.round(h * k * 2 * k))] ?? 1, 3);
  }

  window.webContents.once('did-finish-load', async () => {
    try {
      step = 'first color';
      assert.equal(window.getBackgroundColor().toLowerCase(), '#102030', 'the window starts with the theme background');
      assert.equal(await run(`window.audiority.theme?.colors.background`), '#102030', 'the page is given the colors before it is painted');
      await waitFor(`!!appearanceData`);
      assert.equal(await run(`window.audiority.design`), 'list', 'the name does not leak into another launch argument');
      assert.equal(await run(`$('theme-select').selectedOptions[0].textContent`), own.name);
      assert.equal(await run(`document.documentElement.style.getPropertyValue('--theme-background')`), '#102030');

      step = 'setting up';
      if (windows) {
        await run(`document.documentElement.dataset.platform = 'win32'`);
        await run(fs.readFileSync(path.join(__dirname, '../src/ui/windows-desktop.js'), 'utf8').replace("if (api.platform === 'win32')", 'if (true)'));
      }
      // One movie that is ready, and one that cannot be converted as asked, which shows warnings.
      const files = [movie('The Long Voyage.mkv', 6), movie('Night Train.mkv', 8)];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
      await waitFor(`typeof setupData !== 'undefined' && !!setupData && !startupBusy && !!appearanceData`);
      await run(`performProfile({ type: 'save', name: 'Living room', settings: ${JSON.stringify({ ...newProfileSettings(), rules: [{ source: 'flac', scope: 'any', target: 'dts' }], allowDownmix: true, downmixRules: [{ source: '7.1', target: '3.1' }] })} })`);
      await run('api.pickFiles()');
      await waitFor(`!importing && items.size === 2`);
      await waitFor(`[...items.values()].some(item => item.status === 'Needs attention')`);
      window.setContentSize(1100, 720);
      await run(`${helpers}; true`);
      step = 'theme editor';
      const changed = () => waitFor('!themePending');
      await run(`$('nav-settings').click(); document.querySelector('[data-settings="appearance"]').click()`);
      await run(`$('theme-edit').click()`);
      const contrastNote = await run(`$('theme-contrast').textContent`);
      for (const pair of ['Buttons and highlights on window background', 'Buttons and highlights on panels', 'Buttons and highlights on pointed-at item']) assert.match(contrastNote, new RegExp(pair), 'a dark accent on a dark theme is reported');
      await run(`void ($('theme-name').value = 'Draft in progress', $('theme-name').dispatchEvent(new Event('input', { bubbles: true })))`);
      const draftKept = async what => {
        assert.deepEqual(await run(`[$('theme-form').hidden, $('theme-name').value]`), [false, 'Draft in progress'], `${what} keeps the draft`);
      };
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(userData, 'exported.json') });
      await run(`$('look-share').click()`); await changed(); await draftKept('exporting');
      dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
      await run(`$('look-open').click()`); await changed(); await draftKept('cancelling an import');
      await run(`$('theme-discard').click()`);
      // A save that fails: the folder cannot take the backup copy.
      const backup = path.join(userData, 'appearance.json.bak');
      fs.rmSync(backup, { recursive: true, force: true }); fs.mkdirSync(backup);
      await run(`void ($('theme-select').value = 'paper', $('theme-select').dispatchEvent(new Event('change')))`); await changed();
      assert.notEqual(await run(`$('theme-error').textContent`), '', 'the failure is shown');
      assert.equal(await run(`$('theme-select').value`), own.id, 'the menu goes back to the theme in use');
      fs.rmdirSync(backup);

      // A custom theme keeps the border color it was given, on every field and in every design.
      step = 'custom borders';
      const borders = `JSON.stringify([...document.querySelectorAll('#profile-picker, #list-search, #pref-outputSuffix')].map(node => getComputedStyle(node).borderTopColor))`;
      const [r, g, b] = [1, 3, 5].map(i => parseInt(own.colors.border.slice(i, i + 2), 16));
      for (const name of ['list', 'classic', 'receiver', 'glass']) {
        await run(`changeTheme({ type: 'design', design: '${name}' })`); await changed();
        // Receiver's metal front panel has colors of its own, so only the queue below it follows the theme.
        const found = JSON.parse(await run(borders)).slice(name === 'receiver' ? 1 : 0);
        assert.deepEqual([...new Set(found)], [`rgb(${r}, ${g}, ${b})`], `${name} keeps the custom border`);
      }
      await run(`changeTheme({ type: 'design', design: 'list' })`); await changed();

      step = 'picked theme and default colors';
      const saved = () => JSON.parse(fs.readFileSync(path.join(userData, 'appearance.json'), 'utf8'));
      const design = async name => { await run(`changeTheme({ type: 'design', design: '${name}' })`); await changed(); };
      // A design's own default, picked on purpose, stays.
      await run(`void ($('theme-select').value = 'clean-light', $('theme-select').dispatchEvent(new Event('change')))`); await changed();
      await design('glass');
      assert.deepEqual([saved().activeId, saved().chosen], ['clean-light', true]);
      // The button goes through the real handler and lets the design bring its own colors again.
      await run(`void (window.confirm = () => true, $('theme-reset').click())`); await changed();
      assert.equal(await run(`$('theme-error').textContent`), '');
      assert.deepEqual([saved().design, saved().activeId, saved().chosen], ['list', 'clean-light', undefined]);
      await design('glass'); await design('list');
      assert.deepEqual([await run(`$('theme-select').value`), saved().activeId], ['clean-light', 'clean-light']);

      if (process.argv.includes('--checks-only')) { clearTimeout(timeout); app.exit(0); return; }

      step = 'setting up';
      await window.webContents.insertCSS(still);
      // Focus styles apply even when this window is behind another one.
      window.webContents.debugger.attach('1.3');
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      for (const design of ['list', 'classic', 'receiver', 'glass']) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        await waitFor(`document.documentElement.dataset.design === '${design}' && !themePending`);
        for (const theme of builtins) {
          const combination = async () => {
            step = `${design} ${theme.id}`;
            await run(`void (applyTheme(${JSON.stringify(theme)}), $('message').textContent = '')`);
            await run(`$('nav-queue').click()`); await pause(20);
            if (design === 'classic') await measure({ design, theme: theme.id, page: 'queue' });
            else for (const index of [0, 1]) {
              await run(`void document.querySelectorAll('#list tbody tr')[${index}].click()`); await pause(20);
              await measure({ design, theme: theme.id, page: 'queue' }, index === 1);
              if (index === 0) await measureSelection({ design, theme: theme.id, page: 'queue' });
            }
            await run(`$('nav-settings').click()`); await pause(20);
            await run(`document.querySelector('[data-settings="files"]').click()`); await pause(20);
            await measure({ design, theme: theme.id, page: 'settings' });
          };
          const first = results.length;
          await combination();
          // A busy machine can hand back a picture from before the last change. A real failure shows up again.
          if (results.slice(first).some(r => r.ratio < r.need)) {
            console.log(`Measuring ${design} ${theme.id} again.`);
            results.length = first; await pause(500); await combination();
          }
        }
      }
      // Accent colors at the extremes, on a light and a dark theme in every design: links, rings, rows and button text.
      for (const design of ['list', 'classic', 'receiver', 'glass']) {
        await run(`changeTheme({ type: 'design', design: '${design}' })`);
        await waitFor(`document.documentElement.dataset.design === '${design}' && !themePending`);
        for (const [theme, accent] of [['clean-light', '#ffffff'], ['clean-light', '#ffff00'], ['graphite', '#000000'], ['graphite', '#808080']]) {
          step = `${design} ${theme} ${accent}`;
          await run(`changeTheme({ type: 'select', id: '${theme}' })`); await changed();
          await run(`changeTheme({ type: 'accent', color: '${accent}' })`); await changed();
          const where = { design, theme: `${theme} with ${accent}`, page: 'queue' };
          await run(`$('nav-queue').click()`); await pause(20);
          if (design === 'classic') await measure(where);
          else { await run(`void document.querySelectorAll('#list tbody tr')[0].click()`); await pause(20); await measure(where); await measureSelection(where); }
        }
      }
      await run(`changeTheme({ type: 'accent', color: '' })`); await changed();
      // Large and Small text change every piece of text, so no size was left fixed.
      for (const design of ['list', 'classic', 'receiver', 'glass']) {
        step = `${design} text size`;
        await run(`changeTheme({ type: 'design', design: '${design}' })`); await changed();
        for (const [page, open] of [['queue', `$('nav-queue').click()`], ['settings', `$('nav-settings').click(), document.querySelector('[data-settings="appearance"]').click()`]]) {
          const sizes = () => run(`[...document.querySelectorAll('body *')].map(node => node.checkVisibility() && [...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()) && !node.closest('svg, option') ? [__name(node) + ' ' + node.textContent.trim().slice(0, 20), parseFloat(getComputedStyle(node).fontSize)] : null)`);
          await run(`void (${open})`); await pause(100);
          const normal = await sizes();
          for (const [size, factor] of [['large', 1.15], ['small', 0.9]]) {
            await run(`changeTheme({ type: 'textSize', size: '${size}' })`); await changed(); await pause(100);
            const now = await sizes();
            const fixed = normal.flatMap((entry, i) => entry && now[i] && Math.abs(now[i][1] / entry[1] - factor) > 0.02 ? [`${entry[0]}: ${entry[1]} → ${now[i][1]}`] : []);
            assert.deepEqual(fixed, [], `${design} ${page} at ${size}`);
            await run(`changeTheme({ type: 'textSize', size: 'normal' })`); await changed();
          }
        }
      }
      if (process.env.AUDIORITY_CONTRAST_REPORT) fs.writeFileSync(process.env.AUDIORITY_CONTRAST_REPORT, JSON.stringify(results));
      const failed = results.filter(r => r.ratio < r.need);
      const worst = new Map();
      for (const r of failed) { const key = `${r.design} | ${r.kind} | ${r.name}`; const entry = worst.get(key) || { themes: new Set(), ratio: 99 }; entry.themes.add(r.theme); entry.ratio = Math.min(entry.ratio, r.ratio); worst.set(key, entry); }
      for (const [key, entry] of worst) console.log(`${key} | worst ${entry.ratio} | ${entry.themes.size} themes: ${[...entry.themes].join(' ')}`);
      console.log(`Theme smoke test: ${results.length} measurements, ${failed.length} below their limit.`);
      for (const kind of ['warning', 'count', 'focus ring', 'field border', 'selected row']) if (!results.some(r => r.kind === kind)) throw new Error(`Nothing measured for: ${kind}`);
      clearTimeout(timeout); app.exit(failed.length ? 1 : 0);
    } catch (error) { console.error(step, error); clearTimeout(timeout); app.exit(1); }
  });
});
require('../src/main');
