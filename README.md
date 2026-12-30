<p align="center">
  <img src="src/assets/logo.png" alt="Audiority logo" width="128">
</p>
<h1 align="center">Audiority</h1>
<p align="center"><strong>Taking back the authority that your media has on your setup.</strong></p>
<p align="center">macOS Apple Silicon · Windows x64 · Version 1.8.0 · Source-available, free for noncommercial use</p>

---

Audiority inspects each audio track and applies the selected receiver, player, connection, and speaker-layout rules. Compatible tracks are copied unchanged; other tracks can have a verified DTS core extracted or be encoded to DTS, Dolby Digital, or stereo PCM. Downmixing requires an approved layout policy. Playback compatibility still depends on the complete playback setup.

Video is copied without re-encoding into a new MKV. Audiority writes and verifies a private temporary output before publishing it under a unique final name. Writing stops if the temporary file grows far larger than expected, and nothing is published. The media tools also stop if the app is force-quit. The source stays in place unless eligible Auto-Trash is enabled and all publication, persistence, and cleanup checks succeed. DTS and AC-3 encoding is lossy; the app does not measure or guarantee the least possible quality loss.

## ✨ Key features

- **Efficient DTS / Dolby Digital conversion** — profile-aware decisions, compatible DTS-core extraction and PCM stereo output.
- **DTS → Dolby Digital mode** — add AC-3 versions of DTS/DTS-HD audio without receiver setup, retain original DTS, and move a default DTS track’s default flag to its AC-3 version. Bigger layouts such as 7.1 get a 5.1 version, and the original always stays. Other audio is copied and language filtering still applies.
- **Custom playback profiles** — save named receiver, player and connection setups with custom rules.
- **Four designs** — a compact list with a side panel for the selected movie, the Classic cards, a hi-fi Receiver with a display and dial, or frosted Glass panels over a landscape. Pick one at first start, or any time in Settings → Appearance.
- **Make it yours** — 15 themes, any accent color, light and dark that can follow your computer, three text sizes, compact spacing, your own themes, and a look you can share as one file.
- **Whole-show imports and watch folders** — recursive season discovery, deduplication and optional background MKV imports.
- **Anime-friendly preservation** — preserve and verify ASS/SSA subtitles and embedded fonts; copy matching subtitle sidecars.
- **Recoverable queues** — restore pending jobs after restart, prioritize files and pause between conversions.
- **Compatibility tracks** — optionally retain original audio alongside a converted track, with approved downmixing and normalization.
- **Private statistics** — processed GB, track operations and recent activity, stored locally without telemetry.

> **Compatibility, not magic:** DTS/AC-3 encoding is lossy. Audiority does not guarantee Plex/Jellyfin direct play or fix unsupported video decoding. Channels are preserved unless you approve a downmix.

## 📥 Installation

### Updates

Packaged applications check GitHub Releases at startup. Windows downloads newer
installers in the background and offers **Install and restart** once work is idle.
Installation saves the queue first, runs without further questions and reopens the app.
The downloaded installer is checked against its published checksum again just before it runs. If it no longer
matches, nothing is installed, and **Retry update check** downloads it again.
Running a newer installer yourself also upgrades in place, keeping your data and install folder. Current-user installs normally update without administrator permission; existing all-users installs retain their scope and may request elevation.
Checks continue every four hours, so a newer version replaces one that is waiting.
A download that receives nothing for three minutes is cancelled and can be retried.
Choose **Later** to continue without installing; ordinary quits do not install updates.

Unsigned macOS builds check for new versions but cannot install them by themselves.
Their prompt opens the official release page. Quit Audiority, open the downloaded
disk image, then open Audiority inside it and choose **Install**. It replaces the old
copy in Applications and opens again. Profiles, settings and the queue are kept, and
nothing needs to be uninstalled first.
Development runs (`npm start`) do not check for updates. Existing releases without
this feature require one manual upgrade to a build that includes it.

Update checks contact GitHub and its download infrastructure; this is network
activity, not conversion telemetry. Conversions still run locally. CI publishes
the macOS ZIP and `latest-mac.yml`, and Windows installer, blockmap and `latest.yml`.
Future signed macOS auto-installation requires a separate implementation change.

Use the installer supplied by the project maintainer. A public download URL is not configured here yet; generated installers are available in `dist/` for local builds.

| Platform | Installer | Architecture |
| --- | --- | --- |
| macOS | `Audiority-1.8.0-arm64.dmg` | Apple Silicon |
| Windows | `Audiority-Setup-1.8.0.exe` | x64 |

Packaged applications include FFmpeg and FFprobe. End users do not need Node.js or a separate FFmpeg installation.

### macOS — Apple Silicon

1. Open the DMG and review the license agreement.
2. Drag **Audiority** into **Applications**.
3. Open Audiority from Applications.

**Unsigned release:** the current build is not Developer ID signed or notarized. If macOS blocks an unidentified developer, first try opening the app, then use **System Settings → Privacy & Security → Open Anyway**, only if you trust the source. Do not disable Gatekeeper globally or override malware warnings. Installation authorization depends on account permissions.

### Windows — x64

1. Run `Audiority-Setup-1.8.0.exe`.
2. Review the license, keep **Only for me** for a fresh current-user install, choose a destination and complete the wizard.
3. **All users** remains available with administrator authorization. Existing installations retain their scope and chosen location during upgrades; normal app use does not require running as Administrator.

**Unsigned release:** SmartScreen may report an unrecognized app. If you trust the download and the option is available, select **More info → Run anyway**. Organizational policies or Smart App Control may prevent this override; do not disable system protections to install the app.

**Release status:** builds remain unsigned; purchasing a certificate is not required for this test pass. Native Windows CI now exercises installed applications and upgrades, but a passing run must be recorded before claiming acceptance. Physical Windows PC/storage/playback checks and final third-party license/source review remain separate gates. Packaging success is not a compatibility certification.

## 🚀 Quick start

### 1. Choose your audio rules

Answer **What do you watch on?** and save the suggested profile. It adds Dolby Digital beside sound such as DTS or TrueHD,
keeps the original, and skips movies that already have matching Dolby Digital in the same language. The answers are general advice,
not a check of your exact model. **Set it up myself** opens every option described below.

New profiles open directly to **From → To rules**. Add **Opus → Dolby Digital (AC-3)** or **Opus → DTS** to convert matching Opus tracks. Other formats are copied unchanged. New profiles keep original audio alongside converted tracks and keep all languages.

Expand **Audio quality and speaker mapping** for bitrate controls. Six-channel Opus commonly uses rear surrounds. Approve **5.1 rear → 5.1 side mapping** to move those channels to the side positions for DTS or Dolby Digital. This retains six separate channels. Downmixing needs its own approval.

The mode selector also offers DTS-to-Dolby and DTS-core presets, plus playback equipment setup. Existing profiles keep their saved behavior. When configuring equipment, include the receiver, player and connection. Catalog documentation and user-confirmed settings do not establish actual playback support.

