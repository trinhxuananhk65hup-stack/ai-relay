// Tiến trình chính của app NuaXospt (Electron).
import { app, BrowserWindow, ipcMain, clipboard, shell, dialog, Notification, systemPreferences, nativeImage } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as store from '../core/store.js';
import * as handoff from '../core/handoff.js';
import { usageStatus, latestSessionsFor } from '../core/sessions.js';
import * as automation from '../core/automation.js';
import * as integ from '../core/integrations.js';
import { relayHome } from '../core/paths.js';
import { autoSaveTick } from '../core/autosave.js';
import * as tasks from '../core/tasks.js';
import * as folders from '../core/folders.js';

const here = path.dirname(fileURLToPath(import.meta.url));
app.setName('NuaXospt');

// ---------- Bàn giao tự động ----------

function accessibilityOk(ask = false) {
  if (process.platform !== 'darwin') return false;
  return systemPreferences.isTrustedAccessibilityClient(ask);
}

function openAccessibilitySettings() {
  shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
}

const CLI_KINDS = ['claude-code', 'codex'];

/** Phiên Claude Code/Codex gần nhất của dự án ứng với loại tài khoản. */
function sessionFor(project, kind) {
  if (!project.workdir) return null;
  return latestSessionsFor(project.workdir).find((s) => s.tool === kind) || null;
}

/**
 * Nhờ AI ở tài khoản đang giữ dự án ghi bàn giao, tự động nhất có thể.
 * method: 'cli' (Claude Code/Codex chạy nền) | 'desktop' (đã dán và gửi vào Claude Desktop)
 *       | 'desktop-reply' (đã gửi vào ChatGPT, cần dán câu trả lời) | 'need-permission' | 'manual'
 */
async function autoHandoff(id) {
  const p = store.getProject(id);
  const acc = store.getAccount(p.pendingHandoff?.fromAccountId ?? p.ownerAccountId);
  const prompt = handoff.handoffRequestPrompt(id, acc);
  clipboard.writeText(prompt);
  const cfg = store.loadConfig();
  if (acc && CLI_KINDS.includes(acc.kind)) {
    const s = sessionFor(p, acc.kind);
    if (!s) return { method: 'manual', prompt, error: 'Không tìm thấy phiên nào trong thư mục làm việc của dự án.' };
    const r = await automation.cliHandoff(s, prompt);
    const after = store.getProject(id);
    const written = !!after.lastHandoffAt && after.lastHandoffAt !== p.lastHandoffAt;
    if (!written) {
      try {
        handoff.buildAutoDigest(id); // dự phòng 0 token
      } catch {
        /* bỏ qua */
      }
    }
    store.appendLog(id, written ? `Tự bàn giao qua ${acc.kind === 'codex' ? 'Codex' : 'Claude Code'}` : `Tự bàn giao không thành công: ${r.error || 'AI không ghi'}`, 'NuaXospt');
    return { method: 'cli', ok: written, tool: acc.kind, error: written ? null : r.error || 'AI chưa ghi bàn giao.', prompt };
  }
  if (automation.appNameFor(acc) && cfg.autoPaste) {
    if (!accessibilityOk(true)) return { method: 'need-permission', prompt };
    const r = await automation.pasteIntoApp(acc, { newChat: false, expect: prompt });
    if (!r.ok) return { method: r.needPermission ? 'need-permission' : 'manual', prompt, error: r.error, uncertain: !!r.uncertain, accountId: acc.id };
    return { method: acc.kind === 'claude-desktop' ? 'desktop' : 'desktop-reply', prompt, since: p.lastHandoffAt };
  }
  return { method: 'manual', prompt };
}

