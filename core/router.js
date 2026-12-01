// Bộ định tuyến tin nhắn — KHÔNG dùng AI (0 token), chỉ dùng luật:
// - Tin nhắn liên quan tới luồng đang chạy → xếp hàng, gửi ngay khi lượt hiện tại xong (gộp nhiều tin thành một lượt để tiết kiệm token).
// - Tin nhắn không liên quan → mở luồng mới chạy song song (chế độ Nhanh) hoặc dùng lại luồng đang rảnh (chế độ Tiết kiệm).
// - Tin nhắn gồm nhiều việc độc lập (danh sách 1. 2. 3. / gạch đầu dòng) → tách thành nhiều luồng song song.
import { loadConfig, saveConfig, slugify } from './store.js';

export const DEFAULT_ROUTING = { mode: 'fast', maxParallel: 4, autoSplit: true };

export function routingSettings() {
  return { ...DEFAULT_ROUTING, ...(loadConfig().routing || {}) };
}

export function setRoutingSettings(patch) {
  const cfg = loadConfig();
  const cur = { ...DEFAULT_ROUTING, ...(cfg.routing || {}) };
  if (patch.mode !== undefined) cur.mode = patch.mode === 'save' ? 'save' : 'fast';
  if (patch.maxParallel !== undefined) cur.maxParallel = Math.max(1, Math.min(12, Number(patch.maxParallel) || 4));
  if (patch.autoSplit !== undefined) cur.autoSplit = !!patch.autoSplit;
  cfg.routing = cur;
  saveConfig(cfg);
  return cur;
}

// Từ không mang nghĩa (bỏ khi so khớp), dạng không dấu.
const STOP = new Set(('va voi cho cua la thi ma de nay kia do no cai cac nhung mot hai ba duoc dang da se roi nhe nha a oi ban minh toi em anh chi ho giup lam hay hoac neu khi o tai trong ngoai len xuong ra vao tu den bang theo ve nua them lai di vay sao nao gi the nhu rat qua cung con chua co khong phai can muon hay viet tao xem').split(' '));

export function keywords(text) {
  return new Set(slugify(String(text || '')).split('-').filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)));
}

// Dấu hiệu tin nhắn nối tiếp việc đang làm (sửa, thêm, dừng, "cái đó"…).
const FOLLOW_UP = /^(sua|them|bot|doi|dung|huy|khoan|thoi|tiep|tiep tuc|ok|duoc|dong y|khong|chua|lam lai|viet lai|ngan hon|dai hon|nhanh len|cham lai|nhung|con|va|them nua|luu y|chu y|nho la|quen|xin loi|a nhan tien)\b/;
const REF = /\b(no|cai do|cai nay|phan do|phan nay|file do|ban do|ket qua do|o tren|vua roi|vua nay|luc nay|cau tren|doan tren)\b/;
// Dấu hiệu việc mới, độc lập.
const NEW_TASK = /\b(viec khac|viec moi|ngoai ra|tien the|dong thoi|song song|them mot viec|lam them|mot viec nua|nhan tien|rieng ra|tach ra|du an khac)\b/;

/** Mức liên quan (0..1) giữa tin nhắn mới và một luồng (tiêu đề + vài tin nhắn gần nhất của bạn). */
export function relatedness(text, thread, recentUserTexts = []) {
  const s = slugify(text).replace(/-/g, ' ');
  if (NEW_TASK.test(s)) return 0;
  if (FOLLOW_UP.test(s) || REF.test(s)) return 1;
  const a = keywords(text);
  if (!a.size) return 0.6; // tin rất ngắn ("ok", "tiếp") coi như nối tiếp
  const b = keywords([thread.title, ...recentUserTexts].join(' '));
  let hit = 0;
  for (const w of a) if (b.has(w)) hit++;
  return hit / Math.min(a.size, 6);
}

/** Đoán năng lực cần cho một yêu cầu (để chọn công cụ cho luồng mới). */
export function guessCapability(text) {
  const s = slugify(text).replace(/-/g, ' ');
  if (/\b(ve anh|tao anh|hinh anh|anh nen|logo|thumbnail|poster|banner|minh hoa|illustration|image|icon|avatar)\b/.test(s)) return 'image';
  if (/\b(tao video|dung video|clip|video ngan|animation|hoat hinh|render video)\b/.test(s)) return 'video';
  if (/\b(giong doc|long tieng|voice|tts|am thanh|nhac nen|podcast)\b/.test(s)) return 'voice';
  if (/\b(code|lap trinh|bug|loi|sua loi|ham|function|api|script|test|build|deploy|commit|git|npm|python|javascript|html|css)\b/.test(s)) return 'code';
  if (/\b(tim hieu|nghien cuu|research|tra cuu|so sanh|thong tin ve)\b/.test(s)) return 'research';
  return 'write';
}

