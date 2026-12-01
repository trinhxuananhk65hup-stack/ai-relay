import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { sandbox } from './helpers.js';

let store;
before(async () => {
  sandbox();
  store = await import('../core/store.js');
});

test('tìm dự án gần đúng: gõ sai 1 chữ vẫn ra', () => {
  const p = store.createProject({ name: 'Tạo video tự động' });
  assert.equal(store.findProject('tao vdeo tu dong').id, p.id);
  assert.equal(store.findProject('Tạo vịdeo tự động').id, p.id);
  store.removeProject(p.id);
});

test('tìm dự án gần đúng: sai 2 chữ với tên dài, tên ngắn chỉ cho sai 1', () => {
  const p = store.createProject({ name: 'Kênh ẩm thực miền Tây' });
  assert.equal(store.findProject('kenh am thuc mien tya').id, p.id);
  const s = store.createProject({ name: 'Logo' });
  assert.equal(store.findProject('lgo').id, s.id);
  assert.equal(store.findProject('lxgx'), null);
  store.removeProject(p.id);
  store.removeProject(s.id);
});

test('tìm dự án gần đúng: nhiều dự án ngang nhau thì không đoán', () => {
  const a = store.createProject({ name: 'Video A1' });
  const b = store.createProject({ name: 'Video B1' });
  assert.equal(store.findProject('video c1'), null);
  assert.throws(() => store.requireProject('video c1'), /nhiều dự án gần giống/);
  store.removeProject(a.id);
  store.removeProject(b.id);
});
