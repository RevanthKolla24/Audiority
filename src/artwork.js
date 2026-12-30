// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const { onSystemDrive } = require('./system-drive');
const os = require('node:os');
const { isAttachedPicture } = require('./stream-types');

const artworkStreams = item => item.probe.streams.filter(stream => isAttachedPicture(stream) &&
  ['mjpeg', 'png'].includes(stream.codec_name) && !(item.plan.droppedStreams || []).includes(stream.index));
function artworkTags(stream) {
  return { ...stream.tags, filename: stream.tags?.filename || `cover-${stream.index}.${stream.codec_name === 'png' ? 'png' : 'jpg'}`,
    mimetype: stream.tags?.mimetype || (stream.codec_name === 'png' ? 'image/png' : 'image/jpeg') };
}
async function prepareArtwork(item, { tools, run, signal }) {
  const streams = artworkStreams(item);
  if (!streams.length) return { entries: [], close: async () => {} };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-artwork-')).catch(onSystemDrive);
  const close = () => fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  try {
    const entries = [];
    for (const source of streams) {
      const file = path.join(directory, `${source.index}.${source.codec_name === 'png' ? 'png' : 'jpg'}`);
      await run(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-nostdin', '-n', '-i', item.file,
        '-map', `0:${source.index}`, '-c', 'copy', '-frames:v', '1', '-f', 'image2', '-update', '1', file], { signal, idleTimeoutMs: 120000 });
      entries.push({ source, file, tags: artworkTags(source) });
    }
    return { entries, close };
  } catch (error) {
    await close().catch(cleanup => { error.message += ` Temporary artwork cleanup failed: ${cleanup.message}`; });
    onSystemDrive(error);
  }
}
module.exports = { prepareArtwork, artworkStreams, artworkTags };
