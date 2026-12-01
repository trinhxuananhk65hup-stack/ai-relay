import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandbox } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let auto, store, root;

before(async () => {
  root = sandbox();
  auto = await import('../core/automation.js');
  store = await import('../core/store.js');
});

test('lệnh Claude Code: tiếp tục phiên, tách phiên, chỉ cho phép công cụ nuaxospt', () => {
  const c = auto.buildCliHandoffCommand({ tool: 'claude-code', sessionId: 'abc', cwd: '/w' }, 'Hãy bàn giao');
  assert.equal(c.bin, 'claude');
  assert.deepEqual(c.args.slice(0, 5), ['-p', 'Hãy bàn giao', '--resume', 'abc', '--fork-session']);
  assert.ok(c.args.includes('mcp__nuaxospt__write_handoff'));
  assert.ok(!c.args.some((a) => /Bash|Edit|Write\b/.test(a)), 'không cho phép công cụ sửa máy');
  assert.equal(c.cwd, '/w');
});

test('lệnh Codex: exec resume theo id phiên', () => {
  const c = auto.buildCliHandoffCommand({ tool: 'codex', sessionId: 'x-1', cwd: '/w' }, 'P');
  assert.deepEqual(c.args, ['exec', '--skip-git-repo-check', 'resume', 'x-1', 'P']);
});

test('AppleScript dán và gửi; chat mới dùng Cmd+N', () => {
  const s1 = auto.buildPasteScript('Claude');
  assert.match(s1, /tell application "Claude" to activate/);
  assert.match(s1, /keystroke "v" using command down/);
  assert.match(s1, /key code 36/);
  assert.doesNotMatch(s1, /keystroke "n"/);
  assert.match(auto.buildPasteScript('ChatGPT', { newChat: true }), /keystroke "n" using command down/);
  assert.doesNotMatch(auto.buildPasteScript('Claude', { send: false }), /key code 36/);
});

test('cliHandoff chạy lệnh giả lập: AI ghi bàn giao vào dự án', async () => {
  const p = store.createProject({ name: 'Ghép video', workdir: root });
  // Lệnh "claude" giả: gọi core để ghi bàn giao, như AI gọi write_handoff qua cầu nối.
  const fake = path.join(root, 'fake-claude.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import * as store from ${JSON.stringify(path.join(here, '..', 'core', 'store.js'))};
const args = process.argv.slice(2);
if (!args.includes('--resume') || !args.includes('mcp__nuaxospt__write_handoff')) process.exit(3);
store.writeHandoff('${p.id}', { nextSteps: ['Ghép outro'] }, 'Claude Code');
console.log('Đã bàn giao');
`);
  fs.chmodSync(fake, 0o755);
  process.env.AI_RELAY_CLAUDE_BIN = fake;
  const r = await auto.cliHandoff({ tool: 'claude-code', sessionId: 's1', cwd: root }, 'Hãy bàn giao');
  assert.equal(r.ok, true, r.error);
  assert.match(r.output, /Đã bàn giao/);
  assert.match(store.readProjectDocs(p.id).state, /Ghép outro/);
});

test('cliHandoff báo lỗi rõ khi lệnh thất bại', async () => {
  const bad = path.join(root, 'bad.sh');
  fs.writeFileSync(bad, '#!/bin/sh\necho "usage limit reached" >&2\nexit 1\n');
  fs.chmodSync(bad, 0o755);
  process.env.AI_RELAY_CLAUDE_BIN = bad;
  const r = await auto.cliHandoff({ tool: 'claude-code', sessionId: 's1', cwd: root }, 'x');
  assert.equal(r.ok, false);
  assert.match(r.error, /usage limit reached/);
});

test('ghi nhận lúc AI đọc ngữ cảnh', () => {
  const p = store.createProject({ name: 'Đọc' });
  store.markContextRead(p.id);
  assert.ok(store.getProject(p.id).lastContextReadAt);
});
