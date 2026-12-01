// Điều phối: chạy việc con bằng công cụ phù hợp, và chat với Điều phối viên (bộ não chạy nền) của từng dự án.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir } from './paths.js';
import { getProject, requireProject, updateProject, appendLog, setActivity, readProjectDocs, tailLines, PROJECT_CATEGORIES } from './store.js';
import { listTools, getTool, setToolStatus, pickTool, CAPABILITIES, looksExhausted } from './tools.js';
import { getJob, updateJob, failJob, submitJobResult, assetsDir, listJobs, createJob, jobsSummary, logAction, JOB_STATES } from './jobs.js';
import { runCli, callApi, snapshotDir, newFiles } from './runner.js';
import { tasksSummary, nextTask } from './tasks.js';
import { takeCheckpoint, changesSince } from './checkpoints.js';
import { recordUsage } from './usage.js';

const now = () => new Date().toISOString();

// ---------- chạy một việc con ----------

function jobPrompt(job, p, assets) {
  return [
    `[NuaXospt] Việc #${job.n} của dự án "${p.name}"${p.goal ? ` (mục tiêu: ${p.goal})` : ''}.`,
    '',
    job.prompt,
    '',
    `Lưu MỌI file kết quả (ảnh, video, âm thanh, tài liệu) vào thư mục: ${assets}`,
    'Không xoá hay ghi đè file có sẵn. Cuối câu trả lời, liệt kê đường dẫn các file đã tạo.',
  ].join('\n');
}

function pastePrompt(job, p, tool) {
  const tail = tool.mcpApp
    ? `Khi xong, dùng công cụ nuaxospt gọi submit_result với job_id "${job.id}" (kèm nội dung chữ và đường dẫn file nếu có).`
    : job.capability === 'image' || job.capability === 'video'
      ? 'Khi tạo xong, hãy hiển thị kết quả để tôi bấm Tải xuống.'
      : '';
  return [`[NuaXospt] Việc #${job.n} cho dự án "${p.name}":`, '', job.prompt, tail ? `\n${tail}` : ''].join('\n').trim();
}

/**
 * Chạy một việc đang ở trạng thái "Chờ chạy".
 * deps: { findCli, getSecret, paste(appId, text) => {ok, error}, fetchImpl }
 */
export async function executeJob(jobId, deps) {
  let job = getJob(jobId);
  if (job.status !== 'queued') return job;
  const p = requireProject(job.projectId);
  const tool = getTool(job.toolId, { cliFinder: deps.findCli });
  if (!tool) return failJob(jobId, `Không còn công cụ ${job.toolId}`);
  job = updateJob(jobId, { status: 'running', startedAt: now() });
  const assets = assetsDir(p.id);
  fs.mkdirSync(assets, { recursive: true });
  try {
    if (job.mode === 'cli') {
      const before = snapshotDir(assets);
      const cp = await safeCheckpoint(p, `việc #${job.n}`);
      logAction(`Chạy ${tool.label} (CLI) cho việc #${job.n}`, { projectId: p.id });
      const r = await runCli({ cli: tool.cli, bin: tool.cliPath, prompt: jobPrompt(job, p, assets), model: tool.model, cwd: p.workdir || projectDir(p.id) });
      recordUsage(tool.id, r.usage, { projectId: p.id, kind: 'job' });
      if (!r.ok) return handleFailure(job, tool, r.error, r.exhausted, deps);
      const files = newFiles(assets, before);
      const changes = cp ? await safeChanges(p.id, cp) : [];
      job = updateJob(jobId, { result: { text: r.text, files }, checkpoint: cp, changes });
      return submitJobResult(jobId, { text: '', files: [], by: tool.label });
    }
    if (job.mode === 'api') {
      const key = deps.getSecret(`api:${tool.api}`);
      logAction(`Gọi API ${tool.api} cho việc #${job.n}`, { projectId: p.id });
      const kind = ['image'].includes(job.capability) ? 'image' : 'text';
      const r = await callApi({ provider: tool.api, key, kind, prompt: job.prompt, model: tool.model, fetchImpl: deps.fetchImpl });
      return submitJobResult(jobId, { text: r.text, files: r.files.map((f) => ({ name: `viec-${job.n}-${f.name}`, data: f.data })), by: `${tool.label} (API)` });
    }
    if (job.mode === 'paste') {
      const text = pastePrompt(job, p, tool);
      logAction(`Mở ${tool.appLabel || tool.label}, dán và gửi việc #${job.n}`, { projectId: p.id });
      const r = await deps.paste(tool.app, text);
      if (!r?.ok) {
        return updateJob(jobId, { status: 'waiting_result', pastedAt: now(), note: `Chưa tự gửi được (${r?.error || 'lỗi'}). Lời nhắn đã ở bộ nhớ tạm, hãy dán tay vào ${tool.label}.`, pasteText: text });
      }
      return updateJob(jobId, { status: 'waiting_result', pastedAt: now(), pasteText: text, note: tool.mcpApp ? `${tool.label} sẽ tự nộp kết quả qua cầu nối.` : `Đã gửi vào ${tool.label}. Bấm Tải xuống trong ${tool.label} (NuaXospt tự bắt file trong Downloads) hoặc kéo kết quả vào đây.` });
    }
    return failJob(jobId, `Cách chạy không hợp lệ: ${job.mode}`);
  } catch (e) {
    return handleFailure(job, tool, e.message || String(e), !!e.exhausted || looksExhausted(e.message), deps);
  }
}