/** Gửi lời nhắn "làm tiếp" vào app của tài khoản mới (chat mới). */
// Mặc định KHÔNG tự bấm Cmd+N: trong Claude Desktop, Cmd+N mở chat mới bên trong Project Claude đang mở,
// nên chat có thể rơi vào nhầm Project. Người dùng mở đúng chỗ rồi bấm "Gửi vào ..." (sendResume).
async function autoResume(id, to) {
  const prompt = handoff.resumePrompt(id, to);
  clipboard.writeText(prompt);
  const cfg = store.loadConfig();
  const canPaste = !!(automation.appNameFor(to) && cfg.autoPaste);
  if (canPaste && cfg.resumeMode === 'newchat' && accessibilityOk(false)) {
    const r = await automation.pasteIntoApp(to, { newChat: true, expect: prompt });
    if (r.ok) store.markResumeSent(id, { accountId: to.id, how: 'tự mở chat mới' });
    if (!r.ok) return { prompt, autoSent: false, canSend: true, sendError: r.error, uncertain: !!r.uncertain };
    return { prompt, autoSent: true };
  }
  if (canPaste) openAiApp(to.id);
  return { prompt, autoSent: false, canSend: canPaste };
}

/** Dán và gửi lời nhắn "làm tiếp" vào cuộc trò chuyện ĐANG MỞ của app AI (người dùng đã chọn đúng chỗ). */
async function sendResume(id) {
  const p = store.getProject(id);
  if (!p) throw new Error(`Không tìm thấy dự án ${id}`);
  const to = store.getAccount(p.ownerAccountId);
  if (!automation.appNameFor(to)) throw new Error('Tài khoản này chưa có app trên Mac để tự gửi, hãy dán tay (hoặc ghi "Tên app trên Mac" khi sửa tài khoản).');
  if (!accessibilityOk(true)) return { ok: false, needPermission: true };
  const prompt = handoff.resumePrompt(id, to);
  clipboard.writeText(prompt);
  const r = await automation.pasteIntoApp(to, { newChat: false, expect: prompt });
  if (r.ok) store.markResumeSent(id, { accountId: to.id, how: 'gửi vào chat bạn chọn' });
  return r;
}

