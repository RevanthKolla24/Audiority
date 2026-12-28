# Third-party notices

Audiority includes the components below. Each is licensed only under its own license. The Audiority license does not apply to them or restrict the rights they give you.

## FFmpeg and FFprobe 9.1

Copyright (c) the FFmpeg developers. Licensed under the GNU General Public License, version 3. The full text is in `ffmpeg-license.txt` in the application's `tools` folder. Audiority runs them as separate programs and does not modify them.

- FFmpeg source: https://github.com/FFmpeg/FFmpeg/tree/n9.1
- macOS build: https://ffmpeg.martin-riedl.de/ (library versions in `tools/provider-versions.txt`)
- Windows build: https://www.gyan.dev/ffmpeg/builds/ (library versions in `tools/provider-notices`)

## Electron and Chromium

Electron is licensed under the MIT License. Its license is in `LICENSE.electron.txt`. Chromium and its components, some of which use the GNU LGPL, are covered in `LICENSES.chromium.html`. Both files are included with the application.

## npm packages

These ship inside the application, with their license files in `app.asar`:

- MIT: builder-util-runtime, debug, electron-updater, fs-extra, js-yaml, jsonfile, lazy-val, lodash.escaperegexp, lodash.isequal, ms, tiny-typed-emitter, universalify
- ISC: graceful-fs, semver
- Python-2.0: argparse
- BlueOak-1.0.0: sax

lazy-val does not include a license file, so its license is reproduced here:

MIT License

Copyright (c) Vladimir Krivosheev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
