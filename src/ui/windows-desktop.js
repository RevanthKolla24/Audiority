// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Native menu commands press the window's own buttons, keeping their handlers and busy guards.
api.onUpdate(update => {
  if (update.type !== 'desktop-command') return;
  if (typeof startupBusy !== 'undefined' && startupBusy) return;
  if (document.querySelector('dialog[open]')) return;
  const targets = { 'add-files': 'import-files', 'add-folder': 'import-folder', queue: 'nav-queue', settings: 'nav-settings', statistics: 'nav-statistics', 'new-profile': 'new-profile' };
  const button = $(targets[update.command]);
  if (button && !button.disabled) {
    if (['add-files', 'add-folder'].includes(update.command)) {
      if (profileEditing) return;
      showPage('queue');
      if (button.disabled) return;
    }
    button.click();
  }
});
