// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// FFmpeg conceals AC-3 frames that fail their checksum unless crccheck is set.
// Require valid checksums only for tracks Audiority encoded: damaged originals
// remain readable and are preserved as they were.
function isGeneratedAc3(entry) {
  return entry.track.action === 'encode' && entry.track.codec === 'ac3' && (!entry.track.keepOriginal || entry.compatibility);
}
// Input options, one per stream specifier (absolute index or a:ordinal).
// Place after any general -err_detect so the specific value takes precedence.
function ac3ChecksumArgs(specifiers) {
  return specifiers.flatMap(specifier => [`-err_detect:${specifier}`, 'crccheck+explode']);
}
function explainAc3Damage(error) {
  if (/\[ac3 @[^\]]*\] frame CRC mismatch/i.test(error.message)) error.message = `Verification failed: a generated Dolby Digital (AC-3) track is damaged. Try converting again. ${error.message}`;
  return error;
}
module.exports = { isGeneratedAc3, ac3ChecksumArgs, explainAc3Damage };
