// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the profile dialog is named by its own heading', () => {
  const html = read('src/ui/index.html');
  assert.match(html, /<dialog id="profile-dialog" aria-labelledby="dialog-title">/);
  assert.match(html, /<h2 id="dialog-title">/);
});
