// Đọc lịch sử phiên và mức dùng của Claude Code và Codex lưu sẵn trên máy.
// Chỉ đọc file, không gọi mạng, không đụng tới thông tin đăng nhập.
import fs from 'node:fs';
import path from 'node:path';
import { userHome } from './paths.js';

export const claudeProjectsDir = () => path.join(userHome(), '.claude', 'projects');
export const codexSessionsDir = () => path.join(userHome(), '.codex', 'sessions');

const LIMIT_RE = /(usage limit|limit reached|rate limit|approaching (your )?(usage )?limit|hết (lượt|hạn mức)|5-hour limit|weekly limit)/i;

function walkJsonl(dir, maxDepth = 5) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > maxDepth || !fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.name.endsWith('.jsonl')) {
        try {
          out.push({ file: full, mtimeMs: fs.statSync(full).mtimeMs });
        } catch {
          /* bỏ qua file đang bị xoá */
        }
      }
    }
  };
  walk(dir, 0);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function readJsonl(file, { maxBytes = 8_000_000 } = {}) {
  let text;
  try {
    const st = fs.statSync(file);
    if (st.size > maxBytes) {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(maxBytes);
      fs.readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
      fs.closeSync(fd);
      text = buf.toString('utf8');
      text = text.slice(text.indexOf('\n') + 1);
    } else text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      /* dòng hỏng */
    }
  }
  return rows;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => {
      if (typeof b === 'string') return b;
      if (b.type === 'text' || b.type === 'input_text' || b.type === 'output_text') return b.text || '';
      if (b.type === 'tool_use') return `[dùng công cụ ${b.name}]`;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

const samePath = (a, b) => a && b && path.resolve(a).replace(/\/+$/, '') === path.resolve(b).replace(/\/+$/, '');

// ---------- Claude Code ----------

export function parseClaudeSession(file) {
  const rows = readJsonl(file);
  let cwd = null;
  let sessionId = path.basename(file, '.jsonl');
  const messages = [];
  const warnings = [];
  const files = new Set();
  for (const r of rows) {
    if (r.cwd && !cwd) cwd = r.cwd;
    if (r.type === 'assistant' && Array.isArray(r.message?.content)) {
      for (const b of r.message.content) {
        const f = b?.type === 'tool_use' && (b.input?.file_path || b.input?.notebook_path);
        if (f) files.add(f);
      }
    }
    if (r.sessionId) sessionId = r.sessionId;
    if ((r.type === 'user' || r.type === 'assistant') && r.message) {
      if (r.isMeta) continue;
      const content = r.message.content;
      // Bỏ qua kết quả công cụ (rất dài, ít giá trị cho bàn giao).
      if (Array.isArray(content) && content.every((b) => b.type === 'tool_result')) continue;
      const text = textOf(content).trim();
      if (!text) continue;
      messages.push({ role: r.message.role || r.type, text, at: r.timestamp || null });
      if (r.type === 'assistant' && LIMIT_RE.test(text) && text.length < 400) warnings.push({ text, at: r.timestamp || null });
    } else if (r.type === 'system' && typeof r.content === 'string' && LIMIT_RE.test(r.content)) {
      warnings.push({ text: r.content, at: r.timestamp || null });
    }
  }
  return { tool: 'claude-code', file, sessionId, cwd, messages, warnings, files: [...files] };
}

export function listClaudeSessions({ cwd = null, limit = 20 } = {}) {
  const files = walkJsonl(claudeProjectsDir(), 2);
  const out = [];
  for (const f of files) {
    if (out.length >= limit) break;
    const s = parseClaudeSession(f.file);
    if (cwd && !samePath(s.cwd, cwd)) continue;
    out.push({ ...s, mtimeMs: f.mtimeMs });
  }
  return out;
}

// ---------- Codex ----------

const t_isCall = (r) => r.type === 'response_item' && ['function_call', 'custom_tool_call', 'local_shell_call'].includes(r.payload?.type);

export function parseCodexSession(file) {
  const rows = readJsonl(file);
  let cwd = null;
  let sessionId = path.basename(file, '.jsonl');
  let rateLimits = null;
  let rateLimitsAt = null;
  const messages = [];
  const warnings = [];
  const files = new Set();
  for (const r of rows) {
    const p = r.payload || r;
    if (t_isCall(r)) {
      const raw = String(p.arguments ?? p.input ?? '');
      for (const m of raw.matchAll(/\*\*\* (?:Add|Update|Delete) File: ([^\n"\\]+)/g)) files.add(m[1].trim());
    }
    const t = r.type;
    if (t === 'session_meta' || p.type === 'session_meta') {
      cwd = p.cwd || p.meta?.cwd || cwd;
      sessionId = p.id || p.meta?.id || sessionId;
    } else if (t === 'turn_context' && p.cwd) {
      cwd = cwd || p.cwd;
    } else if (t === 'event_msg' && p.type === 'token_count') {
      if (p.rate_limits) {
        rateLimits = p.rate_limits;
        rateLimitsAt = r.timestamp || null;
      }
    } else if (t === 'event_msg' && p.type === 'error' && LIMIT_RE.test(p.message || '')) {
      warnings.push({ text: p.message, at: r.timestamp || null });
    } else if (t === 'response_item' && p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
      const text = textOf(p.content).trim();
      if (!text || text.startsWith('<environment_context>') || text.startsWith('<user_instructions>')) continue;
      messages.push({ role: p.role, text, at: r.timestamp || null });
    }
  }
  return { tool: 'codex', file, sessionId, cwd, messages, warnings, rateLimits, rateLimitsAt, files: [...files] };
}

export function listCodexSessions({ cwd = null, limit = 20 } = {}) {
  const files = walkJsonl(codexSessionsDir(), 4);
  const out = [];
  for (const f of files) {
    if (out.length >= limit) break;
    const s = parseCodexSession(f.file);
    if (cwd && !samePath(s.cwd, cwd)) continue;
    out.push({ ...s, mtimeMs: f.mtimeMs });
  }
  return out;
}

// ---------- Mức dùng ----------

/**
 * Mức dùng hiện tại của tài khoản Codex đang đăng nhập (đọc từ phiên gần nhất).
 * Trả về { primary: {usedPercent, windowMinutes, resetsAt}, secondary: {...}, at } hoặc null.
 */
export function codexUsage() {
  for (const f of walkJsonl(codexSessionsDir(), 4).slice(0, 5)) {
    const s = parseCodexSession(f.file);
    if (s.rateLimits) {
      const norm = (w) =>
        w
          ? {
              usedPercent: Number(w.used_percent ?? w.usedPercent ?? 0),
              windowMinutes: w.window_minutes ?? w.windowMinutes ?? null,
              resetsAt:
                w.resets_at != null
                  ? new Date(Number(w.resets_at) * (Number(w.resets_at) < 1e12 ? 1000 : 1)).toISOString()
                  : w.resets_in_seconds != null && s.rateLimitsAt
                    ? new Date(Date.parse(s.rateLimitsAt) + Number(w.resets_in_seconds) * 1000).toISOString()
                    : null,
            }
          : null;
      return { primary: norm(s.rateLimits.primary), secondary: norm(s.rateLimits.secondary), at: s.rateLimitsAt };
    }
  }
  return null;
}

/** Cảnh báo sắp hết lượt mới xuất hiện trong phiên Claude Code gần đây (trong `sinceMs`). */
export function claudeCodeWarnings({ sinceMs = 6 * 3600_000 } = {}) {
  const cutoff = Date.now() - sinceMs;
  const out = [];
  for (const f of walkJsonl(claudeProjectsDir(), 2).slice(0, 10)) {
    if (f.mtimeMs < cutoff) break;
    const s = parseClaudeSession(f.file);
    for (const w of s.warnings) {
      if (!w.at || Date.parse(w.at) >= cutoff) out.push({ ...w, cwd: s.cwd, sessionId: s.sessionId });
    }
  }
  return out;
}

/** Tổng hợp tình trạng mức dùng cho giao diện, so với ngưỡng cảnh báo (%). */
export function usageStatus(threshold = 95) {
  const codex = codexUsage();
  const codexMax = codex ? Math.max(codex.primary?.usedPercent || 0, codex.secondary?.usedPercent || 0) : null;
  const claude = claudeCodeWarnings();
  return {
    codex: codex ? { ...codex, maxPercent: codexMax, nearLimit: codexMax >= threshold } : null,
    claudeCode: { warnings: claude.slice(0, 5), nearLimit: claude.length > 0 },
  };
}

// ---------- Bản tóm tắt tự động từ log (0 token) ----------

function clip(s, n) {
  return s.length > n ? s.slice(0, n) + ' …(cắt bớt)' : s;
}

export function sessionToMarkdown(s, { lastN = 40, perMessage = 2000 } = {}) {
  const msgs = s.messages;
  const first = msgs.find((m) => m.role === 'user');
  const tail = msgs.slice(-lastN);
  const lines = [
    `# Bản ghi phiên ${s.tool === 'codex' ? 'Codex' : 'Claude Code'} ${s.sessionId}`,
    '',
    `- Thư mục: ${s.cwd || '(không rõ)'}`,
    `- Số lời nhắn: ${msgs.length} (hiển thị ${tail.length} lời cuối)`,
    '',
  ];
  if (s.files?.length) {
    lines.push('## File đã tạo/sửa trong phiên', '', ...s.files.slice(-40).map((f) => `- ${f}`), '');
  }
  if (first && !tail.includes(first)) {
    lines.push('## Yêu cầu đầu tiên', '', clip(first.text, perMessage * 2), '', '## Các lời nhắn gần nhất', '');
  }
  for (const m of tail) {
    lines.push(`### ${m.role === 'user' ? 'Người dùng' : 'AI'}${m.at ? ` · ${m.at}` : ''}`, '', clip(m.text, perMessage), '');
  }
  return lines.join('\n');
}

/** Phiên mới nhất (Claude Code hoặc Codex) gắn với thư mục làm việc. */
export function latestSessionsFor(workdir) {
  if (!workdir) return [];
  return [...listClaudeSessions({ cwd: workdir, limit: 3 }), ...listCodexSessions({ cwd: workdir, limit: 3 })].sort(
    (a, b) => b.mtimeMs - a.mtimeMs,
  );
}
