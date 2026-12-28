// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Historical application source, packaged by the current audited builder, is a
// state-compatibility fixture. It is never published or installed outside CI.
const fs = require('node:fs/promises');
const path = require('node:path');
const { build, Platform, Arch } = require('electron-builder');
function baselineBuildConfig(output, name, machine) {
  // The builder reads the historical package.json itself. Passing its entire
  // build configuration again corrupts array merging, including publish.
  return {
    directories: { output: path.join(output, `baseline-${name}`) },
    win: { signExecutable: false },
    nsis: { perMachine: machine, artifactName: `Audiority-Baseline-${name}-1.8.0.exe` },
  };
}
async function buildWindowsBaseline(project, output) {
  if (process.platform !== 'win32' || process.env.CI !== 'true') throw new Error('A disposable native Windows CI runner is required.');
  project = path.resolve(project); output = path.resolve(output);
  const metadata = JSON.parse(await fs.readFile(path.join(project, 'package.json'), 'utf8'));
  if (metadata.version !== '1.8.0' || metadata.build.appId !== require('../package.json').build.appId) throw new Error('Unexpected baseline version or application identity.');
  await fs.cp(path.resolve(__dirname, '../legal-tools-win'), path.join(project, 'legal-tools-win'), { recursive: true });
  for (const [name, machine] of [['user', false], ['machine', true]]) {
    const config = baselineBuildConfig(output, name, machine);
    await build({ projectDir: project, targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), config, publish: 'never' });
  }
}
if (require.main === module) buildWindowsBaseline(process.argv[2], process.argv[3]).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { buildWindowsBaseline, baselineBuildConfig };
