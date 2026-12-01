import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sandbox } from './helpers.js';

let store, handoff;
before(async () => {
  sandbox();
  store = await import('../core/store.js');
  handoff = await import('../core/handoff.js');
});

test('slugify bỏ dấu tiếng Việt', () => {
  assert.equal(store.slugify('Video Tết Đoàn Viên!'), 'video-tet-doan-vien');
  assert.equal(store.slugify('***'), 'du-an');
});

test('tài khoản: thêm, trùng tên, xoá', () => {
  const a = store.addAccount({ name: 'Claude A', kind: 'claude-desktop' });
  const a2 = store.addAccount({ name: 'Claude A', kind: 'claude-desktop' });
  assert.equal(a.id, 'claude-a');
  assert.equal(a2.id, 'claude-a-2');
  assert.throws(() => store.addAccount({ name: 'x', kind: 'khong-co' }));
  store.removeAccount(a2.id);
  assert.equal(store.listAccounts().length, 1);
});

test('tài khoản: một email nhiều con AI, giữ được dữ liệu cũ', () => {
  const c = store.addAccount({ email: 'a@gmail.com', aiName: 'Claude Ultra', kind: 'claude-desktop' });
  const g = store.addAccount({ email: 'a@gmail.com', aiName: 'ChatGPT Plus', kind: 'chatgpt' });
  assert.notEqual(c.id, g.id);
  assert.equal(c.name, 'Claude Ultra · a@gmail.com');
  const ids = store.listAccounts().map((x) => x.id);
  assert.equal(ids.indexOf(g.id), ids.indexOf(c.id) + 1);
  assert.equal(store.updateAccount(g.id, { aiName: 'Gemini', kind: 'other' }).name, 'Gemini · a@gmail.com');
  assert.throws(() => store.updateAccount(g.id, { email: '', aiName: '' }));
  // bản cũ chỉ có name
  const cfg = store.loadConfig();
  cfg.accounts.push({ id: 'cu', name: 'old@gmail.com', kind: 'claude-desktop', note: '' });
  store.saveConfig(cfg);
  const old = store.getAccount('cu');
  assert.equal(old.email, 'old@gmail.com');
  assert.equal(old.name, 'old@gmail.com');
  assert.equal(store.updateAccount('cu', { email: 'old@gmail.com', aiName: 'Claude' }).name, 'Claude · old@gmail.com');
  for (const id of [c.id, g.id, 'cu']) store.removeAccount(id);
});

test('dự án: tạo, tìm theo tên có dấu, file mặc định', () => {
  const acc = store.listAccounts()[0];
  const p = store.createProject({ name: 'Kênh Video Ẩm Thực', goal: 'Làm 30 video ngắn', ownerAccountId: acc.id });
  assert.equal(p.id, 'kenh-video-am-thuc');
  assert.equal(store.findProject('kênh video ẩm thực').id, p.id);
  assert.equal(store.findProject('am-thuc').id, p.id);
  const docs = store.readProjectDocs(p.id);
  assert.match(docs.project, /Làm 30 video ngắn/);
  assert.match(docs.log, /Tạo dự án/);
  assert.throws(() => store.requireProject('khong ton tai'), /Các dự án hiện có/);
});

