import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let store, library, handoff, threads, root;

before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  library = await import('../core/library.js');
  handoff = await import('../core/handoff.js');
  threads = await import('../core/threads.js');
});

test('kho Rule & Skill: tạo, nhập file .md, đúc rút từ dự án, áp nhanh cho nhiều dự án và đưa vào ngữ cảnh tiết kiệm token', () => {
  const p1 = store.createProject({ name: 'Video mẫu 1', goal: 'Làm 5 video ngắn' });
  const p2 = store.createProject({ name: 'Video mẫu 2', goal: 'Kênh mới' });
  store.addDecisions(p1.id, { decisions: ['Dùng font Montserrat đậm cho phụ đề'], triedFailed: ['Phụ đề chữ nhỏ bị khó đọc trên điện thoại'] }, 'Claude');

  // Tạo Rule
  const rule = library.saveLibraryItem({ kind: 'rule', title: 'Chuẩn phụ đề 9:16', description: 'Quy chuẩn chữ phụ đề', content: 'Luôn dùng cỡ chữ lớn, màu trắng viền đen.' });
  assert.equal(rule.kind, 'rule');
  assert.ok(fs.existsSync(rule.file));

  // Nhập file .md vào Skill
  const mdFile = path.join(root, 'kinh-nghiem-quay.md');
  fs.writeFileSync(mdFile, '# Kinh nghiệm quay ánh sáng\n\nĐặt đèn góc 45 độ, tránh ngược sáng.\n');
  const imported = library.importLibraryFile({ kind: 'skill', filePath: mdFile });
  assert.equal(imported.title, 'Kinh nghiệm quay ánh sáng');

  // Đúc rút từ dự án p1 thành Skill
  const extracted = library.extractFromProject(p1.id, { kind: 'skill', title: 'Kinh nghiệm từ Video 1' });
  assert.match(extracted.content, /Montserrat/);
  assert.equal(extracted.sourceProject, p1.id);

  // Áp nhanh cho cả p1 và p2
  library.applyItemToProjects('rule', rule.id, [p1.id, p2.id], true);
  library.applyItemToProjects('skill', extracted.id, [p2.id], true);
  assert.deepEqual(store.getProject(p2.id).rules, [rule.id]);
  assert.deepEqual(store.getProject(p2.id).skills, [extracted.id]);

  // Ngữ cảnh AI: Rule nhúng nội dung, Skill chỉ liệt kê tên + đường dẫn file (tiết kiệm token)
  const ctx = handoff.projectContextForAgent(p2.id);
  assert.match(ctx, /Luôn dùng cỡ chữ lớn, màu trắng viền đen/);
  assert.match(ctx, /Kinh nghiệm từ Video 1/);
  assert.ok(!ctx.includes('Đặt đèn góc 45 độ'), 'không nhúng skill chưa áp');
  assert.ok(!ctx.includes('Montserrat'), 'skill không nhúng nguyên nội dung để tiết kiệm token');

  // Xoá khỏi kho
  library.deleteLibraryItem('skill', imported.id);
  assert.equal(library.listLibrary('skill').some((x) => x.id === imported.id), false);
});

test('nối dự án: đọc nội dung và chép/sử dụng file chéo giữa các dự án đã nối, chặn dự án chưa nối', () => {
  const workA = fs.mkdtempSync(path.join(root, 'workA-'));
  const workB = fs.mkdtempSync(path.join(root, 'workB-'));
  fs.writeFileSync(path.join(workA, 'bang-mau.txt'), 'Đỏ #D92323, Vàng #FFD700');
  const a = store.createProject({ name: 'Thương hiệu A', workdir: workA });
  const b = store.createProject({ name: 'Chiến dịch B', workdir: workB });
  const c = store.createProject({ name: 'Dự án riêng C' });

  // Chưa nối thì không được đọc file chéo
  assert.throws(() => store.readLinkedFile(b.id, a.id, 'bang-mau.txt'), /chưa được nối/);

  // Nối A <-> B
  store.linkProjects(a.id, b.id, true);
  const rep = store.linkedFilesReport(b.id);
  assert.equal(rep.length, 1);
  assert.equal(rep[0].id, a.id);
  assert.ok(rep[0].files.some((f) => f.rel === 'bang-mau.txt'));

  // Đọc file từ dự án đã nối
  const read = store.readLinkedFile(b.id, a.id, 'bang-mau.txt');
  assert.match(read.content, /#D92323/);

  // Chặn đọc dự án C chưa nối & chặn thoát thư mục
  assert.throws(() => store.readLinkedFile(b.id, c.id, 'PROJECT.md'), /chưa được nối/);
  assert.throws(() => store.readLinkedFile(b.id, a.id, '../../etc/passwd'), /Không tìm thấy/);

  // Chép file từ dự án A sang dự án B để dùng trực tiếp
  const copied = store.copyFromLinkedProject(b.id, a.id, path.join(workA, 'bang-mau.txt'));
  assert.ok(fs.existsSync(copied));
  assert.ok(copied.startsWith(path.join(workB, 'nuaxospt-assets')));
  assert.match(fs.readFileSync(copied, 'utf8'), /#FFD700/);

  // Lời mở đầu luồng song song của B có nhắc dự án đã nối A
  const brief = threads.threadBrief(store.getProject(b.id), { id: 't1', title: 'Thiết kế' }, [], workB);
  assert.match(brief, /Thương hiệu A/);
  assert.match(brief, /list_linked_files/);
});
