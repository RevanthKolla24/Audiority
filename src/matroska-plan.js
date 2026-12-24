const { isPlayableStream } = require('./stream-types');
const subtitleCodecs = new Set(['ass', 'ssa', 'subrip', 'webvtt', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle']);
function matroskaPlan(probe, dropped, convertTextSubtitlesToSrt) {
  const retained = probe.streams.filter(stream => !dropped.includes(stream.index));
  const subtitleConversions = [], problems = [];
  if (!retained.some(isPlayableStream)) problems.push('Language filtering leaves no playable audio or video stream. Change the language selection before converting.');
  for (const stream of retained) {
    if (stream.codec_type === 'subtitle') {
      if (stream.codec_name === 'mov_text' && convertTextSubtitlesToSrt) subtitleConversions.push(stream.index);
      else if (!subtitleCodecs.has(stream.codec_name)) problems.push(stream.codec_name === 'mov_text' ? 'MP4 text subtitles need the explicit “Convert text subtitles to SRT” option in Settings before MKV conversion. Styling can be lost.' : `Subtitle format ${stream.codec_name || 'unknown'} cannot be safely copied to MKV.`);
    } else if (!['video', 'audio', 'attachment'].includes(stream.codec_type) || stream.codec_name === 'rawvideo') problems.push(`Stream ${stream.index} (${stream.codec_type || 'unknown'}/${stream.codec_name || 'unknown'}) cannot be safely copied to MKV. It will not be silently removed.`);
  }
  return { subtitleConversions, problems };
}
module.exports = { matroskaPlan };
