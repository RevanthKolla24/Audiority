// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * policy.js
 * Chooses copy, core extraction or encoding without writing media. Engine.js supplies probe/capability data; profiles.js supplies playback constraints. Guide: classification; defaults; profile rules; whole-file plans.
 */
const LOSSLESS = new Set(['flac', 'alac', 'truehd', 'mlp', 'ape', 'tta', 'mp4als', 'shorten', 'tak', 'wmalossless']);
const LOSSY = new Set(['aac', 'mp3', 'mp2', 'mp1', 'opus', 'vorbis', 'musepack7', 'musepack8', 'speex', 'wmav1', 'wmav2', 'wmapro', 'amr_nb', 'amr_wb', 'ac4', 'atrac3', 'atrac3p', 'ac3', 'eac3']);
const { audioLayout } = require('./audio-formats');
const { audioPrecision } = require('./audio-properties');
const { sourceFormat } = require('./profiles');
const { fitLayout } = require('./speaker-layouts');

function classify(stream) {
  const codec = stream.codec_name || '';
  // WavPack can be hybrid; absent a reliable lossless flag, retain it.
  if (codec === 'wavpack') return 'unknown';
  if (codec === 'dts') return /Master|MA\b/i.test(stream.profile || '') ? 'lossless' : 'lossy';
  if (codec.startsWith('pcm_') || LOSSLESS.has(codec)) return 'lossless';
  return LOSSY.has(codec) ? 'lossy' : 'unknown';
}

// Resolve scope precedence once for both action selection and request blocking.
function effectiveRule(stream, profile) {
  if (profile?.conversionMode === 'dts-ac3') return stream.codec_name === 'dts' ? { source: sourceFormat(stream), scope: 'any', target: 'ac3' } : null;
  if (profile?.conversionMode === 'dts-core' || profile?.excludedFormats?.includes(sourceFormat(stream))) return null;
  const layout = audioLayout(stream);
  const scope = Number(stream.channels) === 2 && layout === 'stereo' ? 'stereo' : 'surround';
  const matches = (profile?.rules || []).filter(rule => (rule.source === sourceFormat(stream) || rule.source === '*') && (rule.scope === scope || rule.scope === 'any'));
  return matches.find(rule => rule.source === sourceFormat(stream) && rule.scope === scope) || matches.find(rule => rule.source === sourceFormat(stream)) || matches.find(rule => rule.scope === scope) || matches[0];
}

function planTrack(stream, capabilities, profile) {
  const track = planTrackAction(stream, capabilities, profile);
  track.sourceFormat = sourceFormat(stream);
  track.sourceProfile = stream.profile || '';
  const rule = effectiveRule(stream, profile);
  if (profile?.systemExplanation && profile.layoutPolicy !== 'legacy') track.reason += ` ${profile.systemExplanation}`;
  if (profile?.conversionMode === 'playback' && profile.layoutPolicy === 'fixed' && track.action === 'copy' &&
      track.layout !== profile.speakerLayout) {
    // A layout difference alone is informational; preserve compatibility warnings.
    track.reason += ` Fixed-layout exception: this original remains ${track.layout || 'unknown layout'}, not ${profile.speakerLayout}. No upmix or override of exclusions/keep rules is performed; playback-system handling may still be required.`;
  }
  const explicit = profile?.conversionMode === 'dts-core' && sourceFormat(stream) === 'dtshd' || rule && !['auto', 'copy'].includes(rule.target);
  if (explicit && track.compatibility === 'unresolved') track.blocked = true;
  if (['manual', 'dts-ac3'].includes(profile?.conversionMode) && track.action !== 'copy') {
    track.compatibility = 'playback-unconfirmed';
    track.reason += ' Explicit output request; playback compatibility is not confirmed.';
  }
  if (track.action !== 'copy') track.keepOriginal = !!profile?.keepOriginal;
  return track;
}