/** Tách tin nhắn thành nhiều việc độc lập nếu là danh sách rõ ràng (≥2 mục, mỗi mục đủ dài). */
export function splitTasks(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const items = [];
  let head = [];
  for (const l of lines) {
    const m = l.match(/^(?:\d+[.)]|[-*•]|\[\s?\])\s+(.+)$/);
    if (m) items.push(m[1]);
    else if (!items.length) head.push(l);
    else items[items.length - 1] += ` ${l}`;
  }
  if (items.length < 2 || items.some((x) => x.split(/\s+/).length < 3)) return null;
  const ctx = head.join(' ');
  return items.map((x) => ({ title: x.slice(0, 60), text: ctx ? `${ctx}\n\nViệc của luồng này: ${x}` : x }));
}

/** Tiêu đề ngắn cho luồng mới từ nội dung tin nhắn. */
export function titleFrom(text) {
  const first = String(text || '').split('\n').find((l) => l.trim()) || 'Luồng mới';
  return first.replace(/^(?:\d+[.)]|[-*•])\s+/, '').trim().slice(0, 60);
}

/**
 * Quyết định gửi tin nhắn vào đâu.
 * threads: [{ id, title, status, busy, mode, recent: [text…] }]; current: luồng bạn đang mở (nếu có).
 * Trả về { action: 'send'|'queue'|'new'|'split', threadId?, items?, reason }.
 */
export function routeMessage(text, { threads = [], current = null, settings = routingSettings() } = {}) {
  if (settings.autoSplit && !current) {
    const items = splitTasks(text);
    if (items) return { action: 'split', items, reason: `Tách ${items.length} việc độc lập thành ${items.length} luồng chạy song song` };
  }
  if (current) {
    const t = threads.find((x) => x.id === current);
    if (t && !t.busy) return { action: 'send', threadId: t.id, reason: 'Gửi vào luồng đang mở' };
    if (t) {
      const r = relatedness(text, t, t.recent || []);
      if (r >= 0.34) return { action: 'queue', threadId: t.id, reason: 'Liên quan tới việc đang làm: xếp hàng, gửi ngay khi lượt hiện tại xong' };
      if (settings.mode === 'save') {
        const idle = threads.find((x) => !x.busy && x.mode === 'cli' && x.id !== t.id);
        if (idle) return { action: 'send', threadId: idle.id, reason: `Không liên quan; dùng lại luồng đang rảnh "${idle.title}" để tiết kiệm token` };
      }
      return { action: 'new', reason: 'Không liên quan tới việc đang làm: mở luồng mới chạy song song' };
    }
  }
  // Tin nhắn chung cho dự án: tìm luồng liên quan nhất.
  let best = null;
  for (const t of threads) {
    const r = relatedness(text, t, t.recent || []);
    if (!best || r > best.r) best = { t, r };
  }
  if (best && best.r >= 0.5) {
    return best.t.busy
      ? { action: 'queue', threadId: best.t.id, reason: `Liên quan tới luồng "${best.t.title}" đang chạy: xếp hàng` }
      : { action: 'send', threadId: best.t.id, reason: `Liên quan tới luồng "${best.t.title}"` };
  }
  if (settings.mode === 'save') {
    const idle = threads.find((x) => !x.busy && x.mode === 'cli');
    if (idle) return { action: 'send', threadId: idle.id, reason: `Dùng lại luồng đang rảnh "${idle.title}" để tiết kiệm token` };
  }
  return { action: 'new', reason: 'Việc mới: mở luồng mới' };
}

/** Gộp các tin nhắn xếp hàng thành MỘT lượt (một lần gửi = ít token hơn nhiều lượt). */
export function mergeQueued(queue) {
  if (!queue?.length) return '';
  if (queue.length === 1) return `[Tin nhắn bạn gửi thêm trong lúc AI đang làm]\n${queue[0].text}`;
  return ['[Các tin nhắn bạn gửi thêm trong lúc AI đang làm — xử lý tất cả]', ...queue.map((q, i) => `${i + 1}. ${q.text}`)].join('\n');
}