Save the profile to apply it. Editing a draft or previewing another target does not change queued conversions until you save.

Each queued file shows its plan before you start, such as “Keep English FLAC 5.1. Add Dolby Digital 5.1 as default. Keep English AAC.” It also lists the estimated added size, speaker changes, skipped tracks and anything blocking the conversion. **Test conversion** checks up to 60 seconds and saves no file. **Convert** processes and verifies the whole file.

### 2. Import files or a show folder

Use the import buttons or drop media anywhere on the queue page. Folder imports discover season subfolders. Expand a file’s Details to review its output audio and warnings. Select **Copy only for this file** to skip conversion of an individual audio track while keeping it in the MKV. Choices are saved with that queued source and reset if the source changes.

Choose an output folder in **Settings → Files & queue**, or use **Output folder** at the bottom of Queue. Same-folder imports and exports are supported.

### 3. Convert and review

Select **Convert**. Audiority processes one file at a time, shows percentage and estimated conversion time, then verifies before reporting Complete.

- Several movies can convert at once. **Settings → Performance → Movies at once** picks a number for your processor and drives, or you can choose 1 to 4. Hard disks and network drives use one at a time.
- **Close the window** and Audiority keeps converting or watching its folder from the menu bar or system tray. Click it to open Audiority or quit. With nothing to do, closing the window quits. You can turn this off in **Settings → Files**.
- **Pause** finishes the movies already converting before starting another.
- **↑ Move to Top** prioritizes a Ready item without interrupting current work.
- **Cancel queue** stops processing safely, leaving later items pending.
- **Show converted file** reveals the finished output.
- A notification appears when the queue finishes while you use another app. macOS shows notifications only for signed apps, so unsigned builds bounce the Dock icon instead. The Dock icon or taskbar button also shows progress.

Already-compatible files are skipped rather than copied. Folder output is therefore not necessarily a complete duplicate of your show. Wait for **Complete** before using the output.

## ⚙️ Advanced configuration

- **Watch folders:** Settings → Files & queue imports stable-looking MKVs every 30 seconds while the app is open and idle. **Convert new movies from the watch folder automatically** is off by default. When on, it converts only the movies the watch folder adds, with the active profile and output folder. Movies that need a decision wait for you, and each one is tried once. A stalled download can still look stable.
- **Auto-Trash:** off by default; moves source media to the OS Trash only after verified publication. Test playback and keep backups first—without compatibility tracks, this could move your only lossless copy to Trash.
- **Audio rules** give each supported source format an independent target. More specific channel rules take priority. PCM is stereo. Unsupported explicit requests block conversion and explain the problem. Older copy exclusions remain visible when present and keep their precedence.
- **Compatibility tracks:** retain originals and append converted/core-extracted audio, with a compatible default selected where applicable. Outputs are larger.
- **Languages:** use tags such as `eng, jpn`; unknown-language tracks remain, and default/forced protection is enabled initially. A blank profile list inherits global settings.
- **Themes and stats:** Appearance lives in Settings. Statistics counts full source-file bytes for verified outputs—not bytes of audio re-encoded. Filenames are opt-in; queue recovery still requires local media paths.

ASS preservation does not guarantee client rendering. There is no automatic ASS-to-SRT conversion or burn-in. External fonts are detected but not automatically attached. Audio encoding cannot preserve Atmos objects or promise nearly lossless DTS/AC-3 output.

## 🧰 Developer & architecture notes

The reference below documents detailed operation, safety guarantees, policy and contributor workflows. It is intentionally separate from the everyday quick start.

#### Reference: automation and processing

#### Watch folders

Settings → Files & queue lets you choose a folder and enable MKV imports. Save
settings to apply. The app polls recursively every 30 seconds while idle and
requires two matching size/modification-time observations. A stalled download
can still appear stable: this is not a guarantee that copying has finished.
Generated outputs are skipped. Input symlinks are followed and canonical targets
are deduplicated; the watch root itself must remain a real directory. Files that were
added once are remembered between launches, so converted and cleared movies do not
come back; a file that changes counts as new once it is stable. A waiting or failed job for
it is replaced, and a finished job stays beside the new one. Converted files stay
recognized after the output suffix changes. Changing the watch folder or turning
it off and on resets that memory. Show and season folders inside the watch folder
are kept when that setting is on. Imports use the active profile and the usual inspection
pipeline. Conversions start by themselves only when **Convert new movies from the
watch folder automatically** is on; it is off by default. That converts only what
the watch folder adds, with the active profile and output folder. Movies that need
a decision wait for you, and each one is tried once. Watching only runs while the
app is open, and a configured playback profile is required.

#### Auto-trash originals (optional)

Settings → Files & queue offers **Move eligible originals to Trash after verification**.
It defaults off and uses the operating system Trash/Recycle Bin, never permanent
deletion. Only source media is moved, after conversion, verification and output
publication and recovery saving succeed. External subtitle sources always stay in place,
even when their copies were verified. Canceled jobs, unresolved playback compatibility,
removed streams, text-subtitle conversion, incomplete saves and failed sidecar copies
retain the original. OS failures become card warnings and do
not invalidate the completed output. A verified output path is saved before the
Trash operation for restart recovery. This may remove your only lossless copy if
compatibility tracks are disabled; test playback and maintain backups first.

#### Batch review and queue actions

The queue offers All, Needs conversion, Complete, Failed and Blocked filters.
Filters only change the view: **Convert** still runs all eligible jobs.
**Retry failed** runs only eligible Error jobs; it does not start Ready or Cancelled
jobs. **Clear completed** and **Remove selected** remove queue entries only,
never source or output media. Jobs with pending recovery saves or inaccessible
outputs must be resolved before targeted removal. A job whose output could not be confirmed can be removed with **Remove selected** after you have looked at the files. Retry queue save and Recheck outputs verify the recorded output again after saving. Missing or changed outputs remain Needs attention; inaccessible outputs retain their saved references for reconnection. These recovery actions never retry Auto-Trash. Selection lasts for the current
window session and can include jobs hidden by a filter.

Expand **Destinations & disk space** and refresh to see planned paths, existing-name
conflicts and conservative storage budgets. Previewing creates no folders or files.
Numbered alternatives avoid existing names and other jobs in the preview, but are
not reservations: actual publication still chooses an available name exclusively.
Refresh after changing the queue, profile, settings or destination. External storage
changes can also make a preview stale.

Budgets use full source bytes plus estimated newly encoded audio, not an exact
output-size prediction. Peak space includes retained outputs from earlier jobs,
one estimated output with an additional conservative safety allowance and a 64 MiB reserve. Publication no longer allocates a second full media copy.
This can overestimate space when replacing original tracks or using hard links.
The engine rechecks free space before every job and stops starting further jobs
after an insufficient-space failure. Free space may change during conversion;
these checks cannot guarantee completion or account precisely for all filesystem
overhead and external subtitle copies.

#### Pause and resume

