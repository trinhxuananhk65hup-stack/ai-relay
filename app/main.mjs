// Tiến trình chính của app NuaXospt (Electron).
import { app, BrowserWindow, ipcMain, clipboard, shell, dialog, Notification, systemPreferences, nativeImage, powerMonitor } from 'electron';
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
import * as toolsMod from '../core/tools.js';
import * as secrets from '../core/secrets.js';
import * as jobs from '../core/jobs.js';
import * as orch from '../core/orchestrator.js';
import * as runner from '../core/runner.js';
import * as backup from '../core/backup.js';
import * as templates from '../core/templates.js';
import * as checkpoints from '../core/checkpoints.js';
import * as threads from '../core/threads.js';
import * as router from '../core/router.js';
import * as autopilot from '../core/autopilot.js';
import * as library from '../core/library.js';
import * as importer from '../core/importer.js';
import * as apiKeysMod from '../core/apikeys.js';
import * as folderSync from '../core/folder-sync.js';
import * as activity from '../core/activity.js';
import { safeStorage, webContents } from 'electron';
import os from 'node:os';

toolsMod.setCliFinder(automation.findCli);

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
  const isMove = !!p.pendingHandoff;
  const actId = isMove ? `move-${id}` : `handoff-${id}`;
  const actTitle = isMove ? `Chuyển "${p.name}"` : `Bàn giao "${p.name}"`;
  activity.upsertActivity({
    id: actId,
    kind: isMove ? 'move' : 'handoff',
    status: 'running',
    projectId: id,
    title: actTitle,
    detail: `Đang lấy bàn giao từ ${acc?.name || 'AI'}…`,
  });
  changed();
  if (acc && CLI_KINDS.includes(acc.kind)) {
    const s = sessionFor(p, acc.kind);
    if (!s) {
      activity.upsertActivity({ id: actId, status: 'waiting', detail: 'Chưa thấy phiên CLI · đã chép lệnh để dán tay' });
      changed();
      return { method: 'manual', prompt, error: 'Không tìm thấy phiên nào trong thư mục làm việc của dự án.' };
    }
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
    activity.upsertActivity({
      id: actId,
      status: isMove ? 'waiting' : (written ? 'done' : 'error'),
      detail: written ? (isMove ? 'Đã ghi bàn giao · bấm hoàn tất chuyển' : 'Đã tự động ghi bàn giao') : (r.error || 'AI chưa ghi bàn giao'),
    });
    changed();
    return { method: 'cli', ok: written, tool: acc.kind, error: written ? null : r.error || 'AI chưa ghi bàn giao.', prompt };
  }
  if (automation.appNameFor(acc) && cfg.autoPaste) {
    if (!accessibilityOk(true)) {
      activity.upsertActivity({ id: actId, status: 'error', detail: 'Cần cấp quyền Trợ năng để tự gửi' });
      changed();
      return { method: 'need-permission', prompt };
    }
    const r = await automation.pasteIntoApp(acc, { newChat: false, expect: prompt });
    if (!r.ok) {
      activity.upsertActivity({ id: actId, status: r.needPermission ? 'error' : 'waiting', detail: (r.error || 'Chờ dán tay lời nhắn bàn giao').slice(0, 120) });
      changed();
      return { method: r.needPermission ? 'need-permission' : 'manual', prompt, error: r.error, uncertain: !!r.uncertain, accountId: acc.id };
    }
    const hasMcp = !!store.listApps()[acc.kind]?.mcp;
    activity.upsertActivity({
      id: actId,
      status: 'waiting',
      detail: hasMcp ? `Đã gửi vào ${acc.name} · chờ AI ghi bàn giao…` : `Đã gửi vào ${acc.name} · chờ bạn dán câu trả lời`,
    });
    changed();
    return { method: acc.kind === 'claude-desktop' || hasMcp ? 'desktop' : 'desktop-reply', prompt, since: p.lastHandoffAt };
  }
  activity.upsertActivity({ id: actId, status: 'waiting', detail: 'Đã chép lệnh bàn giao · chờ bạn dán vào AI' });
  changed();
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

function readStatePreview(projectId, maxChars = 4000) {
  try {
    return fs.readFileSync(store.projectPaths(projectId).state, 'utf8').slice(0, maxChars);
  } catch {
    return '';
  }
}

