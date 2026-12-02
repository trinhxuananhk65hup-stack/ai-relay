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
  assert.match(auto.buildPasteScript('ChatGPT', { newChat: true }), /keystroke "n" using \{command down\}/);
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

test('Gemini và app tự đặt: biết app nào để tự gửi, chặn tên app lạ', async () => {
  assert.equal(auto.appNameFor({ kind: 'gemini' }), 'Gemini');
  assert.equal(auto.appNameFor({ kind: 'other', appName: 'Perplexity' }), 'Perplexity');
  assert.equal(auto.appNameFor({ kind: 'other' }), null);
  assert.equal(auto.appNameFor({ kind: 'deepseek' }), 'DeepSeek');
  assert.equal(auto.appNameFor({ kind: 'codex', appName: 'X' }), null);
  const r = await auto.pasteIntoApp({ kind: 'other', appName: 'a" to do shell script "x' });
  assert.equal(r.ok, false);
  const cfg = store.loadConfig();
  cfg.accounts.push({ id: 'g', name: 'Gemini · a@gmail.com', email: 'a@gmail.com', aiName: 'Gemini', kind: 'other' });
  store.saveConfig(cfg);
  assert.equal(store.getAccount('g').kind, 'gemini');
});

test('ngữ cảnh cho AI không có cầu nối: tự đủ, chép nội dung file chữ, làm tiếp ngay', async () => {
  const handoff = await import('../core/handoff.js');
  const p = store.createProject({ name: 'Video Gemini' });
  store.saveProjectFile(p.id, 'kich-ban/tap-1.md', 'Cảnh 1: mở đầu bằng bát phở');
  store.saveProjectFile(p.id, 'anh/bia.png', 'x');
  const t = handoff.buildContextText(p.id);
  assert.match(t, /KHÔNG truy cập được file trên máy Mac/);
  assert.match(t, /BẮT ĐẦU NGAY/);
  assert.match(t, /=== FILE files\/kich-ban\/tap-1.md ===\nCảnh 1: mở đầu bằng bát phở/);
  assert.match(t, /- anh\/bia.png/);
});

test('hồ sơ app: phím tắt, web không có app, sửa/thêm/xoá app', async () => {
  const apps = await import('../core/apps.js');
  assert.equal(auto.keyToAppleScript('cmd+shift+o'), 'keystroke "o" using {command down, shift down}');
  assert.equal(auto.keyToAppleScript('cmd+enter'), 'key code 36 using {command down}');
  assert.throws(() => auto.keyToAppleScript('cmd+"'));
  const web = auto.buildPasteScript({ appName: '', url: 'https://chat.deepseek.com', sendKey: 'enter', openDelay: 3 }, { newChat: true });
  assert.match(web, /open location "https:\/\/chat.deepseek.com"/);
  assert.doesNotMatch(web, /tell process/);
  const gem = auto.buildPasteScript(store.getAppProfile('gemini'), { newChat: true });
  assert.match(gem, /keystroke "o" using \{command down, shift down\}/);
  assert.equal(apps.guessApp(store.listApps(), 'Claude Code Max'), 'claude-code');
  assert.equal(apps.guessApp(store.listApps(), 'Gemini Ultra'), 'gemini');
  assert.equal(apps.guessApp(store.listApps(), 'Kimi Moonshot'), 'kimi');
  assert.equal(apps.guessApp(store.listApps(), 'NovaMind'), 'other');
  // sửa app có sẵn: mọi AI đều bình đẳng, có thể bật cầu nối MCP và đặt lại về mặc định
  const g = store.saveApp('gemini', { label: 'Gemini', appName: 'Gemini', newChatKey: 'Cmd+N', bridge: 'mcp', mcpConfigPath: '~/.gemini/mcp.json' });
  assert.equal(g.newChatKey, 'cmd+n');
  assert.equal(g.bridge, 'mcp');
  assert.equal(g.mcpConfigPath, '~/.gemini/mcp.json');
  const resetG = store.resetApp('gemini');
  assert.equal(resetG.newChatKey, 'cmd+shift+o');
  assert.equal(resetG.bridge, 'none');
  // thêm app AI lạ hoàn toàn mới sau này
  const k = store.saveApp(null, { label: 'NovaMind', appName: 'NovaMind', url: 'https://novamind.ai', aliases: 'novamind, nova' });
  assert.equal(k.id, 'novamind');
  assert.deepEqual(k.aliases, ['novamind', 'nova']);
  assert.throws(() => store.saveApp(null, { label: 'X', url: 'http://x.com' }), /https/);
  assert.throws(() => store.saveApp(null, { label: 'X', appName: 'a"b' }), /không hợp lệ/);
  assert.throws(() => store.saveApp(null, { label: 'X', newChatKey: 'bấm chuột' }), /không hợp lệ/);
  const acc = store.addAccount({ email: 'k@x.com', aiName: 'NovaMind', kind: 'novamind' });
  assert.equal(auto.appNameFor(acc), 'NovaMind');
  assert.throws(() => store.resetApp('novamind'), /Còn tài khoản/);
  store.removeAccount(acc.id);
  assert.equal(store.resetApp('novamind'), null);
});

test('kiểm tra chữ đã vào ô chat trước khi gửi', () => {
  const prompt = '[NuaXospt] Bạn tiếp nhận dự án X.\n' + 'nội dung '.repeat(100) + '\nHẾT';
  assert.equal(auto.classifyProbe(prompt.replace(/\n/g, '\n\n'), prompt), 'ok');
  assert.equal(auto.classifyProbe('NUAXOSPT-KIEM-TRA-O-CHAT', prompt), 'empty');
  assert.equal(auto.classifyProbe('', prompt), 'empty');
  assert.equal(auto.classifyProbe('Vì tôi không đọc/ghi trực tiếp file trên Mac...', prompt), 'wrong');
  // Claude Desktop ProseMirror tự biến `import_session` thành inline code (mất dấu `) và "- " thành "• "
  const mdPrompt = 'Hãy gọi `import_session` cho dự án "nuax":\n- goal: mục tiêu\n- extracted_files: bản chốt cuối cùng.';
  const proseMirrorCopied = 'Hãy gọi import_session cho dự án “nuax”:\n• goal: mục tiêu\n• extracted_files: bản chốt cuối cùng.';
  assert.equal(auto.classifyProbe(proseMirrorCopied, mdPrompt), 'ok');
  const sc = auto.buildPasteScript(store.getAppProfile('gemini'), { probe: true, axFocus: true });
  assert.match(sc, /set the clipboard to "NUAXOSPT-KIEM-TRA-O-CHAT"/);
  assert.match(sc, /keystroke "a" using command down/);
  assert.match(sc, /AXTextArea/);
  assert.doesNotMatch(sc, /key code 36/, 'chưa gửi khi đang kiểm tra');
  assert.match(auto.buildSendScript(store.getAppProfile('gemini')), /tell process "Gemini"[\s\S]*key code 36/);
  const withFocus = auto.buildPasteScript({ appName: 'X', label: 'X', focusKey: 'escape', sendKey: 'enter' }, { probe: true });
  assert.match(withFocus, /key code 53/);
});