function planTrackAction(stream, capabilities, profile) {
  if (profile) return planProfileTrack(stream, capabilities, profile);
  const codec = stream.codec_name || 'unknown';
  const channels = Number(stream.channels);
  const layout = stream.channel_layout;
  const base = { index: stream.index, sourceCodec: codec, channels, layout, language: stream.tags?.language || 'und', title: stream.tags?.title || '', action: 'copy', codec, reason: '' };
  if (['dts', 'ac3', 'eac3'].includes(codec)) return { ...base, reason: 'Already compatible; copied without re-encoding.' };
  if (codec.startsWith('pcm_') && channels === 2) return { ...base, reason: 'Already PCM stereo; copied unchanged.' };
  if (!Number.isInteger(channels) || channels < 1 || !layout) return { ...base, warning: true, reason: 'Unknown channel layout; retained to prevent channel loss.' };
  const type = classify(stream);
  if (type === 'unknown') return { ...base, warning: true, reason: 'Unknown or ambiguous compression type; retained rather than guessed.' };
  if (channels === 2 && layout === 'stereo') {
    const bits = audioPrecision(stream);
    const floating = stream.sample_fmt?.startsWith('flt') || stream.sample_fmt?.startsWith('dbl');
    const target = floating && type === 'lossless' ? (bits > 32 ? 'pcm_f64le' : 'pcm_f32le') : bits <= 16 ? 'pcm_s16le' : bits <= 24 ? 'pcm_s24le' : 'pcm_s32le';
    return { ...base, action: 'encode', codec: target, reason: 'PCM stereo avoids an additional lossy encode. Decoding cannot restore prior losses.' };
  }
  const encoder = type === 'lossless' ? 'dca' : 'ac3';
  const cap = capabilities[encoder];
  // AC-3 signals side-surround for these modes even when its encoder accepts
  // back-surround input. Preserve the original rather than relabel speakers.
  if (encoder === 'ac3' && ['quad', '5.0', '5.1'].includes(layout)) return { ...base, warning: true, reason: 'Dolby Digital would signal side-surround instead of this back-surround layout; original retained.' };
  if (!cap || !cap.layouts.includes(layout)) return { ...base, warning: true, reason: `${encoder === 'dca' ? 'DTS' : 'Dolby Digital'} cannot encode this exact layout in this build; original retained.` };
  const sourceRate = Number(stream.sample_rate);
  const rate = cap.rates.includes(sourceRate) ? sourceRate : cap.rates.includes(48000) ? 48000 : cap.rates[0];
  if (!rate) return { ...base, warning: true, reason: 'Encoder sample-rate support is unknown; original retained.' };
  return { ...base, action: 'encode', codec: encoder, sampleRate: rate, bitrate: encoder === 'dca' ? '1411200' : channels === 1 ? '192k' : channels <= 2 ? '384k' : '640k', reason: `${type === 'lossless' ? 'Lossless source → high-bitrate DTS (lossy)' : 'Lossy source → Dolby Digital'}; same channel layout.${rate !== sourceRate ? ` Resampled to ${rate} Hz.` : ''}` };
}

// Layouts FFmpeg mixes to 5.1(side) with every source speaker still audible (test/surround-fit.test.js).
// Other layouts go through speaker-layouts.js.
const MIXES_TO_51 = new Set(['6.0', 'hexagonal', '6.1', '6.1(back)', '7.0', '7.0(front)', '7.1', '7.1(wide)', '7.1(wide-side)', 'octagonal', '5.1.2', '5.1.4', '7.1.2', '7.1.4']);
// Dolby Digital and DTS name the two rear speakers "side". Every channel stays separate.
const REAR_TO_SIDE = { '5.1': '5.1(side)', '5.0': '5.0(side)', quad: 'quad(side)' };
// The usual meaning of a track that states only its channel count.
const USUAL_LAYOUTS = { 3: '3.0', 4: '4.0', 5: '5.0', 6: '5.1', 7: '6.1', 8: '7.1' };