Use **Pause** beside Cancel queue to stop the queue from starting its next job.
Every conversion already running, with its verification, publication and statistics,
finishes normally; pausing does not suspend FFmpeg midway through an output. **Resume**
continues with the next eligible job, respecting updated priorities. Canceling or
quitting wakes a paused queue so shutdown cannot get stuck waiting for Resume.
Pause state resets when a run ends and is not persisted across restarts. Pausing
during the final job does not prevent completion: the run ends automatically when
no eligible work remains. Resume rescans priorities before selecting the next job.

#### Language filtering

Settings → Audio & subtitles and profile language options accept three-letter
language tags such as `eng, jpn`. New profiles keep all languages. Choose inherited
language handling to use app defaults, or specify a profile list. An empty global
list disables filtering. Individual Copy only choices protect those audio tracks.
Untagged, blank-language and `und` streams always stay. By default, streams marked
default **or forced** also stay regardless of language; this protection can be disabled.
Matching is case-insensitive, but alternate three-letter aliases are not automatically
translated (use the codes actually present in the file).

Filtering removes only embedded audio and subtitle streams. Video and attachments
are retained and verified; external subtitle sidecars are unchanged. Filtering alone
creates a remuxed output even when audio needs no encoding. If all tagged audio is
excluded and default protection is disabled, an output can intentionally contain no
audio. Original media is never modified. Re-importing or replanning uses current
language settings; already completed outputs are not retroactively edited.

### MP4 text subtitles and hidden streams

MKV cannot hold MP4 `mov_text` subtitles, so they become SubRip whenever a new file is made. Dialogue and every cue's timing are verified; styling may be lost. Subtitles alone never start a conversion. Hidden data streams, such as MP4 chapter text and timecodes, are left out with a note; the chapters themselves are kept. Subtitle formats MKV cannot hold wait for your choice in the queue. Auto-Trash keeps the original in all these cases.

### Damaged files

If the source has read errors, the job stops and says so. **Convert what can be read** makes a new file from the readable part. That file cannot be compared with its damaged source, so only its own structure and new audio are checked, the finished job says how much was recovered, and Auto-Trash keeps the original.

A recording that starts in the middle of a scene is not damaged. Every frame is copied, including the first ones, which players skip until the next full picture.

### Trimmed MP4 files

Trimming an MP4 without re-encoding leaves the video before the cut in the file and hides it. MKV cannot hide it, so up to a few seconds of video come back at the start of the new file. The plan and the finished job say how much, sound stays in step with the picture, and Auto-Trash keeps the original.

### Damaged saved files

If a settings, profile, queue, appearance or activity file cannot be read completely, Audiority keeps every part that is still valid. If none of it can be read, the last good copy is used. A message says what was reset, restored or left out, and a copy of the damaged file is kept beside the new one as `<name>.damaged-…`.

### Queue priority

Click **↑ Move to Top** on a Ready item to prioritize it. Most recently prioritized items appear first on page 1 and are chosen first when the runner selects its next job. The current conversion is never interrupted. Unprioritized jobs keep their insertion order.

Priority is stored in the local queue file and survives recovery. Completed items retain their ordering but are not run again. Error/Cancelled jobs remain eligible for a later queue run, with at most one attempt per job in each run. Runnable Ready, Error and Cancelled items can receive a new priority; import/settings operations must finish first. One priority change can be saved at a time; its controls remain disabled until saving finishes. A failed save restores the previous priority.

### Optional compatibility tracks

Enable **Create compatibility track** in Advanced Audio Rules for a profile, or in Settings → Audio & subtitles globally. Both default to off; either enabled setting retains originals. Old saved settings default to off.

For each encoded or DTS-core-extracted track, the original is copied unchanged and a compatibility track is added after the last original audio track, before any subtitles. This includes lossy sources, not only lossless audio. Excluded and copy-only tracks are not duplicated. Downmixing and normalization affect only the appended track. Plans display “Keep original + compatibility track”.

The compatibility counterpart of the original default audio becomes the default. If no original default exists, the first compatibility track is selected. Otherwise the existing default is retained; only one default is selected. Languages and original titles are preserved, and new tracks receive a compatibility title. Players can still override default flags.

Outputs are larger and retained originals require extra packet verification. Compatible files still skip conversion. Statistics count processed source tracks, not the resulting total audio-stream count. Real DTS-HD core extraction still needs a dedicated regression fixture.

### Optional volume normalization

Enable volume normalization in **Settings → Audio & subtitles**, or for one playback profile in **Advanced Audio Rules**. Both default to off; either enabled setting activates it. Older saved settings without this field default to off.

Only tracks already planned for re-encoding receive `dynaudnorm=f=150:g=15`. Approved downmixing runs first in the same filter chain. Copied tracks, exclusions and DTS-core extraction remain unchanged; normalization alone does not create an output for an otherwise compatible file.

This changes overall audio dynamics, not dialogue independently. It is not a fixed loudness-target pass and cannot guarantee artifact-free results. Preview representative scenes before processing a whole library.

A local Electron desktop app for macOS and Windows. Import videos, review the automatically generated per-track plan, choose a folder, and convert. Video is copied without encoding; the app writes a new MKV and never replaces the input.

### Receiver and playback setup

On first launch, complete the two-page setup:

1. **Receiver:** type a brand/model into the alphabetical searchable dropdown (keyboard arrows/Enter supported). The offline directory contains 126 receiver/home-theater models across Bose, Denon, Marantz, Onkyo, Pioneer, Sony and Yamaha. Entries distinguish documented presets, user-reported presets, and directory-only models. A listed name does **not** mean verified compatibility.
2. **Playback path:** choose Plex, Jellyfin, local or other; pick the device; describe your app, HDMI/ARC/eARC/optical/coaxial connection, optional TV model and passthrough setting. Unknown paths default conservatively to PCM stereo. To enable unverified formats, explicitly confirm the complete app/device/TV path.

Nine documented receiver presets currently cover Denon AVR-X1800H/X2800H/X3800H/X4800H/A10H, Marantz CINEMA 50/60/70s, and Bose Lifestyle 50. Their manufacturer references are stored with the catalog entries. Bose Lifestyle V20 uses the project owner's reported DTS/AC-3/PCM stereo compatibility, with conservative 16-bit/48 kHz PCM ceilings; its full input-limit matrix is not verified. The remaining 116 directory entries require Advanced capability confirmation. Sony STR-DH790 is deliberately directory-only because the retrieved manufacturer troubleshooting page is not a complete capability table.

Thirteen playback-device choices include Apple TV 4K, NVIDIA SHIELD TV/Pro, and clearly unverified generic/model-dependent entries. A documented output specification is only an upper bound, not a certified client/file compatibility profile. Device, firmware and player settings must be checked on the user's actual system. TV model and app/version text are descriptive; no automatic TV/app capability lookup or server/device discovery is performed.

**Advanced** can replace receiver selection, choose allowed DTS/AC-3/PCM targets, control source preservation, set preferences and valid bitrate/PCM ceilings, and add per-source/channel-scope rules. Explicit target rules do not silently fall back. Stereo-specific rules win over all-channel rules. Custom capabilities are user-confirmed rather than manufacturer verified. Preferences fall back to another allowed encoder only when exact layout preservation is possible.

