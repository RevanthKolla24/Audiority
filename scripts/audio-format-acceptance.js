// Exercise the installed app through its public UI and IPC, with disposable
// state and an external reference fixture. Never use a personal app profile.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { launchPackaged, closePackaged, ownedRoot } = require('./packaged-acceptance');
const { newProfileSettings } = require('../src/profiles');
const { hashFile, run } = require('../src/engine');
async function audioAcceptance(executable, directory, reference) {
  const root = await ownedRoot(directory), input = path.join(root, 'Stereo WMA.wma');
  let app;
  try {
    app = await launchPackaged(executable, root);
    const tools = Object.fromEntries(['ffmpeg', 'ffprobe'].map(name => [name, path.join(app.identity.resources, 'tools', name + '.exe')]));
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2.37:sample_rate=48000', '-ac', '2', '-c:a', 'wmav2', input]);
    const ape = path.join(root, 'Lossless reference.ape'); await fs.copyFile(reference, ape);
    const originals = await Promise.all([input, ape].map(file => hashFile(file)));
    const settings = { ...newProfileSettings(), rules: [{ source: '*', scope: 'any', target: 'ac3' }] };
    await app.page.evaluate(settings => performProfile({ type: 'save', name: 'Any audio to Dolby Digital', settings }), settings);
    await app.page.evaluate(() => document.getElementById('change-setup').click());
    await app.page.waitForFunction(() => !document.getElementById('setup-save').disabled);
    await app.page.locator('#audio-format-search').fill('wma');
    await app.page.waitForFunction(() => document.getElementById('audio-format-count').textContent.includes('matching'));
    assert.equal(await app.page.locator('#rule-list [data-field=source]').inputValue(), '*');
    assert.ok(await app.page.locator('#rule-list option[value=wmav2]').count());
    await app.page.screenshot({ path: path.join(root, 'format-search.png') });
    await app.page.locator('#setup-cancel').click();
    const output = path.join(root, 'output'); await fs.mkdir(output);
    await app.electron.evaluate(({ dialog }, output) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [output] }); }, output);
    await app.page.evaluate(() => chooseOutputFolder());
    await app.electron.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, [input, ape]);
    await app.page.evaluate(() => window.audiority.pickFiles());
    await app.page.waitForFunction(() => !importing && items.size === 2);
    const getJobs = () => app.page.evaluate(() => [...items.values()]);
    const blocked = (await getJobs()).find(item => item.name.endsWith('.ape'));
    assert.ok(blocked.blocked && blocked.tracks[0].originalIncompatible);
    const card = app.page.locator(`[data-id="${blocked.id}"]`);
    await card.locator('.job-details-toggle').click();
    await card.locator('label').filter({ hasText: 'Convert without embedding this original' }).locator('input').check();
    await app.page.waitForFunction(() => [...items.values()].every(item => !item.blocked));
    await app.page.reload();
    await app.page.waitForFunction(() => !startupBusy && items.size === 2 && [...items.values()].every(item => item.status === 'Ready'));
    const resumed = (await getJobs()).find(item => item.name.endsWith('.ape'));
    assert.equal(resumed.tracks[0].replaceOriginal, true);
    await app.page.evaluate(() => window.audiority.start());
    await app.page.waitForFunction(() => !running && [...items.values()].every(item => item.status === 'Complete'), undefined, { timeout: 180000, polling: 100 });
    const jobs = await getJobs(), audio = [];
    for (const item of jobs) {
      const streams = JSON.parse((await run(tools.ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', item.output])).stdout).streams;
      audio.push(streams.filter(s => s.codec_type === 'audio').map(s => s.codec_name));
    }
    assert.deepEqual(audio, [['wmav2', 'ac3'], ['ac3']]);
    assert.deepEqual(await Promise.all([input, ape].map(file => hashFile(file))), originals);
    await app.page.screenshot({ path: path.join(root, 'converted.png') });
    await closePackaged(app.electron); app = await launchPackaged(executable, root);
    await app.page.waitForFunction(() => !startupBusy && items.size === 2 && [...items.values()].every(item => item.status === 'Complete'));
    const report = { windows: app.identity, search: true, wildcard: true, retainedWma: true, approvedOriginalExclusion: true, sourceHashesUnchanged: true, reload: true, restart: true, audio };
    await fs.writeFile(path.join(root, 'audio-format-report.json'), JSON.stringify(report, null, 2));
    console.log('PASS installed audio rules, search, WMA conversion, explicit original exclusion, persistence, source protection and restart');
  } finally { if (app) await closePackaged(app.electron); }
}
if (require.main === module) audioAcceptance(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { audioAcceptance };
