// Mốc kiểm tra (checkpoint) thư mục dự án trước mỗi lượt AI làm việc — học từ Claude Code /rewind, Conductor, Claudia.
// - Thư mục là kho git: chụp toàn bộ trạng thái (kể cả file chưa commit/chưa theo dõi) bằng chỉ mục tạm,
//   lưu vào refs/nuaxospt/… — KHÔNG đụng nhánh, chỉ mục hay file đang làm của bạn.
// - Thư mục thường: ghi danh sách file (đường dẫn, cỡ, thời gian sửa) để biết AI đã đổi những gì.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { projectDir } from './paths.js';

const SKIP = new Set(['node_modules', '.git', '.nuaxospt', 'dist', 'out', '.next', '.cache', '__pycache__', '.venv', 'venv', '.DS_Store']);
const cpDir = (projectId) => path.join(projectDir(projectId), 'checkpoints');

function git(cwd, args, env = {}) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env } }, (err, out, errOut) =>
      resolve({ ok: !err, out: String(out || ''), err: String(errOut || err?.message || '') }));
  });
}

async function isRepo(folder) {
  const r = await git(folder, ['rev-parse', '--show-toplevel']);
  return r.ok ? r.out.trim() : null;
}

/** Cây git của trạng thái hiện tại (gồm file chưa theo dõi, tôn trọng .gitignore) mà không đụng chỉ mục thật. */
async function snapshotTree(top) {
  const idx = path.join(os.tmpdir(), `nx-idx-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const realIdx = (await git(top, ['rev-parse', '--git-path', 'index'])).out.trim();
  const realPath = path.isAbsolute(realIdx) ? realIdx : path.join(top, realIdx);
  try {
    if (fs.existsSync(realPath)) fs.copyFileSync(realPath, idx);
    const env = { GIT_INDEX_FILE: idx };
    const add = await git(top, ['add', '-A'], env);
    if (!add.ok) throw new Error(add.err);
    const tree = await git(top, ['write-tree'], env);
    if (!tree.ok) throw new Error(tree.err);
    return tree.out.trim();
  } finally {
    fs.rmSync(idx, { force: true });
  }
}

function scanFiles(root, max = 20000) {
  const out = {};
  let n = 0;
  const walk = (dir) => {
    let es;
    try {
      es = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) {
      if (SKIP.has(e.name) || n > max) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        try {
          const s = fs.statSync(full);
          out[path.relative(root, full)] = [s.size, Math.round(s.mtimeMs)];
          n++;
        } catch { /* bỏ qua */ }
      }
    }
  };
  walk(root);
  return out;
}

/** Chụp mốc cho một thư mục. Trả về id mốc (hoặc null nếu thư mục không tồn tại). */
export async function takeCheckpoint(projectId, folder, label = '') {
  if (!folder || !fs.existsSync(folder)) return null;
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const top = await isRepo(folder);
  let cp;
  if (top) {
    const tree = await snapshotTree(top);
    const head = (await git(top, ['rev-parse', '--verify', '-q', 'HEAD'])).out.trim();
    const c = await git(top, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', `NuaXospt mốc ${label}`.trim()], { GIT_AUTHOR_NAME: 'NuaXospt', GIT_AUTHOR_EMAIL: 'nuaxospt@localhost', GIT_COMMITTER_NAME: 'NuaXospt', GIT_COMMITTER_EMAIL: 'nuaxospt@localhost' });
    if (!c.ok) throw new Error(c.err);
    const commit = c.out.trim();
    await git(top, ['update-ref', `refs/nuaxospt/${projectId}/${id}`, commit]);
    // Đường dẫn thật (macOS: /var → /private/var) để so khớp với thư mục gốc git.
    cp = { id, type: 'git', folder: fs.realpathSync(folder), top: fs.realpathSync(top), commit, tree, at: new Date().toISOString(), label };
  } else {
    cp = { id, type: 'scan', folder: path.resolve(folder), files: scanFiles(folder), at: new Date().toISOString(), label };
  }
  fs.mkdirSync(cpDir(projectId), { recursive: true });
  fs.writeFileSync(path.join(cpDir(projectId), `${id}.json`), JSON.stringify(cp));
  return id;
}

export function getCheckpoint(projectId, id) {
  if (!/^[a-z0-9]+$/.test(String(id))) throw new Error('Mã mốc không hợp lệ');
  return JSON.parse(fs.readFileSync(path.join(cpDir(projectId), `${id}.json`), 'utf8'));
}

/** Những file đã đổi kể từ mốc: [{ status: 'A'|'M'|'D', path }] (đường dẫn tương đối theo thư mục). */
export async function changesSince(projectId, id) {
  const cp = getCheckpoint(projectId, id);
  if (!fs.existsSync(cp.folder)) return [];
  if (cp.type === 'git') {
    const now = await snapshotTree(cp.top);
    if (now === cp.tree) return [];
    const r = await git(cp.top, ['diff', '--name-status', '--no-renames', cp.tree, now]);
    const rel = path.relative(cp.top, cp.folder);
    return r.out.split('\n').filter(Boolean).map((l) => {
      const [status, ...p] = l.split('\t');
      return { status: status[0], path: p.join('\t') };
    }).filter((c) => !rel || c.path.startsWith(rel + '/')).map((c) => ({ ...c, path: rel ? c.path.slice(rel.length + 1) : c.path }));
  }
  const before = cp.files;
  const after = scanFiles(cp.folder);
  const out = [];
  for (const [f, v] of Object.entries(after)) {
    if (!before[f]) out.push({ status: 'A', path: f });
    else if (before[f][0] !== v[0] || before[f][1] !== v[1]) out.push({ status: 'M', path: f });
  }
  for (const f of Object.keys(before)) if (!after[f]) out.push({ status: 'D', path: f });
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Nội dung thay đổi của một file (dạng diff), chỉ với thư mục git. */
export async function fileDiff(projectId, id, rel) {
  const cp = getCheckpoint(projectId, id);
  if (cp.type !== 'git') return null;
  const full = path.resolve(cp.folder, rel);
  if (!full.startsWith(cp.folder + path.sep)) throw new Error('Đường dẫn nằm ngoài thư mục');
  const now = await snapshotTree(cp.top);
  const r = await git(cp.top, ['diff', cp.tree, now, '--', path.relative(cp.top, full)]);
  return r.out.slice(0, 200_000);
}

/**
 * Hoàn tác: đưa các file đã sửa/xoá về như lúc chụp mốc. File MỚI tạo sau mốc không bị xoá ở đây —
 * trả về danh sách để tiến trình chính chuyển vào Thùng rác (sau khi bạn xác nhận).
 * Chỉ hỗ trợ thư mục git.
 */
export async function revertToCheckpoint(projectId, id) {
  const cp = getCheckpoint(projectId, id);
  if (cp.type !== 'git') throw new Error('Chỉ hoàn tác được với thư mục là kho git. Thư mục này chỉ xem được danh sách file đã đổi.');
  const changes = await changesSince(projectId, id);
  const restore = changes.filter((c) => c.status !== 'A').map((c) => c.path);
  const rel = path.relative(cp.top, cp.folder);
  for (let i = 0; i < restore.length; i += 200) {
    const batch = restore.slice(i, i + 200).map((p) => (rel ? `${rel}/${p}` : p));
    const r = await git(cp.top, ['checkout', cp.commit, '--', ...batch]);
    if (!r.ok) throw new Error(r.err.trim().split('\n').pop());
    // checkout cũng ghi vào chỉ mục thật: trả chỉ mục của các file đó về như HEAD để không làm lẫn phần đã "stage" của bạn.
    await git(cp.top, ['reset', '-q', '--', ...batch]);
  }
  return { restored: restore, added: changes.filter((c) => c.status === 'A').map((c) => path.join(cp.folder, c.path)) };
}