// Accepts source/capabilities/profile; applies exclusions, explicit rules, core preference and approved downmixing to return an action.
function planProfileTrack(stream, capabilities, profile) {
  const codec = stream.codec_name || 'unknown';
  const format = sourceFormat(stream);
  let channels = Number(stream.channels);
  let layout = audioLayout(stream);
  const base = { index: stream.index, sourceCodec: codec, channels, layout, language: stream.tags?.language || 'und', title: stream.tags?.title || '', action: 'copy', codec, reason: '', compatibility: 'unresolved' };
  const unresolved = reason => ({ ...base, warning: true, reason: `Unresolved compatibility: ${reason} Original retained; playback is not guaranteed.` });
  if (profile.conversionMode === 'dts-ac3' && codec !== 'dts') return { ...base, compatibility: 'unchanged', reason: 'DTS → Dolby Digital mode: non-DTS audio is copied unchanged; playback support is not inferred.' };
  if (profile.conversionMode === 'dts-core') {
    if (format !== 'dtshd') return { ...base, compatibility: 'unchanged', reason: 'DTS-core-only mode: this non-DTS-HD track is copied unchanged; playback support is not inferred.' };
    const core = stream.audiorityCore;
    if (!core || !Number.isInteger(core.channels) || core.channels < 1 || core.channels > 6 || !core.layout || !(core.sampleRate > 0 && core.sampleRate <= 48000)) return unresolved('DTS core extraction explicitly requested, but no suitable core was verified. No substitute encode will be used.');
    return { ...base, action: 'extract', codec: 'dts', channels: core.channels, layout: core.layout, sourceChannels: channels, sourceLayout: layout, sampleRate: core.sampleRate, compatibility: 'playback-unconfirmed', reason: `Extract existing DTS core (${core.layout}); no additional lossy encoding. Playback compatibility is not confirmed.` };
  }
  let isStereo = channels === 2 && layout === 'stereo';
  const bits = audioPrecision(stream);
  const floating = !/^pcm_s(?:16|24|32)le$/.test(codec);
  const withinPcm = isStereo && !floating && bits <= profile.pcmBits && Number(stream.sample_rate) <= profile.pcmRate;
  const maxChannels = { dts: 6, ac3: 6, eac3: 8, dtshd: 8, truehd: 8, pcm: 2 };
  const sourceRate = Number(stream.sample_rate);
  const rateCeilings = { dts: 48000, ac3: 48000, eac3: 48000, dtshd: 192000, truehd: 192000 };
  const supported = profile.supported.includes(format) && channels > 0 && channels <= (maxChannels[format] || 8) && (format !== 'pcm' || withinPcm) && sourceRate > 0 && sourceRate <= (rateCeilings[format] || profile.pcmRate);
  const rule = effectiveRule(stream, profile);
  if (profile.conversionMode === 'manual' && (profile.excludedFormats?.includes(format) || rule?.target === 'copy' || !rule && profile.manualFallback === 'copy')) return { ...base, compatibility: 'unchanged', reason: 'Copied unchanged by the format rules. Playback compatibility is not confirmed.' };
  if (profile.excludedFormats?.includes(format)) return { ...base, compatibility: supported ? 'supported' : 'unresolved', warning: !supported, reason: 'Excluded from conversion by this profile; copied unchanged.' + (!supported ? ' Playback compatibility is not confirmed.' : '') };
  if (rule?.target === 'copy') return supported ? { ...base, compatibility: 'supported', reason: 'Custom keep-original rule; supported by configured playback profile.' } : unresolved('custom keep-original rule conflicts with configured capabilities.');
  const forced = rule && rule.target !== 'auto' ? rule.target : null;
  const downmix = profile.allowDownmix && profile.downmixRules?.find(r => r.source === layout);
  if (profile.conversionMode === 'playback' && profile.layoutPolicy === 'fixed') {
    const limit = require('./system-audio-policy').speakerCounts[profile.speakerLayout];
    if (channels > limit && !downmix) return unresolved('source speaker layout has no approved mapping to the installed speakers; no positional guessing is allowed.');
    if (channels === limit && layout !== profile.speakerLayout) return unresolved('source speaker positions differ from the fixed target; equal channel counts do not justify relabeling.');
  }
  // Keep old profiles readable, but never silently manufacture a center speaker.
  if (downmix && layout === '6.1(front)' && downmix.target !== 'stereo') return unresolved('6.1(front) has no discrete center; choose stereo or retain the original instead of a center-equipped output.');
  if (!forced && !downmix && profile.preserve && supported) return { ...base, compatibility: 'supported', reason: 'Supported by configured receiver/playback path; copied unchanged.' };
  // Fitting surround into the requested format never costs the original: retainOriginal()
  // keeps it whenever channels are combined or the layout had to be assumed.
  const canFit = profile.fitSurround && !downmix && ['ac3', 'dts'].includes(forced) && ['manual', 'dts-ac3'].includes(profile.conversionMode);
  const assumedLayout = canFit && !layout && Object.hasOwn(USUAL_LAYOUTS, channels);
  if (assumedLayout) layout = USUAL_LAYOUTS[channels];
  // Two channels made for headphones or a matrix decoder still play as ordinary left and right.
  const plainStereo = profile.fitSurround && forced && ['manual', 'dts-ac3'].includes(profile.conversionMode) && ['binaural', 'downmix'].includes(layout);
  const sourceLayout = layout, mixes = canFit && MIXES_TO_51.has(layout);
  if (plainStereo) { layout = 'stereo'; isStereo = true; }
  const held = canFit && (mixes || Object.hasOwn(REAR_TO_SIDE, layout) || capabilities[forced === 'dts' ? 'dca' : 'ac3']?.layouts.includes(layout));
  const placed = canFit && layout && !held ? fitLayout(layout, channels) : null;
  const fit = mixes || !!placed?.combines;
  if (!Number.isInteger(channels) || channels < 1 || !layout) return unresolved('unknown channel layout; no downmix or layout guessing allowed.');
  if (profile.conversionMode === 'dts-ac3' && channels > 6 && !downmix && !fit && !placed) return unresolved(`Dolby Digital supports up to 5.1. Enable an explicit downmix rule for ${layout} before converting; the original DTS track will also be retained.`);
  const core = stream.audiorityCore;
  if (format === 'dtshd' && profile.extractDtsCore && (profile.allowed.includes('dts') || forced === 'dts' && profile.conversionMode === 'manual') && (!forced || forced === 'dts') && core && core.channels > 0 && core.channels <= 6 && core.sampleRate > 0 && core.sampleRate <= 48000 && core.layout && (!downmix || downmix.target === core.layout)) {
    return { ...base, action: 'extract', codec: 'dts', channels: core.channels, layout: core.layout, sourceChannels: channels, sourceLayout: layout, sampleRate: core.sampleRate, compatibility: 'target-supported', reason: `Extract existing DTS core (${core.layout}); no additional lossy encoding. HD/immersive extensions are removed.` };
  }
  if (format === 'dtshd' && profile.extractDtsCore && (profile.allowed.includes('dts') || forced === 'dts' && profile.conversionMode === 'manual') && (!forced || forced === 'dts') && !downmix) {
    return unresolved('DTS core extraction was requested, but no suitable core was verified; refusing to substitute a new lossy encode.');
  }
  if (placed) ({ layout, channels } = placed);
  else if (downmix || fit) {
    layout = fit ? '5.1(side)' : downmix.target; channels = { '5.1(side)': 6, '3.1': 4, stereo: 2 }[layout]; isStereo = layout === 'stereo';
  }
  const rearToSide = !downmix && !fit && !placed && forced !== 'pcm' && Object.hasOwn(REAR_TO_SIDE, layout) && (canFit || profile.allowRearToSide51 && layout === '5.1');
  if (rearToSide) layout = REAR_TO_SIDE[layout];
  const outputBase = downmix || fit || rearToSide || placed || assumedLayout || plainStereo ? { ...base, sourceChannels: base.channels, sourceLayout, channels, layout, downmix: !!downmix || fit, rearToSide, keepsOriginal: fit || assumedLayout, assumedLayout, placed: !!placed, plainStereo } : base;
  const mixReason = (assumedLayout ? `The file does not state its speaker layout, so the usual ${sourceLayout} order is assumed. ` : '') + (placed && !fit ? `The requested format has no ${sourceLayout} layout, so it is stored as ${layout}. Unused speakers stay silent. ` : fit ? `${sourceLayout} is mixed to ${layout.replace('(side)', '')} because the requested format cannot hold it; the original track is kept. ` : downmix ? `Approved downmix ${base.layout} → ${layout}; channels combined, discrete positions reduced. ` : rearToSide ? 'Rear-left/right move to side-left/right; every channel stays separate. ' : '');
  const type = classify(stream);
  if (type === 'unknown' && !forced) return unresolved('unknown or ambiguous compression type; add an explicit custom rule if you know this source.');
  const preference = forced || (isStereo ? profile.stereo : type === 'lossless' ? profile.lossless : profile.lossy);
  // Explicit rules never silently fall back to a different target.
  const candidates = forced ? [forced] : [...new Set([preference, ...(isStereo ? ['pcm', 'ac3', 'dts'] : type === 'lossless' ? ['dts', 'ac3'] : ['ac3', 'dts'])])];
  for (const target of candidates) {
    if (!profile.allowed.includes(target) && !(forced && profile.conversionMode === 'manual')) continue;
    const fallback = target !== preference ? `Preferred ${preference.toUpperCase()} unavailable; using ${target.toUpperCase()}. ` : '';
    if (target === 'pcm') {
      const monoToStereo = channels === 1 && layout === 'mono' && forced === 'pcm';
      if (!isStereo && !monoToStereo) continue;
      const pcmBase = monoToStereo ? { ...outputBase, channels: 2, layout: 'stereo', sourceChannels: 1, sourceLayout: 'mono', monoToStereo: true } : outputBase;
      const precision = Math.min(bits, profile.pcmBits);
      const targetCodec = precision <= 16 ? 'pcm_s16le' : 'pcm_s24le';
      const sourceRate = Number(stream.sample_rate);
      const rate = sourceRate > 0 && sourceRate <= profile.pcmRate ? sourceRate : sourceRate > 0 ? profile.pcmRate : Math.min(48000, profile.pcmRate);
      return { ...pcmBase, action: 'encode', codec: targetCodec, sampleRate: rate, compatibility: 'target-supported', warning: type === 'lossless' && (bits > precision || rate !== sourceRate), reason: `${monoToStereo ? 'Mono duplicated equally to left and right for the requested stereo PCM output. ' : ''}${mixReason}${fallback}PCM stereo within profile limits (${precision}-bit / ${rate} Hz).${bits > precision ? ' Precision reduced to receiver limit.' : ''}${rate !== sourceRate ? ' Sample rate changed to profile limit.' : ''} Prior compression losses cannot be restored.` };
    }
    const encoder = target === 'dts' ? 'dca' : 'ac3';
    const cap = capabilities[encoder];
    if (!cap?.layouts.includes(layout) || channels > 6 || (encoder === 'ac3' && ['quad', '5.0', '5.1'].includes(layout))) continue;
    const maxRate = 48000;
    const rates = cap.rates.filter(r => r <= maxRate);
    const sourceRate = Number(stream.sample_rate);
    const rate = rates.includes(sourceRate) ? sourceRate : rates.includes(48000) ? 48000 : rates[0];
    if (!rate) continue;
    const bitrate = encoder === 'dca' ? String(profile.dtsBitrate) : `${Math.min(profile.ac3Bitrate, channels === 1 ? 192 : channels <= 2 ? 384 : 640)}k`;
    const objectLoss = ['truehd', 'eac3'].includes(codec) ? ' Any object-based metadata will not be preserved.' : '';
    const selection = profile.conversionMode === 'dts-ac3' ? 'DTS → Dolby Digital mode: Dolby Digital requested' : `${forced ? 'Custom rule: ' : ''}${target === 'dts' ? 'DTS' : 'Dolby Digital'} selected for this playback profile`;
    return { ...outputBase, action: 'encode', codec: encoder, sampleRate: rate, bitrate, compatibility: 'target-supported', reason: `${mixReason}${fallback}${selection}; ${downmix || fit ? 'smaller output layout' : 'same channel layout'}, lossy re-encoding.${rate !== sourceRate ? ` Resampled to ${rate} Hz.` : ''}${objectLoss}` };
  }
  return unresolved(`no allowed encoder can ${downmix ? 'produce the requested' : 'retain the'} ${layout} layout${forced ? ` in requested ${forced.toUpperCase()}` : ''}.`);
}

