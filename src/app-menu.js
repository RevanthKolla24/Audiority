// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Native menu; commands reuse the window's own buttons and their busy-state guards.
function appMenu(sendCommand, platform = process.platform) {
  const mac = platform === 'darwin', separator = { type: 'separator' };
  const command = (label, keys, action) => ({ label: mac ? label.replace('&', '') : label, accelerator: `${mac ? 'Cmd' : 'Ctrl'}+${keys}`, click: () => sendCommand(action) });
  const settings = command(mac ? 'Settings…' : '&Settings', ',', 'settings');
  return [
    ...(mac ? [{ role: 'appMenu', submenu: [{ role: 'about' }, separator, settings, separator, { role: 'services' }, separator, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, separator, { role: 'quit' }] }] : []),
    { label: mac ? 'File' : '&File', submenu: [
      command('Add &files…', 'O', 'add-files'),
      command('Add f&older…', 'Shift+O', 'add-folder'),
      separator, command('&New profile…', 'N', 'new-profile'),
      ...(mac ? [separator, { role: 'close' }] : [settings, separator, { role: 'quit' }])
    ] },
    { label: mac ? 'Edit' : '&Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, separator, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: mac ? 'View' : '&View', submenu: [
      command('&Convert', '1', 'queue'), command('&Activity', '2', 'statistics'),
      separator, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      separator, { role: 'togglefullscreen' }
    ] },
    ...(mac ? [{ role: 'windowMenu' }] : [])
  ];
}
module.exports = { appMenu };