// Khi tới ngưỡng: tự nhờ Claude Code/Codex ghi bàn giao (tối đa 30 phút/lần mỗi dự án, chỉ khi phiên đang rảnh).
let cliRunning = false;
const lastCliHandoff = new Map();
async function maybeAutoCliHandoffs() {
  const cfg = store.loadConfig();
  if (!cfg.autoCliHandoff || cliRunning) return;
  cliRunning = true;
  try {
    for (const p of store.listProjects()) {
      const acc = store.getAccount(p.ownerAccountId);
      if (!acc || !CLI_KINDS.includes(acc.kind)) continue;
      const s = sessionFor(p, acc.kind);
      if (!s) continue;
      const idleMs = Date.now() - s.mtimeMs;
      const newerThanHandoff = !p.lastHandoffAt || s.mtimeMs > Date.parse(p.lastHandoffAt);
      const recent = Date.now() - (lastCliHandoff.get(p.id) || 0) < 30 * 60_000;
      if (idleMs < 2 * 60_000 || !newerThanHandoff || recent) continue;
      lastCliHandoff.set(p.id, Date.now());
      const r = await autoHandoff(p.id);
      notify(`cli-${p.id}-${Date.now()}`, r.ok ? `Đã tự bàn giao "${p.name}"` : `Chưa tự bàn giao được "${p.name}"`,
        r.ok ? `${acc.name} đã ghi bàn giao (gần hết gói).` : 'Đã lưu bản tóm tắt từ lịch sử thay thế. Mở NuaXospt để xem.');
    }
  } finally {
    cliRunning = false;
  }
}
let win = null;
// Trên Mac đóng cửa sổ nhưng app vẫn chạy nền: luôn kiểm tra cửa sổ còn sống trước khi dùng.
const winAlive = () => !!win && !win.isDestroyed();
function showWindow() {
  if (!winAlive()) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
let autoSave = { active: false, reason: '', lastRunAt: null, lastSavedAt: null, saved: [] };

// Lệnh để Claude Desktop / Claude Code / Codex chạy cầu nối MCP: chính app này ở chế độ Node.
function mcpLaunch() {
  return {
    command: process.execPath,
    args: [path.join(app.getAppPath(), 'mcp', 'server.js')],
    env: { ELECTRON_RUN_AS_NODE: '1', AI_RELAY_MCP: '1' },
  };
}

/** Mở app AI: nhận id tài khoản (dùng hồ sơ app + tên app riêng) hoặc id hồ sơ app. */
function openAiApp(target) {
  const a = store.getAccount(target) || { kind: target };
  const prof = automation.profileFor(a) || store.getAppProfile(a.kind);
  if (!prof) return;
  const web = () => prof.url && shell.openExternal(prof.url);
  if (process.platform === 'darwin' && prof.appName) {
    execFile('open', ['-a', prof.appName], (err) => {
      if (err) web();
    });
    return;
  }
  web();
}

function projectView(p) {
  const docs = store.readProjectDocs(p.id);
  let t = { total: 0, done: 0, percent: 0, milestones: [] };
  try {
    t = tasks.listTasks(p.id);
  } catch { /* bỏ qua */ }
  return {
    ...p,
    files: store.listProjectFiles(p.id).length,
    statePreview: docs.state.slice(0, 4000),
    digestNewer: handoff.isDigestNewer(p.id),
    tasks: { total: t.total, done: t.done, percent: t.percent },
  };
}

/** Đường dẫn an toàn bên trong một thư mục đã gắn vào dự án (chặn thoát ra ngoài). */
function folderPath(id, folder, rel = '') {
  const p = store.requireProject(id);
  const f = p.folders.find((x) => x.path === path.resolve(folder));
  if (!f) throw new Error('Thư mục này không thuộc dự án');
  const full = path.resolve(f.path, rel || '.');
  if (full !== f.path && !full.startsWith(f.path + path.sep)) throw new Error('Đường dẫn nằm ngoài thư mục dự án');
  return full;
}

function fullState() {
  const cfg = store.loadConfig();
  let usage = null;
  try {
    usage = usageStatus(cfg.usageThreshold);
  } catch (e) {
    usage = { error: e.message };
  }
  return {
    home: relayHome(),
    accounts: cfg.accounts.map((a) => ({ ...a, app: automation.appNameFor(a) || (a.kind === 'codex' ? 'Codex' : null) })),
    kinds: store.listApps(),
    projects: store.listProjects().map(projectView),
    states: store.ACTIVITY_STATES,
    categories: store.PROJECT_CATEGORIES,
    settings: {
      dailyTime: cfg.dailyTime,
      usageThreshold: cfg.usageThreshold,
      keepSnapshots: cfg.keepSnapshots,
      lastDailyRun: cfg.lastDailyRun,
      openAtLogin: app.getLoginItemSettings().openAtLogin,
      autoPaste: cfg.autoPaste !== false,
      autoCliHandoff: cfg.autoCliHandoff !== false,
      resumeMode: cfg.resumeMode || 'ask',
      accessibility: accessibilityOk(false),
    },
    usage,
    autoSave,
    integrations: integ.integrationStatus(),
    appPath: app.getAppPath(),
    runningFromDmg: app.getAppPath().startsWith('/Volumes/'),
    isDev: !app.isPackaged,
  };
}

const handlers = {
  state: () => fullState(),
  addAccount: (a) => store.addAccount(a),
  updateAccount: ({ id, patch }) => store.updateAccount(id, patch),
  removeAccount: (id) => store.removeAccount(id),
  createProject: (p) => store.createProject(p),
  updateProject: ({ id, patch }) => store.updateProject(id, patch),
  removeProject: async (id) => {
    const p = store.removeProject(id, { skipDisk: true });
    const internalRoot = path.resolve(relayHome(), 'projects') + path.sep;
    if (path.resolve(p.dir).startsWith(internalRoot)) {
      try {
        await shell.trashItem(p.dir);
      } catch {
        fs.rmSync(p.dir, { recursive: true, force: true });
      }
    }
    return p;
  },
  readDocs: (id) => store.readProjectDocs(id),
  pickFolder: async () => {
    const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }) : dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] }));
    return r.canceled ? null : r.filePaths[0];
  },
  addFiles: async (id) => {
    const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] }) : dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] }));
    if (r.canceled) return 0;
    const dest = store.projectPaths(id).files;
    fs.mkdirSync(dest, { recursive: true });
    for (const f of r.filePaths) fs.copyFileSync(f, path.join(dest, path.basename(f)));
    store.appendLog(id, `Thêm ${r.filePaths.length} file`, 'Người dùng');
    return r.filePaths.length;
  },
  copy: (text) => {
    clipboard.writeText(String(text || ''));
    return true;
  },
  handoffPrompt: (id) => {
    const p = store.getProject(id);
    return handoff.handoffRequestPrompt(id, store.getAccount(p.pendingHandoff?.fromAccountId ?? p.ownerAccountId));
  },
  resumePrompt: ({ id, accountId }) => {
    const p = store.getProject(id);
    return handoff.resumePrompt(id, store.getAccount(accountId ?? p.ownerAccountId));
  },
  autoHandoff: (id) => autoHandoff(id),
  accessibility: () => ({ ok: accessibilityOk(false), platform: process.platform }),
  openAccessibility: () => {
    accessibilityOk(true);
    openAccessibilitySettings();
    return true;
  },
  testPaste: async (kind) => {
    const k = typeof kind === 'string' && kind ? kind : 'claude-desktop';
    const line = 'Thử NuaXospt: nếu bạn thấy dòng này trong ô chat thì tự gửi đã hoạt động (không cần gửi).';
    clipboard.writeText(line);
    return automation.pasteIntoApp(k, { send: false, expect: line });
  },
  startMove: ({ id, toAccountId }) => {
    const p = store.requestMove(id, toAccountId);
    const from = store.getAccount(p.pendingHandoff.fromAccountId);
    const prompt = handoff.handoffRequestPrompt(id, from);
    clipboard.writeText(prompt);
    return { project: projectView(p), from, to: store.getAccount(toAccountId), prompt };
  },
  pasteHandoff: ({ id, text, agent }) => projectView(store.writeHandoffText(id, text, agent)),
  autoDigest: (id) => {
    const f = handoff.buildAutoDigest(id);
    if (!f) throw new Error('Không tìm thấy phiên Claude Code/Codex nào cho thư mục làm việc của dự án này.');
    store.appendLog(id, 'Dựng tóm tắt tự động từ lịch sử trên máy', 'NuaXospt');
    return f;
  },
  completeMove: async (id) => {
    const p = store.completeMove(id);
    const to = store.getAccount(p.ownerAccountId);
    const r = await autoResume(id, to);
    return { project: projectView(p), to, ...r };
  },
  cancelMove: (id) => projectView(store.cancelMove(id)),
  saveApp: ({ id, data }) => store.saveApp(id || null, data),
  resetApp: (id) => store.resetApp(id),
  sendResume: (id) => sendResume(id),
  pressSend: async ({ accountId, projectId }) => {
    const r = await automation.pressSend(store.getAccount(accountId));
    if (r.ok && projectId) store.markResumeSent(projectId, { accountId, how: 'bạn xác nhận rồi gửi' });
    return r;
  },
  openFolder: (id) => shell.openPath(store.getProject(id).dir),
  openFiles: (id) => shell.openPath(store.projectPaths(id).files),
  openDoc: ({ id, doc }) => shell.openPath(store.projectPaths(id)[doc]),
  openHome: () => shell.openPath(relayHome()),
  openAiApp: (kind) => openAiApp(kind),
  installBridge: (kind) => integ.install(kind, mcpLaunch()),
  updateSettings: (patch) => {
    if (patch.openAtLogin !== undefined) app.setLoginItemSettings({ openAtLogin: !!patch.openAtLogin });
    return store.updateSettings(patch);
  },
  runDailyNow: () => handoff.runDaily({ force: true }),
  autoSaveNow: () => runAutoSave(true),
  setLinks: ({ id, ids }) => store.setLinks(id, ids),
  setNearLimit: ({ id, on }) => {
    const acc = store.setAccountNearLimit(id, on);
    // Nhắc ngay AI đang làm (nếu cuộc trò chuyện đang mở) bằng một lời nhắn ngắn để dán.
    const prompt = on
      ? `${store.NEAR_LIMIT_RULE} Nếu đang làm dự án trong NuaXospt mà chưa gọi get_project_context thì gọi ngay để biết id dự án.`
      : '';
    if (prompt) clipboard.writeText(prompt);
    return { account: acc, prompt };
  },
  openShared: () => shell.openPath(store.sharedNotesPath()),
  // ---------- quản lý dự án (v0.5) ----------
  markSeen: (id) => store.markProjectSeen(id),
  listTasks: (id) => tasks.listTasks(id),
  addTask: ({ id, text, milestone }) => tasks.addTask(id, text, { milestone }, 'Người dùng'),
  setTaskDone: ({ id, n, done }) => tasks.setTaskDone(id, n, done, 'Người dùng'),
  editTask: ({ id, n, text }) => tasks.editTask(id, n, text),
  removeTask: ({ id, n }) => tasks.removeTask(id, n),
  addMilestone: ({ id, title }) => tasks.addMilestone(id, title),
  folderReport: (id) => folders.projectFolderReport(store.requireProject(id)),
  addFolder: async ({ id, label, primary }) => {
    const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }) : dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] }));
    if (r.canceled) return null;
    const p = store.addProjectFolder(id, { path: r.filePaths[0], label: label || '', primary: !!primary });
    store.appendLog(id, `Gắn thư mục ${r.filePaths[0]}`, 'Người dùng');
    return p;
  },
  removeFolder: ({ id, folder }) => store.removeProjectFolder(id, folder),
  setPrimaryFolder: ({ id, folder }) => store.setPrimaryFolder(id, folder),
  openProjectFolder: ({ id, folder }) => shell.openPath(folderPath(id, folder)),
  revealFile: ({ id, folder, rel }) => shell.showItemInFolder(folderPath(id, folder, rel)),
};

