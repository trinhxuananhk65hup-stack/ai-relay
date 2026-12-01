// Danh mục ứng dụng AI: mỗi "hồ sơ app" cho NuaXospt biết cách mở app, mở chat mới, gửi tin
// và app có cầu nối MCP hay không. Người dùng sửa được hồ sơ có sẵn hoặc thêm app mới trong Cài đặt.

/**
 * Trường của một hồ sơ:
 * - label: tên hiển thị
 * - appName: tên app trên Mac (trong thư mục Applications), để trống nếu chỉ dùng web
 * - url: địa chỉ web (mở khi không có app, hoặc dùng thay app)
 * - bridge: 'mcp' (đọc/ghi bộ nhớ dự án qua cầu nối), 'cli' (Claude Code/Codex chạy bằng lệnh) hoặc 'none'
 * - newChatKey: phím mở chat mới, ví dụ 'cmd+n' ('' nếu không có)
 * - sendKey: phím gửi: 'enter' hoặc 'cmd+enter'
 * - focusKey: phím đưa con trỏ vào ô chat trước khi dán (không bắt buộc, ví dụ 'escape')
 * - openDelay: số giây chờ app mở trước khi dán
 * - aliases: từ khoá để tự nhận ra con AI theo tên người dùng gõ
 * - limitHint: dấu hiệu sắp hết lượt (chỉ để nhắc người dùng)
 */
