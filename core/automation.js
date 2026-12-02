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

const KEY_CODES = { enter: 36, return: 36, tab: 48, space: 49, escape: 53, esc: 53 };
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

const PROBE = 'NUAXOSPT-KIEM-TRA-O-CHAT';

/** Đưa con trỏ vào ô nhập chat bằng Trợ năng: tìm ô chữ (AXTextArea/AXTextField) cuối cùng trong cửa sổ. */
const AX_FOCUS = [
  'try',
  '  with timeout of 15 seconds',
  '    set tf to missing value',
  '    repeat with e in (entire contents of front window)',
  '      try',
  '        if role of e is in {"AXTextArea", "AXTextField"} then set tf to e',
  '      end try',
  '    end repeat',
  '    if tf is not missing value then set focused of tf to true',
  '  end timeout',
  'end try',
  'delay 0.4',
];

/**
 * AppleScript: mở app (hoặc trang web), (tuỳ chọn) mở chat mới, đưa con trỏ vào ô chat, dán nội dung trong bộ nhớ tạm.
 * - send: gửi luôn (không kiểm tra).
 * - probe: sau khi dán, chọn hết ô chat và sao chép để NuaXospt kiểm tra chữ đã vào đúng ô chưa (chưa gửi).
 * - axFocus: tìm ô chat bằng Trợ năng trước khi dán.
 * target: tên app (chuỗi) hoặc hồ sơ { appName, url, newChatKey, sendKey, focusKey, openDelay }.
 */
export function buildPasteScript(target, { newChat = false, send = true, probe = false, axFocus = false } = {}) {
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
  if (prof.focusKey) lines.push(indent + keyToAppleScript(prof.focusKey), indent + 'delay 0.4');
  if (axFocus && prof.appName) lines.push(...AX_FOCUS.map((l) => indent + l));
  lines.push(indent + 'keystroke "v" using command down', indent + 'delay 0.8');
  if (probe) {
    lines.push(
      indent + `set the clipboard to "${PROBE}"`,
      indent + 'keystroke "a" using command down',
      indent + 'delay 0.3',
      indent + 'keystroke "c" using command down',
      indent + 'delay 0.4',
      indent + 'key code 124', // mũi tên phải: bỏ chọn, con trỏ về cuối
    );
  } else if (send) lines.push(indent + keyToAppleScript(prof.sendKey || 'enter'));
  if (prof.appName) lines.push('  end tell');
  lines.push('end tell');
  return lines.join('\n');
}

/** Script chỉ nhấn phím gửi trong app (sau khi đã kiểm tra chữ nằm đúng ô chat). */
export function buildSendScript(prof) {
  const k = keyToAppleScript(prof.sendKey || 'enter');
  if (!prof.appName) return ['tell application "System Events"', `  ${k}`, 'end tell'].join('\n');
  return [`tell application "${prof.appName}" to activate`, 'delay 0.3', 'tell application "System Events"', `  tell process "${prof.appName}"`, `    ${k}`, '  end tell', 'end tell'].join('\n');
}

// Chuẩn hoá chỉ giữ chữ cái & chữ số để khi trình soạn thảo rich-text (Claude ProseMirror, ChatGPT, Notion…)
// tự đổi `code`, **đậm**, dấu gạch đầu dòng "- " -> "• " hoặc ngoặc kép thẳng -> cong thì vẫn nhận diện chuẩn 100%.
const normProbe = (t) => String(t || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * So nội dung sao chép từ ô chat với lời nhắn:
 * 'ok' = đúng chỗ; 'empty' = không chép được gì (ô chat trống, hoặc app biến đoạn dán thành tệp đính kèm); 'wrong' = chữ khác (con trỏ không ở ô chat).
 */
export function classifyProbe(copied, expected) {
  if (copied == null || copied === PROBE || !normProbe(copied)) return 'empty';
  const c = normProbe(copied);
  const e = normProbe(expected);
  if (!e) return 'ok';
  const head = e.slice(0, 140);
  const tail = e.slice(-90);
  return c.includes(head) && c.includes(tail) ? 'ok' : 'wrong';
}

function osa(script, timeout = 40_000) {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout }, (err, _o, stderr) => {
      if (!err) return resolve({ ok: true });
      const msg = String(stderr || err.message);
      const needPermission = /not allowed|assistive|1002|-1743|-25211|không được phép/i.test(msg);
      resolve({ ok: false, needPermission, error: msg.slice(0, 500) });
    });
  });
}

const pbpaste = () => new Promise((r) => execFile('pbpaste', [], { maxBuffer: 20 * 1024 * 1024 }, (e, out) => r(e ? null : out)));
const pbcopy = (text) => new Promise((r) => {
  const c = execFile('pbcopy', [], () => r());
  c.stdin.end(text);
});

