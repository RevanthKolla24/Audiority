// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
// The script needs /usr/bin/jq and BSD stat.
const options = { skip: process.platform !== 'darwin' };

// Without this, the script could find and write to the real project.
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => name !== 'CLAUDE_PROJECT_DIR' && name !== 'PWD' && name !== 'HANDOFF_JQ' && !name.startsWith('GIT_')));
Object.assign(env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

function project(t, lead) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority-handoff-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { env, stdio: 'pipe' });
  for (const file of ['.claude/hooks/handoff.sh', '.codex/hooks.json']) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  }
  fs.writeFileSync(path.join(dir, '.gitignore'), '.ai/\n');
  git('init', '-q', '-b', 'main');
  git('add', '.gitignore', '.claude', '.codex');
  git('commit', '-q', '-m', 'Start');
  fs.mkdirSync(path.join(dir, '.ai'));
  if (lead) fs.writeFileSync(path.join(dir, '.ai', 'LEAD'), `${lead}\n`);

  const run = (args, input) => {
    const result = spawnSync(args[0], args.slice(1), { cwd: dir, env, input: JSON.stringify(input), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const commands = JSON.parse(fs.readFileSync(path.join(dir, '.codex', 'hooks.json'), 'utf8')).hooks;
  const events = { start: 'SessionStart', prompt: 'UserPromptSubmit', stop: 'Stop' };
  const sessions = path.join(dir, '.ai', 'sessions');
  return {
    git,
    claude: (event, input = {}) => run(['/bin/sh', path.join(dir, '.claude/hooks/handoff.sh'), event], { session_id: 'claude-1', ...input }),
    codex: (event, input = {}) => run(['/bin/sh', '-c', commands[events[event]][0].hooks[0].command], { session_id: 'codex-1', ...input }),
    pages: () => fs.existsSync(sessions) ? fs.readdirSync(sessions).filter(name => name.endsWith('.md')) : [],
    page: id => fs.readFileSync(path.join(sessions, `${id}.md`), 'utf8'),
    // A log older than the last commit is what triggers the reminder.
    oldLog() {
      const log = path.join(dir, '.ai', 'HANDOFF.md');
      fs.writeFileSync(log, '# Handoff\n\n## Return log\n\n## Decisions\n');
      fs.utimesSync(log, new Date(0), new Date(0));
    }
  };
}

test('Codex records nothing while Claude leads', options, t => {
  const repo = project(t);
  repo.oldLog();
  for (const event of ['start', 'prompt', 'stop']) assert.equal(repo.codex(event, { prompt: 'Hello' }), '');
  assert.deepEqual(repo.pages(), []);
});

test('Claude records its session and points to Codex', options, t => {
  const repo = project(t);
  repo.oldLog();
  const output = repo.claude('stop', { last_assistant_message: 'Done.' });
  assert.match(repo.page('claude-1'), /^# Claude session/);
  assert.match(JSON.parse(output).systemMessage, /\/handoff-prep so Codex/);
});

test('Codex is told at start that it leads', options, t => {
  const output = project(t, 'codex').codex('start');
  assert.match(output, /Codex leads/);
  assert.match(output, /docs\/codex-lead\.md/);
});

test('a leading Codex records its session and points to Gemini', options, t => {
  const repo = project(t, 'codex');
  repo.oldLog();
  repo.codex('prompt', { prompt: 'Fix the queue' });
  const output = repo.codex('stop', { last_assistant_message: 'Queue fixed.' });
  const page = repo.page('codex-1');
  assert.match(page, /^# Codex session/);
  assert.match(page, /> Fix the queue/);
  assert.match(page, /> Queue fixed\./);
  assert.match(JSON.parse(output).systemMessage, /Gemini/);
});

test('Claude is warned at start that Codex leads', options, t => {
  assert.match(project(t, 'codex').claude('start'), /Codex currently leads/);
});

test('a leading Codex is told about unlogged Gemini branches only', options, t => {
  const repo = project(t, 'codex');
  repo.oldLog();
  repo.git('branch', 'gemini/a');
  repo.git('branch', 'codex/b');
  const output = repo.codex('start');
  assert.match(output, /gemini\/a/);
  assert.doesNotMatch(output, /codex\/b/);
});

test('an unreadable lead means Claude leads', options, t => {
  const repo = project(t, 'somebody else');
  repo.oldLog();
  assert.equal(repo.codex('start'), '');
  assert.equal(repo.codex('prompt', { prompt: 'Hello' }), '');
  assert.deepEqual(repo.pages(), []);
  assert.equal(repo.claude('start'), '');
  assert.match(JSON.parse(repo.claude('stop')).systemMessage, /Codex/);
});
