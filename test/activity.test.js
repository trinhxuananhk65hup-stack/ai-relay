import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { sandbox } from './helpers.js';

let store, importer, activity;

before(async () => {
  sandbox();
  store = await import('../core/store.js');
  importer = await import('../core/importer.js');
  activity = await import('../core/activity.js');
});

test('theo dõi trạng thái tác vụ trực tiếp: Nhập từ AI (running → waiting → done) và Chuyển dự án (waiting → done / cancel)', () => {
  activity.clearFinishedActivities();
  const a1 = store.addAccount({ email: 'a@test.com', aiName: 'Claude', kind: 'claude-desktop' });
  const a2 = store.addAccount({ email: 'b@test.com', aiName: 'Antigravity', kind: 'antigravity' });
  const p = store.createProject({ name: 'NuaX', ownerAccountId: a1.id });

  // 1. Nhập từ AI vào dự án đang có: đang gửi -> chờ -> AI hoàn tất qua importStructured -> tự đổi sang done
  const imp = activity.upsertActivity({
    kind: 'import',
    status: 'waiting',
    sourceApp: 'claude-desktop',
    projectId: p.id,
    title: 'Nhập từ Claude Desktop → "NuaX"',
    detail: 'Đang chờ AI gửi dữ liệu…',
  });
  assert.equal(activity.listActivities()[0].status, 'waiting');

  importer.importStructured({
    targetProject: p.id,
    done: ['Hoàn thành giao diện'],
    extractedFiles: [{ path: 'src/app.js', content: 'console.log("ok");' }],
    agent: 'Claude Desktop',
  });
  const afterImp = activity.listActivities().find((x) => x.id === imp.id);
  assert.equal(afterImp.status, 'done');
  assert.match(afterImp.detail, /1 file/);

  // 2. Chuyển dự án A -> B: tạo tác vụ waiting -> ghi bàn giao cập nhật -> hoàn tất đổi sang done
  store.requestMove(p.id, a2.id);
  let moveAct = activity.listActivities().find((x) => x.id === `move-${p.id}`);
  assert.ok(moveAct);
  assert.equal(moveAct.status, 'waiting');
  assert.match(moveAct.detail, /Chờ bàn giao/);

  store.writeHandoff(p.id, { goal: 'Mục tiêu mới', summary: 'Xong bước 1' }, 'Claude Desktop');
  moveAct = activity.listActivities().find((x) => x.id === `move-${p.id}`);
  assert.equal(moveAct.status, 'waiting');
  assert.match(moveAct.detail, /Đã có bàn giao/);

  store.completeMove(p.id);
  moveAct = activity.listActivities().find((x) => x.id === `move-${p.id}`);
  assert.equal(moveAct.status, 'done');
  assert.match(moveAct.detail, /Hoàn tất/);

  // 3. Huỷ chuyển dự án thì gỡ tác vụ đang chờ; Xoá xong dọn sạch các tác vụ đã hoàn tất
  store.requestMove(p.id, a1.id);
  assert.ok(activity.listActivities().some((x) => x.id === `move-${p.id}` && x.status === 'waiting'));
  store.cancelMove(p.id);
  assert.ok(!activity.listActivities().some((x) => x.id === `move-${p.id}`));

  activity.clearFinishedActivities();
  assert.equal(activity.listActivities().length, 0);
});
