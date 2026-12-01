// Tự lưu liên tục khi gói sắp hết (mặc định từ 95%). Không gọi AI, không tốn token:
// dựng lại bản tóm tắt từ lịch sử Claude Code/Codex trên máy mỗi khi có lời nhắn mới.
import fs from 'node:fs';
import { listProjects, listAccounts, loadConfig, projectPaths, appendLog, getProject, today } from './store.js';
import { latestSessionsFor, usageStatus } from './sessions.js';
import { buildAutoDigest } from './handoff.js';

function mtime(f) {
  try {
    return fs.statSync(f).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Chạy một nhịp tự lưu. Trả về { active, reason, usage, saved: [id] }.
 * `force` = lưu ngay dù chưa tới ngưỡng (dùng cho nút "Lưu ngay" và kiểm thử).
 */
export function autoSaveTick({ force = false } = {}) {
  const cfg = loadConfig();
  const threshold = Number(cfg.usageThreshold ?? 95);
  const usage = usageStatus(threshold);
  const reasons = [];
  if (usage.codex?.nearLimit) reasons.push(`Codex đã dùng ${Math.round(usage.codex.maxPercent)}%`);
  if (usage.claudeCode?.nearLimit) reasons.push('Claude Code báo sắp hết lượt');
  const flagged = listAccounts().filter((a) => a.nearLimit && (a.kind === 'claude-code' || a.kind === 'codex'));
  if (flagged.length) reasons.push(`${flagged.map((a) => a.name).join(', ')} đã tới 95%`);
  const active = force || reasons.length > 0;
  const saved = [];
  if (active) {
    for (const p of listProjects()) {
      if (!p.workdir) continue;
      const sessions = latestSessionsFor(p.workdir);
      if (!sessions.length) continue;
      // Chỉ lưu khi phiên có lời nhắn mới hơn lần lưu trước.
      if (!force && sessions[0].mtimeMs <= mtime(projectPaths(p.id).autoDigest)) continue;
      const before = getProject(p.id).lastAutoSaveAt || '';
      buildAutoDigest(p.id);
      // Ghi nhật ký tối đa một lần mỗi ngày để LOG.md không phình to.
      if (!before || today(new Date(before)) !== today()) {
        appendLog(p.id, `Bật tự lưu liên tục (${reasons.join(', ') || 'lưu tay'})`, 'NuaXospt');
      }
      saved.push(p.id);
    }
  }
  return { active, reason: reasons.join(', '), threshold, usage, saved };
}
