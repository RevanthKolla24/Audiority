// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// An IDE may run its own Electron shell in Node mode. Launch the desktop app normally.
delete process.env.ELECTRON_RUN_AS_NODE;
require('electron/cli.js');
