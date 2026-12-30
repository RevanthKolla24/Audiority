// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { builtins, designThemes, tokenNames, defaults, validateState, mutateThemes, loadThemes, shownId, drawnTheme, deckAccent, fixColors, parseLook, makeLook, contrast } = require('../src/themes');

const act = (state, type, more) => mutateThemes(state, { type, ...more });
const own = { ...builtins[1], version: 1, name: 'Mine' };
const hard = ['#ffffff', '#000000', '#808080', '#777777', '#ffff00', '#00ffff', '#ff0000', '#0000ff', '#0a5fd1', '#f6f6f4', '#151819'];

test('any accent stays readable as links, rings, rows and button text in every theme', () => {
  for (const theme of builtins) for (const accent of hard) {
    const { colors } = drawnTheme(theme, accent), where = `${accent} on ${theme.id}`;
    for (const back of ['background', 'surface', 'sidebar', 'hover']) assert.ok(contrast(colors.accent, colors[back]) >= 4.5, `${where}: ${back}`);
    assert.ok(contrast(colors.accentText, colors.accent) >= 4.5, `${where}: button text`);
  }
  for (const accent of hard) for (const metal of ['#e9ebec', '#cfd4d6']) assert.ok(contrast(deckAccent(accent), metal) >= 4.5, `${accent} on the Receiver front`);
});

test('the accent is drawn only: the theme itself is never changed, and it stays across themes and designs', () => {
  const before = JSON.stringify(builtins);
  assert.equal(drawnTheme(builtins[0], undefined), builtins[0]);
  assert.equal(drawnTheme(builtins[0], '#0a5fd1').colors.accent, '#0a5fd1', 'a color that can be read is used as it is');
  let state = act(act(defaults(), 'save', { theme: own }), 'accent', { color: '#B23B2E' });
  state = act(act(state, 'design', { design: 'glass' }), 'select', { id: 'paper' });
  assert.equal(state.accent, '#b23b2e');
  assert.equal(state.custom[0].colors.accent, own.colors.accent);
  assert.equal(act(state, 'accent', { color: '' }).accent, undefined);
  assert.throws(() => act(state, 'accent', { color: 'red' }), /color/);
  assert.equal(JSON.stringify(builtins), before);
});

test('following the computer shows one of two themes, and turning it off keeps what is on screen', () => {
  let state = act(defaults(), 'follow', { on: true });
  assert.deepEqual(state.system, { light: 'clean-light', dark: 'graphite' });
  assert.deepEqual([shownId(state, false), shownId(state, true)], ['clean-light', 'graphite']);
  // A dark theme in use becomes the dark one.
  assert.deepEqual(act(act(defaults(), 'select', { id: 'slate' }), 'follow', { on: true }).system, { light: 'clean-light', dark: 'slate' });
  // Picking a theme changes the one for the present setting, so it shows at once.
  state = act(state, 'select', { id: 'midnight', dark: true });
  assert.deepEqual(state.system, { light: 'clean-light', dark: 'midnight' });
  state = act(state, 'slot', { mode: 'light', id: 'paper' });
  state = act(state, 'save', { theme: own, dark: false });
  assert.equal(shownId(state, false), state.custom[0].id);
  state = act(state, 'delete', { id: state.custom[0].id });
  assert.deepEqual(state.system, { light: 'clean-light', dark: 'midnight' });
  // A design switch does not change either theme.
  assert.deepEqual(act(state, 'design', { design: 'receiver' }).system, state.system);
  const off = act(state, 'follow', { on: false, dark: true });
  assert.deepEqual([off.activeId, off.chosen, off.system], ['midnight', true, undefined]);
  assert.throws(() => act(off, 'slot', { mode: 'light', id: 'paper' }));
  assert.throws(() => act(state, 'slot', { mode: 'light', id: 'nothing' }));
});

test('text size and reset', () => {
  let state = act(defaults(), 'textSize', { size: 'large' });
  assert.equal(state.textSize, 'large');
  assert.equal(act(state, 'textSize', { size: 'normal' }).textSize, undefined);
  assert.throws(() => act(state, 'textSize', { size: 'huge' }));
  state = act(act(act(act(state, 'save', { theme: own }), 'design', { design: 'classic' }), 'accent', { color: '#123456' }), 'follow', { on: true });
  const back = act(state, 'reset');
  assert.deepEqual(back, { ...defaults(), custom: state.custom });
});

