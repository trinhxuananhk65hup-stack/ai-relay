// Luồng (thread) trong dự án — bố trí kiểu Claude: một dự án có nhiều cuộc trò chuyện chạy SONG SONG,
// mỗi luồng giao cho một công cụ (CLI chạy nền hoặc app dán), có phiên riêng, trạng thái riêng, kết quả riêng.
// NuaXospt chỉ điều phối bằng luật (0 token): khởi chạy, theo dõi, gom kết quả. Token chỉ tiêu ở công cụ của từng luồng,
// và được giữ tối thiểu: lời mở đầu ngắn (brief), các lượt sau chỉ gửi tin nhắn mới (tiếp tục phiên).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { projectDir } from './paths.js';
import { requireProject, getProject, appendLog, setActivity, slugify, PROJECT_CATEGORIES, linkedProjects } from './store.js';
import { libraryContextForProject } from './library.js';
import { listTools, getTool, setToolStatus, CAPABILITIES } from './tools.js';
import { runCli } from './runner.js';
import { nextTask, tasksSummary } from './tasks.js';
import { listJobs, assetsDir, saveAsset, logAction } from './jobs.js';
import { applyDirectives, chatPath } from './orchestrator.js';
import { takeCheckpoint, changesSince } from './checkpoints.js';
import { recordUsage } from './usage.js';

export const THREAD_STATES = { running: 'Đang chạy', waiting: 'Chờ bạn', done: 'Xong', idle: 'Không hoạt động', error: 'Lỗi' };
const now = () => new Date().toISOString();
const threadsDir = (pid) => path.join(projectDir(pid), 'threads');
const tDir = (pid, tid) => path.join(threadsDir(pid), tid);
const metaFile = (pid, tid) => path.join(tDir(pid, tid), 'thread.json');
const chatFile = (pid, tid) => path.join(tDir(pid, tid), 'chat.jsonl');
const checkId = (tid) => {
  if (!/^[a-z0-9-]{1,80}$/.test(String(tid))) throw new Error('Mã luồng không hợp lệ');
  return tid;
};

function writeMeta(pid, t) {
  fs.mkdirSync(tDir(pid, t.id), { recursive: true });
  fs.writeFileSync(`${metaFile(pid, t.id)}.tmp`, JSON.stringify(t, null, 2) + '\n');
  fs.renameSync(`${metaFile(pid, t.id)}.tmp`, metaFile(pid, t.id));
  return t;
}

export function getThread(pid, tid) {
  try {
    return JSON.parse(fs.readFileSync(metaFile(pid, checkId(tid)), 'utf8'));
  } catch {
    throw new Error(`Không tìm thấy luồng ${tid}`);
  }
}

export function listThreads(pid) {
  migrateLegacyChat(pid);
  const d = threadsDir(pid);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d)
    .map((tid) => {
      try {
        return JSON.parse(fs.readFileSync(metaFile(pid, tid), 'utf8'));
      } catch {
        return null;
      }
    })
    .filter((t) => t && !t.archived)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function updateThread(pid, tid, patch) {
  const t = { ...getThread(pid, tid), ...patch, updatedAt: now() };
  writeMeta(pid, t);
  syncProjectFromThreads(pid);
  return t;
}

export function readThreadChat(pid, tid, { limit = 300 } = {}) {
  try {
    return fs.readFileSync(chatFile(pid, checkId(tid)), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).slice(-limit);
  } catch {
    return [];
  }
}

export function recentUserMessages(pid, tid, n = 4) {
  return readThreadChat(pid, tid, { limit: 40 })
    .filter((m) => m.role === 'user')
    .slice(-n)
    .map((m) => m.text);
}

/** Xếp tin nhắn vào hàng chờ của luồng đang chạy (sẽ gộp thành 1 lượt khi lượt hiện tại xong). */
export function queueThreadMessage(pid, tid, text) {
  const t = getThread(pid, tid);
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Tin nhắn trống');
  const queue = [...(t.queue || []), { at: now(), text: clean }];
  return updateThread(pid, tid, { queue });
}

export function takeThreadQueue(pid, tid) {
  const t = getThread(pid, tid);
  const q = t.queue || [];
  if (!q.length) return [];
  updateThread(pid, tid, { queue: [] });
  return q;
}

