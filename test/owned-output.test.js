// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { run, Engine, hashFile } = require('../src/engine');
const { ownedOutputTransport } = require('../src/owned-output');
const { captureFailure } = require('../src/failure-reports');
const { toolPaths } = require('../src/tools');
const { defaultSettings, resolveProfile } = require('../src/profiles');

test('owned stdout receives binary media directly while bounded stderr progress preserves diagnostics', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-owned-stdout-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'output'), handle = await fs.open(file, 'wx');
  const lines = [];
  try {
    const result = await run(process.execPath, ['-e', `
      require('node:fs').writeSync(1, Buffer.from([0, 255, 10, 13, 128]));
      process.stderr.write('Warning: preserved ünicode\\nout_time_');
      setTimeout(() => process.stderr.write('us=3600000000\\ntotal_size=6442450944\\nprogress=end'), 10);
    `], { outputFd: handle.fd, outputTransport: ownedOutputTransport('win32'), maxOutputBytes: 1,
      onProgressLine: line => lines.push(line) });
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Warning: preserved ünicode\n');
    assert.deepEqual(lines, ['out_time_us=3600000000', 'total_size=6442450944', 'progress=end']);
    assert.deepEqual(await fs.readFile(file), Buffer.from([0, 255, 10, 13, 128]));
    await assert.rejects(run(process.execPath, [], { outputFd: handle.fd, outputTransport: ownedOutputTransport('win32'), outputStream: new PassThrough() }), /cannot also/);
    await assert.rejects(run(process.execPath, [], { outputTransport: ownedOutputTransport('win32') }), /Invalid owned/);
  } finally { await handle.close(); }
});

test('Windows routing needs no stdout pipe or extra inherited descriptors and retains unsigned exit evidence', async () => {
  const source = await fs.readFile(path.join(__dirname, '../src/engine.js'), 'utf8');
  const child = new EventEmitter(); let options;
  child.stdout = null; child.stderr = new EventEmitter(); child.stderr.setEncoding = () => {};
  child.kill = () => {};
  const context = vm.createContext({ spawn: (_binary, _args, opts) => { options = opts; return child; }, watchParent() {}, ownedOutputTransport, Buffer, setTimeout, clearTimeout, path });
  vm.runInContext(source.slice(source.indexOf('function run('), source.indexOf('// Accepts encoder help text;')), context);
  const progress = [];
  const result = context.run('ffmpeg.exe', [], { outputFd: 91, outputTransport: ownedOutputTransport('win32'), onProgressLine: line => progress.push(line) });
  child.stderr.emit('data', 'out_time_us=3600000000\n[in#0] Invalid argument\ntotal_size=6442450944');
  child.emit('close', 4294967274, null);
  await assert.rejects(result, error => {
    assert.equal(error.code, undefined, 'EINVAL must not be misclassified as a full disk.');
    assert.deepEqual(JSON.parse(JSON.stringify(error.toolExit)), { raw: 4294967274, signed: -22, signal: '' });
    assert.match(error.message, /Invalid argument/); assert.doesNotMatch(error.message, /out_time|total_size/);
    return true;
  });
  assert.deepEqual([...options.stdio], ['ignore', 91, 'pipe']);
  assert.deepEqual(progress, ['out_time_us=3600000000', 'total_size=6442450944']);
});

test('owned stdout cancellation and oversized stderr drain the child before releasing the file', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-owned-cancel-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const mode of ['cancel', 'line', 'callback', 'tail']) {
    const file = path.join(root, mode), handle = await fs.open(file, 'wx'), controller = new AbortController();
    try {
      const script = mode === 'line' ? "process.stderr.write('x'.repeat(10000));setInterval(()=>{},1000)" :
        mode === 'tail' ? "process.stderr.write(('warning '.repeat(1000)+'\\n').repeat(20));process.stderr.write('progress=end\\n')" :
        "process.stderr.write('progress=continue\\n');setInterval(()=>require('node:fs').writeSync(1,'x'),5)";
      let tail;
      const pending = run(process.execPath, ['-e', script], { outputFd: handle.fd, outputTransport: ownedOutputTransport('win32'), signal: controller.signal,
        maxLineBytes: mode === 'line' ? 100 : 10000, onProgressLine: () => {
          if (mode === 'cancel') controller.abort();
          if (mode === 'callback') throw new Error('Progress callback failed');
        } });
      if (mode === 'tail') { tail = await pending; assert.ok(tail.stderr.length <= 24000); }
      else await assert.rejects(pending, mode === 'cancel' ? /Cancelled/ : mode === 'line' ? /stderr line exceeded/ : /callback failed/);
      const before = (await handle.stat()).size;
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.equal((await handle.stat()).size, before, 'The child must stop writing before run settles.');
      await handle.write('parent still owns the file');
    } finally { await handle.close(); }
  }
});

test('existing fd4 output and separate verification progress pipe remain usable', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-owned-fd-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'fd'), handle = await fs.open(file, 'wx'), lines = [];
  try {
    await run(process.execPath, ['-e', "const fs=require('node:fs');fs.writeSync(4,'media');fs.writeSync(3,'progress=end\\n');"], {
      outputFd: handle.fd, outputTransport: ownedOutputTransport('darwin'), onProgressLine: line => lines.push(line) });
    assert.equal(await fs.readFile(file, 'utf8'), 'media'); assert.deepEqual(lines, ['progress=end']);
  } finally { await handle.close(); }
});

test('conversion failures save progress above 32-bit boundaries before owned temporary cleanup', { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-failure-progress-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new Engine(toolPaths()), source = path.join(root, 'source.mkv');
  engine.setProfile(resolveProfile({ ...defaultSettings(), conversionMode: 'dts-ac3' }));
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '1', '-c:a', 'dca', '-strict', '-2', source]);
  const item = await engine.inspect(source), before = await hashFile(source), realRun = engine.mediaRun;
  engine.mediaRun = async (binary, args, options) => {
    if (options?.outputFd !== undefined) {
      const progress = options.onProgressLine || options.onLine;
      progress('out_time_us=3600000000'); progress('total_size=6442450944');
      throw Object.assign(new Error('Simulated write failure'), { toolExit: { raw: 4294967274, signed: -22, signal: '' } });
    }
    return realRun(binary, args, options);
  };
  const fractions = [];
  const execute = engine.mediaRun;
  engine.mediaRun = async (binary, args, options) => {
    if (options?.outputFd !== undefined) {
      const line = options.onProgressLine || options.onLine;
      line('out_time_us=900000'); line('out_time_us=800000');
    }
    return execute(binary, args, options);
  };
  await assert.rejects(engine.convert(item, root, { onProgress: value => fractions.push(value) }), error => {
    const report = captureFailure(item, error, { buildId: 'private-output-fix-test' });
    assert.equal(report.execution.lastMediaTimeSeconds, 3600); assert.equal(report.execution.outputBytes, 6442450944);
    assert.equal(report.execution.sourceBytes, item.size); assert.equal(report.execution.sourceDurationSeconds, item.duration);
    assert.equal(report.execution.outputTransport, ownedOutputTransport().name); assert.equal(report.execution.exit.signed, -22);
    assert.equal(report.execution.phase, 'conversion');
    assert.ok(report.execution.progressHistory.length <= 32);
    assert.equal(report.execution.progressHistory.at(-1).outputBytes, 6442450944);
    return true;
  });
  assert.ok(fractions.every((value, index) => index === 0 || value >= fractions[index - 1]));
  assert.equal(await hashFile(source), before);
  assert.deepEqual(await fs.readdir(root), ['source.mkv']);
});
