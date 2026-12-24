// Matroska may expose copied artwork as ordinary video. Classify it from the
// source disposition, never from the output flags or a one-frame heuristic.
function isAttachedPicture(stream) { return stream.codec_type === 'video' && stream.disposition?.attached_pic === 1; }
function isTimedVideo(stream) { return stream.codec_type === 'video' && !isAttachedPicture(stream); }
function isPlayableStream(stream) { return stream.codec_type === 'audio' || isTimedVideo(stream); }
module.exports = { isAttachedPicture, isTimedVideo, isPlayableStream };