The chosen receiver, player/connection restrictions, confirmed path formats and actual encoder capabilities all constrain conversion. DTS-HD and DTS core are distinct; an AC-3-only receiver no longer automatically preserves E-AC-3. PCM precision/rate reductions are displayed explicitly. ARC/S/PDIF conservatively excludes HD formats; unconfirmed TV passthrough is not assumed to work. Multichannel PCM is still not a conversion target.

#### Multiple named profiles

Create as many named profiles as you need: there is no artificial profile-count limit (available memory/storage still applies). The profile picker sits beside **Edit** and **New profile**. Each profile independently stores receiver, playback path, custom rules, and codec limits. **Edit** changes the active profile. **Manage** holds **Rename**, **Duplicate**, and **Delete**. Names are limited to 100 characters; a new name must differ from the other profiles’ names, ignoring capitals, and a duplicate is given “copy” and a number if needed. Profiles that already share a name, from an earlier version, still load. Profiles are identified by unique IDs.

Settings are saved locally in Electron's user-data directory as `playback-profiles.json`, using validated main-process IPC and atomic file replacement. The previous valid library is retained as `playback-profiles.json.backup`. An existing single `playback-profile.json` is automatically migrated to a profile named **My playback setup**, with the legacy file left intact. See [Damaged saved files](#damaged-saved-files) for what happens when it cannot be read.

Subsequent launches restore the active profile. Switching profiles or editing active conversion settings recalculates unfinished plans while preserving completed outputs, their execution reports and recovery state. Renaming alone does not reset results. Profile operations are rejected during imports/conversions. Deleting the active profile selects the first remaining profile; deleting the last returns to setup. Canceling an edit/new profile discards the draft. Conversion uses one active profile for the entire queue; there is no automatic multi-profile batch export or per-file profile selection.

#### Desktop workflow

**Queue** centers the queue, with a compact profile picker and an **Output folder** shortcut next to the conversion controls. The queue toolbar exposes selection, retry, clearing completed jobs and clearing the queue. **Queue options** holds filters and the destination and disk-space preview. Open a file’s **Details** to see its track plan; blocked plans and safety warnings are shown without opening Details. **Settings → Privacy & updates** contains diagnostics and app limitations. Receiver setup keeps advanced audio rules in a dialog; Done or Escape closes it without saving the profile. The UI requires a minimum 960×680 desktop window.

#### Appearance

**Settings → Appearance** holds everything about how Audiority looks, and each change shows and is saved at once.

- **Design:** New, Classic, Receiver or Glass, each shown as a small picture in your colors.
- **Theme:** Clean Light, Warm Light, Graphite Dark, Midnight, High Contrast, Paper, Sandstone, Ocean Light, Rose Light, OLED Black, Forest Dark, Slate, Plum Dark, Receiver, Glass, or one of your own. Until you pick one, each design brings its own colors.
- **Accent color:** buttons and highlights in a swatch or any color you choose; **Theme’s own color** undoes it. It stays when you change theme or design. A color too faint or too strong to read on a theme is shown a little darker or lighter there, and your themes are not changed.
- **Light and dark:** **Follow my computer** is off unless you turn it on. Choose a theme for when the computer is light and one for when it is dark. Picking a theme in the list above changes the one for the present setting.
- **Text size:** Small, Normal or Large.
- **Spacing:** a compact queue, and reduced motion.
- **Share my look… / Open a look…:** one small file with design, theme, accent, text size and spacing. It holds no file paths or settings of yours, apart from the name of a theme you made. Theme files saved by earlier versions open too. A file with anything unexpected in it is refused and nothing changes.
- **Edit every color…:** all thirteen colors with a name each. It copies a built-in theme before changing it, warns about text that is hard to read, and **Fix hard-to-read colors** corrects it in one step.
- **Reset appearance…** puts design, colors, text size and spacing back to how they were at first, and keeps your themes.

A true first start also offers the four designs as **Pick a look**, which can be skipped. It is not shown after an update.

#### Application settings and statistics

Use **Queue / Activity / Settings** navigation. Settings groups preferences under **Files & queue**, **Audio & subtitles**, **Performance**, **Appearance**, and **Privacy & updates**. Unsaved changes stay in place when switching categories. App-wide preferences are saved in `app-settings.json`, with validation, atomic replacement and a previous-valid-file backup. Receiver, exclusion and downmix rules remain per profile.

Settings include remembering the output destination (on by default), preserving imported season structure, output suffix, encoder threads (automatic or a limit), 1–4 concurrent inspections (default 2), idle sleep prevention during conversion, and local statistics privacy. Changes save only while import/conversion is idle. Thread settings are hints to supported encoders, not a strict CPU cap; the bundled AC-3, DTS and PCM encoders report no threading support, so the saved 0–16 limit is retained while the control explains that limitation. Display sleep is permitted. The Settings diagnostics export includes application/tool versions and encoder capabilities. Failed jobs also offer a report preview and export. Shared job reports redact paths, file and folder names and track titles by default, leaving very short or common words; including full local details requires an explicit checkbox. Preview the exact JSON before saving. Changing the selected attempt or path checkbox immediately clears the previous preview and disables Save until the new report loads. Nothing is uploaded. Sleep is prevented only while a queue runs: pausing it lets the computer sleep once nothing is converting.

Settings, profiles, themes, statistics and queue state live in Electron’s per-user application-data directory: `~/Library/Application Support/audiority` on macOS and `%APPDATA%/audiority` on Windows.

Statistics are stored locally in `statistics.json`. Completed means a newly generated output passed verification. **Source data processed** counts the full size of successful source files, not the amount of audio re-encoded. **Output written** counts the resulting MKV bytes, excluding subtitle sidecars. GB is decimal (1,000,000,000 bytes). Source/output sizes are not a claim about compression efficiency or audio quality. Failed/cancelled attempts contribute processing time and attempt counts, but not successful bytes or track counts. Retrying failed work only adds successful bytes on completion; deliberately producing another output counts as another operation. Already-compatible/skipped files and import failures are not conversion attempts.

Counters include encoded/copied audio tracks, DTS-core extraction, downmixing, processing time, media duration, codec pairs, profile breakdown and UTC daily activity. Lifetime totals persist; daily breakdown is bounded to 366 days (the page shows the latest 30), recent history to 200 attempts, and profile breakdown to 1,000 names with an overflow bucket. History begins with this feature, not earlier conversions. Profile names are recorded; media filenames are opt-in, full paths never are. Disabling filename storage purges recorded filenames and the previous statistics backup. Disabling recording pauses new events without deleting history. Export and explicitly confirmed reset are available; exported files are the user's responsibility. Before replacing malformed or schema-invalid saved data, its exact bytes are archived beside it as `<name>.damaged-<sha256>`. Repeated failed saves reuse an archive only after confirming it is a regular file with identical bytes; older recovery archives remain untouched. Failure to preserve that data blocks replacement. Existing valid backups are preserved; filesystem read and backup-write errors still block saves. A statistics save failure is surfaced without marking a verified media conversion as failed. History is not crash-resumable: a crash between output completion and statistics persistence can leave a completed output uncounted.

