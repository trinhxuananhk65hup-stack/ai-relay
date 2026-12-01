// Quét thư mục làm việc của dự án: số file, dung lượng, loại file, file mới sửa, thông tin git.
// CHỈ ĐỌC: không tạo, sửa hay xoá bất kỳ thứ gì trong thư mục của người dùng.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SKIP = new Set(['node_modules', '.git', '.nuaxospt', 'dist', 'out', 'build-cache', '.next', '.cache', '__pycache__', '.venv', 'venv', '.Trash', '.DS_Store']);
const TYPES = {
  code: ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'cpp', 'h', 'cs', 'php', 'sh', 'command', 'html', 'css', 'scss', 'json', 'yml', 'yaml', 'toml', 'sql'],
  video: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'prproj', 'fcpxml', 'drp', 'aep'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'psd', 'ai', 'icns', 'tif', 'tiff'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'aiff'],
  doc: ['md', 'txt', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'key', 'pages', 'srt', 'vtt'],
};
export const TYPE_LABELS = { code: 'Mã nguồn', video: 'Video', image: 'Ảnh', audio: 'Âm thanh', doc: 'Tài liệu', other: 'Khác' };
const EXT = Object.fromEntries(Object.entries(TYPES).flatMap(([t, exts]) => exts.map((e) => [e, t])));

export function fileType(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  return EXT[ext] || 'other';
}

/**
 * Quét một thư mục (giới hạn số mục để không treo máy với thư mục rất lớn).
 * Trả về: exists, files, dirs, bytes, byType {loại: {files, bytes}}, recent [{path, mtime, size, type}], top [{name, dir}], truncated.
 */
export function scanFolder(root, { maxEntries = 20000, recent = 15, maxDepth = 8 } = {}) {
  const res = { path: root, exists: false, files: 0, dirs: 0, bytes: 0, byType: {}, recent: [], top: [], truncated: false };
  let st;
  try {
    st = fs.statSync(root);
  } catch {
    return res;
  }
  if (!st.isDirectory()) return res;
  res.exists = true;
  const recentList = [];
  let seen = 0;
  const walk = (dir, depth) => {
    if (res.truncated) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (++seen > maxEntries) {
        res.truncated = true;
        return;
      }
      if (SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (depth === 0) res.top.push({ name: e.name, dir: e.isDirectory() });
      if (e.isDirectory()) {
        res.dirs++;
        if (depth < maxDepth) walk(full, depth + 1);
      } else if (e.isFile()) {
        let s;
        try {
          s = fs.statSync(full);
        } catch {
          continue;
        }
        const type = fileType(e.name);
        res.files++;
        res.bytes += s.size;
        const bt = (res.byType[type] ||= { files: 0, bytes: 0 });
        bt.files++;
        bt.bytes += s.size;
        recentList.push({ path: path.relative(root, full), mtime: s.mtimeMs, size: s.size, type });
        if (recentList.length > recent * 4) {
          recentList.sort((a, b) => b.mtime - a.mtime);
          recentList.length = recent;
        }
      }
    }
  };
  walk(root, 0);
  recentList.sort((a, b) => b.mtime - a.mtime);
  res.recent = recentList.slice(0, recent).map((r) => ({ ...r, mtime: new Date(r.mtime).toISOString() }));
  res.top.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  return res;
}

/** Thông tin git (nếu thư mục là kho git): nhánh, số file thay đổi chưa commit, commit gần nhất. */
export function gitInfo(root) {
  const run = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    if (run(['rev-parse', '--is-inside-work-tree']) !== 'true') return null;
  } catch {
    return null;
  }
  const info = { branch: null, changes: 0, lastCommit: null };
  try { info.branch = run(['rev-parse', '--abbrev-ref', 'HEAD']); } catch { /* bỏ qua */ }
  try { info.changes = run(['status', '--porcelain']).split('\n').filter(Boolean).length; } catch { /* bỏ qua */ }
  try {
    const [hash, date, ...subject] = run(['log', '-1', '--format=%h%x09%cI%x09%s']).split('\t');
    if (hash) info.lastCommit = { hash, date, subject: subject.join('\t') };
  } catch { /* chưa có commit */ }
  return info;
}

/** Tổng hợp mọi thư mục của dự án. */
export function projectFolderReport(project, opts = {}) {
  return (project.folders || []).map((f) => ({ ...f, scan: scanFolder(f.path, opts), git: gitInfo(f.path) }));
}
