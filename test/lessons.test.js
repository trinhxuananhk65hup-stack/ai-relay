import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sandbox } from './helpers.js';

let store, cps, templates, tasks, usage, root;
before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  cps = await import('../core/checkpoints.js');
  templates = await import('../core/templates.js');
  tasks = await import('../core/tasks.js');
  usage = await import('../core/usage.js');
});

const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' });

test('mốc kiểm tra (git): thấy file AI sửa/thêm/xoá, xem diff, hoàn tác — không đụng nhánh và chỉ mục của bạn', async () => {
  const repo = fs.mkdtempSync(path.join(root, 'repo-'));
  g(repo, 'init', '-q');
  g(repo, 'config', 'user.email', 't@t');
  g(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'goc\n');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'xoa toi\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-qm', 'dau');
  fs.writeFileSync(path.join(repo, 'chua-commit.txt'), 'ban dang lam\n'); // việc dở của bạn, chưa commit
  const p = store.createProject({ name: 'Mốc git', workdir: repo });
  const headBefore = g(repo, 'rev-parse', 'HEAD');
  const statusBefore = g(repo, 'status', '--porcelain');
  const id = await cps.takeCheckpoint(p.id, repo, 'thử');
  assert.equal(g(repo, 'rev-parse', 'HEAD'), headBefore, 'không tạo commit trên nhánh');
  assert.equal(g(repo, 'status', '--porcelain'), statusBefore, 'không đổi trạng thái kho');
  // AI làm việc
  fs.writeFileSync(path.join(repo, 'a.txt'), 'da sua\n');
  fs.rmSync(path.join(repo, 'b.txt'));
  fs.writeFileSync(path.join(repo, 'moi.txt'), 'file moi\n');
  const ch = await cps.changesSince(p.id, id);
  assert.deepEqual(ch.map((c) => `${c.status} ${c.path}`).sort(), ['A moi.txt', 'D b.txt', 'M a.txt']);
  assert.match(await cps.fileDiff(p.id, id, 'a.txt'), /\+da sua/);
  const r = await cps.revertToCheckpoint(p.id, id);
  assert.equal(r.restored.length, 2);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'goc\n');
  assert.ok(fs.existsSync(path.join(repo, 'b.txt')));
  assert.deepEqual(r.added, [path.join(fs.realpathSync(repo), 'moi.txt')], 'file mới để tiến trình chính chuyển vào Thùng rác');
  assert.equal(fs.readFileSync(path.join(repo, 'chua-commit.txt'), 'utf8'), 'ban dang lam\n', 'việc dở của bạn còn nguyên');
  assert.equal(g(repo, 'diff', '--cached', '--name-only'), '', 'chỉ mục không bị lẫn');
});

test('mốc kiểm tra (thư mục thường): liệt kê thay đổi, không hoàn tác được', async () => {
  const dir = fs.mkdtempSync(path.join(root, 'plain-'));
  fs.writeFileSync(path.join(dir, 'x.md'), '1');
  const p = store.createProject({ name: 'Mốc thường', workdir: dir });
  const id = await cps.takeCheckpoint(p.id, dir);
  fs.writeFileSync(path.join(dir, 'y.md'), '2');
  fs.writeFileSync(path.join(dir, 'x.md'), '111');
  assert.deepEqual((await cps.changesSince(p.id, id)).map((c) => `${c.status} ${c.path}`), ['M x.md', 'A y.md']);
  await assert.rejects(cps.revertToCheckpoint(p.id, id), /kho git/);
});

test('mẫu quy trình: video ngắn tạo sẵn mốc, công việc, quy định; việc tiếp theo', async () => {
  const p = store.createProject({ name: 'Video mẫu' });
  assert.match(await templates.applyTemplate(p.id, 'video-short'), /Video ngắn/);
  const d = tasks.listTasks(p.id);
  assert.equal(d.milestones[0].title, 'Ý tưởng & kịch bản');
  assert.ok(d.total >= 10);
  assert.equal(store.getProject(p.id).category, 'video');
  assert.match(store.readProjectDocs(p.id).project, /9:16/);
  assert.equal(tasks.nextTask(p.id).n, 1);
  tasks.setTaskDone(p.id, 1, true);
  assert.equal(tasks.nextTask(p.id).n, 2);
  assert.ok(templates.listTemplates().some((t) => t.id === 'app-web'));
});

test('lượt dùng token theo khung 5 giờ của từng công cụ', () => {
  usage.recordUsage('agy', { total_tokens: 10000 }, { projectId: 'x' });
  usage.recordUsage('agy', { input_tokens: 100, output_tokens: 50 });
  usage.recordUsage('claude-code', 0);
  const u = usage.usageByTool();
  assert.equal(u.agy.tokens, 10150);
  assert.equal(u.agy.turns, 2);
  assert.equal(u['claude-code'], undefined);
  assert.equal(usage.usageByTool({ now: Date.now() + 6 * 3600_000 }).agy, undefined, 'ngoài khung 5 giờ');
});
