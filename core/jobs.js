// Việc con (jobs): Điều phối viên hoặc bạn giao một việc cho một công cụ (vẽ ảnh, viết code…).
// Mỗi việc lưu ở projects/<id>/jobs/<n>.json; kết quả (file) lưu vào thư mục tài nguyên của dự án.
import fs from 'node:fs';
import path from 'node:path';
import { projectDir, relayHome } from './paths.js';
import { requireProject, getProject, appendLog, setActivity, slugify } from './store.js';
import { pickTool, getTool } from './tools.js';
import { autopilotSettings } from './autopilot.js';

export const JOB_STATES = {
  queued: 'Chờ chạy',
  approval: 'Chờ bạn duyệt',
  running: 'Đang làm',
  waiting_result: 'Chờ nộp kết quả',
  done: 'Xong',
  failed: 'Lỗi',
  cancelled: 'Đã huỷ',
};
const OPEN = ['queued', 'approval', 'running', 'waiting_result'];

const jobsDir = (projectId) => path.join(projectDir(projectId), 'jobs');
const now = () => new Date().toISOString();

export function parseJobId(jobId) {
  const s = String(jobId || '');
  const i = s.lastIndexOf('#');
  if (i < 1) throw new Error(`Mã việc không hợp lệ: ${jobId} (dạng đúng: <id dự án>#<số>)`);
  return { projectId: s.slice(0, i), n: Number(s.slice(i + 1)) };
}

function jobPath(projectId, n) {
  return path.join(jobsDir(projectId), `${n}.json`);
}

function writeJob(job) {
  fs.mkdirSync(jobsDir(job.projectId), { recursive: true });
  const f = jobPath(job.projectId, job.n);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(job, null, 2) + '\n');
  fs.renameSync(`${f}.tmp`, f);
  return job;
}

export function getJob(jobId) {
  const { projectId, n } = parseJobId(jobId);
  try {
    return JSON.parse(fs.readFileSync(jobPath(projectId, n), 'utf8'));
  } catch {
    throw new Error(`Không tìm thấy việc ${jobId}`);
  }
}

export function listJobs(projectId, { status = null } = {}) {
  const dir = jobsDir(projectId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d+\.json$/.test(f))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((j) => !status || (Array.isArray(status) ? status.includes(j.status) : j.status === status))
    .sort((a, b) => b.n - a.n);
}

/** Mọi việc đang mở của mọi dự án (cho bộ chạy việc). */
export function allOpenJobs(listProjects) {
  return listProjects().flatMap((p) => listJobs(p.id, { status: OPEN }));
}

function nextN(projectId) {
  const dir = jobsDir(projectId);
  if (!fs.existsSync(dir)) return 1;
  return Math.max(0, ...fs.readdirSync(dir).map((f) => Number((f.match(/^(\d+)\.json$/) || [])[1]) || 0)) + 1;
}

/**
 * Giao việc mới. Tự chọn công cụ nếu không chỉ định.
 * Quy tắc tự giao: việc chạy bằng CLI/API thì chạy luôn; việc phải mở app (dán) thì chờ bạn duyệt.
 */
export function createJob(projectId, { title, prompt, capability = null, toolId = null, requestedBy = 'Bạn', autoApprove = false, toolsOpts, threadId = null } = {}) {
  const p = requireProject(projectId);
  if (!String(prompt || '').trim()) throw new Error('Cần mô tả việc cần làm (prompt)');
  let choice = null;
  if (toolId) {
    const t = getTool(toolId, toolsOpts);
    if (!t) throw new Error(`Không có công cụ ${toolId}`);
    const mode = ['cli', 'api', 'paste'].find((m) => t.modes[m]);
    choice = mode ? { tool: t, mode } : null;
    if (!choice) throw new Error(`Công cụ "${t.label}" chưa có cách kết nối nào dùng được (chưa cài CLI, chưa có API key, hoặc tắt dán).`);
  } else {
    choice = pickTool({ capability, tools: toolsOpts?.tools });
  }
  const ap = autopilotSettings();
  const auto = autoApprove || (ap.enabled && ap.autoApproveJobs);
  const n = nextN(p.id);
  const job = {
    id: `${p.id}#${n}`,
    n,
    projectId: p.id,
    title: String(title || prompt).replace(/\s+/g, ' ').trim().slice(0, 120),
    prompt: String(prompt).trim(),
    capability: capability || null,
    toolId: choice?.tool.id || null,
    toolLabel: choice?.tool.label || null,
    mode: choice?.mode || null,
    status: !choice ? 'failed' : choice.mode === 'paste' && !auto ? 'approval' : 'queued',
    requestedBy,
    threadId,
    createdAt: now(),
    updatedAt: now(),
    result: null,
    error: choice ? null : `Không có công cụ nào${capability ? ` có năng lực "${capability}"` : ''} đang dùng được. Vào Kho công cụ để bật hoặc thêm công cụ.`,
  };
  writeJob(job);
  appendLog(p.id, `Giao việc #${job.n} "${job.title}" cho ${job.toolLabel || '(chưa có công cụ)'} (${job.mode || '-'}) · ${JOB_STATES[job.status]}`, requestedBy);
  syncProjectActivity(p.id);
  return job;
}

export function updateJob(jobId, patch) {
  const job = { ...getJob(jobId), ...patch, updatedAt: now() };
  writeJob(job);
  syncProjectActivity(job.projectId);
  return job;
}