for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(`relay:${name}`, async (_e, arg) => {
    try {
      return { ok: true, data: await fn(arg) };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });
}

// ---------- Việc nền: chụp hằng ngày + theo dõi mức dùng ----------

const notified = new Set();
function notify(key, title, body) {
  if (notified.has(key) || !Notification.isSupported()) return;
  notified.add(key);
  const n = new Notification({ title, body });
  n.on('click', () => showWindow());
  n.show();
}

// Từ ngưỡng (mặc định 95%) trở đi: tự lưu liên tục mỗi nhịp nếu có lời nhắn mới. Không tốn token.
function runAutoSave(force) {
  const r = autoSaveTick({ force });
  const wasActive = autoSave.active;
  autoSave = {
    active: r.active && !force ? true : force ? autoSave.active : false,
    reason: r.reason,
    threshold: r.threshold,
    lastRunAt: new Date().toISOString(),
    lastSavedAt: r.saved.length ? new Date().toISOString() : autoSave.lastSavedAt,
    saved: r.saved.length ? r.saved : autoSave.saved,
  };
  if (r.active && !force) maybeAutoCliHandoffs().catch((e) => console.error('Tự bàn giao lỗi:', e));
  if (r.active && !force && !wasActive) {
    notify(`autosave-${store.today()}-${r.reason}`, 'NuaXospt bắt đầu tự lưu liên tục',
      `${r.reason}. Các dự án đang làm sẽ được lưu mỗi 2 phút, không tốn token.`);
  }
  return r;
}

