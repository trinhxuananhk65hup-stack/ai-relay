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

  // Nhập tiếp vào dự án đang có: luôn giữ nguyên Thư mục chính của dự án đó làm nơi chứa file rút trích
  const mainDir = fs.mkdtempSync(path.join(root, 'main-proj-'));
  const otherDir = fs.mkdtempSync(path.join(root, 'other-dir-'));
  store.updateProject(p.id, { workdir: mainDir });
  const updated = importer.importStructured({
    targetProject: p.id,
    workdir: otherDir,
    done: ['Đã xong kịch bản tập 1'],
    extractedFiles: [{ path: 'kich-ban/tap-1.md', content: 'Nội dung tập 1 chốt' }],
    agent: 'Antigravity',
  });
  assert.equal(updated.id, p.id);
  assert.equal(updated.workdir, path.resolve(mainDir), 'giữ nguyên thư mục chính của dự án đã có');
  assert.ok(fs.existsSync(path.join(mainDir, 'kich-ban', 'tap-1.md')));
  assert.ok(!fs.existsSync(path.join(otherDir, 'kich-ban', 'tap-1.md')));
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

test('rút trích tối đa file từ AI online (code, kịch bản, ảnh, và gói .zip tự giải nén) ghép thẳng vào thư mục dự án mới', async () => {
  const { execFileSync } = await import('node:child_process');
  const dlDir = fs.mkdtempSync(path.join(root, 'downloads-'));

  // Giả lập người dùng tải 1 ảnh + 1 gói .zip dự án từ bản AI online về thư mục Downloads
  const imgFile = path.join(dlDir, 'anh-bia-tap-1.png');
  fs.writeFileSync(imgFile, 'PNG_DATA');

  const zipStage = fs.mkdtempSync(path.join(root, 'zipstage-'));
  fs.mkdirSync(path.join(zipStage, 'my-online-export', 'src'), { recursive: true });
  fs.writeFileSync(path.join(zipStage, 'my-online-export', 'src', 'helper.js'), 'export const ok = true;\n');
  const zipFile = path.join(dlDir, 'code-export.zip');
  execFileSync('/usr/bin/zip', ['-qr', zipFile, 'my-online-export'], { cwd: zipStage });

  const recent = importer.scanRecentDownloads({ downloadsDir: dlDir });
  assert.equal(recent.length, 2);
  assert.ok(recent.some((x) => x.isZip && x.name === 'code-export.zip'));

  const md = `# Bàn giao: Phim ngắn AI Tập 1

## Mục tiêu
Sản xuất tập 1 phim ngắn kết hợp web giới thiệu

## Bước tiếp theo
- Lồng tiếng tập 1

=== FILE: kich-ban/tap-1.md ===
Cảnh 1: Bình minh trên phố cổ Hà Nội.
Lời thoại: Xin chào ngày mới!
=== END FILE ===

### prompts/canh-1.txt
\`\`\`text
cinematic sunrise over Hanoi old quarter, 4k
\`\`\`

\`\`\`tsx src/App.tsx
export default function App() { return <h1>Phim AI</h1>; }
\`\`\`
`;

  const p = importer.importFromMarkdown({
    text: md,
    autoCreateWorkdir: true,
    externalPaths: [imgFile, zipFile],
    agent: 'Hailuo + Bolt Online',
  });

  assert.ok(p.workdir && fs.existsSync(p.workdir), 'phải tự tạo thư mục dự án mới trên máy');
  assert.equal(p.extractedCount, 3, 'tách đủ cả 3 file từ nội dung AI xuất ra');
  assert.equal(p.importedCount, 2, 'ghép đủ ảnh và file giải nén từ gói .zip');

  assert.match(fs.readFileSync(path.join(p.workdir, 'kich-ban/tap-1.md'), 'utf8'), /Bình minh trên phố cổ/);
  assert.match(fs.readFileSync(path.join(p.workdir, 'prompts/canh-1.txt'), 'utf8'), /cinematic sunrise/);
  assert.match(fs.readFileSync(path.join(p.workdir, 'src/App.tsx'), 'utf8'), /Phim AI/);
  assert.equal(fs.readFileSync(path.join(p.workdir, 'anh-bia-tap-1.png'), 'utf8'), 'PNG_DATA');
  assert.match(fs.readFileSync(path.join(p.workdir, 'src/helper.js'), 'utf8'), /ok = true/);
  assert.ok(fs.existsSync(path.join(p.workdir, '.nuaxospt', 'TIEN-DO.md')), 'đồng bộ luôn file tiến độ trong thư mục mới');
});

