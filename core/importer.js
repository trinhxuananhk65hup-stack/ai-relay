// Nhập dữ liệu từ một cuộc trò chuyện/dự án đang hoạt động trên AI (qua MCP, dán tay, phiên trên máy, hoặc thư mục có sẵn)
// và Nhân bản (sao chép) một dự án trong NuaXospt thành một dự án khác.
import fs from 'node:fs';
import path from 'node:path';
import {
  createProject,
  getProject,
  requireProject,
  updateProject,
  writeHandoff,
  writeHandoffText,
  linkProjects,
  projectPaths,
  appendLog,
  readProjectDocs,
} from './store.js';
import { HANDOFF_TEMPLATE } from './handoff.js';
import { addTask, listTasks, tasksPath, renderTasks } from './tasks.js';
import { listClaudeSessions, listCodexSessions, sessionToMarkdown } from './sessions.js';
import { gitInfo } from './folders.js';

/** Lời nhắn gửi cho AI đang mở cuộc trò chuyện để nó tự nạp (MCP) hoặc xuất Markdown (dán tay) vào NuaXospt. */
export function importChatPrompt({ mode = 'mcp', targetProject = null, newName = '' } = {}) {
  const targetNote = targetProject
    ? `nhập vào dự án đang có "${targetProject.name}" (id: "${targetProject.id}")`
    : `tạo một dự án mới${newName ? ` tên "${newName}"` : ' (tự đặt tên ngắn gọn theo nội dung)'}`;
  if (mode === 'mcp') {
    return [
      `Tôi muốn lưu lại toàn bộ cuộc trò chuyện / dự án đang làm này vào NuaXospt (${targetNote}) để quản lý và làm tiếp sau này.`,
      `Hãy dùng công cụ nuaxospt, gọi \`import_session\` với đầy đủ thông tin:`,
      targetProject ? `- target_project: "${targetProject.id}"` : `- name: ${newName ? `"${newName}"` : '"<tên dự án ngắn gọn>"'}`,
      '- goal: mục tiêu chính; workdir: thư mục làm việc trên máy (nếu có);',
      '- done: những gì đã xong; inProgress: việc đang làm dở; nextSteps: các bước tiếp theo theo thứ tự;',
      '- decisions: quyết định đã chốt; triedFailed: cách đã thử nhưng không được; files: file quan trọng; notes: nội dung cần giữ nguyên văn.',
      'Gọi xong chỉ cần trả lời "Đã nhập vào NuaXospt".',
    ].join('\n');
  }
  return [
    'Tôi muốn lưu toàn bộ cuộc trò chuyện / dự án đang làm này vào NuaXospt để quản lý và làm tiếp.',
    'Trả lời DUY NHẤT một khối Markdown theo đúng mẫu dưới đây (ghi rõ tên dự án ở dòng đầu, dùng gạch đầu dòng cụ thể):',
    '',
    HANDOFF_TEMPLATE.replace('<tên dự án>', newName || '<tên dự án ngắn gọn>'),
    '## Thư mục làm việc',
    '(đường dẫn trên máy nếu có, không thì để trống)',
  ].join('\n');
}

/** Tách một mục ## trong Markdown thành mảng các gạch đầu dòng (hoặc đoạn chữ). */
function pickSection(md, heading) {
  const m = String(md || '').match(new RegExp(`^##\\s+${heading}[^\\n]*\\n([\\s\\S]*?)(?=\\n##\\s+|$(?![\\s\\S]))`, 'im'));
  return m ? m[1].trim() : '';
}

function bullets(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((l) => l && !/^\(.*\)$/.test(l));
}

/**
 * Nhập từ dữ liệu có cấu trúc (từ MCP import_session) vào dự án mới hoặc dự án đang có.
 * Nếu tạo mới và có nextSteps: tự tạo công việc ban đầu trong TASKS.md.
 */
export function importStructured({
  targetProject = null,
  name = '',
  goal = '',
  workdir = null,
  category = 'other',
  ownerAccountId = null,
  agent = 'AI',
  done = [],
  inProgress = [],
  nextSteps = [],
  triedFailed = [],
  decisions = [],
  files = [],
  notes = '',
  summary = '',
  createTasksFromNext = true,
}) {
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
  writeHandoff(p.id, { goal: goal || p.goal, done, inProgress, nextSteps, triedFailed, decisions, files, notes, summary: summary || `Nhập từ cuộc trò chuyện (${agent})` }, agent);
  if (createTasksFromNext && nextSteps?.length) {
    const existing = listTasks(p.id).total;
    if (existing === 0) {
      for (const step of nextSteps.slice(0, 20)) addTask(p.id, step, { milestone: 'Tiếp theo' }, agent);
    }
  }
  appendLog(p.id, `Nhập dữ liệu từ cuộc trò chuyện (${agent})`, 'NuaXospt');
  return getProject(p.id);
}

/** Nhập từ đoạn Markdown dán tay (câu trả lời của ChatGPT/Gemini/Claude…). */
export function importFromMarkdown({ text, targetProject = null, name = '', workdir = null, ownerAccountId = null, agent = 'Dán tay' }) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('Nội dung dán đang trống');
  const titleMatch = raw.match(/^#\s+(?:Bàn giao:\s*)?(.+)$/m);
  const parsedName = name || (titleMatch ? titleMatch[1].trim() : '') || `Dự án nhập ${new Date().toLocaleDateString('vi-VN')}`;
  const goal = pickSection(raw, 'Mục tiêu').replace(/^[-*]\s*/, '').split('\n')[0] || '';
  const wdText = pickSection(raw, 'Thư mục làm việc').split('\n')[0]?.replace(/^[-*]\s*/, '').trim() || '';
  const finalWorkdir = workdir || (wdText.startsWith('/') ? wdText : null);
  const nextSteps = bullets(pickSection(raw, 'Bước tiếp theo'));

  let p;
  if (targetProject) {
    p = requireProject(targetProject);
    if (finalWorkdir && !p.workdir) p = updateProject(p.id, { workdir: finalWorkdir });
  } else {
    p = createProject({ name: parsedName, goal, workdir: finalWorkdir, ownerAccountId });
  }
  writeHandoffText(p.id, raw, agent);
  if (nextSteps.length && listTasks(p.id).total === 0) {
    for (const s of nextSteps.slice(0, 20)) addTask(p.id, s, { milestone: 'Tiếp theo' }, 'NuaXospt');
  }
  appendLog(p.id, `Nhập từ nội dung chat (${agent})`, 'NuaXospt');
  return getProject(p.id);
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
 * Không tự sao chép thư mục làm việc khổng lồ trên ổ đĩa; tuỳ chọn giữ Rule/Skill, khung công việc, bàn giao, file nội bộ, và tự nối với dự án gốc.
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

  // Chép PROJECT.md (giữ quy định/phong cách, đổi tiêu đề sang dự án mới)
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
