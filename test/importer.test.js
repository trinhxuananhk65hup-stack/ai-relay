import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let store, importer, tasks, library, root;

before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  importer = await import('../core/importer.js');
  tasks = await import('../core/tasks.js');
  library = await import('../core/library.js');
});

test('nhập từ chat AI có cấu trúc (MCP): tạo dự án mới + tự tạo công việc, và nhập tiếp vào dự án đang có', () => {
  const p = importer.importStructured({
    name: 'Kênh review sách',
    goal: 'Làm 20 video tóm tắt sách hay',
    done: ['Chọn 5 đầu sách đầu tiên'],
    nextSteps: ['Viết kịch bản tập 1', 'Tạo ảnh bìa tập 1'],
    decisions: ['Giọng đọc ấm, tốc độ vừa'],
    agent: 'Claude Desktop',
  });
  assert.equal(p.name, 'Kênh review sách');
  assert.equal(tasks.listTasks(p.id).total, 2);
  assert.match(store.readProjectDocs(p.id).decisions, /Giọng đọc ấm/);

  // Nhập tiếp vào dự án đang có
  const updated = importer.importStructured({
    targetProject: p.id,
    done: ['Đã xong kịch bản tập 1'],
    agent: 'Antigravity',
  });
  assert.equal(updated.id, p.id);
  assert.match(store.readProjectDocs(p.id).state, /Đã xong kịch bản tập 1/);
});

test('nhập từ câu trả lời dán tay (ChatGPT/Gemini): tự tách tên, mục tiêu, thư mục và bước tiếp theo', () => {
  const wd = fs.mkdtempSync(path.join(root, 'wd-'));
  const md = `# Bàn giao: Chiến dịch bán hàng Tết

## Mục tiêu
Chạy chuỗi 10 bài đăng và 5 video ngắn bán hàng Tết

## Đã xong
- Chốt thông điệp chính

## Bước tiếp theo
- Viết 5 kịch bản ngắn
- Dựng bộ ảnh khuyến mãi

## Thư mục làm việc
${wd}
`;
  const p = importer.importFromMarkdown({ text: md, agent: 'ChatGPT' });
  assert.equal(p.name, 'Chiến dịch bán hàng Tết');
  assert.match(p.goal, /10 bài đăng/);
  assert.equal(p.workdir, path.resolve(wd));
  assert.equal(tasks.listTasks(p.id).total, 2);
});

test('nhập từ thư mục có sẵn trên máy (0 token): đọc README và gắn thư mục chính', () => {
  const dir = fs.mkdtempSync(path.join(root, 'my-app-'));
  fs.writeFileSync(path.join(dir, 'README.md'), '# App Quản Lý Kho\n\nỨng dụng theo dõi nhập xuất tồn cho cửa hàng.\n');
  const p = importer.importFromFolder({ folderPath: dir, category: 'code' });
  assert.equal(p.workdir, path.resolve(dir));
  assert.match(p.goal, /nhập xuất tồn/);
});

test('nhân bản dự án: giữ Rule/Skill, đặt lại công việc chưa xong, tự nối với dự án gốc, không đụng bản gốc', () => {
  const rule = library.saveLibraryItem({ kind: 'rule', title: 'Rule Tết', content: 'Màu đỏ vàng' });
  const src = store.createProject({ name: 'Video Tết 2026', goal: 'Chuỗi video Tết', category: 'video' });
  library.applyItemToProjects('rule', rule.id, [src.id], true);
  tasks.addMilestone(src.id, 'Sản xuất');
  tasks.addTask(src.id, 'Viết kịch bản', { milestone: 'Sản xuất' });
  tasks.addTask(src.id, 'Quay và dựng', { milestone: 'Sản xuất' });
  tasks.setTaskDone(src.id, 1, true);
  store.saveProjectFile(src.id, 'mau.txt', 'khung kịch bản');

  const dst = importer.cloneProject(src.id, {
    name: 'Video Tết 2027',
    copyTasks: true,
    resetTasks: true,
    copyLibrary: true,
    copyFiles: true,
    linkToSource: true,
  });
  assert.equal(dst.name, 'Video Tết 2027');
  assert.deepEqual(dst.rules, [rule.id]);
  assert.equal(tasks.listTasks(dst.id).total, 2);
  assert.equal(tasks.listTasks(dst.id).done, 0, 'công việc ở bản mới được đặt lại chưa xong');
  assert.equal(tasks.listTasks(src.id).done, 1, 'dự án gốc không bị ảnh hưởng');
  assert.equal(store.readProjectFile(dst.id, 'mau.txt'), 'khung kịch bản');
  assert.ok((dst.links || []).includes(src.id), 'tự nối với dự án gốc');
});
