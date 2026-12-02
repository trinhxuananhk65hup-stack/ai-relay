// Cài cầu nối MCP "nuaxospt" vào Claude Desktop, Claude Code và Codex.
// Luôn sao lưu file cấu hình trước khi sửa (đuôi .bak-nuaxospt).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { userHome } from './paths.js';

export const SERVER_NAME = 'nuaxospt';

export function claudeDesktopConfigPath() {
  const home = userHome();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
  return path.join(home, '.config', 'Claude', 'claude_desktop_config.json');
}
export const claudeCodeConfigPath = () => path.join(userHome(), '.claude.json');
export const codexConfigPath = () => path.join(userHome(), '.codex', 'config.toml');
export const cursorConfigPath = () => path.join(userHome(), '.cursor', 'mcp.json');
export const antigravityConfigPath = () => path.join(userHome(), '.gemini', 'antigravity', 'mcp_config.json');

function backup(file) {
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-nuaxospt`);
}

function readJson(file) {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw); // ném lỗi nếu file hỏng: không ghi đè lên file người dùng
}

function writeJsonSafe(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backup(file);
  const tmp = `${file}.tmp-nuaxospt`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/** launch = { command, args, env } */
function jsonEntry(launch) {
  const e = { command: launch.command, args: launch.args || [] };
  if (launch.env && Object.keys(launch.env).length) e.env = launch.env;
  return e;
}

// ---------- Claude Desktop ----------

export function installClaudeDesktop(launch) {
  const file = claudeDesktopConfigPath();
  const cfg = readJson(file);
  cfg.mcpServers = cfg.mcpServers || {};
  cfg.mcpServers[SERVER_NAME] = jsonEntry(launch);
  writeJsonSafe(file, cfg);
  return { file, note: 'Thoát hẳn Claude Desktop (Cmd+Q) rồi mở lại để nhận cầu nối.' };
}

export function claudeDesktopInstalled() {
  try {
    return !!readJson(claudeDesktopConfigPath()).mcpServers?.[SERVER_NAME];
  } catch {
    return false;
  }
}

// ---------- Claude Code ----------

function findClaudeCli() {
  const candidates = ['claude', path.join(userHome(), '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore', timeout: 5000 });
      return c;
    } catch {
      /* thử cái tiếp */
    }
  }
  return null;
}

export function installClaudeCode(launch, { useCli = !process.env.AI_RELAY_USER_HOME } = {}) {
  const cli = useCli ? findClaudeCli() : null;
  if (cli) {
    try {
      execFileSync(cli, ['mcp', 'remove', '--scope', 'user', SERVER_NAME], { stdio: 'ignore', timeout: 15000 });
    } catch {
      /* chưa có thì thôi */
    }
    execFileSync(cli, ['mcp', 'add-json', '--scope', 'user', SERVER_NAME, JSON.stringify({ type: 'stdio', ...jsonEntry(launch) })], {
      stdio: 'pipe',
      timeout: 15000,
    });
    return { file: claudeCodeConfigPath(), via: 'claude mcp add-json' };
  }
  const file = claudeCodeConfigPath();
  const cfg = readJson(file);
  cfg.mcpServers = cfg.mcpServers || {};
  cfg.mcpServers[SERVER_NAME] = { type: 'stdio', ...jsonEntry(launch) };
  writeJsonSafe(file, cfg);
  return { file, via: 'sửa file', note: 'Mở phiên Claude Code mới để nhận cầu nối.' };
}

export function claudeCodeInstalled() {
  try {
    return !!readJson(claudeCodeConfigPath()).mcpServers?.[SERVER_NAME];
  } catch {
    return false;
  }
}

// ---------- Codex (TOML) ----------

const tomlStr = (s) => JSON.stringify(String(s)); // chuỗi JSON hợp lệ cũng là chuỗi TOML cơ bản

export function codexBlock(launch) {
  const lines = [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${tomlStr(launch.command)}`,
    `args = [${(launch.args || []).map(tomlStr).join(', ')}]`,
  ];
  if (launch.env && Object.keys(launch.env).length) {
    lines.push(`env = { ${Object.entries(launch.env).map(([k, v]) => `${JSON.stringify(k)} = ${tomlStr(v)}`).join(', ')} }`);
  }
  return lines.join('\n') + '\n';
}

