// Công việc của dự án: lưu dạng checklist trong TASKS.md (người và AI cùng đọc/sửa được).
//   # Công việc
//   ## Mốc: Tên mốc
//   - [ ] Việc chưa xong
//   - [x] Việc đã xong
// Việc được đánh số 1, 2, 3… theo thứ tự xuất hiện trong file.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from './paths.js';
import { requireProject, appendLog } from './store.js';

const NO_MILESTONE = 'Chung';
export const tasksPath = (id) => path.join(projectDir(id), 'TASKS.md');

export function parseTasks(text) {
  const milestones = [];
  let cur = null;
  let n = 0;
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^##\s+(?:Mốc:\s*)?(.+?)\s*$/);
    if (m) {
      cur = { title: m[1], tasks: [] };
      milestones.push(cur);
      continue;
    }
    const t = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*?)\s*$/);
    if (t) {
      if (!cur) {
        cur = { title: NO_MILESTONE, tasks: [] };
        milestones.push(cur);
      }
      cur.tasks.push({ n: ++n, text: t[2], done: t[1].toLowerCase() === 'x' });
    }
  }
  const all = milestones.flatMap((x) => x.tasks);
  const done = all.filter((t) => t.done).length;
  for (const ms of milestones) {
    const d = ms.tasks.filter((t) => t.done).length;
    ms.done = d;
    ms.total = ms.tasks.length;
    ms.percent = ms.total ? Math.round((d / ms.total) * 100) : 0;
  }
  return { milestones, total: all.length, done, percent: all.length ? Math.round((done / all.length) * 100) : 0 };
}