function projectView(p) {
  let t = { total: 0, done: 0, percent: 0, milestones: [] };
  try {
    t = tasks.listTasks(p.id);
  } catch { /* bỏ qua */ }
  return {
    ...p,
    files: store.listProjectFiles(p.id).length,
    statePreview: readStatePreview(p.id),
    digestNewer: handoff.isDigestNewer(p.id),
    tasks: { total: t.total, done: t.done, percent: t.percent },
    workdirSync: folderSync.workdirSyncStatus(p.id),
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

// Bộ đệm ngắn hạn cho các tác vụ đọc ổ đĩa nặng để giao diện phản hồi tức thì (< 5ms).
let usageCache = { at: 0, thr: null, val: null };
let integCache = { at: 0, val: null };
const invalidateIntegCache = () => { integCache.at = 0; };

function cachedUsage(threshold) {
  const nowMs = Date.now();
  if (usageCache.val && usageCache.thr === threshold && nowMs - usageCache.at < 60_000) return usageCache.val;
  try {
    usageCache = { at: nowMs, thr: threshold, val: usageStatus(threshold) };
  } catch (e) {
    usageCache = { at: nowMs, thr: threshold, val: { error: e.message } };
  }
  return usageCache.val;
}

function cachedIntegrations(apps) {
  const nowMs = Date.now();
  if (integCache.val && nowMs - integCache.at < 15_000) return integCache.val;
  integCache = { at: nowMs, val: integ.integrationStatus(apps) };
  return integCache.val;
}

function fullState() {
  const cfg = store.loadConfig();
  const apps = store.listApps();
  return {
    home: relayHome(),
    accounts: cfg.accounts.map((a) => ({ ...a, app: automation.appNameFor(a) || (a.kind === 'codex' ? 'Codex' : null) })),
    kinds: apps,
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
    usage: cachedUsage(cfg.usageThreshold),
    autoSave,
    integrations: cachedIntegrations(apps),
    mcpSnippet: integ.mcpSnippet(mcpLaunch()),
    apiKeys: apiKeysMod.listApiKeys(),
    apiKeyMeta: {
      states: apiKeysMod.API_KEY_STATES,
      suggestions: apiKeysMod.SUGGESTED_SERVICES,
      secretsOk: secrets.secretsAvailable(),
    },
    appPath: app.getAppPath(),
    runningFromDmg: app.getAppPath().startsWith('/Volumes/'),
    isDev: !app.isPackaged,
    backup: (() => {
      const b = backup.backupSettings();
      return { targets: b.targets.length, lastBackupAt: b.lastBackupAt, failed: b.lastResults.some((x) => !x.ok) };
    })(),
    autopilot: { ...autopilot.autopilotSettings(), accepted: autopilotAccepted },
    activities: activity.listActivities(),
  };
}

// ---------- Điều phối (v0.5) ----------
const changed = () => {
  if (winAlive() && !win.webContents.isDestroyed()) win.webContents.send('relay:changed');
};

async function pasteToApp(appId, text, { newChat = true } = {}) {
  clipboard.writeText(text);
  if (!accessibilityOk(true)) return { ok: false, error: 'Cần quyền Trợ năng để tự dán (Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng)' };
  return automation.pasteIntoApp(appId, { newChat, expect: text });
}

const jobDeps = () => ({
  findCli: automation.findCli,
  getSecret: (name) => (name?.startsWith('api:') ? apiKeysMod.getActiveApiKey(name.slice(4)) : secrets.getSecret(name)),
  paste: pasteToApp,
  fetchImpl: globalThis.fetch,
});

async function ensureBridge(toolId) {
  const kind = { agy: 'antigravity', 'claude-code': 'claude-code', codex: 'codex' }[toolId];
  if (!kind) return;
  const st = integ.integrationStatus()[kind];
  if (!st?.installed) integ.install(kind, mcpLaunch());
}

const chatBusy = new Set(); // dự án đang có lượt chat chạy
const jobBusy = new Set(); // việc con đang chạy
let stopped = false; // vừa bấm Dừng tất cả: không tự chạy tiếp cho tới khi có thao tác mới

function chatDeps() {
  return { findCli: automation.findCli, ensureBridge, tasks };
}

async function runChat(projectId, fn) {
  if (chatBusy.has(projectId)) throw new Error('Điều phối viên đang trả lời tin nhắn trước, đợi một chút.');
  chatBusy.add(projectId);
  changed();
  try {
    return await fn();
  } finally {
    chatBusy.delete(projectId);
    changed();
  }
}

/** Gửi tin nhắn mà không chặn giao diện (trả lời về qua sự kiện "changed"). */
function startChat(projectId, text) {
  stopped = false;
  runChat(projectId, () => orch.sendChat(projectId, text, chatDeps()))
    .then((r) => {
      if (!winAlive() || !win.isFocused()) notify(`chat-${projectId}-${Date.now()}`, store.getProject(projectId)?.name || 'NuaXospt', r.message?.text?.slice(0, 120) || 'Điều phối viên đã trả lời');
    })
    .catch((e) => console.error('Chat lỗi:', e));
  return { started: true };
}

// ---------- luồng song song (hàng chờ, ngắt lượt, giới hạn song song, tự định tuyến) ----------
const threadBusy = new Set(); // "<dự án>/<luồng>" đang chạy một lượt
const pendingThreads = []; // hàng chờ khi vượt quá số luồng song song tối đa (maxParallel)
let autopilotAccepted = 0;
let acceptScanning = false;
const tKey = (pid, tid) => `${pid}/${tid}`;
function threadDeps() {
  return { findCli: automation.findCli, ensureBridge, tasks, paste: pasteToApp };
}

function drainPendingThreads() {
  if (stopped) return;
  const max = router.routingSettings().maxParallel;
  while (pendingThreads.length && threadBusy.size < max) {
    const next = pendingThreads.shift();
    if (!threadBusy.has(tKey(next.pid, next.tid))) startThread(next.pid, next.tid, next.text, next.opts);
  }
}

function startThread(pid, tid, text, opts = {}) {
  const k = tKey(pid, tid);
  if (threadBusy.has(k)) {
    // Luồng đang chạy: xếp vào hàng chờ của chính luồng đó để gộp gửi ngay khi xong lượt.
    threads.queueThreadMessage(pid, tid, text);
    changed();
    return { queued: true };
  }
  const max = router.routingSettings().maxParallel;
  if (threadBusy.size >= max && !opts.bypassLimit) {
    pendingThreads.push({ pid, tid, text, opts });
    try { threads.updateThread(pid, tid, { status: 'running', note: 'Đang chờ khe chạy song song…' }); } catch { /* bỏ qua */ }
    changed();
    return { waitingSlot: true };
  }
  stopped = false;
  threadBusy.add(k);
  changed();
  threads.sendThreadMessage(pid, tid, text, threadDeps(), opts)
    .then((t) => {
      // Nếu hết token và bật chế độ rảnh tay (tự chuyển công cụ), tự đổi sang công cụ thay thế sẵn sàng.
      const ap = autopilot.autopilotSettings();
      if (t.exhausted && ap.enabled && ap.autoSwitchTool && !opts.switchedOnce) {
        const alt = toolsMod.pickTool({ capability: 'code', exclude: [t.toolId], modes: ['cli', 'paste'] });
        if (alt) {
          threads.updateThread(pid, tid, { toolId: alt.tool.id, toolLabel: alt.tool.label, mode: alt.mode, model: '', sessionId: null, exhausted: false });
          jobs.logAction(`Chế độ rảnh tay: tự chuyển luồng "${t.title}" sang ${alt.tool.label} vì hết token`, { projectId: pid });
          setTimeout(() => startThread(pid, tid, text, { ...opts, switchedOnce: true }), 150);
          return;
        }
      }
      if (!winAlive() || !win.isFocused()) notify(`thread-${k}-${Date.now()}`, `${store.getProject(pid)?.name || 'NuaXospt'} · ${t.title}`, t.status === 'done' ? 'Luồng đã trả lời' : t.status === 'waiting' ? 'Đã gửi, chờ bạn nộp câu trả lời' : 'Luồng gặp lỗi');
    })
    .catch((e) => {
      try { threads.updateThread(pid, tid, { status: 'error' }); } catch { /* bỏ qua */ }
      console.error('Luồng lỗi:', e);
    })
    .finally(() => {
      threadBusy.delete(k);
      // Nếu có tin nhắn bạn gửi thêm trong lúc luồng đang chạy (hoặc vừa bấm Ngắt lượt), gộp thành 1 lượt và chạy ngay!
      if (!stopped) {
        try {
          const q = threads.takeThreadQueue(pid, tid);
          if (q.length) {
            const merged = router.mergeQueued(q);
            setTimeout(() => startThread(pid, tid, merged, { bypassLimit: true }), 80);
          }
        } catch { /* bỏ qua */ }
        setTimeout(drainPendingThreads, 120);
      }
      changed();
    });
  return { started: true };
}

/** Chọn công cụ phù hợp nhất cho luồng tự mở (0 token). */
function pickThreadTool(text) {
  const cap = router.guessCapability(text);
  const modes = cap === 'image' || cap === 'video' || cap === 'voice' ? ['paste', 'cli'] : ['cli', 'paste'];
  const c = toolsMod.pickTool({ capability: cap, modes }) || toolsMod.pickTool({ modes: ['cli', 'paste'] });
  if (!c) throw new Error('Chưa có công cụ nào dùng được. Vào Kho công cụ để kiểm tra.');
  return c;
}

/** Gửi tin nhắn thông minh (0 token): liên quan → xếp hàng vào luồng đang chạy; không liên quan → mở luồng song song; danh sách → tách nhiều luồng. */
function smartSend(pid, currentTid, text) {
  const p = store.requireProject(pid);
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Tin nhắn trống');
  const list = threads.listThreads(p.id).map((t) => ({
    ...t,
    busy: threadBusy.has(tKey(p.id, t.id)),
    recent: threads.recentUserMessages(p.id, t.id, 4),
  }));
  const decision = router.routeMessage(clean, { threads: list, current: currentTid || null });
  const hasGit = !!(p.workdir && fs.existsSync(path.join(p.workdir, '.git')));
  if (decision.action === 'send') {
    startThread(p.id, decision.threadId, clean);
    return { ...decision };
  }
  if (decision.action === 'queue') {
    threads.queueThreadMessage(p.id, decision.threadId, clean);
    changed();
    return { ...decision };
  }
  if (decision.action === 'split') {
    const ids = [];
    for (const item of decision.items) {
      const c = pickThreadTool(item.text);
      const t = threads.createThread(p.id, { title: item.title, toolId: c.tool.id, isolate: hasGit && c.mode === 'cli' });
      startThread(p.id, t.id, item.text);
      ids.push(t.id);
    }
    return { action: 'split', threadIds: ids, threadId: ids[0], count: ids.length, reason: decision.reason };
  }
  // action === 'new': mở luồng mới chạy song song ngay lập tức
  const c = pickThreadTool(clean);
  const t = threads.createThread(p.id, { title: router.titleFrom(clean), toolId: c.tool.id, isolate: hasGit && c.mode === 'cli' });
  startThread(p.id, t.id, clean);
  return { action: 'new', threadId: t.id, title: t.title, toolLabel: c.tool.label, reason: decision.reason };
}

/** Ngắt lượt đang chạy của một luồng và chạy ngay lệnh mới (hoặc hàng chờ). */
function interruptThread(pid, tid, text = '') {
  if (String(text || '').trim()) threads.queueThreadMessage(pid, tid, String(text).trim());
  const k = tKey(pid, tid);
  const killed = runner.stopProcess(k);
  if (!killed) {
    // Luồng không còn chạy nữa: gửi luôn hàng chờ nếu có.
    const q = threads.takeThreadQueue(pid, tid);
    if (q.length) startThread(pid, tid, router.mergeQueued(q));
  }
  changed();
  return { interrupted: killed };
}

/** Chạy các việc con đang chờ; báo cho Điều phối viên khi việc nó giao đã có kết quả. */
async function pumpJobs() {
  if (stopped) return;
  const open = jobs.allOpenJobs(store.listProjects);
  // Chế độ rảnh tay: tự duyệt các việc con đang chờ duyệt (và tự đổi công cụ nếu hết token).
  const ap = autopilot.autopilotSettings();
  if (ap.enabled && ap.autoApproveJobs) {
    for (const j of open.filter((x) => x.status === 'approval')) {
      const toolId = j.suggestTool && ap.autoSwitchTool ? j.suggestTool.id : null;
      if (j.suggestTool && !ap.autoSwitchTool) continue;
      try {
        jobs.approveJob(j.id, { toolId });
        jobs.logAction(`Chế độ rảnh tay: tự duyệt việc #${j.n} "${j.title}"${toolId ? ` (chuyển sang ${j.suggestTool.label})` : ''}`, { projectId: j.projectId });
      } catch { /* bỏ qua */ }
    }
  }
  const latestOpen = jobs.allOpenJobs(store.listProjects);
  const busyCliProjects = new Set(latestOpen.filter((x) => x.status === 'running' && x.mode === 'cli').map((x) => x.projectId));
  // Luồng đang chạy thẳng trong thư mục chính (không nhánh riêng) cũng chiếm thư mục đó.
  for (const k of threadBusy) {
    const [pid, tid] = k.split('/');
    try { if (!threads.getThread(pid, tid).worktree) busyCliProjects.add(pid); } catch { /* bỏ qua */ }
  }
  for (const j of latestOpen.filter((x) => x.status === 'queued' && !jobBusy.has(x.id))) {
    // Mỗi dự án chỉ chạy một việc CLI một lúc, để hai AI không sửa cùng thư mục cùng lúc.
    if (j.mode === 'cli' && (busyCliProjects.has(j.projectId) || chatBusy.has(j.projectId))) continue;
    if (j.mode === 'cli') busyCliProjects.add(j.projectId);
    jobBusy.add(j.id);
    orch.executeJob(j.id, jobDeps())
      .then((r) => {
        if (r.status === 'done') notify(`job-${j.id}`, `Xong việc #${j.n}`, `${r.toolLabel}: ${r.title}`);
        if (r.status === 'approval') notify(`job-ex-${j.id}`, 'Công cụ hết token', r.error || '');
      })
      .catch((e) => jobs.failJob(j.id, e.message))
      .finally(() => {
        jobBusy.delete(j.id);
        changed();
      });
  }
  // Việc do Điều phối viên giao đã xong/lỗi mà chưa báo lại: gửi một lượt cập nhật để nó làm tiếp.
  for (const p of store.listProjects()) {
    if (chatBusy.has(p.id) || p.autoContinue === false) continue;
    const finished = jobs.listJobs(p.id).filter((j) => ['Điều phối viên', 'Luồng'].includes(j.requestedBy) && ['done', 'failed'].includes(j.status) && !j.orchestratorNotified);
    if (!finished.length) continue;
    // Báo kết quả về đúng luồng đã giao việc (luồng cũ "Điều phối viên" nếu không rõ luồng).
    const byThread = new Map();
    for (const j of finished) {
      const tid = j.threadId || 'dieu-phoi-vien';
      if (!byThread.has(tid)) byThread.set(tid, []);
      byThread.get(tid).push(j);
    }
    for (const [tid, list] of byThread) {
      let t;
      try { t = threads.getThread(p.id, tid); } catch { t = null; }
      if (!t || t.mode !== 'cli' || threadBusy.has(tKey(p.id, tid))) continue;
      for (const j of list) jobs.updateJob(j.id, { orchestratorNotified: true });
      try { startThread(p.id, tid, orch.jobUpdateMessage(list), { system: true }); } catch { /* bỏ qua */ }
    }
  }
}

function stopAll() {
  stopped = true;
  pendingThreads.length = 0;
  const n = runner.stopAllProcesses();
  let c = 0;
  for (const j of jobs.allOpenJobs(store.listProjects)) {
    if (['queued', 'running'].includes(j.status)) {
      jobs.cancelJob(j.id, 'Bạn bấm Dừng tất cả');
      c++;
    }
  }
  jobs.logAction(`Dừng tất cả: ${n} tiến trình, ${c} việc con`);
  changed();
  return { processes: n, jobs: c };
}

/** Quét và tự bấm Allow/Accept trong các app AI được bạn cho phép (khi bật Chế độ rảnh tay). */
async function autopilotTick() {
  if (stopped || acceptScanning) return;
  const ap = autopilot.autopilotSettings();
  if (!ap.enabled || !ap.autoAcceptApps || !accessibilityOk(false)) return;
  acceptScanning = true;
  try {
    const r = await autopilot.scanAndAcceptApps({ settings: ap });
    if (r.clicked) {
      autopilotAccepted++;
      jobs.logAction(`Chế độ rảnh tay: tự bấm "${r.button}" trong ${r.app}`);
      changed();
    }
  } catch { /* bỏ qua */ } finally {
    acceptScanning = false;
  }
}

// ---------- theo dõi Downloads: bắt file vừa tải về cho việc đang chờ kết quả ----------
let dlWatcher = null;
function watchDownloads() {
  const dir = path.join(os.homedir(), 'Downloads');
  if (dlWatcher || !fs.existsSync(dir)) return;
  try {
    dlWatcher = fs.watch(dir, (ev, name) => {
      if (!name || !runner.isFinishedDownload(name)) return;
      setTimeout(() => attachDownload(path.join(dir, name)), 1500);
    });
  } catch (e) {
    console.error('Không theo dõi được Downloads:', e.message);
  }
}
const attached = new Set();
function attachDownload(file) {
  if (attached.has(file)) return;
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return;
  }
  if (!st.isFile() || st.size === 0) return;
  // Ưu tiên 1: Tự động bắt file bàn giao / gói file chốt (*-nuaxospt.md, *-xuat-file-chot*.md, .zip khi đang chờ Nhập từ AI)
  try {
    const autoImp = importer.autoIngestDownloadFile(file);
    if (autoImp) {
      attached.add(file);
      notify(
        `dl-imp-${file}`,
        `✓ Đã tự động nhận file vào "${autoImp.project.name}"`,
        autoImp.count ? `Đã bóc tách & ghép ${autoImp.count} file từ ${path.basename(file)} vào thư mục chính.` : `Đã cập nhật bàn giao từ ${path.basename(file)}.`,
      );
      changed();
      return;
    }
  } catch (e) {
    console.error('Tự động nhập file tải về lỗi:', e.message);
  }
  const waiting = jobs.allOpenJobs(store.listProjects).filter((j) => j.status === 'waiting_result' && j.mode === 'paste' && j.pastedAt && Date.parse(j.pastedAt) <= st.mtimeMs + 1000);
  if (!waiting.length) {
    // Không có việc con chờ: gắn cho luồng dán (ChatGPT, Gemini…) đang chờ câu trả lời gần nhất.
    const ts = threads.waitingPasteThreads(store.listProjects).filter((t) => t.waitingSince && Date.parse(t.waitingSince) <= st.mtimeMs + 1000);
    if (!ts.length) return;
    const t = ts.sort((a, b) => b.waitingSince.localeCompare(a.waitingSince))[0];
    attached.add(file);
    try {
      threads.submitThreadReply(t.projectId, t.id, { files: [{ from: file }], by: `${t.toolLabel} (tải về)` });
      notify(`dl-${file}`, `Luồng "${t.title}" đã nhận file`, path.basename(file));
      changed();
    } catch (e) {
      console.error('Gắn file cho luồng lỗi:', e.message);
    }
    return;
  }
  const j = waiting.sort((a, b) => b.pastedAt.localeCompare(a.pastedAt))[0];
  attached.add(file);
  try {
    jobs.submitJobResult(j.id, { files: [{ from: file }], by: `${j.toolLabel} (tải về)` });
    notify(`dl-${file}`, `Đã nhận kết quả việc #${j.n}`, path.basename(file));
    changed();
  } catch (e) {
    console.error('Gắn file tải về lỗi:', e.message);
  }
}

// ---------- quyền hệ thống ----------
const PERM_URLS = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  fullDisk: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
};
let cachedAutomation = { ok: null, at: 0 };
function testAutomation() {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', 'tell application "System Events" to get name of first process'], { timeout: 8000 }, (err) => {
      const ok = !err;
      cachedAutomation = { ok, at: Date.now() };
      resolve({ ok, error: err ? String(err.message).slice(0, 300) : null });
    });
  });
}
function checkDiskAccess(home) {
  const dl = path.join(home, 'Downloads');
  try {
    if (fs.existsSync(dl)) {
      fs.readdirSync(dl);
      return true;
    }
  } catch { /* chưa cấp quyền thư mục Tải về */ }
  for (const probe of [
    path.join(home, 'Library', 'Safari'),
    path.join(home, 'Library', 'Application Support', 'com.apple.TCC', 'TCC.db'),
  ]) {
    try {
      fs.accessSync(probe, fs.constants.R_OK);
      return true;
    } catch { /* bỏ qua */ }
  }
  return false;
}
async function permissionStatus({ force = false } = {}) {
  const home = os.homedir();
  const fullDisk = checkDiskAccess(home);
  let screen = 'unknown';
  try {
    screen = systemPreferences.getMediaAccessStatus('screen');
  } catch { /* bỏ qua */ }
  let automationOk = cachedAutomation.ok;
  if (process.platform === 'darwin' && (force || automationOk === null || Date.now() - cachedAutomation.at > 15_000)) {
    const r = await testAutomation();
    automationOk = r.ok;
  }
  return {
    accessibility: accessibilityOk(false),
    fullDisk,
    screen: screen === 'granted',
    automation: automationOk,
    appPath: app.getPath('exe'),
    platform: process.platform,
  };
}

