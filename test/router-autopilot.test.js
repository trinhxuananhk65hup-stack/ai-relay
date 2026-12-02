import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let store, tools, threads, jobs, router, autopilot, runner, root, slowAgy;

before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  tools = await import('../core/tools.js');
  threads = await import('../core/threads.js');
  jobs = await import('../core/jobs.js');
  router = await import('../core/router.js');
  autopilot = await import('../core/autopilot.js');
  runner = await import('../core/runner.js');
  slowAgy = path.join(root, 'slow-agy');
  fs.writeFileSync(slowAgy, `#!${process.execPath}
const a = process.argv.slice(2);
const prompt = a[a.indexOf('-p') + 1] || '';
const delay = prompt.includes('CHAM') ? 8000 : 120;
setTimeout(() => {
  process.stdout.write(JSON.stringify({ status: 'SUCCESS', conversation_id: 'c-1', response: 'Xong: ' + prompt.slice(0, 30), usage: { total_tokens: 500 } }));
}, delay);
`);
  fs.chmodSync(slowAgy, 0o755);
  tools.setCliFinder((n) => (n === 'agy' ? slowAgy : null));
});

test('bộ định tuyến 0 token: liên quan thì xếp hàng, việc khác mở luồng song song, chế độ Tiết kiệm dùng lại luồng rảnh', () => {
  const list = [
    { id: 't1', title: 'Sửa script ffmpeg dựng video', busy: true, mode: 'cli', recent: ['Sửa lỗi ghép phụ đề trong script ffmpeg'] },
    { id: 't2', title: 'Viết mô tả YouTube', busy: false, mode: 'cli', recent: ['Viết mô tả cho kênh'] },
  ];
  // Liên quan → xếp hàng vào t1
  const r1 = router.routeMessage('Sửa lại cỡ chữ phụ đề to hơn một chút', { threads: list, current: 't1', settings: { mode: 'fast', autoSplit: true } });
  assert.equal(r1.action, 'queue');
  assert.equal(r1.threadId, 't1');

  // Không liên quan + chế độ Nhanh → mở luồng mới chạy song song
  const r2 = router.routeMessage('Vẽ ảnh nền thumbnail Tết màu đỏ vàng', { threads: list, current: 't1', settings: { mode: 'fast', autoSplit: true } });
  assert.equal(r2.action, 'new');

  // Không liên quan + chế độ Tiết kiệm → dùng lại luồng rảnh t2
  const r3 = router.routeMessage('Vẽ ảnh nền thumbnail Tết màu đỏ vàng', { threads: list, current: 't1', settings: { mode: 'save', autoSplit: true } });
  assert.equal(r3.action, 'send');
  assert.equal(r3.threadId, 't2');

  // Danh sách nhiều việc độc lập → tách nhiều luồng song song
  const r4 = router.routeMessage('Làm cho tập 5:\n1. Viết kịch bản ngắn 60 giây\n2. Vẽ ảnh nền thumbnail màu đỏ\n3. Tạo giọng đọc miền Bắc', { threads: list, current: null, settings: { mode: 'fast', autoSplit: true } });
  assert.equal(r4.action, 'split');
  assert.equal(r4.items.length, 3);

  // Đoán năng lực
  assert.equal(router.guessCapability('Vẽ ảnh thumbnail Tết'), 'image');
  assert.equal(router.guessCapability('Tạo giọng đọc tiếng Việt'), 'voice');
  assert.equal(router.guessCapability('Sửa bug trong hàm Python'), 'code');

  // Gộp hàng chờ thành 1 lượt
  const merged = router.mergeQueued([{ text: 'Đổi màu sang xanh' }, { text: 'Thêm logo ở góc' }]);
  assert.match(merged, /1\. Đổi màu sang xanh/);
  assert.match(merged, /2\. Thêm logo ở góc/);
});

test('hàng chờ & ngắt riêng một luồng: dừng luồng chậm mà không ảnh hưởng luồng khác đang chạy song song', async () => {
  const p = store.createProject({ name: 'Ngắt luồng' });
  const t1 = threads.createThread(p.id, { title: 'Luồng chậm', toolId: 'agy' });
  const t2 = threads.createThread(p.id, { title: 'Luồng nhanh', toolId: 'agy' });
  threads.queueThreadMessage(p.id, t1.id, 'Đổi hướng sang cách B');
  assert.equal(threads.getThread(p.id, t1.id).queue.length, 1);
  assert.equal(threads.takeThreadQueue(p.id, t1.id).length, 1);
  assert.equal(threads.getThread(p.id, t1.id).queue.length, 0);

  const deps = { findCli: (n) => (n === 'agy' ? slowAgy : null), paste: async () => ({ ok: true }) };
  const p1 = threads.sendThreadMessage(p.id, t1.id, 'CHAM xử lý lâu', deps);
  const p2 = threads.sendThreadMessage(p.id, t2.id, 'nhanh', deps);
  let stoppedOk = false;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 30));
    if (runner.stopProcess(`${p.id}/${t1.id}`)) {
      stoppedOk = true;
      break;
    }
  }
  assert.equal(stoppedOk, true);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, 'idle', 'ngắt lượt không bị coi là lỗi');
  assert.equal(r2.status, 'done', 'luồng song song vẫn chạy xong bình thường');
});

test('chế độ rảnh tay (tự động phê duyệt): tự duyệt việc dán, dựng AppleScript an toàn', async () => {
  const p = store.createProject({ name: 'Rảnh tay' });
  // Mặc định tắt → việc dán vào ChatGPT chờ duyệt
  assert.equal(autopilot.autopilotSettings().enabled, false);
  const j1 = jobs.createJob(p.id, { prompt: 'Vẽ ảnh 1', capability: 'image', toolId: 'chatgpt' });
  assert.equal(j1.status, 'approval');

  // Bật Chế độ rảnh tay → việc dán tự duyệt (queued) ngay
  autopilot.setAutopilotSettings({ enabled: true, autoApproveJobs: true, apps: ['Claude', 'Antigravity', 'bad;rm -rf'] });
  const st = autopilot.autopilotSettings();
  assert.equal(st.enabled, true);
  assert.deepEqual(st.apps, ['Claude', 'Antigravity'], 'lọc bỏ tên app chứa ký tự không an toàn');
  const j2 = jobs.createJob(p.id, { prompt: 'Vẽ ảnh 2', capability: 'image', toolId: 'chatgpt' });
  assert.equal(j2.status, 'queued');

  // AppleScript chỉ kiểm tra app trong danh sách trắng và nút an toàn
  const sc = autopilot.buildAcceptScript(st.apps, st.buttons);
  assert.match(sc, /"Claude"/);
  assert.match(sc, /"Allow for this chat"/);
  const res = await autopilot.scanAndAcceptApps({
    settings: st,
    platform: 'darwin',
    runner: async () => ({ ok: true, out: 'Claude|Allow for this chat' }),
  });
  assert.deepEqual(res, { clicked: true, app: 'Claude', button: 'Allow for this chat' });

  // Tắt lại
  autopilot.setAutopilotSettings({ enabled: false });
  const off = await autopilot.scanAndAcceptApps({
    settings: autopilot.autopilotSettings(),
    platform: 'darwin',
    runner: async () => ({ ok: true, out: 'Claude|Allow' }),
  });
  assert.equal(off.clicked, false);
});
