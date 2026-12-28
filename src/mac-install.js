// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * mac-install.js
 * Opening Audiority straight from its disk image offers to put it in Applications,
 * replacing an older copy. Profiles, settings and the queue live elsewhere and stay.
 * Unsigned macOS builds cannot update themselves, so this is the short way to upgrade.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

// Disk images, and the hidden copy macOS runs for a downloaded app, cannot be written to.
async function runsFromDiskImage(app, { platform = process.platform, access = fs.access } = {}) {
  if (platform !== 'darwin' || !app.isPackaged || app.isInApplicationsFolder()) return false;
  try { await access(path.posix.resolve(app.getPath('exe'), '../../../..'), fs.constants.W_OK); return false; }
  catch (error) { return error.code === 'EROFS'; }
}
// Returns true when the installed copy is about to open and this one must stop.
async function offerInstall({ app, dialog, beforeMove = () => {} }) {
  const { response } = await dialog.showMessageBox({
    type: 'question', title: 'Install Audiority', message: `Install Audiority ${app.getVersion()} in Applications?`,
    detail: 'This replaces an older version if you have one. Your profiles, settings and queue are kept.',
    buttons: ['Install', 'Not now'], defaultId: 0, cancelId: 1
  });
  if (response !== 0) return false;
  try {
    beforeMove();
    if (app.moveToApplicationsFolder({ conflictHandler: conflict => conflict === 'exists' })) return true;
    throw new Error('The installed Audiority may still be open. Quit it, then try again.');
  } catch (error) {
    await dialog.showMessageBox({ type: 'error', message: 'Audiority could not be installed.', detail: `${error.message}\n\nYou can also drag Audiority into Applications yourself.` });
    return false;
  }
}
module.exports = { runsFromDiskImage, offerInstall };
