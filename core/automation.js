// Bàn giao tự động.
// - Claude Code / Codex: chạy lệnh chính thức ở chế độ không tương tác để AI tự ghi bàn giao qua cầu nối.
// - App AI trên Mac (Claude, ChatGPT, Gemini, ... theo hồ sơ app): điều khiển bàn phím bằng AppleScript (cần quyền Trợ năng) để dán và gửi lời nhắn.
// Không dùng thông tin đăng nhập, không gọi địa chỉ nội bộ nào.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { userHome } from './paths.js';
import { SERVER_NAME } from './integrations.js';
import { getAppProfile } from './store.js';
import { cleanProfile, normalizeKey, validKey } from './apps.js';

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

// ---------- App AI trên Mac: dán và gửi bằng AppleScript ----------

/** Hồ sơ dùng để tự gửi cho một tài khoản: hồ sơ app + tên app riêng của tài khoản (nếu có). */
export function profileFor(account) {
  if (!account) return null;
  const app = getAppProfile(account.kind);
  if (!app || app.bridge === 'cli') return null;
  const appName = (account.appName && String(account.appName).trim()) || app.appName;
  if (!appName && !app.url) return null;
  return { ...app, appName };
}

/** Tên để hiện ("Mở Gemini"): app trên Mac, hoặc tên hồ sơ khi chỉ có web. */
export function appNameFor(account) {
  const p = profileFor(account);
  return p ? p.appName || p.label : null;
}

const KEY_CODES = { enter: 36, return: 36, tab: 48, space: 49 };
const MODS = { cmd: 'command down', shift: 'shift down', alt: 'option down', option: 'option down', ctrl: 'control down' };

/** 'cmd+shift+o' -> keystroke "o" using {command down, shift down}; 'enter' -> key code 36 */
export function keyToAppleScript(key) {
  const k = normalizeKey(key);
  if (!k || !validKey(k)) throw new Error(`Phím không hợp lệ: ${key}`);
  const parts = k.split('+');
  const main = parts.pop();
  const mods = parts.map((m) => MODS[m]);
  const using = mods.length ? ` using {${mods.join(', ')}}` : '';
  if (KEY_CODES[main] !== undefined) return `key code ${KEY_CODES[main]}${using}`;
  return `keystroke "${main}"${using}`;
}

/**
 * AppleScript: mở app (hoặc trang web), (tuỳ chọn) mở chat mới, dán nội dung đang có trong bộ nhớ tạm, gửi.
 * target: tên app (chuỗi) hoặc hồ sơ { appName, url, newChatKey, sendKey, openDelay }.
 */
export function buildPasteScript(target, { newChat = false, send = true } = {}) {
  const prof = typeof target === 'string' ? { appName: target, newChatKey: 'cmd+n', sendKey: 'enter', openDelay: 1.2 } : target;
  const delay = Number.isFinite(Number(prof.openDelay)) ? Number(prof.openDelay) : 1.2;
  const lines = [];
  let indent = '  ';
  if (prof.appName) {
    lines.push(`tell application "${prof.appName}" to activate`, `delay ${delay}`, 'tell application "System Events"', `  tell process "${prof.appName}"`, '    set frontmost to true');
    indent = '    ';
  } else {
    // Chỉ có web: mở trang (thường là một chat mới) trong trình duyệt mặc định rồi gõ vào cửa sổ đang ở trước.
    lines.push(`open location "${prof.url}"`, `delay ${Math.max(delay, 2.5)}`, 'tell application "System Events"');
  }
  if (newChat && prof.appName && prof.newChatKey) lines.push(indent + keyToAppleScript(prof.newChatKey), indent + 'delay 1.5');
  lines.push(indent + 'keystroke "v" using command down', indent + 'delay 0.6');
  if (send) lines.push(indent + keyToAppleScript(prof.sendKey || 'enter'));
  if (prof.appName) lines.push('  end tell');
  lines.push('end tell');
  return lines.join('\n');
}

/** Gửi lời nhắn (đã nằm trong bộ nhớ tạm) vào app AI của tài khoản trên Mac. */
export function pasteIntoApp(target, { newChat = false, send = true } = {}) {
  let prof;
  try {
    prof = typeof target === 'string' ? profileFor({ kind: target }) : profileFor(target);
    if (prof) prof = cleanProfile(prof, {});
  } catch (e) {
    return Promise.resolve({ ok: false, error: e.message });
  }
  if (!prof) return Promise.resolve({ ok: false, error: 'App AI này chưa có tên app trên Mac hay địa chỉ web để tự gửi. Vào Cài đặt > Ứng dụng AI để điền.' });
  if (process.platform !== 'darwin') return Promise.resolve({ ok: false, error: 'Chỉ hỗ trợ trên macOS' });
  return runPaste(prof, { newChat, send }).then((r) => {
    // Không tìm thấy app trên máy: thử lại bằng bản web (nếu hồ sơ có địa chỉ web).
    if (!r.ok && !r.needPermission && prof.appName && prof.url && /-1728|-10814|-600|can.t get application|application isn.t running|không tìm thấy/i.test(r.error || '')) {
      return runPaste({ ...prof, appName: '' }, { newChat, send }).then((w) => (w.ok ? { ...w, via: 'web' } : r));
    }
    return r;
  });
}

function runPaste(prof, { newChat, send }) {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', buildPasteScript(prof, { newChat, send })], { timeout: 30_000 }, (err, _o, stderr) => {
      if (!err) return resolve({ ok: true });
      const msg = String(stderr || err.message);
      const needPermission = /not allowed|assistive|1002|-1743|-25211|không được phép/i.test(msg);
      resolve({ ok: false, needPermission, error: msg.slice(0, 500) });
    });
  });
}
