// Read only explicit values from the isolated preload bridge, before first paint.
document.documentElement.dataset.platform = window.audiority.platform;
document.documentElement.dataset.design = window.audiority.design;
if (window.audiority.insetTitle) document.documentElement.dataset.insetTitle = '';
