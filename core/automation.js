// Bàn giao tự động.
// - Claude Code / Codex: chạy lệnh chính thức ở chế độ không tương tác để AI tự ghi bàn giao qua cầu nối.
// - Claude Desktop / ChatGPT: điều khiển bàn phím bằng AppleScript (cần quyền Trợ năng) để dán và gửi lời nhắn.
// Không dùng thông tin đăng nhập, không gọi địa chỉ nội bộ nào.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { userHome } from './paths.js';
import { SERVER_NAME } from './integrations.js';

// ---------- Tìm lệnh claude / codex ----------

const cache = new Map();

/** Tìm đường dẫn của một lệnh, kể cả khi app GUI có PATH tối giản. */
export function findCli(name) {
  if (process.env[`AI_RELAY_${name.toUpperCase()}_BIN`]) return process.env[`AI_RELAY_${name.toUpperCase()}_BIN`];
  if (cache.has(name)) return cache.get(name);
  const home = userHome();
  const candidates = [
    path.join(home, '.claude', 'local', name),
    path.join(home, '.local', 'bin', name),
    path.join(home, '.npm-global', 'bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    name === 'codex' ? '/Applications/Codex.app/Contents/Resources/codex' : null,
  ].filter(Boolean);
  let found = candidates.find((c) => {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  if (!found && process.platform !== 'win32') {
    // Hỏi shell đăng nhập của người dùng (nạp .zprofile/.zshrc, nvm, Homebrew…).
    for (const sh of ['/bin/zsh', '/bin/bash']) {
      try {
        const out = execFileSync(sh, ['-lc', `command -v ${name}`], { encoding: 'utf8', timeout: 8000 }).trim();
        if (out && out.startsWith('/')) {
          found = out.split('\n').pop();
          break;
        }
      } catch {
        /* thử shell khác */
      }
    }
  }
  cache.set(name, found || null);
  return found || null;
}

// ---------- Claude Code / Codex: tự bàn giao hoàn toàn ----------

/** Dựng lệnh nhờ AI của phiên gần nhất ghi bàn giao (hàm thuần, để kiểm thử). */
export function buildCliHandoffCommand(session, prompt) {
  if (session.tool === 'claude-code') {
    return {
      bin: 'claude',
      args: [
        '-p',
        prompt,
        '--resume',
        session.sessionId,
        // Tách sang phiên mới để không chen vào phiên bạn đang mở.
        '--fork-session',
        '--allowedTools',
        ...['write_handoff', 'save_file', 'get_project_context', 'add_note'].map((t) => `mcp__${SERVER_NAME}__${t}`),
      ],
      cwd: session.cwd,
    };
  }
  if (session.tool === 'codex') {
    return {
      bin: 'codex',
      args: ['exec', '--skip-git-repo-check', 'resume', session.sessionId, prompt],
      cwd: session.cwd,
    };
  }
  throw new Error(`Không hỗ trợ tự bàn giao cho ${session.tool}`);
}

function run(bin, args, { cwd, timeoutMs }) {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: { ...process.env } }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err?.message || null });
    });
  });
}

/**
 * Nhờ phiên Claude Code/Codex gần nhất ghi bàn giao, không cần mở cửa sổ nào.
 * Trả về { ok, tool, output, error }.
 */
export async function cliHandoff(session, prompt, { timeoutMs = 6 * 60_000 } = {}) {
  const cmd = buildCliHandoffCommand(session, prompt);
  const bin = findCli(cmd.bin);
  if (!bin) return { ok: false, tool: session.tool, error: `Không tìm thấy lệnh "${cmd.bin}" trên máy.` };
  const cwd = cmd.cwd && fs.existsSync(cmd.cwd) ? cmd.cwd : undefined;
  let r = await run(bin, cmd.args, { cwd, timeoutMs });
  // Bản Codex cũ không có cờ --skip-git-repo-check ở vị trí này: thử lại không có cờ.
  if (!r.ok && session.tool === 'codex' && /skip-git-repo-check|unexpected argument/i.test(r.stderr)) {
    r = await run(bin, cmd.args.filter((a) => a !== '--skip-git-repo-check'), { cwd, timeoutMs });
  }
  return { ok: r.ok, tool: session.tool, output: (r.stdout || '').slice(-2000), error: r.ok ? null : (r.stderr || r.error || '').slice(-1500) };
}

// ---------- Claude Desktop / ChatGPT: dán và gửi bằng AppleScript ----------

export const DESKTOP_APPS = { 'claude-desktop': 'Claude', chatgpt: 'ChatGPT' };

/** AppleScript: mở app, (tuỳ chọn) tạo chat mới, dán nội dung đang có trong bộ nhớ tạm, nhấn Enter. */
export function buildPasteScript(appName, { newChat = false, send = true } = {}) {
  const lines = [
    `tell application "${appName}" to activate`,
    'delay 1.2',
    'tell application "System Events"',
    `  tell process "${appName}"`,
    '    set frontmost to true',
  ];
  if (newChat) lines.push('    keystroke "n" using command down', '    delay 1.5');
  lines.push('    keystroke "v" using command down', '    delay 0.6');
  if (send) lines.push('    key code 36');
  lines.push('  end tell', 'end tell');
  return lines.join('\n');
}

/** Gửi lời nhắn (đã nằm trong bộ nhớ tạm) vào app AI trên Mac. */
export function pasteIntoApp(kind, { newChat = false, send = true } = {}) {
  const appName = DESKTOP_APPS[kind];
  if (!appName) return Promise.resolve({ ok: false, error: `Không tự gửi được vào ${kind}` });
  if (process.platform !== 'darwin') return Promise.resolve({ ok: false, error: 'Chỉ hỗ trợ trên macOS' });
  return new Promise((resolve) => {
    execFile('osascript', ['-e', buildPasteScript(appName, { newChat, send })], { timeout: 20_000 }, (err, _o, stderr) => {
      if (!err) return resolve({ ok: true });
      const msg = String(stderr || err.message);
      const needPermission = /not allowed|assistive|1002|-1743|-25211|không được phép/i.test(msg);
      resolve({ ok: false, needPermission, error: msg.slice(0, 500) });
    });
  });
}
