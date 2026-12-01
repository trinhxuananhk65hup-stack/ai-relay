import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('xoá dự án: chỉ xoá thông tin trong NuaXospt, GIỮ NGUYÊN thư mục làm việc đang dùng', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nuaxospt-rm-'));
  const userWorkdir = fs.mkdtempSync(path.join(os.tmpdir(), 'user-workdir-'));
  const importantFile = path.join(userWorkdir, 'tai-lieu-quan-trong.txt');
  fs.writeFileSync(importantFile, 'du lieu that cua nguoi dung');

  process.env.AI_RELAY_HOME = tmp;
  const store = await import('../core/store.js');
  const a = store.createProject({ name: 'Kem làm hồng 1', workdir: userWorkdir });
  const b = store.createProject({ name: 'Dự án B' });
  store.linkProjects(a.id, b.id, true);

  store.removeProject(a.id);

  // Thông tin dự án trên NuaXospt đã xoá & gỡ liên kết
  assert.equal(store.getProject(a.id), null);
  assert.equal(fs.existsSync(a.dir), false);
  assert.deepEqual(store.getProject(b.id).links, []);

  // Thư mục làm việc và file bên trong vẫn còn nguyên vẹn 100%
  assert.equal(fs.existsSync(userWorkdir), true);
  assert.equal(fs.readFileSync(importantFile, 'utf8'), 'du lieu that cua nguoi dung');

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(userWorkdir, { recursive: true, force: true });
});
