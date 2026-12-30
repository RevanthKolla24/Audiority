// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * themes.js
 * Background palettes and safe custom-theme validation used by main.js. Guide: tokens/presets; validation; mutations; persistence; readability contrast. Imports are colors, not executable CSS.
 */
const crypto = require('node:crypto');
const { loadState, saveState } = require('./app-state');

const tokenNames = ['background', 'surface', 'sidebar', 'text', 'muted', 'accent', 'accentText', 'border', 'hover', 'warning', 'warningBackground', 'danger', 'dangerBackground'];
const palette = values => Object.fromEntries(tokenNames.map((name, i) => [name, values[i]]));
// Warm Light's warning amber is also the one for the other light themes made from it, and is read on striped rows.
const builtins = [
  { id: 'warm-light', name: 'Warm Light', mode: 'light', colors: palette(['#f6f6f4','#ffffff','#edede8','#24272b','#727671','#365f52','#ffffff','#deded8','#edf0e9','#87602d','#faf5e9','#a44537','#faeae4']) },
  { id: 'graphite', name: 'Graphite Dark', mode: 'dark', colors: palette(['#191c1e','#232729','#151819','#ecefeb','#a6afa7','#99c6b2','#152b20','#424947','#303a35','#e8bf7e','#392e20','#ffb1a5','#402722']) },
  { id: 'midnight', name: 'Midnight', mode: 'dark', colors: palette(['#151c2b','#202b3e','#101724','#e9eef8','#a4b5cf','#9dbcf0','#152039','#3d4f6b','#2c3c56','#edc389','#3d3123','#ffb3b3','#412b35']) },
  { id: 'high-contrast', name: 'High Contrast', mode: 'dark', colors: palette(['#000000','#101010','#000000','#ffffff','#dddddd','#ffff66','#000000','#999999','#303030','#ffdd88','#221800','#ffbbaa','#221000']) }
];
// Each design has its own default colors. Switching design swaps only these two.
const designThemes = { list: 'clean-light', classic: 'warm-light', receiver: 'receiver', glass: 'glass' };
const extras = [
  ['clean-light', 'Clean Light', 'light', '#ffffff', '#ffffff', '#eceef1', '#1d1d1f', '#55565c', '#0a5fd1'],
  ['paper', 'Paper', 'light', '#f4f6f8', '#ffffff', '#e8edf1', '#24313a', '#53616c', '#31546b'],
  ['sandstone', 'Sandstone', 'light', '#f8f3eb', '#fffaf4', '#eee5d8', '#352d25', '#685a4d', '#765238'],
  ['ocean-light', 'Ocean Light', 'light', '#edf5fa', '#ffffff', '#deedf5', '#183344', '#486475', '#205a78'],
  ['rose-light', 'Rose Light', 'light', '#faf2f4', '#ffffff', '#f0e3e7', '#3b2830', '#725761', '#82445a'],
  ['oled-black', 'OLED Black', 'dark', '#000000', '#101010', '#060606', '#f1f1f1', '#b0b0b0', '#b6c9df'],
  ['forest-dark', 'Forest Dark', 'dark', '#121e19', '#1c2c23', '#101b15', '#e5f0e8', '#acbfb0', '#a1d4af'],
  ['slate', 'Slate', 'dark', '#20252c', '#2a323c', '#191e25', '#edf1f7', '#b2bfce', '#aac9ed'],
  ['plum-dark', 'Plum Dark', 'dark', '#251d2b', '#32273a', '#1d1723', '#f3eafa', '#c1adc9', '#dbb2ed']
];
builtins[0].colors.muted = '#62665f';
for (const [id, name, mode, background, surface, sidebar, text, muted, accent] of extras) {
  const base = builtins.find(t => t.id === (mode === 'light' ? 'warm-light' : 'graphite'));
  builtins.push({ id, name, mode, colors: { ...base.colors, background, surface, sidebar, text, muted, accent, accentText: mode === 'light' ? '#ffffff' : '#182019', border: mode === 'light' ? '#c4c7ca' : '#52605d', hover: sidebar } });
}
Object.assign(builtins.find(theme => theme.id === 'clean-light').colors, { border: '#d4d6db', hover: '#e3e5ea', warning: '#916630' });
builtins.push(
  { id: 'receiver', name: 'Receiver', mode: 'dark', colors: palette(['#202528','#191d1e','#2b3134','#eef1f1','#a9b2b4','#a6f0dc','#0d1715','#3b4245','#2d3437','#e8bf7e','#392e20','#ffb1a5','#402722']) },
  { id: 'glass', name: 'Glass', mode: 'light', colors: palette(['#f1f8fa','#ffffff','#e3eff3','#14252b','#3a4f59','#14252b','#ffffff','#b9c8cd','#e6eff2','#7a4e12','#fbf0dc','#9c3326','#fae4de']) }
);
// The divider color is too faint for the edge of a text field, which needs 3:1. Each built-in theme gets a second,
// stronger edge: its divider color moved toward its text color. Custom themes keep the border color they were given.
const mix = (a, b, amount) => `#${[1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - amount) + parseInt(b.slice(i, i + 2), 16) * amount).toString(16).padStart(2, '0')).join('')}`;
for (const theme of builtins) {
  const { border, text, surface, background, sidebar } = theme.colors;
  theme.field = border;
  for (let step = 1; step <= 40 && Math.min(...[surface, background, sidebar].map(color => contrast(theme.field, color))) < 3.35; step++) theme.field = mix(border, text, step / 40);
}
// Validate theme: receives value. Returns checked data or throws; do not trust saved/input JSON blindly.
function validateTheme(value) {
  if (!value || value.version !== 1 || typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 80 || !['light','dark'].includes(value.mode)) throw new Error('Invalid theme: use version 1, a name (1–80 characters), and light/dark mode.');
  const colors = {};
  for (const key of tokenNames) {
    if (typeof value.colors?.[key] !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.colors[key])) throw new Error(`Invalid theme color: ${key}. Use #RRGGBB colors only.`);
    colors[key] = value.colors[key].toLowerCase();
  }
  return { version: 1, name: value.name.trim(), mode: value.mode, colors };
}
const defaults = () => ({ version: 1, design: 'list', activeId: designThemes.list, custom: [] });
const textSizes = { small: 0.9, normal: 1, large: 1.15 };
const isColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const modes = ['light', 'dark'], fallback = { light: designThemes.list, dark: 'graphite' };
// The theme on screen: the picked one, or while following the computer, the one for its light or dark setting.
const shownId = (state, dark) => state.system ? state.system[dark ? 'dark' : 'light'] : state.activeId;
// The first of these shades, from `color` toward black or white, that is readable as text on all of `behind`.
// `edges` are backgrounds where the color only draws a ring or a bar, which needs 3:1.
function readableOn(color, behind, edges = []) {
  const worst = shade => Math.min(...behind.map(back => contrast(shade, back)));
  const passes = shade => worst(shade) >= 4.5 && edges.every(back => contrast(shade, back) >= 3);
  const [first, second] = worst('#ffffff') > worst('#000000') ? ['#ffffff', '#000000'] : ['#000000', '#ffffff'];
  for (const end of [first, second]) for (let step = 0; step <= 40; step++) { const shade = mix(color, end, step / 40); if (passes(shade)) return shade; }
  return first;
}
const textOn = color => contrast(color, '#ffffff') >= contrast(color, '#000000') ? '#ffffff' : '#000000';
// The accent is kept apart from the theme. Only what is drawn changes, so a saved theme is never rewritten.
// A color too faint for the theme's backgrounds is shaded until links, rings and the selected row can be read.
function drawnTheme(theme, accent) {
  if (!accent) return theme;
  const { background, surface, sidebar, hover, text } = theme.colors;
  // Glass lifts its selected row toward the text color in dark themes.
  const shade = readableOn(accent.toLowerCase(), [background, surface, sidebar, hover], theme.mode === 'dark' ? [mix(surface, text, 0.24)] : []);
  return { ...theme, colors: { ...theme.colors, accent: shade, accentText: textOn(shade) } };
}
// Receiver's metal front panel is light in every theme, so its buttons need their own shade.
const deckAccent = accent => accent ? readableOn(accent.toLowerCase(), ['#e9ebec', '#cfd4d6']) : '';
// The one-button fix in the color editor. Text colors move toward black or white until they can be read. When the
// backgrounds behind a color are too far apart for any shade, they are made the same as the main background.
function fixColors(input) {
  const colors = { ...validateTheme({ version: 1, name: 'x', mode: 'light', colors: input }).colors };
  const passes = (color, behind) => behind.every(name => contrast(color, colors[name]) >= 4.5);
  const fix = (name, behind) => {
    if (passes(colors[name], behind)) return;
    let shade = readableOn(colors[name], behind.map(key => colors[key]));
    if (!passes(shade, behind)) {
      for (const key of behind.slice(1)) colors[key] = colors[behind[0]];
      shade = readableOn(colors[name], [colors[behind[0]]]);
    }
    colors[name] = shade;
  };
  fix('text', ['background', 'surface', 'sidebar']);
  fix('muted', ['background', 'surface']);
  fix('accent', ['background', 'surface', 'hover']);
  fix('accentText', ['accent']);
  fix('warning', ['warningBackground']);
  fix('danger', ['dangerBackground']);
  return colors;
}
// Validate state: receives value. Returns checked data or throws; do not trust saved/input JSON blindly.
function validateState(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.custom)) throw new Error('Invalid appearance settings.');
  const ids = new Set(builtins.map(t => t.id));
  const custom = value.custom.map(t => {
    if (typeof t.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(t.id) || ids.has(t.id)) throw new Error('Invalid theme ID.');
    ids.add(t.id); return { ...validateTheme(t), id: t.id };
  });
  if (!ids.has(value.activeId)) throw new Error('Active theme not found.');
  if (value.design !== undefined && !Object.hasOwn(designThemes, value.design)) throw new Error('Unknown design.');
  // Files saved before there was a choice start in the new design with its colors.
  const activeId = value.design === undefined && value.activeId === designThemes.classic ? designThemes.list : value.activeId;
  // `chosen` marks colors picked on purpose, which a design switch keeps. Anything but true means they were not.
  // Each later choice is optional and checked by itself, so one bad value costs nothing else.
  const slot = mode => ids.has(value.system[mode]) ? value.system[mode] : fallback[mode];
  return { version: 1, design: value.design ?? 'list', activeId, custom, ...(value.chosen === true && { chosen: true }),
    ...(isColor(value.accent) && { accent: value.accent.toLowerCase() }),
    ...(value.system && typeof value.system === 'object' && { system: { light: slot('light'), dark: slot('dark') } }),
    ...(['small', 'large'].includes(value.textSize) && { textSize: value.textSize }) };
}
function mutateThemes(state, action) {
  const next = structuredClone(validateState(state));
  // While following the computer, a picked theme is the one for its present setting.
  const pick = id => { if (next.system) next.system[action.dark ? 'dark' : 'light'] = id; else { next.activeId = id; next.chosen = true; } };
  const find = id => [...builtins, ...next.custom].find(theme => theme.id === id);
  if (action.type === 'select') { if (!find(action.id)) throw new Error('Theme not found.'); pick(action.id); }
  else if (action.type === 'reset') return { ...defaults(), custom: next.custom };
  else if (action.type === 'design') {
    if (!Object.hasOwn(designThemes, action.design)) throw new Error('Unknown design.');
    if (!next.chosen && next.activeId === designThemes[next.design]) next.activeId = designThemes[action.design];
    next.design = action.design;
  }
  else if (action.type === 'accent') {
    if (action.color === '') delete next.accent;
    else if (isColor(action.color)) next.accent = action.color;
    else throw new Error('Use a #RRGGBB color.');
  }
  else if (action.type === 'textSize') {
    if (!Object.hasOwn(textSizes, action.size)) throw new Error('Unknown text size.');
    if (action.size === 'normal') delete next.textSize; else next.textSize = action.size;
  }
  else if (action.type === 'follow') {
    if (action.on && !next.system) {
      const current = find(next.activeId);
      next.system = Object.fromEntries(modes.map(mode => [mode, current.mode === mode ? current.id : [designThemes[next.design]].find(id => find(id).mode === mode) || fallback[mode]]));
    } else if (!action.on && next.system) {
      // What is on screen stays.
      next.activeId = shownId(next, action.dark); next.chosen = true; delete next.system;
    }
  }
  else if (action.type === 'slot') {
    if (!next.system || !modes.includes(action.mode) || !find(action.id)) throw new Error('Theme not found.');
    next.system[action.mode] = action.id;
  }
  else if (action.type === 'save') {
    const theme = { ...validateTheme(action.theme), id: action.id || crypto.randomUUID() };
    if (action.id) {
      const i = next.custom.findIndex(t => t.id === action.id);
      if (i < 0) throw new Error('Only custom themes can be edited.');
      next.custom[i] = theme;
    } else next.custom.push(theme);
    pick(theme.id);
  } else if (action.type === 'delete') {
    if (!next.custom.some(t => t.id === action.id)) throw new Error('Only custom themes can be deleted.');
    next.custom = next.custom.filter(t => t.id !== action.id);
    if (next.activeId === action.id) { next.activeId = designThemes[next.design]; delete next.chosen; }
    for (const mode of modes) if (next.system?.[mode] === action.id) next.system[mode] = fallback[mode];
  } else if (action.type === 'look') {
    const look = parseLook(action.look);
    let id = look.theme;
    if (typeof id !== 'string') {
      // Opening the same look twice does not add the same theme twice.
      const same = theme => JSON.stringify(validateTheme({ ...theme, version: 1 })) === JSON.stringify(look.theme);
      id = next.custom.find(same)?.id || crypto.randomUUID();
      if (!next.custom.some(theme => theme.id === id)) next.custom.push({ ...look.theme, id });
    }
    next.design = look.design; next.activeId = id; next.chosen = true; delete next.system;
    delete next.accent; if (look.accent) next.accent = look.accent;
    delete next.textSize; if (look.textSize !== 'normal') next.textSize = look.textSize;
  } else throw new Error('Unknown theme operation.');
  return validateState(next);
}
// A shared look is design, theme, accent, text size and spacing: names and colors from fixed lists, nothing about the
// computer or the person. It comes from someone else, so anything unexpected refuses the whole file.
function parseLook(value) {
  const only = (object, keys) => object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(key => keys.includes(key));
  const wrong = what => { throw new Error(`This look file cannot be used: ${what}.`); };
  if (!only(value, ['audiorityLook', 'design', 'theme', 'accent', 'textSize', 'compact']) || value.audiorityLook !== 1) wrong('it is not a look from this version');
  if (typeof value.design !== 'string' || !Object.hasOwn(designThemes, value.design)) wrong('unknown design');
  if (value.accent !== undefined && !isColor(value.accent)) wrong('the accent color is not a color');
  if (value.textSize !== undefined && !Object.hasOwn(textSizes, value.textSize)) wrong('unknown text size');
  if (typeof value.compact !== 'boolean') wrong('unknown spacing');
  let theme = value.theme;
  if (typeof theme === 'string') { if (!builtins.some(t => t.id === theme)) wrong('unknown theme'); }
  else {
    if (!only(theme, ['version', 'name', 'mode', 'colors']) || !only(theme.colors, tokenNames)) wrong('the theme has unknown parts');
    theme = validateTheme(theme);
  }
  return { design: value.design, theme, accent: value.accent?.toLowerCase(), textSize: value.textSize || 'normal', compact: value.compact };
}
function makeLook(state, id, compact) {
  const theme = [...builtins, ...state.custom].find(t => t.id === id);
  if (!theme) throw new Error('Theme not found.');
  return { audiorityLook: 1, design: state.design, theme: builtins.includes(theme) ? theme.id : validateTheme({ ...theme, version: 1 }),
    ...(state.accent && { accent: state.accent }), textSize: state.textSize || 'normal', compact: !!compact };
}
// Keep the design and every readable theme. Themes are colors only, so a damaged one is simply left out.
function repairThemes(value) {
  if (value?.version !== 1) return undefined;
  const state = defaults();
  if (Object.hasOwn(designThemes, value.design)) Object.assign(state, { design: value.design, activeId: designThemes[value.design] });
  const saved = Array.isArray(value.custom) ? value.custom : [];
  for (const theme of saved) try { state.custom = validateState({ ...state, custom: [...state.custom, theme] }).custom; } catch { /* Left out. */ }
  try { validateState({ ...state, activeId: value.activeId }); state.activeId = value.activeId; if (value.chosen === true) state.chosen = true; } catch { /* The design's own colors are used. */ }
  Object.assign(state, validateState({ ...state, accent: value.accent, system: value.system, textSize: value.textSize }));
  const lost = saved.length - state.custom.length;
  return { state, note: lost ? `${lost === 1 ? '1 custom theme was' : `${lost} custom themes were`} left out.` : 'The design or colors may have gone back to their defaults.' };
}
// Load themes: receives directory. Returns loaded state plus recovery/default information.
const loadThemes = directory => loadState(directory, 'appearance.json', defaults, validateState, { label: 'appearance', repair: repairThemes });
// Save themes: receives directory, state. Completes after validated data has been written; failures reject the Promise.
const saveThemes = (directory, state) => saveState(directory, 'appearance.json', state, validateState);
function contrast(a, b) {
  const luminance = hex => {
    const rgb = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  };
  const x = luminance(a), y = luminance(b); return (Math.max(x,y) + 0.05) / (Math.min(x,y) + 0.05);
}
module.exports = { builtins, designThemes, tokenNames, textSizes, defaults, validateTheme, validateState, mutateThemes, loadThemes, saveThemes, contrast, shownId, drawnTheme, deckAccent, fixColors, parseLook, makeLook };