function tick() {
  try {
    const r = handoff.runDaily();
    if (r.ran) notify(`daily-${store.today()}`, 'NuaXospt đã chụp lại dự án', `${r.results.length} dự án đã được lưu bản chụp hôm nay (không tốn token).`);
  } catch (e) {
    console.error('Chụp hằng ngày lỗi:', e);
  }
  try {
    runAutoSave(false);
  } catch (e) {
    console.error('Tự lưu lỗi:', e);
  }
  if (winAlive() && !win.webContents.isDestroyed()) win.webContents.send('relay:changed');
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'NuaXospt',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    backgroundColor: '#f6f5f2',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.on('closed', () => {
    win = null;
  });
  win.loadFile(path.join(here, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady()) showWindow();
  });
  app.whenReady().then(() => {
    const rendererIcon = path.join(here, 'renderer', 'icon.png');
    if (process.platform === 'darwin' && app.dock && fs.existsSync(rendererIcon)) {
      const img = nativeImage.createFromPath(rendererIcon);
      if (!img.isEmpty()) app.dock.setIcon(img);
    }
    createWindow();
    setTimeout(tick, 3000);
    setInterval(tick, 120_000);
    app.on('activate', () => {
      if (!winAlive()) createWindow();
      else showWindow();
    });
  });
  // Trên Mac giữ app chạy nền khi đóng cửa sổ để vẫn chụp hằng ngày và nhắc khi sắp hết lượt.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
