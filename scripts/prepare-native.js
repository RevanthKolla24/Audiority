// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'native', 'publication.c');
const sourceSha256 = () => crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
const recipeSha256 = () => crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
const zigVersion = '0.15.2';
const zigTarget = 'x86_64-windows-gnu';
function nativePaths(target) {
  if (!['mac', 'win'].includes(target)) throw new Error(`Unsupported native target: ${target}`);
  const directory = path.join(root, 'build', 'native', `${target}-${target === 'mac' ? 'arm64' : 'x64'}`);
  return { directory, binary: path.join(directory, `audiority-publish${target === 'win' ? '.exe' : ''}`), manifest: path.join(directory, 'manifest.json') };
}
function validateNative(target, directory = nativePaths(target).directory) {
  const binary = path.join(directory, `audiority-publish${target === 'win' ? '.exe' : ''}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  const data = fs.readFileSync(binary);
  if (manifest.protocol !== 1 || manifest.target !== target || manifest.arch !== (target === 'mac' ? 'arm64' : 'x64') || manifest.sourceSha256 !== sourceSha256() || manifest.recipeSha256 !== recipeSha256() || manifest.binarySha256 !== crypto.createHash('sha256').update(data).digest('hex')) throw new Error('Publication helper provenance does not match its source/build recipe/target.');
  if (manifest.compiler !== undefined && (target !== 'win' || manifest.compiler?.name !== 'zig' || manifest.compiler.version !== zigVersion || manifest.compiler.target !== zigTarget || !/^[a-f0-9]{64}$/.test(manifest.compiler.binarySha256))) throw new Error('Publication helper compiler provenance is invalid.');
  if (target === 'mac') {
    if (data.length < 8 || data.readUInt32LE(0) !== 0xfeedfacf || data.readUInt32LE(4) !== 0x0100000c) throw new Error('Publication helper must be Mach-O arm64.');
  } else {
    const offset = data.length >= 64 ? data.readUInt32LE(0x3c) : -1;
    if (offset < 0 || offset + 6 > data.length || data.toString('ascii', 0, 2) !== 'MZ' || data.toString('ascii', offset, offset + 4) !== 'PE\0\0' || data.readUInt16LE(offset + 4) !== 0x8664) throw new Error('Publication helper must be PE x64.');
  }
  if ((target === 'mac' && process.platform === 'darwin' && process.arch === 'arm64') || (target === 'win' && process.platform === 'win32' && process.arch === 'x64')) {
    const version = JSON.parse(execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 10000 }));
    if (version.protocol !== 1 || version.target !== target || version.arch !== manifest.arch) throw new Error('Publication helper protocol mismatch.');
  }
  return binary;
}
function prepareNative(target = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : '', { zig } = {}) {
  const files = nativePaths(target);
  if (zig !== undefined && (target !== 'win' || typeof zig !== 'string' || !path.isAbsolute(zig))) throw new Error('Cross-compilation requires win and an absolute --zig compiler path.');
  try { return validateNative(target); } catch { /* Build on the target host, or require a matching supplied artifact. */ }
  const native = target === 'mac' ? process.platform === 'darwin' && process.arch === 'arm64' : process.platform === 'win32' && process.arch === 'x64';
  if (!native && !zig) throw new Error(`Prepare the ${target} publication helper on its native host/CI and supply build/native/${target}-${target === 'mac' ? 'arm64' : 'x64'} before cross-packaging, or use win --zig with the pinned compiler.`);
  let compiler;
  if (zig) {
    const version = execFileSync(zig, ['version'], { encoding: 'utf8', timeout: 10000 }).trim();
    if (version !== zigVersion) throw new Error(`Expected Zig ${zigVersion}, received ${version}.`);
    compiler = { name: 'zig', version, target: zigTarget, binarySha256: crypto.createHash('sha256').update(fs.readFileSync(zig)).digest('hex') };
  }
  fs.mkdirSync(files.directory, { recursive: true });
  if (target === 'mac') {
    const info = path.resolve(path.dirname(require('electron')), '..', 'Info.plist');
    const minimum = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :LSMinimumSystemVersion', info], { encoding: 'utf8' }).trim();
    if (!/^\d+(?:\.\d+){1,2}$/.test(minimum)) throw new Error('Could not determine Electron minimum macOS version.');
    execFileSync('xcrun', ['clang', '-O2', '-Wall', '-Wextra', '-Werror', '-arch', 'arm64', `-mmacosx-version-min=${minimum}`, source, '-o', files.binary], { stdio: 'inherit' });
  }
  else if (zig) {
    // Unicode argv and static compiler support preserve the native contract.
    // The remaining C runtime imports use Windows 10+'s built-in Universal CRT.
    execFileSync(zig, ['cc', '-target', zigTarget, '-O2', '-Wall', '-Wextra', '-Werror', '-municode', '-static', '-s', source, '-o', files.binary], { stdio: 'inherit', timeout: 300000 });
  } else {
    const args = ['/nologo', '/O2', '/W4', '/WX', '/MT', source, `/Fe:${files.binary}`, `/Fo:${path.join(files.directory, 'publication.obj')}`];
    const direct = spawnSync('cl.exe', args, { stdio: 'inherit' });
    if (direct.error?.code === 'ENOENT') {
      const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
      const installation = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
      const vcvars = path.join(installation, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
      if (!installation || !fs.existsSync(vcvars)) throw new Error('Visual Studio C++ x64 build tools were not found. Install them or use a Visual Studio developer shell.');
      // All operands are fixed repository/toolchain paths, quoted for cmd.exe.
      for (const value of [vcvars, ...args]) if (/[\r\n"%&|<>^!]/.test(value)) throw new Error('Unsupported build-tool path. Run from a simple path or a Visual Studio developer shell.');
      // The command is already quoted for cmd.exe. Node's default Windows argv
      // escaping would add backslashes that cmd.exe treats as path characters.
      execFileSync('cmd.exe', ['/d', '/s', '/c', `""${vcvars}" >nul && cl.exe ${args.map(value => `"${value}"`).join(' ')}"`], { stdio: 'inherit', windowsVerbatimArguments: true });
    } else if (direct.error || direct.status !== 0) throw direct.error || new Error('Publication helper compilation failed.');
  }
  const manifest = { protocol: 1, target, arch: target === 'mac' ? 'arm64' : 'x64', sourceSha256: sourceSha256(), recipeSha256: recipeSha256(), binarySha256: crypto.createHash('sha256').update(fs.readFileSync(files.binary)).digest('hex') };
  if (compiler) manifest.compiler = compiler;
  fs.writeFileSync(files.manifest, JSON.stringify(manifest, null, 2));
  return validateNative(target);
}
if (require.main === module) {
  try {
    const args = process.argv.slice(3);
    if (args.length && (args.length !== 2 || args[0] !== '--zig' || !args[1])) throw new Error('Usage: node scripts/prepare-native.js [mac|win] [--zig /absolute/path/to/zig]');
    if (!process.argv[2] && !['darwin', 'win32'].includes(process.platform)) console.log('Native publication helpers target macOS arm64 and Windows x64; portable Node tests remain available.');
    else console.log(`Prepared publication helper: ${prepareNative(process.argv[2], args.length ? { zig: path.resolve(args[1]) } : {})}`);
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { prepareNative, validateNative, nativePaths };