/** Lỗi: nếu do hết token thì đánh dấu công cụ và đề xuất công cụ thay thế (chờ bạn xác nhận). */
function handleFailure(job, tool, error, exhausted, deps) {
  if (!exhausted) return failJob(job.id, error);
  setToolStatus(tool.id, 'exhausted', String(error).slice(0, 200));
  const alt = pickTool({ capability: job.capability, exclude: [tool.id], tools: listTools({ cliFinder: deps.findCli }) });
  appendLog(job.projectId, `${tool.label} hết token khi làm việc #${job.n}${alt ? `; đề xuất chuyển sang ${alt.tool.label}` : ''}`, 'NuaXospt');
  return updateJob(job.id, {
    status: 'approval',
    error: `${tool.label} đã hết token. ${alt ? `Đề xuất chuyển sang ${alt.tool.label} — bấm Duyệt để chạy lại bằng công cụ này.` : 'Chưa có công cụ thay thế đang dùng được.'}`,
    suggestTool: alt ? { id: alt.tool.id, label: alt.tool.label, mode: alt.mode } : null,
  });
}

// Mốc kiểm tra thư mục chính trước khi AI làm (để xem thay đổi và hoàn tác). Lỗi chụp mốc không chặn công việc.
async function safeCheckpoint(p, label) {
  try {
    return await takeCheckpoint(p.id, p.workdir, label);
  } catch {
    return null;
  }
}
async function safeChanges(projectId, cp) {
  try {
    return (await changesSince(projectId, cp)).slice(0, 500);
  } catch {
    return [];
  }
}

// ---------- chat với Điều phối viên ----------

export const chatPath = (projectId) => path.join(projectDir(projectId), 'chat.jsonl');

export function readChat(projectId, { limit = 200 } = {}) {
  try {
    return fs.readFileSync(chatPath(projectId), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).slice(-limit);
  } catch {
    return [];
  }
}

function appendChat(projectId, msg) {
  const m = { at: now(), ...msg };
  fs.mkdirSync(projectDir(projectId), { recursive: true });
  fs.appendFileSync(chatPath(projectId), JSON.stringify(m) + '\n');
  return m;
}

/** Điều phối viên của dự án: công cụ CLI có năng lực "điều phối" (chọn theo từng dự án). */
export function orchestratorFor(p, tools) {
  const want = p.orchestrator?.toolId;
  const list = tools.filter((t) => t.capabilities.includes('orchestrate') && t.modes.cli);
  const t = (want && list.find((x) => x.id === want)) || list.find((x) => x.status.state !== 'exhausted') || list[0] || null;
  return t ? { tool: t, model: p.orchestrator?.model || t.model || '' } : null;
}