test('one bad new value in the saved file costs nothing else', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-appearance-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const saved = act(act(act(act(defaults(), 'save', { theme: own }), 'accent', { color: '#123456' }), 'textSize', { size: 'small' }), 'follow', { on: true });
  const write = value => fs.writeFile(path.join(root, 'appearance.json'), JSON.stringify(value));
  await write(saved);
  assert.deepEqual(await loadThemes(root), { state: saved, warning: '' });
  for (const [key, values] of Object.entries({ accent: ['red', 5, null, '#12345', {}], textSize: ['huge', 2, null, 'normal'], system: ['yes', 7, null] })) for (const value of values) {
    await write({ ...saved, [key]: value });
    const { state, warning } = await loadThemes(root), rest = { ...saved }; delete rest[key];
    assert.deepEqual([state, warning], [rest, ''], `${key} = ${JSON.stringify(value)}`);
  }
  await write({ ...saved, system: { light: 'gone', dark: 'slate' } });
  assert.deepEqual((await loadThemes(root)).state.system, { light: 'clean-light', dark: 'slate' });
  // A damaged custom theme takes only itself.
  await write({ ...saved, custom: [...saved.custom, { id: 'broken', colors: {} }] });
  const repaired = (await loadThemes(root)).state;
  assert.deepEqual([repaired.accent, repaired.textSize, repaired.system, repaired.custom], [saved.accent, saved.textSize, saved.system, saved.custom]);
});

test('files from 1.8.0 and from before these choices load as they were', () => {
  for (const old of [{ version: 1, activeId: 'midnight', custom: [] }, { version: 1, design: 'glass', activeId: 'glass', custom: [], chosen: true }]) {
    const state = validateState(old);
    assert.deepEqual(['accent', 'system', 'textSize'].filter(key => key in state), []);
    assert.equal(state.activeId, old.activeId);
  }
});

test('a shared look carries design, colors, accent, text size and spacing, and opens twice without copies', () => {
  let state = act(act(act(act(defaults(), 'save', { theme: own }), 'design', { design: 'classic' }), 'accent', { color: '#b0306a' }), 'textSize', { size: 'large' });
  const look = makeLook(state, state.activeId, true);
  assert.deepEqual(Object.keys(look).sort(), ['accent', 'audiorityLook', 'compact', 'design', 'textSize', 'theme']);
  assert.deepEqual(Object.keys(look.theme).sort(), ['colors', 'mode', 'name', 'version']);
  let opened = act(act(defaults(), 'follow', { on: true }), 'look', { look: JSON.parse(JSON.stringify(look)) });
  assert.deepEqual([opened.design, opened.accent, opened.textSize, opened.system], ['classic', '#b0306a', 'large', undefined]);
  assert.equal(opened.custom.length, 1);
  assert.equal(shownId(opened, false), opened.custom[0].id);
  opened = act(opened, 'look', { look });
  assert.equal(opened.custom.length, 1);
  const plain = act(opened, 'look', { look: makeLook(defaults(), 'clean-light', false) });
  assert.deepEqual([plain.design, plain.activeId, plain.accent, plain.textSize], ['list', 'clean-light', undefined, undefined]);
});

test('a look file with anything unexpected is refused whole', () => {
  const good = makeLook(act(defaults(), 'save', { theme: own }), 'clean-light', false);
  const custom = { version: 1, name: 'x', mode: 'dark', colors: own.colors };
  const state = act(defaults(), 'accent', { color: '#123456' }), before = JSON.stringify(state);
  assert.ok(parseLook(good) && parseLook({ ...good, theme: custom }));
  for (const bad of [null, [], 'look', {}, { ...good, audiorityLook: 2 }, { ...good, design: 'neon' }, { ...good, design: '__proto__' }, { ...good, design: ['list'] },
    { ...good, theme: 'gone' }, { ...good, theme: { ...custom, css: 'x' } }, { ...good, theme: { ...custom, colors: { ...custom.colors, extra: '#000000' } } },
    { ...good, theme: { ...custom, colors: { ...custom.colors, text: 'url(x)' } } }, { ...good, accent: 'url(x)' }, { ...good, textSize: '5' }, { ...good, compact: 'yes' },
    { ...good, outputDirectory: '/Users/someone' }]) {
    assert.throws(() => act(state, 'look', { look: bad }), undefined, JSON.stringify(bad));
  }
  assert.equal(JSON.stringify(state), before);
});

test('one button makes any custom colors readable', () => {
  const pairs = [['text', 'background'], ['text', 'surface'], ['text', 'sidebar'], ['muted', 'background'], ['muted', 'surface'], ['accentText', 'accent'], ['accent', 'background'], ['accent', 'surface'], ['accent', 'hover'], ['warning', 'warningBackground'], ['danger', 'dangerBackground']];
  const flat = color => Object.fromEntries(tokenNames.map(name => [name, color]));
  const split = { ...builtins[0].colors, background: '#000000', surface: '#ffffff', sidebar: '#808080', hover: '#ffffff' };
  for (const colors of [flat('#ffffff'), flat('#000000'), flat('#777777'), split]) {
    const fixed = fixColors(colors);
    for (const [a, b] of pairs) assert.ok(contrast(fixed[a], fixed[b]) >= 4.5, `${a} on ${b}`);
  }
  // Colors that can already be read are not touched.
  for (const theme of [builtins[2], builtins[3]]) assert.deepEqual(fixColors(theme.colors), theme.colors);
  assert.equal(Object.keys(designThemes).length, 4);
});