export function approveJob(jobId, { toolId = null } = {}) {
  const job = getJob(jobId);
  if (!['approval', 'failed'].includes(job.status)) throw new Error(`Việc #${job.n} không ở trạng thái chờ duyệt`);
  const patch = { status: 'queued', error: null };
  if (toolId) {
    const t = getTool(toolId);
    const mode = t && ['cli', 'api', 'paste'].find((m) => t.modes[m]);
    if (!mode) throw new Error('Công cụ này chưa dùng được');
    Object.assign(patch, { toolId: t.id, toolLabel: t.label, mode });
  }
  appendLog(job.projectId, `Duyệt việc #${job.n}`, 'Bạn');
  return updateJob(jobId, patch);
}

export function cancelJob(jobId, reason = 'Bạn huỷ') {
  const job = getJob(jobId);
  if (!OPEN.includes(job.status)) return job;
  appendLog(job.projectId, `Huỷ việc #${job.n}: ${reason}`, 'NuaXospt');
  return updateJob(jobId, { status: 'cancelled', error: reason, finishedAt: now() });
}

export function failJob(jobId, error) {
  const job = getJob(jobId);
  appendLog(job.projectId, `Việc #${job.n} lỗi: ${String(error).slice(0, 200)}`, 'NuaXospt');
  return updateJob(jobId, { status: 'failed', error: String(error).slice(0, 4000), finishedAt: now() });
}

// ---------- tài nguyên ----------
/** Thư mục lưu kết quả: <thư mục chính>/nuaxospt-assets nếu dự án có thư mục chính, ngược lại trong bộ nhớ dự án. */
export function assetsDir(projectId) {
  const p = getProject(projectId);
  if (p?.workdir && fs.existsSync(p.workdir)) return path.join(p.workdir, 'nuaxospt-assets');
  return path.join(projectDir(projectId), 'assets');
}

function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = slugify(path.basename(name, ext)) || 'ket-qua';
  let f = path.join(dir, `${base}${ext.toLowerCase()}`);
  let i = 2;
  while (fs.existsSync(f)) f = path.join(dir, `${base}-${i++}${ext.toLowerCase()}`);
  return f;
}

/** Lưu file kết quả vào thư mục tài nguyên (chép từ đường dẫn, hoặc ghi từ nội dung). Không bao giờ ghi đè file có sẵn. */
export function saveAsset(projectId, { from = null, name = null, data = null }) {
  const dir = assetsDir(projectId);
  fs.mkdirSync(dir, { recursive: true });
  const dest = uniquePath(dir, name || (from ? path.basename(from) : 'ket-qua.txt'));
  if (from) fs.copyFileSync(from, dest);
  else fs.writeFileSync(dest, data);
  return dest;
}

export function listAssets(projectId) {
  const dirs = [...new Set([assetsDir(projectId), path.join(projectDir(projectId), 'assets')])];
  const out = [];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      const full = path.join(d, f);
      try {
        const s = fs.statSync(full);
        if (s.isFile()) out.push({ path: full, name: f, size: s.size, mtime: s.mtime.toISOString() });
      } catch { /* bỏ qua */ }
    }
  }
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

/** Nộp kết quả cho việc (từ MCP, từ CLI/API, hoặc bạn kéo-thả). files: [{ from } | { name, data }] */
export function submitJobResult(jobId, { text = '', files = [], by = 'AI' } = {}) {
  const job = getJob(jobId);
  if (['done', 'cancelled'].includes(job.status)) throw new Error(`Việc #${job.n} đã ${JOB_STATES[job.status].toLowerCase()}`);
  const saved = files.map((f) => saveAsset(job.projectId, f));
  const result = {
    text: [job.result?.text, String(text || '').trim()].filter(Boolean).join('\n\n').slice(0, 200_000),
    files: [...(job.result?.files || []), ...saved],
  };
  appendLog(job.projectId, `Việc #${job.n} xong (${by})${saved.length ? `: ${saved.map((f) => path.basename(f)).join(', ')}` : ''}`, by);
  return updateJob(jobId, { status: 'done', result, finishedAt: now(), error: null });
}

// ---------- trạng thái dự án theo việc con ----------
export function syncProjectActivity(projectId) {
  const jobs = listJobs(projectId);
  const approval = jobs.find((j) => j.status === 'approval');
  const waiting = jobs.find((j) => j.status === 'waiting_result');
  const running = jobs.find((j) => ['running', 'queued'].includes(j.status));
  try {
    if (approval) setActivity(projectId, 'waiting', `Chờ bạn duyệt việc #${approval.n}: ${approval.title}`);
    else if (waiting) setActivity(projectId, 'waiting', `Chờ nộp kết quả việc #${waiting.n} (${waiting.toolLabel})`);
    else if (running) setActivity(projectId, 'working', `${running.toolLabel || 'Công cụ'} đang làm việc #${running.n}`);
  } catch { /* dự án đã bị xoá */ }
}

export function jobsSummary(projectId, { max = 10 } = {}) {
  const jobs = listJobs(projectId).slice(0, max);
  if (!jobs.length) return '';
  return jobs
    .map((j) => `- #${j.n} [${JOB_STATES[j.status]}] ${j.title} → ${j.toolLabel || '?'}${j.result?.files?.length ? ` · file: ${j.result.files.join(', ')}` : ''}${j.error ? ` · lỗi: ${j.error.slice(0, 120)}` : ''}`)
    .join('\n');
}

// ---------- nhật ký hành động toàn máy ----------
export function logAction(text, { projectId = null, agent = 'NuaXospt' } = {}) {
  const line = `- [${now()}] (${agent}) ${String(text).replace(/\n+/g, ' ')}\n`;
  fs.mkdirSync(relayHome(), { recursive: true });
  fs.appendFileSync(path.join(relayHome(), 'ACTIONS.md'), line);
  if (projectId) {
    try { appendLog(projectId, `⚙︎ ${text}`, agent); } catch { /* bỏ qua */ }
  }
}
