# Native release validation

## Conversion audit follow-up — December 18, 2026

A real mixed AAC/FLAC replacement exposed an integrity gap when no copied stream supplied a clock. The engine now establishes a shared decoded clock and verifies every affected track, including interior intervals and sample coverage. A regression injects a missing second into the second output track and requires rejection before publication with an unchanged source.

Decoded checks are grouped into one source pass and one output pass for the selected audio tracks. FFmpeg framecrc supplies serialized timing records and actual decoded rates. Checks remain bounded and cancellable, with strict decoding and unchanged copied-stream hashing. A four-track Opus test requires two decoded passes. This reduces repeated full-file reads without claiming a fixed speedup on real storage.

Frame-count DTS core samples support delayed tracks. Draft previews inspect cores using the draft profile. Explicit manual DTS rules consistently allow verified core extraction. PCM precision uses valid positive metadata before codec/sample-format fallback. PCM unsigned, big-endian, floating and companded variants are not declared receiver-compatible solely because they belong to the PCM family.

MPG/VOB/AVI reads generate missing PTS from available DTS consistently for conversion and source verification. Theora header normalization uses a source-only reference and still checks copied packet content. Neither behavior permits missing audio or timestamps to pass unchecked.

Normalization can move internal audio gaps despite unchanged total sample duration. A specific timing failure offers Retry without normalization for that queued source, with the override persisted against its inspection identity. The saved profile remains unchanged. The UI acceptance test exercises the actual failure, retry and completed output. Other failures do not offer this recovery.

Retained multichannel PCM can lose an identifiable speaker layout in MKV even when its samples match. Such outputs warn explicitly and cannot cause Auto-Trash. Original source files remain required for preserving fully identifiable speaker metadata.

The queue toolbar exposes selection, retry, clear-completed and clear actions directly. Clear queue confirms unfinished work and rejects unresolved publication/recovery state. Activity retains historical source-track counters and corrects their wording. Additional format rules share a backend registry, and previews show estimated new audio allocation while honoring selected DTS bitrates.

Private packaging remains unsigned Windows x64 version 1.8.0, build identifier local-windows-conversion-audit-20261218. Native Windows execution, genuine DTS-HD fixtures and the original failing 60+ GB movie remain outstanding.

Local regression and Electron desktop tests run with disposable profiles and generated media. macOS execution and emulated Windows presentation do not establish native Windows 11 compatibility, installer behavior, or full-movie playback.

## Profile and conversion reliability — December 18, 2026

The current implementation gives new profiles independent From → To rules. Unmatched audio is copied, originals are retained and all languages stay by default. Existing profiles retain their saved fallback and retention settings. Queued audio can be marked Copy only without removing it from the MKV. Choices persist with source identity, take priority over audio language filtering, and reset with an explanation if the inspected source changes. Draft previews use the conversion planner without changing the active profile or queue.

Six-channel rear-to-side mapping is automatic unless surround fitting is off, when it requires profile approval. Generated six-tone tests check all speaker positions in both DTS and AC-3 outputs. Stereo tests cover 11 generated source formats against all three output targets, plus Opus in WebM, MP4 and Ogg. Genuine DTS-HD acceptance still needs suitable media.

Conversion stops on FFmpeg errors. Output verification checks encoded DTS and AC-3 bitrates, copied packet timestamps throughout the stream, internal audio gaps and decoded priming/padding. AAC ADTS and PGS frame merging use explicit filtered source references. Audio with codec delay receives full decoded source/output coverage checks. Output that has already received a complete frame-decode check avoids a duplicate decode. Compact timing records are batched with up to 512 KiB of aggregate buffering and written with backpressure. No full reference movie is stored. Cancellation is rechecked after publication-intent persistence and immediately before link/rename operations.

Local diagnostics now retain the executed argument array within the existing report limits. Shared reports redact Windows, POSIX and both UNC path spellings. Failure phases, tool versions, output transport, signed exit values and bounded error output remain available.

The full local suite passed 418 tests with three explicit skips for native Windows large-output validation and genuine DTS-HD media. Native Mac UI tests and Windows-layout tests on Mac passed real Opus conversion, independent rules, non-mutating previews, per-file choices after reload, keyboard access, zoom, high contrast and existing profile round-trips. Three separate Electron processes passed save/quit, queue restoration/conversion and completed-output recovery.

The 30 × 1,000-job lifecycle test left main JavaScript heap around 6.90–6.98 MB after clearing. Renderer heap ended at 1.84 MB, with zero retained jobs, expanded selections, selected jobs or diagnostic preview text. These are forced-GC measurements on macOS. They exclude FFmpeg memory and do not establish total application RAM or native Windows resource use. A generated 60-second, 42 MB media benchmark completed both verification resource modes with unchanged source bytes and two consolidated packet scans.

