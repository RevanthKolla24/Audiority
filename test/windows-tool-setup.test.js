const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const execute = require('node:util').promisify(require('node:child_process').execFile);
const repository = path.resolve(__dirname, '..');
const windows = process.platform === 'win32';
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

test('Windows PowerShell 5.1 extracts literal Unicode ZIP paths and rejects corrupt archives', { skip: !windows }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority ZIP 日本語 '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source [tools]');
  fs.mkdirSync(source);
  const bytes = Buffer.from([0, 255, 1, 128]);
  fs.writeFileSync(path.join(source, 'test ü.exe'), bytes);
  const archive = path.join(root, 'tools [pinned].zip');
  const create = path.join(root, 'create.ps1');
  fs.writeFileSync(create, 'Add-Type -AssemblyName System.IO.Compression.FileSystem\n[System.IO.Compression.ZipFile]::CreateFromDirectory($env:AUDIORITY_ZIP_SOURCE, $env:AUDIORITY_ZIP_ARCHIVE)\n');
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-File', create], {
    env: { ...process.env, AUDIORITY_ZIP_SOURCE: source, AUDIORITY_ZIP_ARCHIVE: archive },
    timeout: 30000,
  });
  const unpack = (file, destination) => execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-File', path.join(repository, 'scripts/unpack-tools.ps1'), '-Archive', file, '-Destination', destination], { timeout: 30000, stdio: 'pipe' });
  const expanded = path.join(root, 'expanded [tools] 日本語');
  unpack(archive, expanded);
  assert.deepEqual(fs.readFileSync(path.join(expanded, 'test ü.exe')), bytes);
  assert.throws(() => unpack(archive, expanded));
  assert.deepEqual(fs.readFileSync(path.join(expanded, 'test ü.exe')), bytes);
  const corrupt = path.join(root, 'corrupt.zip');
  fs.writeFileSync(corrupt, 'invalid ZIP');
  assert.throws(() => unpack(corrupt, path.join(root, 'corrupt output')));
});

test('Windows compiler discovery builds a fresh helper in a Unicode path outside a developer shell', { skip: !windows || process.arch !== 'x64', timeout: 120000 }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority native 日本語 '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const directory of ['scripts', 'native']) fs.mkdirSync(path.join(root, directory));
  for (const file of ['scripts/prepare-native.js', 'native/publication.c']) fs.copyFileSync(path.join(repository, file), path.join(root, file));
  // Force compiler discovery even when the parent is a developer shell.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'));
  env.PATH = [path.join(process.env.SystemRoot, 'System32'), process.env.SystemRoot, path.dirname(process.execPath)].join(path.delimiter);
  execFileSync(process.execPath, [path.join(root, 'scripts/prepare-native.js'), 'win'], { env, timeout: 90000, stdio: 'pipe' });
  const helper = path.join(root, 'build/native/win-x64/audiority-publish.exe');
  assert.deepEqual(JSON.parse(execFileSync(helper, ['--version'], { encoding: 'utf8', timeout: 10000 })), { protocol: 1, target: 'win', arch: 'x64' });
});

test('Windows restore automation activates the named native dialog for an isolated Electron process', { skip: !windows, timeout: 60000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority restore 日本語 '));
  let child, exited;
  t.after(async () => {
    if (child?.exitCode === null && child.signalCode === null) child.kill();
    if (exited) await exited.catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  });
  const fixture = path.join(root, 'dialog.js');
  // Electron's require('electron') is a built-in module in the launched process.
  fs.writeFileSync(fixture, `
    const { app, BrowserWindow, dialog } = require('electron');
    app.setPath('userData', ${JSON.stringify(root)});
    app.whenReady().then(async () => {
      const window = new BrowserWindow({ width: 400, height: 300 });
      const result = await dialog.showMessageBox(window, { type: 'question', buttons: ['Restore Queue', 'Discard'], defaultId: 0, cancelId: 0, message: 'Restore the isolated acceptance queue?' });
      app.exit(result.response === 0 ? 0 : 1);
    }).catch(error => { console.error(error); app.exit(1); });
  `);
  const executable = require('electron');
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(executable, [fixture], { env, stdio: 'pipe' });
  exited = once(child, 'exit');
  let stderr = ''; child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    await execute(powershell, ['-NoProfile', '-NonInteractive', '-File', path.join(repository, 'scripts/restore-windows-dialog.ps1'), '-Executable', executable, '-Profile', root], { timeout: 50000 });
  } catch (error) { error.message += `\nElectron diagnostics: ${stderr}`; throw error; }
  const [code] = await exited;
  assert.equal(code, 0, stderr);
});
