import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { sandbox } from './helpers.js';

let store, handoff;
before(async () => {
  sandbox();
  store = await import('../core/store.js');
  handoff = await import('../core/handoff.js');
  store.createProject({ name: 'Kênh ẩm thực', goal: '30 video món Việt' });
  store.createProject({ name: 'Bộ nhận diện thương hiệu', goal: 'Logo, màu, font cho kênh' });
  store.createProject({ name: 'Dự án khác', goal: 'Không liên quan' });
  store.writeHandoff('bo-nhan-dien-thuong-hieu', {
    done: ['Chốt logo v3'], decisions: ['Màu chủ đạo #E85D04', 'Font Be Vietnam Pro'], files: ['files/logo-v3.png'],
  }, 'Claude');
});

test('liên kết hai chiều, bỏ liên kết', () => {
  store.linkProjects('kenh-am-thuc', 'bo-nhan-dien-thuong-hieu');
  assert.deepEqual(store.getProject('kenh-am-thuc').links, ['bo-nhan-dien-thuong-hieu']);
  assert.deepEqual(store.getProject('bo-nhan-dien-thuong-hieu').links, ['kenh-am-thuc']);
  assert.throws(() => store.linkProjects('kenh-am-thuc', 'kenh-am-thuc'));
  store.setLinks('kenh-am-thuc', ['du-an-khac']);
  assert.deepEqual(store.getProject('kenh-am-thuc').links, ['du-an-khac']);
  assert.deepEqual(store.getProject('bo-nhan-dien-thuong-hieu').links, []);
  store.setLinks('kenh-am-thuc', ['bo-nhan-dien-thuong-hieu']);
});

test('dự án A đọc được tóm tắt của B đã liên kết', () => {
  const ctx = handoff.projectContextForAgent('kenh-am-thuc');
  assert.match(ctx, /## Dự án liên quan/);
  assert.match(ctx, /Bộ nhận diện thương hiệu/);
  assert.match(ctx, /Màu chủ đạo #E85D04/);
  assert.doesNotMatch(ctx, /Không liên quan/);
  const pasted = handoff.buildContextText('kenh-am-thuc');
  assert.match(pasted, /=== Dự án liên quan .* ===/);
  assert.match(pasted, /Font Be Vietnam Pro/);
});

test('tìm trong mọi dự án, không phân biệt dấu', () => {
  const r = store.searchProjects('font be vietnam');
  assert.equal(r.length, 1);
  assert.equal(r[0].id, 'bo-nhan-dien-thuong-hieu');
  assert.match(r[0].hits[0].text, /Be Vietnam Pro/);
  assert.equal(store.searchProjects('mon viet')[0].id, 'kenh-am-thuc');
  assert.throws(() => store.searchProjects('  '));
});

test('ghi chú chung xuất hiện ở mọi dự án khi có nội dung', () => {
  assert.doesNotMatch(handoff.projectContextForAgent('du-an-khac'), /Ghi chú chung/);
  store.appendSharedNote('Kênh YouTube: @amthucviet, đăng 19:00 hằng ngày');
  assert.match(handoff.projectContextForAgent('du-an-khac'), /@amthucviet/);
});
