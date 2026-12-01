import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let store, autosave, home;
const WORK = '/Users/demo/code/video-tool';
const rollout = () => path.join(home, '.codex/sessions/2026/12/01/rollout-a.jsonl');

function writeCodex(percent, extra = [], offsetMs = -30_000) {
  const ts = new Date().toISOString();
  const rows = [
    { timestamp: ts, type: 'session_meta', payload: { id: 'sess-1', cwd: WORK } },
    { timestamp: ts, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Ghép intro vào video' }] } },
    { timestamp: ts, type: 'response_item', payload: { type: 'function_call', name: 'apply_patch', arguments: '{"input":"*** Begin Patch\\n*** Update File: src/render.py\\n@@"}' } },
    ...extra,
    { timestamp: ts, type: 'event_msg', payload: { type: 'token_count', rate_limits: { primary: { used_percent: percent, window_minutes: 300 } } } },
  ];
  fs.mkdirSync(path.dirname(rollout()), { recursive: true });
  fs.writeFileSync(rollout(), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const t = new Date(Date.now() + offsetMs); // điều khiển thời điểm phiên được cập nhật
  fs.utimesSync(rollout(), t, t);
}

before(async () => {
  sandbox();
  home = process.env.AI_RELAY_USER_HOME;
  store = await import('../core/store.js');
  autosave = await import('../core/autosave.js');
  store.createProject({ name: 'Video tool', workdir: WORK });
  store.createProject({ name: 'Không có thư mục' });
});

test('mặc định ngưỡng 95%', () => {
  assert.equal(store.loadConfig().usageThreshold, 95);
});

test('dưới 95%: không lưu', () => {
  writeCodex(94);
  const r = autosave.autoSaveTick();
  assert.equal(r.active, false);
  assert.deepEqual(r.saved, []);
  assert.equal(fs.existsSync(store.projectPaths('video-tool').autoDigest), false);
});

test('từ 95%: tự lưu, kèm file đã sửa; không lưu lại khi không có gì mới', () => {
  writeCodex(95.2);
  const r = autosave.autoSaveTick();
  assert.equal(r.active, true);
  assert.match(r.reason, /Codex đã dùng 95%/);
  assert.deepEqual(r.saved, ['video-tool']);
  const digest = fs.readFileSync(store.projectPaths('video-tool').autoDigest, 'utf8');
  assert.match(digest, /Ghép intro vào video/);
  assert.match(digest, /src\/render.py/);
  assert.ok(store.getProject('video-tool').lastAutoSaveAt);
  assert.match(store.readProjectDocs('video-tool').log, /Bật tự lưu liên tục/);
  assert.deepEqual(autosave.autoSaveTick().saved, []);
});

test('có lời nhắn mới ở 97%: lưu tiếp, nhật ký chỉ ghi một lần mỗi ngày', () => {
  writeCodex(97, [{ timestamp: new Date().toISOString(), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Đã ghép xong intro, còn outro' }] } }], 5_000);
  assert.deepEqual(autosave.autoSaveTick().saved, ['video-tool']);
  assert.match(fs.readFileSync(store.projectPaths('video-tool').autoDigest, 'utf8'), /còn outro/);
  assert.equal(store.readProjectDocs('video-tool').log.match(/Bật tự lưu liên tục/g).length, 1);
});

test('ngưỡng chỉnh được', () => {
  store.updateSettings({ usageThreshold: 98 });
  assert.equal(autosave.autoSaveTick().active, false);
  assert.equal(autosave.autoSaveTick({ force: true }).saved.length, 1);
});