function languageDrops(probe, profile) {
  const allowed = profile?.allowedLanguages || [];
  return (probe.streams || []).filter(s => {
    if (!allowed.length || !['audio', 'subtitle'].includes(s.codec_type)) return false;
    const language = (s.tags?.language || 'und').trim().toLowerCase();
    return language && language !== 'und' && !allowed.includes(language) && !(profile.keepDefaultTrack !== false && (s.disposition?.default || s.disposition?.forced));
  }).map(s => s.index);
}
// Discs often carry Dolby Digital beside DTS or TrueHD already; a second copy only costs time and space.
// Unknown languages, commentary and tracks with fewer speakers never count as the same sound.
function skipCovered(tracks, streams) {
  const stream = track => streams.find(s => s.index === track.index);
  const language = track => track.language.trim().toLowerCase();
  const commentary = track => !!stream(track).disposition?.comment || /comment/i.test(track.title);
  const existing = tracks.filter(track => track.action === 'copy' && track.sourceCodec === 'ac3' && language(track) !== 'und' && !commentary(track));
  return tracks.map(track => {
    if (track.action !== 'encode' || track.codec !== 'ac3' || commentary(track) || !existing.some(other => language(other) === language(track) && other.channels >= track.channels)) return track;
    const s = stream(track);
    return { index: track.index, action: 'copy', codec: track.sourceCodec, sourceCodec: track.sourceCodec, sourceFormat: track.sourceFormat, sourceProfile: track.sourceProfile,
      channels: Number(s.channels), layout: audioLayout(s), language: track.language, title: track.title, compatibility: 'unchanged',
      reason: 'This file already has Dolby Digital in the same language, so no new track is needed.' };
  });
}
function planFile(probe, capabilities, profile, { copyOnly = [] } = {}) {
  const keep = new Set(copyOnly);
  const droppedStreams = languageDrops(probe, profile).filter(index => !keep.has(index));
  let tracks = (probe.streams || []).filter(s => s.codec_type === 'audio' && !droppedStreams.includes(s.index)).map(s => keep.has(s.index) ? {
    index: s.index, action: 'copy', codec: s.codec_name || 'unknown', sourceCodec: s.codec_name || 'unknown', sourceFormat: sourceFormat(s), sourceProfile: s.profile || '', channels: s.channels,
    layout: audioLayout(s), language: s.tags?.language || 'und', title: s.tags?.title || '',
    compatibility: 'playback-unconfirmed', copyOnly: true, reason: 'Copy only for this queued file. The original audio stays in the MKV.'
  } : planTrack(s, capabilities, profile));
  if (profile?.skipCovered && ['manual', 'dts-ac3'].includes(profile.conversionMode)) tracks = skipCovered(tracks, probe.streams);
  return { tracks, blocked: tracks.some(t => t.blocked), droppedStreams, streamsToDrop: droppedStreams.map(index => `0:${index}`), needsConversion: droppedStreams.length > 0 || tracks.some(t => t.action !== 'copy'), warnings: [...(profile?.warnings || []), ...(droppedStreams.length ? [`Language filter removes ${droppedStreams.length} embedded audio/subtitle stream(s).`] : []), ...tracks.filter(t => t.warning).map(t => t.reason)], unresolved: tracks.some(t => t.compatibility === 'unresolved') };
}

module.exports = { classify, planTrack, planFile, languageDrops };
