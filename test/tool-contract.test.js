// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { run, parseCapabilities } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { ownedOutputTransport } = require('../src/owned-output');

// Isolate the per-tool cache so a successful check cannot mask a broken fixture.
async function contract(platform = process.platform) {
  const file = path.join(__dirname, '../src/tool-contract.js'), localRequire = createRequire(file);
  const context = vm.createContext({ Buffer, process, module: { exports: {} }, require: name => name === './owned-output' ? { ownedOutputTransport: () => ownedOutputTransport(platform) } : localRequire(name) });
  vm.runInContext(await fs.readFile(file, 'utf8'), context);
  return context.module.exports.checkToolPair;
}

for (const damage of ['header', 'unfinished', 'wrong audio']) test(`tool contract rejects nonempty ${damage} output`, { timeout: 30000 }, async () => {
  const check = await contract(), tools = toolPaths();
  let outputChecked = false;
  await assert.rejects(check(tools, async (binary, args, options) => {
    if (options?.outputFd !== undefined && damage === 'wrong audio') {
      const fixture = args[args.indexOf('-i') + 1], bytes = await fs.readFile(fixture);
      bytes.fill(0, 44); await fs.writeFile(fixture, bytes);
    }
    let actual = args;
    if (options?.outputFd !== undefined && damage === 'unfinished') actual = [...args.slice(0, -1), '-live', '1', args.at(-1)];
    const result = await run(binary, actual, options);
    if (options?.outputFd !== undefined) {
      outputChecked = true;
      if (damage === 'header') await fs.truncate(path.join(path.dirname(args[args.indexOf('-i') + 1]), 'owned-fd.mkv'), 16);
    }
    return result;
  }, parseCapabilities), { code: 'ETOOL_CONTRACT' });
  assert.equal(outputChecked, true);
});

test('Windows contract requires handle in output protocols before opening a conversion output', async () => {
  const check = await contract('win32'); let outputCreated = false;
  await assert.rejects(check(toolPaths(), async (binary, args, options) => {
    if (args.includes('-protocols')) return { stdout: 'Supported file protocols:\nInput:\n handle\nOutput:\n file\n fd\n', stderr: '' };
    if (options?.outputFd !== undefined) outputCreated = true;
    return run(binary, args, options);
  }, parseCapabilities), /handle output protocol/);
  assert.equal(outputCreated, false);
});

test('prepared tool contract verifies output and caches the tiny full decode and seek check', { timeout: 30000 }, async () => {
  const check = await contract(), tools = toolPaths(); let runs = 0;
  const execute = (...args) => { runs++; return run(...args); };
  const first = await check(tools, execute, parseCapabilities), count = runs;
  assert.ok(first.muxers.has('matroska'));
  assert.equal(await check(tools, execute, parseCapabilities), first); assert.equal(runs, count);
});