test('chắt lọc tinh gọn: file sửa 10 lần chỉ lấy bản thứ 10 mới nhất, gộp file tải trùng (1)/(2) và loại bỏ file nháp/lỗi/rác', () => {
  const dlDir = fs.mkdtempSync(path.join(root, 'dl-revs-'));
  const f0 = path.join(dlDir, 'poster.png');
  const f1 = path.join(dlDir, 'poster (1).png');
  const f2 = path.join(dlDir, 'poster (2).png');
  const junk = path.join(dlDir, 'poster_draft.png');
  fs.writeFileSync(f0, 'VER_0');
  fs.writeFileSync(f1, 'VER_1');
  fs.writeFileSync(f2, 'VER_2_MOI_NHAT');
  fs.writeFileSync(junk, 'NHAP_CU');

  // Quét Downloads: chỉ gợi ý duy nhất bản mới nhất poster (2).png, bỏ qua nháp và bản cũ
  const scanned = importer.scanRecentDownloads({ downloadsDir: dlDir });
  assert.equal(scanned.length, 1);
  assert.equal(scanned[0].name, 'poster (2).png');

  // Giả lập lịch sử chat sửa kịch bản 10 lần liên tiếp + các file nháp, lỗi, log thừa
  const tenRevisions = Array.from({ length: 10 }, (_, idx) =>
    `### kich-ban/tap-1.md\n\`\`\`markdown\nBản kịch bản sửa lần ${idx + 1}\n\`\`\``
  ).join('\n\n');

  const md = `# Bàn giao: Dự án chọn lọc bản chốt

## Mục tiêu
Chỉ giữ bản cuối cùng sạch sẽ

${tenRevisions}

=== FILE: src/engine_v1.js ===
export const ver = 1;
=== END FILE ===

=== FILE: src/engine_v2.js ===
export const ver = 2;
=== END FILE ===

=== FILE: src/thu-nghiem_loi.js ===
throw new Error('file thu nghiem bi loi');
=== END FILE ===

=== FILE: kich-ban/tap-1_draft.md ===
nháp bỏ đi
=== END FILE ===

=== FILE: debug.log ===
error stack trace
=== END FILE ===

=== FILE: extra/khong-can.txt ===
người dùng bỏ tick file này
=== END FILE ===
`;

  const p = importer.importFromMarkdown({
    text: md,
    autoCreateWorkdir: true,
    externalPaths: [f0, f1, f2, junk],
    excludedFiles: ['extra/khong-can.txt'],
    agent: 'Claude Online',
  });

  // Chỉ giữ đúng 2 file văn bản chốt (kich-ban/tap-1.md bản lần 10 + src/engine.js bản v2) và 1 ảnh poster.png bản mới nhất
  assert.equal(p.extractedCount, 2);
  assert.equal(p.importedCount, 1);
  assert.match(fs.readFileSync(path.join(p.workdir, 'kich-ban/tap-1.md'), 'utf8'), /sửa lần 10/);
  assert.doesNotMatch(fs.readFileSync(path.join(p.workdir, 'kich-ban/tap-1.md'), 'utf8'), /sửa lần 1\b/);
  assert.match(fs.readFileSync(path.join(p.workdir, 'src/engine.js'), 'utf8'), /ver = 2/);
  assert.equal(fs.readFileSync(path.join(p.workdir, 'poster.png'), 'utf8'), 'VER_2_MOI_NHAT');

  // Các file lỗi, nháp, log và file người dùng bỏ tick hoàn toàn không xuất hiện trong thư mục dự án
  assert.equal(fs.existsSync(path.join(p.workdir, 'src/thu-nghiem_loi.js')), false);
  assert.equal(fs.existsSync(path.join(p.workdir, 'kich-ban/tap-1_draft.md')), false);
  assert.equal(fs.existsSync(path.join(p.workdir, 'debug.log')), false);
  assert.equal(fs.existsSync(path.join(p.workdir, 'extra/khong-can.txt')), false);
});