Windows x64 packaging remains a private, unsigned build with version 1.8.0 and build identifier `local-windows-profile-reliability-20261218`. Publishing is disabled. Native Windows execution, external NTFS behavior, genuine DTS-HD and the user's original 60+ GB 4K HDR movie remain pending. Acceptance requires the installed app to finish conversion, verification and publication, preserve the expected originals and other streams, and play correctly when seeking near the beginning, middle and end. If it fails, use the app's failure report to examine the exact invocation and write/close errors. The earlier Windows failure's root cause remains unconfirmed.

## Local verification — December 12, 2026

The complete regression run passed 349 tests, with two genuine DTS-HD cases skipped because no suitable fixture was supplied. Mac desktop smoke, Windows-layout smoke on Mac, full-process restart acceptance and the actual packaged Mac executable passed. All 62 source/assets in the final ASAR matched the working tree; development media binaries, Playwright, tests and benchmark scripts were absent. All 134 JavaScript files passed syntax checks; workflow files were unchanged in this follow-up.

The unsigned unpacked Mac app is about 448 MiB, including 128 MiB of media tools. Updated runtime/tools increased bundle size; runtime memory improvements do not imply a smaller Electron framework. The npm production audit is clear; 11 moderate build/development dependency findings remain documented in [security-hardening.md](security-hardening.md).

## Current implementation

- Electron 44.12.2 and electron-builder 26.18.0 are pinned. Both media toolchains use versioned FFmpeg/FFprobe 9.1 archives with reviewed archive/executable hashes and provider provenance. Mac tools require macOS 12; Electron raises the application minimum to macOS 13. Windows x64 tools target Windows 10 or later.
- Media staging uses an exclusively created owned file descriptor. Ownership is persisted before FFmpeg writes. Completed identity is fenced through verification, publication callbacks and finalization, then rechecked after queue persistence and before Auto-Trash and completion. Retry-save, output-recheck and recovered-publication paths share the same validation; failed correction saves keep the safer in-memory state. Replacements fail safely and sources remain. Recovery retains uncertain legacy files and unavailable or locked leftovers.
- Two bounded packet scans verify copied video, audio and subtitle payloads; structure probes check headers, font attachments, metadata and chapters. H.264/HEVC representation changes and MP4 text subtitles use one conditional source-only Matroska reference through a bounded pipe. No full reference movie is written. Changed audio still receives full decoding and extracted-core payload checks.
- Audio interval coverage, relative stream timing and individual subtitle cue timestamps/durations are checked with allowances for shared clock shifts, frame padding and timestamp rounding. Source attached-picture flags identify cover art. JPEG/PNG images are extracted into a private temporary directory and attached using FFmpeg's [attachment output option](https://ffmpeg.org/ffmpeg.html#Main-options), preserving image bytes and metadata. Artwork is excluded from playback clocks and cannot make an otherwise empty filtered job runnable. Real JPEG/PNG covers in FLAC, MP3 and M4A, plus artwork alongside timed video, pass generated-media regressions. These checks do not certify listening quality or playback rendering.
- Known-duration storage estimates allow one output plus max(64 MiB, 5%); unknown-duration estimates remain conservative. Batch previews include previously retained outputs. Disk formats and actual free space still constrain jobs.
- Advisory queue saves coalesce before cloning; required saves capture immutable snapshots. Only one priority mutation can be in flight, with rollback and a coalesced correction after failure; Pause and Cancel remain available during conversion. Cleared queues release expanded selections, diagnostic previews and startup records. Diagnostic bodies are stored once and retrieved on demand. Malformed saved state is archived byte-for-byte before replacement, using a SHA-256 name to avoid duplicate archives on repeated save failures. Conflicts block replacement; existing archives and backups remain intact. Privacy or attempt changes clear diagnostic previews immediately, and stale responses cannot enable export.
- Watch polling exists only when enabled. Background update checks wait for idle startup; manual checks remain available. Verification resource modes retain bounded concurrency; thread limits are not CPU caps. Cached encoder flags explain unsupported threading without repeatedly probing tools.

`npm run benchmark:resources` exercises 30 × 1,000 job lifecycles and a 1,000-job legacy-diagnostic recovery in a private profile. On this Mac with Electron 44.12.2, forced-GC main heap fell from 27.15 MB to 6.77 MB after Clear and stayed around 6.85 MB through 30 cycles; expanded and selected IDs returned to zero each time. Renderer heap stayed below 1.82 MB after clearing. RSS includes reserved runtime memory and does not immediately shrink with JavaScript heap. These synthetic figures are not large-movie or Windows measurements.

