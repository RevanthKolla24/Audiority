// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Both Windows validation and release use the same pinned upstream distribution.
const fs = require('node:fs/promises');
const syncFs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');
const { setTimeout: sleep } = require('node:timers/promises');
const manifest = require('./windows-toolchain.json');
const defaultDirectory = path.resolve(__dirname, '../legal-tools-win');
function digest(file) { return crypto.createHash('sha256').update(syncFs.readFileSync(file)).digest('hex'); }

function validatePinnedWindows(directory = defaultDirectory) {
  const versions = {};
  for (const [name, expected] of Object.entries(manifest.binaries)) {
    const file = path.join(directory, name);
    if (digest(file) !== expected) throw new Error(`${name} differs from the pinned Windows ${manifest.version} toolchain. Run node scripts/download-windows-tools.js.`);
    if (process.platform === 'win32' && process.arch === 'x64') {
      const version = execFileSync(file, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 30000 }).split(/\r?\n/)[0];
      if (!version.startsWith(`${name.slice(0, -4)} version ${manifest.version}-`)) throw new Error(`Unexpected native media-tool version: ${version}`);
      versions[name] = version;
    }
  }
  return { manifest, versions };
}

async function download(url, destination, expected, maxBytes = 256 * 1024 ** 2) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(600000), headers: { 'User-Agent': 'Audiority toolchain verification/1.0' } });
      if (!response.ok || !response.body) throw new Error(`Download from ${new URL(url).hostname} failed: HTTP ${response.status}`);
      let bytes = 0; const hash = crypto.createHash('sha256');
      const meter = new Transform({ transform(chunk, _encoding, callback) {
        bytes += chunk.length; if (bytes > maxBytes) return callback(new Error('Tool download exceeds its size limit.'));
        hash.update(chunk); callback(null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body), meter, syncFs.createWriteStream(destination, { flags: 'wx', mode: 0o600 }));
      if (!bytes || expected && hash.digest('hex') !== expected) throw new Error('Pinned tool archive checksum does not match.');
      return;
    } catch (error) {
      await fs.unlink(destination).catch(() => {});
      if (attempt === 3) throw error;
      await sleep(1000 * (attempt + 1));
    }
  }
}

async function downloadWindowsTools(directory = defaultDirectory) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-windows-tools-'));
  try {
    const archive = path.join(root, 'tools.zip'), expanded = path.join(root, 'expanded');
    await download(manifest.archive, archive, manifest.archiveSha256);
    if (process.platform === 'win32') {
      execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'unpack-tools.ps1'), '-Archive', archive, '-Destination', expanded], { stdio: 'inherit', timeout: 120000 });
    } else execFileSync('unzip', ['-q', archive, '-d', expanded], { stdio: 'inherit', timeout: 120000 });
    const files = [];
    async function visit(directory) {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) await visit(file); else if (entry.isFile()) files.push(file);
      }
    }
    await visit(expanded);
    const prepared = path.join(root, 'prepared'); await fs.mkdir(prepared);
    for (const name of Object.keys(manifest.binaries)) {
      const matches = files.filter(file => path.basename(file).toLowerCase() === name);
      if (matches.length !== 1) throw new Error(`Expected exactly one ${name} in pinned distribution.`);
      await fs.copyFile(matches[0], path.join(prepared, name));
    }
    let license;
    for (const file of files.filter(file => /^(LICENSE|COPYING)(?:\.txt)?$/i.test(path.basename(file)))) {
      if ((await fs.stat(file)).size > 1024 * 1024) continue;
      if ((await fs.readFile(file, 'utf8')).includes('GNU GENERAL PUBLIC LICENSE')) { license = file; break; }
    }
    if (!license) throw new Error('Pinned provider archive is missing its GPL license text.');
    await fs.copyFile(license, path.join(prepared, 'ffmpeg-license.txt'));
    const notices = path.join(prepared, 'provider-notices'); await fs.mkdir(notices);
    for (const file of files.filter(file => /^(LICENSE|COPYING|README)/i.test(path.basename(file)))) {
      const destination = path.join(notices, path.relative(expanded, file)); await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.copyFile(file, destination);
    }
    const validated = validatePinnedWindows(prepared);
    await fs.writeFile(path.join(prepared, 'toolchain.json'), JSON.stringify(validated, null, 2));
    await fs.writeFile(path.join(prepared, 'build-info.txt'), JSON.stringify(validated, null, 2));
    await fs.mkdir(directory, { recursive: true });
    await fs.cp(prepared, directory, { recursive: true });
    console.log(`Prepared pinned Windows media tools ${manifest.version}.`);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
if (require.main === module) {
  if (process.argv[2] === '--verify') {
    try { validatePinnedWindows(process.argv[3]); console.log(`Pinned Windows media tools ${manifest.version} verified.`); }
    catch (error) { console.error(error); process.exitCode = 1; }
  } else downloadWindowsTools(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { validatePinnedWindows, downloadWindowsTools, digest, download };