function preamble(p, tools, me) {
  const docs = readProjectDocs(p.id);
  const toolLines = tools
    .filter((t) => t.available)
    .map((t) => `- ${t.id}: ${t.label} · năng lực: ${t.capabilities.map((c) => CAPABILITIES[c]).join(', ')} · cách chạy: ${Object.entries(t.modes).filter(([, v]) => v).map(([k]) => k).join('/')} · ${t.status.state === 'exhausted' ? 'HẾT TOKEN' : 'sẵn sàng'}`);
  return [
    `Bạn là ĐIỀU PHỐI VIÊN của dự án "${p.name}" (id: ${p.id}) trong NuaXospt — trung tâm điều phối dự án trên Mac của người dùng.`,
    'Người dùng chỉ chat với bạn trong NuaXospt. Nhiệm vụ: hiểu yêu cầu, tự làm phần bạn làm tốt (code, viết, sửa file trong thư mục dự án), và GIAO VIỆC CON cho công cụ khác khi cần năng lực bạn không có (ví dụ tạo ảnh, tạo video, giọng nói) hoặc khi người dùng chỉ định công cụ.',
    '',
    'Cách giao việc con (chọn một):',
    `1) Công cụ MCP "nuaxospt": delegate(project="${p.id}", prompt, capability, tool?) rồi get_job / list_jobs để xem kết quả; get_tasks / add_task / update_task để cập nhật tiến độ; query_history để tra lịch sử.`,
    '2) Nếu không có công cụ MCP, viết trong câu trả lời một khối:',
    '```nuaxospt',
    '{"delegate": {"title": "Vẽ ảnh nền", "capability": "image", "tool": "chatgpt", "prompt": "Mô tả chi tiết…"}}',
    '```',
    '   (có thể thêm {"add_task": {"text": "…", "milestone": "…"}} hoặc {"done_task": 3}). NuaXospt sẽ thực hiện và báo kết quả cho bạn ở lượt sau.',
    'Việc giao cho app phải mở (dán vào ChatGPT, Claude Desktop…) sẽ chờ người dùng duyệt; việc CLI/API chạy ngay. Kết quả file được lưu ở thư mục tài nguyên của dự án, bạn dùng trực tiếp đường dẫn đó.',
    '',
    'Quy tắc an toàn: chỉ sửa file trong thư mục của dự án; KHÔNG xoá file/thư mục, không ghi đè file quan trọng, không gửi tin nhắn/email ra ngoài, không thanh toán khi chưa hỏi người dùng. Không bao giờ in ra API key hay mật khẩu.',
    'Trả lời ngắn gọn bằng tiếng Việt: đã làm gì, đã giao việc gì cho ai, cần người dùng làm gì.',
    '',
    `Bạn đang chạy bằng: ${me.tool.label}${me.model ? ` (model ${me.model})` : ''}.`,
    `Thư mục chính: ${p.workdir || '(chưa gắn)'}${p.folders.length > 1 ? `; thư mục phụ: ${p.folders.filter((f) => !f.primary).map((f) => f.path).join(', ')}` : ''}`,
    `Thư mục tài nguyên (kết quả việc con): ${assetsDir(p.id)}`,
    `Loại dự án: ${PROJECT_CATEGORIES[p.category]}${p.goal ? ` · Mục tiêu: ${p.goal}` : ''}`,
    '',
    'Công cụ đang có:',
    ...toolLines,
    '',
    '## Công việc',
    tasksSummary(p.id) || '(chưa có)',
    (() => {
      const nt = nextTask(p.id);
      return nt ? `Việc tiếp theo nên làm: #${nt.n} ${nt.text} (${nt.milestone})` : '';
    })(),
    '',
    '## Việc con gần đây',
    jobsSummary(p.id) || '(chưa có)',
    '',
    '## Bàn giao gần nhất (STATE.md)',
    docs.state.trim().slice(0, 6000),
    '',
    '## Nhật ký gần đây',
    tailLines(docs.log, 12),
  ].join('\n');
}

