// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Keep FFmpeg's URL, progress channel and child stdio in agreement. Media goes
// directly to the exclusively reserved regular file; Node never buffers it.
const descriptor = Object.freeze({
  name: 'owned-fd', stdoutToFile: false, progressUrl: 'pipe:1',
  args: Object.freeze(['-fd', '4', '-f', 'matroska', 'fd:'])
});
const windowsHandle = Object.freeze({
  name: 'windows-stdout-handle', stdoutToFile: true, progressUrl: 'pipe:2',
  // handle: duplicates GetStdHandle(STD_OUTPUT_HANDLE) as a binary, seekable
  // CRT descriptor. Inherit a regular file, never an overlapped pipe.
  args: Object.freeze(['-f', 'matroska', 'handle:'])
});
function ownedOutputTransport(platform = process.platform) {
  return platform === 'win32' ? windowsHandle : descriptor;
}
module.exports = { ownedOutputTransport };