#### Efficiency changes and benchmark

Progress messages are throttled, active cards are patched instead of rebuilding the queue, profile navigation is cached until its inputs change, and hidden application pages avoid queue rendering. Inspection runs in a bounded ordered pipeline. Sidecar association is indexed once per imported directory and matches filename case consistently on Windows; ambiguous associations remain excluded. External subtitle files and FFprobe verification output are hashed incrementally, retaining preservation checks without accumulating complete packet JSON in memory. Copied video, original audio and subtitle payloads now share one streaming packet scan of the source and one of the output; codec headers and embedded fonts reuse structural probes. Strict changed-audio decoding and DTS-core equality remain additional checks. Queue state still uses memory; these are not unlimited-library or encoding-speed guarantees.

Run `npm run benchmark` for a synthetic Electron benchmark. On the development machine, 200 progress updates with 5,000 queued files / 50 visible cards took approximately 5 ms using patches versus 224 ms rebuilding; sidecar lookup for 300 episodes took approximately 1.3 ms including indexing versus 1,129 ms using repeated scans. Simulated 24 × 10 ms inspections took approximately 275 / 130 / 67 ms at concurrency 1 / 2 / 4. These are local synthetic measurements, not real media throughput or promised speedups; storage and encoder workload determine end-to-end performance.

`npm run benchmark:resources` measures a disposable 1,000-job recovery and 30 × 1,000 add/expand/select/clear cycles. It reports forced-GC heap and idle process samples; the synthetic harness is excluded from the packaged app. Queue advisory saves coalesce for 150 ms, while ownership/publication/finalization fences remain immutable and durable. Failure bodies stay in the main process and load only when their preview opens.

Theme files use version 1, a name, light/dark mode and the 13 colors. Look files add a design, accent color, text size and spacing. Only six-digit hexadecimal colors and known names are accepted; opening a file never runs CSS or JavaScript, and files over 64 KB are refused. The editor warns about text that is hard to read but does not prevent saving it.

#### Folder imports and anime subtitles

Use **Import folder** or drop a folder on the queue page to recursively discover media, including season subfolders. There is no fixed file-count cap; discovery is cancelable and inspection uses bounded concurrency, while queue memory still limits very large libraries. Overlapping imports are deduplicated. Hidden directory entries and generated outputs matching the current suffix or standard Audiority/partial filenames are skipped. The output folder itself is not excluded, so importing from the same folder is supported; other unmarked media in that folder is eligible for import. Folder discovery uses a media-extension allowlist; individual file selection can still probe other extensions.

The output preserves the selected root folder and its season paths. For example, importing `Anime/Season 01/Episode 01.mkv` from the `Anime` folder writes `Converted/Anime/Season 01/Episode 01.audiority.mkv`. Already compatible files are skipped rather than copied, so the destination is not necessarily a complete duplicate of the show.

Embedded cover art is stream-copied and verified for image format and payload, without requiring playback timestamps. Cover art does not count as playable video when checking a language-filtered plan. Embedded ASS/SSA tracks and attachments remain stream-copied. Conversion verification compares subtitle/attachment payload hashes, codec header hashes and relevant metadata, including subtitle dispositions. A real FFmpeg regression test covers styled ASS effects and an attachment payload fixture; it is not a glyph-rendering or visual typesetting test.

Matching external `.ass`, `.ssa`, and `.srt` files are copied beside a converted episode, preserving suffixes: `Episode 01.eng.forced.ass` becomes `Episode 01.audiority.eng.forced.ass`. Matching requires an exact media stem or stem followed by a dot in the same directory. Ambiguous matches are flagged rather than assigned. Sidecars are copied, not embedded, and are only exported when the video is converted. External font files/folders are reported but not automatically attached or copied. Subtitle-copy failures produce warnings; review these before treating an export as complete.

ASS preservation does not guarantee client rendering. The app does not convert ASS to SRT or burn subtitles into the video. The selected Plex/Jellyfin client may still need server-side video transcoding or a different player.

Unconvertible tracks remain original with **unresolved compatibility** warnings and never silently downmix. Mixed files can still convert their other tracks, but the app clearly says that the unresolved tracks may not play. Audio conversion does not fix unsupported video hardware decoding and does not guarantee Plex/Jellyfin direct play, subtitle compatibility or container support. No server credentials are requested and nothing is uploaded.

#### DTS → Dolby Digital mode

Create or edit a profile and choose **DTS → Dolby Digital (AC-3)** under **Conversion mode**. Save directly from this screen; receiver and playback-path setup are not required. Select an AC-3 bitrate ceiling and review the effective policy. Every DTS/DTS-HD track selected by the language policy receives an AC-3 version alongside its retained original. Other audio is copied. If the default source audio is DTS, its AC-3 counterpart becomes default; an existing non-DTS default is preserved. Files without DTS follow the existing skip/language-filter behavior.

Surround fitting (below) covers 7.1 and other layouts AC-3 cannot hold. With it turned off, approve explicit layout rules first; unknown or unsupported layouts then block the job. This mode never substitutes a DTS core for Dolby Digital. Manual format rules, exclusions and replacement preferences are inactive here and preserved for other modes. Original audio increases output size, and AC-3 encoding is lossy. Video and subtitle preservation and source-file/Auto-Trash safeguards remain unchanged. Actual playback still needs testing on the target device.

#### Legacy compatibility settings (per profile)

Open **Edit playback setup → Edit Advanced Audio Rules → Conversion Matrix**.

- **Extract compatible DTS core** is enabled by default. Inspection runs `dca_core` on a short sample of extended DTS audio and probes the result. When the profile allows ordinary DTS, a suitable existing core is copied through that filter without another lossy encode. Output verification checks the actual codec profile, sample rate, channels and layout, compares the complete extracted payload with the source core, and decodes changed audio across its full duration before publication. A requested core with no usable inspection result remains unresolved rather than silently substituting a lossy encode; explicit DTS-core mode blocks that job. Extraction never invents a 5.1 core. Supported sources are still preserved when preservation is enabled in playback mode.
- **Make surround sound fit the chosen format** is on by default, including for profiles saved by older versions. It applies to From → To rules and DTS → Dolby Digital mode. Rear speakers of 5.1, 5.0 and quad move to the side positions with every channel separate. Bigger layouts (6.0 to 7.1.4) are mixed to 5.1, and the original track is always kept, even in profiles that replace originals. DTS has no 2.1, 3.0, 3.1, 4.0 or 4.1, so those are stored as quad, 5.0 or 5.1 with the unused speakers silent. Speakers with no exact match play from the nearest ones (`src/speaker-layouts.js`). Surround to PCM still needs an approved stereo downmix. Turn it off to stop and ask instead.
- **Allow downmixing** is opt-in; the initial rule is `7.1 → 5.1(side)`. Add/edit rules for known 7.1, 6.1 and 5.1 variants to 5.1(side), 3.1 or stereo. An explicit smaller output takes priority over accepting a larger DTS core. Mixing uses FFmpeg's layout-aware resampler with matrix normalization, then an allowed encoder. DTS in the bundled build does not encode 3.1: automatic selection can fall back to AC-3, but an explicit DTS-only conversion remains unresolved. Stereo PCM remains the only PCM target. Unlisted/unknown layouts are unchanged.
- **Never convert these formats** overrides core extraction, downmixing and per-source conversion rules. DTS and extended DTS have separate selections. Excluding E-AC-3 preserves it at any channel count, even if the receiver profile does not confirm playback; the warning remains visible.

