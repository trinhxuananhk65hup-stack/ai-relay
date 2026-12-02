// Nhập dữ liệu & rút trích TỐI ĐA file liên quan từ bất kỳ nguồn AI nào (online hoặc desktop, MCP hoặc dán tay,
// kèm gom file ảnh/video/kịch bản/code và tự bung gói .zip vừa tải về ghép thẳng vào thư mục dự án mới).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { relayHome, userHome } from './paths.js';
import {
  createProject,
  getProject,
  listProjects,
  findProject,
  requireProject,
  updateProject,
  writeHandoff,
  writeHandoffText,
  linkProjects,
  projectPaths,
  saveProjectFile,
  appendLog,
  readProjectDocs,
} from './store.js';
import { HANDOFF_TEMPLATE } from './handoff.js';
import { addTask, listTasks, tasksPath, renderTasks } from './tasks.js';
import { listClaudeSessions, listCodexSessions, sessionToMarkdown } from './sessions.js';
import { gitInfo } from './folders.js';
import { syncToWorkdir } from './folder-sync.js';
import { completeImportActivity, listActivities, upsertActivity } from './activity.js';

export const defaultWorkspaceRoot = () => path.join(relayHome(), 'workspace');

/** Chuẩn hoá đường dẫn tương đối an toàn (chặn ../ và ký tự lạ). */
export function cleanRelPath(raw) {
  let s = String(raw || '').trim().replace(/\\/g, '/');
  s = s.replace(/^[`"'«»]+|[`"'«»:]+$/g, '').trim();
  s = s.replace(/^(?:\.\/|\/)+/, '');
  if (!s || s.length > 240) return null;
  const parts = s.split('/').filter(Boolean);
  if (!parts.length) return null;
  for (const seg of parts) {
    if (seg === '.' || seg === '..' || /[\0<>:"|?*]/.test(seg)) return null;
  }
  return parts.join('/');
}

const VALID_FILE_PATH_RE = /^(?:[\w.-]+\/)*(?:[\w.-]+\.[a-z0-9]{1,12}|\.[a-z0-9][\w.-]*)$/i;

const JUNK_DIRS = new Set([
  '.DS_Store', '__MACOSX', 'Thumbs.db', 'node_modules', '.git',
  'dist', 'build', 'out', '.next', '.cache', 'coverage', '__pycache__', '.venv', 'venv', 'tmp', 'temp',
]);
const JUNK_EXT_RE = /\.(?:log|tmp|temp|bak|old|orig|rej|swp|swo|crdownload|download|part|pid|seed)$/i;
const OBSOLETE_STEM_RE = /(?:^|[-_.])(?:old|bak|backup|draft|nhap|ban-nhap|loi|bi-loi|broken|failed|deprecated|obsolete|trash|temp|tmp)(?:[-_.]?\d*)?$/i;

/** Kiểm tra đường dẫn có phải file rác, file tạm, bản nháp cũ hoặc file thử nghiệm lỗi hay không. */
export function isJunkOrObsoletePath(relPath) {
  const clean = cleanRelPath(relPath);
  if (!clean) return true;
  const parts = clean.split('/');
  for (const seg of parts) {
    if (JUNK_DIRS.has(seg)) return true;
  }
  const base = parts[parts.length - 1];
  if (JUNK_EXT_RE.test(base)) return true;
  const ext = path.extname(base);
  const stem = path.basename(base, ext);
  if (OBSOLETE_STEM_RE.test(stem)) return true;
  return false;
}

/**
 * Nhận diện các hậu tố đánh số bản sửa đổi của cùng 1 file (VD: `tap-1 (1).md`, `tap-1 (2).md`, `tap-1_v1.md`, `tap-1-v10.md`)
 * mà KHÔNG làm gộp nhầm các tập khác nhau như `tap-1.md` và `tap-2.md`.
 * Trả về { canonicalPath, rev } (rev = 0 cho file gốc không hậu tố, > 0 cho bản sửa đổi).
 */
export function parseRevisionPath(relPath) {
  const clean = cleanRelPath(relPath);
  if (!clean) return null;
  const dir = path.posix.dirname(clean);
  const base = path.posix.basename(clean);
  const ext = path.posix.extname(base);
  const stem = base.slice(0, base.length - ext.length);

  // Kiểu trình duyệt tải trùng: "kich-ban (1).md", "kich-ban (2).md"
  let m = stem.match(/^(.+?)\s+\((\d+)\)$/);
  if (m) {
    const canonBase = `${m[1].trim()}${ext}`;
    return { canonicalPath: dir === '.' ? canonBase : `${dir}/${canonBase}`, rev: Number(m[2]) };
  }
  // Kiểu đánh version rõ ràng: "kich-ban_v1.md", "kich-ban-v10.md", "kich-ban_rev3.md", "kich-ban_ver2.md"
  m = stem.match(/^(.+?)[-_](?:v|ver|rev|lan|sua-lan)[-_]?(\d+)$/i);
  if (m) {
    const canonBase = `${m[1]}${ext}`;
    return { canonicalPath: dir === '.' ? canonBase : `${dir}/${canonBase}`, rev: Number(m[2]) };
  }
  // Kiểu hậu tố chốt cuối: "kich-ban_final.md", "kich-ban-chot.md" -> ưu tiên cao hơn các bản v1..v9
  m = stem.match(/^(.+?)[-_](?:final|chot|moi-nhat|latest)$/i);
  if (m) {
    const canonBase = `${m[1]}${ext}`;
    return { canonicalPath: dir === '.' ? canonBase : `${dir}/${canonBase}`, rev: 1_000_000 };
  }
  return { canonicalPath: clean, rev: 0 };
}

/**
 * Chắt lọc các file văn bản / code / kịch bản / prompt quan trọng và MỚI NHẤT từ nội dung AI.
 * - Nếu cùng một file xuất hiện nhiều lần trong cuộc trò chuyện (sửa 5–10 lần): luôn lấy BẢN CUỐI CÙNG (mới nhất).
 * - Nếu có các bản đánh số version (`_v1`, `_v2`, `(1)`, `(2)`, `_final`): gộp về 1 tên chuẩn và chỉ giữ bản mới nhất.
 * - Tự động bỏ qua các file nháp cũ, file rác, log, file đánh dấu lỗi (`_old`, `_draft`, `_loi`, `.bak`, `.log`…).
 */
export function extractFilesFromMarkdown(text) {
  const src = String(text || '');
  const explicitMap = new Map(); // canonicalPath -> { path, content, rev, order }
  let order = 0;

  const putCandidate = (map, rawPath, content) => {
    const rel = cleanRelPath(rawPath);
    if (!rel || isJunkOrObsoletePath(rel) || !content || !content.trim()) return;
    const { canonicalPath, rev } = parseRevisionPath(rel);
    const prev = map.get(canonicalPath);
    // Lấy bản có số rev cao hơn, hoặc nếu cùng rev (cùng tên file sửa nhiều lần theo thời gian chat) thì bản xuất hiện SAU thắng!
    if (!prev || rev >= prev.rev) {
      map.set(canonicalPath, { path: canonicalPath, content, rev, order: ++order });
    }
  };

  // 1) Khối chuẩn === FILE: path === ... === END FILE === (ưu tiên cao nhất)
  const markerRe = /^===\s*FILE:\s*([^\n=]+?)\s*===\r?\n([\s\S]*?)^===\s*(?:END FILE|HẾT FILE|END)[^\n]*===/gim;
  let m;
  while ((m = markerRe.exec(src)) !== null) {
    putCandidate(explicitMap, m[1], m[2].replace(/\r?\n$/, ''));
  }

  // 2) & 3) Khối fenced code ```...``` hoặc ````...```` (hỗ trợ cả file .md lồng ``` bên trong) có kèm đường dẫn file
  const fenceMap = new Map();
  const simpleFenceRe = /^(`{3,})([^\n`]*)\r?\n([\s\S]*?)^\1[ \t]*$/gm;
  while ((m = simpleFenceRe.exec(src)) !== null) {
    const info = String(m[2] || '').trim();
    const body = m[3];
    if (!body || !body.trim()) continue;

    let infoPath = null;
    const titleAttr = info.match(/(?:title|file|path)=["']([^"']+)["']/i);
    if (titleAttr) {
      infoPath = cleanRelPath(titleAttr[1]);
    } else {
      for (const tok of info.split(/[\s:]+/).filter(Boolean)) {
        const cand = cleanRelPath(tok);
        if (cand && VALID_FILE_PATH_RE.test(cand)) {
          infoPath = cand;
          break;
        }
      }
    }

    let abovePath = null;
    if (!infoPath) {
      const prevLine = (src.slice(0, m.index).trimEnd().split(/\r?\n/).pop() || '')
        .replace(/^(?:#{1,6}\s*)+/, '')
        .replace(/^(?:\*+\s*)?/, '')
        .replace(/^(?:[-•]|\d+[.):])\s*/, '')
        .replace(/^(?:File|Tệp|Đường dẫn|Path)\s*\d*\s*[:—–-]\s*/i, '')
        .replace(/\s*\([^)]*\)\s*:?\s*$/, '')
        .replace(/[*`:]+$/g, '')
        .replace(/^[*`]+/g, '')
        .trim();
      const cand = cleanRelPath(prevLine);
      if (cand && VALID_FILE_PATH_RE.test(cand)) abovePath = cand;
    }

    const picked = infoPath || abovePath;
    if (picked) {
      putCandidate(fenceMap, picked, body.replace(/\r?\n$/, ''));
    }
  }

  // Gộp: nếu đã có khối === FILE: ... === tường minh cho file đó thì ưu tiên, còn lại lấy bản chốt cuối từ khối code
  const merged = new Map(fenceMap);
  for (const [k, v] of explicitMap) merged.set(k, v);

  return [...merged.values()].map(({ path: relPath, content }) => ({ path: relPath, content }));
}

/** Đảm bảo dự án có thư mục làm việc trên máy để chứa file rút trích (tự tạo nếu cần). */
export function ensureProjectWorkdir(projectId, { preferredWorkdir = null, parentDir = null, autoCreate = false } = {}) {
  let p = requireProject(projectId);
  if (preferredWorkdir) {
    const abs = path.resolve(preferredWorkdir);
    fs.mkdirSync(abs, { recursive: true });
    if (p.workdir !== abs) p = updateProject(p.id, { workdir: abs });
    return p;
  }
  if (p.workdir) {
    fs.mkdirSync(p.workdir, { recursive: true });
    return p;
  }
  if (!autoCreate) return p;
  const base = parentDir ? path.resolve(parentDir) : defaultWorkspaceRoot();
  const target = path.join(base, p.id);
  fs.mkdirSync(target, { recursive: true });
  p = updateProject(p.id, { workdir: target });
  return p;
}

function uniqueDestPath(destFile) {
  if (!fs.existsSync(destFile)) return destFile;
  const dir = path.dirname(destFile);
  const ext = path.extname(destFile);
  const stem = path.basename(destFile, ext);
  let i = 2;
  while (fs.existsSync(path.join(dir, `${stem}-${i}${ext}`))) i++;
  return path.join(dir, `${stem}-${i}${ext}`);
}

/** Ghi danh sách file văn bản/code/kịch bản rút trích được vào thư mục dự án (chắt lọc bản mới nhất, bỏ nháp/lỗi). */
export function writeExtractedFiles(projectId, files = [], { autoCreateWorkdir = true, parentDir = null } = {}) {
  const dedup = new Map();
  for (const f of files || []) {
    if (!f || typeof f !== 'object') continue;
    const rel = cleanRelPath(f.path);
    const content = typeof f.content === 'string' ? f.content : '';
    if (!rel || isJunkOrObsoletePath(rel) || !content.trim()) continue;
    const { canonicalPath, rev } = parseRevisionPath(rel);
    const prev = dedup.get(canonicalPath);
    if (!prev || rev >= prev.rev) {
      dedup.set(canonicalPath, { path: canonicalPath, content, rev });
    }
  }
  const valid = [...dedup.values()];
  if (!valid.length) return { written: [], workdir: getProject(projectId)?.workdir || null };

  const p = ensureProjectWorkdir(projectId, { autoCreate: autoCreateWorkdir, parentDir });
  const written = [];
  for (const item of valid) {
    if (p.workdir) {
      let target = path.resolve(p.workdir, item.path);
      if (!target.startsWith(path.resolve(p.workdir) + path.sep)) continue;
      if (fs.existsSync(target)) {
        try {
          const cur = fs.readFileSync(target, 'utf8');
          if (cur === item.content) {
            written.push(item.path);
            continue;
          }
          target = uniqueDestPath(path.resolve(p.workdir, 'tu-ai-online', item.path));
        } catch {
          target = uniqueDestPath(path.resolve(p.workdir, 'tu-ai-online', item.path));
        }
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, item.content.endsWith('\n') ? item.content : item.content + '\n', 'utf8');
      written.push(path.relative(p.workdir, target));
    }
    if (Buffer.byteLength(item.content, 'utf8') <= 200_000) {
      try { saveProjectFile(p.id, item.path, item.content); } catch { /* bỏ qua */ }
    }
  }
  syncToWorkdir(p.id);
  return { written, workdir: p.workdir };
}

/**
 * Lưu / nối thêm (append) hoặc chép trực tiếp (localPath) 1 file đơn lẻ vào dự án & Thư mục chính (workdir).
 * Cho phép AI chuyển không giới hạn số lượng file hoặc chia mảnh (append: true) với các file rất dài mà không bao giờ phải xuất file bắt người dùng tải tay.
 */
export function saveSingleProjectFile(projectId, { path: relPath, content = '', append = false, localPath = '', agent = 'AI' } = {}) {
  let p = requireProject(projectId);
  const rel = cleanRelPath(relPath);
  if (!rel) throw new Error('Đường dẫn file không hợp lệ');

  const existingDir = primaryFolderOf(p);
  if (existingDir && !p.workdir) p = updateProject(p.id, { workdir: existingDir });

  // Nếu truyền đường dẫn file có sẵn trên máy (ảnh, video, zip, hoặc file dài trong cowork/Downloads): chép thẳng 0 token
  if (localPath && fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    const workdir = p.workdir || ensureProjectWorkdir(p.id, { autoCreate: true }).workdir;
    let dest = path.resolve(workdir, rel);
    if (!dest.startsWith(path.resolve(workdir) + path.sep)) throw new Error('Đường dẫn nằm ngoài thư mục dự án');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(localPath, dest);
    if (fs.statSync(localPath).size <= 200_000) {
      try { saveProjectFile(p.id, rel, fs.readFileSync(localPath)); } catch { /* bỏ qua */ }
    }
    syncToWorkdir(p.id);
    try { completeImportActivity({ projectId: p.id, projectName: p.name, agent, filesCount: 1, kind: 'import' }); } catch { /* bỏ qua */ }
    return { savedPath: dest, workdir };
  }

  // Lưu vào kho nội bộ files/ của dự án (hỗ trợ append cho file dài chia nhiều mảnh)
  const internalTarget = path.resolve(projectPaths(p.id).files, rel);
  let fullContent = String(content ?? '');
  if (append && fs.existsSync(internalTarget)) {
    try { fullContent = fs.readFileSync(internalTarget, 'utf8') + fullContent; } catch { /* bỏ qua */ }
  }
  const savedInternal = saveProjectFile(p.id, rel, fullContent);

  // Đồng thời nếu dự án đã có Thư mục chính (workdir) trên máy thì ghi luôn vào Thư mục chính
  let savedWorkdir = null;
  if (p.workdir) {
    let target = path.resolve(p.workdir, rel);
    if (target.startsWith(path.resolve(p.workdir) + path.sep)) {
      if (!append && fs.existsSync(target)) {
        try {
          const cur = fs.readFileSync(target, 'utf8');
          if (cur !== fullContent) target = uniqueDestPath(path.resolve(p.workdir, 'tu-ai-online', rel));
        } catch {
          target = uniqueDestPath(path.resolve(p.workdir, 'tu-ai-online', rel));
        }
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (append && fs.existsSync(target)) fs.appendFileSync(target, String(content ?? ''), 'utf8');
      else fs.writeFileSync(target, fullContent, 'utf8');
      savedWorkdir = target;
      syncToWorkdir(p.id);
    }
  }
  try {
    upsertActivity({
      id: `savefile-${p.id}`,
      kind: 'import',
      status: 'done',
      projectId: p.id,
      title: `Nhận file → "${p.name}"`,
      detail: `Đã lưu tự động ${rel}${append ? ' (nối tiếp)' : ''}`,
    });
  } catch { /* bỏ qua */ }
  return { savedPath: savedWorkdir || savedInternal, internalPath: savedInternal, workdir: p.workdir || null };
}

function copyDirClean(srcDir, dstRoot, imported, relPrefix = '') {
  // Thu thập file cùng cấp để nếu có nhiều bản sửa đổi (v1, v2, (1), (2)) thì chỉ giữ bản mới nhất
  const fileCandidates = new Map();
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (JUNK_DIRS.has(e.name) || e.name.startsWith('.')) continue;
    const rel = relPrefix ? `${relPrefix}/${e.name}` : e.name;
    const sFull = path.join(srcDir, e.name);
    if (e.isDirectory()) {
      const dFull = path.join(dstRoot, e.name);
      fs.mkdirSync(dFull, { recursive: true });
      copyDirClean(sFull, dFull, imported, rel);
    } else if (e.isFile()) {
      if (isJunkOrObsoletePath(rel)) continue;
      const { canonicalPath, rev } = parseRevisionPath(e.name);
      const mtimeMs = fs.statSync(sFull).mtimeMs;
      const prev = fileCandidates.get(canonicalPath);
      if (!prev || rev > prev.rev || (rev === prev.rev && mtimeMs >= prev.mtimeMs)) {
        fileCandidates.set(canonicalPath, { src: sFull, canonicalName: canonicalPath, rev, mtimeMs });
      }
    }
  }
  for (const item of fileCandidates.values()) {
    const dFull = path.join(dstRoot, item.canonicalName);
    fs.mkdirSync(path.dirname(dFull), { recursive: true });
    const finalDest = uniqueDestPath(dFull);
    fs.copyFileSync(item.src, finalDest);
    imported.push(finalDest);
  }
}

/** Giải nén an toàn một file .zip (chặn zip-slip ../, lọc bỏ file rác/nháp, tự gỡ lớp thư mục bọc ngoài duy nhất). */
function extractZipSafe(zipFile, dstRoot, imported) {
  const listOut = execFileSync('/usr/bin/unzip', ['-Z1', zipFile], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  for (const line of listOut.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('/') || line.split('/').includes('..')) {
      throw new Error(`Chặn giải nén file zip không an toàn (${path.basename(zipFile)})`);
    }
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-unzip-'));
  try {
    execFileSync('/usr/bin/unzip', ['-q', zipFile, '-d', tmp], { timeout: 60_000 });
    const topEntries = fs.readdirSync(tmp, { withFileTypes: true }).filter((e) => !JUNK_DIRS.has(e.name) && !e.name.startsWith('.'));
    const sourceRoot = topEntries.length === 1 && topEntries[0].isDirectory()
      ? path.join(tmp, topEntries[0].name)
      : tmp;
    copyDirClean(sourceRoot, dstRoot, imported);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Ghép các file bên ngoài (ảnh, video, âm thanh, PDF, kịch bản, code, thư mục hoặc gói .zip tải từ AI online)
 * thẳng vào thư mục dự án trên máy — tự loại bỏ file rác/nháp và gộp các bản tải trùng `(1)`, `(2)`, `_v1`, `_v2` về bản mới nhất.
 */
export function ingestExternalFiles(projectId, sourcePaths = [], { autoCreateWorkdir = true, parentDir = null } = {}) {
  const cleanSources = (sourcePaths || []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!cleanSources.length) return { imported: [], workdir: getProject(projectId)?.workdir || null };

  const p = ensureProjectWorkdir(projectId, { autoCreate: autoCreateWorkdir, parentDir });
  const dstRoot = p.workdir;
  if (!dstRoot) throw new Error('Dự án chưa có thư mục đích để ghép file');

  const absImported = [];
  const looseFiles = new Map(); // canonicalBase -> { src, canonicalName, rev, mtimeMs }

  for (const raw of cleanSources) {
    const src = path.resolve(raw);
    if (!fs.existsSync(src)) continue;
    const st = fs.statSync(src);
    if (st.isDirectory()) {
      copyDirClean(src, dstRoot, absImported);
    } else if (st.isFile()) {
      const base = path.basename(src);
      if (src.toLowerCase().endsWith('.zip')) {
        extractZipSafe(src, dstRoot, absImported);
      } else {
        if (isJunkOrObsoletePath(base)) continue;
        const { canonicalPath, rev } = parseRevisionPath(base);
        const prev = looseFiles.get(canonicalPath);
        if (!prev || rev > prev.rev || (rev === prev.rev && st.mtimeMs >= prev.mtimeMs)) {
          looseFiles.set(canonicalPath, { src, canonicalName: canonicalPath, rev, mtimeMs: st.mtimeMs });
        }
      }
    }
  }

  for (const item of looseFiles.values()) {
    const dest = uniqueDestPath(path.join(dstRoot, item.canonicalName));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(item.src, dest);
    absImported.push(dest);
  }

  const relImported = absImported.map((f) => path.relative(dstRoot, f));
  if (relImported.length) {
    appendLog(p.id, `Đã chắt lọc & ghép ${relImported.length} file mới nhất vào thư mục dự án`, 'NuaXospt');
    syncToWorkdir(p.id);
  }
  return { imported: relImported, workdir: dstRoot };
}

/** Quét thư mục ~/Downloads: tự bỏ file rác/nháp và nếu 1 file tải nhiều lần `(1)`, `(2)` thì chỉ gợi ý bản mới nhất. */
export function scanRecentDownloads({ downloadsDir = path.join(userHome(), 'Downloads'), limit = 25, maxAgeHours = 72 } = {}) {
  if (!fs.existsSync(downloadsDir)) return [];
  const cutoff = Date.now() - maxAgeHours * 3600_000;
  const dedup = new Map();
  let entries = [];
  try {
    entries = fs.readdirSync(downloadsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || isJunkOrObsoletePath(e.name)) continue;
    const full = path.join(downloadsDir, e.name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || st.mtimeMs < cutoff) continue;
      const { canonicalPath, rev } = parseRevisionPath(e.name);
      const prev = dedup.get(canonicalPath);
      if (!prev || rev > prev.rev || (rev === prev.rev && st.mtimeMs >= prev.mtimeMs)) {
        dedup.set(canonicalPath, {
          path: full,
          name: e.name,
          canonicalName: canonicalPath,
          rev,
          size: st.size,
          mtime: new Date(st.mtimeMs).toISOString(),
          mtimeMs: st.mtimeMs,
          isZip: e.name.toLowerCase().endsWith('.zip'),
        });
      }
    } catch { /* bỏ qua */ }
  }
  return [...dedup.values()]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map(({ mtimeMs, rev, ...rest }) => rest);
}

export function primaryFolderOf(p) {
  if (!p) return null;
  return p.workdir || p.folders?.find((f) => f.primary)?.path || p.folders?.[0]?.path || null;
}

/** Lời nhắn gửi cho AI đang mở cuộc trò chuyện: tự gọi MCP nếu có, hoặc tự động xuất bản bàn giao chuẩn ngay nếu chat không có MCP (Project/Cowork đám mây, Web…). */
export function importChatPrompt({ mode = 'mcp', targetProject = null, newName = '', workdir = '' } = {}) {
  const effectiveWorkdir = primaryFolderOf(targetProject) || workdir || '';
  const targetNote = targetProject
    ? `nhập vào dự án đang có "${targetProject.name}" (id: "${targetProject.id}"${effectiveWorkdir ? `, thư mục chính: "${effectiveWorkdir}"` : ''})`
    : `tạo một dự án mới${newName ? ` tên "${newName}"` : ' (tự đặt tên ngắn gọn theo nội dung)'}`;
  const pasteFormatBlock = [
    HANDOFF_TEMPLATE.replace('<tên dự án>', targetProject?.name || newName || '<tên dự án ngắn gọn>'),
    '## Thư mục làm việc',
    effectiveWorkdir || '(đường dẫn trên máy nếu có, không thì để trống)',
    '## File chốt cần tải tay từ bản online',
    '(chỉ liệt kê tên các ảnh, video, âm thanh hoặc gói .zip QUAN TRỌNG & MỚI NHẤT cần giữ lại)',
    '',
    'Sau đó, chỉ với những file văn bản / code / kịch bản / prompt QUAN TRỌNG NHẤT (bản chốt mới nhất), xuất nguyên văn theo đúng cặp thẻ:',
    '',
    '=== FILE: duong-dan/ten-file.ext ===',
    '<nội dung bản mới nhất đã chốt>',
    '=== END FILE ===',
  ].join('\n');

  if (mode === 'mcp') {
    return [
      `Tôi muốn chuyển dự án đang làm này vào NuaXospt (${targetNote}).`,
      'NGUYÊN TẮC BẮT BUỘC — BÀN GIAO TỰ ĐỘNG 100%, KHÔNG BẮT TÔI TẢI TAY:',
      '- CHỈ LẤY NHỮNG FILE QUAN TRỌNG VÀ ĐANG DÙNG THỰC TẾ (mã nguồn chính, kịch bản chốt, tài liệu vận hành, prompt chuẩn, cấu hình). Nếu 1 file đã sửa qua nhiều lần (5–10 bản), CHỈ LẤY DUY NHẤT 1 PHIÊN BẢN MỚI NHẤT ĐÃ CHỐT CUỐI CÙNG, bỏ nháp/lỗi.',
      '- TUYỆT ĐỐI KHÔNG gói các file văn bản/code/tài liệu dài thành file đính kèm bắt tôi phải tải tay hay tự copy-dán!',
      '',
      'CÁCH THỰC HIỆN (tự động chọn 1 trong 2, KHÔNG hỏi lại tôi):',
      '1) NẾU phiên chat này ĐANG CÓ công cụ MCP `nuaxospt`:',
      '   - Bước A: Gọi `import_session` trước để lưu tóm tắt bàn giao + các file ngắn:',
      targetProject ? `     • target_project: "${targetProject.id}"` : `     • name: ${newName ? `"${newName}"` : '"<tên dự án ngắn gọn>"'}`,
      effectiveWorkdir ? `     • workdir: "${effectiveWorkdir}"` : '     • goal, workdir (nếu biết), done, inProgress, nextSteps, decisions, triedFailed, extracted_files (các file gọn).',
      '   - Bước B (BẮT BUỘC VỚI CÁC FILE DÀI): Với TẤT CẢ các file dài còn lại (như HANDOFF.md, CLAUDE.md, kịch bản dài, script, cấu hình…), hãy gọi tiếp công cụ `save_file` của `nuaxospt` TỪNG FILE MỘT để đẩy thẳng vào dự án (nếu 1 file rất dài thì chia thành nhiều đoạn gọi `save_file` với `append: true`; nếu file đã có đường dẫn trên máy Mac thì truyền `local_path`). Chạy cho tới khi 100% file chốt đã vào NuaXospt!',
      '2) NẾU phiên chat này CHƯA KẾT NỐI `nuaxospt` (ví dụ đang mở trên trình duyệt Web online): ĐỪNG báo lỗi và ĐỪNG hỏi lại — nếu có thể xuất file tải về thì đặt tên file chứa hậu tố `-nuaxospt.md` (NuaXospt tự bắt trong Downloads), hoặc xuất trực tiếp theo mẫu chuẩn dưới đây:',
      '',
      pasteFormatBlock,
    ].join('\n');
  }
  return [
    'Tôi đang chuyển dự án trong cuộc trò chuyện này về NuaXospt trên máy tính để làm tiếp.',
    'NGUYÊN TẮC BẮT BUỘC — CHẮT LỌC TINH GỌN, KHÔNG LẤY RÁC:',
    '1. Nếu một kịch bản, mã nguồn hay prompt đã sửa qua nhiều lần trong cuộc trò chuyện: CHỈ xuất DUY NHẤT 1 phiên bản cập nhật MỚI NHẤT (bản chốt cuối cùng), bỏ hết các bản nháp cũ.',
    '2. KHÔNG xuất các file thừa, file tạm, hay phương án thử nghiệm bị lỗi (những gì thử mà lỗi chỉ ghi tóm tắt 1 dòng vào mục "Đã thử nhưng không được").',
    '',
    'Hãy trả lời theo đúng định dạng sau:',
    '',
    pasteFormatBlock,
  ].join('\n');
}

/** Tách một mục ## trong Markdown thành mảng các gạch đầu dòng (hoặc đoạn chữ). */
function pickSection(md, heading) {
  const m = String(md || '').match(new RegExp(`^##\\s+${heading}[^\\n]*\\n([\\s\\S]*?)(?=\\n##\\s+|\\n===\\s*FILE:|$(?![\\s\\S]))`, 'im'));
  return m ? m[1].trim() : '';
}

function bullets(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((l) => l && !/^\(.*\)$/.test(l));
}

/** Làm sạch khối === FILE: ... === khỏi bản bàn giao chữ để STATE.md gọn đẹp (file đã được tách ra thư mục dự án). */
function stripFileBlocks(md) {
  return String(md || '')
    .replace(/^===\s*FILE:\s*[^\n=]+?\s*===\r?\n[\s\S]*?^===\s*(?:END FILE|HẾT FILE|END)[^\n]*===\s*/gim, '')
    .trim();
}

/**
 * Nhập từ dữ liệu có cấu trúc (từ MCP import_session) vào dự án mới hoặc dự án đang có.
 * Hỗ trợ ghi thẳng `extractedFiles: [{ path, content }]` vào thư mục dự án trên máy.
 */
export function importStructured({
  targetProject = null,
  name = '',
  goal = '',
  workdir = null,
  parentDir = null,
  autoCreateWorkdir = false,
  category = 'other',
  ownerAccountId = null,
  agent = 'AI',
  done = [],
  inProgress = [],
  nextSteps = [],
  triedFailed = [],
  decisions = [],
  files = [],
  extractedFiles = [],
  externalPaths = [],
  notes = '',
  summary = '',
  createTasksFromNext = true,
}) {
  // Tự tách thêm file nếu AI để khối file bên trong notes
  const parsedFromNotes = extractFilesFromMarkdown(notes);
  const allExtracted = [...(extractedFiles || []), ...parsedFromNotes];
  const needFolder = autoCreateWorkdir || allExtracted.length > 0 || (externalPaths && externalPaths.length > 0);

  let p;
  if (targetProject) {
    p = requireProject(targetProject);
    const existingDir = primaryFolderOf(p);
    const patch = {};
    if (goal && !p.goal) patch.goal = goal;
    if (existingDir && !p.workdir) patch.workdir = existingDir;
    else if (!existingDir && workdir) patch.workdir = workdir;
    if (Object.keys(patch).length) p = updateProject(p.id, patch);
    p = ensureProjectWorkdir(p.id, { preferredWorkdir: existingDir ? null : (workdir || null), parentDir, autoCreate: needFolder });
  } else {
    const title = String(name || '').trim() || `Dự án nhập ${new Date().toLocaleDateString('vi-VN')}`;
    p = createProject({ name: title, goal, workdir: workdir || null, category, ownerAccountId });
    p = ensureProjectWorkdir(p.id, { preferredWorkdir: workdir || null, parentDir, autoCreate: needFolder });
  }

  const { written } = writeExtractedFiles(p.id, allExtracted, { autoCreateWorkdir: needFolder, parentDir });
  const { imported } = ingestExternalFiles(p.id, externalPaths, { autoCreateWorkdir: needFolder, parentDir });
  const mergedFileList = [...new Set([...(files || []), ...written, ...imported])];

  writeHandoff(
    p.id,
    {
      goal: goal || p.goal,
      done,
      inProgress,
      nextSteps,
      triedFailed,
      decisions,
      files: mergedFileList,
      notes: stripFileBlocks(notes),
      summary: summary || `Nhập từ cuộc trò chuyện (${agent})`,
    },
    agent,
  );
  if (createTasksFromNext && nextSteps?.length) {
    const existing = listTasks(p.id).total;
    if (existing === 0) {
      for (const step of nextSteps.slice(0, 20)) addTask(p.id, step, { milestone: 'Tiếp theo' }, agent);
    }
  }
  appendLog(
    p.id,
    `Nhập dữ liệu từ cuộc trò chuyện (${agent})${written.length + imported.length ? ` · rút trích ${written.length + imported.length} file vào thư mục dự án` : ''}`,
    'NuaXospt',
  );
  try {
    completeImportActivity({ projectId: p.id, projectName: p.name, agent, filesCount: written.length + imported.length, kind: 'import' });
  } catch { /* bỏ qua */ }
  return { ...getProject(p.id), extractedCount: written.length, importedCount: imported.length };
}

/** Nhập từ đoạn Markdown dán tay (từ bất kỳ AI nào) + tự bóc tách toàn bộ file code/kịch bản + ghép file tải về (.zip/ảnh/video). */
export function importFromMarkdown({
  text = '',
  targetProject = null,
  name = '',
  workdir = null,
  parentDir = null,
  autoCreateWorkdir = false,
  externalPaths = [],
  excludedFiles = [],
  category = 'other',
  ownerAccountId = null,
  agent = 'Dán tay',
}) {
  const raw = String(text || '').trim();
  if (!raw && (!externalPaths || !externalPaths.length)) {
    throw new Error('Hãy dán nội dung từ AI hoặc chọn ít nhất 1 file / gói .zip để nhập');
  }
  const excludedSet = new Set((excludedFiles || []).map((x) => cleanRelPath(x)).filter(Boolean));
  const extracted = raw
    ? extractFilesFromMarkdown(raw).filter((f) => !excludedSet.has(f.path))
    : [];
  const cleanMd = raw ? stripFileBlocks(raw) : '';
  const titleMatch = cleanMd.match(/^#\s+(?:Bàn giao:\s*)?(.+)$/m);
  const parsedName = name || (titleMatch ? titleMatch[1].trim() : '') || `Dự án nhập ${new Date().toLocaleDateString('vi-VN')}`;
  const goal = pickSection(cleanMd, 'Mục tiêu').replace(/^[-*]\s*/, '').split('\n')[0] || '';
  const wdText = pickSection(cleanMd, 'Thư mục làm việc').split('\n')[0]?.replace(/^[-*]\s*/, '').trim() || '';
  const explicitWorkdir = workdir || (wdText.startsWith('/') ? wdText : null);
  const nextSteps = bullets(pickSection(cleanMd, 'Bước tiếp theo'));
  const needFolder = autoCreateWorkdir || extracted.length > 0 || (externalPaths && externalPaths.length > 0);

  let p;
  if (targetProject) {
    p = requireProject(targetProject);
    const existingDir = primaryFolderOf(p);
    if (existingDir && !p.workdir) p = updateProject(p.id, { workdir: existingDir });
    else if (!existingDir && explicitWorkdir) p = updateProject(p.id, { workdir: explicitWorkdir });
    p = ensureProjectWorkdir(p.id, { preferredWorkdir: existingDir ? null : explicitWorkdir, parentDir, autoCreate: needFolder });
  } else {
    p = createProject({ name: parsedName, goal, workdir: explicitWorkdir, category, ownerAccountId });
    p = ensureProjectWorkdir(p.id, { preferredWorkdir: explicitWorkdir, parentDir, autoCreate: needFolder });
  }

  const { written } = writeExtractedFiles(p.id, extracted, { autoCreateWorkdir: needFolder, parentDir });
  const { imported } = ingestExternalFiles(p.id, externalPaths, { autoCreateWorkdir: needFolder, parentDir });

  const fileSummaryLines = [...written, ...imported];
  const stateBody = [
    cleanMd || `# Bàn giao: ${p.name}\n\n## Mục tiêu\n${p.goal || '(nhập từ file tải về)'}`,
    fileSummaryLines.length ? `\n## File đã rút trích & ghép vào thư mục dự án\n${fileSummaryLines.map((f) => `- ${f}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');

  writeHandoffText(p.id, stateBody, agent);
  if (nextSteps.length && listTasks(p.id).total === 0) {
    for (const s of nextSteps.slice(0, 20)) addTask(p.id, s, { milestone: 'Tiếp theo' }, 'NuaXospt');
  }
  appendLog(
    p.id,
    `Nhập dự án từ ${agent}${fileSummaryLines.length ? ` (đã ghép ${fileSummaryLines.length} file vào ${p.workdir})` : ''}`,
    'NuaXospt',
  );
  try {
    completeImportActivity({ projectId: p.id, projectName: p.name, agent, filesCount: fileSummaryLines.length, kind: 'import' });
  } catch { /* bỏ qua */ }
  return { ...getProject(p.id), extractedCount: written.length, importedCount: imported.length };
}

/** Liệt kê các phiên CLI gần đây trên máy (Claude Code / Codex) để nhập 1 chạm (0 token). */
export function discoverLocalSessions({ limit = 15 } = {}) {
  const all = [...listClaudeSessions({ limit }), ...listCodexSessions({ limit })]
    .sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
    .slice(0, limit);
  return all.map((s) => ({
    sessionId: s.sessionId,
    tool: s.tool,
    file: s.file,
    cwd: s.cwd || null,
    mtime: s.mtimeMs ? new Date(s.mtimeMs).toISOString() : null,
    preview: (s.messages?.find((m) => m.role === 'user')?.text || path.basename(s.cwd || s.file || '')).replace(/\s+/g, ' ').slice(0, 140),
  }));
}

/** Nhập một phiên cục bộ (Claude Code / Codex) thành dự án mới hoặc vào dự án đang có (0 token). */
export function importLocalSession({ file, tool, targetProject = null, name = '' }) {
  const all = tool === 'codex' ? listCodexSessions({ limit: 50 }) : listClaudeSessions({ limit: 50 });
  const s = all.find((x) => x.file === file);
  if (!s) throw new Error('Không tìm thấy phiên đã chọn trên máy');
  const firstUser = s.messages?.find((m) => m.role === 'user')?.text || '';
  const title = name || (s.cwd ? path.basename(s.cwd) : '') || firstUser.slice(0, 50) || `Phiên ${tool}`;
  const md = sessionToMarkdown(s, { lastN: 40, perMessage: 1800 });
  let p;
  if (targetProject) {
    p = requireProject(targetProject);
  } else {
    p = createProject({ name: title, goal: firstUser.replace(/\s+/g, ' ').slice(0, 200), workdir: s.cwd || null, category: 'code' });
  }
  writeHandoffText(p.id, `# Bàn giao: ${p.name}\n\n## Mục tiêu\n${p.goal || '(từ phiên trên máy)'}\n\n## Lịch sử gần nhất (${tool})\n\n${md}`, `Phiên ${tool}`);
  appendLog(p.id, `Nhập từ phiên ${tool} trên máy (0 token)`, 'NuaXospt');
  try { completeImportActivity({ projectId: p.id, projectName: p.name, agent: tool, filesCount: 0, kind: 'import' }); } catch { /* bỏ qua */ }
  return getProject(p.id);
}

/** Nhập nhanh từ một thư mục có sẵn trên máy (đọc README + git, 0 token). */
export function importFromFolder({ folderPath, name = '', category = 'code' }) {
  const abs = path.resolve(String(folderPath || ''));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error('Thư mục không tồn tại');
  const title = String(name || '').trim() || path.basename(abs);
  let readme = '';
  for (const cand of ['README.md', 'readme.md', 'README.txt']) {
    const f = path.join(abs, cand);
    if (fs.existsSync(f)) {
      try { readme = fs.readFileSync(f, 'utf8').slice(0, 4000); break; } catch { /* bỏ qua */ }
    }
  }
  const firstLine = readme.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#') && l.toLowerCase() !== title.toLowerCase()) || '';
  const git = gitInfo(abs);
  const p = createProject({ name: title, goal: firstLine.slice(0, 200), workdir: abs, category });
  const notes = [
    git ? `Git nhánh \`${git.branch}\`${git.changes ? ` · ${git.changes} thay đổi chưa commit` : ''}${git.lastCommit ? ` · commit gần nhất: ${git.lastCommit.subject}` : ''}` : '',
    readme ? `Trích README:\n${readme.slice(0, 2000)}` : '',
  ].filter(Boolean).join('\n\n');
  if (notes) writeHandoff(p.id, { goal: p.goal, notes, summary: 'Nhập từ thư mục trên máy' }, 'NuaXospt');
  appendLog(p.id, `Nhập từ thư mục ${abs}`, 'NuaXospt');
  try { completeImportActivity({ projectId: p.id, projectName: p.name, agent: 'Thư mục trên máy', filesCount: 0, kind: 'import' }); } catch { /* bỏ qua */ }
  return getProject(p.id);
}

/**
 * Nhân bản (sao chép) một dự án trong NuaXospt thành dự án mới.
 */
export function cloneProject(sourceId, {
  name,
  goal = null,
  workdir = null,
  copyTasks = true,
  resetTasks = true,
  copyState = false,
  copyDecisions = true,
  copyFiles = false,
  copyLibrary = true,
  linkToSource = true,
} = {}) {
  const src = requireProject(sourceId);
  const newName = String(name || '').trim() || `${src.name} (bản sao)`;
  const dst = createProject({
    name: newName,
    goal: goal !== null ? goal : src.goal,
    workdir: workdir || null,
    category: src.category,
    ownerAccountId: src.ownerAccountId,
  });
  const srcP = projectPaths(src.id);
  const dstP = projectPaths(dst.id);
  const srcDocs = readProjectDocs(src.id);

  if (srcDocs.project) {
    const replaced = srcDocs.project.replace(/^# .*\n/, `# ${dst.name}\n`);
    fs.writeFileSync(dstP.project, replaced);
  }
  if (copyDecisions && srcDocs.decisions) fs.writeFileSync(dstP.decisions, srcDocs.decisions);
  if (copyState && srcDocs.state) {
    const st = srcDocs.state.replace(/^# Bàn giao: .*\n/, `# Bàn giao: ${dst.name}\n`);
    fs.writeFileSync(dstP.state, st);
  }
  if (copyTasks) {
    const t = listTasks(src.id);
    if (t.total) {
      if (resetTasks) {
        for (const ms of t.milestones) for (const x of ms.tasks) x.done = false;
      }
      fs.writeFileSync(tasksPath(dst.id), renderTasks(t));
    }
  }
  if (copyFiles && fs.existsSync(srcP.files)) {
    fs.cpSync(srcP.files, dstP.files, { recursive: true, force: true });
  }
  if (copyLibrary && ((src.rules || []).length || (src.skills || []).length)) {
    updateProject(dst.id, { rules: [...(src.rules || [])], skills: [...(src.skills || [])] });
  }
  if (linkToSource) linkProjects(dst.id, src.id, true);
  appendLog(dst.id, `Nhân bản từ dự án "${src.name}" (${src.id})`, 'NuaXospt');
  try { completeImportActivity({ projectId: dst.id, projectName: dst.name, agent: 'NuaXospt', filesCount: 0, kind: 'clone' }); } catch { /* bỏ qua */ }
  return getProject(dst.id);
}

/**
 * Tự động bắt & bóc tách file bàn giao / gói file chốt ngay khi vừa tải về ~/Downloads
 * (VD: `nuax-xuat-file-chot-nuaxospt.md`, `*-nuaxospt.zip`, hoặc file tải về khi đang có tác vụ Nhập từ AI chờ ở cột trái).
 */
export function autoIngestDownloadFile(filePath) {
  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    return null;
  }
  if (!st.isFile() || st.size === 0 || st.size > 250 * 1024 * 1024) return null;
  const base = path.basename(filePath);
  if (isJunkOrObsoletePath(base)) return null;
  const lower = base.toLowerCase();
  const isExplicitHandoff = /(?:nuaxospt|xuat-file-chot)/i.test(base);
  const activeImport = listActivities().find(
    (a) => a.kind === 'import' && (a.status === 'running' || a.status === 'waiting') && Date.now() - Date.parse(a.updatedAt || a.startedAt || 0) < 30 * 60_000,
  );
  if (!isExplicitHandoff && !activeImport) return null;

  let targetProj = activeImport?.projectId ? getProject(activeImport.projectId) : null;
  if (!targetProj) {
    const byId = [...listProjects()].sort((a, b) => b.id.length - a.id.length);
    targetProj = byId.find((p) => lower === `${p.id}.md` || lower === `${p.id}.zip` || lower.startsWith(`${p.id}-`) || lower.startsWith(`${p.id}_`)) || null;
  }

  if (/\.(?:md|markdown|txt)$/i.test(base) && st.size <= 10 * 1024 * 1024) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const hasFullHandoff = /^#\s+Bàn giao/im.test(raw) && /^##\s+Mục tiêu/im.test(raw);
    if (hasFullHandoff) {
      if (!targetProj) {
        const m = raw.match(/^#\s+Bàn giao:\s*(.+)$/im);
        if (m) targetProj = findProject(m[1].trim());
      }
      const p = importFromMarkdown({
        text: raw,
        targetProject: targetProj?.id || null,
        autoCreateWorkdir: true,
        agent: 'Tải về tự động',
      });
      return { project: p, count: (p.extractedCount || 0) + (p.importedCount || 0), mode: 'handoff-md' };
    }
    const extracted = extractFilesFromMarkdown(raw);
    if (extracted.length > 0 && targetProj) {
      const pDir = primaryFolderOf(targetProj);
      if (pDir && !targetProj.workdir) targetProj = updateProject(targetProj.id, { workdir: pDir });
      const { written } = writeExtractedFiles(targetProj.id, extracted, { autoCreateWorkdir: true });
      appendLog(targetProj.id, `Tự động bóc tách ${written.length} file từ ${base}`, 'NuaXospt');
      try {
        completeImportActivity({ projectId: targetProj.id, projectName: targetProj.name, agent: 'Tải về tự động', filesCount: written.length, kind: 'import' });
      } catch { /* bỏ qua */ }
      return { project: getProject(targetProj.id), count: written.length, mode: 'extracted-bundle' };
    }
    return null;
  }

  if (targetProj && (isExplicitHandoff || activeImport)) {
    const pDir = primaryFolderOf(targetProj);
    if (pDir && !targetProj.workdir) targetProj = updateProject(targetProj.id, { workdir: pDir });
    const { imported } = ingestExternalFiles(targetProj.id, [filePath], { autoCreateWorkdir: true });
    if (imported.length) {
      appendLog(targetProj.id, `Tự động ghép ${imported.length} file từ ${base}`, 'NuaXospt');
      try {
        completeImportActivity({ projectId: targetProj.id, projectName: targetProj.name, agent: 'Tải về tự động', filesCount: imported.length, kind: 'import' });
      } catch { /* bỏ qua */ }
      return { project: getProject(targetProj.id), count: imported.length, mode: 'external-asset' };
    }
  }
  return null;
}
