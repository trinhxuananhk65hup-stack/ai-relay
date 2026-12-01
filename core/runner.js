// Bộ chạy: gọi công cụ AI bằng CLI chạy nền, bằng API key, hoặc dán vào app trên Mac.
// Mọi tiến trình con được ghi lại để nút "Dừng tất cả" dừng được ngay.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { looksExhausted } from './tools.js';

// ---------- tiến trình đang chạy (cho nút Dừng tất cả & Ngắt riêng một luồng) ----------
const running = new Set();
const byKey = new Map();
const aborted = new WeakSet();

export function stopProcess(key) {
  const c = byKey.get(key);
  if (!c) return false;
  aborted.add(c);
  try {
    c.kill('SIGTERM');
    return true;
  } catch {
    return false;
  }
}

export function stopAllProcesses() {
  let n = 0;
  for (const c of running) {
    aborted.add(c);
    try {
      c.kill('SIGTERM');
      n++;
    } catch { /* đã dừng */ }
  }
  running.clear();
  byKey.clear();
  return n;
}
export const runningCount = () => running.size;

// ---------- bộ chuyển đổi cho từng CLI ----------
// build: dựng tham số; parse: đọc kết quả (JSON) => { ok, text, conversation, usage }
export const CLI_ADAPTERS = {
  agy: {
    build: ({ prompt, model, conversation, cwd }) => [
      '-p', prompt, '--output-format', 'json', '--dangerously-skip-permissions',
      ...(model ? ['--model', model] : []),
      ...(conversation ? ['--conversation', conversation] : []),
      ...(cwd ? ['--add-dir', cwd] : []),
    ],
    parse: (out) => {
      const j = lastJson(out);
      if (!j) return { ok: false, text: out.trim() };
      return { ok: j.status === 'SUCCESS', text: String(j.response || j.error || '').trim(), conversation: j.conversation_id || null, usage: j.usage || null };
    },
  },
  claude: {
    build: ({ prompt, model, conversation }) => [
      '-p', prompt, '--output-format', 'json', '--dangerously-skip-permissions',
      ...(model ? ['--model', model] : []),
      ...(conversation ? ['--resume', conversation] : []),
    ],
    parse: (out) => {
      const j = lastJson(out);
      if (!j) return { ok: false, text: out.trim() };
      return { ok: !j.is_error, text: String(j.result || '').trim(), conversation: j.session_id || null, usage: j.usage || null };
    },
  },
  codex: {
    // codex exec in JSONL sự kiện; tiếp tục phiên bằng "exec resume <id>".
    build: ({ prompt, model, conversation }) => [
      'exec', ...(conversation ? ['resume', conversation] : []), '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox',
      ...(model ? ['-m', model] : []), prompt,
    ],
    parse: (out) => {
      let text = '';
      let conv = null;
      for (const line of out.split('\n')) {
        try {
          const e = JSON.parse(line);
          conv = e.thread_id || e.session_id || conv;
          const t = e.item?.text || e.msg?.message || (e.type === 'agent_message' ? e.message : null);
          if (t) text = t;
        } catch { /* không phải JSON */ }
      }
      return { ok: !!text, text: text || out.trim(), conversation: conv };
    },
  },
  gemini: {
    build: ({ prompt, model }) => ['-p', prompt, '--output-format', 'json', '--yolo', ...(model ? ['-m', model] : [])],
    parse: (out) => {
      const j = lastJson(out);
      if (!j) return { ok: !!out.trim(), text: out.trim() };
      return { ok: !j.error, text: String(j.response || j.error?.message || '').trim(), conversation: null, usage: j.stats || null };
    },
  },
};

function lastJson(out) {
  const s = String(out || '').trim();
  try {
    return JSON.parse(s);
  } catch { /* thử dòng cuối */ }
  const lines = s.split('\n').reverse();
  for (const l of lines) {
    try {
      const j = JSON.parse(l);
      if (j && typeof j === 'object') return j;
    } catch { /* tiếp */ }
  }
  const m = s.match(/\{[\s\S]*\}$/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch { /* bỏ qua */ }
  }
  return null;
}

/**
 * Chạy một lượt CLI. Trả về { ok, text, conversation, exhausted, error, stdout, stderr, code }.
 * cli: tên lệnh (agy, claude, codex, gemini); bin: đường dẫn đầy đủ của lệnh.
 */
