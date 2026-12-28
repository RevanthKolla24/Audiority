// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Inspect the actual packaged resources and execute their native media tools.
// This is a packaging gate, not an installed-upgrade or packaged-GUI test.
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { validateTools } = require('./prepare-tools');
const { validateNative } = require('./prepare-native');
const { validatePinnedWindows } = require('./download-windows-tools');
const { validatePinnedMacOS } = require('./download-macos-tools');
function validatePackagedApp(target, directory = path.resolve(__dirname, '../dist'), expectedVersion = require('../package.json').version) {
  if (!['mac', 'win'].includes(target)) throw new Error('Expected mac or win target.');
  const candidates = target === 'win' ? [path.join(directory, 'win-unpacked', 'resources')] :
    fs.readdirSync(directory).filter(name => name.startsWith('mac')).flatMap(name => {
      const base = path.join(directory, name);
      return fs.statSync(base).isDirectory() ? fs.readdirSync(base).filter(file => file.endsWith('.app')).map(file => path.join(base, file, 'Contents', 'Resources')) : [];
    });
  if (candidates.length !== 1) throw new Error(`Expected one packaged application, found ${candidates.length}.`);
  const resources = candidates[0], archive = path.join(resources, 'app.asar');
  if (asar.listPackage(archive).some(file => /^\/?node_modules\/ff(?:mpeg|probe)-static(?:\/|$)/.test(file.replaceAll('\\', '/')))) throw new Error('Development-only fallback media binaries must not be duplicated in the application archive.');
  // Check every runtime file, including data and newly added modules.
  const source = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(source, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name !== '.DS_Store')
    .map(entry => path.join('src', path.relative(source, entry.parentPath), entry.name).split(path.sep).join('/'));
  for (const file of ['package.json', ...files]) {
    // The installed ASAR reader traverses using path.sep, even inside archives.
    // Normalize logical resource paths for the host running this validation.
    if (!asar.extractFile(archive, path.normalize(file)).length) throw new Error(`Empty packaged resource: ${file}`);
  }
  const packaged = JSON.parse(asar.extractFile(archive, 'package.json').toString());
  if (packaged.version !== expectedVersion) throw new Error('Packaged version does not match the expected build version.');
  validateTools(target, path.join(resources, 'tools'));
  if (target === 'win') validatePinnedWindows(path.join(resources, 'tools'));
  else validatePinnedMacOS(path.join(resources, 'tools'));
  validateNative(target, path.join(resources, 'native'));
  if (!fs.readFileSync(path.join(resources, 'license.txt'), 'utf8').trim()) throw new Error('Packaged application license is empty.');
  return resources;
}
if (require.main === module) console.log(`Validated packaged resources: ${validatePackagedApp(process.argv[2], process.argv[3], process.argv[4])}`);
module.exports = { validatePackagedApp };