/** Chỉ cho xem/mở file nằm trong thư mục tài nguyên hoặc thư mục của dự án. */
function allowedProjectFile(id, file) {
  const p = store.requireProject(id);
  const f = path.resolve(file);
  const roots = [jobs.assetsDir(id), path.join(store.projectPaths(id).dir), ...p.folders.map((x) => x.path)].map((r) => path.resolve(r));
  if (!roots.some((r) => f === r || f.startsWith(r + path.sep))) throw new Error('File không thuộc dự án');
  return f;
}

const handlers = {
  state: () => fullState(),
  addAccount: (a) => store.addAccount(a),
  updateAccount: ({ id, patch }) => store.updateAccount(id, patch),
  removeAccount: (id) => store.removeAccount(id),
  createProject: async (p) => {
    const created = store.createProject(p);
    if (p.template) await templates.applyTemplate(created.id, p.template);
    return store.getProject(created.id);
  },
  listTemplates: () => templates.listTemplates(),
  fileDiff: ({ id, cp, file }) => checkpoints.fileDiff(id, cp, file),
  revertCheckpoint: async ({ id, cp, trashAdded }) => {
    const r = await checkpoints.revertToCheckpoint(id, cp);
    let trashed = 0;
    if (trashAdded) {
      for (const f of r.added) {
        try {
          await shell.trashItem(f);
          trashed++;
        } catch { /* bỏ qua */ }
      }
    }
    store.appendLog(id, `Hoàn tác về mốc ${cp}: khôi phục ${r.restored.length} file${trashed ? `, chuyển ${trashed} file mới vào Thùng rác` : ''}`, 'Bạn');
    return { restored: r.restored.length, trashed, added: r.added.length };
  },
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
  pasteHandoff: ({ id, text, agent }) => {
    const updated = store.writeHandoffText(id, text, agent);
    try { tasks.reconcileTasksFromStateMarkdown(id, text, { addNewNext: true }, agent || 'Dán tay'); } catch { /* bỏ qua */ }
    return projectView(updated);
  },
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
  saveApp: ({ id, data }) => {
    const r = store.saveApp(id || null, data);
    invalidateIntegCache();
    return r;
  },
  resetApp: (id) => {
    const r = store.resetApp(id);
    invalidateIntegCache();
    return r;
  },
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
  installBridge: (kind) => {
    const r = integ.install(kind, mcpLaunch(), store.listApps());
    invalidateIntegCache();
    return r;
  },
  setAccountTokenState: ({ id, state }) => {
    const acc = store.setAccountTokenState(id, state);
    changed();
    return acc;
  },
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
  replaceFolder: async ({ id, folder }) => {
    const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openDirectory'] }) : dialog.showOpenDialog({ properties: ['openDirectory'] }));
    if (r.canceled) return null;
    return store.replaceProjectFolder(id, folder, r.filePaths[0]);
  },
  openWorkdirProgress: (id) => {
    const r = folderSync.pullFromWorkdir(id);
    if (r?.overview) shell.openPath(r.overview);
    return r;
  },
  syncProjectFolder: (id) => {
    const r = folderSync.pullFromWorkdir(id);
    changed();
    return r;
  },
  // ---------- kho công cụ ----------
  listTools: () => toolsMod.listTools(),
  toolMeta: () => ({ capabilities: toolsMod.CAPABILITIES, states: toolsMod.TOOL_STATES, providers: toolsMod.API_PROVIDERS, secretsOk: secrets.secretsAvailable() }),
  saveTool: ({ id, data }) => toolsMod.saveTool(id || null, data),
  removeTool: (id) => toolsMod.removeTool(id),
  setToolEnabled: ({ id, mode, on }) => toolsMod.setToolEnabled(id, mode, on),
  setToolStatus: ({ id, state }) => toolsMod.setToolStatus(id, state, 'Bạn đặt'),
  setToolOrder: (ids) => toolsMod.setToolOrder(ids),
  setApiKey: ({ provider, key }) => {
    if (!toolsMod.API_PROVIDERS[provider]) throw new Error('Nhà cung cấp không hợp lệ');
    secrets.setSecret(`api:${provider}`, key);
    jobs.logAction(`${key ? 'Lưu' : 'Xoá'} API key ${provider} (mã hoá trong Keychain)`);
    return { has: secrets.hasSecret(`api:${provider}`), masked: key ? secrets.maskSecret(key) : null };
  },
  // ---------- kho API key đa dịch vụ, đa key ----------
  listApiKeys: () => apiKeysMod.listApiKeys(),
  saveApiKey: (payload) => {
    const r = apiKeysMod.saveApiKey(payload);
    jobs.logAction(`Lưu API key "${r.label}" cho ${r.serviceLabel} (mã hoá Keychain)`);
    changed();
    return r;
  },
  setApiKeyState: ({ id, state }) => {
    const r = apiKeysMod.setApiKeyState(id, state);
    changed();
    return r;
  },
  setDefaultApiKey: (id) => {
    const r = apiKeysMod.setDefaultApiKey(id);
    changed();
    return r;
  },
  removeApiKey: (id) => {
    const ok = apiKeysMod.removeApiKey(id);
    changed();
    return ok;
  },
  copyApiKey: (id) => {
    const val = apiKeysMod.revealApiKey(id);
    if (!val) throw new Error('Không đọc được API key từ Keychain');
    clipboard.writeText(val);
    return true;
  },
  revealApiKey: (id) => {
    const val = apiKeysMod.revealApiKey(id);
    if (!val) throw new Error('Không đọc được API key từ Keychain');
    return val;
  },
  // ---------- quyền & dừng ----------
  permissions: (arg) => permissionStatus({ force: !!arg?.force }),
  openPermission: async (kind) => {
    if (kind === 'accessibility') accessibilityOk(true);
    if (kind === 'automation') {
      const r = await testAutomation();
      if (r.ok) {
        changed();
        return true;
      }
    }
    if (kind === 'fullDisk' && checkDiskAccess(os.homedir())) {
      changed();
      return true;
    }
    return shell.openExternal(PERM_URLS[kind] || PERM_URLS.accessibility);
  },
  testAutomation: async () => {
    const r = await testAutomation();
    changed();
    return r;
  },
  relaunchApp: () => {
    app.relaunch();
    app.exit(0);
    return true;
  },
  stopAll: () => stopAll(),
  // ---------- việc con & tài nguyên ----------
  listJobs: (id) => jobs.listJobs(id),
  createJob: ({ id, prompt, capability, toolId, title }) => {
    stopped = false;
    const j = jobs.createJob(id, { prompt, capability: capability || null, toolId: toolId || null, title, requestedBy: 'Bạn', autoApprove: true });
    setTimeout(pumpJobs, 200);
    return j;
  },
  approveJob: ({ jobId, toolId }) => {
    stopped = false;
    const j = jobs.approveJob(jobId, { toolId });
    setTimeout(pumpJobs, 200);
    return j;
  },
  cancelJob: (jobId) => jobs.cancelJob(jobId),
  retryJob: (jobId) => {
    stopped = false;
    const j = jobs.updateJob(jobId, { status: 'queued', error: null });
    setTimeout(pumpJobs, 200);
    return j;
  },
  submitJobText: ({ jobId, text }) => jobs.submitJobResult(jobId, { text, by: 'Bạn' }),
  submitJobFiles: async ({ jobId, paths }) => {
    let list = paths;
    if (!list?.length) {
      const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] }) : dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] }));
      if (r.canceled) return null;
      list = r.filePaths;
    }
    return jobs.submitJobResult(jobId, { files: list.map((f) => ({ from: f })), by: 'Bạn' });
  },
  copyJobPrompt: (jobId) => {
    const j = jobs.getJob(jobId);
    clipboard.writeText(j.pasteText || j.prompt);
    return true;
  },
  listAssets: (id) => jobs.listAssets(id),
  assetPreview: ({ id, file }) => {
    const f = allowedProjectFile(id, file);
    const ext = path.extname(f).slice(1).toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
    if (!mime || fs.statSync(f).size > 8 * 1024 * 1024) return null;
    return `data:${mime};base64,${fs.readFileSync(f).toString('base64')}`;
  },
  revealPath: ({ id, file }) => shell.showItemInFolder(allowedProjectFile(id, file)),
  openPath: ({ id, file }) => shell.openPath(allowedProjectFile(id, file)),
  // ---------- luồng song song ----------
  listThreads: (id) => threads.listThreads(id).map((t) => ({ ...t, busy: threadBusy.has(tKey(id, t.id)) })),
  createThread: ({ id, title, toolId, model, isolate, message }) => {
    const t = threads.createThread(id, { title, toolId, model, isolate });
    if (String(message || '').trim()) startThread(id, t.id, String(message).trim());
    return t;
  },
  readThread: ({ id, tid }) => ({ thread: threads.getThread(id, tid), messages: threads.readThreadChat(id, tid), busy: threadBusy.has(tKey(id, tid)) }),
  sendThread: ({ id, tid, text }) => {
    if (!String(text || '').trim()) throw new Error('Tin nhắn trống');
    return startThread(id, tid, String(text).trim());
  },
  smartSend: ({ id, currentTid, text }) => smartSend(id, currentTid, text),
  interruptThread: ({ id, tid, text }) => interruptThread(id, tid, text),
  clearThreadQueue: ({ id, tid }) => {
    const r = threads.clearThreadQueue(id, tid);
    changed();
    return r;
  },
  setRouting: (patch) => {
    const r = router.setRoutingSettings(patch);
    drainPendingThreads();
    changed();
    return r;
  },
  setAutopilot: (patch) => {
    const r = autopilot.setAutopilotSettings(patch);
    if (r.enabled) {
      stopped = false;
      jobs.logAction(`Bật chế độ rảnh tay (tự duyệt việc: ${r.autoApproveJobs ? 'có' : 'không'}, tự bấm Accept trong app AI: ${r.autoAcceptApps ? 'có' : 'không'}, tự đổi công cụ khi hết token: ${r.autoSwitchTool ? 'có' : 'không'})`);
      setTimeout(() => pumpJobs().catch(() => {}), 200);
    } else {
      jobs.logAction('Tắt chế độ rảnh tay');
    }
    changed();
    return r;
  },
  submitThreadReply: async ({ id, tid, text, paths, pick }) => {
    let files = (paths || []).map((f) => ({ from: f }));
    if (pick) {
      const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] }) : dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] }));
      if (r.canceled) return null;
      files = r.filePaths.map((f) => ({ from: f }));
    }
    return threads.submitThreadReply(id, tid, { text, files });
  },
  changeThreadTool: ({ id, tid, toolId, model }) => {
    const tool = toolsMod.getTool(toolId);
    const mode = tool?.modes.cli ? 'cli' : tool?.modes.paste ? 'paste' : null;
    if (!mode) throw new Error('Công cụ này chưa dùng được');
    return threads.updateThread(id, tid, { toolId, toolLabel: tool.label, mode, model: model || '', sessionId: null, status: 'idle', exhausted: false });
  },
  renameThread: ({ id, tid, title }) => threads.updateThread(id, tid, { title: String(title || '').trim().slice(0, 120) || 'Luồng' }),
  markThreadSeen: ({ id, tid }) => threads.markThreadSeen(id, tid),
  setThreadResult: ({ id, tid, at }) => threads.setThreadResult(id, tid, at),
  mergeThread: ({ id, tid }) => threads.mergeThread(id, tid),
  discardWorktree: ({ id, tid }) => threads.discardWorktree(id, tid),
  archiveThread: ({ id, tid }) => threads.archiveThread(id, tid),
  collectResults: (id) => threads.collectResults(id),
  exportResults: (id) => {
    const f = threads.exportResults(id);
    shell.openPath(f);
    return f;
  },
  // ---------- chat với Điều phối viên ----------
  readChat: (id) => ({ messages: orch.readChat(id), busy: chatBusy.has(id) }),
  sendChat: ({ id, text }) => {
    if (!String(text || '').trim()) throw new Error('Tin nhắn trống');
    if (chatBusy.has(id)) throw new Error('Điều phối viên đang trả lời tin nhắn trước, đợi một chút.');
    return startChat(id, String(text).trim());
  },
  setOrchestrator: ({ id, toolId, model }) => store.updateProject(id, { orchestrator: { toolId, model: model || '' } }),
  setAutoContinue: ({ id, on }) => store.updateProject(id, { autoContinue: !!on }),
  acceptSwitch: ({ id, toolId }) => {
    stopped = false;
    runChat(id, () => orch.acceptSwitch(id, chatDeps(), toolId)).catch((e) => console.error(e));
    return { started: true };
  },
  dismissSwitch: (id) => store.updateProject(id, { switchSuggestion: null }),
  // ---------- sao lưu & lịch sử ----------
  backupSettings: () => ({ ...backup.backupSettings(), cloud: backup.suggestCloudFolders(os.homedir()), missing: backup.missingFolders(store.listProjects()) }),
  addBackupTarget: async (t) => {
    if (t.type === 'folder' && !t.path) {
      const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }) : dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] }));
      if (r.canceled) return null;
      t = { ...t, path: path.join(r.filePaths[0], 'NuaXospt-sao-luu') };
    }
    return backup.addBackupTarget(t);
  },
  removeBackupTarget: (id) => backup.removeBackupTarget(id),
  setBackupOptions: (o) => backup.setBackupOptions(o),
  backupNow: async () => {
    const r = await backup.backupNow({ reason: 'Bấm tay' });
    jobs.logAction(`Sao lưu: ${r.results.filter((x) => x.ok).length}/${r.results.length} nơi thành công`);
    return r;
  },
  syncBackupTarget: async (id) => {
    const r = await backup.syncBackupTarget(id);
    jobs.logAction('Đồng bộ nối tiếp lịch sử sao lưu Git thành công');
    changed();
    return r;
  },
  history: ({ projectId, limit }) => backup.history({ projectId, limit }),
  projectAt: ({ projectId, commit }) => backup.projectAt(projectId, commit),
  restoreProjectAt: async ({ projectId, commit }) => {
    await backup.commitAll('Trước khi khôi phục một mốc');
    return backup.restoreProjectAt(projectId, commit);
  },
  restoreFrom: async (source) => {
    let src = source;
    if (src.type === 'folder' && !src.path) {
      const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openDirectory'] }) : dialog.showOpenDialog({ properties: ['openDirectory'] }));
      if (r.canceled) return null;
      src = { type: 'folder', path: r.filePaths[0] };
    }
    const r = await backup.restoreFrom(src);
    changed();
    return r;
  },
  // ---------- kho Rule & Skill + nối dự án dùng file chéo ----------
  listLibrary: (kind) => library.listLibrary(kind || null),
  saveLibraryItem: (item) => {
    const r = library.saveLibraryItem(item);
    changed();
    return r;
  },
  deleteLibraryItem: ({ kind, id }) => {
    library.deleteLibraryItem(kind, id);
    changed();
    return true;
  },
  importLibraryFile: async ({ kind }) => {
    const r = await (winAlive()
      ? dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Markdown / Text', extensions: ['md', 'markdown', 'txt'] }] })
      : dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Markdown / Text', extensions: ['md', 'markdown', 'txt'] }] }));
    if (r.canceled) return null;
    const it = library.importLibraryFile({ kind, filePath: r.filePaths[0] });
    changed();
    return it;
  },
  extractLibraryFromProject: ({ projectId, kind, title, description }) => {
    const it = library.extractFromProject(projectId, { kind, title, description });
    changed();
    return it;
  },
  setProjectLibrary: ({ id, rules, skills }) => {
    const r = library.setProjectLibrary(id, { rules, skills });
    changed();
    return r;
  },
  applyLibraryToProjects: ({ kind, id, projectIds, attach = true }) => {
    const r = library.applyItemToProjects(kind, id, projectIds, attach);
    changed();
    return r;
  },
  openLibraryFile: ({ kind, id }) => shell.openPath(library.getLibraryItem(kind, id).file),
  linkedFiles: (id) => store.linkedFilesReport(id),
  copyLinkedFile: ({ id, otherId, file }) => {
    const dest = store.copyFromLinkedProject(id, otherId, file);
    changed();
    return dest;
  },
  openLinkedPath: ({ id, otherId, file }) => {
    const p = store.requireProject(id);
    const other = store.requireProject(otherId);
    if (!(p.links || []).includes(other.id)) throw new Error('Hai dự án chưa được nối');
    const abs = path.resolve(file);
    const roots = [store.projectPaths(other.id).files, path.join(other.dir, 'assets'), ...(other.folders || []).map((f) => f.path)].map((r) => path.resolve(r));
    if (!roots.some((r) => abs === r || abs.startsWith(r + path.sep))) throw new Error('File không thuộc dự án đã nối');
    return shell.openPath(abs);
  },
  // ---------- Nhập từ chat AI / thư mục & Nhân bản dự án ----------
  defaultWorkspaceRoot: () => importer.defaultWorkspaceRoot(),
  importChatPrompt: ({ mode, targetProjectId, newName, workdir = '', copy = false }) => {
    const targetProject = targetProjectId ? store.getProject(targetProjectId) : null;
    const text = importer.importChatPrompt({ mode, targetProject, newName, workdir });
    if (copy) clipboard.writeText(text);
    return text;
  },
  sendImportPromptToApp: async ({ appId, text, targetProjectId = null, newName = '' }) => {
    clipboard.writeText(text);
    const ap = store.getAppProfile(appId);
    const appLabel = ap?.label || appId || 'AI';
    const targetProj = targetProjectId ? store.getProject(targetProjectId) : null;
    const targetSuffix = targetProj ? ` → "${targetProj.name}"` : newName ? ` → "${newName}"` : '';
    const act = activity.upsertActivity({
      kind: 'import',
      status: 'running',
      sourceApp: appId,
      projectId: targetProjectId || null,
      title: `Nhập từ ${appLabel}${targetSuffix}`,
      detail: `Đang dán & gửi lệnh sang ${appLabel}…`,
    });
    changed();
    if (!accessibilityOk(true)) {
      activity.upsertActivity({ id: act.id, status: 'error', detail: 'Cần quyền Trợ năng (hoặc bấm Cmd+V để tự dán)' });
      changed();
      return { ok: false, needPermission: true, error: 'Cần quyền Trợ năng để tự dán vào app AI.' };
    }
    const r = await automation.pasteIntoApp(appId, { newChat: false, expect: text });
    if (r.ok) {
      activity.upsertActivity({
        id: act.id,
        status: 'waiting',
        detail: `Đã gửi vào ${appLabel} · đang chờ AI lưu / xuất kết quả…`,
      });
    } else {
      activity.upsertActivity({
        id: act.id,
        status: r.webManual ? 'waiting' : 'error',
        detail: (r.error || 'Chưa tự gửi được — bấm để dán tay').slice(0, 120),
      });
    }
    changed();
    return r;
  },
  trackImportWait: ({ appId, targetProjectId = null, newName = '' }) => {
    const ap = store.getAppProfile(appId);
    const appLabel = ap?.label || appId || 'AI';
    const targetProj = targetProjectId ? store.getProject(targetProjectId) : null;
    const targetSuffix = targetProj ? ` → "${targetProj.name}"` : newName ? ` → "${newName}"` : '';
    const act = activity.upsertActivity({
      kind: 'import',
      status: 'waiting',
      sourceApp: appId,
      projectId: targetProjectId || null,
      title: `Nhập từ ${appLabel}${targetSuffix}`,
      detail: `Đã chép lệnh · chờ bạn dán vào ${appLabel} & nhận kết quả`,
    });
    changed();
    return act;
  },
  dismissActivity: (id) => {
    activity.removeActivity(id);
    changed();
    return true;
  },
  clearDoneActivities: () => {
    activity.clearFinishedActivities();
    changed();
    return true;
  },
  importFromMarkdown: (args) => {
    const p = importer.importFromMarkdown(args);
    changed();
    return { ...projectView(p), extractedCount: p.extractedCount || 0, importedCount: p.importedCount || 0 };
  },
  pickImportFiles: async () => {
    const opts = {
      title: 'Chọn các file hoặc gói .zip tải từ AI online (ảnh, kịch bản, code, zip…)',
      properties: ['openFile', 'multiSelections'],
    };
    const r = await (winAlive() ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts));
    return r.canceled ? [] : r.filePaths;
  },
  scanRecentDownloads: () => importer.scanRecentDownloads({ limit: 25, maxAgeHours: 72 }),
  ingestProjectFiles: ({ id, paths, autoCreateWorkdir = true, parentDir = null }) => {
    const r = importer.ingestExternalFiles(id, paths, { autoCreateWorkdir, parentDir });
    changed();
    return r;
  },
  discoverLocalSessions: () => importer.discoverLocalSessions({ limit: 15 }),
  importLocalSession: (args) => {
    const p = importer.importLocalSession(args);
    changed();
    return projectView(p);
  },
  importFromFolder: async ({ name, category } = {}) => {
    const r = await (winAlive() ? dialog.showOpenDialog(win, { properties: ['openDirectory'] }) : dialog.showOpenDialog({ properties: ['openDirectory'] }));
    if (r.canceled) return null;
    const p = importer.importFromFolder({ folderPath: r.filePaths[0], name, category });
    changed();
    return projectView(p);
  },
  cloneProject: (args) => {
    const p = importer.cloneProject(args.sourceId, args);
    changed();
    return projectView(p);
  },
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
    let anyPulled = false;
    for (const p of store.listProjects()) {
      const r = folderSync.pullFromWorkdir(p.id);
      if (r?.pulled?.length) anyPulled = true;
    }
    if (anyPulled) changed();
  } catch (e) {
    console.error('Đồng bộ thư mục dự án lỗi:', e);
  }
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
  autoBackup().catch((e) => console.error('Sao lưu tự động lỗi:', e.message));
  if (winAlive() && !win.webContents.isDestroyed()) win.webContents.send('relay:changed');
}

