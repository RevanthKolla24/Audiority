// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { isDeepStrictEqual } = require('node:util');
const LIMIT = 128 * 1024;
const executionNumbers = ['lastMediaTimeSeconds', 'outputBytes', 'sourceBytes', 'sourceDurationSeconds'];
function validateExecution(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid failure execution context.');
  const result = {};
  if (value.outputTransport !== undefined) {
    if (!['owned-fd', 'windows-stdout-handle'].includes(value.outputTransport)) throw new Error('Invalid output transport.');
    result.outputTransport = value.outputTransport;
  }
  for (const field of executionNumbers) if (value[field] !== undefined) {
    if (!Number.isFinite(value[field]) || value[field] < 0 || value[field] > Number.MAX_SAFE_INTEGER || field.endsWith('Bytes') && !Number.isSafeInteger(value[field])) throw new Error('Invalid failure execution measurement.');
    result[field] = value[field];
  }
  if (value.phase !== undefined) {
    if (!['preflight', 'artwork', 'conversion', 'structure', 'integrity', 'audio', 'publication'].includes(value.phase)) throw new Error('Invalid execution phase.');
    result.phase = value.phase;
  }
  if (value.failureOperations !== undefined) {
    if (!Array.isArray(value.failureOperations) || value.failureOperations.length > 4 || value.failureOperations.some(operation => !['reading-input', 'encoding-audio', 'writing-output', 'closing-output'].includes(operation))) throw new Error('Invalid failure operations.');
    result.failureOperations = [...value.failureOperations];
  }
  if (value.progressHistory !== undefined) {
    if (!Array.isArray(value.progressHistory) || value.progressHistory.length > 32) throw new Error('Invalid progress history.');
    result.progressHistory = value.progressHistory.map(sample => {
      if (!sample || !['elapsedSeconds', 'mediaTimeSeconds', 'outputBytes', 'lastActivitySecondsAgo'].every(key => Number.isFinite(sample[key]) && sample[key] >= 0 && sample[key] <= Number.MAX_SAFE_INTEGER) || !Number.isSafeInteger(sample.outputBytes)) throw new Error('Invalid progress sample.');
      return Object.fromEntries(['elapsedSeconds', 'mediaTimeSeconds', 'outputBytes', 'lastActivitySecondsAgo'].map(key => [key, sample[key]]));
    });
  }
  if (value.exit !== undefined) {
    const exit = value.exit;
    if (!exit || !(exit.raw === null || Number.isInteger(exit.raw) && exit.raw >= -0x80000000 && exit.raw <= 0xffffffff) ||
        exit.signed !== (exit.raw > 0x7fffffff ? exit.raw - 0x100000000 : exit.raw) || typeof exit.signal !== 'string' || exit.signal.length > 64) throw new Error('Invalid tool exit context.');
    result.exit = { raw: exit.raw, signed: exit.signed, signal: exit.signal };
  }
  return result;
}
const clipped = (value, bytes) => {
  const text = String(value ?? '');
  if (Buffer.byteLength(JSON.stringify(text)) <= bytes) return text;
  let low = 0, high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(JSON.stringify(`${text.slice(0, middle)}\n[truncated]`)) <= bytes) low = middle;
    else high = middle - 1;
  }
  return `${text.slice(0, low).replace(/[\uD800-\uDBFF]$/, '')}\n[truncated]`;
};
function clippedMessage(value, bytes) {
  const text = String(value ?? '');
  if (Buffer.byteLength(JSON.stringify(text)) <= bytes) return text;
  const head = clipped(text, 4096);
  let low = 0, high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(JSON.stringify(`${head}\n[diagnostic tail]\n${text.slice(-middle)}`)) <= bytes) low = middle;
    else high = middle - 1;
  }
  return `${head}\n[diagnostic tail]\n${text.slice(-low).replace(/^[\uDC00-\uDFFF]/, '')}`;
}
// Names made only of these words say nothing about a person, and removing them would make a report
// unreadable. Numbers and words of one or two letters count as common too.
const commonWords = new Set(('the and for with from original audio video subtitle subtitles track main default forced full signs songs commentary description ' +
  'english french german spanish italian japanese chinese korean portuguese russian hindi dutch eng fre fra ger deu spa ita jpn chi zho kor por rus hin und sdh ' +
  'stereo mono surround atmos dolby digital plus truehd master lossless core dts ac3 eac3 aac flac pcm opus vorbis ass ssa srt pgs mkv mp4 ' +
  'movie movies film films show shows series season episode disc part media library videos music downloads desktop documents pictures public shared home ' +
  'users volumes private var tmp temp folders mnt drive data backup new old test sample source input output converted audiority').split(' '));
