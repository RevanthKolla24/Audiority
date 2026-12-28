// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Read only explicit values from the isolated preload bridge, before first paint.
document.documentElement.dataset.platform = window.audiority.platform;
document.documentElement.dataset.design = window.audiority.design;
// New, Receiver and Glass share one layout; Classic has its own.
document.documentElement.dataset.layout = window.audiority.design === 'classic' ? 'classic' : 'list';
if (window.audiority.insetTitle) document.documentElement.dataset.insetTitle = '';
