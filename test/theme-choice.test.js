// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { builtins, designThemes, defaults, validateState, mutateThemes, loadThemes, saveThemes } = require('../src/themes');

const on = (state, design) => mutateThemes(state, { type: 'design', design });
const pick = (state, id) => mutateThemes(state, { type: 'select', id });
const own = { ...builtins[1], version: 1, name: 'Mine' };
async function folder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-theme-choice-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('a theme picked on purpose stays when the design changes, also when it is a design default', () => {
  for (const id of Object.values(designThemes)) for (const design of Object.keys(designThemes)) {
    assert.equal(on(pick(defaults(), id), design).activeId, id, `${id} in ${design}`);
  }
  // Without a choice the design still brings its own colors.
  assert.equal(on(defaults(), 'glass').activeId, 'glass');
});

test('Reset appearance follows the design again', () => {
  const reset = mutateThemes(on(pick(defaults(), 'graphite'), 'classic'), { type: 'reset' });
  assert.deepEqual([reset.design, reset.activeId], ['list', 'clean-light']);
  assert.equal(reset.chosen, undefined);
  assert.equal(on(reset, 'receiver').activeId, 'receiver');
});

test('saving and deleting custom themes leave the choice right', () => {
  const mine = mutateThemes(defaults(), { type: 'save', theme: own });
  assert.equal(mine.chosen, true);
  const gone = mutateThemes(mine, { type: 'delete', id: mine.activeId });
  assert.equal(gone.chosen, undefined);
  assert.equal(on(gone, 'glass').activeId, 'glass');
  // Deleting a theme that is not in use changes nothing about the one that is.
  const other = mutateThemes(pick(mine, 'clean-light'), { type: 'delete', id: mine.activeId });
  assert.equal(other.chosen, true);
  assert.equal(on(other, 'glass').activeId, 'clean-light');
});

test('the choice survives a restart, and files without it load as before', async t => {
  const root = await folder(t), file = path.join(root, 'appearance.json');
  await saveThemes(root, pick(defaults(), 'clean-light'));
  assert.equal(on((await loadThemes(root)).state, 'glass').activeId, 'clean-light');
  const old = { version: 1, design: 'classic', activeId: 'warm-light', custom: [] };
  await fs.writeFile(file, JSON.stringify(old));
  assert.deepEqual(await loadThemes(root), { state: old, warning: '' });
  assert.equal(on(old, 'list').activeId, 'clean-light');
});

test('a bad value in the choice costs nothing else', async t => {
  const root = await folder(t);
  const saved = mutateThemes(defaults(), { type: 'save', theme: own });
  for (const chosen of ['yes', 1, {}, null, false]) {
    await fs.writeFile(path.join(root, 'appearance.json'), JSON.stringify({ ...saved, chosen }));
    const loaded = await loadThemes(root);
    assert.equal(loaded.warning, '');
    assert.deepEqual([loaded.state.activeId, loaded.state.custom, loaded.state.chosen], [saved.activeId, saved.custom, undefined]);
  }
});

test('repairing a damaged file keeps the choice only with the theme it was about', async t => {
  const root = await folder(t), file = path.join(root, 'appearance.json');
  const saved = mutateThemes(defaults(), { type: 'save', theme: own });
  const broken = { ...saved.custom[0], id: 'broken', colors: {} };
  await fs.writeFile(file, JSON.stringify({ ...saved, custom: [...saved.custom, broken] }));
  assert.equal((await loadThemes(root)).state.chosen, true);
  await fs.writeFile(file, JSON.stringify({ ...saved, activeId: 'broken', custom: [broken] }));
  const { state } = await loadThemes(root);
  assert.deepEqual([state.activeId, state.chosen], ['clean-light', undefined]);
  assert.equal(validateState(state).chosen, undefined);
});
