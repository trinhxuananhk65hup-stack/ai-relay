// Kho dữ liệu dự án của NuaXospt: tài khoản, dự án, bàn giao, nhật ký, quyết định.
// Mọi thứ là file chữ thường trên máy người dùng, mở được bằng bất kỳ trình soạn thảo nào.
import { BUILTIN_APPS, mergeApps, cleanProfile } from './apps.js';
import fs from 'node:fs';
import path from 'node:path';
import { relayHome, projectsDir, configPath, projectDir } from './paths.js';
import { upsertActivity, removeActivity } from './activity.js';

// Loại tài khoản = id của hồ sơ app AI (xem core/apps.js). Giữ tên ACCOUNT_KINDS cho mã cũ.
export const ACCOUNT_KINDS = Object.fromEntries(
  Object.entries(BUILTIN_APPS).map(([id, a]) => [id, { label: a.label, mcp: a.bridge !== 'none' }]),
);

const DEFAULT_CONFIG = {
  version: 1,
  accounts: [],
  dailyTime: '21:00',
  usageThreshold: 95, // từ mức này trở đi: tự lưu liên tục (0 token)
  lastDailyRun: null,
  keepSnapshots: 14,
  autoPaste: true, // tự dán và gửi lời nhắn vào Claude Desktop/ChatGPT
  autoCliHandoff: true, // tự nhờ Claude Code/Codex ghi bàn giao khi tới ngưỡng
  // Sau khi chuyển: 'ask' = chờ người dùng mở đúng chỗ trong Claude rồi bấm Gửi; 'newchat' = tự bấm Cmd+N
  // (Cmd+N mở chat mới TRONG Project Claude đang mở, nên dễ rơi nhầm chỗ).
  resumeMode: 'ask',
};

const FILES = {
  project: 'PROJECT.md',
  state: 'STATE.md',
  decisions: 'DECISIONS.md',
  log: 'LOG.md',
  meta: 'relay.json',
};

