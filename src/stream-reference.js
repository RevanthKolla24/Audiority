const { PassThrough } = require('node:stream');
const { packetTiming } = require('./stream-timing');

// A conditional source-only remux establishes the same packet representation
// used by Matroska. Bytes flow through a bounded pipe, never a reference movie.
async function streamReference(item, entries, { tools, run, signal, fingerprints, timelines, onVerification = () => {} }) {
  const controller = new AbortController(), abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
  const pipe = new PassThrough({ highWaterMark: 256 * 1024 });
  const indices = entries.map((_, index) => index), hashes = fingerprints(indices);
  const timing = packetTiming(indices, entries.flatMap((entry, index) => entry.type === 'subtitle' ? [index] : []));
  const headers = new Map();
  const args = ['-v', 'error', '-nostdin', '-copyts', '-i', item.file, ...entries.flatMap(entry => ['-map', `0:${entry.source.index}`]), '-c', 'copy'];
  entries.filter(entry => entry.type === 'subtitle').forEach((_entry, ordinal) => args.push(`-c:s:${ordinal}`, 'subrip'));
  args.push('-progress', 'pipe:3', '-nostats', '-f', 'matroska', 'pipe:1');
  let failure, packets = 0, reported = 0;
  const track = async promise => {
    try { const result = await promise; if (result.stderr.trim()) throw new Error(`Reference verification reported a media error: ${result.stderr.trim()}`); return result; }
    catch (error) { failure ||= error; controller.abort(); throw error; }
  };
  try {
    const results = await Promise.allSettled([
      track(run(tools.ffmpeg, args, { signal: controller.signal, outputStream: pipe, idleTimeoutMs: 120000, onProgressLine: line => { if (line.startsWith('progress=')) onVerification('Checking normalized source reference'); } })),
      track(run(tools.ffprobe, ['-v', 'error', '-show_streams', '-show_packets', '-show_data_hash', 'sha256', '-show_entries',
        'stream=index,codec_name,width,height,pix_fmt,extradata_hash,color_range,color_space,color_transfer,color_primaries:stream_tags=:stream_disposition=:stream_side_data=:packet=stream_index,pts_time,dts_time,duration_time,data_hash:packet_side_data=', '-of', 'compact=p=1:nk=0', 'pipe:0'], {
        // The producer owns the inactivity timeout. Sparse subtitles may take
        // minutes to reach the reader while the producer continues working.
        signal: controller.signal, inputStream: pipe, onLine: line => {
          if (line.startsWith('packet|')) {
            hashes.packet(line); timing.packet(line); packets++;
            const fields = Object.fromEntries(line.slice(7).split('|').map(field => { const at = field.indexOf('='); return [field.slice(0, at), field.slice(at + 1)]; }));
            if (entries[Number(fields.stream_index)]?.type === 'audio' && timelines) {
              const time = name => fields[name] === undefined || fields[name] === 'N/A' ? null : Number(fields[name]);
              return timelines.append(`normalized-packet-${fields.stream_index}`, [time('pts_time'), time('dts_time')]);
            }
            if (Date.now() - reported >= 1000) { reported = Date.now(); onVerification(`Checking normalized source reference · ${packets.toLocaleString()} packets checked`); }
          } else if (line.startsWith('stream|')) {
            const fields = Object.fromEntries(line.slice(7).split('|').map(field => { const at = field.indexOf('='); return [field.slice(0, at), field.slice(at + 1)]; }));
            for (const field of ['width', 'height']) if (fields[field] !== undefined) fields[field] = Number(fields[field]);
            for (const field of ['color_range', 'color_space', 'color_transfer', 'color_primaries']) if (fields[field] === 'unknown') delete fields[field];
            headers.set(Number(fields.index), fields);
          }
        }
      }))
    ]);
    if (failure) throw failure;
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    onVerification('Checking normalized source reference', { done: true });
    return { headers, hashes: hashes.finish(), timing: timing.finish() };
  } finally { pipe.destroy(); signal?.removeEventListener('abort', abort); }
}
// ADTS AAC and transport-stream PGS change packet framing during a legitimate
// Matroska copy. Hash the explicit filtered source representation. framehash
// avoids a second full movie and does not require AAC container extradata.
async function filteredReference(item, entries, { tools, run, signal, fingerprints, timelines, onVerification = () => {} }) {
  const indices = entries.map((_, index) => index), hashes = fingerprints(indices), timing = packetTiming(indices);
  const timebases = new Map();
  let audio = 0, subtitles = 0, packets = 0, reported = 0;
  const args = ['-v', 'error', '-nostdin', '-xerror', '-copyts', '-i', item.file, ...entries.flatMap(entry => ['-map', `0:${entry.source.index}`]), '-c', 'copy'];
  for (const entry of entries) {
    if (entry.type === 'audio') args.push(`-bsf:a:${audio++}`, 'aac_adtstoasc');
    else args.push(`-bsf:s:${subtitles++}`, 'pgs_frame_merge');
  }
  args.push('-progress', 'pipe:3', '-nostats', '-f', 'framehash', '-hash', 'sha256', 'pipe:1');
  const result = await run(tools.ffmpeg, args, { signal, idleTimeoutMs: 120000, onProgressLine: line => { if (line.startsWith('progress=')) onVerification('Checking normalized source reference'); }, onLine: line => {
    const tb = line.match(/^#tb\s+(\d+):\s*(\d+)\/(\d+)/);
    if (tb) { timebases.set(Number(tb[1]), Number(tb[2]) / Number(tb[3])); return; }
    if (!line.trim() || line.startsWith('#')) return;
    const fields = line.split(',').map(value => value.trim());
    const index = Number(fields[0]), timebase = timebases.get(index), hash = fields[5];
    if (!entries[index] || !(timebase > 0) || !/^[a-f0-9]{64}$/i.test(hash)) throw new Error('Verification failed: malformed filtered source reference.');
    const pts = Number(fields[2]) * timebase, dts = Number(fields[1]) * timebase, duration = Number(fields[3]) * timebase;
    if (![pts, duration].every(Number.isFinite)) throw new Error('Verification failed: filtered source timestamps unavailable.');
    const packet = `stream_index=${index}|pts_time=${pts}${duration > 0 ? `|duration_time=${duration}` : ''}|data_hash=SHA256:${hash}`;
    hashes.packet(packet); timing.packet(packet); packets++;
    if (Date.now() - reported >= 1000) { reported = Date.now(); onVerification(`Checking normalized source reference · ${packets.toLocaleString()} packets checked`); }
    return timelines.append(`reference-${entries[index].type === 'audio' ? 'packet' : 'subtitle'}-${index}`,
      entries[index].type === 'audio' ? [pts, Number.isFinite(dts) ? dts : null] : [pts, duration > 0 ? duration : null]);
  } });
  if (result.stderr.trim()) throw new Error(`Verification failed: filtered reference reported a media error. ${result.stderr.trim()}`);
  onVerification('Checking normalized source reference', { done: true });
  return { hashes: hashes.finish(), timing: timing.finish() };
}
module.exports = { streamReference, filteredReference };
