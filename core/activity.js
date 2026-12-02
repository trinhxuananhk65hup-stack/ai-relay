// Theo dõi trạng thái trực tiếp các tác vụ hệ thống (Nhập từ AI, Chuyển dự án, Bàn giao, Nhân bản…)
// Lưu tại <relayHome>/activity.json để cả tiến trình chính Electron lẫn tiến trình cầu nối MCP ngoài
// đều đọc/ghi đồng bộ theo thời gian thực.
import fs from 'node:fs';
import path from 'node:path';
import { relayHome } from './paths.js';

const MAX_ITEMS = 12;
const STALE_RUNNING_MS = 10 * 60_000; // Quá 10 phút đang chạy dở -> chuyển sang chờ kiểm tra

export const activityPath = () => path.join(relayHome(), 'activity.json');

function readRaw() {
  try {
    const f = activityPath();
    if (!fs.existsSync(f)) return [];
    const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeRaw(list) {
  const f = activityPath();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list.slice(0, MAX_ITEMS), null, 2) + '\n');
  fs.renameSync(tmp, f);
}

/**
 * Danh sách tác vụ: ưu tiên tác vụ đang chạy / đang chờ lên đầu, sau đó mới nhất trước.
 * status: 'running' | 'waiting' | 'done' | 'error'
 * kind: 'import' | 'move' | 'handoff' | 'clone' | 'backup'
 */
export function listActivities() {
  const nowMs = Date.now();
  let mutated = false;
  const items = readRaw().map((it) => {
    if (it.status === 'running' && it.updatedAt && nowMs - Date.parse(it.updatedAt) > STALE_RUNNING_MS) {
      mutated = true;
      return { ...it, status: 'waiting', detail: it.detail || 'Đang chờ hoàn tất…', updatedAt: new Date(nowMs).toISOString() };
    }
    return it;
  });
  if (mutated) {
    try { writeRaw(items); } catch { /* bỏ qua */ }
  }
  const rank = (s) => (s === 'running' ? 0 : s === 'waiting' ? 1 : s === 'error' ? 2 : 3);
  return items.sort((a, b) => rank(a.status) - rank(b.status) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

/** Tạo mới hoặc cập nhật một tác vụ theo id. */
export function upsertActivity(patch) {
  const list = readRaw();
  const now = new Date().toISOString();
  const id = patch.id || `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const idx = list.findIndex((x) => x.id === id);
  const next = idx >= 0
    ? { ...list[idx], ...patch, id, updatedAt: now }
    : {
      id,
      kind: patch.kind || 'import',
      status: patch.status || 'running',
      title: patch.title || 'Tác vụ',
      detail: patch.detail || '',
      projectId: patch.projectId || null,
      sourceApp: patch.sourceApp || null,
      startedAt: now,
      updatedAt: now,
    };
  if (idx >= 0) list[idx] = next;
  else list.unshift(next);

  // Giữ gọn danh sách: luôn giữ mọi tác vụ đang active ('running'/'waiting'), cắt bớt tác vụ cũ đã xong
  const active = list.filter((x) => x.status === 'running' || x.status === 'waiting');
  const rest = list.filter((x) => x.status !== 'running' && x.status !== 'waiting').slice(0, Math.max(4, MAX_ITEMS - active.length));
  writeRaw([...active, ...rest]);
  return next;
}

/**
 * Đánh dấu hoàn tất tác vụ Nhập từ AI (kể cả khi được gọi từ tiến trình MCP bên ngoài):
 * tìm tác vụ 'import' đang chạy/chờ khớp dự án đích (hoặc tác vụ tạo mới đang chờ gần nhất) để cập nhật thành 'done'.
 */
export function completeImportActivity({ projectId, projectName, agent = 'AI', filesCount = 0, kind = 'import' }) {
  const list = readRaw();
  const now = new Date().toISOString();
  const detail = kind === 'clone'
    ? 'Đã nhân bản dự án thành công'
    : filesCount > 0
      ? `Hoàn tất · đã ghép ${filesCount} file vào thư mục chính`
      : `Đã nhập từ ${agent}`;
  const title = kind === 'clone' ? `Nhân bản "${projectName}"` : `Nhập "${projectName}"`;

  const matchIdx = kind === 'import'
    ? list.findIndex((x) => x.kind === 'import' && (x.status === 'running' || x.status === 'waiting') && (x.projectId === projectId || !x.projectId))
    : -1;

  if (matchIdx >= 0) {
    list[matchIdx] = {
      ...list[matchIdx],
      status: 'done',
      projectId,
      title,
      detail,
      updatedAt: now,
    };
    writeRaw(list);
    return list[matchIdx];
  }
  return upsertActivity({
    kind,
    status: 'done',
    projectId,
    title,
    detail,
  });
}

export function removeActivity(id) {
  const list = readRaw().filter((x) => x.id !== id);
  writeRaw(list);
  return true;
}

export function clearFinishedActivities() {
  const list = readRaw().filter((x) => x.status === 'running' || x.status === 'waiting');
  writeRaw(list);
  return true;
}