Example for an older receiver: enable core extraction, enable `7.1 → 5.1(side)`, and exclude E-AC-3 only if you want your player to handle it. DTS-HD with a suitable core uses that core; FLAC 7.1 is mixed and encoded to a compatible target; excluded E-AC-3 remains unchanged. Downmixing sacrifices discrete channel positions, and re-encoding removes object metadata. Original input files remain untouched.

Testing includes real 7.1 → 5.1/3.1/stereo conversions, byte-identical excluded E-AC-3 packet checks, and real core-filter output verification. No DTS-HD fixture is included: HD policy decisions are unit-tested, while the filter integration fixture is ordinary DTS.

Genuine DTS-HD acceptance is opt-in and remains **unverified** until suitable input is supplied. `test/genuine-dtshd.test.js` requires both `AUDIORITY_TEST_DTSHD=1` (consent to temporary output creation) and `AUDIORITY_DTSHD_FIXTURE` pointing to a legally usable fixture under 128 MiB and at most 60 seconds. Run it with `node --test test/genuine-dtshd.test.js` and the usual media-tool overrides. It rejects ordinary DTS, requires a genuine MA/HRA 5.1 source and six-channel core, uses automatic inspection/planning, verifies the output and source hash, and removes its temporary outputs. A skipped test is not acceptance evidence. Run MA and HRA fixtures separately on both native platforms. This does not sign off full-movie synchronization, target-player playback, or installed Windows 11 behavior.

Changed-audio integrity verification adds full reads and decoding (without writing another audio file); it does not re-encode the published track. Conversion stage timing and total elapsed time must be measured separately before making performance claims. Chapters and stable global metadata are checked before publication; relative stream start/end checks use a shared clock and allow common container shifts, codec padding and timestamp rounding. Converted text subtitle cue timing is checked against a streaming SubRip reference. Full-movie playback synchronization still needs target-player acceptance.

### Run locally

Requires Node.js 22.24 or newer for development. On recent Windows 11 builds, Node.js 22.14 reports inconsistent file identities, so conversions run through it stop with “Temporary output was replaced.” Packaged apps use Electron's own runtime and are not affected.

```sh
npm install
npx --no-install install-electron
# macOS Apple Silicon (use prepare:tools:windows on Windows x64)
npm run prepare:tools:mac
npm start
```

FFmpeg and FFprobe are development dependencies with platform-specific binaries. End users of a correctly packaged app do not need Node.js or separately installed tools. If npm blocks the FFmpeg install script, review/approve it or run `node node_modules/ffmpeg-static/install.js`.

```sh
npm test
npm run test:ui
npm audit
```

`npm run test:ui:themes`, which `test:ui:list` runs too, checks the theme editor, measures the colors drawn for every built-in theme in every design and with extreme accent colors, and checks that all text follows the text size. `npm run test:features` opens the app in every design, uses every feature by its own button and checks the result, including after a restart. `npm test` runs policy tests and real conversions of generated media, including mixed audio, stream copying, subtitles, metadata, unchanged inputs, output-name collisions, unsupported 7.1, corrupt input, and cancellation.

### Conversion policy

In the application, the selected playback profile takes precedence over the legacy default table below. Supported sources can remain original even when not a conversion target (for example TrueHD on a capable HDMI path); unsupported DTS/E-AC-3/PCM can be converted. The legacy behavior remains available internally for profile-free engine tests, not as a way to bypass onboarding.

| Source | Action |
| --- | --- |
| DTS, AC-3, E-AC-3 | Copy, including DTS-HD profiles already present |
| PCM stereo | Copy |
| Known lossless stereo | PCM stereo; preserve known integer precision |
| Known lossy stereo | PCM stereo, avoiding another lossy compression stage |
| Known lossless mono/surround | DTS at 1,411,200 bit/s if exact layout is supported |
| Known lossy mono/surround | AC-3, up to 640 kbit/s, if exact layout is supported |
| Unsupported layout, unknown codec/compression | Copy and explain why |

Mono never becomes two-channel PCM. Stereo PCM is larger than lossy stereo, and cannot recover prior losses. DTS/AC-3 both introduce losses; this is a compatibility policy, not a perceptual quality optimizer. Source bitrates across codecs cannot determine the least-lossy result. WavPack is treated as ambiguous because it may be hybrid. No DTS-HD/Atmos encoder is included; re-encoding object-based sources may discard object metadata. DTS uses FFmpeg's experimental `dca` encoder.

Capabilities are queried from the actual bundled encoders. Sample rate is preserved when supported; otherwise the plan explicitly shows resampling. In the current development build, DTS supports `5.1(side)` but not `5.1` (back-surround). Surround fitting handles these in DTS → Dolby Digital mode and From → To rules. In playback mode, back-surround and 7.1+ tracks stay original unless a downmix rule covers them. Consequently, not every output is restricted to target codecs.

AC-3 can accept some back-surround inputs but signals side-surround on decode; those tracks are also retained to preserve exact speaker positions. AAC with an unreadable/unspecified layout is retained too. This strict safety choice means not every AAC 5.1 source will convert automatically.

### Safety and limitations

