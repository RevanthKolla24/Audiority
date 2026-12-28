// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * parallel.js
 * Decides how many movies convert at once. One movie keeps about two processor cores busy, so more cores
 * allow more movies. Hard disks and network drives get one: several large reads at once make them slower.
 */
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { storageBudget } = require('./batch-preflight');

const coreLimit = cores => Math.max(1, Math.min(4, Math.floor(cores / 2.5)));

// Returns solid, disk, network or unknown. Never throws: a wrong guess only changes speed.
async function driveKind(directory, { platform = process.platform, run = execFile } = {}) {
  const options = { encoding: 'utf8', timeout: 8000, windowsHide: true };
  try {
    if (platform === 'darwin') {
      const device = (await run('/bin/df', ['-P', directory], options)).stdout.trim().split('\n').at(-1).split(/\s+/)[0];
      if (!device.startsWith('/dev/')) return 'network';
      const solid = /<key>SolidState<\/key>\s*<(true|false)\/>/.exec((await run('/usr/sbin/diskutil', ['info', '-plist', device], options)).stdout);
      return solid ? solid[1] === 'true' ? 'solid' : 'disk' : 'unknown';
    }
    if (platform === 'win32') {
      if (/^[\\/]{2}(?![?.][\\/])/.test(directory)) return 'network';
      const letter = /^(?:[\\/]{2}\?[\\/])?([a-z]):/i.exec(directory)?.[1];
      if (!letter) return 'unknown';
      const script = `$ErrorActionPreference='Stop'; if ((Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${letter}:'").DriveType -eq 4) { 'Network' } else { $n = (Get-Partition -DriveLetter ${letter}).DiskNumber; (Get-PhysicalDisk | Where-Object DeviceId -eq $n).MediaType }`;
      const kind = (await run(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], options)).stdout.trim();
      return { SSD: 'solid', SCM: 'solid', HDD: 'disk', Network: 'network' }[kind] || 'unknown';
    }
  } catch { /* An unreadable drive is unknown. */ }
  return 'unknown';
}

// setting: 0 means automatic. directories: the output folder and every folder movies are read from.
async function parallelLimit(setting, directories, { cores = os.availableParallelism(), kind = driveKind, stat = fs.stat } = {}) {
  if (setting) return setting;
  const limit = coreLimit(cores);
  if (limit === 1) return 1;
  const drives = new Map();
  for (const directory of new Set(directories)) {
    const device = await stat(directory).then(value => value.dev, () => directory);
    if (!drives.has(device)) drives.set(device, directory);
  }
  const kinds = await Promise.all([...drives.values()].map(directory => kind(directory)));
  if (kinds.some(value => value === 'disk' || value === 'network')) return 1;
  return kinds.includes('unknown') ? Math.min(2, limit) : limit;
}

// Another movie may start only if everything already running can still finish as well.
async function hasRoom(directory, items, io = fs) {
  try {
    const { bavail, bsize } = await io.statfs(directory);
    return Number(bavail) * Number(bsize) >= items.reduce((total, item) => total + storageBudget(item).requiredBytes, 0);
  } catch { return false; }
}
module.exports = { coreLimit, driveKind, parallelLimit, hasRoom };