/** Đọc các khối ```nuaxospt {...}``` trong câu trả lời và thực hiện (giao việc, thêm/tick công việc). */
export function applyDirectives(projectId, text, deps = {}) {
  const out = { jobs: [], tasks: [] };
  const re = /```nuaxospt\s*\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    let d;
    try {
      d = JSON.parse(m[1]);
    } catch {
      continue;
    }
    for (const item of Array.isArray(d) ? d : [d]) {
      try {
        if (item.delegate) {
          const x = item.delegate;
          out.jobs.push(createJob(projectId, { title: x.title, prompt: x.prompt, capability: x.capability || null, toolId: x.tool || null, requestedBy: deps.threadId ? 'Luồng' : 'Điều phối viên', threadId: deps.threadId || null, toolsOpts: deps.toolsOpts }));
        }
        if (item.add_task && deps.tasks) out.tasks.push(deps.tasks.addTask(projectId, item.add_task.text, { milestone: item.add_task.milestone }, 'Điều phối viên'));
        if (item.done_task && deps.tasks) out.tasks.push(deps.tasks.setTaskDone(projectId, item.done_task, true, 'Điều phối viên'));
      } catch (e) {
        out.error = e.message;
      }
    }
  }
  return out;
}

const stripDirectives = (t) => String(t || '').replace(/```nuaxospt\s*\n[\s\S]*?```/g, '').trim();

/**
 * Gửi một tin nhắn cho Điều phối viên của dự án và chờ trả lời.
 * deps: { findCli, ensureBridge(toolId), tasks }
 */
export async function sendChat(projectId, text, deps, { system = false } = {}) {
  const p = requireProject(projectId);
  const tools = listTools({ cliFinder: deps.findCli });
  const me = orchestratorFor(p, tools);
  appendChat(p.id, { role: system ? 'system' : 'user', text });
  if (!me) {
    const msg = appendChat(p.id, { role: 'assistant', error: true, text: 'Chưa có Điều phối viên nào dùng được. Cần một công cụ CLI có năng lực "Điều phối" (Antigravity CLI, Claude Code, Codex, Gemini CLI) đã cài trên máy. Vào Kho công cụ để kiểm tra.' });
    return { ok: false, message: msg };
  }
  if (deps.ensureBridge) {
    try { await deps.ensureBridge(me.tool.id); } catch { /* vẫn chạy được bằng khối ```nuaxospt``` */ }
  }
  const sessions = p.orchestratorSessions || {};
  const conv = sessions[me.tool.id] || null;
  const started = now();
  setActivity(p.id, 'working', `Điều phối viên (${me.tool.label}) đang làm`);
  const prompt = conv ? text : `${preamble(p, tools, me)}\n\n---\nTin nhắn của người dùng:\n${text}`;
  const cp = await safeCheckpoint(p, 'lượt chat');
  logAction(`Điều phối viên ${me.tool.label} nhận tin nhắn`, { projectId: p.id });
  let r = await runCli({ cli: me.tool.cli, bin: me.tool.cliPath, prompt, model: me.model, conversation: conv, cwd: p.workdir || projectDir(p.id) });
  // Phiên cũ hỏng/hết hạn: thử lại bằng phiên mới (kèm đầy đủ ngữ cảnh).
  if (!r.ok && conv && !r.exhausted && /conversation|session|not found|resume/i.test(r.error || '')) {
    r = await runCli({ cli: me.tool.cli, bin: me.tool.cliPath, prompt: `${preamble(p, tools, me)}\n\n---\nTin nhắn của người dùng:\n${text}`, model: me.model, cwd: p.workdir || projectDir(p.id) });
  }
  if (!r.ok) {
    if (r.exhausted) {
      setToolStatus(me.tool.id, 'exhausted', String(r.error).slice(0, 200));
      const alt = orchestratorFor({ ...p, orchestrator: null }, listTools({ cliFinder: deps.findCli }).map((t) => (t.id === me.tool.id ? { ...t, status: { state: 'exhausted' } } : t)));
      const altOk = alt && alt.tool.id !== me.tool.id && alt.tool.status.state !== 'exhausted' ? alt : null;
      updateProject(p.id, { switchSuggestion: { from: me.tool.id, fromLabel: me.tool.label, to: altOk?.tool.id || null, toLabel: altOk?.tool.label || null, at: now(), pendingText: system ? null : text } });
      setActivity(p.id, 'waiting', `${me.tool.label} hết token${altOk ? ` — đề xuất chuyển sang ${altOk.tool.label}` : ''}`);
      const msg = appendChat(p.id, { role: 'assistant', error: true, tool: me.tool.label, text: `${me.tool.label} đã hết token.${altOk ? ` Đề xuất chuyển Điều phối viên sang **${altOk.tool.label}**. Bấm "Chuyển" để tiếp tục với tin nhắn vừa rồi.` : ' Chưa có công cụ điều phối nào khác dùng được.'}` });
      return { ok: false, exhausted: true, message: msg };
    }
    setActivity(p.id, 'waiting', `Điều phối viên lỗi: ${String(r.error).slice(0, 80)}`);
    const msg = appendChat(p.id, { role: 'assistant', error: true, tool: me.tool.label, text: `Lỗi khi chạy ${me.tool.label}: ${String(r.error).slice(0, 1500)}` });
    return { ok: false, message: msg };
  }
  recordUsage(me.tool.id, r.usage, { projectId: p.id, kind: 'chat' });
  if (r.conversation) updateProject(p.id, { orchestratorSessions: { ...sessions, [me.tool.id]: r.conversation } });
  const changes = cp ? await safeChanges(p.id, cp) : [];
  const applied = applyDirectives(p.id, r.text, { tasks: deps.tasks });
  const jobsThisTurn = listJobs(p.id).filter((j) => j.createdAt >= started).map((j) => ({ id: j.id, n: j.n, title: j.title, tool: j.toolLabel, status: j.status }));
  const msg = appendChat(p.id, { role: 'assistant', tool: me.tool.label, model: me.model || null, text: stripDirectives(r.text) || '(đã thực hiện)', jobs: jobsThisTurn, usage: r.usage || null, checkpoint: changes.length ? cp : null, changes });
  if (!listJobs(p.id, { status: ['approval', 'waiting_result', 'running', 'queued'] }).length) setActivity(p.id, 'done', `Điều phối viên đã trả lời`);
  if (applied.error) appendLog(p.id, `Không thực hiện được lệnh của Điều phối viên: ${applied.error}`, 'NuaXospt');
  return { ok: true, message: msg };
}

/** Bạn bấm "Chuyển": đổi Điều phối viên sang công cụ đề xuất và gửi lại tin nhắn đang dở (kèm bàn giao tóm tắt từ lịch sử chat). */
export async function acceptSwitch(projectId, deps, toolId = null) {
  const p = requireProject(projectId);
  const s = p.switchSuggestion;
  const to = toolId || s?.to;
  if (!to) throw new Error('Không có công cụ để chuyển sang');
  updateProject(p.id, { orchestrator: { toolId: to, model: '' }, switchSuggestion: null });
  appendLog(p.id, `Chuyển Điều phối viên từ ${s?.fromLabel || '?'} sang ${getTool(to, { cliFinder: deps.findCli })?.label || to}`, 'Bạn');
  const recent = readChat(p.id, { limit: 12 }).filter((m) => !m.error).map((m) => `${m.role === 'user' ? 'Người dùng' : m.role === 'system' ? 'NuaXospt' : 'Điều phối viên'}: ${String(m.text).slice(0, 1500)}`).join('\n');
  const text = `[NuaXospt] Bạn tiếp nhận vai trò Điều phối viên từ ${s?.fromLabel || 'công cụ trước'} (đã hết token). Các trao đổi gần nhất:\n${recent}\n\n${s?.pendingText ? `Tin nhắn chưa được trả lời của người dùng:\n${s.pendingText}` : 'Hãy tiếp tục công việc đang dở.'}`;
  return sendChat(p.id, text, deps, { system: true });
}

/** Báo cho Điều phối viên khi việc con nó giao đã xong/lỗi, để nó làm tiếp (tự động). */
export function jobUpdateMessage(jobs) {
  return [
    '[NuaXospt] Cập nhật việc con:',
    ...jobs.map((j) => `- #${j.n} "${j.title}" (${j.toolLabel}): ${JOB_STATES[j.status]}${j.result?.files?.length ? ` · file: ${j.result.files.join(', ')}` : ''}${j.result?.text ? ` · kết quả: ${j.result.text.slice(0, 1500)}` : ''}${j.error ? ` · lỗi: ${j.error.slice(0, 300)}` : ''}`),
    'Hãy dùng kết quả để làm tiếp. Nếu đã xong toàn bộ yêu cầu, báo ngắn gọn cho người dùng.',
  ].join('\n');
}