- Up to four conversions at a time, streaming via local FFmpeg processes; no whole-file loading and no uploads. CPU encoding; no GPU acceleration claim.
- MKV output. Streams, global metadata, chapters, and compatible attachments/subtitles are mapped. Known incompatible MKV streams block the plan before conversion; other unsupported streams fail safely rather than being silently discarded. MP4 text subtitles become SRT.
- Free-space preflight is conservative, not an exact size prediction. Filesystem size limits, damaged/encrypted/DRM media, and FFmpeg decoder support still apply.
- Output verification checks stream counts, audio codec/layout/rate, requested AC-3 bitrate, copied payload hashes and relative timing. Changed audio receives full decoding and interval coverage checks. Copied subtitles receive individual timestamp/duration checks. Lossy re-encoding changes audio samples, and playback rendering still needs checking in the intended player.
- Embedded JPEG/PNG covers remain Matroska attachments with verified image bytes and metadata. Verification uses bounded memory and small temporary timing records, with cleanup after the checks.
- Temporary media is exclusively reserved and FFmpeg writes through its owned descriptor. Cleanup removes only recorded matching identities, never a matching filename alone. Startup can remove an unfinished write only with trustworthy creation identity; uncertain legacy files are retained. Verified snapshots are checked before and after publication and before finalization. Symlinks and unrelated partial filenames remain untouched; unavailable or locked paths do not block startup.
- Final publication prefers an atomic hard link and chooses a unique name. When links are unavailable, a bundled native helper performs an exclusive same-folder rename without replacing an existing destination. On macOS drives without exclusive rename, such as exFAT, the helper first claims the unused name with a one-byte placeholder and replaces only that placeholder; an interruption at that moment can leave the placeholder behind. On Windows, renaming on exFAT or FAT32 can change the file's ID, so the helper holds the file open and reports the new ID; an interruption at that moment leaves the job marked for review with its original retained. No media is copied directly into its final filename. A disposable preflight checks publication support before encoding; unsupported destinations fail with an actionable error. Publication intent is saved before exposing the name, and restart recovery reconciles matching file identities before cleanup. Ambiguous files are retained for review; recovery never triggers Auto-Trash. This covers process interruption, not a guarantee against power loss or every filesystem fault. FAT32 still has its per-file size limit. Actual external-drive and installed Windows acceptance remain required.
- Queue records persist in local `queue.json` with atomic replacement and a previous-file backup. Unfinished queues are restored at startup without asking; Clear removes them. Restored sources are re-inspected against the active profile; interrupted conversions restart from the beginning, never from a partial file. Missing sources are flagged. Completed outputs remain unless **Settings → Files & queue → Clear completed jobs on restart** is enabled (off by default). Queue storage necessarily includes source, sidecar, output and temporary paths even when statistics filenames are disabled. Corrupt queue bytes are archived before replacement; existing valid backups are preserved and filesystem errors still block saves. Cancel leaves later jobs pending. Folder scanning is cancelable with no fixed file-count cap; memory, disk space and filesystem limits still apply.
- During a write pause of 30 seconds or longer, progress shows the last confirmed activity and suppresses the finish estimate. Finishing the MKV and verification remain separate steps. Private build identifiers appear in Settings and diagnostics.

### Package for macOS and Windows

Target-specific cross-building is configured. Each target requires its prepared media tools and publication helper. Validation rejects nonfree builds but does not certify redistribution compliance. Review matching notices and corresponding-source obligations; the Audiority license does not replace third-party licenses. Native platform testing and signing remain outstanding.

```sh
# Put arm64 macOS tools and ffmpeg-license.txt in legal-tools/ first.
npm run dist:mac
```

On Windows PowerShell:

```powershell
# Downloads the pinned Windows toolchain and matching provider material.
npm run prepare:tools:windows
npm run dist:win
```

`npm run pack` validates the prepared host platform only and creates an unpacked application. Release targets are macOS DMG and Windows NSIS installer (a macOS ZIP is also generated for update delivery; Windows portable targets are excluded). Both explicitly reference `build/license.txt`, also bundled as a resource. It contains the Audiority license and a local-data notice. When LICENSE changes, update it too; a test checks that they match.

NSIS uses an assisted setup wizard with destination selection, defaults fresh installs to the current user, and offers all-users installation with elevation. Existing installation registry entries retain their scope and location. The app ID is unchanged, and uninstalling does not delete application data by default. DMG uses electron-builder's explicit license configuration for mount-time acknowledgement. macOS authorization when copying to Applications depends on account permissions and system configuration; a password prompt is not guaranteed.

Release scripts validate the selected target before invoking electron-builder. `npm run prepare:tools` validates both target folders; `-- --host` selects the host and `-- mac` / `-- win` select an explicit target. Each validates its toolchain pins and native helper before packaging. macOS bundles `legal-tools/` and Windows bundles `legal-tools-win/` directly as `resources/tools`, including supplied notices. Environment overrides still select development/test tools but do not change release resources. `src/tools.js` already resolves this packaged location.

Validation checks native executable headers and rejects embedded `--enable-nonfree`. Compatible host binaries are also executed; foreign Windows binaries on macOS receive static checks only. Cross-building is supported by the configuration, but successful Windows installation and conversion still require native Windows testing. Each target must have its own nonempty `ffmpeg-license.txt`; presence is not a legal compliance certification. Review matching source distribution, build configurations, third-party notices and applicable licensing before public distribution. Unsigned Windows builds are explicitly supported; signing/notarization would require a separately configured future change. Newer FFmpeg compatibility-track mappings put attachments last and explicitly copy their codecs, preserving fonts rather than dropping them.

### Publication helper and conversion checks

`npm start`, `npm test`, GUI smoke, and restart acceptance prepare the host publication helper automatically. macOS arm64 builds require Xcode Command Line Tools (`xcrun clang`); Windows x64 builds require Visual Studio C++ Build Tools. Installed applications include the helper and do not compile anything.

`npm run prepare:native -- mac` or `-- win` builds and validates the corresponding helper. Cross-packaging consumes the matching binary and `manifest.json` under `build/native/mac-arm64/` or `build/native/win-x64/`. The non-publishing native-validation workflows produce these artifacts. Restore each artifact to its matching folder before cross-packaging. Source hash, build-recipe hash, binary hash, protocol, and architecture are validated; foreign artifacts receive static checks until executed on their native platform.

