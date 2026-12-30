// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * profile-library.js
 * Manages named profiles for main.js. Guide: name/ID validation; edit/switch/delete actions; atomic saving; backup recovery and legacy migration.
 */
const crypto = require('node:crypto');
const { validateSettings } = require('./profiles');
const { loadSettings } = require('./settings');
const { loadState, saveState } = require('./app-state');
const emptyLibrary = () => ({ version: 2, activeId: null, profiles: [] });
// Validate name: receives name. Returns checked data or throws; do not trust saved/input JSON blindly.
function validateName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new Error('Use a profile name of 1–100 characters.');
  return name.trim();
}
// Validate library: receives value. Returns checked data or throws; do not trust saved/input JSON blindly.
function validateLibrary(value) {
  if (!value || value.version !== 2 || !Array.isArray(value.profiles)) throw new Error('Invalid profile library.');
  const ids = new Set();
  const profiles = value.profiles.map(p => {
    if (!p || typeof p.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(p.id) || ids.has(p.id)) throw new Error('Invalid profile ID.');
    ids.add(p.id);
    return { id: p.id, name: validateName(p.name), settings: validateSettings(p.settings) };
  });
  if ((value.activeId !== null && !ids.has(value.activeId)) || (profiles.length && value.activeId === null)) throw new Error('Invalid active profile.');
  return { version: 2, activeId: value.activeId, profiles };
}
function mutateLibrary(library, action) {
  const next = structuredClone(validateLibrary(library));
  const find = id => { const p = next.profiles.find(p => p.id === id); if (!p) throw new Error('Profile not found.'); return p; };
  // Two profiles with one name look identical in the menu. Older libraries may already hold some; those still load.
  const freeName = (value, id) => {
    const name = validateName(value), same = other => other.toLowerCase() === name.toLowerCase();
    if (next.profiles.some(p => p.id !== id && same(p.name)) && !(id && same(find(id).name))) throw new Error(`You already have a profile called “${name}”. Choose another name.`);
    return name;
  };
  const copyName = name => {
    const base = `${name.slice(0, 90)} copy`; let result = base;
    for (let n = 2; next.profiles.some(p => p.name.toLowerCase() === result.toLowerCase()); n++) result = `${base} ${n}`;
    return result;
  };
  if (action.type === 'save') {
    const p = { id: action.id || crypto.randomUUID(), name: freeName(action.name, action.id), settings: validateSettings(action.settings) };
    if (action.id) Object.assign(find(action.id), p); else next.profiles.push(p);
    next.activeId = p.id;
  } else if (action.type === 'switch') { find(action.id); next.activeId = action.id; }
  else if (action.type === 'rename') find(action.id).name = freeName(action.name, action.id);
  else if (action.type === 'duplicate') {
    const p = { ...structuredClone(find(action.id)), id: crypto.randomUUID() };
    p.name = freeName(action.name || copyName(p.name));
    next.profiles.push(p); next.activeId = p.id;
  } else if (action.type === 'delete') {
    find(action.id); next.profiles = next.profiles.filter(p => p.id !== action.id);
    if (next.activeId === action.id) next.activeId = next.profiles[0]?.id || null;
  } else throw new Error('Unknown profile operation.');
  return validateLibrary(next);
}
const file = 'playback-profiles.json', backup = '.backup';
// Save library: receives directory, library. Completes after validated data has been written; failures reject the Promise.
async function saveLibrary(directory, library) {
  return saveState(directory, file, library, validateLibrary, { backup });
}
// Keep every readable profile. A damaged one comes back from the last good copy when it is there.
function repairLibrary(value, saved) {
  if (value?.version !== 2 || !Array.isArray(value.profiles)) return undefined;
  const readable = profile => { try { return validateLibrary({ version: 2, activeId: profile.id, profiles: [profile] }).profiles[0]; } catch { return undefined; } };
  const profiles = [], restored = [], lost = [];
  for (const profile of value.profiles) {
    const earlier = !readable(profile) && Array.isArray(saved?.profiles) && saved.profiles.find(other => other?.id && other.id === profile?.id);
    const kept = readable(profile) || readable(earlier || undefined);
    const name = typeof profile?.name === 'string' && profile.name.trim() ? `“${profile.name.trim().slice(0, 100)}”` : 'an unnamed profile';
    if (!kept || profiles.some(other => other.id === kept.id)) lost.push(name);
    else { profiles.push(kept); if (earlier) restored.push(name); }
  }
  if (!profiles.length) return undefined;
  const activeId = profiles.some(profile => profile.id === value.activeId) ? value.activeId : profiles[0].id;
  return { state: { version: 2, activeId, profiles }, note: [
    restored.length ? `Restored from the last good copy: ${restored.join(', ')}.` : '',
    lost.length ? `Left out: ${lost.join(', ')}.` : '', 'Check which profile is active before converting.'
  ].filter(Boolean).join(' ') };
}
// Load library: receives directory. Returns loaded state plus recovery/default information.
async function loadLibrary(directory) {
  const loaded = await loadState(directory, file, emptyLibrary, validateLibrary, { label: 'playback profiles', repair: repairLibrary, backup });
  if (!loaded.missing) return { library: loaded.state, warning: loaded.warning };
  const legacy = await loadSettings(directory);
  if (!legacy.settings) return { library: emptyLibrary(), warning: legacy.warning };
  const library = mutateLibrary(emptyLibrary(), { type: 'save', name: 'My playback setup', settings: legacy.settings });
  try {
    await saveLibrary(directory, library);
    return { library, warning: '' };
  } catch (error) {
    return { library, warning: `Legacy settings migrated, but could not be saved to disk: ${error.message}` };
  }
}
module.exports = { emptyLibrary, validateLibrary, validateName, mutateLibrary, loadLibrary, saveLibrary };