export function clearThreadQueue(pid, tid) {
  return updateThread(pid, tid, { queue: [] });
}

function appendThreadChat(pid, tid, msg) {
  const m = { at: now(), ...msg };
  fs.mkdirSync(tDir(pid, tid), { recursive: true });
  fs.appendFileSync(chatFile(pid, tid), JSON.stringify(m) + '\n');
  return m;
}

/** Chat cũ (một Điều phối viên/dự án, bản 0.5.0) thành luồng "Điều phối viên". */
function migrateLegacyChat(pid) {
  const legacy = chatPath(pid);
  if (!fs.existsSync(legacy) || fs.existsSync(path.join(threadsDir(pid), 'dieu-phoi-vien'))) return;
  const p = getProject(pid);
  if (!p) return;
  const toolId = p.orchestrator?.toolId || 'agy';
  const t = {
    id: 'dieu-phoi-vien', title: 'Điều phối viên', toolId, toolLabel: getTool(toolId)?.label || toolId, mode: 'cli', model: p.orchestrator?.model || '', isolate: false,
    sessionId: p.orchestratorSessions?.[toolId] || null, status: 'idle', createdAt: now(), updatedAt: now(), tokens: 0,
  };
  writeMeta(pid, t);
  fs.copyFileSync(legacy, chatFile(pid, t.id));
  fs.renameSync(legacy, `${legacy}.da-chuyen-sang-luong`);
}

/** Tạo luồng mới. toolId: công cụ CLI (chạy nền) hoặc công cụ dán vào app. isolate: làm trong nhánh git riêng (worktree). */
export function createThread(pid, { title, toolId, model = '', isolate = false, toolsOpts } = {}) {
  const p = requireProject(pid);
  const tool = getTool(toolId, toolsOpts);
  if (!tool) throw new Error(`Không có công cụ ${toolId}`);
  const mode = tool.modes.cli ? 'cli' : tool.modes.paste ? 'paste' : null;
  if (!mode) throw new Error(`"${tool.label}" chưa dùng được cho luồng (cần CLI đã cài hoặc app để dán).`);
  const base = slugify(title || tool.label).slice(0, 40) || 'luong';
  let id = base;
  let i = 2;
  while (fs.existsSync(tDir(p.id, id))) id = `${base}-${i++}`;
  const t = {
    id, title: String(title || `Luồng ${tool.label}`).trim().slice(0, 120), toolId: tool.id, toolLabel: tool.label, mode, model,
    isolate: !!(isolate && mode === 'cli'), worktree: null, branch: null, baseCommit: null,
    sessionId: null, status: 'idle', createdAt: now(), updatedAt: now(), tokens: 0, result: null,
  };
  writeMeta(p.id, t);
  appendLog(p.id, `Mở luồng "${t.title}" (${tool.label}${t.isolate ? ', nhánh riêng' : ''})`, 'Bạn');
  return t;
}

export function archiveThread(pid, tid) {
  const t = getThread(pid, tid);
  if (t.worktree && fs.existsSync(t.worktree)) throw new Error('Luồng còn nhánh riêng chưa gộp/bỏ. Bấm "Gộp vào thư mục chính" hoặc "Bỏ nhánh riêng" trước.');
  writeMeta(pid, { ...t, archived: true, updatedAt: now() });
  syncProjectFromThreads(pid);
}

// ---------- trạng thái dự án = tổng hợp các luồng (0 token) ----------
export function syncProjectFromThreads(pid) {
  const ts = listThreads(pid);
  const running = ts.filter((t) => t.status === 'running');
  const waiting = ts.filter((t) => t.status === 'waiting' || t.status === 'error');
  try {
    if (waiting.length) setActivity(pid, 'waiting', `${waiting.length} luồng chờ bạn: ${waiting.map((t) => t.title).join(', ').slice(0, 120)}`);
    else if (running.length) setActivity(pid, 'working', `${running.length} luồng đang chạy: ${running.map((t) => t.title).join(', ').slice(0, 120)}`);
    else if (ts.some((t) => t.status === 'done' && !t.seen)) setActivity(pid, 'done', 'Có luồng vừa xong');
  } catch { /* dự án đã xoá */ }
}

