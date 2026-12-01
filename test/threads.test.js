import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sandbox } from './helpers.js';

let store, tools, threads, tasks, root, fakeAgy, deps;
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });

before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  tools = await import('../core/tools.js');
  threads = await import('../core/threads.js');
  tasks = await import('../core/tasks.js');
  // agy giả: ghi file theo yêu cầu "GHI <tên>" vào thư mục đang chạy (cwd), chậm 300ms để thấy chạy song song.
  fakeAgy = path.join(root, 'agy');
  fs.writeFileSync(fakeAgy, `#!${process.execPath}
const a = process.argv.slice(2);
const prompt = a[a.indexOf('-p') + 1] || '';
const conv = a.includes('--conversation') ? a[a.indexOf('--conversation') + 1] : null;
const m = prompt.match(/GHI (\\S+)/);
setTimeout(() => {
  if (m) require('fs').writeFileSync(require('path').join(process.cwd(), m[1]), 'noi dung ' + m[1]);
  process.stdout.write(JSON.stringify({ status: 'SUCCESS', conversation_id: conv || 'conv-' + Math.random().toString(36).slice(2, 6), response: (conv ? 'tiếp ' : 'mới ') + (prompt.includes('[NuaXospt] Dự án') ? 'brief ' : '') + 'KẾT QUẢ: ' + (m ? m[1] : 'ok'), usage: { total_tokens: 1200 } }));
}, 300);
`);
  fs.chmodSync(fakeAgy, 0o755);
  tools.setCliFinder((n) => (n === 'agy' ? fakeAgy : null));
  deps = { findCli: (n) => (n === 'agy' ? fakeAgy : null), tasks, paste: async () => ({ ok: true }) };
});

test('luồng CLI: lượt đầu có brief ngắn, lượt sau tiếp phiên; ghi kết quả và token', async () => {
  const w = fs.mkdtempSync(path.join(root, 'w-'));
  const p = store.createProject({ name: 'Luồng một', workdir: w });
  const t = threads.createThread(p.id, { title: 'Viết kịch bản', toolId: 'agy' });
  assert.equal(t.mode, 'cli');
  let r = await threads.sendThreadMessage(p.id, t.id, 'GHI kichban.md', deps);
  assert.equal(r.status, 'done');
  assert.match(threads.readThreadChat(p.id, t.id).at(-1).text, /mới brief KẾT QUẢ: kichban\.md/);
  assert.ok(fs.existsSync(path.join(w, 'kichban.md')));
  assert.equal(threads.readThreadChat(p.id, t.id).at(-1).changes[0].path, 'kichban.md');
  r = await threads.sendThreadMessage(p.id, t.id, 'sửa lại', deps);
  assert.match(threads.readThreadChat(p.id, t.id).at(-1).text, /^tiếp KẾT QUẢ/);
  assert.equal(r.tokens, 2400);
  // brief ngắn: dưới 2000 ký tự
  assert.ok(threads.threadBrief(store.getProject(p.id), r, tools.listTools(), w).length < 2000);
});

test('nhiều luồng chạy SONG SONG, mỗi luồng nhánh git riêng; gộp vào thư mục chính; báo cáo kết quả 0 token', async () => {
  const repo = fs.mkdtempSync(path.join(root, 'repo-'));
  g(repo, 'init', '-q');
  g(repo, 'config', 'user.email', 't@t');
  g(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'README.md'), 'goc\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-qm', 'dau');
  const p = store.createProject({ name: 'Song song', workdir: repo });
  const a = threads.createThread(p.id, { title: 'Giao diện', toolId: 'agy', isolate: true });
  const b = threads.createThread(p.id, { title: 'Máy chủ', toolId: 'agy', isolate: true });
  const t0 = Date.now();
  const [ra, rb] = await Promise.all([
    threads.sendThreadMessage(p.id, a.id, 'GHI giaodien.js', deps),
    threads.sendThreadMessage(p.id, b.id, 'GHI maychu.js', deps),
  ]);
  assert.ok(Date.now() - t0 < 1500, 'chạy song song, không nối đuôi');
  assert.equal(ra.status, 'done');
  assert.ok(ra.worktree && rb.worktree && ra.worktree !== rb.worktree);
  assert.ok(fs.existsSync(path.join(ra.worktree, 'giaodien.js')));
  assert.ok(!fs.existsSync(path.join(repo, 'giaodien.js')), 'chưa gộp thì thư mục chính chưa đổi');
  assert.equal((await threads.mergeThread(p.id, a.id)).merged, true);
  assert.equal((await threads.mergeThread(p.id, b.id)).merged, true);
  assert.ok(fs.existsSync(path.join(repo, 'giaodien.js')) && fs.existsSync(path.join(repo, 'maychu.js')));
  await threads.discardWorktree(p.id, a.id);
  await threads.discardWorktree(p.id, b.id);
  assert.ok(!fs.existsSync(ra.worktree));
  const res = threads.collectResults(p.id);
  assert.equal(res.threads.length, 2);
  assert.equal(res.totalTokens, 2400);
  const out = threads.exportResults(p.id);
  assert.match(fs.readFileSync(out, 'utf8'), /## Giao diện — Antigravity CLI[\s\S]*KẾT QUẢ: giaodien\.js/);
});

test('luồng dán vào app (ChatGPT): gửi rồi chờ bạn nộp; trạng thái dự án theo luồng', async () => {
  const p = store.createProject({ name: 'Luồng dán' });
  const t = threads.createThread(p.id, { title: 'Ảnh nền', toolId: 'chatgpt' });
  assert.equal(t.mode, 'paste');
  let sent = null;
  const r = await threads.sendThreadMessage(p.id, t.id, 'Vẽ ảnh nền Tết', { ...deps, paste: async (app, text, o) => { sent = { app, text, o }; return { ok: true }; } });
  assert.equal(r.status, 'waiting');
  assert.equal(sent.app, 'chatgpt');
  assert.equal(sent.o.newChat, true);
  assert.match(sent.text, /Vẽ ảnh nền Tết/);
  assert.equal(store.getProject(p.id).state.state, 'waiting');
  assert.equal(threads.waitingPasteThreads(store.listProjects).length, 1);
  const img = path.join(root, 'nen.png');
  fs.writeFileSync(img, 'PNG');
  const done = threads.submitThreadReply(p.id, t.id, { text: 'Ảnh đây', files: [{ from: img }] });
  assert.equal(done.status, 'done');
  assert.ok(done.result.files[0].endsWith('.png'));
  assert.equal(threads.markThreadSeen(p.id, t.id).status, 'idle');
});

test('chat cũ (0.5.0) tự thành luồng "Điều phối viên"', () => {
  const p = store.createProject({ name: 'Chat cũ' });
  fs.writeFileSync(path.join(p.dir, 'chat.jsonl'), JSON.stringify({ at: new Date().toISOString(), role: 'user', text: 'xin chào' }) + '\n');
  const ts = threads.listThreads(p.id);
  assert.equal(ts[0].id, 'dieu-phoi-vien');
  assert.equal(threads.readThreadChat(p.id, 'dieu-phoi-vien')[0].text, 'xin chào');
});