export function renderTasks(data) {
  const lines = ['# Công việc', ''];
  for (const ms of data.milestones) {
    if (!ms.tasks.length && ms.title === NO_MILESTONE) continue;
    lines.push(`## Mốc: ${ms.title}`, '');
    for (const t of ms.tasks) lines.push(`- [${t.done ? 'x' : ' '}] ${t.text}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function listTasks(projectId) {
  const p = requireProject(projectId);
  let text = '';
  try {
    text = fs.readFileSync(tasksPath(p.id), 'utf8');
  } catch { /* chưa có file */ }
  return parseTasks(text);
}

let taskSyncHook = null;
export function setTaskSyncHook(fn) {
  taskSyncHook = fn;
}

function save(projectId, data) {
  fs.writeFileSync(tasksPath(projectId), renderTasks(data));
  if (taskSyncHook) {
    try { taskSyncHook(projectId); } catch { /* bỏ qua */ }
  }
  return parseTasks(renderTasks(data));
}

function findTask(data, n) {
  for (const ms of data.milestones) {
    const t = ms.tasks.find((x) => x.n === Number(n));
    if (t) return { ms, t };
  }
  throw new Error(`Không có việc số ${n}`);
}

export function addTask(projectId, text, { milestone = null } = {}, agent = 'NuaXospt') {
  const p = requireProject(projectId);
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('Cần nội dung công việc');
  const data = listTasks(p.id);
  const title = String(milestone || '').trim() || data.milestones.at(-1)?.title || NO_MILESTONE;
  let ms = data.milestones.find((x) => x.title.toLowerCase() === title.toLowerCase());
  if (!ms) {
    ms = { title, tasks: [] };
    data.milestones.push(ms);
  }
  ms.tasks.push({ text: clean, done: false });
  appendLog(p.id, `Thêm việc: ${clean}`, agent);
  return save(p.id, data);
}

export function setTaskDone(projectId, n, done = true, agent = 'NuaXospt') {
  const p = requireProject(projectId);
  const data = listTasks(p.id);
  const { t } = findTask(data, n);
  t.done = !!done;
  appendLog(p.id, `${done ? 'Xong' : 'Mở lại'} việc: ${t.text}`, agent);
  return save(p.id, data);
}

export function editTask(projectId, n, text) {
  const p = requireProject(projectId);
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('Cần nội dung công việc');
  const data = listTasks(p.id);
  findTask(data, n).t.text = clean;
  return save(p.id, data);
}

export function removeTask(projectId, n) {
  const p = requireProject(projectId);
  const data = listTasks(p.id);
  const { ms, t } = findTask(data, n);
  ms.tasks = ms.tasks.filter((x) => x !== t);
  return save(p.id, data);
}

export function addMilestone(projectId, title) {
  const p = requireProject(projectId);
  const clean = String(title || '').trim();
  if (!clean) throw new Error('Cần tên mốc');
  const data = listTasks(p.id);
  if (!data.milestones.some((x) => x.title.toLowerCase() === clean.toLowerCase())) data.milestones.push({ title: clean, tasks: [] });
  // Mốc rỗng vẫn được giữ trong file để thêm việc sau.
  return save(p.id, data);
}

/** Văn bản ngắn cho AI: tiến độ + các việc chưa xong. */
export function tasksSummary(projectId, { maxOpen = 15 } = {}) {
  const d = listTasks(projectId);
  if (!d.total) return '';
  const open = d.milestones.flatMap((ms) => ms.tasks.filter((t) => !t.done).map((t) => `- [ ] #${t.n} ${t.text} (${ms.title})`));
  return [`Tiến độ: ${d.done}/${d.total} việc (${d.percent}%)`, ...open.slice(0, maxOpen), open.length > maxOpen ? `… và ${open.length - maxOpen} việc khác` : ''].filter(Boolean).join('\n');
}

/** Việc tiếp theo nên làm: việc chưa xong đầu tiên theo thứ tự mốc (như "task-master next"). */
export function nextTask(projectId) {
  const d = listTasks(projectId);
  for (const ms of d.milestones) {
    const t = ms.tasks.find((x) => !x.done);
    if (t) return { ...t, milestone: ms.title, progress: `${d.done}/${d.total}` };
  }
  return null;
}

const STOP_WORDS = new Set([
  'cac', 'cua', 'vao', 'cho', 'khi', 'sau', 'mot', 'nhung', 'trong', 'tren', 'theo', 'voi',
  'con', 'duoc', 'nay', 'nua', 'can', 'phai', 'the', 'and', 'for', 'with', 'from', 'into',
]);

function normTaskStr(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();
}

function sigTokens(s) {
  return normTaskStr(s)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * So khớp ngữ nghĩa 0-token giữa một công việc trong TASKS.md và một dòng trong mục "Đã xong" / "Bước tiếp theo":
 * - Khớp theo mã PR / Issue (#140, #141, #142…) nếu trùng >= 50% (tối thiểu 2 mã) hoặc trùng mã duy nhất kèm từ khoá.
 * - Khớp theo tập từ khoá đặc trưng (>= 60% từ khoá của việc xuất hiện trong dòng đối chiếu).
 */
export function taskMatchesLine(taskText, lineText) {
  const a = normTaskStr(taskText);
  const b = normTaskStr(lineText);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 14 && (b.includes(a) || (b.length >= 14 && a.includes(b)))) return true;

  const refsA = [...new Set(a.match(/#\d+\b/g) || [])];
  const refsB = new Set(b.match(/#\d+\b/g) || []);
  if (refsA.length >= 2) {
    const hitRefs = refsA.filter((r) => refsB.has(r)).length;
    if (hitRefs >= 2 && hitRefs / refsA.length >= 0.5) return true;
  }

  const tokA = [...new Set(sigTokens(taskText))];
  const tokB = new Set(sigTokens(lineText));
  if (tokA.length >= 3) {
    const hits = tokA.filter((w) => tokB.has(w)).length;
    if (hits / tokA.length >= 0.6) return true;
  }
  return false;
}

/**
 * Tự động đối chiếu & cập nhật tiến độ TASKS.md mỗi khi nhận bản bàn giao / nhập từ AI / đồng bộ thư mục:
 * 1. Việc nào đang chưa xong (`!t.done`) mà đã xuất hiện trong `done[]` (và không còn nằm trong `nextSteps[]`) -> tự động tick `[x]`!
 * 2. Nếu `addNewNext = true`: bước nào trong `nextSteps[]` chưa từng có trong TASKS.md -> tự động thêm mới vào mốc "Tiếp theo".
 */
export function reconcileTasks(projectId, { done = [], nextSteps = [], addNewNext = true, milestone = 'Tiếp theo' } = {}, agent = 'AI') {
  const p = requireProject(projectId);
  const cleanDone = (done || []).map((x) => String(x || '').trim()).filter(Boolean);
  const cleanNext = (nextSteps || []).map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!cleanDone.length && !cleanNext.length) return listTasks(p.id);

  const data = listTasks(p.id);
  let completedCount = 0;
  let addedCount = 0;

  if (cleanDone.length) {
    for (const ms of data.milestones) {
      for (const t of ms.tasks) {
        if (t.done) continue;
        const stillInNext = cleanNext.some((ns) => taskMatchesLine(t.text, ns));
        if (stillInNext) continue;
        const matchedDone = cleanDone.some((dn) => taskMatchesLine(t.text, dn));
        if (matchedDone) {
          t.done = true;
          completedCount++;
          appendLog(p.id, `Tự động đánh dấu xong việc: ${t.text}`, agent);
        }
      }
    }
  }

  if (addNewNext && cleanNext.length) {
    const allTasks = data.milestones.flatMap((ms) => ms.tasks);
    let targetMs = data.milestones.find((x) => x.title.toLowerCase() === milestone.toLowerCase());
    for (const step of cleanNext.slice(0, 20)) {
      if (allTasks.some((t) => taskMatchesLine(t.text, step) || taskMatchesLine(step, t.text))) continue;
      if (!targetMs) {
        targetMs = { title: milestone, tasks: [] };
        data.milestones.push(targetMs);
      }
      const newTask = { text: step, done: false };
      targetMs.tasks.push(newTask);
      allTasks.push(newTask);
      addedCount++;
      appendLog(p.id, `Thêm việc: ${step}`, agent);
    }
  }

  if (completedCount || addedCount) {
    return save(p.id, data);
  }
  return data;
}

function sectionBullets(md, heading) {
  const m = String(md || '').match(new RegExp(`^##\\s+${heading}[^\\n]*\\n([\\s\\S]*?)(?=\\n##\\s+|$(?![\\s\\S]))`, 'im'));
  if (!m) return [];
  return m[1]
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((l) => l && !/^\(.*\)$/.test(l));
}

/** Đọc mục "## Đã xong" và "## Bước tiếp theo" trong văn bản STATE.md / bàn giao để tự động tick tiến độ TASKS.md. */
export function reconcileTasksFromStateMarkdown(projectId, markdown, { addNewNext = false } = {}, agent = 'AI') {
  const done = sectionBullets(markdown, 'Đã xong');
  const nextSteps = sectionBullets(markdown, 'Bước tiếp theo');
  return reconcileTasks(projectId, { done, nextSteps, addNewNext }, agent);
}