For a local Windows x64 build on a Mac, the helper can also be cross-compiled with `npm run prepare:native -- win --zig /absolute/path/to/zig`. This explicit option requires Zig 0.15.2; verify its archive against the checksum in the [official download index](https://ziglang.org/download/index.json) before supplying the compiler. The helper uses Unicode arguments, statically linked compiler support, and the [Universal CRT supplied by Windows 10 and later](https://learn.microsoft.com/en-us/cpp/windows/universal-crt-deployment). Its manifest additionally records the compiler version, target, and binary hash. Installed applications require no compiler. Build a private installer with `electron-builder --win nsis --x64 --publish never` and a separate output directory; native Windows testing is still required.

Development prefers the prepared native FFmpeg/FFprobe pair when both have executable headers; Git LFS pointer text falls back to the development tools. Explicit `AUDIORITY_FFMPEG` and `AUDIORITY_FFPROBE` overrides remain available; packaged builds use their bundled resources. A private WAV fixture checks the verifier's required probe options and SHA-256 packet output before media conversion. Windows writes the reserved regular file through standard output using FFmpeg's seekable `handle:` protocol; macOS retains its owned descriptor transport. The cached fixture check requires a finalized Matroska segment, expected audio/duration, full decoded sample hashes and a verified seek. Required plan encoders, filters, and muxers are checked. Unsupported tools fail early with their paths and versions.

Encoded audio coverage is checked per source/output track, including tracks shorter than the movie. Streaming packet timings are reused where possible; insufficient timings fall back to decoded frames. Comparisons allow codec-frame padding and timestamp rounding. Existing strict decoding, copied-payload checks, source-identity checks, and explicit layout policies remain in place. Relative start/end timing is checked for copied streams, encoded audio and extracted cores against the common stream clock. These checks do not establish perceptual quality or replace full-length target-player synchronization tests.

Failed imports remain removable queue entries. **Retry inspection** refreshes the plan under the same job ID and returns it for review without starting conversion. The latest two failure reports (bounded to 128 KiB each) survive retry, reload, and restart. They contain stage, available timings, track plan, and tool identity; local records can contain personal paths independently of Statistics settings.

Unknown-duration conversion uses indeterminate progress with elapsed time and measured activity. Verification retains phase-specific progress. Media publication is a metadata operation; external subtitle copies show actual byte progress. Pending jobs can be moved to the top while another conversion is active.

### Structure

- `src/policy.js`: conservative per-track decisions.
- `src/catalog.js`: offline receiver/device directory, capability confidence, and manufacturer references.
- `src/profiles.js`: settings validation, playback-chain constraints, and source profile identification.
- `src/settings.js`: safe local settings loading/saving.
- `src/profile-library.js`: named profiles, migration, validation, atomic library persistence and recovery backup.
- `src/themes.js`: validated built-in/custom palettes and appearance persistence.
- `src/app-state.js`: application preferences, statistics accounting/storage and ordered bounded inspection.
- `src/ui/pages.js`: Settings/Statistics navigation and rendering.
- `scripts/benchmark.js`: repeatable synthetic queue/sidecar/inspection benchmarks.
- `src/imports.js`: recursive discovery, safe output paths and subtitle-sidecar matching.
- `src/engine.js`: probe, encoder capabilities, process execution, progress, cancellation, safe publication and verification.
- `src/main.js`: trusted desktop IPC, dialogs and sequential queue.
- `src/preload.js`: narrow sandbox bridge.
- `src/ui/`: offline user interface, with text-only file rendering and restrictive CSP.
- `src/ui/onboarding.js`: searchable receiver selector, custom rules, playback setup and saved-profile navigation.
- `src/ui/list-design.js`: the New design's list and side panel; Classic cards stay in `renderer.js`.
- `src/ui/appearance.js`: the Appearance page, the color editor and shared looks.
- `scripts/prepare-tools.js`: in-place target-specific tool validation and distribution gate.

### Symlinked inputs and dialogue boost

Input file and directory symlinks are followed, including targets outside the selected folder. Canonical paths prevent repeated traversal of directory cycles and duplicate targets within a scan; broken or unresolvable links are skipped with warnings. Generated-output checks cover both the link name and target name. Output subfolder symlinks remain prohibited. Sidecar matching still uses imported directory entries; symlinked subtitle sidecars are not automatically followed.

**Auto-Trash acts on the resolved media target, not the symbolic link.** Disable Auto-Trash if that target is shared with another library or application.

Dialogue boost recognizes `7.1`, `7.1(wide)`, and `7.1(wide-side)` sources when a matching downmix rule explicitly permits conversion to 5.1. It still requires the boost setting, affects only the center channel, and may clip loud peaks. It does not automatically authorize new downmix rules.

When the profile library is damaged, every readable profile is kept and an unreadable one is restored from the last good copy where possible (see [Damaged saved files](#damaged-saved-files)). The next save keeps a copy of the damaged file and leaves the last valid backup in place. If the old file cannot be read, or its copy or backup cannot be written, it is not replaced. If legacy migration cannot be saved, the migrated profile remains usable in memory with a warning; it must be saved successfully to persist across restarts.

### Windows desktop and installed-app validation

Windows keeps a native frame/menu, Segoe controls, responsive layouts and system high-contrast colors. Window bounds/maximized state are validated and restored within the current monitor work areas; disconnected monitors and small scaled desktops cannot restore an off-screen window. Taskbar progress follows actual measured activity, including indeterminate work and pauses between jobs. Startup presents queue-recovery progress while inspecting saved sources; closing drains inspection and retains unprocessed saved entries.

Windows media operands use extended absolute paths without rewriting filter graphs, metadata or pipe URLs. Private media staging names are short UUID names, while final names are validated before encoding and during collision selection. Sharing/access failures receive bounded retries; uncertain publication identities stay guarded for recovery. The installer contains one verified FFmpeg/FFprobe pair, not additional development fallback binaries.

The non-publishing Windows workflow runs both hosted Windows images and produces **unsigned-windows-test-build-windows-2022** and **unsigned-windows-test-build-windows-2025** artifacts containing the installer, blockmap, update metadata and SHA-256 checksums. Its candidate version is overridden for validation only; package.json and public releases are not changed. Installer artifacts are test builds, not automatically published releases. Checksums detect file mismatches and do not authenticate an unsigned publisher.

A shared native Windows acceptance action tests fresh current-user installation and upgrades in both scopes using v1.8.0 source packaged with the current builder. It launches the actual installed executable with an isolated profile and generated media, verifies bundled tools, long/Unicode paths, minimized conversion, native rename publication, persisted failure reports, restart recovery and taskbar activity, and retains screenshots/logs/reports. Local-feed tests reject a corrupt installer, download the exact candidate, capture the real queue-save/install handoff and simulate launch failure; the coordinator separately executes NSIS and verifies scope/location/data preservation. Interactive UAC, wizard cancellation, real external/network drives, physical mixed-DPI monitors and target-player playback still require PC acceptance.

`npm run test:packaged -- --executable PATH --root EMPTY_TEST_DIRECTORY` exercises a real packaged app through an external Playwright harness. The dependency is development-only; no test bridge is shipped. Installer automation is restricted to clean disposable Windows CI accounts and refuses to replace pre-existing Audiority installations. Never point acceptance roots at personal profiles or the only copy of media.

### Conversion audit and normalization recovery

Manual profiles also offer additional input formats such as MP2, WavPack, TTA, MLP and Windows Media Audio. An available rule still requires a decoder, a known speaker layout and safe MKV preservation. A track with 3 to 8 channels that states no layout is read in the usual speaker order, with a note and with the original kept. Above 8 unnamed channels, or with a speaker Audiority does not know, explicit requests are blocked. Preview shows the requested bitrate and estimated new audio allocation.

If normalization changes internal audio timing, the job fails before publication and offers **Retry without normalization**. That action retries only the affected file, retains its source-bound override across restart and leaves the saved profile intact. Converted and retained streams still receive full verification.

Retained multichannel PCM may lack identifiable speaker positions in MKV. Audiority warns when that happens and protects the source from Auto-Trash, even when the sample payload matches. Review the converted track on the intended playback device.

## 📄 License

Copyright © 2026 Revanth Kolla. Audiority is source-available under the [Audiority Source-Available License 1.0](LICENSE). It is not open source. This summary does not replace the license.

- **Allowed:** personal and other noncommercial use, reading the code, and changing it.
- **Reusing any part in your own app:** credit Audiority, keep the app free, publish its full source and use this same license.
- **Not allowed:** selling it, using it in paid or closed-source products, removing credit, or using it to train AI models. Competing apps may use it only under the reuse terms above.

Versions up to 1.8.0, and source published before this license was added, remain under the MIT License. Bundled components keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). For other permissions, [open an issue](https://github.com/RevanthKolla24/Audiority/issues).
