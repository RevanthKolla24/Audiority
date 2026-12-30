// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const between = (source, from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));

function queuePage(extra) {
  const nodes = new Map();
  const $ = id => { if (!nodes.has(id)) nodes.set(id, { disabled: false, textContent: '', setAttribute() {}, classList: { toggle() {} } }); return nodes.get(id); };
  const counts = [];
  const context = vm.createContext({ $, currentPage: 'settings', items: new Map(), running: false, importing: false, recoveryBusy: false,
    startupBusy: false, managingProfiles: false, queuePaused: false, pauseRequestPending: false, output: '/out', runnableCount: 0,
    firstRunnableId: '', listDesign: () => true, syncListNavigation: () => counts.push(true), ...extra });
  const source = read('src/ui/renderer.js');
  vm.runInContext(between(source, 'function isRunnable(', 'function createItemCard('), context);
  vm.runInContext(between(source, 'function render()', "$('dismiss-message').addEventListener"), context);
  return { $, context, counts, render: () => vm.runInContext('render()', context) };
}

test('the sidebar counts are updated while another page is open', () => {
  const page = queuePage();
  page.render();
  assert.equal(page.counts.length, 1);
});

test('adding files and changing profiles are off while the saved queue is checked', () => {
  for (const busy of ['startupBusy', 'recoveryBusy']) {
    const page = queuePage({ [busy]: true });
    page.render();
    for (const id of ['import-files', 'import-folder', 'change-setup']) assert.equal(page.$(id).disabled, true, `${id} during ${busy}`);
    page.context[busy] = false;
    page.render();
    for (const id of ['import-files', 'import-folder', 'change-setup']) assert.equal(page.$(id).disabled, false);
  }
  const nodes = new Map();
  const $ = id => { if (!nodes.has(id)) nodes.set(id, { hidden: true, disabled: false, value: '', replaceChildren() {} }); return nodes.get(id); };
  const context = vm.createContext({ $, running: false, importing: false, recoveryBusy: false, startupBusy: true, managingProfiles: false,
    setupData: { library: { profiles: [], activeId: null } }, profileRenderSignature: '[]' });
  vm.runInContext(between(read('src/ui/onboarding.js'), 'function renderProfiles()', 'async function performProfile('), context);
  vm.runInContext('renderProfiles()', context);
  assert.equal($('new-profile').disabled, true);
});

test('Edit active profile is off while converting, and says why', () => {
  const page = queuePage({ running: true });
  page.render();
  assert.equal(page.$('settings-edit-profile').disabled, true);
  assert.equal(page.$('settings-edit-profile-note').textContent, 'You can edit the profile when the conversion finishes.');
  page.context.running = false;
  page.render();
  assert.equal(page.$('settings-edit-profile').disabled, false);
  assert.equal(page.$('settings-edit-profile-note').textContent, '');
});

test('the reason is written only when it changes, so it is not read out again', () => {
  const page = queuePage({ running: true });
  let text = '', writes = 0;
  Object.defineProperty(page.$('settings-edit-profile-note'), 'textContent', { get: () => text, set: value => { text = value; writes++; } });
  for (let i = 0; i < 5; i++) page.render();
  assert.equal(writes, 1);
  page.context.running = false;
  for (let i = 0; i < 5; i++) page.render();
  assert.equal(writes, 2);
  assert.equal(text, '');
});

test('the Classic list is headed Movies; the page stays Queue', () => {
  const html = read('src/ui/index.html');
  assert.match(html, /<h2>Movies <span id="count">/);
  assert.match(html, /<button id="nav-queue"[^>]*>Queue<\/button>/);
});

test('the Edit button is off while the profile editor is open', () => {
  const page = queuePage({ profileEditing: true });
  page.render();
  assert.equal(page.$('change-setup').disabled, true);
});

test('Queue and Finished say what to do while a profile is being edited', async () => {
  const context = vm.createContext({ profileEditing: true, showPage() { assert.fail('The profile editor must stay open'); } });
  vm.runInContext(between(read('src/ui/pages.js'), 'let navigationVersion', "\nfor (const name of ['queue'"), context);
  await assert.rejects(vm.runInContext("navigatePage('queue')", context), { message: 'Save or cancel the profile first.' });
});

test('the main page is called Queue and profiles are audio profiles everywhere', () => {
  const sources = ['src/ui/index.html', 'src/ui/pages.js', 'src/ui/onboarding.js', 'src/ui/list-design.js', 'src/app-menu.js', 'README.md'];
  for (const file of sources) {
    const text = read(file);
    assert.doesNotMatch(text, />Convert<\/button><button id="nav|'&Convert'|\? 'Convert' :|textContent = 'Convert'|\*\*Convert\*\* centers|Convert \/ Activity|(folder|bottom of) (in )?Convert\b/, file);
    assert.doesNotMatch(text, /Create a playback profile/, file);
  }
});
