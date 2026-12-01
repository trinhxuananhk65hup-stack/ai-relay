import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sandbox } from './helpers.js';

let root, store, tasks, library, handoff, folderSync;

before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  tasks = await import('../core/tasks.js');
  library = await import('../core/library.js');
  folderSync = await import('../core/folder-sync.js');
  handoff = await import('../core/handoff.js');
});

test('đồng bộ 2 chiều .nuaxospt ngay trong thư mục dự án: tự ghi tiến độ, giữ sạch git, và tự hút ngược khi AI sửa trực tiếp', () => {
  const workdir = fs.mkdtempSync(path.join(root, 'proj-folder-'));
  execFileSync('git', ['-C', workdir, 'init', '-q']);

  const rule = library.saveLibraryItem({ kind: 'rule', title: 'Quy tắc viết code sạch', content: 'Luôn kiểm thử trước khi đẩy.' });
  const p = store.createProject({ name: 'Web bán hàng', goal: 'Làm giỏ hàng nhanh', workdir, category: 'code' });
  library.setProjectLibrary(p.id, { rules: [rule.id], skills: [] });
  tasks.addTask(p.id, 'Thiết kế giao diện giỏ hàng');
  tasks.addTask(p.id, 'Tích hợp thanh toán');
  tasks.setTaskDone(p.id, 1, true, 'Claude');
  store.writeHandoff(p.id, {
    done: ['Đã xong khung giao diện giỏ hàng'],
    inProgress: ['Đang nối cổng thanh toán'],
    nextSteps: ['Kiểm tra webhook thanh toán'],
  }, 'Claude');

  const sp = folderSync.workdirSyncPaths(workdir);
  assert.ok(fs.existsSync(sp.overview), 'phải tự tạo .nuaxospt/TIEN-DO.md trong thư mục dự án');
  const overview = fs.readFileSync(sp.overview, 'utf8');
  assert.match(overview, /Làm giỏ hàng nhanh/);
  assert.match(overview, /- \[x\] Thiết kế giao diện giỏ hàng/);
  assert.match(overview, /- \[ \] Tích hợp thanh toán/);
  assert.match(overview, /Đang nối cổng thanh toán/);
  assert.match(overview, /Quy tắc viết code sạch/);

  // Kho git của người dùng vẫn hoàn toàn sạch nhờ .nuaxospt/.gitignore
  const gitStatus = execFileSync('git', ['-C', workdir, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
  assert.equal(gitStatus, '');

  // Giả lập AI đang làm trực tiếp trong thư mục (hoặc trước khi cạn token) sửa thẳng .nuaxospt/TASKS.md và .nuaxospt/STATE.md
  fs.writeFileSync(sp.tasks, '# Công việc\n\n## Mốc: Chung\n\n- [x] Thiết kế giao diện giỏ hàng\n- [x] Tích hợp thanh toán\n- [ ] Viết kiểm thử tự động\n');
  fs.writeFileSync(sp.state, '# Bàn giao: Web bán hàng\n\n## Đã xong\n- Đã tích hợp xong cổng thanh toán trước khi hết token\n\n## Bước tiếp theo\n- Viết kiểm thử tự động\n');

  // Khi chuẩn bị chuyển sang AI mới (hoặc gọi pullFromWorkdir), NuaXospt tự hút bản mới từ thư mục về trung tâm (0 token)
  const ctx = handoff.buildContextText(p.id);
  assert.match(ctx, /Đã tích hợp xong cổng thanh toán trước khi hết token/);
  const centralTasks = tasks.listTasks(p.id);
  assert.equal(centralTasks.total, 3);
  assert.equal(centralTasks.done, 2);
});
