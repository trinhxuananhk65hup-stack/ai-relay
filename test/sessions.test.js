import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let sessions, store, handoff, home;
const WORK = '/Users/demo/code/video-tool';

function writeJsonl(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

before(async () => {
  sandbox();
  home = process.env.AI_RELAY_USER_HOME;
  const now = new Date().toISOString();
  // Claude Code: ~/.claude/projects/<cwd đã mã hoá>/<session>.jsonl
  writeJsonl(path.join(home, '.claude/projects/-Users-demo-code-video-tool/abc123.jsonl'), [
    { type: 'user', cwd: WORK, sessionId: 'abc123', timestamp: now, message: { role: 'user', content: 'Viết script ghép video tự động bằng ffmpeg' } },
    { type: 'assistant', cwd: WORK, sessionId: 'abc123', timestamp: now, message: { role: 'assistant', content: [{ type: 'text', text: 'Tôi sẽ tạo file render.py' }, { type: 'tool_use', name: 'Write', input: {} }] } },
    { type: 'user', cwd: WORK, sessionId: 'abc123', timestamp: now, message: { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'assistant', cwd: WORK, sessionId: 'abc123', timestamp: now, message: { role: 'assistant', content: [{ type: 'text', text: 'Approaching usage limit · resets 3pm' }] } },
  ]);
  writeJsonl(path.join(home, '.claude/projects/-other/zzz.jsonl'), [
    { type: 'user', cwd: '/elsewhere', sessionId: 'zzz', message: { role: 'user', content: 'khác' } },
  ]);
  // Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
  writeJsonl(path.join(home, '.codex/sessions/2026/12/01/rollout-2026-12-01-xyz.jsonl'), [
    { timestamp: now, type: 'session_meta', payload: { id: 'xyz-789', cwd: WORK } },
    { timestamp: now, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>...</environment_context>' }] } },
    { timestamp: now, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Thêm phụ đề tiếng Việt' }] } },
    { timestamp: now, type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Đã thêm subtitles.srt' }] } },
    { timestamp: now, type: 'event_msg', payload: { type: 'token_count', info: {}, rate_limits: { primary: { used_percent: 91.5, window_minutes: 300, resets_in_seconds: 600 }, secondary: { used_percent: 40, window_minutes: 10080, resets_at: 1764600000 } } } },
  ]);
  sessions = await import('../core/sessions.js');
  store = await import('../core/store.js');
  handoff = await import('../core/handoff.js');
});

test('đọc phiên Claude Code, bỏ kết quả công cụ, bắt cảnh báo', () => {
  const list = sessions.listClaudeSessions({ cwd: WORK });
  assert.equal(list.length, 1);
  const s = list[0];
  assert.equal(s.sessionId, 'abc123');
  assert.equal(s.messages.length, 3);
  assert.match(s.messages[1].text, /render.py/);
  assert.equal(s.warnings.length, 1);
  assert.equal(sessions.claudeCodeWarnings().length, 1);
});

test('đọc phiên Codex và mức dùng', () => {
  const [s] = sessions.listCodexSessions({ cwd: WORK });
  assert.equal(s.sessionId, 'xyz-789');
  assert.deepEqual(s.messages.map((m) => m.text), ['Thêm phụ đề tiếng Việt', 'Đã thêm subtitles.srt']);
  const u = sessions.codexUsage();
  assert.equal(u.primary.usedPercent, 91.5);
  assert.ok(u.primary.resetsAt);
  assert.equal(u.secondary.resetsAt, new Date(1764600000 * 1000).toISOString());
  const st = sessions.usageStatus(85);
  assert.equal(st.codex.nearLimit, true);
  assert.equal(st.claudeCode.nearLimit, true);
  assert.equal(sessions.usageStatus(95).codex.nearLimit, false);
});

test('tóm tắt tự động từ phiên (0 token) và đưa vào ngữ cảnh', async () => {
  const p = store.createProject({ name: 'Video tool', workdir: WORK });
  await new Promise((r) => setTimeout(r, 20));
  const file = handoff.buildAutoDigest(p.id);
  assert.ok(file);
  const digest = fs.readFileSync(file, 'utf8');
  assert.match(digest, /Thêm phụ đề tiếng Việt|render.py/);
  assert.equal(fs.readdirSync(store.projectPaths(p.id).transcripts).length, 2);
  assert.ok(handoff.isDigestNewer(p.id));
  assert.match(handoff.projectContextForAgent(p.id), /Tóm tắt tự động/);
  // Sau khi có bàn giao mới hơn, tóm tắt tự động không còn được đưa vào.
  await new Promise((r) => setTimeout(r, 20));
  store.writeHandoff(p.id, { nextSteps: ['x'] }, 'Codex');
  assert.doesNotMatch(handoff.projectContextForAgent(p.id), /Tóm tắt tự động/);
});

test('không có thư mục .claude/.codex thì không lỗi', async () => {
  process.env.AI_RELAY_USER_HOME = path.join(home, 'trong');
  assert.equal(sessions.codexUsage(), null);
  assert.deepEqual(sessions.listClaudeSessions(), []);
  process.env.AI_RELAY_USER_HOME = home;
});
