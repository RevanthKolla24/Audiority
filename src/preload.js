// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * preload.js
 * Isolated bridge between the UI and Electron. Exposes named operations instead of unrestricted Node.js access. Guide: request methods; dropped-file paths; backend update subscription.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');
// main.js enables contextIsolation (separate JS worlds), sandbox (restricted renderer),
// and disables nodeIntegration. The bridge grants specific operations, not filesystem access.
// invoke sends a request to ipcMain and returns a Promise; on listens for pushed updates.
// Electron puts the channel's name in front of every error; people should see only the reason.
const invoke = (...args) => ipcRenderer.invoke(...args).catch(error => {
  throw new Error(error.message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''));
});
contextBridge.exposeInMainWorld('audiority', {
  platform: process.platform,
  design: process.argv.find(value => value.startsWith('--audiority-design='))?.split('=')[1] || 'list',
  insetTitle: process.argv.includes('--audiority-inset-title'),
  theme: JSON.parse(decodeURIComponent(process.argv.find(value => value.startsWith('--audiority-theme='))?.split('=')[1] || 'null')),
  getStartupState: () => invoke('get-startup-state'),
  getSetup: () => invoke('get-setup'),
  testSample: (id, position) => invoke('test-sample', id, position),
  cancelSample: () => invoke('cancel-sample'),
  cancelPreview: () => invoke('cancel-preview'),
  forgetOutput: id => invoke('forget-output', id),
  previewProfile: value => invoke('preview-profile', value),
  previewProfileTracks: (value, id) => invoke('preview-profile-tracks', value, id),
  chooseForFile: (id, choice) => invoke('choose-for-file', id, choice),
  retryItem: id => invoke('start', { jobId: id }),
  setTrackReplaceOriginal: (id, index, value) => invoke('set-track-replace-original', id, index, value),
  setTrackCopyOnly: (id, index, value) => invoke('set-track-copy-only', id, index, value),
  profileOperation: action => invoke('profile-operation', action),
  pickFiles: () => invoke('pick-files'),
  pickImportFolder: () => invoke('pick-import-folder'),
  cancelImport: () => invoke('cancel-import'),
  retryInspection: id => invoke('retry-inspection', id),
  getAppearance: () => invoke('get-appearance'),
  getAppSettings: () => invoke('get-app-settings'),
  getUpdateState: () => invoke('get-update-state'),
  checkUpdates: () => invoke('check-updates'),
  installUpdate: () => invoke('install-update'),
  saveAppSettings: value => invoke('save-app-settings', value),
  getStatistics: () => invoke('get-statistics'),
  statisticsOperation: action => invoke('statistics-operation', action),
  getDiagnostics: options => invoke('get-diagnostics', options),
  exportDiagnostics: options => invoke('export-diagnostics', options),
  themeOperation: action => invoke('theme-operation', action),
  updateThemeIcon: dataURL => invoke('update-theme-icon', dataURL),
  addFiles: files => invoke('add-files', files.map(file => webUtils.getPathForFile(file))),
  pickWatchFolder: () => invoke('pick-watch-folder'),
  pickOutput: () => invoke('pick-output'),
  start: () => invoke('start'),
  retryFailed: () => invoke('start', { failedOnly: true }),
  previewBatch: () => invoke('preview-batch'),
  queueOperation: action => invoke('queue-operation', action),
  prioritizeItem: id => invoke('prioritize-item', id),
  cancel: () => invoke('cancel'),
  pause: () => invoke('pause'),
  resume: () => invoke('resume'),
  clear: () => invoke('clear'),
  reveal: id => invoke('reveal', id),
  openCatalogReference: source => invoke('open-catalog-reference', source),
  onUpdate: callback => { ipcRenderer.on('update', (_event, update) => callback(update)); }
});
