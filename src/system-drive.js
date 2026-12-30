// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Temporary files and the app's own data are on the system drive, not where the new movies go.
// Marking a full-drive error where it happens lets the queue name the right one.
function onSystemDrive(error) {
  if (error?.code === 'ENOSPC') error.systemDrive = true;
  throw error;
}
module.exports = { onSystemDrive };