// ---------- git worktree: mỗi luồng một nhánh riêng để chạy song song không giẫm chân nhau ----------
function git(cwd, args) {
  return new Promise((resolve) => execFile('git', ['-C', cwd, ...args], { timeout: 120_000, maxBuffer: 32 * 1024 * 1024 }, (err, out, e) => resolve({ ok: !err, out: String(out || ''), err: String(e || err?.message || '') })));
}

async function repoTop(folder) {
  if (!folder || !fs.existsSync(folder)) return null;
  const r = await git(folder, ['rev-parse', '--show-toplevel']);
  return r.ok ? fs.realpathSync(r.out.trim()) : null;
}

export async function ensureWorktree(p, t) {
  if (!t.isolate) return t;
  if (t.worktree && fs.existsSync(t.worktree)) return t;
  const top = await repoTop(p.workdir);
  if (!top) return updateThread(p.id, t.id, { isolate: false, note: 'Thư mục chính không phải kho git nên luồng làm thẳng trong thư mục chính.' });
  const head = (await git(top, ['rev-parse', 'HEAD'])).out.trim();
  if (!head) return updateThread(p.id, t.id, { isolate: false, note: 'Kho git chưa có commit nào nên chưa tạo được nhánh riêng.' });
  const wt = path.join(projectDir(p.id), 'worktrees', t.id);
  const branch = `nuaxospt/${p.id}/${t.id}`.slice(0, 200);
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  const r = await git(top, ['worktree', 'add', '-q', '-b', branch, wt, head]);
  if (!r.ok) throw new Error(`Không tạo được nhánh riêng: ${r.err.trim().split('\n').pop()}`);
  // Thư mục con của dự án nằm bên trong kho git (thư mục chính không phải gốc kho) thì làm việc ở đúng thư mục con đó.
  const sub = path.relative(top, fs.realpathSync(p.workdir));
  return updateThread(p.id, t.id, { worktree: wt, worktreeCwd: sub ? path.join(wt, sub) : wt, branch, baseCommit: head, repoTop: top });
}

export function threadCwd(p, t) {
  if (t.isolate && t.worktreeCwd && fs.existsSync(t.worktreeCwd)) return t.worktreeCwd;
  return p.workdir && fs.existsSync(p.workdir) ? p.workdir : projectDir(p.id);
}

/** Gộp nhánh riêng của luồng vào thư mục chính (git merge). Không tự sửa xung đột: báo để bạn quyết. */
export async function mergeThread(pid, tid) {
  const p = requireProject(pid);
  const t = getThread(pid, tid);
  if (!t.worktree || !fs.existsSync(t.worktree)) throw new Error('Luồng này không có nhánh riêng');
  await git(t.worktree, ['add', '-A']);
  const st = await git(t.worktree, ['status', '--porcelain']);
  if (st.out.trim()) {
    const c = await git(t.worktree, ['-c', 'user.name=NuaXospt', '-c', 'user.email=nuaxospt@localhost', 'commit', '-q', '-m', `NuaXospt: ${t.title}`]);
    if (!c.ok) throw new Error(c.err);
  }
  const ahead = (await git(t.repoTop, ['rev-list', '--count', `HEAD..${t.branch}`])).out.trim();
  if (ahead === '0') return { merged: false, note: 'Nhánh riêng không có thay đổi nào để gộp.' };
  const dirty = (await git(t.repoTop, ['status', '--porcelain', '--untracked-files=no'])).out.trim();
  if (dirty) throw new Error('Thư mục chính đang có thay đổi chưa commit. Hãy commit (hoặc cất tạm) rồi gộp lại, để không lẫn vào việc của bạn.');
  const m = await git(t.repoTop, ['-c', 'user.name=NuaXospt', '-c', 'user.email=nuaxospt@localhost', 'merge', '--no-ff', '--no-edit', '-m', `Gộp luồng NuaXospt: ${t.title}`, t.branch]);
  if (!m.ok) {
    await git(t.repoTop, ['merge', '--abort']);
    throw new Error('Có xung đột giữa nhánh riêng và thư mục chính nên chưa gộp (đã huỷ, thư mục chính giữ nguyên). Nhắn luồng sửa cho khớp hoặc gộp tay bằng git.');
  }
  appendLog(p.id, `Gộp luồng "${t.title}" vào thư mục chính (${ahead} commit)`, 'Bạn');
  return { merged: true, commits: Number(ahead) };
}

