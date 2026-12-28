// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { download, digest } = require('./download-windows-tools');
const manifest = require('./macos-toolchain.json');
const defaultDirectory = path.resolve(__dirname, '../legal-tools');
function validatePinnedMacOS(directory = defaultDirectory) {
  const versions = {};
  for (const [name, entry] of Object.entries(manifest.binaries)) {
    const binary = path.join(directory, name);
    if (digest(binary) !== entry.sha256) throw new Error(`${name} differs from the pinned macOS ${manifest.version} toolchain. Run node scripts/download-macos-tools.js.`);
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      const version = execFileSync(binary, ['-version'], { encoding: 'utf8', timeout: 30000 }).split(/\r?\n/)[0];
      if (!version.startsWith(`${name} version ${manifest.version}-`)) throw new Error(`Unexpected native media-tool version: ${version}`);
      const build = execFileSync('xcrun', ['vtool', '-show-build', binary], { encoding: 'utf8', timeout: 30000 });
      if (!new RegExp(`minos\\s+${manifest.minimumMacOS.replaceAll('.', '\\.')}\\b`).test(build)) throw new Error('Pinned media tool minimum macOS version changed.');
      versions[name] = version;
    }
  }
  if (digest(path.join(directory, 'ffmpeg-license.txt')) !== manifest.licenseSha256) throw new Error('Pinned macOS tool license differs from the reviewed text.');
  return { manifest, versions };
}
async function downloadMacOSTools(directory = defaultDirectory) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-macos-tools-'));
  try {
    const prepared = path.join(root, 'prepared'); await fs.mkdir(prepared);
    for (const [name, entry] of Object.entries(manifest.binaries)) {
      const archive = path.join(root, `${name}.zip`), expanded = path.join(root, name);
      await download(entry.archive, archive, entry.archiveSha256);
      await fs.mkdir(expanded);
      const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8', timeout: 30000 }).trim().split(/\r?\n/);
      if (entries.some(file => path.isAbsolute(file) || file.split('/').includes('..'))) throw new Error('Unsafe path in pinned macOS archive.');
      execFileSync('unzip', ['-q', archive, '-d', expanded], { timeout: 120000 });
      const matches = entries.filter(file => path.posix.basename(file) === name && !file.endsWith('/'));
      if (matches.length !== 1) throw new Error(`Expected exactly one ${name} in pinned archive.`);
      const binary = path.join(prepared, name); await fs.copyFile(path.join(expanded, matches[0]), binary); await fs.chmod(binary, 0o755);
    }
    await download(manifest.license, path.join(prepared, 'ffmpeg-license.txt'), manifest.licenseSha256, 1024 * 1024);
    await download(manifest.versions, path.join(prepared, 'provider-versions.txt'), manifest.versionsSha256, 1024 * 1024);
    const validated = validatePinnedMacOS(prepared);
    await fs.writeFile(path.join(prepared, 'toolchain.json'), JSON.stringify(validated, null, 2));
    await fs.writeFile(path.join(prepared, 'build-info.txt'), JSON.stringify(validated, null, 2));
    await fs.mkdir(directory, { recursive: true }); await fs.cp(prepared, directory, { recursive: true });
    console.log(`Prepared pinned macOS media tools ${manifest.version}.`);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
if (require.main === module) {
  if (process.argv[2] === '--verify') {
    try { validatePinnedMacOS(process.argv[3]); console.log(`Pinned macOS media tools ${manifest.version} verified.`); }
    catch (error) { console.error(error); process.exitCode = 1; }
  } else downloadMacOSTools(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { validatePinnedMacOS, downloadMacOSTools };
