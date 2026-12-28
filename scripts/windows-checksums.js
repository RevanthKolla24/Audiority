// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { validateUpdateAssets } = require('./validate-update-assets');
async function windowsChecksums(directory, version = require('../package.json').version) {
  const name = validateUpdateAssets(directory, version), entries = [];
  for (const file of [name, `${name}.blockmap`, 'latest.yml']) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of createReadStream(path.join(directory, file))) hash.update(chunk);
    entries.push(`${hash.digest('hex')}  ${file}`);
  }
  const target = path.join(directory, 'SHA256SUMS-windows.txt');
  await fs.writeFile(target, `${entries.join('\n')}\n`);
  return target;
}
if (require.main === module) windowsChecksums(path.resolve(process.argv[2] || 'dist'), process.argv[3]).then(file => console.log(`Windows checksums: ${file}`)).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { windowsChecksums };