/** Bỏ nhánh riêng (xoá worktree; nhánh git vẫn giữ để lấy lại được). */
export async function discardWorktree(pid, tid) {
  const t = getThread(pid, tid);
  if (!t.worktree) return t;
  if (t.repoTop) await git(t.repoTop, ['worktree', 'remove', '--force', t.worktree]);
  appendLog(pid, `Bỏ nhánh riêng của luồng "${t.title}" (nhánh ${t.branch} vẫn còn trong git)`, 'Bạn');
  return updateThread(pid, tid, { worktree: null, worktreeCwd: null, isolate: false });
}

// ---------- lời mở đầu NGẮN (tiết kiệm token) ----------
export function threadBrief(p, t, tools, cwd) {
  const nt = nextTask(p.id);
  const others = listThreads(p.id).filter((x) => x.id !== t.id && x.status === 'running').map((x) => x.title);
  const caps = tools.filter((x) => x.available && x.id !== t.toolId).slice(0, 6).map((x) => `${x.id}(${x.capabilities.filter((c) => c !== 'orchestrate').join('/')})`).join(', ');
  const links = linkedProjects(p.id);
  const lib = libraryContextForProject(p.id, { compact: true });
  return [
    `[NuaXospt] Dự án "${p.name}" (id ${p.id}) · ${PROJECT_CATEGORIES[p.category]}${p.goal ? ` · mục tiêu: ${p.goal}` : ''}.`,
    `Bạn là luồng "${t.title}". Thư mục làm việc: ${cwd}${t.isolate ? ' (nhánh git riêng, sẽ được gộp sau)' : ''}. Tài nguyên/kết quả file: ${assetsDir(p.id)}.`,
    nt ? `Việc tiếp theo của dự án: #${nt.n} ${nt.text}.` : '',
    others.length ? `Luồng khác đang chạy song song: ${others.join(', ')} — tránh sửa cùng file.` : '',
    links.length ? `Dự án đã nối (đọc nội dung & dùng file chéo qua list_linked_files / read_linked_file / copy_linked_file): ${links.map((l) => `"${l.name}" (id ${l.id}${l.workdir ? `, thư mục ${l.workdir}` : ''})`).join('; ')}.` : '',
    lib,
    `Cần đọc thêm: dùng công cụ MCP nuaxospt (get_project_context, get_tasks, get_library_item) hoặc đọc file trong thư mục — chỉ đọc khi cần.`,
    `Cần công cụ khác (ảnh/video/giọng…): ${caps || 'xem list_tools'} — gọi delegate, hoặc viết khối \`\`\`nuaxospt {"delegate": {"capability": "image", "prompt": "…"}}\`\`\`.`,
    'Không xoá file, không gửi ra ngoài, không thanh toán khi chưa hỏi. Trả lời ngắn gọn, tiếng Việt; cuối câu trả lời ghi rõ KẾT QUẢ (file, đường dẫn).',
  ].filter(Boolean).join('\n');
}

const strip = (s) => String(s || '').replace(/```nuaxospt\s*\n[\s\S]*?```/g, '').trim();

/**
 * Gửi tin nhắn vào một luồng.
 * deps: { findCli, ensureBridge, tasks, paste(appId, text) }
 * CLI: chạy nền, đợi trả lời. Dán: mở app, dán, gửi rồi chờ bạn nộp câu trả lời (submitThreadReply).
 */
