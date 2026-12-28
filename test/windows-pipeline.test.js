// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { windowsChecksums } = require('../scripts/windows-checksums');
const { ownedRoot, waitForAppState } = require('../scripts/packaged-acceptance');

test('upgrade acceptance permits migrated defaults and rejects changed saved settings or queue identities', () => {
  const { assertUpgradeState } = require('../scripts/packaged-acceptance');
  const { emptyLibrary, mutateLibrary } = require('../src/profile-library');
  const { defaultSettings } = require('../src/profiles');
  const { preferencesDefaults } = require('../src/app-state');
  const library = mutateLibrary(emptyLibrary(), { type: 'save', name: 'Saved profile', settings: { ...defaultSettings(), advanced: true, ac3Bitrate: 448 } });
  const after = { setup: { library }, preferences: preferencesDefaults(), queue: { items: [{ id: 'saved-job', status: 'Complete', output: 'saved-output.mkv' }] } };
  const before = structuredClone(after);
  delete before.setup.library.profiles[0].settings.manualFallback;
  delete before.setup.library.profiles[0].settings.allowRearToSide51;
  delete before.preferences.convertTextSubtitlesToSrt;
  assertUpgradeState(before, after);
  for (const change of [
    value => { value.setup.library.profiles[0].settings.ac3Bitrate = 640; },
    value => { value.setup.library.profiles[0].id = value.setup.library.activeId = 'different-profile'; },
    value => { value.preferences.statsEnabled = false; },
    value => { value.queue.items[0].id = 'different-job'; },
    value => { value.queue.items[0].output = 'different-output.mkv'; },
  ]) {
    const changed = structuredClone(after); change(changed);
    assert.throws(() => assertUpgradeState(before, changed), assert.AssertionError);
  }
});

test('NSIS cleanup waits for child unregistration and fails if registration remains', async () => {
  const { waitForUnregistration } = require('../scripts/windows-install-acceptance');
  const registered = [{ scope: 'HKCU', DisplayVersion: '1.8.1', InstallLocation: 'test installation' }];
  let calls = 0;
  await waitForUnregistration({ readState: async () => ++calls < 3 ? registered : [], intervalMs: 1, timeoutMs: 1000 });
  assert.equal(calls, 3);
  await assert.rejects(waitForUnregistration({ readState: async () => registered, timeoutMs: 0 }), /must be unregistered/);
});

test('historical installer overrides preserve the builder publish configuration and installation modes', async t => {
  const { baselineBuildConfig } = require('../scripts/build-windows-baseline');
  const { getConfig, validateConfiguration } = require('app-builder-lib/out/util/config/config');
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-baseline-config-'));
  t.after(() => fs.rm(project, { recursive: true, force: true }));
  const build = { appId: 'app.audiority.desktop', publish: [{ provider: 'github', owner: 'RevanthKolla24', repo: 'Audiority' }], nsis: { oneClick: false, perMachine: true, allowToChangeInstallationDirectory: true } };
  await fs.writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'audiority', version: '1.8.0', build }));
  for (const [name, machine] of [['user', false], ['machine', true]]) {
    const config = await getConfig(project, null, baselineBuildConfig(project, name, machine));
    await validateConfiguration(config, { add() {} });
    assert.deepEqual(config.publish, build.publish);
    assert.equal(config.nsis.perMachine, machine);
    assert.equal(config.nsis.oneClick, false);
    assert.equal(config.nsis.allowToChangeInstallationDirectory, true);
    assert.equal(config.nsis.artifactName, `Audiority-Baseline-${name}-1.8.0.exe`);
    assert.equal(config.directories.output, path.join(project, `baseline-${name}`));
  }
});

test('packaged acceptance waits for the resolved IPC value while queue recovery is busy', async () => {
  let polls = 0;
  const page = { evaluate: predicate => predicate() };
  await waitForAppState(page, async () => ++polls === 2, 2000, 'queue recovery');
  assert.equal(polls, 2);
  await assert.rejects(waitForAppState(page, async () => false, 0, 'queue recovery'), /Timed out waiting for queue recovery/);
});