test('ghi bàn giao có cấu trúc và dán tay', () => {
  const id = 'kenh-video-am-thuc';
  store.writeHandoff(id, {
    done: ['Kịch bản tập 1'],
    inProgress: ['Đang dựng tập 2, xong cảnh 3/7'],
    nextSteps: ['Lồng tiếng tập 2'],
    triedFailed: ['Giọng đọc X bị rè'],
    decisions: ['Dùng tỉ lệ 9:16'],
  }, 'Claude Desktop');
  const d = store.readProjectDocs(id);
  assert.match(d.state, /Đang dựng tập 2/);
  assert.match(d.state, /bởi Claude Desktop/);
  assert.match(d.decisions, /Dùng tỉ lệ 9:16/);
  assert.match(d.decisions, /Giọng đọc X bị rè/);
  assert.ok(store.getProject(id).lastHandoffAt);
  store.writeHandoffText(id, '## Mục tiêu\nA\n## Bước tiếp theo\n- B', 'ChatGPT');
  assert.match(store.readProjectDocs(id).state, /^# Bàn giao: Kênh Video Ẩm Thực\n\n_Cập nhật: .* · bởi ChatGPT_/);
  assert.throws(() => store.writeHandoffText(id, '   '));
});

test('file dự án: lưu, đọc, chặn thoát thư mục', () => {
  const id = 'kenh-video-am-thuc';
  store.saveProjectFile(id, 'kich-ban/tap-1.md', 'Xin chào');
  assert.equal(store.readProjectFile(id, 'kich-ban/tap-1.md'), 'Xin chào');
  assert.deepEqual(store.listProjectFiles(id).map((f) => f.path), ['kich-ban/tap-1.md']);
  assert.throws(() => store.saveProjectFile(id, '../../evil.txt', 'x'), /không hợp lệ/);
});

test('chuyển dự án A sang B: yêu cầu, bàn giao, hoàn tất', () => {
  const id = 'kenh-video-am-thuc';
  const b = store.addAccount({ name: 'ChatGPT', kind: 'chatgpt' });
  const from = store.getProject(id).ownerAccountId;
  let p = store.requestMove(id, b.id);
  assert.equal(p.pendingHandoff.toAccountId, b.id);
  assert.equal(p.pendingHandoff.writtenAt, null);
  store.writeHandoffText(id, 'Đã xong cảnh 3', 'Claude A');
  assert.ok(store.getProject(id).pendingHandoff.writtenAt);
  p = store.completeMove(id);
  assert.equal(p.ownerAccountId, b.id);
  assert.equal(p.pendingHandoff, null);
  assert.equal(p.history.at(-1).from, from);
  assert.throws(() => store.completeMove(id));
});

test('làm tiếp: mặc định chờ người dùng chọn chỗ, ghi lại chat đã gửi vào đâu', () => {
  const id = 'kenh-video-am-thuc';
  assert.equal(store.loadConfig().resumeMode, 'ask');
  assert.equal(store.updateSettings({ resumeMode: 'lung tung' }).resumeMode, 'ask');
  assert.equal(store.updateSettings({ resumeMode: 'newchat' }).resumeMode, 'newchat');
  store.updateSettings({ resumeMode: 'ask' });
  const owner = store.getProject(id).ownerAccountId;
  const p = store.markResumeSent(id, { how: 'gửi vào chat bạn chọn' });
  assert.equal(p.lastResume.accountId, owner);
  assert.ok(p.lastResume.at);
  assert.match(store.readProjectDocs(id).log, /Gửi lời nhắn làm tiếp/);
});

test('lời nhắn: MCP và dán tay', () => {
  const id = 'kenh-video-am-thuc';
  const claude = store.listAccounts().find((a) => a.kind === 'claude-desktop');
  const gpt = store.listAccounts().find((a) => a.kind === 'chatgpt');
  assert.match(handoff.handoffRequestPrompt(id, claude), /write_handoff/);
  assert.match(handoff.handoffRequestPrompt(id, gpt), /## Bước tiếp theo/);
  assert.match(handoff.resumePrompt(id, claude), /get_project_context/);
  const ctx = handoff.resumePrompt(id, gpt);
  assert.match(ctx, /=== STATE.md/);
  assert.match(ctx, /kich-ban\/tap-1.md/);
  assert.match(handoff.projectContextForAgent(id), /Chỉ gọi write_handoff/);
});

test('chụp hằng ngày: đúng giờ, một lần/ngày, giữ số bản giới hạn', () => {
  store.updateSettings({ dailyTime: '21:00', keepSnapshots: 2 });
  const before9 = new Date(2026, 11, 1, 20, 59);
  const after9 = new Date(2026, 11, 1, 21, 1);
  assert.equal(handoff.isDailyDue(store.loadConfig(), before9), false);
  assert.equal(handoff.isDailyDue(store.loadConfig(), after9), true);
  const r = handoff.runDaily({ at: after9 });
  assert.equal(r.ran, true);
  assert.equal(handoff.runDaily({ at: after9 }).ran, false);
  handoff.runDaily({ force: true, at: new Date(2026, 11, 2, 21, 1) });
  handoff.runDaily({ force: true, at: new Date(2026, 11, 3, 21, 1) });
  const snaps = fs.readdirSync(store.projectPaths('kenh-video-am-thuc').snapshots).sort();
  assert.deepEqual(snaps, ['2026-12-02', '2026-12-03']);
  assert.throws(() => store.updateSettings({ dailyTime: '9h' }));
});
