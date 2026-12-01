// Tiến trình chính của app NuaXospt (Electron).
import { app, BrowserWindow, ipcMain, clipboard, shell, dialog, Notification } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as store from '../core/store.js';
import * as handoff from '../core/handoff.js';
import { usageStatus } from '../core/sessions.js';
import * as integ from '../core/integrations.js';
import { relayHome } from '../core/paths.js';
import { autoSaveTick } from '../core/autosave.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let win = null;
let autoSave = { active: false, reason: '', lastRunAt: null, lastSavedAt: null, saved: [] };

// Lệnh để Claude Desktop / Claude Code / Codex chạy cầu nối MCP: chính app này ở chế độ Node.
function mcpLaunch() {
  return {
    command: process.execPath,
    args: [path.join(app.getAppPath(), 'mcp', 'server.js')],
    env: { ELECTRON_RUN_AS_NODE: '1', AI_RELAY_MCP: '1' },
  };
}

const APP_NAMES = { 'claude-desktop': 'Claude', chatgpt: 'ChatGPT', codex: 'Codex' };
const APP_URLS = { 'claude-desktop': 'https://claude.ai', chatgpt: 'https://chatgpt.com', codex: 'https://chatgpt.com/codex' };

function openAiApp(kind) {
  const name = APP_NAMES[kind];
  if (process.platform === 'darwin' && name) {
    execFile('open', ['-a', name], (err) => {
      if (err && APP_URLS[kind]) shell.openExternal(APP_URLS[kind]);
    });
    return;
  }
  if (APP_URLS[kind]) shell.openExternal(APP_URLS[kind]);
}

function projectView(p) {
  const docs = store.readProjectDocs(p.id);
  return {
    ...p,
    files: store.listProjectFiles(p.id).length,
    statePreview: docs.state.slice(0, 4000),
    digestNewer: handoff.isDigestNewer(p.id),
  };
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
    accounts: cfg.accounts,
    kinds: store.ACCOUNT_KINDS,
    projects: store.listProjects().map(projectView),
    settings: {
      dailyTime: cfg.dailyTime,
      usageThreshold: cfg.usageThreshold,
      keepSnapshots: cfg.keepSnapshots,
      lastDailyRun: cfg.lastDailyRun,
      openAtLogin: app.getLoginItemSettings().openAtLogin,
    },
    usage,
    autoSave,
    integrations: integ.integrationStatus(),
    appPath: app.getAppPath(),
    runningFromDmg: app.getAppPath().startsWith('/Volumes/'),
  };
}

const handlers = {
  state: () => fullState(),
  addAccount: (a) => store.addAccount(a),
  updateAccount: ({ id, patch }) => store.updateAccount(id, patch),
  removeAccount: (id) => store.removeAccount(id),
  createProject: (p) => store.createProject(p),
  updateProject: ({ id, patch }) => store.updateProject(id, patch),
  readDocs: (id) => store.readProjectDocs(id),
  pickFolder: async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  },
  addFiles: async (id) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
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
  completeMove: (id) => {
    const p = store.completeMove(id);
    const to = store.getAccount(p.ownerAccountId);
    const prompt = handoff.resumePrompt(id, to);
    clipboard.writeText(prompt);
    return { project: projectView(p), to, prompt };
  },
  cancelMove: (id) => projectView(store.cancelMove(id)),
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
  n.on('click', () => win?.show());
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
  win?.webContents.send('relay:changed');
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
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    createWindow();
    setTimeout(tick, 3000);
    setInterval(tick, 120_000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  // Trên Mac giữ app chạy nền khi đóng cửa sổ để vẫn chụp hằng ngày và nhắc khi sắp hết lượt.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
