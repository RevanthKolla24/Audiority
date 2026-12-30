// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Read only explicit values from the isolated preload bridge, before first paint.
document.documentElement.dataset.platform = window.audiority.platform;
document.documentElement.dataset.design = window.audiority.design;
// New, Receiver and Glass share one layout; Classic has its own.
document.documentElement.dataset.layout = window.audiority.design === 'classic' ? 'classic' : 'list';
if (window.audiority.insetTitle) document.documentElement.dataset.insetTitle = '';
// The colors in use, so the first frame is already right. appearance.js takes over once it has loaded.
const startTheme = window.audiority.theme;
if (startTheme) {
  for (const [name, color] of Object.entries(startTheme.colors)) document.documentElement.style.setProperty(`--theme-${name}`, color);
  if (startTheme.field) document.documentElement.style.setProperty('--theme-field', startTheme.field);
  if (startTheme.textSize) document.documentElement.dataset.textSize = startTheme.textSize;
  if (startTheme.textSize) document.documentElement.style.setProperty('--text-size', { small: '0.9', large: '1.15' }[startTheme.textSize]);
  if (startTheme.deckAccent) document.documentElement.style.setProperty('--theme-deckAccent', startTheme.deckAccent);
  document.documentElement.style.colorScheme = startTheme.mode;
  document.documentElement.dataset.theme = startTheme.id;
  document.documentElement.dataset.mode = startTheme.mode;
}
