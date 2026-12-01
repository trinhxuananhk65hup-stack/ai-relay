// Kho công cụ: các AI/ứng dụng mà NuaXospt giao việc. Mỗi công cụ có năng lực (viết code, tạo ảnh…),
// các cách kết nối (CLI chạy nền, API key, dán vào app) và trạng thái token (sẵn sàng / gần hết / hết).
import { loadConfig, saveConfig, slugify, getAppProfile, listApps } from './store.js';
import { hasSecret } from './secrets.js';
import { usageByTool } from './usage.js';

export const CAPABILITIES = {
  orchestrate: 'Điều phối (bộ não)',
  code: 'Viết code',
  write: 'Viết nội dung',
  image: 'Tạo ảnh',
  video: 'Tạo video',
  voice: 'Giọng nói / âm thanh',
  research: 'Nghiên cứu web',
};

export const TOOL_STATES = { ready: 'Sẵn sàng', near: 'Gần hết token', exhausted: 'Hết token' };

// Nhà cung cấp API hỗ trợ sẵn (gọi trực tiếp bằng API key người dùng nhập).
export const API_PROVIDERS = {
  openai: { label: 'OpenAI (ChatGPT)', capabilities: ['write', 'image', 'code', 'research'], keyHint: 'sk-...', keyUrl: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Google Gemini', capabilities: ['write', 'image', 'code', 'research'], keyHint: 'AIza...', keyUrl: 'https://aistudio.google.com/apikey' },
};

/**
 * Trường của một công cụ:
 * - label, capabilities[]
 * - cli: tên lệnh chạy nền (agy, claude, codex, gemini) — tự động hoàn toàn
 * - app: id hồ sơ app (core/apps.js) để mở app và dán lời nhắn
 * - mcpApp: app có cầu nối MCP (AI tự nộp kết quả bằng submit_result)
 * - api: id nhà cung cấp API (openai, gemini)
 * - model: model mặc định (để trống = theo công cụ)
 * - enabled: { cli, api, paste } — người dùng tự tick
 */
export const BUILTIN_TOOLS = {
  agy: { label: 'Antigravity CLI', cli: 'agy', capabilities: ['orchestrate', 'code', 'write', 'research'], note: 'Dùng gói Antigravity đã đăng nhập, chọn được model Claude hoặc Gemini.' },
  'claude-code': { label: 'Claude Code', cli: 'claude', capabilities: ['orchestrate', 'code', 'write', 'research'], note: 'Dùng gói Claude đã đăng nhập trong Terminal.' },
  codex: { label: 'Codex CLI', cli: 'codex', capabilities: ['orchestrate', 'code', 'write'], note: 'Dùng gói ChatGPT đã đăng nhập trong Codex.' },
  'gemini-cli': { label: 'Gemini CLI', cli: 'gemini', capabilities: ['orchestrate', 'code', 'write', 'research'], note: 'Dùng tài khoản Google đã đăng nhập trong Gemini CLI.' },
  chatgpt: { label: 'ChatGPT', app: 'chatgpt', api: 'openai', capabilities: ['write', 'image', 'research'] },
  gemini: { label: 'Gemini', app: 'gemini', api: 'gemini', capabilities: ['write', 'image', 'video', 'research'] },
  'claude-desktop': { label: 'Claude Desktop', app: 'claude-desktop', mcpApp: true, capabilities: ['code', 'write', 'research'] },
  antigravity: { label: 'Antigravity (app)', app: 'antigravity', mcpApp: true, capabilities: ['code', 'write', 'image'] },
};

const DEFAULT_ORDER = ['agy', 'claude-code', 'codex', 'gemini-cli', 'chatgpt', 'gemini', 'claude-desktop', 'antigravity'];
const DEFAULT_RESET_HOURS = 5; // gói thường làm mới sau vài giờ: tự coi là sẵn sàng lại

function cleanTool(raw, base = {}) {
  const t = { ...base, ...raw };
  t.label = String(t.label || '').trim();
  if (!t.label) throw new Error('Cần đặt tên công cụ');
  t.capabilities = [...new Set((t.capabilities || []).filter((c) => CAPABILITIES[c]))];
  if (!t.capabilities.length) throw new Error('Cần chọn ít nhất một năng lực cho công cụ');
  t.model = String(t.model || '').trim();
  if (t.api && !API_PROVIDERS[t.api]) t.api = null;
  return t;
}

// Cách tìm lệnh CLI trên máy: tiến trình chính / cầu nối MCP gắn findCli thật; kiểm thử gắn bộ giả.
let defaultCliFinder = () => null;
export function setCliFinder(fn) {
  defaultCliFinder = fn || (() => null);
}

/** Danh sách công cụ (có sẵn + tự thêm), kèm trạng thái và cách kết nối dùng được ngay. */
export function listTools({ cliFinder = defaultCliFinder } = {}) {
  const cfg = loadConfig();
  const custom = cfg.tools || {};
  const order = [...new Set([...(cfg.toolOrder || []), ...DEFAULT_ORDER, ...Object.keys(custom)])];
  const out = [];
  const usage = usageByTool();
  const resetH = Number(cfg.toolResetHours) || DEFAULT_RESET_HOURS;
  for (const id of order) {
    const b = BUILTIN_TOOLS[id];
    const c = custom[id];
    if (!b && !c) continue;
    if (c?.removed) continue;
    const t = { ...(b || {}), ...(c || {}), id, builtin: !!b };
    const enabled = { cli: true, api: false, paste: true, ...(t.enabled || {}) };
    const cliPath = t.cli ? cliFinder(t.cli) : null;
    const app = t.app ? getAppProfile(t.app) : null;
    const modes = {
      cli: !!(t.cli && cliPath && enabled.cli),
      api: !!(t.api && enabled.api && hasSecret(`api:${t.api}`)),
      paste: !!(app && (app.appName || app.url) && enabled.paste),
    };
    out.push({
      ...t,
      enabled,
      cliPath,
      appLabel: app?.label || null,
      hasKey: t.api ? hasSecret(`api:${t.api}`) : false,
      modes,
      available: modes.cli || modes.api || modes.paste,
      status: toolStatus(id, cfg),
      usage5h: usage[id] || { tokens: 0, turns: 0 },
    });
    const st = out[out.length - 1].status;
    if (st.state === 'exhausted' && st.since) out[out.length - 1].readyAt = new Date(Date.parse(st.since) + resetH * 3600_000).toISOString();
  }
  return out;
}

export function getTool(id, opts) {
  return listTools(opts).find((t) => t.id === id) || null;
}

/** Thêm công cụ mới (id = null) hoặc sửa công cụ có sẵn. */
export function saveTool(id, data) {
  const cfg = loadConfig();
  cfg.tools = cfg.tools || {};
  const base = id ? { ...(BUILTIN_TOOLS[id] || {}), ...(cfg.tools[id] || {}) } : {};
  const clean = cleanTool(data, base);
  if (clean.app && !listApps()[clean.app]) throw new Error(`Không có hồ sơ app ${clean.app}`);
  if (!id) {
    const b = slugify(clean.label);
    id = b;
    let n = 2;
    while (BUILTIN_TOOLS[id] || cfg.tools[id]) id = `${b}-${n++}`;
  }
  const keep = ['label', 'capabilities', 'model', 'app', 'api', 'cli', 'mcpApp', 'enabled', 'note'];
  cfg.tools[id] = Object.fromEntries(keep.filter((k) => clean[k] !== undefined).map((k) => [k, clean[k]]));
  if (!(cfg.toolOrder || []).includes(id)) cfg.toolOrder = [...(cfg.toolOrder || DEFAULT_ORDER), id];
  saveConfig(cfg);
  return id;
}

export function setToolEnabled(id, mode, on) {
  if (!['cli', 'api', 'paste'].includes(mode)) throw new Error('Cách kết nối không hợp lệ');
  const cfg = loadConfig();
  cfg.tools = cfg.tools || {};
  const cur = cfg.tools[id] || {};
  cfg.tools[id] = { ...cur, enabled: { ...(cur.enabled || {}), [mode]: !!on } };
  saveConfig(cfg);
}

/** Công cụ có sẵn: về mặc định. Công cụ tự thêm: xoá. */
export function removeTool(id) {
  const cfg = loadConfig();
  if (!cfg.tools?.[id]) return;
  delete cfg.tools[id];
  cfg.toolOrder = (cfg.toolOrder || []).filter((x) => x !== id || BUILTIN_TOOLS[id]);
  saveConfig(cfg);
}

export function setToolOrder(ids) {
  const cfg = loadConfig();
  cfg.toolOrder = [...new Set(ids)];
  saveConfig(cfg);
}

// ---------- trạng thái token ----------
function toolStatus(id, cfg = loadConfig()) {
  const s = (cfg.toolStatus || {})[id];
  if (!s || !TOOL_STATES[s.state]) return { state: 'ready', since: null, note: '' };
  const resetH = Number(cfg.toolResetHours) || DEFAULT_RESET_HOURS;
  if (s.state === 'exhausted' && s.since && Date.now() - Date.parse(s.since) > resetH * 3600_000) {
    return { state: 'ready', since: null, note: 'Đã qua thời gian làm mới gói' };
  }
  return s;
}

export function setToolStatus(id, state, note = '') {
  if (!TOOL_STATES[state]) throw new Error(`Trạng thái không hợp lệ: ${state}`);
  const cfg = loadConfig();
  cfg.toolStatus = cfg.toolStatus || {};
  cfg.toolStatus[id] = state === 'ready' ? { state, since: null, note } : { state, since: new Date().toISOString(), note };
  saveConfig(cfg);
  return cfg.toolStatus[id];
}

/** Dấu hiệu hết lượt/hết token trong đầu ra của CLI hoặc lỗi API. */
export function looksExhausted(text) {
  return /(usage limit|rate limit|quota|exhausted|resource_exhausted|too many requests|\b429\b|limit reached|out of credits|insufficient_quota|hết lượt|đã đạt giới hạn|reached your .*limit)/i.test(String(text || ''));
}

// ---------- chọn công cụ ----------
const MODE_ORDER = ['cli', 'api', 'paste'];

/**
 * Chọn công cụ cho một việc: theo thứ tự ưu tiên, có năng lực cần, còn token, có cách kết nối dùng được.
 * prefer: id công cụ muốn dùng trước (nếu dùng được). exclude: các id bỏ qua.
 * Trả về { tool, mode } hoặc null.
 */
export function pickTool({ capability, prefer = null, exclude = [], modes = MODE_ORDER, tools = null, order = null } = {}) {
  const list = tools || listTools();
  const ordered = order ? [...list].sort((a, b) => idx(order, a.id) - idx(order, b.id)) : list;
  const cands = ordered.filter((t) => !exclude.includes(t.id) && (!capability || t.capabilities.includes(capability)) && t.status.state !== 'exhausted');
  if (prefer) {
    const p = cands.find((t) => t.id === prefer);
    if (p) cands.unshift(p);
  }
  for (const t of cands) {
    const m = modes.find((x) => t.modes[x]);
    if (m) return { tool: t, mode: m };
  }
  return null;
}
const idx = (arr, id) => {
  const i = arr.indexOf(id);
  return i < 0 ? 1e9 : i;
};