export const BUILTIN_APPS = {
  'claude-desktop': {
    label: 'Claude Desktop', appName: 'Claude', url: 'https://claude.ai/new', bridge: 'mcp',
    newChatKey: 'cmd+n', sendKey: 'enter', openDelay: 1.2, aliases: ['claude'],
    limitHint: 'Claude báo "đã dùng 95%" hoặc "sắp tới giới hạn" ở dưới ô chat.',
  },
  'claude-code': {
    label: 'Claude Code', appName: '', url: '', bridge: 'cli', newChatKey: '', sendKey: 'enter', openDelay: 0,
    aliases: ['claude code'], limitHint: 'NuaXospt tự đọc cảnh báo trong lịch sử trên máy.',
  },
  codex: {
    label: 'Codex', appName: 'Codex', url: 'https://chatgpt.com/codex', bridge: 'cli', newChatKey: '', sendKey: 'enter', openDelay: 0,
    aliases: ['codex'], limitHint: 'NuaXospt tự đọc % đã dùng trong lịch sử trên máy.',
  },
  chatgpt: {
    label: 'ChatGPT', appName: 'ChatGPT', url: 'https://chatgpt.com/', bridge: 'none',
    newChatKey: 'cmd+n', sendKey: 'enter', openDelay: 1.2, aliases: ['chatgpt', 'chat gpt', 'gpt', 'openai'],
    limitHint: 'ChatGPT báo đã hết lượt dùng mô hình hiện tại.',
  },
  gemini: {
    label: 'Gemini', appName: 'Gemini', url: 'https://gemini.google.com/app', bridge: 'none',
    newChatKey: 'cmd+shift+o', sendKey: 'enter', openDelay: 1.5, aliases: ['gemini', 'bard'],
    limitHint: 'Gemini báo đã đạt giới hạn, hãy thử lại sau.',
  },
  antigravity: {
    label: 'Antigravity', appName: 'Antigravity', url: 'https://antigravity.google', bridge: 'mcp',
    newChatKey: 'cmd+l', sendKey: 'enter', openDelay: 1.5, aliases: ['antigravity', 'antigra', 'agy'],
    limitHint: 'Antigravity báo đã hết lượt dùng mô hình hiện tại.',
  },
  cursor: {
    label: 'Cursor', appName: 'Cursor', url: 'https://cursor.com', bridge: 'mcp',
    newChatKey: 'cmd+l', sendKey: 'enter', openDelay: 1.5, aliases: ['cursor'],
    mcpConfigPath: '~/.cursor/mcp.json', mcpKey: 'mcpServers',
    limitHint: 'Cursor báo đã hết lượt yêu cầu nhanh (fast requests).',
  },
  windsurf: {
    label: 'Windsurf', appName: 'Windsurf', url: 'https://windsurf.com', bridge: 'mcp',
    newChatKey: 'cmd+l', sendKey: 'enter', openDelay: 1.5, aliases: ['windsurf', 'codeium'],
    mcpConfigPath: '~/.codeium/windsurf/mcp_config.json', mcpKey: 'mcpServers',
    limitHint: '',
  },
  'gemini-cli': {
    label: 'Gemini CLI', appName: '', url: '', bridge: 'mcp',
    newChatKey: '', sendKey: 'enter', openDelay: 0, aliases: ['gemini cli'],
    mcpConfigPath: '~/.gemini/settings.json', mcpKey: 'mcpServers',
    limitHint: '',
  },
  vscode: {
    label: 'VS Code (Copilot / Cline)', appName: 'Visual Studio Code', url: 'https://vscode.dev', bridge: 'mcp',
    newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: ['vscode', 'vs code', 'cline', 'roo code'],
    mcpConfigPath: '~/Library/Application Support/Code/User/mcp.json', mcpKey: 'servers',
    limitHint: '',
  },
  zed: {
    label: 'Zed AI', appName: 'Zed', url: 'https://zed.dev', bridge: 'mcp',
    newChatKey: '', sendKey: 'enter', openDelay: 1.2, aliases: ['zed'],
    mcpConfigPath: '~/.config/zed/settings.json', mcpKey: 'context_servers',
    limitHint: '',
  },
  trae: {
    label: 'Trae IDE', appName: 'Trae', url: 'https://www.trae.ai', bridge: 'mcp',
    newChatKey: 'cmd+l', sendKey: 'enter', openDelay: 1.5, aliases: ['trae'],
    limitHint: '',
  },
  copilot: {
    label: 'Microsoft Copilot', appName: 'Copilot', url: 'https://copilot.microsoft.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: ['copilot', 'bing'], limitHint: '',
  },
  grok: {
    label: 'Grok (xAI)', appName: 'Grok', url: 'https://grok.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: ['grok', 'xai'], limitHint: '',
  },
  perplexity: {
    label: 'Perplexity', appName: 'Perplexity', url: 'https://www.perplexity.ai', bridge: 'none',
    newChatKey: 'cmd+k', sendKey: 'enter', openDelay: 1.5, aliases: ['perplexity'], limitHint: '',
  },
  deepseek: {
    label: 'DeepSeek', appName: '', url: 'https://chat.deepseek.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 3, aliases: ['deepseek'], limitHint: '',
  },
  qwen: {
    label: 'Qwen Chat (Alibaba)', appName: '', url: 'https://chat.qwen.ai', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['qwen', 'tongyi'], limitHint: '',
  },
  kimi: {
    label: 'Kimi (Moonshot)', appName: 'Kimi', url: 'https://www.kimi.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['kimi', 'moonshot'], limitHint: '',
  },
  manus: {
    label: 'Manus AI', appName: 'Manus', url: 'https://manus.im', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['manus'], limitHint: '',
  },
  notebooklm: {
    label: 'Google NotebookLM', appName: '', url: 'https://notebooklm.google.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['notebooklm', 'notebook lm'], limitHint: '',
  },
  mistral: {
    label: 'Mistral Le Chat', appName: '', url: 'https://chat.mistral.ai/chat', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 3, aliases: ['mistral', 'le chat'], limitHint: '',
  },
  poe: {
    label: 'Poe', appName: 'Poe', url: 'https://poe.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: ['poe'], limitHint: '',
  },
  bolt: {
    label: 'Bolt.new', appName: '', url: 'https://bolt.new', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['bolt', 'bolt.new'], limitHint: '',
  },
  lovable: {
    label: 'Lovable', appName: '', url: 'https://lovable.dev', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['lovable'], limitHint: '',
  },
  v0: {
    label: 'v0 (Vercel)', appName: '', url: 'https://v0.dev', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['v0', 'vercel v0'], limitHint: '',
  },
  replit: {
    label: 'Replit Agent', appName: 'Replit', url: 'https://replit.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['replit'], limitHint: '',
  },
  midjourney: {
    label: 'Midjourney', appName: '', url: 'https://www.midjourney.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['midjourney', 'mj'], limitHint: '',
  },
  kling: {
    label: 'Kling AI', appName: '', url: 'https://klingai.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['kling'], limitHint: '',
  },
  sora: {
    label: 'Sora (OpenAI)', appName: '', url: 'https://sora.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['sora'], limitHint: '',
  },
  runway: {
    label: 'Runway', appName: '', url: 'https://app.runwayml.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['runway'], limitHint: '',
  },
  heygen: {
    label: 'HeyGen', appName: '', url: 'https://app.heygen.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['heygen'], limitHint: '',
  },
  elevenlabs: {
    label: 'ElevenLabs', appName: '', url: 'https://elevenlabs.io/app', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['elevenlabs'], limitHint: '',
  },
  suno: {
    label: 'Suno AI', appName: '', url: 'https://suno.com', bridge: 'none',
    newChatKey: '', sendKey: 'enter', openDelay: 2.5, aliases: ['suno'], limitHint: '',
  },
  other: {
    label: 'AI khác', appName: '', url: '', bridge: 'none', newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: [], limitHint: '',
  },
};

