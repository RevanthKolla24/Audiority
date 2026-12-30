// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { captureFailure, sharedFailureReport, validateFailureReports, FAILURE_REPORT_LIMIT } = require('../src/failure-reports');
const { saveQueue, loadQueue } = require('../src/app-state');

test('failure history survives queue snapshots, renderer reload and retry without later edits leaking into saved data', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-failure-history-'));
  try {
    const item = { id: 'job', file: path.join(root, 'source.mkv'), status: 'Error', verificationStage: 'Checking copied audio', plan: { tracks: [], warnings: [], needsConversion: true } };
    for (const message of ['first attempt', 'second attempt', 'third attempt']) captureFailure(item, new Error(message));
    assert.deepEqual(item.failureReports.map(report => report.message), ['second attempt', 'third attempt']);
    const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
    const items = new Map([[item.id, item]]);
    let published;
    const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} }, items, structuredClone, createQueueWriter: require('../src/queue-writer').createQueueWriter, snapshotQueue: require('../src/queue-writer').snapshotQueue, saveQueue, app: { getPath: () => root }, send: (_type, data) => { published = data.item; }, audioOutputPreview: () => ({ blocked: false, outputs: [] }) });
    vm.runInContext(`const queuePersistence = createQueueWriter({ snapshot: () => snapshotQueue(items), write: data => saveQueue(app.getPath('userData'), data) });\n${main.slice(main.indexOf('function persistQueue('), main.indexOf('function send('))}`, context);
    const saving = vm.runInContext('persistQueue(true)', context);
    item.failureReports[1].message = 'later edit'; await saving;
    const saved = (await loadQueue(root)).state.items[0];
    assert.equal(saved.failureReports[1].message, 'third attempt');
    assert.equal(saved.verificationStage, 'Checking copied audio');
    vm.runInContext(main.slice(main.indexOf('function publishItem('), main.indexOf('app.whenReady()')), context);
    item.status = 'Converting'; context.running = true; context.item = item;
    vm.runInContext('publishItem(item)', context);
    assert.equal(published.status, 'Converting');
    assert.equal(published.failureReports.length, 2); assert.equal(published.diagnostic, item.diagnostic);
    assert.equal(published.verificationStage, 'Checking copied audio');
    item.status = 'Publishing'; item.output = path.join(root, 'published.mkv'); item.publicationIntent = {};
    vm.runInContext('publishItem(item)', context);
    assert.equal(published.status, 'Publishing', 'Renderer reload must not claim Complete before finalization finishes.');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('failure exports redact POSIX/Windows paths and filenames, and include them only when explicitly requested', () => {
  const source = '/Users/private-owner/Movies/Personal Movie.mkv';
  const windows = 'C:\\Users\\private-owner\\Movies\\Private Commentary.ass';
  const item = { file: source, status: 'Error', temporaryOutput: windows, plan: { tracks: [{ index: 1, action: 'encode', sourceCodec: 'flac', sourceLayout: '7.1', sourceChannels: 8, codec: 'ac3', layout: 'stereo', channels: 2, sampleRate: 48000, title: 'Private title' }] } };
  const report = captureFailure(item, Object.assign(new Error(`Cannot read ${source}\nCannot copy ${windows}\nAlternate C:/Users/private-owner/Movies/Private Commentary.ass`), { code: 'EIO' }), { tools: { ffmpeg: '/Users/private-owner/tools/ffmpeg', ffprobe: 'C:\\Users\\private-owner\\tools\\ffprobe.exe' } });
  const text = JSON.stringify(sharedFailureReport(report));
  for (const secret of ['private-owner', 'Personal Movie', 'Private Commentary', 'Private title', '/Users/', 'C:/Users/']) assert.equal(text.includes(secret), false, secret);
  assert.equal(sharedFailureReport(report).pathsRedacted, true);
  assert.equal(report.plan[0].sourceCodec, 'flac');
  assert.equal(report.plan[0].sourceChannels, 8);
  assert.equal(report.plan[0].sampleRate, 48000);
  assert.equal(sharedFailureReport(report, { includePaths: true }).paths[0], source);
  assert.equal(sharedFailureReport(report, { includePaths: true }).message, report.message);
  assert.equal(report.paths[0], source, 'Redaction must not mutate locally retained evidence.');
});

