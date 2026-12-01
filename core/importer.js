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

const VALID_FILE_PATH_RE = /^(?:[\w.-]+\/)*[\w.-]+\.[a-z0-9]{1,10}$/i;

/**
 * Tự động bóc tách tối đa các file văn bản / code / kịch bản / prompt / phụ đề từ câu trả lời hoặc lịch sử chat của AI.
 * Hỗ trợ cả 3 kiểu:
 * 1) Khối chuẩn `=== FILE: duong-dan/ten-file.ext === ... === END FILE ===`
 * 2) Khối code có tên file trên dòng mở ```lang path/to/file.ext hoặc ```path/to/file.ext
 * 3) Dòng tiêu đề / in đậm tên file ngay phía trên khối ```...``` (VD: `### kich-ban/tap-1.md` hoặc `**src/app.js**`)
 */
export function extractFilesFromMarkdown(text) {
  const src = String(text || '');
  const map = new Map();

  // 1) Khối === FILE: path === ... === END FILE ===
  const markerRe = /^===\s*FILE:\s*([^\n=]+?)\s*===\r?\n([\s\S]*?)^===\s*(?:END FILE|HẾT FILE|END)[^\n]*===/gim;
  let m;
  while ((m = markerRe.exec(src)) !== null) {
    const rel = cleanRelPath(m[1]);
    const content = m[2].replace(/\r?\n$/, '');
    if (rel && content.trim()) map.set(rel, content);
  }

  // 2) & 3) Khối fenced code ```...``` có kèm đường dẫn file ở dòng mở hoặc dòng tiêu đề ngay trước đó
  const simpleFenceRe = /```([^\n`]*)\r?\n([\s\S]*?)```/g;
  while ((m = simpleFenceRe.exec(src)) !== null) {
    const info = String(m[1] || '').trim();
    const body = m[2];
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
        .replace(/^(?:#{1,6}|\*+|[-•]|\d+[.)])\s*/, '')
        .replace(/^(?:File|Tệp|Đường dẫn|Path)\s*:\s*/i, '')
        .replace(/[*`:]+$/g, '')
        .replace(/^[*`]+/g, '')
        .trim();
      const cand = cleanRelPath(prevLine);
      if (cand && VALID_FILE_PATH_RE.test(cand)) abovePath = cand;
    }

    const picked = infoPath || abovePath;
    if (picked && !map.has(picked)) {
      map.set(picked, body.replace(/\r?\n$/, ''));
    }
  }

  return [...map.entries()].map(([relPath, content]) => ({ path: relPath, content }));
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

/** Ghi danh sách file văn bản/code/kịch bản rút trích được vào thư mục dự án (và bản sao nhỏ vào bộ nhớ dự án). */
export function writeExtractedFiles(projectId, files = [], { autoCreateWorkdir = true, parentDir = null } = {}) {
  const valid = [];
  for (const f of files || []) {
    if (!f || typeof f !== 'object') continue;
    const rel = cleanRelPath(f.path);
    const content = typeof f.content === 'string' ? f.content : '';
    if (rel && content.length > 0) valid.push({ path: rel, content });
  }
  if (!valid.length) return { written: [], workdir: getProject(projectId)?.workdir || null };

  const p = ensureProjectWorkdir(projectId, { autoCreate: autoCreateWorkdir, parentDir });
  const written = [];
  for (const item of valid) {
    if (p.workdir) {
      let target = path.resolve(p.workdir, item.path);
      if (!target.startsWith(path.resolve(p.workdir) + path.sep)) continue;
      // Không ghi đè làm mất code cũ nếu file đã tồn tại với nội dung khác: lưu sang nhánh imported-from-ai/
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
    // Lưu thêm vào bộ nhớ nội bộ của dự án nếu file nhỏ (< 200KB) để mang đi dán sang AI khác dễ dàng
    if (Buffer.byteLength(item.content, 'utf8') <= 200_000) {
      try { saveProjectFile(p.id, item.path, item.content); } catch { /* bỏ qua */ }
    }
  }
  syncToWorkdir(p.id);
  return { written, workdir: p.workdir };
}

const SKIP_IMPORT_NAMES = new Set(['.DS_Store', '__MACOSX', 'Thumbs.db', 'node_modules', '.git']);

function copyDirClean(srcDir, dstRoot, imported) {
  for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP_IMPORT_NAMES.has(e.name)) continue;
    const sFull = path.join(srcDir, e.name);
    const dFull = path.join(dstRoot, e.name);
    if (e.isDirectory()) {
      fs.mkdirSync(dFull, { recursive: true });
      copyDirClean(sFull, dFull, imported);
    } else if (e.isFile()) {
      fs.mkdirSync(path.dirname(dFull), { recursive: true });
      const finalDest = uniqueDestPath(dFull);
      fs.copyFileSync(sFull, finalDest);
      imported.push(finalDest);
    }
  }
}

/** Giải nén an toàn một file .zip (chặn zip-slip ../, tự gỡ lớp thư mục bọc ngoài duy nhất nếu có). */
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
    const topEntries = fs.readdirSync(tmp, { withFileTypes: true }).filter((e) => !SKIP_IMPORT_NAMES.has(e.name));
    const sourceRoot = topEntries.length === 1 && topEntries[0].isDirectory()
      ? path.join(tmp, topEntries[0].name)
      : tmp;
    copyDirClean(sourceRoot, dstRoot, imported);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Ghép các file bên ngoài (ảnh, video, âm thanh, PDF, file kịch bản, code, thư mục hoặc gói .zip tải từ AI online)
 * thẳng vào thư mục dự án trên máy.
 */
export function ingestExternalFiles(projectId, sourcePaths = [], { autoCreateWorkdir = true, parentDir = null } = {}) {
  const cleanSources = (sourcePaths || []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!cleanSources.length) return { imported: [], workdir: getProject(projectId)?.workdir || null };

  const p = ensureProjectWorkdir(projectId, { autoCreate: autoCreateWorkdir, parentDir });
  const dstRoot = p.workdir;
  if (!dstRoot) throw new Error('Dự án chưa có thư mục đích để ghép file');

  const absImported = [];
  for (const raw of cleanSources) {
    const src = path.resolve(raw);
    if (!fs.existsSync(src)) continue;
    const st = fs.statSync(src);
    if (st.isDirectory()) {
      copyDirClean(src, dstRoot, absImported);
    } else if (st.isFile()) {
      if (src.toLowerCase().endsWith('.zip')) {
        extractZipSafe(src, dstRoot, absImported);
      } else {
        const dest = uniqueDestPath(path.join(dstRoot, path.basename(src)));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
        absImported.push(dest);
      }
    }
  }

  const relImported = absImported.map((f) => path.relative(dstRoot, f));
  if (relImported.length) {
    appendLog(p.id, `Đã ghép ${relImported.length} file từ bản online vào thư mục dự án`, 'NuaXospt');
    syncToWorkdir(p.id);
  }
  return { imported: relImported, workdir: dstRoot };
}

/** Quét nhanh thư mục ~/Downloads để gợi ý các file (ảnh, video, .zip, kịch bản, code…) bạn vừa tải từ AI online xuống. */
export function scanRecentDownloads({ downloadsDir = path.join(userHome(), 'Downloads'), limit = 25, maxAgeHours = 72 } = {}) {
  if (!fs.existsSync(downloadsDir)) return [];
  const cutoff = Date.now() - maxAgeHours * 3600_000;
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(downloadsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name.endsWith('.crdownload') || e.name.endsWith('.download') || e.name.endsWith('.part')) continue;
    const full = path.join(downloadsDir, e.name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || st.mtimeMs < cutoff) continue;
      out.push({
        path: full,
        name: e.name,
        size: st.size,
        mtime: new Date(st.mtimeMs).toISOString(),
        mtimeMs: st.mtimeMs,
        isZip: e.name.toLowerCase().endsWith('.zip'),
      });
    } catch { /* bỏ qua */ }
  }
  return out
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit)
    .map(({ mtimeMs, ...rest }) => rest);
}

/** Lời nhắn gửi cho AI đang mở cuộc trò chuyện để nó tự nạp (MCP) hoặc xuất trọn gói dự án + toàn bộ file (dán tay). */
export function importChatPrompt({ mode = 'mcp', targetProject = null, newName = '' } = {}) {
  const targetNote = targetProject
    ? `nhập vào dự án đang có "${targetProject.name}" (id: "${targetProject.id}")`
    : `tạo một dự án mới${newName ? ` tên "${newName}"` : ' (tự đặt tên ngắn gọn theo nội dung)'}`;
  if (mode === 'mcp') {
    return [
      `Tôi muốn chuyển toàn bộ cuộc trò chuyện / dự án đang làm này vào NuaXospt (${targetNote}) kèm TỐI ĐA các file liên quan để ghép vào thư mục dự án trên máy.`,
      `Hãy dùng công cụ nuaxospt, gọi \`import_session\` với đầy đủ thông tin:`,
      targetProject ? `- target_project: "${targetProject.id}"` : `- name: ${newName ? `"${newName}"` : '"<tên dự án ngắn gọn>"'}`,
      '- goal: mục tiêu chính; workdir: thư mục làm việc trên máy (nếu đã biết);',
      '- done: những gì đã xong; inProgress: việc đang làm dở; nextSteps: các bước tiếp theo theo thứ tự;',
      '- decisions: quyết định đã chốt; triedFailed: cách đã thử nhưng không được; files: danh sách tên file;',
      '- extracted_files: RẤT QUAN TRỌNG — hãy gom TỐI ĐA mọi file có giá trị trong cuộc trò chuyện / Artifacts / Canvas này (mã nguồn, kịch bản video, lời thoại, prompt tạo ảnh/video, phụ đề .srt, cấu hình, tài liệu…) thành mảng `[{ path: "duong-dan/ten-file.ext", content: "<nội dung đầy đủ nguyên văn>" }]` để NuaXospt ghi thẳng ra thư mục dự án.',
      'Nếu có file nhị phân (ảnh, video, âm thanh, gói .zip) trên bản online không truyền qua chữ được, hãy liệt kê rõ tên file trong câu trả lời để tôi tải về và kéo vào NuaXospt.',
    ].join('\n');
  }
  return [
    'Tôi đang chuyển dự án trong cuộc trò chuyện này về ứng dụng quản lý dự án NuaXospt trên máy tính để làm tiếp.',
    'Hãy xuất ĐẦY ĐỦ thông tin dự án VÀ TOÀN BỘ nội dung nguyên văn các file giá trị đã tạo/chốt trong cuộc trò chuyện này (code, kịch bản, lời thoại, prompt ảnh/video, phụ đề .srt, cấu hình, tài liệu…) theo đúng định dạng sau:',
    '',
    HANDOFF_TEMPLATE.replace('<tên dự án>', newName || '<tên dự án ngắn gọn>'),
    '## Thư mục làm việc',
    '(đường dẫn trên máy nếu có, không thì để trống)',
    '## File cần tải tay từ bản online',
    '(liệt kê tên các ảnh, video, âm thanh, PDF hoặc gói .zip có trong cuộc trò chuyện để tôi bấm tải về máy; nếu có thể hãy gom thành 1 file .zip để tôi tải nhanh)',
    '',
    'Sau đó, với MỖI file văn bản / code / kịch bản / prompt có giá trị trong dự án này, hãy xuất nguyên văn (không cắt bớt) theo đúng cặp thẻ sau để NuaXospt tự tách thành file thật trong thư mục dự án:',
    '',
    '=== FILE: duong-dan/ten-file.ext ===',
    '<nội dung đầy đủ của file>',
    '=== END FILE ===',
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
    const patch = {};
    if (goal && !p.goal) patch.goal = goal;
    if (workdir && !p.workdir) patch.workdir = workdir;
    if (Object.keys(patch).length) p = updateProject(p.id, patch);
  } else {
    const title = String(name || '').trim() || `Dự án nhập ${new Date().toLocaleDateString('vi-VN')}`;
    p = createProject({ name: title, goal, workdir: workdir || null, category, ownerAccountId });
  }

  p = ensureProjectWorkdir(p.id, { preferredWorkdir: workdir || null, parentDir, autoCreate: needFolder });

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
  category = 'other',
  ownerAccountId = null,
  agent = 'Dán tay',
}) {
  const raw = String(text || '').trim();
  if (!raw && (!externalPaths || !externalPaths.length)) {
    throw new Error('Hãy dán nội dung từ AI hoặc chọn ít nhất 1 file / gói .zip để nhập');
  }
  const extracted = raw ? extractFilesFromMarkdown(raw) : [];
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
    if (explicitWorkdir && !p.workdir) p = updateProject(p.id, { workdir: explicitWorkdir });
  } else {
    p = createProject({ name: parsedName, goal, workdir: explicitWorkdir, category, ownerAccountId });
  }

  p = ensureProjectWorkdir(p.id, { preferredWorkdir: explicitWorkdir, parentDir, autoCreate: needFolder });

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
  return getProject(dst.id);
}
