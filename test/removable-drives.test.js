// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Engine, run } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { publicationHelperPath } = require('../src/publication');
const { defaultSettings, resolveProfile } = require('../src/profiles');

// macOS disk images need no administrator rights. Windows virtual disks do, so
// they run only on disposable CI machines, never on a developer's PC.
const skip = !(process.platform === 'darwin' || process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true')
  ? 'Needs macOS or a disposable Windows CI machine.' : !existsSync(publicationHelperPath()) ? 'Publication helper is not built.' : false;

async function mountDrive(root, format) {
  if (process.platform === 'darwin') {
    const image = path.join(root, 'drive.dmg'), mount = path.join(root, 'drive');
    await fs.mkdir(mount);
    await run('/usr/bin/hdiutil', ['create', '-quiet', '-size', '120m', '-fs', format === 'exFAT' ? 'ExFAT' : 'MS-DOS FAT32', '-volname', 'AUDTEST', image]);
    await run('/usr/bin/hdiutil', ['attach', '-quiet', '-nobrowse', '-mountpoint', mount, image]);
    return { mount, detach: () => run('/usr/bin/hdiutil', ['detach', '-force', '-quiet', mount]) };
  }
  const image = path.join(root, 'drive.vhd'), script = path.join(root, 'diskpart.txt');
  const powershell = command => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${command}`]);
  await fs.writeFile(script, `create vdisk file="${image}" maximum=300 type=expandable\r\n`);
  await run('diskpart.exe', ['/s', script]);
  const { stdout } = await powershell(`$disk = Mount-DiskImage -ImagePath '${image}' -NoDriveLetter -PassThru | Get-DiskImage | Get-Disk; Initialize-Disk -Number $disk.Number -PartitionStyle MBR; $part = New-Partition -DiskNumber $disk.Number -UseMaximumSize -AssignDriveLetter; $null = $part | Format-Volume -FileSystem ${format} -NewFileSystemLabel AUDTEST -Confirm:$false; $part.DriveLetter`);
  const letter = stdout.trim();
  if (!/^[A-Z]$/.test(letter)) throw new Error(`Test drive has no letter: ${letter}`);
  return { mount: `${letter}:\\`, detach: () => powershell(`$null = Dismount-DiskImage -ImagePath '${image}'`) };
}

for (const format of ['exFAT', 'FAT32']) test(`${format} drives receive verified conversions without replacing files or leaving partial output`, { skip, timeout: 120000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-drive-'));
  let drive;
  try {
    drive = await mountDrive(root, format);
    const tools = toolPaths(), engine = new Engine(tools), input = path.join(drive.mount, 'Movie.mkv'), subtitle = path.join(drive.mount, 'Movie.srt');
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
      '-map', '0:v', '-map', '1:a', '-ac', '2', '-c:v', 'mpeg4', '-c:a', 'dca', '-strict', 'experimental', input]);
    await fs.writeFile(subtitle, '1\n00:00:00,000 --> 00:00:01,000\nCaption\n');
    await fs.writeFile(path.join(drive.mount, 'Movie.audiority.mkv'), 'existing file');
    engine.setProfile(resolveProfile({ ...defaultSettings(), conversionMode: 'dts-ac3', languageMode: 'all' }));
    const item = { ...await engine.inspect(input), sidecars: [{ file: subtitle, suffix: '.srt' }] };
    const result = await engine.convert(item, drive.mount);
    assert.equal(path.basename(result.output), 'Movie.audiority (1).mkv');
    assert.equal(await fs.readFile(path.join(drive.mount, 'Movie.audiority.mkv'), 'utf8'), 'existing file');
    assert.deepEqual((await engine.probe(result.output)).streams.map(stream => stream.codec_name), ['mpeg4', 'dts', 'ac3']);
    assert.equal(await fs.readFile(path.join(drive.mount, 'Movie.audiority (1).srt'), 'utf8'), await fs.readFile(subtitle, 'utf8'));
    const failing = new Engine(tools); failing.setProfile(engine.profile); failing.verifyChangedAudio = async () => { throw new Error('stop after writing'); };
    await assert.rejects(failing.convert(await failing.inspect(input), drive.mount), /stop after writing/);
    const names = (await fs.readdir(drive.mount)).filter(name => !name.startsWith('._'));
    assert.deepEqual(names.filter(name => /partial|\.tmp|\.published/.test(name)), []);
    assert.deepEqual(names.filter(name => name.startsWith('Movie')).sort(), ['Movie.audiority (1).mkv', 'Movie.audiority (1).srt', 'Movie.audiority.mkv', 'Movie.mkv', 'Movie.srt']);
  } finally {
    await drive?.detach();
    await fs.rm(root, { recursive: true, force: true });
  }
});