const KEY_RE = /^((cmd|shift|alt|option|ctrl)\+)*([a-z0-9]|enter|return|tab|space|escape|esc|[,./;=-])$/;
const APP_NAME_RE = /^[\p{L}\p{N} ._()&+-]{1,60}$/u;

export function normalizeKey(k) {
  return String(k || '').toLowerCase().replace(/\s+/g, '').replace(/command|⌘/g, 'cmd').replace(/control/g, 'ctrl');
}

export function validKey(k) {
  return !k || KEY_RE.test(normalizeKey(k));
}

/** Kiểm tra và chuẩn hoá một hồ sơ app (ném lỗi dễ hiểu nếu sai). */
export function cleanProfile(raw, base = {}) {
  const p = { ...base, ...raw };
  p.label = String(p.label || '').trim();
  if (!p.label) throw new Error('Cần đặt tên cho app AI');
  p.appName = String(p.appName || '').trim();
  if (p.appName && !APP_NAME_RE.test(p.appName)) throw new Error(`Tên app trên Mac không hợp lệ: ${p.appName}`);
  p.url = String(p.url || '').trim();
  if (p.url && !/^https:\/\/[^\s"'\\]+$/.test(p.url)) throw new Error('Địa chỉ web phải bắt đầu bằng https:// và không có dấu cách hay dấu nháy');
  p.bridge = ['mcp', 'cli', 'none'].includes(p.bridge) ? p.bridge : 'none';
  p.newChatKey = normalizeKey(p.newChatKey);
  p.sendKey = normalizeKey(p.sendKey || 'enter');
  p.focusKey = normalizeKey(p.focusKey || '');
  if (!validKey(p.focusKey)) throw new Error(`Phím đưa con trỏ vào ô chat không hợp lệ: ${raw.focusKey}`);
  if (!validKey(p.newChatKey)) throw new Error(`Phím mở chat mới không hợp lệ: ${raw.newChatKey}. Ví dụ đúng: cmd+n, cmd+shift+o`);
  if (!validKey(p.sendKey)) throw new Error(`Phím gửi không hợp lệ: ${raw.sendKey}. Ví dụ đúng: enter, cmd+enter`);
  const d = Number(p.openDelay);
  p.openDelay = Number.isFinite(d) ? Math.min(10, Math.max(0, d)) : 1.5;
  p.aliases = (Array.isArray(p.aliases) ? p.aliases : String(p.aliases || '').split(','))
    .map((x) => String(x).trim().toLowerCase())
    .filter(Boolean);
  p.limitHint = String(p.limitHint || '').trim();
  p.mcpConfigPath = String(p.mcpConfigPath || '').trim();
  p.mcpKey = String(p.mcpKey || 'mcpServers').trim() || 'mcpServers';
  if (p.mcpConfigPath && p.bridge === 'none') p.bridge = 'mcp';
  return p;
}

/** Gộp danh mục có sẵn với phần người dùng sửa/thêm (config.apps). Mọi AI đều bình đẳng, đều khai báo được cầu nối MCP. */
export function mergeApps(custom = {}) {
  const out = {};
  for (const [id, b] of Object.entries(BUILTIN_APPS)) {
    const o = custom[id];
    const merged = { ...b, ...(o || {}), id, builtin: true, edited: !!o };
    merged.bridge = ['mcp', 'cli', 'none'].includes(merged.bridge) ? merged.bridge : b.bridge;
    merged.mcp = merged.bridge !== 'none' || !!merged.mcpConfigPath;
    out[id] = merged;
  }
  for (const [id, c] of Object.entries(custom)) {
    if (BUILTIN_APPS[id]) continue;
    const merged = { ...BUILTIN_APPS.other, ...c, id, builtin: false, edited: true };
    merged.bridge = ['mcp', 'cli', 'none'].includes(merged.bridge) ? merged.bridge : (merged.mcpConfigPath ? 'mcp' : 'none');
    merged.mcp = merged.bridge !== 'none' || !!merged.mcpConfigPath;
    out[id] = merged;
  }
  return out;
}

/** Đoán app từ tên con AI người dùng gõ (khớp từ khoá dài nhất trước). */
export function guessApp(apps, aiName) {
  const s = String(aiName || '').toLowerCase();
  if (!s.trim()) return null;
  let best = null;
  let bestLen = 0;
  for (const a of Object.values(apps)) {
    for (const al of a.aliases || []) {
      if (al && s.includes(al) && al.length > bestLen) {
        best = a.id;
        bestLen = al.length;
      }
    }
  }
  return best || 'other';
}
