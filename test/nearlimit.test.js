import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { sandbox } from './helpers.js';

let store, handoff, autosave;
before(async () => {
  sandbox();
  store = await import('../core/store.js');
  handoff = await import('../core/handoff.js');
  autosave = await import('../core/autosave.js');
  store.addAccount({ name: 'Claude Ultra', kind: 'claude-desktop' });
  store.addAccount({ name: 'Claude Code A', kind: 'claude-code' });
  store.createProject({ name: 'Phim ngắn', ownerAccountId: 'claude-ultra' });
});

test('mặc định tắt: AI chỉ bàn giao khi được yêu cầu', () => {
  assert.equal(store.projectNearLimit('phim-ngan'), false);
  const ctx = handoff.projectContextForAgent('phim-ngan');
  assert.doesNotMatch(ctx, /95% GÓI/);
  assert.match(ctx, /Chỉ gọi write_handoff khi người dùng yêu cầu/);
});

test('bật "Đã tới 95%": ngữ cảnh yêu cầu bàn giao ngắn sau mỗi bước lớn', () => {
  const a = store.setAccountNearLimit('claude-ultra', true);
  assert.equal(a.nearLimit, true);
  assert.ok(a.nearLimitSince);
  assert.equal(store.projectNearLimit('phim-ngan'), true);
  const ctx = handoff.projectContextForAgent('phim-ngan');
  assert.match(ctx, /95% GÓI/);
  assert.match(ctx, /ngắn gọn sau mỗi bước lớn/);
  store.setAccountNearLimit('claude-ultra', false);
  assert.equal(store.getAccount('claude-ultra').nearLimitSince, null);
  assert.doesNotMatch(handoff.projectContextForAgent('phim-ngan'), /95% GÓI/);
});

test('Claude Code gạt 95% thì bật luôn tự lưu 0 token', () => {
  assert.equal(autosave.autoSaveTick().active, false);
  store.setAccountNearLimit('claude-code-a', true);
  const r = autosave.autoSaveTick();
  assert.equal(r.active, true);
  assert.match(r.reason, /Claude Code A đã tới 95%/);
});