export async function sendThreadMessage(pid, tid, text, deps, { system = false } = {}) {
  const p = requireProject(pid);
  let t = getThread(pid, tid);
  const tools = listTools({ cliFinder: deps.findCli });
  const tool = tools.find((x) => x.id === t.toolId);
  appendThreadChat(p.id, t.id, { role: system ? 'system' : 'user', text });
  if (!tool) {
    appendThreadChat(p.id, t.id, { role: 'assistant', error: true, text: `Không còn công cụ ${t.toolId}.` });
    return updateThread(p.id, t.id, { status: 'error' });
  }
  if (t.mode === 'paste') {
    const first = !t.sessionId;
    const body = first ? `${threadBrief(p, t, tools, p.workdir || '(không có)')}\n\n---\n${text}` : text;
    updateThread(p.id, t.id, { status: 'running' });
    logAction(`Luồng "${t.title}": mở ${tool.label}, dán và gửi`, { projectId: p.id });
    const r = await deps.paste(tool.app, body, { newChat: first });
    appendThreadChat(p.id, t.id, { role: 'system', text: r?.ok ? `Đã gửi vào ${tool.label}. Khi có câu trả lời, dán chữ hoặc kéo file vào đây (bấm Tải xuống trong ${tool.label} thì NuaXospt tự nhận file).` : `Chưa tự gửi được (${r?.error || 'lỗi'}). Lời nhắn đã ở bộ nhớ tạm, hãy dán tay vào ${tool.label}.` });
    return updateThread(p.id, t.id, { status: 'waiting', sessionId: t.sessionId || `paste-${Date.now()}`, waitingSince: now() });
  }
  if (deps.ensureBridge) {
    try { await deps.ensureBridge(tool.id); } catch { /* vẫn dùng khối ```nuaxospt``` được */ }
  }
  t = await ensureWorktree(p, t);
  const cwd = threadCwd(p, t);
  const prompt = t.sessionId ? text : `${threadBrief(p, t, tools, cwd)}\n\n---\n${text}`;
  updateThread(p.id, t.id, { status: 'running', startedAt: now() });
  let cp = null;
  try { cp = await takeCheckpoint(p.id, cwd, `luồng ${t.title}`); } catch { /* bỏ qua */ }
  const started = now();
  // Biến môi trường để cầu nối MCP (chạy dưới CLI) biết việc con thuộc luồng nào.
  const env = { NUAXOSPT_PROJECT: p.id, NUAXOSPT_THREAD: t.id };
  const key = `${p.id}/${t.id}`;
  let r = await runCli({ cli: tool.cli, bin: tool.cliPath, prompt, model: t.model || tool.model, conversation: t.sessionId, cwd, env, key });
  if (!r.ok && !r.aborted && t.sessionId && !r.exhausted && /conversation|session|not found|resume/i.test(r.error || '')) {
    r = await runCli({ cli: tool.cli, bin: tool.cliPath, prompt: `${threadBrief(p, t, tools, cwd)}\n\n---\n${text}`, model: t.model || tool.model, cwd, env, key });
  }
  recordUsage(tool.id, r.usage, { projectId: p.id, kind: `luồng:${t.id}` });
  const tokens = (t.tokens || 0) + (Number(r.usage?.total_tokens) || 0);
  if (r.aborted) {
    appendThreadChat(p.id, t.id, { role: 'system', text: '⚡ Đã ngắt lượt đang chạy để chuyển sang lệnh mới.' });
    return updateThread(p.id, t.id, { status: 'idle', tokens });
  }
  if (!r.ok) {
    if (r.exhausted) setToolStatus(tool.id, 'exhausted', String(r.error).slice(0, 200));
    appendThreadChat(p.id, t.id, { role: 'assistant', error: true, tool: tool.label, text: r.exhausted ? `${tool.label} đã hết token. Đổi công cụ cho luồng này (nút "Đổi công cụ") rồi gửi lại.` : `Lỗi: ${String(r.error).slice(0, 1500)}` });
    return updateThread(p.id, t.id, { status: 'error', tokens, exhausted: !!r.exhausted });
  }
  let changes = [];
  if (cp) {
    try { changes = (await changesSince(p.id, cp)).slice(0, 500); } catch { /* bỏ qua */ }
  }
  applyDirectives(p.id, r.text, { tasks: deps.tasks, threadId: t.id });
  const jobs = listJobs(p.id).filter((j) => j.createdAt >= started).map((j) => ({ id: j.id, n: j.n, title: j.title, tool: j.toolLabel, status: j.status }));
  appendThreadChat(p.id, t.id, { role: 'assistant', tool: tool.label, text: strip(r.text) || '(đã thực hiện)', jobs, usage: r.usage || null, checkpoint: changes.length ? cp : null, changes });
  return updateThread(p.id, t.id, { status: 'done', seen: false, sessionId: r.conversation || t.sessionId, tokens, exhausted: false, result: { text: strip(r.text).slice(0, 20000), at: now(), changes: changes.length } });
}