const now = () => new Date().toISOString();
const today = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(p, data) {
  ensureDir(path.dirname(p));
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

export function slugify(name) {
  const s = String(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || 'du-an';
}

// ---------- Cấu hình & tài khoản ----------

export function loadConfig() {
  ensureDir(relayHome());
  const cfg = { ...DEFAULT_CONFIG, ...readJson(configPath(), {}) };
  if (!Array.isArray(cfg.accounts)) cfg.accounts = [];
  // Tài khoản tạo từ bản cũ chỉ có "name": coi đó là email, chưa đặt tên con AI.
  for (const a of cfg.accounts) {
    if (a.email === undefined) a.email = a.name || '';
    if (a.aiName === undefined) a.aiName = '';
    if (!a.name) a.name = accountDisplayName(a);
    // Bản 0.3.3 chưa có loại Gemini: con AI tên Gemini được tạo với loại "AI khác".
    if (a.kind === 'other' && /gemini/i.test(a.aiName || '')) a.kind = 'gemini';
    if (a.kind === 'other' && /(antigra|\bagy\b)/i.test(a.aiName || '')) a.kind = 'antigravity';
  }
  return cfg;
}

export function saveConfig(cfg) {
  writeJson(configPath(), cfg);
  return cfg;
}

export function updateSettings(patch) {
  const cfg = loadConfig();
  for (const k of ['dailyTime', 'usageThreshold', 'keepSnapshots', 'lastDailyRun', 'autoPaste', 'autoCliHandoff', 'resumeMode']) {
    if (patch[k] !== undefined) cfg[k] = patch[k];
  }
  if (!['ask', 'newchat'].includes(cfg.resumeMode)) cfg.resumeMode = 'ask';
  if (cfg.dailyTime && !/^\d{2}:\d{2}$/.test(cfg.dailyTime)) throw new Error('Giờ phải có dạng HH:MM');
  return saveConfig(cfg);
}

// ---------- hồ sơ app AI ----------
export function listApps() {
  return mergeApps(loadConfig().apps || {});
}

export function getAppProfile(id) {
  return listApps()[id] || null;
}

/** Sửa hồ sơ có sẵn (lưu phần khác mặc định) hoặc thêm app mới (id = null). */
export function saveApp(id, data) {
  const cfg = loadConfig();
  cfg.apps = cfg.apps || {};
  const all = mergeApps(cfg.apps);
  const base = id && all[id] ? all[id] : BUILTIN_APPS.other;
  const clean = cleanProfile(data, base);
  const keep = ['label', 'appName', 'url', 'bridge', 'mcpConfigPath', 'mcpKey', 'newChatKey', 'sendKey', 'focusKey', 'openDelay', 'aliases', 'limitHint'];
  const stored = Object.fromEntries(keep.map((k) => [k, clean[k]]));
  if (!id) {
    const b = slugify(clean.label);
    id = b;
    let n = 2;
    while (all[id]) id = `${b}-${n++}`;
  } else if (!all[id]) throw new Error(`Không tìm thấy app ${id}`);
  cfg.apps[id] = stored;
  saveConfig(cfg);
  return listApps()[id];
}

/** App có sẵn: về mặc định. App tự thêm: xoá (nếu không tài khoản nào đang dùng). */
export function resetApp(id) {
  const cfg = loadConfig();
  if (!cfg.apps?.[id]) return listApps()[id] || null;
  if (!BUILTIN_APPS[id] && cfg.accounts.some((a) => a.kind === id)) throw new Error('Còn tài khoản đang dùng app này, hãy đổi app cho tài khoản đó trước.');
  delete cfg.apps[id];
  saveConfig(cfg);
  return listApps()[id] || null;
}

export function listAccounts() {
  return loadConfig().accounts;
}

/** Tên hiển thị: "<tên con AI> · <email>" (một email có thể mua nhiều con AI khác nhau). */
export function accountDisplayName({ email, aiName }) {
  const e = String(email || '').trim();
  const ai = String(aiName || '').trim();
  return ai && e ? `${ai} · ${e}` : ai || e;
}

export function addAccount({ name, email, aiName = '', kind, note = '', appName = '' }) {
  email = String(email || name || '').trim();
  aiName = String(aiName || '').trim();
  if (!email && !aiName) throw new Error('Cần nhập email (tài khoản đăng nhập) hoặc tên con AI');
  if (!listApps()[kind]) throw new Error(`Loại tài khoản không hợp lệ: ${kind}`);
  const cfg = loadConfig();
  const display = accountDisplayName({ email, aiName });
  const base = slugify(display);
  let id = base;
  let i = 2;
  while (cfg.accounts.some((a) => a.id === id)) id = `${base}-${i++}`;
  const acc = { id, name: display, email, aiName, kind, note };
  if (String(appName).trim()) acc.appName = String(appName).trim();
  // Đặt cạnh các con AI khác của cùng email để dễ nhìn.
  let at = -1;
  cfg.accounts.forEach((a, idx) => {
    if (email && a.email && a.email.toLowerCase() === email.toLowerCase()) at = idx;
  });
  if (at >= 0) cfg.accounts.splice(at + 1, 0, acc);
  else cfg.accounts.push(acc);
  saveConfig(cfg);
  return acc;
}

export function updateAccount(id, patch) {
  const cfg = loadConfig();
  const acc = cfg.accounts.find((a) => a.id === id);
  if (!acc) throw new Error(`Không tìm thấy tài khoản ${id}`);
  if (patch.email !== undefined) acc.email = String(patch.email).trim();
  if (patch.aiName !== undefined) acc.aiName = String(patch.aiName).trim();
  if (patch.name && patch.email === undefined && patch.aiName === undefined) acc.email = String(patch.name).trim();
  if (!acc.email && !acc.aiName) throw new Error('Cần nhập email hoặc tên con AI');
  acc.name = accountDisplayName(acc);
  if (patch.note !== undefined) acc.note = patch.note;
  if (patch.appName !== undefined) acc.appName = String(patch.appName).trim();
  if (patch.kind) {
    if (!listApps()[patch.kind]) throw new Error('Loại tài khoản không hợp lệ');
    acc.kind = patch.kind;
  }
  saveConfig(cfg);
  return acc;
}

export const NEAR_LIMIT_RULE =
  'TÀI KHOẢN NÀY ĐÃ DÙNG TỚI KHOẢNG 95% GÓI. Từ giờ, sau mỗi bước lớn (xong một phần việc, chốt một quyết định, tạo/sửa file quan trọng), hãy gọi write_handoff với bản bàn giao NGẮN GỌN (vài gạch đầu dòng mỗi mục) để nếu bị cắt giữa chừng thì tài khoản khác làm tiếp được ngay.';

/** Bật/tắt chế độ "Đã tới 95%" cho một tài khoản (người dùng tự gạt khi thấy AI báo mức dùng). */
export function setAccountNearLimit(id, on) {
  return setAccountTokenState(id, on ? 'near' : 'ready');
}

/** Đặt trạng thái token của một tài khoản: 'ready' (Sẵn sàng), 'near' (Gần hết 95%), 'exhausted' (Hết token). */
export function setAccountTokenState(id, state) {
  if (!['ready', 'near', 'exhausted'].includes(state)) throw new Error('Trạng thái token không hợp lệ');
  const cfg = loadConfig();
  const acc = cfg.accounts.find((a) => a.id === id);
  if (!acc) throw new Error(`Không tìm thấy tài khoản ${id}`);
  acc.tokenState = state;
  acc.nearLimit = state !== 'ready';
  acc.nearLimitSince = state === 'ready' ? null : acc.nearLimitSince || now();
  saveConfig(cfg);
  return acc;
}

/** Dự án đang thuộc tài khoản ở chế độ gần hết gói? */
export function projectNearLimit(id) {
  const p = getProject(id);
  return !!getAccount(p?.ownerAccountId)?.nearLimit;
}

export function removeAccount(id) {
  const cfg = loadConfig();
  cfg.accounts = cfg.accounts.filter((a) => a.id !== id);
  saveConfig(cfg);
  for (const p of listProjects()) {
    if (p.ownerAccountId === id) saveMeta(p.id, { ...p, ownerAccountId: null });
  }
}

export function getAccount(id) {
  return listAccounts().find((a) => a.id === id) || null;
}

// ---------- Dự án ----------

function metaPath(id) {
  return path.join(projectDir(id), FILES.meta);
}

let folderSyncHook = null;
export function setFolderSyncHook(fn) {
  folderSyncHook = fn;
}

function saveMeta(id, meta) {
  const clean = { ...meta };
  delete clean.dir;
  delete clean.state; // trạng thái hiện tại là suy ra (xem projectActivity), không lưu
  writeJson(metaPath(id), clean);
  if (folderSyncHook) {
    try { folderSyncHook(id); } catch { /* bỏ qua nếu thư mục ngoài chưa sẵn sàng */ }
  }
}

export function projectPaths(id) {
  const dir = projectDir(id);
  return {
    dir,
    project: path.join(dir, FILES.project),
    state: path.join(dir, FILES.state),
    decisions: path.join(dir, FILES.decisions),
    log: path.join(dir, FILES.log),
    files: path.join(dir, 'files'),
    transcripts: path.join(dir, 'transcripts'),
    snapshots: path.join(dir, 'snapshots'),
    autoDigest: path.join(dir, 'AUTO-DIGEST.md'),
  };
}

export function listProjects() {
  const dir = projectsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(metaPath(d.name)))
    .map((d) => getProject(d.name))
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// Trạng thái hoạt động TỰ ĐỘNG (giống phiên chat): không có trạng thái do người dùng đặt tay.
//   working = AI đang làm · waiting = chờ bạn duyệt/phản hồi · done = vừa xong phiên, bạn chưa xem · idle = không có việc mới
export const ACTIVITY_STATES = { working: 'Đang làm', waiting: 'Chờ bạn', done: 'Đã xong', idle: 'Không hoạt động' };
export const PROJECT_CATEGORIES = { code: 'Lập trình', video: 'Video', other: 'Khác' };

/** Chuẩn hoá danh sách thư mục: bỏ trùng, đúng một thư mục chính. */
function cleanFolders(list) {
  const out = [];
  for (const f of list || []) {
    const p = typeof f === 'string' ? f : f?.path;
    if (!p || !String(p).trim()) continue;
    const abs = path.resolve(String(p).trim());
    if (out.some((x) => x.path === abs)) continue;
    out.push({ path: abs, label: String((typeof f === 'object' && f.label) || '').trim(), primary: !!(typeof f === 'object' && f.primary) });
  }
  if (out.length && !out.some((f) => f.primary)) out[0].primary = true;
  let seen = false;
  for (const f of out) {
    if (f.primary && seen) f.primary = false;
    if (f.primary) seen = true;
  }
  return out;
}

/** Bổ sung các trường mới (v0.5) cho dự án tạo từ bản cũ, không ghi đè dữ liệu có sẵn. */
function normalizeProject(meta) {
  const m = { ...meta };
  delete m.status; // bản 0.5 thử nghiệm có trạng thái đặt tay, nay bỏ
  m.state = projectActivity(m); // m.activity = sự kiện gốc đã lưu; m.state = trạng thái hiển thị
  if (!PROJECT_CATEGORIES[m.category]) m.category = 'other';
  if (m.deadline === undefined) m.deadline = null;
  if (!Array.isArray(m.aiQueue)) m.aiQueue = [];
  if (!Array.isArray(m.rules)) m.rules = [];
  if (!Array.isArray(m.skills)) m.skills = [];
  // Bản cũ chỉ có một "workdir": coi đó là thư mục chính.
  m.folders = cleanFolders(Array.isArray(m.folders) ? m.folders : m.workdir ? [{ path: m.workdir, label: 'Thư mục chính', primary: true }] : []);
  m.workdir = m.folders.find((f) => f.primary)?.path || null;
  return m;
}

/** Trạng thái hiện tại: suy ra từ yêu cầu chuyển đang chờ, còn lại theo sự kiện gần nhất. */
function projectActivity(m) {
  if (m.pendingHandoff) {
    return { state: 'waiting', reason: m.pendingHandoff.writtenAt ? 'Đã có bàn giao, chờ bạn hoàn tất chuyển AI' : 'Đang chuyển AI, chờ bàn giao', at: m.pendingHandoff.requestedAt };
  }
  const a = m.activity && ACTIVITY_STATES[m.activity.state] ? m.activity : { state: 'idle', reason: '', at: m.updatedAt || null };
  if (a.state === 'done' && a.seen) return { ...a, state: 'idle' };
  return { state: a.state, reason: a.reason || '', at: a.at || null, seen: !!a.seen };
}

/** Ghi trạng thái hoạt động mới (do sự kiện: AI đọc dự án, AI bàn giao, việc con chờ duyệt…). */
export function setActivity(id, state, reason = '') {
  if (!ACTIVITY_STATES[state]) throw new Error(`Trạng thái không hợp lệ: ${state}`);
  const meta = readJson(metaPath(id), null);
  if (!meta) throw new Error(`Không tìm thấy dự án ${id}`);
  meta.activity = { state, reason, at: now(), seen: false };
  saveMeta(id, meta);
  return getProject(id);
}

/** Bạn đã mở xem dự án: "Đã xong" chuyển thành "Không hoạt động". */
export function markProjectSeen(id) {
  const meta = readJson(metaPath(id), null);
  if (!meta?.activity || meta.activity.state !== 'done' || meta.activity.seen) return getProject(id);
  meta.activity.seen = true;
  saveMeta(id, meta);
  return getProject(id);
}

export function getProject(id) {
  const meta = readJson(metaPath(id), null);
  if (!meta) return null;
  return { ...normalizeProject(meta), id, dir: projectDir(id) };
}

/** Tìm dự án theo id, tên, hoặc một phần tên (không phân biệt dấu). */
// Khoảng cách Levenshtein (số chữ phải sửa) giữa hai chuỗi.
function editDistance(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Các dự án có tên/id gần đúng với chữ gõ (sai tối đa 1 chữ nếu ngắn hơn 10 ký tự, 2 chữ nếu dài hơn), xếp theo độ gần.
export function fuzzyProjectMatches(query) {
  const q = slugify(query);
  const limit = q.length < 10 ? 1 : 2;
  const scored = [];
  for (const p of listProjects()) {
    const d = Math.min(editDistance(q, p.id), editDistance(q, slugify(p.name)));
    if (d <= limit) scored.push({ p, d });
  }
  scored.sort((x, y) => x.d - y.d);
  return scored;
}

export function findProject(query) {
  if (!query) return null;
  const direct = getProject(query);
  if (direct) return direct;
  const q = slugify(query);
  const all = listProjects();
  const exact =
    all.find((p) => slugify(p.name) === q) ||
    all.find((p) => p.id.includes(q) || slugify(p.name).includes(q));
  if (exact) return exact;
  // Gõ sai 1–2 chữ: chỉ chọn khi có đúng một dự án gần nhất, không đoán khi có nhiều dự án ngang nhau.
  const fuzzy = fuzzyProjectMatches(query);
  if (fuzzy.length && (fuzzy.length === 1 || fuzzy[0].d < fuzzy[1].d)) return fuzzy[0].p;
  return null;
}

export function requireProject(query) {
  const p = findProject(query);
  if (!p) {
    const close = query ? fuzzyProjectMatches(query) : [];
    if (close.length > 1) {
      const sug = close.map(({ p: x }) => `"${x.name}" (${x.id})`).join(', ');
      throw new Error(`Không tìm thấy dự án "${query}". Có nhiều dự án gần giống, hãy gõ rõ hơn: ${sug}`);
    }
    const names = listProjects().map((x) => `"${x.name}" (${x.id})`).join(', ') || 'chưa có dự án nào';
    throw new Error(`Không tìm thấy dự án "${query}". Các dự án hiện có: ${names}`);
  }
  return p;
}

export function createProject({ name, goal = '', workdir = null, folders = null, ownerAccountId = null, details = '', category = 'other', deadline = null }) {
  if (!name || !String(name).trim()) throw new Error('Cần đặt tên dự án');
  ensureDir(projectsDir());
  let id = slugify(name);
  let i = 2;
  while (fs.existsSync(projectDir(id))) id = `${slugify(name)}-${i++}`;
  const p = projectPaths(id);
  ensureDir(p.dir);
  ensureDir(p.files);
  ensureDir(p.transcripts);
  const fl = cleanFolders(folders || (workdir ? [{ path: workdir, label: 'Thư mục chính', primary: true }] : []));
  workdir = fl.find((f) => f.primary)?.path || null;
  const meta = normalizeProject({
    name: String(name).trim(),
    goal: goal || '',
    workdir,
    folders: fl,
    category,
    deadline,
    ownerAccountId,
    createdAt: now(),
    updatedAt: now(),
    lastHandoffAt: null,
    pendingHandoff: null,
    history: [],
    links: [],
  });
  saveMeta(id, meta);
  fs.writeFileSync(
    p.project,
    `# ${meta.name}\n\n## Mục tiêu\n\n${goal || '(chưa ghi)'}\n\n## Yêu cầu, phong cách, quy định cố định\n\n${details || '- (bổ sung tại đây)'}\n` +
      (workdir ? `\n## Thư mục làm việc\n\n${workdir}\n` : ''),
  );
  fs.writeFileSync(p.state, `# Bàn giao: ${meta.name}\n\n_Chưa có bàn giao nào._\n`);
  fs.writeFileSync(p.decisions, `# Quyết định và những cách đã thử\n\n`);
  fs.writeFileSync(p.log, `# Nhật ký\n\n`);
  appendLog(id, 'Tạo dự án', 'NuaXospt');
  return getProject(id);
}

export function updateProject(id, patch) {
  const p = getProject(id);
  if (!p) throw new Error(`Không tìm thấy dự án ${id}`);
  const next = { ...p };
  for (const k of ['name', 'goal', 'ownerAccountId', 'deadline', 'aiQueue', 'orchestrator', 'orchestratorSessions', 'switchSuggestion', 'autoContinue', 'rules', 'skills']) {
    if (patch[k] !== undefined) next[k] = patch[k];
  }
  if (patch.category !== undefined) {
    if (!PROJECT_CATEGORIES[patch.category]) throw new Error(`Loại dự án không hợp lệ: ${patch.category}`);
    next.category = patch.category;
  }
  if (next.deadline && !/^\d{4}-\d{2}-\d{2}$/.test(next.deadline)) throw new Error('Hạn chót phải có dạng YYYY-MM-DD');
  if (patch.folders !== undefined) next.folders = cleanFolders(patch.folders);
  else if (patch.workdir !== undefined && (patch.workdir ? path.resolve(patch.workdir) : null) !== next.workdir) {
    // Mã cũ đổi "workdir" = đổi thư mục chính, giữ các thư mục phụ.
    const rest = next.folders.filter((f) => !f.primary).map((f) => ({ ...f, primary: false }));
    next.folders = cleanFolders(patch.workdir ? [{ path: patch.workdir, label: 'Thư mục chính', primary: true }, ...rest] : rest);
  }
  next.workdir = next.folders.find((f) => f.primary)?.path || null;
  next.updatedAt = now();
  saveMeta(id, next);
  return getProject(id);
}

/** Thêm thư mục trên máy vào dự án (không tạo, không sửa gì trên ổ đĩa). */
export function addProjectFolder(id, { path: folderPath, label = '', primary = false }) {
  const p = requireProject(id);
  if (!folderPath) throw new Error('Cần chọn thư mục');
  const abs = path.resolve(folderPath);
  let folders = p.folders.filter((f) => f.path !== abs);
  if (primary) folders = folders.map((f) => ({ ...f, primary: false }));
  folders.push({ path: abs, label, primary });
  return updateProject(p.id, { folders });
}

/** Gỡ thư mục khỏi danh sách của dự án. CHỈ gỡ khỏi danh sách, KHÔNG BAO GIỜ xoá thư mục trên máy. */
export function removeProjectFolder(id, folderPath) {
  const p = requireProject(id);
  const abs = path.resolve(folderPath);
  return updateProject(p.id, { folders: p.folders.filter((f) => f.path !== abs) });
}

export function setPrimaryFolder(id, folderPath) {
  const p = requireProject(id);
  const abs = path.resolve(folderPath);
  if (!p.folders.some((f) => f.path === abs)) throw new Error('Thư mục này chưa được gắn vào dự án');
  return updateProject(p.id, { folders: p.folders.map((f) => ({ ...f, primary: f.path === abs })) });
}

/** Đổi đường dẫn một thư mục (ví dụ khôi phục trên máy mới, thư mục nằm chỗ khác). Giữ nhãn và vai trò chính/phụ. */
export function replaceProjectFolder(id, oldPath, newPath) {
  const p = requireProject(id);
  const from = path.resolve(oldPath);
  const to = path.resolve(newPath);
  if (!p.folders.some((f) => f.path === from)) throw new Error('Thư mục cũ không thuộc dự án');
  return updateProject(p.id, { folders: p.folders.map((f) => (f.path === from ? { ...f, path: to } : f)) });
}

export function removeProject(id, { skipDisk = false } = {}) {
  const p = getProject(id);
  if (!p) throw new Error(`Không tìm thấy dự án ${id}`);
  for (const otherId of [...(p.links || [])]) {
    try { linkProjects(id, otherId, false); } catch { /* bỏ qua */ }
  }
  const internalRoot = path.resolve(projectsDir()) + path.sep;
  const targetDir = path.resolve(p.dir);
  if (!targetDir.startsWith(internalRoot)) {
    throw new Error('Chặn an toàn: chỉ được xoá dữ liệu nội bộ trong NuaXospt, không đụng thư mục bên ngoài');
  }
  for (const f of p.folders || []) {
    const fp = path.resolve(f.path);
    // Chặn nếu xoá hồ sơ nội bộ sẽ kéo theo thư mục của người dùng (trùng hoặc nằm bên trong).
    if (fp === targetDir || fp.startsWith(targetDir + path.sep)) {
      throw new Error('Chặn an toàn: không bao giờ xoá Thư mục làm việc của người dùng');
    }
  }
  if (!skipDisk) fs.rmSync(targetDir, { recursive: true, force: true });
  return { id: p.id, name: p.name, dir: targetDir, workdir: p.workdir || null };
}

export function appendLog(id, text, agent = 'AI') {
  const p = projectPaths(id);
  fs.appendFileSync(p.log, `- [${now()}] (${agent}) ${String(text).replace(/\n+/g, ' ')}\n`);
}

export function addDecisions(id, { decisions = [], triedFailed = [] }, agent = 'AI') {
  const p = projectPaths(id);
  const lines = [];
  for (const d of decisions) lines.push(`- [${today()}] Quyết định: ${d} _(${agent})_`);
  for (const t of triedFailed) lines.push(`- [${today()}] Đã thử, không được: ${t} _(${agent})_`);
  if (lines.length) {
    fs.appendFileSync(p.decisions, lines.join('\n') + '\n');
    if (folderSyncHook) {
      try { folderSyncHook(id); } catch { /* bỏ qua */ }
    }
  }
}

function bullets(list) {
  const arr = (Array.isArray(list) ? list : [list]).filter((x) => x && String(x).trim());
  return arr.length ? arr.map((x) => `- ${x}`).join('\n') : '- (không có)';
}

export function renderHandoff(project, h, agent, at = now()) {
  return [
    `# Bàn giao: ${project.name}`,
    '',
    `_Cập nhật: ${at} · bởi ${agent}_`,
    '',
    '## Mục tiêu',
    '',
    h.goal || project.goal || '(xem PROJECT.md)',
    '',
    '## Đã xong',
    '',
    bullets(h.done),
    '',
    '## Đang làm dở',
    '',
    bullets(h.inProgress),
    '',
    '## Bước tiếp theo',
    '',
    bullets(h.nextSteps),
    '',
    '## Đã thử nhưng không được',
    '',
    bullets(h.triedFailed),
    '',
    '## Quyết định quan trọng',
    '',
    bullets(h.decisions),
    '',
    '## File quan trọng',
    '',
    bullets(h.files),
    '',
    '## Ghi chú',
    '',
    h.notes || '(không có)',
    '',
  ].join('\n');
}

/** Ghi bản bàn giao có cấu trúc (từ AI qua MCP). */
export function writeHandoff(id, h, agent = 'AI') {
  const project = getProject(id);
  if (!project) throw new Error(`Không tìm thấy dự án ${id}`);
  const p = projectPaths(id);
  const at = now();
  fs.writeFileSync(p.state, renderHandoff(project, h, agent, at));
  addDecisions(id, { decisions: h.decisions || [], triedFailed: h.triedFailed || [] }, agent);
  appendLog(id, `Ghi bàn giao. ${h.summary || ''}`.trim(), agent);
  const r = markHandoffWritten(id, at);
  return r.pendingHandoff ? r : setActivity(id, 'done', `${agent} đã bàn giao`);
}

/** Lưu bản bàn giao dán tay (ví dụ câu trả lời của ChatGPT). */
export function writeHandoffText(id, markdown, agent = 'Dán tay') {
  const project = getProject(id);
  if (!project) throw new Error(`Không tìm thấy dự án ${id}`);
  const text = String(markdown || '').trim();
  if (!text) throw new Error('Nội dung bàn giao đang trống');
  const at = now();
  const body = text.startsWith('# ') ? text : `# Bàn giao: ${project.name}\n\n${text}`;
  const withStamp = body.replace(/^(# .*\n)/, `$1\n_Cập nhật: ${at} · bởi ${agent}_\n`);
  fs.writeFileSync(projectPaths(id).state, withStamp + '\n');
  appendLog(id, 'Ghi bàn giao (dán tay)', agent);
  return markHandoffWritten(id, at);
}

function markHandoffWritten(id, at) {
  const meta = getProject(id);
  meta.lastHandoffAt = at;
  meta.updatedAt = at;
  if (meta.pendingHandoff) {
    meta.pendingHandoff.writtenAt = at;
    try {
      upsertActivity({
        id: `move-${id}`,
        kind: 'move',
        status: 'waiting',
        projectId: id,
        title: `Chuyển "${meta.name}"`,
        detail: `Đã có bàn giao → bấm hoàn tất sang ${accName(meta.pendingHandoff.toAccountId)}`,
      });
    } catch { /* bỏ qua */ }
  }
  saveMeta(id, meta);
  return getProject(id);
}

export function readProjectDocs(id) {
  const p = projectPaths(id);
  return {
    project: readText(p.project),
    state: readText(p.state),
    decisions: readText(p.decisions),
    log: readText(p.log),
    autoDigest: readText(p.autoDigest),
  };
}

export function tailLines(text, n) {
  const lines = String(text).trimEnd().split('\n');
  return lines.slice(-n).join('\n');
}

/** Danh sách file đính kèm của dự án (đệ quy, bỏ file ẩn), kèm kích thước. */
export function listProjectFiles(id, { max = 200 } = {}) {
  const root = projectPaths(id).files;
  const out = [];
  const walk = (dir) => {
    if (out.length >= max || !fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (out.length < max) out.push({ path: path.relative(root, full), size: fs.statSync(full).size });
    }
  };
  walk(root);
  return out;
}

export function saveProjectFile(id, relPath, content) {
  const root = projectPaths(id).files;
  const target = path.resolve(root, relPath);
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('Đường dẫn file không hợp lệ');
  ensureDir(path.dirname(target));
  fs.writeFileSync(target, content);
  return target;
}

export function readProjectFile(id, relPath, maxBytes = 200_000) {
  const root = projectPaths(id).files;
  const target = path.resolve(root, relPath);
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error('Đường dẫn file không hợp lệ');
  const buf = fs.readFileSync(target);
  return buf.subarray(0, maxBytes).toString('utf8');
}

// ---------- Chuyển dự án giữa tài khoản ----------

/** Bước 1 khi kéo dự án từ A sang B: ghi nhận yêu cầu, chờ A viết bàn giao. */
export function requestMove(id, toAccountId) {
  const p = getProject(id);
  if (!p) throw new Error(`Không tìm thấy dự án ${id}`);
  if (toAccountId && !getAccount(toAccountId)) throw new Error('Không tìm thấy tài khoản đích');
  p.pendingHandoff = { fromAccountId: p.ownerAccountId, toAccountId, requestedAt: now(), writtenAt: null };
  p.updatedAt = now();
  saveMeta(id, p);
  appendLog(id, `Yêu cầu chuyển từ ${accName(p.ownerAccountId)} sang ${accName(toAccountId)}`, 'NuaXospt');
  try {
    upsertActivity({
      id: `move-${id}`,
      kind: 'move',
      status: 'waiting',
      projectId: id,
      title: `Chuyển "${p.name}"`,
      detail: `Chờ bàn giao từ ${accName(p.ownerAccountId)} → ${accName(toAccountId)}`,
    });
  } catch { /* bỏ qua */ }
  return getProject(id);
}

/** Bước 2: hoàn tất chuyển (sau khi đã có bàn giao, hoặc người dùng chọn bỏ qua). */
export function completeMove(id) {
  const p = getProject(id);
  if (!p?.pendingHandoff) throw new Error('Dự án không có yêu cầu chuyển nào đang chờ');
  const { fromAccountId, toAccountId } = p.pendingHandoff;
  p.history = [...(p.history || []), { at: now(), from: fromAccountId, to: toAccountId, handoffAt: p.pendingHandoff.writtenAt }];
  p.ownerAccountId = toAccountId;
  p.pendingHandoff = null;
  p.updatedAt = now();
  saveMeta(id, p);
  appendLog(id, `Đã chuyển sang ${accName(toAccountId)}`, 'NuaXospt');
  try {
    upsertActivity({
      id: `move-${id}`,
      kind: 'move',
      status: 'done',
      projectId: id,
      title: `Chuyển "${p.name}"`,
      detail: `Hoàn tất → ${accName(toAccountId)}`,
    });
  } catch { /* bỏ qua */ }
  return getProject(id);
}

export function cancelMove(id) {
  const p = getProject(id);
  if (!p) throw new Error(`Không tìm thấy dự án ${id}`);
  p.pendingHandoff = null;
  saveMeta(id, p);
  try { removeActivity(`move-${id}`); } catch { /* bỏ qua */ }
  return getProject(id);
}

function accName(id) {
  return getAccount(id)?.name || (id ? id : 'chưa gán');
}

/** Cầu nối ghi lại lúc AI đọc ngữ cảnh dự án (để app biết tài khoản mới đã nhận việc). */
/** Ghi lại lần gửi lời nhắn "làm tiếp" (để app hiện chat mới thuộc dự án nào, tài khoản nào). */
export function markResumeSent(id, { accountId, how }) {
  const meta = getProject(id);
  if (!meta) throw new Error(`Không tìm thấy dự án ${id}`);
  meta.lastResume = { at: now(), accountId: accountId || meta.ownerAccountId, how };
  saveMeta(id, meta);
  appendLog(id, `Gửi lời nhắn làm tiếp vào ${accName(meta.lastResume.accountId)} (${how})`, 'NuaXospt');
  return setActivity(id, 'working', `${accName(meta.lastResume.accountId)} đang làm`);
}

export function markContextRead(id) {
  const meta = getProject(id);
  if (!meta) return;
  meta.lastContextReadAt = now();
  saveMeta(id, meta);
  if (!meta.pendingHandoff) setActivity(id, 'working', `${accName(meta.ownerAccountId)} đang làm`);
}

export function markAutoSave(id) {
  const meta = getProject(id);
  if (!meta) return;
  meta.lastAutoSaveAt = now();
  saveMeta(id, meta);
}

// ---------- Chụp lại hằng ngày (không gọi AI) ----------

export function snapshotProject(id, { date = today(), keep } = {}) {
  const p = projectPaths(id);
  const dest = ensureDir(path.join(p.snapshots, date));
  for (const f of [p.project, p.state, p.decisions, p.log, p.autoDigest]) {
    if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dest, path.basename(f)));
  }
  fs.writeFileSync(
    path.join(dest, 'files.txt'),
    listProjectFiles(id, { max: 2000 }).map((f) => `${f.path}\t${f.size}`).join('\n') + '\n',
  );
  const k = keep ?? loadConfig().keepSnapshots ?? 14;
  const all = fs.readdirSync(p.snapshots).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - k))) {
    fs.rmSync(path.join(p.snapshots, old), { recursive: true, force: true });
  }
  return dest;
}