test('bàn giao tự động các file dài: saveSingleProjectFile nối mảnh (append) + autoIngestDownloadFile tự bung file *-nuaxospt.md (kể cả 4 backticks & .env.example)', () => {
  const wd = fs.mkdtempSync(path.join(root, 'nuax-main-'));
  const p = store.createProject({ name: 'NuaX', workdir: wd });
  store.writeHandoff(p.id, { goal: 'Quản trị NuaX', done: ['Xong phân hệ HR'] }, 'Claude');

  // 1. MCP save_file chia mảnh append cho file cực dài
  importer.saveSingleProjectFile(p.id, { path: 'docs/LONG.md', content: 'Phần 1\n' });
  importer.saveSingleProjectFile(p.id, { path: 'docs/LONG.md', content: 'Phần 2\n', append: true });
  assert.equal(fs.readFileSync(path.join(wd, 'docs/LONG.md'), 'utf8'), 'Phần 1\nPhần 2\n');

  // 2. Khi tải file nuax-xuat-file-chot-nuaxospt.md về Downloads: tự nhận diện dự án nuax, bóc cả 4 file (4 backticks lồng 3 backticks, .env.example, script) mà giữ nguyên STATE.md
  const dlDir = fs.mkdtempSync(path.join(root, 'dl-auto-'));
  const exportedMd = path.join(dlDir, 'nuax-xuat-file-chot-nuaxospt.md');
  fs.writeFileSync(exportedMd, [
    '# Các file chốt bổ sung của dự án NuaX',
    '',
    '## 1. `HANDOFF.md`',
    '````markdown',
    '# Lịch sử bàn giao',
    '```bash',
    'npm run start',
    '```',
    '````',
    '',
    '## 2. `deploy/hosting/tu-cap-nhat.sh`',
    '```bash',
    '#!/bin/bash',
    'echo "cap nhat"',
    '```',
    '',
    '## 3. `.env.example`',
    '```ini',
    'PORT=3000',
    '```',
    '',
    '=== FILE: HUONG-DAN-AI-TIEP-NHAN.md ===',
    'Đọc CLAUDE.md trước khi sửa code.',
    '=== END FILE ===',
  ].join('\n'));

  const res = importer.autoIngestDownloadFile(exportedMd);
  assert.ok(res);
  assert.equal(res.project.id, p.id);
  assert.equal(res.count, 4);
  assert.match(fs.readFileSync(path.join(wd, 'HANDOFF.md'), 'utf8'), /npm run start/);
  assert.match(fs.readFileSync(path.join(wd, 'deploy/hosting/tu-cap-nhat.sh'), 'utf8'), /cap nhat/);
  assert.match(fs.readFileSync(path.join(wd, '.env.example'), 'utf8'), /PORT=3000/);
  assert.match(fs.readFileSync(path.join(wd, 'HUONG-DAN-AI-TIEP-NHAN.md'), 'utf8'), /Đọc CLAUDE\.md/);
  assert.match(store.readProjectDocs(p.id).state, /Xong phân hệ HR/, 'giữ nguyên STATE.md đã có');
});

test('tự động cập nhật Tiến độ (reconcileTasks) khi AI hoàn thành các việc (theo mã PR & từ khoá) và thêm việc mới', () => {
  const p = importer.importStructured({
    name: 'NuaX Tiến độ',
    nextSteps: [
      'Khi anh umin báo: merge một lượt các PR bản B (#118, #122, #130, #132, #134, #136, #139) vào claude/project-thread-mfim1o',
      'Merge các PR bản A còn mở (#129, #140, #141, #142) sau khi typecheck + test đạt.',
      'Mỗi ngày 16h (giờ VN) cập nhật CLAUDE.md và HANDOFF.md.',
    ],
    agent: 'Claude',
  });
  assert.equal(tasks.listTasks(p.id).done, 0);
  assert.equal(tasks.listTasks(p.id).total, 3);

  // Sau khi AI merge xong cả PR bản A lẫn PR bản B và báo cáo bàn giao mới
  importer.importStructured({
    targetProject: p.id,
    done: [
      'Bản A: gộp #140, #141, #142 vào #143, kiểm tra đạt, đã merge',
      'Bản B: gộp #139 (gồm #134, #136), #132 vào #144, kiểm tra đạt, đã merge',
    ],
    nextSteps: [
      'Mỗi ngày 16h (giờ VN) cập nhật CLAUDE.md và HANDOFF.md.',
      'Kiểm thử gói nuax-cap-nhat.zip mới trên hosting luuanhmedia.com',
    ],
    agent: 'Claude',
  });

  const after = tasks.listTasks(p.id);
  assert.equal(after.done, 2, 'tự động đánh dấu xong 2 đầu việc merge PR A và PR B');
  assert.equal(after.total, 4, 'giữ việc định kỳ 16h chưa xong và thêm 1 việc tiếp theo mới');
  assert.equal(after.percent, 50);
});