/** Xoá bảng [mcp_servers.nuaxospt] (và bảng con) cũ khỏi nội dung TOML. */
export function stripCodexBlock(toml) {
  const lines = toml.split('\n');
  const out = [];
  let skipping = false;
  const header = new RegExp(`^\\s*\\[mcp_servers\\.("?)${SERVER_NAME.replace('-', '\\-')}\\1(\\.[^\\]]+)?\\]\\s*$`);
  for (const line of lines) {
    if (/^\s*\[/.test(line)) skipping = header.test(line);
    if (!skipping) out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

export function installCodex(launch) {
  const file = codexConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  backup(file);
  let next = stripCodexBlock(old).trimEnd();
  next = (next ? next + '\n\n' : '') + codexBlock(launch);
  fs.writeFileSync(file, next);
  return { file, note: 'Mở phiên Codex mới để nhận cầu nối.' };
}

export function codexInstalled() {
  try {
    return new RegExp(`^\\s*\\[mcp_servers\\."?${SERVER_NAME}"?\\]`, 'm').test(fs.readFileSync(codexConfigPath(), 'utf8'));
  } catch {
    return false;
  }
}

// ---------- Cursor (cùng định dạng mcpServers với Claude Desktop) ----------

export function installCursor(launch) {
  const file = cursorConfigPath();
  const cfg = readJson(file);
  cfg.mcpServers = cfg.mcpServers || {};
  cfg.mcpServers[SERVER_NAME] = jsonEntry(launch);
  writeJsonSafe(file, cfg);
  return { file, note: 'Mở lại Cursor, vào Settings > MCP để bật "nuaxospt" nếu chưa bật.' };
}

export function cursorInstalled() {
  try {
    return !!readJson(cursorConfigPath()).mcpServers?.[SERVER_NAME];
  } catch {
    return false;
  }
}

// ---------- Antigravity (App mcp_config.json + agy CLI) ----------

function findAgyCli() {
  const candidates = [path.join(userHome(), '.local', 'bin', 'agy'), '/opt/homebrew/bin/agy', '/usr/local/bin/agy', 'agy'];
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore', timeout: 5000 });
      return c;
    } catch {
      /* thử cái tiếp */
    }
  }
  return null;
}

export function installAntigravity(launch, { useCli = !process.env.AI_RELAY_USER_HOME } = {}) {
  const file = antigravityConfigPath();
  const cfg = readJson(file);
  cfg.mcpServers = cfg.mcpServers || {};
  cfg.mcpServers[SERVER_NAME] = jsonEntry(launch);
  writeJsonSafe(file, cfg);
  const cli = useCli ? findAgyCli() : null;
  if (cli) {
    try { execFileSync(cli, ['mcp', 'remove', SERVER_NAME], { stdio: 'ignore', timeout: 10000 }); } catch {}
    try {
      execFileSync(cli, ['mcp', 'add-json', SERVER_NAME, JSON.stringify({ type: 'stdio', ...jsonEntry(launch) })], { stdio: 'ignore', timeout: 10000 });
    } catch {}
  }
  return { file, note: 'Mở lại Antigravity để nhận cầu nối nuaxospt.' };
}

export function antigravityInstalled() {
  try {
    return !!readJson(antigravityConfigPath()).mcpServers?.[SERVER_NAME];
  } catch {
    return false;
  }
}

export function resolveConfigPath(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  if (s === '~') return userHome();
  if (s.startsWith('~/')) return path.join(userHome(), s.slice(2));
  return path.resolve(s);
}

/** Cài cầu nối MCP cho BẤT KỲ app AI nào dùng file cấu hình JSON (Claude, Cursor, Windsurf, Gemini CLI, VS Code, app tự thêm…). */
export function installJsonMcp(filePath, launch, { key = 'mcpServers', label = '' } = {}) {
  const file = resolveConfigPath(filePath);
  if (!file) throw new Error('Chưa khai báo đường dẫn file cấu hình MCP cho app AI này.');
  const cfg = readJson(file);
  cfg[key] = cfg[key] || {};
  cfg[key][SERVER_NAME] = jsonEntry(launch);
  writeJsonSafe(file, cfg);
  return { file, note: `Thoát hẳn ${label || 'app AI'} rồi mở lại để nhận cầu nối "${SERVER_NAME}".` };
}

export function jsonMcpInstalled(filePath, { key = 'mcpServers' } = {}) {
  try {
    const file = resolveConfigPath(filePath);
    if (!file) return false;
    return !!readJson(file)[key]?.[SERVER_NAME];
  } catch {
    return false;
  }
}

/** Đoạn JSON cấu hình MCP chuẩn để dán vào bất kỳ app AI nào hỗ trợ MCP (kể cả app chỉ cấu hình qua giao diện). */
export function mcpSnippet(launch) {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: jsonEntry(launch) } }, null, 2);
}

