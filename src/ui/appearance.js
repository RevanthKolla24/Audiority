// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * ui/appearance.js
 * Renderer-side theme editor using the DOM and preload bridge, not direct filesystem access. Guide: palette application; preview/contrast; editor; asynchronous persistence; events.
 */
let appearanceData, themeEditingId = null, themePending = false;
let iconFrame = null, paintedIconColors = '';
// Canvas stays off-screen. Batch rapid color-picker previews into one paint per frame.
function scheduleThemeIcon(theme) {
  if (api.platform === 'win32') return;
  if (iconFrame !== null) cancelAnimationFrame(iconFrame);
  iconFrame = requestAnimationFrame(() => {
    iconFrame = null;
    const background = theme.colors.accent, foreground = theme.colors.accentText;
    const key = `${background}:${foreground}`;
    if (key === paintedIconColors) return;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.fillStyle = background;
    context.beginPath(); context.roundRect(8, 8, 240, 240, 56); context.fill();
    context.font = 'bold italic 190px Georgia, "Times New Roman", serif';
    context.fillStyle = foreground; context.textAlign = 'left'; context.textBaseline = 'alphabetic';
    const metrics = context.measureText('a');
    // Center the visible ink, rather than the font's invisible advance/baseline box.
    const x = 128 + (metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2;
    const y = 128 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    context.fillText('a', x, y);
    api.updateThemeIcon(canvas.toDataURL('image/png')).then(() => { paintedIconColors = key; }).catch(error => {
      $('theme-error').textContent = `Theme applied, but the app icon could not update: ${error.message}`;
    });
  });
}
const allThemes = () => [...appearanceData.builtins, ...appearanceData.state.custom];
// The theme in use, without the accent color.
const activeTheme = () => allThemes().find(t => t.id === appearanceData.shown.id);
// Apply theme: receives theme. Updates state or visible controls; callers use the side effect.
function applyTheme(theme) {
  for (const [name, color] of Object.entries(theme.colors)) document.documentElement.style.setProperty(`--theme-${name}`, color);
  // Built-in themes have a stronger edge for text fields. Without one, fields use the border color.
  if (theme.field) document.documentElement.style.setProperty('--theme-field', theme.field);
  else document.documentElement.style.removeProperty('--theme-field');
  document.documentElement.style.colorScheme = theme.mode;
  document.documentElement.dataset.theme = theme.id || 'preview';
  document.documentElement.dataset.mode = theme.mode;
  scheduleThemeIcon(theme);
}
// What sits beside the theme. An unset choice leaves nothing on the page.
function applyChoices() {
  const style = document.documentElement.style;
  const set = (name, value) => value ? style.setProperty(name, value) : style.removeProperty(name);
  set('--text-size', { small: '0.9', large: '1.15' }[appearanceData.state.textSize]);
  document.documentElement.dataset.textSize = appearanceData.state.textSize || 'normal';
  set('--theme-deckAccent', appearanceData.deckAccent);
}
function themeOptions(select, value) {
  const groups = [['Light', appearanceData.builtins.filter(t => t.mode === 'light')], ['Dark', appearanceData.builtins.filter(t => t.mode === 'dark')], ['Your themes', appearanceData.state.custom]];
  select.replaceChildren(...groups.filter(([, themes]) => themes.length).map(([label, themes]) => {
    const group = element('optgroup'); group.label = label;
    group.append(...themes.map(theme => new Option(theme.name, theme.id)));
    return group;
  }));
  select.value = value;
}
function showChoices() {
  const { state, shown } = appearanceData;
  themeOptions($('theme-select'), shown.id);
  $('theme-follow').checked = !!state.system; $('follow-themes').hidden = !state.system;
  if (state.system) { themeOptions($('theme-light'), state.system.light); themeOptions($('theme-dark'), state.system.dark); }
  let other = !!state.accent;
  for (const button of $('accent-choice').querySelectorAll('button')) {
    const chosen = button.dataset.accent === (state.accent || '');
    button.setAttribute('aria-pressed', String(chosen));
    if (chosen) other = false;
  }
  $('accent-other').value = state.accent || activeTheme().colors.accent;
  $('accent-other').closest('label').classList.toggle('chosen', other);
  $('accent-note').hidden = !state.accent || shown.colors.accent === state.accent;
  $('accent-note').textContent = 'Shown a little differently on this theme, so it stays readable.';
  for (const button of $('text-size').children) button.setAttribute('aria-pressed', String(button.dataset.size === (state.textSize || 'normal')));
  $('pref-compact').checked = appearanceData.compact; $('pref-reducedMotion').checked = appearanceData.reducedMotion;
  // The settings form saves every setting together, so it must hold what was just saved here.
  if (typeof preferencesData !== 'undefined' && preferencesData) {
    Object.assign(preferencesData.preferences, { compact: appearanceData.compact, reducedMotion: appearanceData.reducedMotion });
    applyPreferences(preferencesData.preferences);
  }
}
// Refresh themes: receives no explicit arguments (uses current state). Updates state or visible controls; callers use the side effect.
function refreshThemes() {
  applyChoices();
  applyTheme(appearanceData.shown);
  showChoices();
  if (typeof applyDesign === 'function') applyDesign(appearanceData.state.design);
}
function themeDraft() {
  return { version: 1, name: $('theme-name').value, mode: $('theme-mode').value, colors: Object.fromEntries([...$('theme-colors').querySelectorAll('input')].map(input => [input.dataset.token, input.value])) };
}
// Plain names for the thirteen colors, in the order they are saved.
const colorNames = { background: 'Window background', surface: 'Panels', sidebar: 'Sidebar', text: 'Main text', muted: 'Quiet text', accent: 'Buttons and highlights', accentText: 'Button text', border: 'Lines', hover: 'Pointed-at item', warning: 'Warning text', warningBackground: 'Warning background', danger: 'Error text', dangerBackground: 'Error background' };
function contrastRatio(a,b) {
  const lum = hex => {
    const rgb = hex.slice(1).match(/../g).map(v => parseInt(v,16)/255).map(v => v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
  };
  const x = lum(a), y = lum(b); return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
function previewTheme() {
  const theme = themeDraft(); applyTheme(theme);
  const pairs = [['text','background'],['text','surface'],['text','sidebar'],['muted','background'],['muted','surface'],['accentText','accent'],['accent','background'],['accent','surface'],['accent','hover'],['warning','warningBackground'],['danger','dangerBackground']];
  const low = pairs.filter(([a,b]) => contrastRatio(theme.colors[a],theme.colors[b]) < 4.5).map(([a,b]) => `${colorNames[a]} on ${colorNames[b].toLowerCase()}`);
  const accent = appearanceData.state.accent ? ' Your accent color is used instead of “Buttons and highlights” while it is chosen.' : '';
  $('theme-contrast').textContent = (low.length ? `Hard to read: ${low.join(', ')}.` : 'All text is easy to read.') + accent;
  $('theme-fix').hidden = !low.length;
}
let editedAccent = '';
function editTheme() {
  const theme = activeTheme(), own = appearanceData.state.custom.some(t => t.id === theme.id);
  themeEditingId = own ? theme.id : null; editedAccent = theme.colors.accent;
  $('theme-form').hidden = false; $('theme-name').value = own ? theme.name : `${theme.name.slice(0,70)} copy`;
  $('theme-mode').value = theme.mode; $('theme-colors').replaceChildren();
  $('theme-delete').hidden = !own;
  for (const token of appearanceData.tokenNames) {
    const label = element('label', '', colorNames[token]);
    const input = element('input'); input.type = 'color'; input.value = theme.colors[token]; input.dataset.token = token; label.append(input); $('theme-colors').append(label);
  }
  previewTheme();
  $('theme-name').focus();
}
function discardTheme() { $('theme-form').hidden = true; if (appearanceData) applyTheme(appearanceData.shown); }
async function changeTheme(action) {
  if (themePending) return;
  themePending = true; $('theme-error').textContent = '';
  const controls = [...$('appearance-panel').querySelectorAll('button,input,select'), ...$('pick-look').querySelectorAll('button')];
  const focused = document.activeElement;
  controls.forEach(control => { control.disabled = true; });
  const shown = appearanceData && JSON.stringify(activeTheme());
  try {
    appearanceData = await api.themeOperation(action);
    // Exporting or cancelling a file changes nothing, so a theme still being edited stays.
    if (action.type === 'save' || JSON.stringify(activeTheme()) !== shown) discardTheme();
    refreshThemes();
    if (!$('theme-form').hidden) previewTheme();
  } catch (error) {
    $('theme-error').textContent = error.message;
    if (appearanceData) showChoices();
  }
  finally {
    themePending = false; controls.forEach(control => { control.disabled = false; });
    // Disabling a control drops the keyboard's place; give it back.
    if (document.activeElement === document.body && focused?.isConnected) focused.focus();
  }
}
$('theme-select').addEventListener('change', () => changeTheme({ type: 'select', id: $('theme-select').value }));
for (const mode of ['light', 'dark']) $(`theme-${mode}`).addEventListener('change', () => changeTheme({ type: 'slot', mode, id: $(`theme-${mode}`).value }));
$('theme-follow').addEventListener('change', () => changeTheme({ type: 'follow', on: $('theme-follow').checked }));
for (const button of $('accent-choice').querySelectorAll('button')) {
  if (button.dataset.accent) button.style.backgroundColor = button.dataset.accent;
  button.addEventListener('click', () => changeTheme({ type: 'accent', color: button.dataset.accent }));
}
$('accent-other').addEventListener('change', () => changeTheme({ type: 'accent', color: $('accent-other').value }));
for (const button of $('text-size').children) button.addEventListener('click', () => changeTheme({ type: 'textSize', size: button.dataset.size }));
for (const key of ['compact', 'reducedMotion']) $(`pref-${key}`).addEventListener('change', () => changeTheme({ type: 'preferences', [key]: $(`pref-${key}`).checked }));
$('theme-edit').addEventListener('click', editTheme);
$('theme-delete').addEventListener('click', () => { if (window.confirm(`Delete your theme “${activeTheme().name}”?`)) changeTheme({ type: 'delete', id: activeTheme().id }); });
$('look-share').addEventListener('click', () => changeTheme({ type: 'share' }));
$('look-open').addEventListener('click', () => changeTheme({ type: 'open' }));
$('theme-reset').addEventListener('click', () => { if (window.confirm('Put the design, colors, text size and spacing back to how they were at first? Your own themes are kept.')) changeTheme({ type: 'reset' }); });
$('theme-discard').addEventListener('click', discardTheme);
$('theme-fix').addEventListener('click', () => safe(async () => {
  const { colors } = await api.themeOperation({ type: 'readable', colors: themeDraft().colors });
  for (const input of $('theme-colors').querySelectorAll('input')) input.value = colors[input.dataset.token];
  previewTheme();
}));
$('theme-form').addEventListener('input', previewTheme);
$('theme-form').addEventListener('submit', async event => {
  event.preventDefault();
  const theme = themeDraft();
  // A new button color picked here is the latest choice, so it must not stay hidden behind the accent color.
  if (appearanceData.state.accent && theme.colors.accent !== editedAccent) await changeTheme({ type: 'accent', color: '' });
  await changeTheme({ type: 'save', id: themeEditingId, theme });
});
// The optional first step at a true first start. Skipping it changes nothing.
for (const button of $('pick-look').querySelectorAll('[data-pick]')) button.addEventListener('click', async () => { await changeTheme({ type: 'design', design: button.dataset.pick }); $('pick-look').hidden = true; });
$('pick-look-skip').addEventListener('click', () => { $('pick-look').hidden = true; });
api.onUpdate(update => {
  if (update.type !== 'appearance-changed') return;
  appearanceData = update.appearance; refreshThemes();
  if (!$('theme-form').hidden) previewTheme();
});
safe(async () => {
  appearanceData = await api.getAppearance(); refreshThemes();
  $('pick-look').hidden = !appearanceData.firstRun;
  if (appearanceData.warning) $('theme-error').textContent = appearanceData.warning;
});