test('Windows release checksums cover the exact validated installer, blockmap and feed', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-checksums-'));
  try {
    const name = 'Audiority-Setup-1.8.1.exe', bytes = Buffer.from('Disposable installer fixture');
    const digest = crypto.createHash('sha512').update(bytes).digest('base64');
    await fs.writeFile(path.join(root, name), bytes); await fs.writeFile(path.join(root, `${name}.blockmap`), 'blockmap');
    await fs.writeFile(path.join(root, 'latest.yml'), `version: 1.8.1\nfiles:\n  - url: ${name}\n    sha512: ${digest}\n    size: ${bytes.length}\npath: ${name}\nsha512: ${digest}\n`);
    const file = await windowsChecksums(root, '1.8.1'), lines = (await fs.readFile(file, 'utf8')).trim().split('\n');
    assert.equal(lines.length, 3);
    for (const line of lines) { const [sum, file] = line.split('  '); assert.equal(sum, crypto.createHash('sha256').update(await fs.readFile(path.join(root, file))).digest('hex')); }
    await fs.appendFile(path.join(root, name), 'tamper');
    await assert.rejects(windowsChecksums(root, '1.8.1'), /checksum differs/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('packaged acceptance refuses existing unmarked profiles and reuses only marked test roots', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-acceptance-ownership-'));
  try {
    await fs.writeFile(path.join(root, 'keep-me.txt'), 'unrelated user data');
    await assert.rejects(ownedRoot(root), /empty or previously marked/);
    assert.equal(await fs.readFile(path.join(root, 'keep-me.txt'), 'utf8'), 'unrelated user data');
    const own = path.join(root, 'disposable'); await ownedRoot(own); await fs.writeFile(path.join(own, 'result.json'), '{}');
    assert.equal(await ownedRoot(own), await fs.realpath(own));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('local Windows acceptance action pins external actions and retains failure evidence without publishing', async () => {
  const yaml = require('js-yaml');
  const action = yaml.load(await fs.readFile(path.join(__dirname, '../.github/actions/windows-acceptance/action.yml'), 'utf8'));
  for (const step of action.runs.steps) if (step.uses) assert.match(step.uses, /^[\w.-]+\/[\w.-]+@[a-f0-9]{40}$/);
  const workflow = await fs.readFile(path.join(__dirname, '../.github/workflows/validate-windows.yml'), 'utf8');
  assert.match(workflow, /prepare:tools:windows/); assert.match(workflow, /uses: \.\/\.github\/actions\/windows-acceptance/);
  assert.match(workflow, /--publish never/); assert.doesNotMatch(workflow, /contents: write|gh release/);
  assert.ok(action.runs.steps.some(step => step.if === 'always()' && step.with?.path.includes('failure-state.json')));
  const configuration = require('../package.json');
  assert.equal(configuration.dependencies['ffmpeg-static'], undefined); assert.equal(configuration.dependencies['ffprobe-static'], undefined);
});


test('validation-only stable candidates accept prerelease sources and remain newer than the historical baseline', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../.github/workflows/validate-windows.yml'), 'utf8');
  assert.match(source, /\$version = node -e [^\n]+\n\s*if \(\$LASTEXITCODE -ne 0/);
  const script = source.match(/\$version = node -e '([^']+)'/)[1];
  for (const version of ['1.8.0', '1.8.0-beta.1', '2.0.0-beta.3', '2.0.0-beta.3+test']) {
    let candidate;
    require('node:vm').runInNewContext(script, { require: name => name === './package.json' ? { version } : require(name), console: { log: value => { candidate = value; } } });
    const semver = require('semver');
    assert.ok(semver.gt(candidate, '1.8.0')); assert.equal(semver.prerelease(candidate), null);
  }
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '../.github/workflows/release.yml'), 'utf8'), /dist\/SHA256SUMS-windows\.txt/);
});