test('failure records are bounded, explicitly truncated and reject malformed saved history', () => {
  const item = { file: '/source.mkv', status: 'Error', plan: { tracks: Array.from({ length: 100 }, (_, index) => ({ index, action: 'encode', codec: 'ac3', channels: 2, layout: 'stereo' })) } };
  const report = captureFailure(item, new Error('日本語'.repeat(100000)));
  assert.equal(report.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(report)) <= FAILURE_REPORT_LIMIT);
  assert.equal(report.plan.length, 64);
  const controlCharacters = captureFailure(item, new Error('\0'.repeat(100000)));
  assert.ok(Buffer.byteLength(JSON.stringify(controlCharacters)) <= FAILURE_REPORT_LIMIT);
  assert.equal(controlCharacters.truncated, true);
  const tail = captureFailure(item, new Error('Tool ffmpeg.exe failed.\n' + '日本語 warning\n'.repeat(30000) + '[out#0/matroska @ 000001] Error closing file: Invalid argument'));
  assert.ok(tail.message.startsWith('Tool ffmpeg.exe failed.'));
  assert.ok(tail.message.endsWith('Error closing file: Invalid argument'));
  assert.ok(Buffer.byteLength(JSON.stringify(tail)) <= FAILURE_REPORT_LIMIT);
  for (const malformed of [[report, report, report], [{ ...report, tools: null }], [{ ...report, message: 'x'.repeat(FAILURE_REPORT_LIMIT) }], [{ ...report, timings: { total: Infinity } }]]) assert.throws(() => validateFailureReports(malformed));
});

test('selected-report export returns the previewed attempt and validates export options', async () => {
  const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  const item = { id: 'job', file: path.join(os.tmpdir(), 'private-source.mkv'), status: 'Error', plan: { tracks: [] } };
  const first = captureFailure(item, new Error('first failure'));
  captureFailure(item, new Error('second failure'));
  const handlers = {}, writes = [];
  const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} }, window: {}, items: new Map([['job', item]]), sharedFailureReport, handle: (name, handler) => { handlers[name] = handler; }, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: '/chosen/report.json' }) }, fs: { writeFile: async (...args) => writes.push(args) } });
  vm.runInContext(main.slice(main.indexOf('  const diagnosticReport ='), main.indexOf('  const appearanceState =')), context);
  const preview = await handlers['get-diagnostics']({ jobId: 'job', reportId: first.id });
  await handlers['export-diagnostics']({ jobId: 'job', reportId: preview.reportId, includePaths: false });
  assert.equal(JSON.parse(writes[0][1]).message, 'first failure');
  assert.deepEqual(JSON.parse(writes[0][1]), JSON.parse(JSON.stringify(preview.report)));
  await assert.rejects(handlers['get-diagnostics']({ jobId: 'job', includePaths: 'yes' }), /Invalid/);
  await assert.rejects(handlers['get-diagnostics']({ jobId: 'unknown' }), /no longer/);
});

test('execution measurements and private build identity survive persistence without exposing paths', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-execution-report-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const item = { id: 'job', file: path.join(root, 'Private movie.mkv'), status: 'Error', plan: { tracks: [] } };
  const error = Object.assign(new Error(`Cannot write ${item.file}`), {
    toolExit: { raw: 4294967274, signed: -22, signal: '' },
    conversionContext: { outputTransport: 'windows-stdout-handle', lastMediaTimeSeconds: 3600.125,
      outputBytes: 6442450944, sourceBytes: 65000000000, sourceDurationSeconds: 6402.52 }
  });
  const report = captureFailure(item, error, { buildId: 'local-windows-output-fix-20261217' });
  await saveQueue(root, new Map([[item.id, item]]));
  const saved = (await loadQueue(root)).state.items[0].failureReports[0];
  assert.deepEqual(saved, report);
  const exported = sharedFailureReport(saved);
  assert.deepEqual(exported.execution, report.execution); assert.equal(exported.buildId, report.buildId);
  assert.doesNotMatch(JSON.stringify(exported), /Private movie|audiority-execution-report/);
  const legacy = { ...report }; delete legacy.execution; delete legacy.buildId;
  assert.equal(validateFailureReports([legacy])[0].execution, undefined);
  for (const execution of [null, [], { outputBytes: -1 }, { outputBytes: 1.5 }, { lastMediaTimeSeconds: Infinity },
    { outputTransport: 'unknown' }, { exit: { raw: 4294967274, signed: 4294967274, signal: '' } },
    { exit: { raw: null, signed: 0, signal: '' } }]) assert.throws(() => validateFailureReports([{ ...report, execution }]));
  assert.throws(() => validateFailureReports([{ ...report, buildId: 'x'.repeat(129) }]));
});