const APP_MISSING = /-1728|-10814|-600|can.t get application|application isn.t running|không tìm thấy/i;

/**
 * Gửi lời nhắn (đã nằm trong bộ nhớ tạm) vào app AI của tài khoản trên Mac.
 * Khi có `expect` (nội dung lời nhắn): dán, kiểm tra chữ đã nằm trong ô chat, rồi mới gửi.
 * Kết quả: { ok } hoặc { ok:false, uncertain|wrongPlace|needPermission, error }.
 */
export async function pasteIntoApp(target, { newChat = false, send = true, expect = null } = {}) {
  let prof;
  try {
    prof = typeof target === 'string' ? profileFor({ kind: target }) : profileFor(target);
    if (prof) prof = cleanProfile(prof, {});
  } catch (e) {
    return { ok: false, error: e.message };
  }
  if (!prof) return { ok: false, error: 'App AI này chưa có tên app trên Mac hay địa chỉ web để tự gửi. Vào Cài đặt > Ứng dụng AI để điền.' };
  if (process.platform !== 'darwin') return { ok: false, error: 'Chỉ hỗ trợ trên macOS' };

  const attempt = async (p, axFocus, first) => {
    if (!expect) return osa(buildPasteScript(p, { newChat: newChat && first, send }));
    const r = await osa(buildPasteScript(p, { newChat: newChat && first, probe: true, axFocus }));
    const copied = r.ok ? await pbpaste() : null;
    await pbcopy(expect); // trả lại lời nhắn vào bộ nhớ tạm để người dùng dán tay được
    if (!r.ok) return r;
    const v = classifyProbe(copied, expect);
    if (v === 'ok') {
      if (!send) return { ok: true, verified: true };
      const s = await osa(buildSendScript(p));
      return s.ok ? { ok: true, verified: true } : s;
    }
    return { ok: false, verdict: v };
  };

  let p = prof;
  if (!p.appName && !newChat) {
    return { ok: false, webManual: true, error: `Đã chép sẵn câu lệnh! Hãy mở tab trình duyệt đang làm dở của ${p.label} và bấm Cmd+V rồi Enter.` };
  }
  let r = await attempt(p, false, true);
  if (!r.ok && !r.needPermission && !r.verdict && p.appName && p.url && APP_MISSING.test(r.error || '')) {
    if (!newChat) {
      return { ok: false, webManual: true, error: `Đã chép sẵn câu lệnh! Không thấy app ${p.appName} trên Mac — hãy mở tab trình duyệt đang làm dở của ${p.label} và bấm Cmd+V rồi Enter.` };
    }
    p = { ...prof, appName: '' }; // mở mới: không có app trên máy thì mở bản web
    r = await attempt(p, false, true);
    if (r.ok) r.via = 'web';
  }
  // Chữ vào nhầm chỗ (hoặc ô chat vẫn trống với lời nhắn ngắn): tìm ô chat bằng Trợ năng rồi thử lại một lần.
  const short = expect && expect.length < 3000;
  if (r.verdict === 'wrong' || (r.verdict === 'empty' && short)) {
    if (p.appName) r = await attempt(p, true, false);
  }
  if (r.verdict === 'wrong') {
    return { ok: false, wrongPlace: true, error: `Không đưa được con trỏ vào ô chat của ${p.label}, nên chưa gửi. Bấm vào ô chat trong ${p.label} rồi bấm "Dán lại", hoặc dán tay (Cmd+V) và gửi.` };
  }
  if (r.verdict === 'empty') {
    return {
      ok: false, uncertain: true,
      error: `Đã dán vào ${p.label} nhưng không kiểm tra được nội dung đã nằm trong ô chat chưa (có app biến đoạn dán dài thành tệp đính kèm), nên chưa gửi. Nhìn vào ${p.label}: nếu ô chat đã có nội dung thì bấm "Gửi ngay"; nếu trống thì bấm vào ô chat rồi bấm "Dán lại".`,
    };
  }
  return r;
}

/** Chỉ nhấn phím gửi trong app của tài khoản (người dùng đã thấy nội dung nằm trong ô chat). */
export async function pressSend(target) {
  const prof = typeof target === 'string' ? profileFor({ kind: target }) : profileFor(target);
  if (!prof) return { ok: false, error: 'Không có app để gửi.' };
  if (process.platform !== 'darwin') return { ok: false, error: 'Chỉ hỗ trợ trên macOS' };
  return osa(buildSendScript(cleanProfile(prof, {})));
}