export function runCli({ cli, bin, prompt, model = '', conversation = null, cwd = null, timeoutMs = 20 * 60_000, env = {}, key = null }) {
  const ad = CLI_ADAPTERS[cli];
  if (!ad) return Promise.resolve({ ok: false, error: `Chưa hỗ trợ chạy nền với "${cli}"` });
  if (!bin) return Promise.resolve({ ok: false, error: `Không tìm thấy lệnh "${cli}" trên máy. Cài công cụ này hoặc tắt trong Kho công cụ.` });
  const args = ad.build({ prompt, model, conversation, cwd });
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let done = false;
    const child = spawn(bin, args, { cwd: cwd && fs.existsSync(cwd) ? cwd : undefined, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    if (key) byKey.set(key, child);
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* bỏ qua */ }
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const finish = (code, err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      running.delete(child);
      if (key && byKey.get(key) === child) byKey.delete(key);
      const parsed = ad.parse(stdout);
      const all = `${parsed.text || ''}\n${stderr}`;
      const ok = code === 0 && parsed.ok;
      resolve({
        ...parsed,
        ok,
        aborted: aborted.has(child),
        code,
        stdout: stdout.slice(-20000),
        stderr: stderr.slice(-8000),
        exhausted: !ok && !aborted.has(child) && looksExhausted(all),
        error: ok ? null : (err?.message || parsed.text || stderr || `Lệnh kết thúc với mã ${code}`).slice(-3000),
      });
    };
    child.on('error', (e) => finish(-1, e));
    child.on('close', (code, signal) => finish(signal ? -1 : code, signal ? new Error(`Đã dừng (${signal})`) : null));
  });
}

// ---------- API ----------
async function postJson(url, body, headers, fetchImpl) {
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await r.text();
  let j = null;
  try {
    j = JSON.parse(text);
  } catch { /* không phải JSON */ }
  if (!r.ok) {
    const msg = j?.error?.message || text.slice(0, 500) || `HTTP ${r.status}`;
    const e = new Error(`${r.status}: ${msg}`);
    e.exhausted = r.status === 429 || looksExhausted(msg);
    throw e;
  }
  return j;
}

/**
 * Gọi API của nhà cung cấp. kind: 'image' hoặc 'text'.
 * Trả về { text, files: [{ name, data: Buffer }] }.
 */
export async function callApi({ provider, key, kind, prompt, model = '', fetchImpl = globalThis.fetch }) {
  if (!key) throw new Error('Chưa có API key');
  if (provider === 'openai') {
    const h = { authorization: `Bearer ${key}` };
    if (kind === 'image') {
      const j = await postJson('https://api.openai.com/v1/images/generations', { model: model || 'gpt-image-1', prompt, size: '1024x1024', n: 1 }, h, fetchImpl);
      const files = (j.data || []).filter((d) => d.b64_json).map((d, i) => ({ name: `anh-${i + 1}.png`, data: Buffer.from(d.b64_json, 'base64') }));
      const urls = (j.data || []).filter((d) => d.url).map((d) => d.url);
      return { text: urls.length ? `Ảnh: ${urls.join(' ')}` : '', files };
    }
    const j = await postJson('https://api.openai.com/v1/chat/completions', { model: model || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }] }, h, fetchImpl);
    return { text: j.choices?.[0]?.message?.content || '', files: [] };
  }
  if (provider === 'gemini') {
    const m = model || (kind === 'image' ? 'gemini-2.5-flash-image' : 'gemini-2.5-flash');
    const j = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, { contents: [{ parts: [{ text: prompt }] }] }, { 'x-goog-api-key': key }, fetchImpl);
    const parts = j.candidates?.[0]?.content?.parts || [];
    const files = parts.filter((p) => p.inlineData?.data).map((p, i) => ({ name: `anh-${i + 1}.${(p.inlineData.mimeType || 'image/png').split('/')[1] || 'png'}`, data: Buffer.from(p.inlineData.data, 'base64') }));
    return { text: parts.filter((p) => p.text).map((p) => p.text).join('\n'), files };
  }
  throw new Error(`Chưa hỗ trợ API của ${provider}`);
}

// ---------- tiện ích theo dõi file mới ----------
export function snapshotDir(dir) {
  const m = new Map();
  if (!dir || !fs.existsSync(dir)) return m;
  for (const f of fs.readdirSync(dir)) {
    try {
      m.set(f, fs.statSync(path.join(dir, f)).mtimeMs);
    } catch { /* bỏ qua */ }
  }
  return m;
}

export function newFiles(dir, before) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => !f.startsWith('.'))
    .filter((f) => {
      try {
        const st = fs.statSync(path.join(dir, f));
        return st.isFile() && (!before.has(f) || before.get(f) !== st.mtimeMs);
      } catch {
        return false;
      }
    })
    .map((f) => path.join(dir, f));
}

/** File tải về đã xong (bỏ file tạm của trình duyệt). */
export const isFinishedDownload = (name) => !/\.(crdownload|download|part|partial|tmp)$/i.test(name) && !name.startsWith('.');