test('redacted reports preserve FFmpeg contexts and errors while removing known and unlisted paths', () => {
  const { redactPaths } = require('../src/failure-reports');
  const message = '[in#0/matroska,webm @ 000001] Error during demuxing: Invalid argument\n' +
    '[out#0/matroska @ 000002] Error writing trailer: Invalid argument\n' +
    '[out#0/matroska @ 000002] Error closing file: Invalid argument\n' +
    '[aost#0:11/ac3 @ 000003] Error while encoding: Invalid argument\n' +
    'Cannot open "C:\\Users\\secret-owner\\Movies\\Private Movie.mkv": Access denied\n' +
    'Cannot read /Volumes/Private Drive/Personal Movie.mkv: Input/output error\n' +
    'Cannot read \\\\private-server\\private-share\\Private Movie.mkv: Input/output error';
  const redacted = redactPaths(message, []);
  for (const diagnostic of message.split('\n').slice(0, 4)) assert.ok(redacted.includes(diagnostic));
  for (const secret of ['secret-owner', 'Private Movie', '/Volumes/', 'private-server', 'Personal Movie', 'private-share']) assert.equal(redacted.includes(secret), false, secret);
  assert.ok(redacted.includes('Access denied')); assert.ok(redacted.includes('Input/output error'));
  assert.equal(redactPaths('DTS 96/24 and 5.1(side)', []), 'DTS 96/24 and 5.1(side)');
  const item = { file: '/private/movie.mkv', plan: { tracks: [] } };
  const report = captureFailure(item, Object.assign(new Error(message), {
    conversionContext: { phase: 'conversion', progressHistory: [{ elapsedSeconds: 803, mediaTimeSeconds: 872, outputBytes: 9000000000, lastActivitySecondsAgo: 0 },
      { elapsedSeconds: 1754, mediaTimeSeconds: 872, outputBytes: 9000000000, lastActivitySecondsAgo: 951 }] },
    toolOperations: ['reading-input', 'writing-output', 'closing-output']
  }));
  const shared = sharedFailureReport(report);
  assert.deepEqual(shared.execution, report.execution);
  assert.ok(shared.message.includes('Error during demuxing: Invalid argument'));
  for (const execution of [{ phase: 'unknown' }, { failureOperations: ['guessed-drive-corruption'] }, { progressHistory: Array(33).fill({}) },
    { progressHistory: [{ elapsedSeconds: -1 }] }]) assert.throws(() => validateFailureReports([{ ...report, execution }]));
});

test('an unreadable file explains itself in one sentence, and only the failure report carries the tool output', async t => {
  const { Engine } = require('../src/engine');
  const { toolPaths } = require('../src/tools');
  const { newProfileSettings, resolveProfile, validateSettings } = require('../src/profiles');
  const { preferencesDefaults } = require('../src/app-state');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-unreadable-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = toolPaths(null), engine = new Engine(tools);
  let failure;
  for (const [name, content] of [['Empty.mkv', ''], ['Text pretending.mkv', 'not a movie']]) {
    const file = path.join(root, name);
    await fs.writeFile(file, content);
    failure = await engine.inspect(file).then(() => assert.fail('inspected'), error => error);
    assert.equal(failure.message, 'This file can’t be read. It may be damaged or still downloading.');
    const item = { file, status: 'Error', plan: { tracks: [] } };
    const report = sharedFailureReport(captureFailure(item, failure, { tools }));
    assert.match(report.message, /^This file can’t be read\..*Tool <FFPROBE> exited with .*(Invalid data found|EBML header parsing failed)/s);
    assert.ok(!JSON.stringify(report).includes(root) && !JSON.stringify(report).includes(name), JSON.stringify(report));
  }
  // The same kind of error from a later step is still recognised as damage.
  const whole = path.join(root, 'whole.mkv');
  await require('../src/engine').run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'flac', whole]);
  const preferences = preferencesDefaults();
  engine.setProfile(resolveProfile(validateSettings({ ...newProfileSettings(), rules: [{ source: '*', scope: 'any', target: 'ac3' }] }))); engine.setPreferences(preferences);
  const item = await engine.inspect(whole);
  engine.verifyCopiedStreams = async () => { throw failure; };
  await assert.rejects(engine.convert(item, root, { preferences }), { code: 'EDAMAGED_SOURCE' });
});