A blocked-writer priority stress test with 200 jobs and 20 KB of legacy diagnostics per job accepted one request and rejected 20 overlapping requests before cloning. It retained one queue snapshot and about 3.94 MB of additional forced-GC heap, compared with the earlier unbounded burst reproduction. Eight failed replacements of identical corrupt state now retain one new archive. These targeted measurements follow [Electron’s recommendation to profile resource use](https://www.electronjs.org/docs/latest/tutorial/performance); they are not whole-app memory limits.

`npm run test:ui:windows` checks Windows DOM/CSS presentation on macOS. Actual Windows runs also need native menu, taskbar, extended paths, owned-handle inheritance, external-drive publication and installer checks. The cached native tool contract writes and verifies a tiny complete Matroska file before accepting media jobs, so unsupported tools fail early.

## Windows output repair — December 17, 2026

The supplied Windows diagnostics failed during conversion with unsigned exit 4294967274 (signed -22/EINVAL), including demuxing, trailer and close errors. The user's full source copy-to-null scans passed, as did DTS decoding/AC-3 encoding for a 15-minute section. These tests did not write a Matroska file. The original cause remains unconfirmed until the replacement app completes the original movie on its external NTFS drive.

Windows now inherits the exclusively reserved regular staging file as standard output and uses FFmpeg's documented [Windows handle protocol](https://ffmpeg.org/ffmpeg-protocols.html#handle). Progress shares stderr with diagnostics through bounded line parsing; media bytes never enter Node's buffers. macOS retains its existing descriptor transport. Staging ownership, source protection, full verification, cancellation draining and exclusive publication remain enforced.

The same transport drives the cached tool contract. It requires Windows output `handle:` support, a finalized Matroska segment, expected stream properties/duration, exact decoded PCM and a verified seek into a half-second fixture. Nonempty headers, streaming/unfinalized output and incorrect audio fail this check. Failure reports retain bounded, backward-compatible optional execution context: last media time, output byte count, transport, source size/duration, raw/signed exit codes and build identity. Path redaction remains enabled by default.

Local regression: 361 passed, three skipped (two genuine DTS-HD fixtures and one opt-in native Windows large-output test). Mac UI smoke, Windows-layout smoke on Mac and restart acceptance passed. Generated ordinary DTS coverage includes four retained 5.1 tracks plus four AC-3 tracks, five SRT tracks, JPEG cover art and a font attachment, with complete engine verification and unchanged source hashes. This does not reproduce genuine DTS-HD/PGS or certify a 60+ GB Windows conversion. The replacement private installer is in `dist/local-windows-2026-12-17-output-fix`; diagnostics identify it as `local-windows-output-fix-20261217`. Checksums and the actual installer-payload verification receipt accompany it. Nothing was published.

For optional native transport coverage, set `AUDIORITY_LARGE_OUTPUT_TEST=1` and run `node --test test/windows-large-output.test.js` on Windows. `AUDIORITY_LARGE_OUTPUT_DIR` can select the drive. This writes about 4.6 GB of generated PCM Matroska, checks complete decoding and seeking above 4 GiB, and removes only its disposable test directory. It is skipped in ordinary tests. The original failing movie remains the final app acceptance check.

## Integrity repair follow-up — December 17, 2026

Fault injection reproduced publication of an AC-3 track missing a second in its middle, acceptance of a subtitle shifted by 750 ms, acceptance of a requested 640 kbps AC-3 track encoded at 384 kbps, loss of cover-attachment semantics, and removal of FFmpeg error text by the default path redactor. New permanent regressions cover these failures, including changed subtitle duration and legitimate source gaps/common clock shifts.

Audio interval and subtitle cue records now stream to private temporary metadata files with backpressure. The two copied-stream packet scans remain consolidated, and memory use remains bounded. Decoded-coverage fallback also compares sample counts. AC-3 bitrate is checked from the output codec properties. JPEG/PNG covers retain attachment flags, names, MIME types and metadata while their complete image payloads remain verified. Diagnostic exports preserve the original FFmpeg context and error descriptions, retain the tail of long logs, and include an optional bounded history of up to 32 progress samples plus the observed failure operations and execution phase. Existing version-1 reports remain readable.

Conversion progress stays monotonic. A 30-second pause hides the finish estimate and shows the last confirmed activity, while late mux finalization displays “Finishing MKV”. This indication does not cancel conversion. The user's successful PowerShell MKV sample produced about 10 GB and reported exit 0, with approximately 16 minutes between its last two progress updates. That gap has no established cause.

Current local validation passed 371 tests with three skips, covering two missing genuine DTS-HD fixtures and the opt-in native Windows large-output case. Mac UI, Windows-layout UI on Mac and restart acceptance passed. A generated combination of 10-bit HDR HEVC, four retained ordinary DTS 5.1 tracks, four AC-3 tracks, five PGS subtitle tracks, chapters, PNG artwork and a font passed complete engine verification with an unchanged source. A 4,610,660,687-byte owned-stdout Matroska output passed full decoding and seek-payload verification on Mac. This exercises the stdio route using the Mac descriptor protocol and does not execute Windows `handle:`.

The new private Windows installer is in `dist/local-windows-2026-12-17-integrity-fix` and identifies itself in Settings and diagnostics as `local-windows-integrity-fix-20261217`. Earlier private installers remain available. Native Windows full-movie acceptance and target-player playback remain pending, and the original Windows error's cause remains unconfirmed.

## Manual acceptance still required

Use copied media, a fresh profile and Auto-Trash off. Record the exact installer checksum, OS version, CPU/architecture, display scaling, storage filesystem and playback device/player. No release is signed off by the synthetic tests alone.

| Check | Windows x64 | macOS Apple Silicon |
| --- | --- | --- |
| Install packaged build; first launch, permissions/security prompts, tool execution | Pending | Pending |
| Older installed build to new installed build; queue/settings survive, restart works | Pending | Manual replacement pending |
| Installer refusal/cancellation/failure; app remains usable and update retry works | Pending | Not applicable: manual updates |
| Minimum window, resize/maximize, 100/125/150/200% scaling, multiple monitors | Pending | Pending |
| Light/dark/custom themes; long names, progress ranges, dialogs fit | Pending | Pending |
| Keyboard-only navigation, focus after modal close, Escape, screen reader labels | Pending | Pending |
| Long/Unicode paths, network shares, disconnected/reconnected storage | Pending | Pending |
| Locked output, denied permission, disk full, hard-link publication fallback | Pending | Pending |
| Queue restore, interrupted conversion recovery, failed Clear persistence | Pending | Pending |
| Original Windows failure movie; full-length ASS subtitles and embedded font rendering in target player | Pending | Pending |

For Windows upgrades, verify the published feed names the actual installer and that size/SHA-512/blockmap match. Test from an actual older installation, not just an unpacked development app. Release-asset validation does not repair an already published mismatched feed.

Full-length subtitle rendering must be checked in the intended playback software; byte-preservation tests alone do not validate renderer compatibility or appearance. Preserve logs and copies of failing fixtures, with consent, for diagnosis.
## Windows release pass: current validation methods

- Fresh NSIS installs default to the current user; all-users remains available. Upgrades retain registered scope/location, and application identity is unchanged. Builds remain unsigned by design.
- Windows CI and release consume the same pinned FFmpeg/FFprobe 9.1 essentials archive and verify its archive and executable hashes. Development fallback binaries and Playwright are excluded from packaged production dependencies.
- The shared installed-acceptance action builds v1.8.0 source as historical fixtures using the current builder, tests fresh installation and both upgrade scopes, and retains native reports and screenshots. The per-user historical fixture is a test configuration, not a claim that the old public release offered that scope.
- Updater acceptance uses a private local feed. It tests corrupted-download rejection, exact candidate integrity, queue persistence before the captured install handoff, and launch-error rollback. The coordinator executes native NSIS separately. Interactive installer/UAC behavior remains manual.
- The external harness asserts a real packaged ASAR, private profile and bundled tools; exercises minimized conversion, forced native publication, extended paths, failure history/export, graceful restart and a staged-output process interruption on Windows. It does not modify released source or ship a test-only IPC channel.
- CSS zoom and emulated high-contrast screenshots are automation evidence, not physical display acceptance. Window geometry and taskbar states have deterministic unit coverage and native assertions in the Windows harness.
- Consolidated verification uses two full packet scans for copied video/audio/subtitles, plus header/font checks from structural probes. Changed-audio decode and DTS-core checks remain. Optional `timings.integrity` is accepted alongside existing timing records.

For PC sign-off, record the exact installer checksum, Windows version, CPU/architecture, scaling, storage filesystem and player/receiver path. Use copied fixtures with Auto-Trash off. Test the original problem file, audio track selection/sync, retained originals, ASS/fonts in the actual player, long and mixed-case paths, and reconnecting storage. Keep the automated run URL and manual results separate.
