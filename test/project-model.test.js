import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let store, tasks, folders, root;
before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  tasks = await import('../core/tasks.js');
  folders = await import('../core/folders.js');
});

test('dự án cũ chỉ có workdir: tự thêm trạng thái, loại, thư mục chính, không mất dữ liệu', () => {
  const dir = path.join(process.env.AI_RELAY_HOME, 'projects', 'du-an-cu');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'relay.json'), JSON.stringify({ name: 'Dự án cũ', goal: 'G', workdir: '/tmp/abc', ownerAccountId: 'x', history: [{ at: 1 }] }));
  const p = store.getProject('du-an-cu');
  assert.equal(p.state.state, 'idle');
  assert.equal(p.category, 'other');
  assert.deepEqual(p.aiQueue, []);
  assert.equal(p.folders.length, 1);
  assert.equal(p.folders[0].path, path.resolve('/tmp/abc'));
  assert.equal(p.folders[0].primary, true);
  assert.equal(p.workdir, path.resolve('/tmp/abc'));
  assert.equal(p.ownerAccountId, 'x');
  assert.equal(p.history.length, 1);
});

test('nhiều thư mục: thêm, đổi thư mục chính, gỡ (không đụng ổ đĩa)', () => {
  const a = fs.mkdtempSync(path.join(root, 'src-'));
  const b = fs.mkdtempSync(path.join(root, 'video-'));
  const p = store.createProject({ name: 'Nhiều thư mục', workdir: a, category: 'video' });
  assert.equal(p.category, 'video');
  store.addProjectFolder(p.id, { path: b, label: 'Video thô' });
  let q = store.getProject(p.id);
  assert.equal(q.folders.length, 2);
  assert.equal(q.workdir, path.resolve(a));
  q = store.setPrimaryFolder(p.id, b);
  assert.equal(q.workdir, path.resolve(b));
  assert.equal(q.folders.filter((f) => f.primary).length, 1);
  q = store.removeProjectFolder(p.id, b);
  assert.equal(q.folders.length, 1);
  assert.equal(q.workdir, path.resolve(a));
  assert.ok(fs.existsSync(b), 'gỡ khỏi dự án nhưng thư mục vẫn còn');
  // Mã cũ đổi workdir: đổi thư mục chính, giữ thư mục phụ
  store.addProjectFolder(p.id, { path: b });
  q = store.updateProject(p.id, { workdir: '/tmp/moi' });
  assert.equal(q.workdir, path.resolve('/tmp/moi'));
  assert.equal(q.folders.length, 2);
  assert.throws(() => store.updateProject(p.id, { deadline: '1/12' }), /YYYY-MM-DD/);
  assert.equal(store.updateProject(p.id, { deadline: '2026-12-31' }).deadline, '2026-12-31');
});

test('công việc: thêm theo mốc, tick, tiến độ %, sửa, xoá; TASKS.md đọc được', () => {
  const p = store.createProject({ name: 'Việc' });
  assert.equal(tasks.listTasks(p.id).total, 0);
  tasks.addMilestone(p.id, 'Kịch bản');
  tasks.addTask(p.id, 'Viết dàn ý');
  tasks.addTask(p.id, 'Viết lời thoại');
  tasks.addTask(p.id, 'Quay cảnh 1', { milestone: 'Quay' });
  let d = tasks.setTaskDone(p.id, 1, true, 'Claude');
  assert.equal(d.total, 3);
  assert.equal(d.done, 1);
  assert.equal(d.percent, 33);
  assert.deepEqual(d.milestones.map((m) => m.title), ['Kịch bản', 'Quay']);
  assert.equal(d.milestones[0].percent, 50);
  const md = fs.readFileSync(tasks.tasksPath(p.id), 'utf8');
  assert.match(md, /## Mốc: Kịch bản/);
  assert.match(md, /- \[x\] Viết dàn ý/);
  d = tasks.editTask(p.id, 2, 'Viết lời thoại bản 2');
  assert.equal(d.milestones[0].tasks[1].text, 'Viết lời thoại bản 2');
  d = tasks.removeTask(p.id, 3);
  assert.equal(d.total, 2);
  assert.match(tasks.tasksSummary(p.id), /1\/2 việc \(50%\)/);
  assert.throws(() => tasks.setTaskDone(p.id, 9), /Không có việc số 9/);
  // Người dùng tự sửa file bằng tay vẫn đọc được
  fs.writeFileSync(tasks.tasksPath(p.id), '- [ ] A\n- [X] B\n');
  assert.equal(tasks.listTasks(p.id).done, 1);
});

test('quét thư mục: đếm file theo loại, file mới sửa, bỏ qua node_modules; chỉ đọc', () => {
  const w = fs.mkdtempSync(path.join(root, 'scan-'));
  fs.mkdirSync(path.join(w, 'src'));
  fs.mkdirSync(path.join(w, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(w, 'src', 'a.js'), 'abc');
  fs.writeFileSync(path.join(w, 'clip.mp4'), '12345');
  fs.writeFileSync(path.join(w, 'node_modules', 'x', 'big.js'), 'x'.repeat(1000));
  const r = folders.scanFolder(w);
  assert.equal(r.exists, true);
  assert.equal(r.files, 2);
  assert.equal(r.bytes, 8);
  assert.equal(r.byType.code.files, 1);
  assert.equal(r.byType.video.files, 1);
  assert.equal(r.recent.length, 2);
  assert.deepEqual(r.top.map((t) => t.name), ['src', 'clip.mp4']);
  assert.equal(folders.scanFolder(path.join(w, 'khong-co')).exists, false);
  assert.equal(folders.gitInfo(w), null);
});

test('xoá dự án nhiều thư mục: thư mục người dùng còn nguyên', () => {
  const a = fs.mkdtempSync(path.join(root, 'keep-a-'));
  const b = fs.mkdtempSync(path.join(root, 'keep-b-'));
  fs.writeFileSync(path.join(b, 'f.txt'), 'x');
  const p = store.createProject({ name: 'Xoá nhiều thư mục', folders: [{ path: a, primary: true }, { path: b }] });
  store.removeProject(p.id);
  assert.equal(store.getProject(p.id), null);
  assert.ok(fs.existsSync(a));
  assert.equal(fs.readFileSync(path.join(b, 'f.txt'), 'utf8'), 'x');
});

test('trạng thái tự động: đang làm → xong → bạn xem thì về không hoạt động; chuyển AI thì chờ bạn', () => {
  const p = store.createProject({ name: 'Trạng thái' });
  assert.equal(p.state.state, 'idle');
  store.markContextRead(p.id);
  assert.equal(store.getProject(p.id).state.state, 'working');
  store.writeHandoff(p.id, { goal: 'x', summary: 'xong bước 1' }, 'Claude');
  let q = store.getProject(p.id);
  assert.equal(q.state.state, 'done');
  assert.match(q.state.reason, /Claude đã bàn giao/);
  q = store.markProjectSeen(p.id);
  assert.equal(q.state.state, 'idle');
  store.requestMove(p.id, null);
  q = store.getProject(p.id);
  assert.equal(q.state.state, 'waiting');
  store.cancelMove(p.id);
  assert.equal(store.getProject(p.id).state.state, 'idle');
  store.setActivity(p.id, 'waiting', 'Chờ bạn duyệt ảnh');
  assert.equal(store.getProject(p.id).state.reason, 'Chờ bạn duyệt ảnh');
  assert.ok(!('state' in JSON.parse(fs.readFileSync(path.join(p.dir, 'relay.json'), 'utf8'))), 'không lưu trạng thái suy ra');
});