export { today, now, readText, ensureDir };

// ---------- Dùng chung giữa các dự án ----------

export function sharedDir() {
  return ensureDir(path.join(relayHome(), 'shared'));
}

/** Ghi chú chung cho mọi dự án (thương hiệu, phong cách, thông tin kênh…). */
export function sharedNotesPath() {
  const f = path.join(sharedDir(), 'COMMON.md');
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, '# Ghi chú chung cho mọi dự án\n\n<!-- Ghi ở đây những gì mọi dự án cần biết: thông tin kênh, thương hiệu, phong cách, công cụ hay dùng… -->\n');
  }
  return f;
}

export function readSharedNotes() {
  const t = readText(sharedNotesPath());
  // Bỏ phần chú thích mẫu để không tốn token khi chưa ghi gì.
  const body = t.replace(/<!--[\s\S]*?-->/g, '').replace(/^# .*\n/, '').trim();
  return body ? t.replace(/<!--[\s\S]*?-->/g, '').trim() : '';
}

export function appendSharedNote(text, agent = 'AI') {
  fs.appendFileSync(sharedNotesPath(), `\n- ${String(text).trim()} _(${agent}, ${today()})_\n`);
}

/** Liên kết hai chiều giữa các dự án. */
export function linkProjects(id, otherId, linked = true) {
  if (id === otherId) throw new Error('Không thể liên kết dự án với chính nó');
  const a = getProject(id);
  const b = getProject(otherId);
  if (!a || !b) throw new Error('Không tìm thấy dự án để liên kết');
  for (const [x, y] of [[a, b], [b, a]]) {
    const set = new Set(x.links || []);
    if (linked) set.add(y.id);
    else set.delete(y.id);
    x.links = [...set];
    saveMeta(x.id, x);
  }
  return getProject(id);
}

export function setLinks(id, ids) {
  const p = getProject(id);
  if (!p) throw new Error(`Không tìm thấy dự án ${id}`);
  const want = new Set((ids || []).filter((x) => x && x !== id && getProject(x)));
  for (const old of p.links || []) if (!want.has(old)) linkProjects(id, old, false);
  for (const n of want) linkProjects(id, n, true);
  return getProject(id);
}

export function linkedProjects(id) {
  const p = getProject(id);
  return (p?.links || []).map(getProject).filter(Boolean);
}

/** Danh sách file có sẵn của các dự án đã nối (files/, assets/, và file gần đây trong thư mục làm việc). */
export function linkedFilesReport(id, { maxPerFolder = 20 } = {}) {
  const links = linkedProjects(id);
  const out = [];
  for (const other of links) {
    const memoryFiles = listProjectFiles(other.id, { max: maxPerFolder }).map((f) => ({
      source: 'files',
      rel: f.path,
      path: path.join(projectPaths(other.id).files, f.path),
      size: f.size,
    }));
    const assetRoots = [...new Set([other.workdir && fs.existsSync(other.workdir) ? path.join(other.workdir, 'nuaxospt-assets') : null, path.join(other.dir, 'assets')].filter(Boolean))];
    const assetFiles = [];
    for (const d of assetRoots) {
      if (!fs.existsSync(d)) continue;
      for (const name of fs.readdirSync(d)) {
        const full = path.join(d, name);
        try {
          const s = fs.statSync(full);
          if (s.isFile()) assetFiles.push({ source: 'assets', rel: name, path: full, size: s.size, mtime: s.mtime.toISOString() });
        } catch { /* bỏ qua */ }
      }
    }
    assetFiles.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
    const workFiles = [];
    for (const fl of other.folders || []) {
      if (!fs.existsSync(fl.path)) continue;
      try {
        for (const e of fs.readdirSync(fl.path, { withFileTypes: true })) {
          if (e.name.startsWith('.') || e.name === 'node_modules') continue;
          const full = path.join(fl.path, e.name);
          if (e.isFile()) {
            const s = fs.statSync(full);
            workFiles.push({ source: 'workdir', folder: fl.path, rel: e.name, path: full, size: s.size });
          }
          if (workFiles.length >= maxPerFolder) break;
        }
      } catch { /* bỏ qua */ }
    }
    out.push({
      id: other.id,
      name: other.name,
      goal: other.goal,
      workdir: other.workdir,
      folders: other.folders || [],
      assetsDir: assetRoots[0] || null,
      files: [...assetFiles.slice(0, maxPerFolder), ...memoryFiles, ...workFiles],
    });
  }
  return out;
}

/** Đọc một file từ dự án ĐÃ NỐI (chặn đọc nếu hai dự án chưa nối, và chặn thoát thư mục). */
export function readLinkedFile(projectId, otherQuery, relPath, { maxBytes = 200_000 } = {}) {
  const p = requireProject(projectId);
  const other = requireProject(otherQuery);
  if (!(p.links || []).includes(other.id)) {
    throw new Error(`Dự án "${other.name}" chưa được nối với "${p.name}". Hãy nối hai dự án trước.`);
  }
  const rel = String(relPath || '').trim();
  if (!rel) throw new Error('Cần đường dẫn file');
  const roots = [
    projectPaths(other.id).files,
    other.workdir && fs.existsSync(other.workdir) ? path.join(other.workdir, 'nuaxospt-assets') : null,
    path.join(other.dir, 'assets'),
    ...(other.folders || []).map((f) => f.path),
  ].filter(Boolean).map((r) => path.resolve(r));
  // Cho phép truyền đường dẫn tuyệt đối (nếu nằm trong các thư mục hợp lệ của dự án kia) hoặc đường dẫn tương đối.
  let target = null;
  if (path.isAbsolute(rel)) {
    const abs = path.resolve(rel);
    if (roots.some((r) => abs === r || abs.startsWith(r + path.sep)) && fs.existsSync(abs)) target = abs;
  } else {
    for (const r of roots) {
      const cand = path.resolve(r, rel);
      if ((cand === r || cand.startsWith(r + path.sep)) && fs.existsSync(cand)) {
        target = cand;
        break;
      }
    }
  }
  if (!target) throw new Error(`Không tìm thấy file "${rel}" trong dự án đã nối "${other.name}"`);
  const st = fs.statSync(target);
  if (!st.isFile()) throw new Error(`"${rel}" không phải là file`);
  if (st.size > maxBytes) return { path: target, content: fs.readFileSync(target, 'utf8').slice(0, maxBytes) + '\n…(file dài, đã cắt bớt)' };
  return { path: target, content: fs.readFileSync(target, 'utf8') };
}

/** Chép một file từ dự án đã nối sang thư mục tài nguyên của dự án hiện tại (không ghi đè). */
export function copyFromLinkedProject(projectId, otherQuery, filePath) {
  const p = requireProject(projectId);
  const other = requireProject(otherQuery);
  if (!(p.links || []).includes(other.id)) throw new Error(`Dự án "${other.name}" chưa được nối với "${p.name}"`);
  const roots = [
    projectPaths(other.id).files,
    other.workdir && fs.existsSync(other.workdir) ? path.join(other.workdir, 'nuaxospt-assets') : null,
    path.join(other.dir, 'assets'),
    ...(other.folders || []).map((f) => f.path),
  ].filter(Boolean).map((r) => path.resolve(r));
  const abs = path.resolve(filePath);
  if (!roots.some((r) => abs === r || abs.startsWith(r + path.sep)) || !fs.existsSync(abs)) {
    throw new Error('File không thuộc dự án đã nối');
  }
  const destDir = p.workdir && fs.existsSync(p.workdir) ? path.join(p.workdir, 'nuaxospt-assets') : path.join(p.dir, 'assets');
  ensureDir(destDir);
  const ext = path.extname(abs);
  const base = slugify(path.basename(abs, ext)) || 'file';
  let dest = path.join(destDir, `${base}${ext.toLowerCase()}`);
  let i = 2;
  while (fs.existsSync(dest)) dest = path.join(destDir, `${base}-${i++}${ext.toLowerCase()}`);
  fs.copyFileSync(abs, dest);
  appendLog(p.id, `Lấy file "${path.basename(abs)}" từ dự án "${other.name}" → ${path.basename(dest)}`, 'NuaXospt');
  return dest;
}

const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

/** Tìm chữ trong mọi dự án (không phân biệt dấu): tài liệu, tên file. Trả về đoạn trích. */
export function searchProjects(query, { maxPerProject = 3, exclude = null } = {}) {
  const q = fold(query).trim();
  if (!q) throw new Error('Cần nhập từ khoá');
  const words = q.split(/\s+/);
  const out = [];
  for (const p of listProjects()) {
    if (p.id === exclude) continue;
    const docs = readProjectDocs(p.id);
    const hits = [];
    const sources = [
      ['PROJECT.md', docs.project],
      ['STATE.md', docs.state],
      ['DECISIONS.md', docs.decisions],
      ['files', listProjectFiles(p.id).map((f) => f.path).join('\n')],
    ];
    for (const [name, text] of sources) {
      for (const line of String(text).split('\n')) {
        const f = fold(line);
        if (words.every((w) => f.includes(w))) {
          hits.push({ source: name, text: line.trim().slice(0, 240) });
          if (hits.length >= maxPerProject) break;
        }
      }
      if (hits.length >= maxPerProject) break;
    }
    if (hits.length || words.every((w) => fold(p.name + ' ' + p.goal).includes(w))) {
      out.push({ id: p.id, name: p.name, goal: p.goal, hits });
    }
  }
  return out;
}