// Sao lưu tự động: luôn ghi mốc lịch sử trên máy; đẩy lên các nơi lưu trữ theo chu kỳ đã chọn (và tự đẩy bù nếu lần trước mất mạng tạm thời).
let backupRunning = false;
let lastWakeAt = 0;
async function autoBackup() {
  if (backupRunning) return;
  if (Date.now() - lastWakeAt < 12_000) return; // Chờ Wi-Fi kết nối lại sau khi mở nắp máy Mac
  const b = backup.backupSettings();
  if (!b.auto) return;
  const retryPending = (b.lastResults || []).some((x) => !x.ok && !x.diverged);
  const minWaitMs = (retryPending ? 2 : b.intervalMin) * 60_000;
  const due = !b.lastBackupAt || Date.now() - Date.parse(b.lastBackupAt) >= minWaitMs;
  if (!due) return;
  if (!retryPending && !(await backup.isDirty())) return;
  backupRunning = true;
  try {
    const r = await backup.backupNow({ reason: retryPending ? 'Tự động đẩy bù khi có mạng' : 'Tự động' });
    const hardFails = r.results.filter((x) => !x.ok && !x.transient);
    if (hardFails.length) notify(`backup-fail-${store.today()}`, 'Sao lưu chưa thành công', hardFails.map((x) => x.error).join('; ').slice(0, 200));
    changed();
  } finally {
    backupRunning = false;
  }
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
  win.on('focus', () => {
    if (winAlive() && !win.webContents.isDestroyed()) win.webContents.send('relay:changed');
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
    app.setAboutPanelOptions({
      applicationName: 'NuaXospt™',
      applicationVersion: app.getVersion(),
      copyright: '© Trịnh Xuân Anh · 0838801992 · trinhxuananhk65hup@gmail.com',
      credits: 'NuaXospt™ — Thương hiệu & bản quyền thuộc về Trịnh Xuân Anh\nĐT: 0838801992 · Email: trinhxuananhk65hup@gmail.com',
    });
    const rendererIcon = path.join(here, 'renderer', 'icon.png');
    if (process.platform === 'darwin' && app.dock && fs.existsSync(rendererIcon)) {
      const img = nativeImage.createFromPath(rendererIcon);
      if (!img.isEmpty()) app.dock.setIcon(img);
    }
    // API key mã hoá bằng Keychain macOS.
    secrets.setSecretCrypto({
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (t) => safeStorage.encryptString(t),
      decrypt: (b) => safeStorage.decryptString(b),
    });
    // Khi chạy từ bản đóng gói (/Applications/NuaXospt.app), tự sửa lại cầu nối MCP nếu trước đó đang trỏ vào đường dẫn dev cũ.
    if (app.isPackaged) {
      try {
        const fixed = integ.repairInstalledBridges(mcpLaunch(), store.listApps());
        if (fixed.length) invalidateIntegCache();
      } catch { /* bỏ qua */ }
    }
    createWindow();
    watchDownloads();
    // Theo dõi trực tiếp thay đổi trên TASKS.md, STATE.md, relay.json và activity.json (do tiến trình MCP ngoài cập nhật)
    try {
      let fsDebounce = null;
      fs.watch(relayHome(), { recursive: process.platform === 'darwin' }, (_ev, fname) => {
        if (!fname) return;
        const s = String(fname);
        if (s.startsWith('.git') || s.endsWith('.tmp')) return;
        if (!/(^activity\.json|TASKS\.md$|STATE\.md$|relay\.json$)/.test(s)) return;
        clearTimeout(fsDebounce);
        fsDebounce = setTimeout(() => changed(), 220);
      });
    } catch { /* bỏ qua */ }
    powerMonitor.on('resume', () => {
      lastWakeAt = Date.now();
      setTimeout(() => autoBackup().catch(() => {}), 15_000);
    });
    setTimeout(tick, 3000);
    setInterval(tick, 120_000);
    setInterval(() => {
      if (autopilot.autopilotSettings().enabled) autopilotTick().catch(() => {});
    }, 3500);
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
