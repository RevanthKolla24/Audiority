// Windows presentation only; existing buttons retain their handlers and busy guards.
if (api.platform === 'win32') {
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
}