/** Bạn nộp câu trả lời cho luồng dán vào app (chữ và/hoặc file). */
export function submitThreadReply(pid, tid, { text = '', files = [], by = 'Bạn dán' } = {}) {
  const t = getThread(pid, tid);
  const saved = files.map((f) => saveAsset(pid, f));
  const body = [String(text || '').trim(), saved.length ? `File: ${saved.join(', ')}` : ''].filter(Boolean).join('\n\n');
  if (!body) throw new Error('Chưa có nội dung');
  appendThreadChat(pid, tid, { role: 'assistant', tool: t.toolLabel, source: by, text: body, files: saved });
  return updateThread(pid, tid, { status: 'done', seen: false, result: { text: body.slice(0, 20000), at: now(), files: saved } });
}

export function markThreadSeen(pid, tid) {
  const t = getThread(pid, tid);
  if (t.status === 'done' && !t.seen) return updateThread(pid, tid, { seen: true, status: 'idle' });
  return t;
}

/** Đặt một câu trả lời làm KẾT QUẢ của luồng (mặc định là câu trả lời cuối). */
export function setThreadResult(pid, tid, at) {
  const msg = readThreadChat(pid, tid).find((m) => m.at === at && m.role === 'assistant');
  if (!msg) throw new Error('Không tìm thấy câu trả lời');
  return updateThread(pid, tid, { result: { text: msg.text.slice(0, 20000), at: msg.at, files: msg.files || [], pinned: true } });
}

/** Gom kết quả mọi luồng thành báo cáo (không gọi AI, 0 token). */
export function collectResults(pid) {
  const p = requireProject(pid);
  const threads = listThreads(pid);
  const jobs = listJobs(pid).filter((j) => j.status === 'done');
  return {
    project: { id: p.id, name: p.name, goal: p.goal },
    threads: threads.map((t) => {
      // Chưa có kết quả ghim: lấy câu trả lời cuối của luồng.
      let result = t.result;
      if (!result?.text) {
        const last = readThreadChat(pid, t.id).filter((m) => m.role === 'assistant' && !m.error).at(-1);
        if (last) result = { text: last.text.slice(0, 20000), at: last.at, files: last.files || [] };
      }
      return { id: t.id, title: t.title, tool: t.toolLabel || t.toolId, status: t.status, tokens: t.tokens || 0, branch: t.worktree ? t.branch : null, result };
    }),
    files: jobs.flatMap((j) => (j.result?.files || []).map((f) => ({ file: f, from: `Việc #${j.n} ${j.title} (${j.toolLabel})` }))),
    totalTokens: threads.reduce((s, t) => s + (t.tokens || 0), 0),
  };
}

export function exportResults(pid) {
  const r = collectResults(pid);
  const lines = [`# Kết quả: ${r.project.name}`, '', `_Tạo lúc ${new Date().toLocaleString('vi-VN')} bởi NuaXospt (không tốn token)._`, r.project.goal ? `\nMục tiêu: ${r.project.goal}` : '', ''];
  for (const t of r.threads) {
    lines.push(`## ${t.title} — ${t.tool}`, '', `Trạng thái: ${THREAD_STATES[t.status] || t.status} · ${t.tokens.toLocaleString('vi-VN')} token${t.branch ? ` · nhánh riêng ${t.branch} (chưa gộp)` : ''}`, '');
    lines.push(t.result?.text ? t.result.text : '_(chưa có kết quả)_', '');
  }
  if (r.files.length) lines.push('## File tài nguyên', '', ...r.files.map((f) => `- ${f.file} — ${f.from}`), '');
  lines.push(`Tổng token các luồng: ${r.totalTokens.toLocaleString('vi-VN')}`);
  const out = path.join(projectDir(pid), 'KET-QUA.md');
  fs.writeFileSync(out, lines.join('\n') + '\n');
  appendLog(pid, 'Xuất báo cáo kết quả các luồng (KET-QUA.md)', 'NuaXospt');
  return out;
}

/** Luồng dán đang chờ câu trả lời (để gắn file vừa tải về). */
export function waitingPasteThreads(listProjects) {
  return listProjects().flatMap((p) => listThreads(p.id).filter((t) => t.mode === 'paste' && t.status === 'waiting').map((t) => ({ ...t, projectId: p.id })));
}

export { CAPABILITIES };