export function integrationStatus(apps = null) {
  const out = {
    'claude-desktop': { installed: claudeDesktopInstalled(), file: claudeDesktopConfigPath() },
    'claude-code': { installed: claudeCodeInstalled(), file: claudeCodeConfigPath() },
    codex: { installed: codexInstalled(), file: codexConfigPath() },
    cursor: { installed: cursorInstalled(), file: cursorConfigPath() },
    antigravity: { installed: antigravityInstalled(), file: antigravityConfigPath() },
  };
  if (apps) {
    for (const ap of Object.values(apps)) {
      if (out[ap.id]) continue;
      if (ap.mcpConfigPath) {
        out[ap.id] = {
          installed: jsonMcpInstalled(ap.mcpConfigPath, { key: ap.mcpKey || 'mcpServers' }),
          file: resolveConfigPath(ap.mcpConfigPath),
          custom: !ap.builtin,
        };
      }
    }
  }
  return out;
}

export function install(kind, launch, apps = null) {
  if (kind === 'claude-desktop') return installClaudeDesktop(launch);
  if (kind === 'claude-code') return installClaudeCode(launch);
  if (kind === 'codex') return installCodex(launch);
  if (kind === 'cursor') return installCursor(launch);
  if (kind === 'antigravity') return installAntigravity(launch);
  const ap = apps?.[kind];
  if (ap?.mcpConfigPath) {
    return installJsonMcp(ap.mcpConfigPath, launch, { key: ap.mcpKey || 'mcpServers', label: ap.label });
  }
  throw new Error(`App "${ap?.label || kind}" chưa khai báo đường dẫn file cấu hình MCP. Hãy mở Sửa app AI để điền đường dẫn file JSON, hoặc sao chép cấu hình MCP chuẩn.`);
}

/**
 * Tự động sửa lại đường dẫn cầu nối MCP đã cài nếu trước đó người dùng cài từ bản chạy thử / mã nguồn
 * rồi chuyển sang mở bản chính thức trong /Applications/NuaXospt.app.
 */
export function repairInstalledBridges(launch, apps = null) {
  const repaired = [];
  const checkJson = (kind, file, key = 'mcpServers') => {
    try {
      if (!file || !fs.existsSync(file)) return;
      const cur = readJson(file)?.[key]?.[SERVER_NAME];
      if (!cur) return;
      if (cur.command !== launch.command || JSON.stringify(cur.args || []) !== JSON.stringify(launch.args || [])) {
        install(kind, launch, apps);
        repaired.push(kind);
      }
    } catch { /* bỏ qua file lỗi */ }
  };
  checkJson('claude-desktop', claudeDesktopConfigPath());
  checkJson('claude-code', claudeCodeConfigPath());
  checkJson('cursor', cursorConfigPath());
  checkJson('antigravity', antigravityConfigPath());
  if (apps) {
    for (const ap of Object.values(apps)) {
      if (['claude-desktop', 'claude-code', 'codex', 'cursor', 'antigravity'].includes(ap.id)) continue;
      if (ap.mcpConfigPath) checkJson(ap.id, resolveConfigPath(ap.mcpConfigPath), ap.mcpKey || 'mcpServers');
    }
  }
  return repaired;
}