const distinctive = name => name.trim().length >= 4 && name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(word => word.length > 2 && !/^\d+$/.test(word) && !commonWords.has(word));
// Titles stored inside the media. Paths already carry the file and folder names.
function mediaTitles(item) {
  const probe = item.probe || {};
  return [probe.format, ...(probe.streams || []), ...(probe.chapters || [])].flatMap(part => [part?.tags?.title, part?.tags?.filename])
    .concat((item.plan?.tracks || []).map(track => track.title))
    .filter(title => typeof title === 'string' && distinctive(title));
}
// File names without their extension, every parent folder, and the titles.
function privateNames(paths, titles = []) {
  const names = new Set(titles);
  for (const file of paths) {
    const parts = String(file).split(/[\\/]+/);
    const base = parts.pop();
    for (const name of [...parts, path.win32.parse(base).name]) if (distinctive(name)) names.add(name);
  }
  return [...names];
}
function validateFailureReports(value) {
  if (!Array.isArray(value) || value.length > 2) throw new Error('Invalid failure history.');
  return value.map(report => {
    if (!report || report.version !== 1 || typeof report.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(report.id) || typeof report.at !== 'string' || !Number.isFinite(Date.parse(report.at)) || Buffer.byteLength(JSON.stringify(report)) > LIMIT) throw new Error('Invalid or oversized failure report.');
    for (const field of ['stage', 'verificationStage', 'message', 'code', 'appVersion', 'platform', 'arch']) if (typeof report[field] !== 'string') throw new Error('Invalid failure report text.');
    if (!Array.isArray(report.plan) || report.plan.length > 64 || !Array.isArray(report.paths) || report.paths.length > 64 || report.paths.some(file => typeof file !== 'string' || file.length > 4096)) throw new Error('Invalid failure report context.');
    const plan = report.plan.map(track => {
      if (!track || !Number.isInteger(track.index) || typeof track.action !== 'string' || typeof track.codec !== 'string' || typeof track.layout !== 'string' || !Number.isFinite(track.channels) || typeof track.keepOriginal !== 'boolean') throw new Error('Invalid failure track plan.');
      for (const field of ['sourceCodec', 'sourceFormat', 'sourceProfile', 'sourceLayout', 'bitrate']) if (track[field] !== undefined && typeof track[field] !== 'string') throw new Error('Invalid source/target audio context.');
      for (const field of ['sourceChannels', 'sampleRate']) if (track[field] !== undefined && (!Number.isFinite(track[field]) || track[field] < 0)) throw new Error('Invalid source/target audio properties.');
      return { index: track.index, action: track.action, sourceCodec: track.sourceCodec || '', sourceFormat: track.sourceFormat || '', sourceProfile: track.sourceProfile || '', sourceLayout: track.sourceLayout || '', sourceChannels: track.sourceChannels || 0, codec: track.codec, layout: track.layout, channels: track.channels, sampleRate: track.sampleRate || 0, bitrate: track.bitrate || '', keepOriginal: track.keepOriginal };
    });
    const tools = {};
    for (const name of ['ffmpeg', 'ffprobe']) {
      const tool = report.tools?.[name];
      if (!tool || typeof tool.path !== 'string' || typeof tool.version !== 'string') throw new Error('Invalid failure tool identity.');
      tools[name] = { path: tool.path, version: tool.version };
    }
    const timings = {};
    if (!report.timings || typeof report.timings !== 'object' || Array.isArray(report.timings)) throw new Error('Invalid failure timings.');
    for (const [name, seconds] of Object.entries(report.timings)) {
      if (!['conversion', 'structure', 'integrity', 'video', 'audio', 'subtitlesAndAttachments', 'publication', 'total'].includes(name) || !Number.isFinite(seconds) || seconds < 0) throw new Error('Invalid failure timings.');
      timings[name] = seconds;
    }
    const result = { version: 1, id: report.id, at: report.at, appVersion: report.appVersion, platform: report.platform, arch: report.arch, stage: report.stage, verificationStage: report.verificationStage, message: report.message, code: report.code, plan, tools, timings, paths: [...report.paths], truncated: !!report.truncated };
    if (report.buildId !== undefined) {
      if (typeof report.buildId !== 'string' || report.buildId.length > 128) throw new Error('Invalid diagnostic build identifier.');
      result.buildId = report.buildId;
    }
    if (report.execution !== undefined) result.execution = validateExecution(report.execution);
    if (report.invocation !== undefined) {
      const command = report.invocation;
      if (!command || typeof command.binary !== 'string' || command.binary.length > 4096 || !Array.isArray(command.args) || command.args.length > 512 || command.args.some(arg => typeof arg !== 'string' || Buffer.byteLength(JSON.stringify(arg)) > 4096) || Buffer.byteLength(JSON.stringify(command)) > 48 * 1024) throw new Error('Invalid tool invocation.');
      result.invocation = { binary: command.binary, args: [...command.args] };
    }
    if (report.titles !== undefined) {
      if (!Array.isArray(report.titles) || report.titles.length > 256 || report.titles.some(title => typeof title !== 'string' || title.length > 1024)) throw new Error('Invalid failure report titles.');
      result.titles = [...report.titles];
    }
    if (Buffer.byteLength(JSON.stringify(result)) > LIMIT) throw new Error('Invalid or oversized failure report.');
    return result;
  });
}
function captureFailure(item, error, { version = require('../package.json').version, buildId = require('../package.json').buildId, tools = {}, versions = {}, stage = item.status || 'Inspection' } = {}) {
  if (uniqueLegacyDiagnostic(item.diagnostic, item.failureReports) === undefined) delete item.diagnostic;
  let truncated = false;
  const clip = (value, bytes) => { const result = clipped(value, bytes); if (result !== String(value ?? '')) truncated = true; return result; };
  const tracks = item.plan?.tracks || [];
  const paths = [item.file, item.output, item.temporaryOutput, ...(item.sidecars || []).map(sidecar => sidecar.file)].filter(file => typeof file === 'string').slice(0, 64).map(file => clip(file, 4096));
  const rawMessage = [String(error.message || error), error.toolOutput].filter(Boolean).join(' '), message = clippedMessage(rawMessage, 32 * 1024);
  if (message !== rawMessage) truncated = true;
  const report = { version: 1, id: crypto.randomUUID(), at: new Date().toISOString(), appVersion: String(version), platform: process.platform, arch: process.arch, stage: clip(stage, 512), verificationStage: clip(item.verificationStage || '', 1024), message, code: clip(error.code || '', 128),
    plan: tracks.slice(0, 64).map(track => {
      const source = item.probe?.streams?.find(stream => stream.index === track.index);
      return { index: track.index, action: clip(track.action, 32), sourceCodec: clip(track.sourceCodec || source?.codec_name || '', 128), sourceFormat: clip(track.sourceFormat || '', 128), sourceProfile: clip(track.sourceProfile || source?.profile || '', 128), sourceLayout: clip(track.sourceLayout || source?.channel_layout || track.layout || '', 128), sourceChannels: Number(track.sourceChannels || source?.channels || track.channels) || 0, codec: clip(track.codec, 128), layout: clip(track.layout, 128), channels: Number.isFinite(track.channels) ? track.channels : 0, sampleRate: Number(track.sampleRate) || 0, bitrate: clip(track.bitrate || '', 64), keepOriginal: !!track.keepOriginal };
    }),
    tools: Object.fromEntries(['ffmpeg', 'ffprobe'].map(name => [name, { path: clip(tools[name] || '', 4096), version: clip(versions[name] || error.toolVersions?.[name] || 'Not yet established', 2048) }])),
    timings: Object.fromEntries(Object.entries(error.timings || {}).filter(([, seconds]) => Number.isFinite(seconds) && seconds >= 0)), paths,
    truncated: truncated || tracks.length > 64 || (item.sidecars || []).length + 3 > 64 };
  const titles = [...new Set(mediaTitles(item))];
  if (titles.length) report.titles = titles.slice(0, 256).map(title => title.slice(0, 1024));
  if (buildId !== undefined) report.buildId = clip(buildId, 128);
  const execution = {}, context = error.conversionContext || {};
  const command = error.toolInvocation || context.invocation;
  if (command && typeof command.binary === 'string' && Array.isArray(command.args)) {
    report.invocation = { binary: clip(command.binary, 4096), args: command.args.slice(0, 512).map(arg => clip(arg, 4096)) };
    if (command.args.length > 512) report.truncated = true;
    while (Buffer.byteLength(JSON.stringify(report.invocation)) > 48 * 1024) { report.invocation.args.pop(); report.truncated = true; }
  }
  if (['owned-fd', 'windows-stdout-handle'].includes(context.outputTransport)) execution.outputTransport = context.outputTransport;
  for (const field of executionNumbers) if (Number.isFinite(context[field]) && context[field] >= 0 && context[field] <= Number.MAX_SAFE_INTEGER && (!field.endsWith('Bytes') || Number.isSafeInteger(context[field]))) execution[field] = context[field];
  for (const field of ['phase', 'progressHistory']) if (context[field] !== undefined) execution[field] = context[field];
  if (error.toolOperations?.length) execution.failureOperations = error.toolOperations;
  if (error.toolExit) execution.exit = error.toolExit;
  if (Object.keys(execution).length) report.execution = validateExecution(execution);
  report.truncated ||= truncated;
  while (Buffer.byteLength(JSON.stringify(report)) > LIMIT && report.invocation?.args.length) { report.invocation.args.pop(); report.truncated = true; }
  while (Buffer.byteLength(JSON.stringify(report)) > LIMIT && report.paths.length) { report.paths.pop(); report.truncated = true; }
  while (Buffer.byteLength(JSON.stringify(report)) > LIMIT && report.plan.length) { report.plan.pop(); report.truncated = true; }
  while (Buffer.byteLength(JSON.stringify(report)) > LIMIT && report.titles?.length) { report.titles.pop(); report.truncated = true; }
  const history = validateFailureReports([...(item.failureReports || []).slice(-1), report]);
  item.failureReports = history;
  return history[history.length - 1];
}
function uniqueLegacyDiagnostic(diagnostic, reports = []) {
  if (diagnostic) {
    try { const parsed = JSON.parse(diagnostic); if (reports.some(report => isDeepStrictEqual(parsed, report))) return undefined; }
    catch { /* Unstructured legacy diagnostics remain available. */ }
  }
  return diagnostic;
}
function failureMetadata(item) {
  // The source had read errors, and the user has not yet agreed to convert past them.
  const damagedSource = item.status === 'Error' && !item.output && item.failureReports?.at(-1)?.code === 'EDAMAGED_SOURCE' && !item.trackSelection?.salvage;
  return { damagedSource, hasDiagnostic: !!item.diagnostic, failureReports: (item.failureReports || []).map(({ id, at, stage }) => ({ id, at, stage })) };
}
function sharedFailureReport(report, { includePaths = false } = {}) {
  const { titles = [], ...next } = validateFailureReports([report])[0];
  if (includePaths) return next;
  const result = redactPaths(next, next.paths, next.tools);
  // Names are removed only from free text, so fields such as the codec and stage stay as they are.
  const names = privateNames(next.paths, titles);
  for (const field of ['message', 'verificationStage']) result[field] = redactNames(result[field], names);
  if (result.invocation) result.invocation.args = result.invocation.args.map(arg => redactNames(arg, names));
  delete result.paths; result.pathsRedacted = true;
  return result;
}
// Longest first, and only whole words, so a name is never cut out of the middle of another one.
function redactNames(text, names) {
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'gu'), '<NAME>');
  }
  return text;
}
function redactPaths(value, paths, tools = {}) {
  const replacements = new Map();
  const remember = (file, token) => {
    if (!file) return;
    for (const variant of [file, file.replaceAll('\\', '/'), file.replaceAll('\\', '\\\\'), path.basename(file), path.win32.basename(file)]) if (variant.length > 1) replacements.set(variant, token);
  };
  paths.forEach((file, i) => remember(file, `<MEDIA_${i + 1}>`));
  for (const name of ['ffmpeg', 'ffprobe']) remember(tools[name]?.path, `<${name.toUpperCase()}>`);
  replacements.set(os.homedir(), '<HOME>');
  const ordered = [...replacements].sort(([a], [b]) => b.length - a.length);
  const redact = text => {
    for (const [value, token] of ordered) text = text.split(value).join(token);
    // A slash inside [in#0/matroska,webm @ ...] or [aost#0:1/ac3 @ ...]
    // is a tool context, not a path. Keep the diagnostic after a path's colon.
    return text.replace(/(?:file:\/\/)?[A-Za-z]:[\\/][^\r\n"<>|]*?(?=: |[\r\n"<>|]|$)/g, '<PATH>')
      .replace(/\\\\[^\r\n"<>|]+?(?=: |[\r\n"<>|]|$)/g, '<PATH>')
      .replace(/(?<![\w:/])\/\/[^\s/]+\/[^\r\n"<>|]*?(?=: |[\r\n"<>|]|$)/g, '<PATH>')
      .replace(/(?<![\w\/#])(?:file:\/\/)?\/(?!\/)[^\r\n"<>|]*?(?=: |[\r\n"<>|]|$)/g, '<PATH>');
  };
  const walk = value => typeof value === 'string' ? redact(value) : Array.isArray(value) ? value.map(walk) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry)])) : value;
  return walk(value);
}
module.exports = { privateNames, mediaTitles, redactNames, FAILURE_REPORT_LIMIT: LIMIT, validateFailureReports, captureFailure, sharedFailureReport, failureMetadata, redactPaths, uniqueLegacyDiagnostic };
