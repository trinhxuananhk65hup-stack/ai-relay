/* Giao diện NuaXospt. Không dùng thư viện ngoài. */
'use strict';

const R = window.relay;
let S = null; // trạng thái mới nhất
let moveWatch = null; // dự án đang trong hộp thoại chuyển
let moveKey = '';
let moveAuto = null; // kết quả bàn giao tự động của lần chuyển đang mở

// ---------- tiện ích ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v; // CSSOM: không bị CSP chặn như thuộc tính style
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const $ = (s) => document.querySelector(s);
/** replaceChildren nhưng chấp nhận mảng lồng nhau và bỏ qua null/false. */
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((c) => c != null && c !== false).map((c) => (c.nodeType ? c : document.createTextNode(String(c)))));
  return el;
}

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), isError ? 6000 : 2600);
}
async function safe(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
    return undefined;
  }
}
function ago(iso) {
  if (!iso) return 'chưa có';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'vừa xong';
  if (m < 60) return `${m} phút trước`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} giờ trước`;
  return `${Math.round(hr / 24)} ngày trước`;
}
const acc = (id) => S.accounts.find((a) => a.id === id) || null;
const kindLabel = (k) => S.kinds[k]?.label || k;
const hasBridge = (a) => !!(a && S.kinds[a.kind]?.mcp);

// ---------- hộp thoại ----------
const modal = $('#modal');
function openModal(title, body, foot = []) {
  const box = $('#modal-body');
  fill(box, 
    h('div', { class: 'm-head' }, h('h2', { text: title }), h('button', { class: 'link', onclick: closeModal, 'aria-label': 'Đóng' }, '✕')),
    h('div', { class: 'm-body' }, body),
    foot.length ? h('div', { class: 'm-foot' }, foot) : null,
  );
  if (!modal.open) modal.showModal();
}
function closeModal() {
  moveWatch = null;
  moveKey = '';
  if (modal.open) modal.close();
  refresh();
}
modal.addEventListener('close', () => {
  moveWatch = null;
  moveKey = '';
});

// ---------- dữ liệu ----------
async function refresh(force = false) {
  const s = await safe(() => R.state());
  if (!s) return;
  S = s;
  render(force);
  if (moveWatch) {
    const p = S.projects.find((x) => x.id === moveWatch);
    const key = p ? `${p.id}|${p.pendingHandoff?.writtenAt || ''}|${p.pendingHandoff ? 1 : 0}|${moveAuto?.id === p.id ? moveAuto.result.method : ''}` : '';
    // Chỉ vẽ lại hộp thoại khi trạng thái bàn giao đổi, để không xoá chữ người dùng đang dán.
    if (key !== moveKey || !modal.open) {
      moveKey = key;
      renderMove(moveWatch);
    }
  }
}
R.onChanged(refresh);

// ---------- điều hướng ----------
// view: { name: 'home' | 'project' | 'ai', id, tab }
let view = (() => {
  try {
    return JSON.parse(localStorage.getItem('nx-view')) || { name: 'home' };
  } catch {
    return { name: 'home' };
  }
})();
function go(next) {
  view = { ...next };
  localStorage.setItem('nx-view', JSON.stringify(view));
  render(true);
}
// Trạng thái tự động, xếp theo mức cần bạn chú ý.
const STATUS_ORDER = ['waiting', 'working', 'done', 'idle'];
const STATUS_ICON = { waiting: '🟠', working: '🔵', done: '✅', idle: '⚪️' };
const statusLabel = (s) => S.states?.[s] || s;
const stateOf = (p) => p.state?.state || 'idle';
const byRecent = (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt));
function stateChip(p) {
  const st = stateOf(p);
  return h('span', { class: `status s-${st}`, title: p.state?.reason || '', text: `${STATUS_ICON[st]} ${statusLabel(st)}` });
}
const categoryLabel = (c) => S.categories?.[c] || c;

// Đang gõ dở trong ô nhập của trang: không vẽ lại để khỏi mất chữ.
function typingInView() {
  const a = document.activeElement;
  if (!a || !$('#view').contains(a)) return false;
  return a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|number|date|time|search)$/.test(a.type));
}
let focusTaskInput = false;

// ---------- vẽ trang ----------
function render(force = false) {
  renderBanners();
  renderTopStatus();
  renderSidebar();
  if (!force && typingInView()) return;
  if (view.name === 'project' && !S.projects.some((p) => p.id === view.id)) view = { name: 'home' };
  const el = $('#view');
  if (view.name === 'ai') toolsPage(el);
  else if (view.name === 'library') libraryPage(el);
  else if (view.name === 'backup') backupPage(el);
  else if (view.name === 'perms') permsPage(el);
  else if (view.name === 'project') projectPage(el, S.projects.find((p) => p.id === view.id));
  else fill(el, homeView());
}

function progressBar(pct, small = false) {
  return h('div', { class: 'progress' + (small ? ' small' : ''), title: `${pct}%` }, h('div', { class: 'bar', style: `width:${pct}%` }));
}

function renderSidebar() {
  const nav = $('#sidebar');
  const item = (label, active, onclick, extra = null) => h('button', { class: 'nav-item' + (active ? ' active' : ''), onclick }, label, extra);
  // Dự án cần chú ý (chờ bạn, đang làm, vừa xong) lên trên; còn lại là "Dự án" xếp theo lần dùng gần nhất.
  const label = { waiting: 'Chờ bạn', working: 'Đang làm', done: 'Vừa xong', idle: 'Dự án' };
  const groups = STATUS_ORDER.map((s) => [s, S.projects.filter((p) => stateOf(p) === s).sort(byRecent)]).filter(([, ps]) => ps.length);
  fill(nav, 
    item('🏠 Tất cả dự án', view.name === 'home', () => go({ name: 'home' }), h('span', { class: 'count', text: String(S.projects.length) })),
    item('🤖 Kho AI', view.name === 'ai', () => go({ name: 'ai' }), h('span', { class: 'count', text: String(S.accounts.length) })),
    item('📚 Rule & Skill', view.name === 'library', () => go({ name: 'library' })),
    item('☁︎ Sao lưu', view.name === 'backup', () => go({ name: 'backup' }), S.backup?.failed ? h('span', { class: 'count warn-text', text: '!' }) : null),
    item('🔐 Quyền', view.name === 'perms', () => go({ name: 'perms' })),
    ...groups.map(([s, ps]) => [
      h('div', { class: 'nav-group', text: label[s] }),
      ps.map((p) => item(
        h('span', { class: 'nav-name', title: p.state?.reason || '' }, s === 'idle' ? '' : `${STATUS_ICON[s]} `, p.name),
        view.name === 'project' && view.id === p.id,
        () => go({ name: 'project', id: p.id, tab: view.id === p.id ? view.tab : 'overview' }),
        p.tasks?.total ? h('span', { class: 'count', text: `${p.tasks.percent}%` }) : null)),
    ]),
  );
}

// ---------- Trang chủ: lưới dự án ----------
let homeFilter = { category: 'all' };
function homeView() {
  if (!S.projects.length) {
    return h('div', { class: 'empty' },
      h('h2', { text: 'Bắt đầu' }),
      h('ol', {},
        h('li', {}, 'Bấm ', h('b', { text: '+ Dự án' }), ', đặt tên, mục tiêu và chọn thư mục dự án trên máy.'),
        h('li', {}, 'Thêm công việc để theo dõi tiến độ. AI có cầu nối cũng tự tick việc xong.'),
        h('li', {}, 'Vào ', h('b', { text: 'Kho AI' }), ' thêm các tài khoản AI bạn dùng, rồi cài cầu nối trong Cài đặt.')));
  }
  const chips = (key, opts) => h('div', { class: 'chips' }, [['all', 'Tất cả'], ...opts].map(([v, t]) =>
    h('button', { class: 'small' + (homeFilter[key] === v ? ' active' : ''), onclick: () => { homeFilter[key] = v; render(true); } }, t)));
  const list = S.projects
    .filter((p) => homeFilter.category === 'all' || p.category === homeFilter.category)
    .sort((a, b) => STATUS_ORDER.indexOf(stateOf(a)) - STATUS_ORDER.indexOf(stateOf(b)) || byRecent(a, b));
  return h('div', { class: 'home' },
    h('div', { class: 'filters' },
      chips('category', Object.entries(S.categories || {}))),
    h('div', { class: 'grid' }, list.length ? list.map(projectTile) : h('p', { class: 'muted', text: 'Không có dự án nào khớp bộ lọc.' })));
}

function projectTile(p) {
  const owner = acc(p.ownerAccountId);
  return h('article', { class: 'tile', onclick: () => go({ name: 'project', id: p.id, tab: 'overview' }) },
    h('div', { class: 'tile-head' },
      h('h3', { text: p.name }),
      stateChip(p)),
    p.state?.reason && stateOf(p) !== 'idle' ? h('div', { class: 'small-text state-reason', text: p.state.reason }) : null,
    p.goal ? h('p', { class: 'goal', text: p.goal }) : null,
    p.tasks?.total ? [progressBar(p.tasks.percent), h('div', { class: 'muted small-text', text: `${p.tasks.done}/${p.tasks.total} việc · ${p.tasks.percent}%` })]
      : h('div', { class: 'muted small-text', text: 'Chưa có công việc' }),
    h('div', { class: 'meta' },
      h('span', { class: 'badge', text: categoryLabel(p.category) }),
      h('span', { text: `🤖 ${owner ? owner.name : 'chưa giao AI'}` }),
      p.deadline ? h('span', { text: `⏰ ${p.deadline}` }) : null,
      !p.folders?.length ? h('span', { class: 'badge warn', text: 'Chưa gắn thư mục' }) : null,
      p.pendingHandoff ? h('span', { class: 'badge warn', text: 'Đang chuyển AI' }) : null),
    h('div', { class: 'muted small-text', text: `Bàn giao: ${ago(p.lastHandoffAt)} · Cập nhật: ${ago(p.updatedAt)}` }));
}

// ---------- Kho AI: tài khoản gộp theo loại AI (kéo dự án để chuyển) ----------
function aiView() {
  const board = h('div', { class: 'board' });
  const groups = new Map();
  for (const a of S.accounts) {
    if (!groups.has(a.kind)) groups.set(a.kind, []);
    groups.get(a.kind).push(a);
  }
  const cols = [...groups].map(([kind, accounts]) => groupColumn(kind, accounts));
  const unassigned = S.projects.filter((p) => !p.ownerAccountId || !acc(p.ownerAccountId));
  if (unassigned.length || !S.accounts.length) cols.push(column(null));
  fill(board, ...cols);
  return h('div', { class: 'ai-view' },
    h('p', { class: 'muted small-text', text: 'Các AI là nhân công làm dự án cho bạn. Kéo thẻ dự án sang tài khoản khác để chuyển việc (ví dụ khi tài khoản hết token).' }),
    board);
}

// ---------- Trang một dự án (6 tab gọn gàng cho mô hình Trung tâm chỉ huy) ----------
const TABS = [
  ['overview', '📋 Tổng quan'],
  ['tasks', '✓ Công việc'],
  ['files', '📁 Thư mục & tài nguyên'],
  ['links', '🔗 Nối & Rule'],
  ['threads', '⚡ Chạy song song'],
  ['history', '🕘 Lịch sử & Nhật ký'],
];
let folderCache = { id: null, at: 0, data: null };

function projectPage(el, p) {
  const tab = TABS.some(([k]) => k === view.tab) ? view.tab : 'overview';
  const owner = acc(p.ownerAccountId);
  // Mở xem dự án vừa xong phiên: chuyển về "Không hoạt động" (như đã đọc).
  if (stateOf(p) === 'done') R.markSeen(p.id).catch(() => {});
  const status = [stateChip(p), p.state?.reason && stateOf(p) !== 'idle' ? h('span', { class: 'muted small-text', text: p.state.reason }) : null];
  const moveSel = h('select', { class: 'small-select', onchange: (e) => {
    const to = acc(e.target.value);
    e.target.value = '';
    if (to) startMove(p, to);
  } }, h('option', { value: '' }, 'Chuyển sang AI…'), S.accounts.filter((a) => a.id !== p.ownerAccountId).map((a) => h('option', { value: a.id }, a.name)));
  const body = h('div', { class: 'tab-body' });
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' },
      h('div', { class: 'pp-title' },
        h('h2', { text: p.name }),
        status,
        h('span', { class: 'badge', text: categoryLabel(p.category) }),
        p.deadline ? h('span', { class: 'badge', text: `⏰ Hạn ${p.deadline}` }) : null),
      h('div', { class: 'row' },
        h('button', { class: 'small', title: 'Nhập thêm dữ liệu từ một cuộc trò chuyện đang mở trên app AI', onclick: () => importDialog(p.id) }, '📥 Nhập từ chat'),
        h('button', { class: 'small', title: 'Sao chép dự án này thành một dự án mới', onclick: () => cloneProjectDialog(p) }, '📋 Nhân bản'),
        h('button', { class: 'small', onclick: () => projectDialog(p) }, '✎ Sửa'),
        h('button', { class: 'small danger', onclick: () => deleteProjectConfirm(p) }, 'Xoá'))),
    p.goal ? h('p', { class: 'goal', text: p.goal }) : null,
    h('div', { class: 'pp-ai' },
      h('div', {}, h('span', { class: 'muted', text: 'AI đang làm: ' }), h('b', { text: owner ? owner.name : 'chưa giao' }),
        owner?.nearLimit ? h('span', { class: 'badge warn', text: 'gần hết token' }) : null,
        p.pendingHandoff ? h('span', { class: 'badge warn', text: `đang chuyển sang ${acc(p.pendingHandoff.toAccountId)?.name || '?'}` }) : null),
      h('div', { class: 'row' },
        p.pendingHandoff
          ? h('button', { class: 'small primary', onclick: () => { moveWatch = p.id; moveKey = ''; refresh(); } }, 'Tiếp tục chuyển')
          : h('button', { class: 'small primary', title: 'Mở app AI và gửi lời nhắn làm tiếp', onclick: () => copyResume(p) }, '▶ Làm tiếp trên app'),
        h('button', { class: 'small', title: 'Nhờ AI đang dùng viết bàn giao', onclick: () => handoffNow(p) }, 'Bàn giao ngay'),
        moveSel)),
    h('div', { class: 'tabs' }, TABS.map(([k, label]) => h('button', { class: 'small' + (k === tab ? ' active' : ''), onclick: () => go({ ...view, tab: k }) }, label,
      k === 'links' && ((p.links?.length || 0) + (p.rules?.length || 0) + (p.skills?.length || 0)) ? h('span', { class: 'tab-count', text: String((p.links?.length || 0) + (p.rules?.length || 0) + (p.skills?.length || 0)) }) : null,
      k === 'threads' && (p.threadsRunning || p.openJobs) ? h('span', { class: 'tab-count', text: String((p.threadsRunning || 0) + (p.openJobs || 0)) }) : null))),
    body));
  if (tab === 'overview') overviewTab(body, p);
  else if (tab === 'tasks') tasksTab(body, p);
  else if (tab === 'files') filesAndAssetsTab(body, p);
  else if (tab === 'links') linksAndRulesTab(body, p);
  else if (tab === 'threads') parallelHubTab(body, p);
  else historyAndDocsTab(body, p);
}

async function loadFolders(p, force = false) {
  if (!force && folderCache.id === p.id && Date.now() - folderCache.at < 60_000 && folderCache.key === JSON.stringify(p.folders)) return folderCache.data;
  const data = await safe(() => R.folderReport(p.id));
  folderCache = { id: p.id, at: Date.now(), data: data || [], key: JSON.stringify(p.folders) };
  return folderCache.data;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}
const TYPE_LABELS = { code: 'Mã nguồn', video: 'Video', image: 'Ảnh', audio: 'Âm thanh', doc: 'Tài liệu', other: 'Khác' };

async function overviewTab(body, p) {
  const t = await safe(() => R.listTasks(p.id));
  const open = t ? t.milestones.flatMap((ms) => ms.tasks.filter((x) => !x.done).map((x) => ({ ...x, ms: ms.title }))) : [];
  const progress = h('section', { class: 'panel' }, h('h3', { text: 'Tiến độ' }),
    t?.total
      ? [progressBar(t.percent), h('p', { class: 'small-text', text: `${t.done}/${t.total} việc xong (${t.percent}%)` }),
        t.milestones.map((ms) => h('div', { class: 'ms-row' }, h('span', { text: ms.title }), progressBar(ms.percent, true), h('span', { class: 'muted small-text', text: `${ms.done}/${ms.total}` })))]
      : h('p', { class: 'muted small-text' }, 'Chưa có công việc. ', h('button', { class: 'link', onclick: () => go({ ...view, tab: 'tasks' }) }, 'Thêm công việc')));
  const next = h('section', { class: 'panel' }, h('h3', { text: 'Việc tiếp theo' }),
    open.length ? h('ul', { class: 'plain' }, open.slice(0, 6).map((x) => h('li', {},
      h('label', { class: 'inline check' }, h('input', { type: 'checkbox', onchange: () => safe(() => R.setTaskDone({ id: p.id, n: x.n, done: true }), 'Đã xong việc').then(refresh) }), ` ${x.text}`),
      h('span', { class: 'muted small-text', text: ` · ${x.ms}` }))))
      : h('p', { class: 'muted small-text', text: t?.total ? '🎉 Đã xong mọi việc.' : 'Chưa có.' }));
  const handoffBox = h('section', { class: 'panel' }, h('h3', { text: 'Bàn giao gần nhất' }),
    h('p', { class: 'muted small-text', text: `${ago(p.lastHandoffAt)}${p.digestNewer ? ' · có tóm tắt tự động mới hơn' : ''}` }),
    resumeLine(p),
    p.statePreview ? h('details', {}, h('summary', { class: 'small-text', text: 'Xem nội dung' }), h('div', { class: 'doc', text: p.statePreview })) : null);
  const filesBox = h('section', { class: 'panel' }, h('h3', { text: 'Thư mục' }), h('p', { class: 'muted small-text', text: 'Đang quét…' }));
  fill(body, h('div', { class: 'cards2' }, progress, next, filesBox, handoffBox));
  if (!p.folders.length) {
    fill(filesBox, h('h3', { text: 'Thư mục' }), h('p', { class: 'small-text' }, 'Chưa gắn thư mục nào trên máy. ',
      h('button', { class: 'link', onclick: () => addFolderFlow(p, true) }, 'Chọn thư mục dự án')));
    return;
  }
  const rep = await loadFolders(p);
  if (!$('#view').contains(filesBox)) return;
  const recent = rep.flatMap((f) => f.scan.recent.map((r) => ({ ...r, folder: f.path }))).sort((a, b) => b.mtime.localeCompare(a.mtime)).slice(0, 6);
  fill(filesBox, h('h3', { text: 'Thư mục' }),
    rep.map((f) => h('div', { class: 'small-text' }, h('b', { text: f.label || (f.primary ? 'Thư mục chính' : 'Thư mục') }), ': ',
      f.scan.exists ? `${f.scan.files} file · ${fmtBytes(f.scan.bytes)}${f.git ? ` · git ${f.git.branch}${f.git.changes ? `, ${f.git.changes} thay đổi chưa commit` : ''}` : ''}` : '⚠️ không tìm thấy trên máy')),
    recent.length ? [h('div', { class: 'muted small-text', text: 'Sửa gần đây:' }), h('ul', { class: 'plain small-text' }, recent.map((r) => h('li', {},
      h('button', { class: 'link', onclick: () => R.revealFile({ id: p.id, folder: r.folder, rel: r.path }) }, r.path), h('span', { class: 'muted', text: ` · ${ago(r.mtime)}` }))))] : null,
    h('button', { class: 'link', onclick: () => go({ ...view, tab: 'files' }) }, 'Xem tất cả →'));
}

async function tasksTab(body, p) {
  const t = await safe(() => R.listTasks(p.id));
  if (!t) return;
  const reload = () => refresh(true);
  const msSel = h('select', { class: 'small-select' }, t.milestones.map((ms, i) => h('option', { value: ms.title, selected: i === t.milestones.length - 1 }, ms.title)), h('option', { value: '' }, t.milestones.length ? '(mốc cuối)' : 'Chung'));
  const input = h('input', { type: 'text', placeholder: 'Thêm việc mới rồi bấm Enter…' });
  const addTask = async () => {
    if (!input.value.trim()) return;
    if (await safe(() => R.addTask({ id: p.id, text: input.value, milestone: msSel.value || null }))) {
      input.value = '';
      focusTaskInput = true;
      await reload();
    }
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && addTask());
  const msInput = h('input', { type: 'text', placeholder: 'Tên mốc mới, ví dụ: Kịch bản, Quay, Dựng, Xuất bản…' });
  const addMs = async () => {
    if (msInput.value.trim() && (await safe(() => R.addMilestone({ id: p.id, title: msInput.value })))) reload();
  };
  msInput.addEventListener('keydown', (e) => e.key === 'Enter' && addMs());
  const taskRow = (x) => {
    const text = h('span', { class: 'task-text' + (x.done ? ' done' : ''), title: 'Bấm để sửa', text: x.text });
    text.addEventListener('click', () => {
      const ed = h('input', { type: 'text', value: x.text });
      let saved = false;
      const save = async () => {
        if (saved) return;
        saved = true;
        if (ed.value.trim() && ed.value !== x.text) await safe(() => R.editTask({ id: p.id, n: x.n, text: ed.value }));
        reload();
      };
      ed.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') reload(); });
      ed.addEventListener('blur', save);
      text.replaceWith(ed);
      ed.focus();
    });
    return h('li', { class: 'task' },
      h('input', { type: 'checkbox', checked: x.done, onchange: (e) => safe(() => R.setTaskDone({ id: p.id, n: x.n, done: e.target.checked })).then(reload) }),
      h('span', { class: 'muted small-text', text: `#${x.n}` }), text,
      h('button', { class: 'link danger', title: 'Xoá việc', onclick: () => confirm(`Xoá việc "${x.text}"?`) && safe(() => R.removeTask({ id: p.id, n: x.n })).then(reload) }, '✕'));
  };
  fill(body, 
    h('div', { class: 'panel' },
      t.total ? [progressBar(t.percent), h('p', { class: 'small-text', text: `${t.done}/${t.total} việc xong (${t.percent}%). Lưu ở TASKS.md, AI có cầu nối cũng đọc và tick được.` })]
        : h('p', { class: 'muted small-text', text: 'Chia dự án thành các mốc (ví dụ Kịch bản → Quay → Dựng → Xuất bản) và các việc nhỏ. Tiến độ = % việc đã xong.' }),
      h('div', { class: 'inline' }, input, msSel, h('button', { class: 'primary', onclick: addTask }, 'Thêm việc'))),
    t.milestones.map((ms) => h('section', { class: 'panel' },
      h('div', { class: 'ms-head' }, h('h3', { text: ms.title }), h('span', { class: 'muted small-text', text: `${ms.done}/${ms.total}` }), progressBar(ms.percent, true)),
      ms.tasks.length ? h('ul', { class: 'plain tasks' }, ms.tasks.map(taskRow)) : h('p', { class: 'muted small-text', text: 'Chưa có việc trong mốc này.' }))),
    h('div', { class: 'panel' }, h('div', { class: 'inline' }, msInput, h('button', { onclick: addMs }, '+ Thêm mốc'))));
  if (focusTaskInput) {
    focusTaskInput = false;
    input.focus();
  }
}

async function addFolderFlow(p, primary = false) {
  const r = await safe(() => R.addFolder({ id: p.id, primary: primary || !p.folders.length }));
  if (r) {
    toast('Đã gắn thư mục vào dự án');
    folderCache = { id: null };
    refresh();
  }
}

async function filesTab(body, p, force = false) {
  const head = h('div', { class: 'panel' },
    h('p', { class: 'small-text', text: 'Các thư mục trên máy thuộc dự án này. NuaXospt chỉ đọc để thống kê, không sửa hay xoá gì. Gỡ thư mục khỏi dự án cũng không xoá thư mục trên máy.' }),
    h('div', { class: 'row' },
      h('button', { class: 'primary small', onclick: () => addFolderFlow(p) }, '+ Gắn thư mục'),
      h('button', { class: 'small', onclick: () => filesTab(body, p, true) }, '↻ Quét lại'),
      h('button', { class: 'small', title: 'File lưu trong bộ nhớ dự án của NuaXospt (kịch bản, prompt AI đã lưu…)', onclick: () => R.openFiles(p.id) }, `Bộ nhớ dự án (${p.files} file)`),
      h('button', { class: 'small', onclick: () => safe(() => R.addFiles(p.id)).then((n) => n && toast(`Đã thêm ${n} file vào bộ nhớ dự án`)) }, '+ Thêm file vào bộ nhớ')));
  if (!p.folders.length) {
    fill(body, head, h('div', { class: 'panel' }, h('p', { class: 'muted', text: 'Chưa gắn thư mục nào. Bấm "+ Gắn thư mục" để chọn thư mục mã nguồn, thư mục video thô, thư mục xuất bản…' })));
    return;
  }
  fill(body, head, h('p', { class: 'muted small-text', text: 'Đang quét thư mục…' }));
  const rep = await loadFolders(p, force);
  if (!$('#view').contains(head)) return;
  fill(body, head, ...rep.map((f) => {
    const s = f.scan;
    return h('section', { class: 'panel' },
      h('div', { class: 'ms-head' },
        h('h3', { text: f.label || (f.primary ? 'Thư mục chính' : 'Thư mục') }),
        f.primary ? h('span', { class: 'badge ok', text: 'chính' }) : null,
        h('div', { class: 'row' },
          h('button', { class: 'small', onclick: () => R.openProjectFolder({ id: p.id, folder: f.path }) }, 'Mở Finder'),
          f.primary ? null : h('button', { class: 'small', onclick: () => safe(() => R.setPrimaryFolder({ id: p.id, folder: f.path }), 'Đã đặt làm thư mục chính').then(refresh) }, 'Đặt làm chính'),
          h('button', { class: 'small', title: 'Chỉ gỡ khỏi dự án, KHÔNG xoá thư mục trên máy', onclick: () => confirm(`Gỡ "${f.path}" khỏi dự án?\n(Thư mục trên máy được giữ nguyên.)`) && safe(() => R.removeFolder({ id: p.id, folder: f.path }), 'Đã gỡ khỏi dự án').then(refresh) }, 'Gỡ'))),
      h('div', { class: 'muted small-text path', text: f.path }),
      !s.exists ? h('p', { class: 'badge warn', text: 'Không tìm thấy thư mục này trên máy (đã đổi tên hoặc ổ đĩa chưa cắm?)' }) : [
        h('p', { class: 'small-text', text: `${s.files} file · ${s.dirs} thư mục · ${fmtBytes(s.bytes)}${s.truncated ? ' (thư mục rất lớn, chỉ đếm một phần)' : ''}` }),
        h('div', { class: 'chips' }, Object.entries(s.byType).sort((a, b) => b[1].bytes - a[1].bytes).map(([k, v]) => h('span', { class: 'badge', text: `${TYPE_LABELS[k] || k}: ${v.files} · ${fmtBytes(v.bytes)}` }))),
        f.git ? h('p', { class: 'small-text' }, `Git: nhánh ${f.git.branch}`, f.git.changes ? ` · ${f.git.changes} thay đổi chưa commit` : ' · không có thay đổi chưa commit',
          f.git.lastCommit ? ` · commit gần nhất ${ago(f.git.lastCommit.date)}: "${f.git.lastCommit.subject}"` : '') : null,
        h('div', { class: 'two-col' },
          h('div', {}, h('div', { class: 'muted small-text', text: 'Bên trong:' }), h('ul', { class: 'plain small-text' }, s.top.slice(0, 20).map((x) => h('li', { text: `${x.dir ? '📁' : '📄'} ${x.name}` })), s.top.length > 20 ? h('li', { class: 'muted', text: `… và ${s.top.length - 20} mục khác` }) : null)),
          h('div', {}, h('div', { class: 'muted small-text', text: 'Sửa gần đây:' }), h('ul', { class: 'plain small-text' }, s.recent.map((r) => h('li', {},
            h('button', { class: 'link', title: 'Hiện trong Finder', onclick: () => R.revealFile({ id: p.id, folder: f.path, rel: r.path }) }, r.path),
            h('span', { class: 'muted', text: ` · ${ago(r.mtime)} · ${fmtBytes(r.size)}` })))))),
      ]);
  }));
}

async function docsTab(body, p) {
  const docs = await safe(() => R.readDocs(p.id));
  if (!docs) return;
  const viewEl = h('div', { class: 'doc tall' });
  const tabsDef = [['state', 'Bàn giao (STATE)'], ['project', 'Dự án (PROJECT)'], ['decisions', 'Quyết định'], ['log', 'Nhật ký'], ['autoDigest', 'Tóm tắt tự động']];
  const tabs = h('div', { class: 'tabs' });
  const show = (key) => {
    viewEl.textContent = docs[key] || '(trống)';
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.k === key);
  };
  for (const [k, label] of tabsDef) {
    const b = h('button', { class: 'small', onclick: () => show(k) }, label);
    b.dataset.k = k;
    tabs.append(b);
  }
  show('state');
  fill(body, h('div', { class: 'panel' },
    p.links?.length ? h('p', { class: 'small-text' }, `Liên kết với: ${p.links.map((id) => S.projects.find((x) => x.id === id)?.name || id).join(', ')}`) : null,
    tabs, viewEl,
    h('div', { class: 'row', style: 'margin-top:10px' },
      p.workdir ? h('button', { class: 'small', title: 'Dựng từ lịch sử Claude Code/Codex trên máy, không tốn token', onclick: () => safe(() => R.autoDigest(p.id), 'Đã dựng tóm tắt tự động').then(refresh) }, 'Tóm tắt từ lịch sử') : null,
      h('button', { class: 'small', onclick: () => R.openDoc({ id: p.id, doc: 'project' }) }, 'Sửa PROJECT.md'),
      h('button', { class: 'small', onclick: () => R.openFolder(p.id) }, 'Mở bộ nhớ dự án'))));
}

function renderBanners() {
  const devBadge = $('#dev-badge');
  if (devBadge) devBadge.classList.toggle('hidden', !S.isDev);
  const b = [];
  const u = S.usage || {};
  if (S.runningFromDmg) {
    b.push(h('div', { class: 'banner' }, h('b', { text: 'Bạn đang chạy app từ ổ đĩa cài đặt.' }), ' Hãy kéo NuaXospt vào thư mục Applications rồi mở lại, sau đó cài lại cầu nối trong Cài đặt.'));
  }
  const as = S.autoSave || {};
  if (as.active) {
    b.push(h('div', { class: 'banner' }, h('b', { text: `Đang tự lưu liên tục: ${as.reason}.` }),
      ` Các dự án có thư mục làm việc được lưu mỗi 2 phút khi có lời nhắn mới, không tốn token. Lần lưu gần nhất: ${ago(as.lastSavedAt)}.`));
  } else if (u.codex?.maxPercent >= (S.settings.usageThreshold - 10)) {
    b.push(h('div', { class: 'banner' }, h('b', { text: `Codex đã dùng ${Math.round(u.codex.maxPercent)}%.` }),
      ` Từ ${S.settings.usageThreshold}% NuaXospt sẽ tự lưu liên tục.`));
  }
  fill($('#banners'), ...b);
}

// Một cột cho một loại AI; bên trong mỗi tài khoản là một khối riêng (thả dự án vào khối nào thì chuyển sang tài khoản đó).
function groupColumn(kind, accounts) {
  const meta = [h('span', { class: 'badge', text: `${accounts.length} tài khoản` })];
  if (hasBridge(accounts[0])) {
    const ok = S.integrations[kind]?.installed;
    meta.push(h('span', { class: 'badge ' + (ok ? 'ok' : 'warn'), text: ok ? 'Đã cài cầu nối' : 'Chưa cài cầu nối' }));
  }
  return h('section', { class: 'column', 'data-kind': kind },
    h('div', { class: 'col-head' },
      h('div', { class: 'col-title' }, h('div', { class: 'col-name' }, h('h2', { text: kindLabel(kind) }))),
      h('div', { class: 'col-meta' }, meta)),
    h('div', { class: 'col-body' }, accounts.map(accountBlock)));
}

function accountBlock(a) {
  const projects = S.projects.filter((p) => p.ownerAccountId === a.id);
  const meta = [];
  if (S.kinds[a.kind]?.bridge === 'mcp' || a.kind === 'claude-code') {
    meta.push(h('button', {
      class: 'small ' + (a.nearLimit ? 'primary' : ''),
      title: a.nearLimit ? 'Bấm để tắt chế độ gần hết gói' : `Bấm khi ${kindLabel(a.kind)} báo đã dùng 95% gói. ${S.kinds[a.kind]?.limitHint || ''}`,
      onclick: () => toggleNearLimit(a),
    }, a.nearLimit ? `Đã tới 95% · ${ago(a.nearLimitSince)}` : 'Đã tới 95%?'));
  }
  if (a.kind === 'codex' && S.usage?.codex) {
    const pct = Math.round(S.usage.codex.maxPercent);
    meta.push(h('span', { class: 'badge ' + (S.usage.codex.nearLimit ? 'warn' : ''), text: `Đã dùng ${pct}%` }));
  }
  const title = a.email || a.name;
  const sub = a.aiName && a.aiName !== kindLabel(a.kind) ? a.aiName : '';
  const block = h('div', { class: 'acct', 'data-account': a.id },
    h('div', { class: 'acct-head' },
      h('div', { class: 'col-name', title: [a.name, a.note].filter(Boolean).join('\n') },
        h('div', { class: 'acct-email', text: title }),
        sub ? h('div', { class: 'col-email', text: sub }) : null),
      h('div', { class: 'row' },
        a.app ? h('button', { class: 'small', title: `Mở ${a.app}`, onclick: () => R.openAiApp(a.id) }, 'Mở') : null,
        h('button', { class: 'small', title: 'Sửa tài khoản', onclick: () => accountDialog(a) }, '✎'))),
    meta.length ? h('div', { class: 'col-meta' }, meta) : null,
    h('div', { class: 'acct-body' },
      projects.length ? projects.map(card) : h('div', { class: 'col-empty', text: 'Thả dự án vào đây để chuyển sang tài khoản này' })));
  block.addEventListener('dragover', (e) => {
    e.preventDefault();
    block.classList.add('drop');
  });
  block.addEventListener('dragleave', (e) => {
    if (!block.contains(e.relatedTarget)) block.classList.remove('drop');
  });
  block.addEventListener('drop', (e) => {
    e.preventDefault();
    block.classList.remove('drop');
    const id = e.dataTransfer.getData('text/nuaxospt-project');
    const p = S.projects.find((x) => x.id === id);
    if (p && p.ownerAccountId !== a.id) startMove(p, a);
  });
  return block;
}

// Cột "Chưa gán tài khoản" (dùng khi chưa có tài khoản hoặc có dự án mồ côi).
function column(a) {
  const projects = S.projects.filter((p) => (a ? p.ownerAccountId === a.id : !p.ownerAccountId || !acc(p.ownerAccountId)));
  const meta = [];
  if (a) {
    if (a.aiName) meta.push(h('span', { class: 'badge', title: 'Cách NuaXospt kết nối', text: kindLabel(a.kind) }));
    if (hasBridge(a)) {
      const ok = S.integrations[a.kind]?.installed;
      meta.push(h('span', { class: 'badge ' + (ok ? 'ok' : 'warn'), text: ok ? 'Đã cài cầu nối' : 'Chưa cài cầu nối' }));
    }
    if (S.kinds[a.kind]?.bridge === 'mcp' || a.kind === 'claude-code') {
      meta.push(h('button', {
        class: 'small ' + (a.nearLimit ? 'primary' : ''),
        title: a.nearLimit ? 'Bấm để tắt chế độ gần hết gói' : `Bấm khi ${kindLabel(a.kind)} báo đã dùng 95% gói. ${S.kinds[a.kind]?.limitHint || ''}`,
        onclick: () => toggleNearLimit(a),
      }, a.nearLimit ? `Đã tới 95% · ${ago(a.nearLimitSince)}` : 'Đã tới 95%?'));
    }
    if (a.kind === 'codex' && S.usage?.codex) {
      const pct = Math.round(S.usage.codex.maxPercent);
      meta.push(h('span', { class: 'badge ' + (S.usage.codex.nearLimit ? 'warn' : ''), text: `Đã dùng ${pct}%` }));
    }
  } else meta.push(h('span', { class: 'badge', text: 'Kéo dự án vào cột tài khoản' }));

  const body = h('div', { class: 'col-body' },
    projects.length ? projects.map(card) : h('div', { class: 'col-empty', text: a ? 'Thả dự án vào đây để chuyển sang tài khoản này' : 'Không có dự án' }));

  const col = h('section', { class: 'column', 'data-account': a ? a.id : '' },
    h('div', { class: 'col-head' },
      h('div', { class: 'col-title' },
        a ? h('div', { class: 'col-name', title: [a.name, a.note].filter(Boolean).join('\n') },
          h('h2', { text: a.aiName || kindLabel(a.kind) }),
          a.email ? h('div', { class: 'col-email', text: a.email }) : null)
          : h('h2', { text: 'Chưa gán tài khoản' }),
        a ? h('div', { class: 'row' },
          a.app ? h('button', { class: 'small', title: `Mở ${a.app}`, onclick: () => R.openAiApp(a.id) }, 'Mở') : null,
          h('button', { class: 'small', title: 'Sửa tài khoản', onclick: () => accountDialog(a) }, '✎')) : null),
      h('div', { class: 'col-meta' }, meta)),
    body);

  if (a) {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('drop');
    });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('drop');
      const id = e.dataTransfer.getData('text/nuaxospt-project');
      const p = S.projects.find((x) => x.id === id);
      if (p && p.ownerAccountId !== a.id) startMove(p, a);
    });
  }
  return col;
}

function card(p) {
  const pending = p.pendingHandoff;
  const el = h('article', { class: 'card' + (pending ? ' pending' : ''), draggable: 'true' },
    h('h3', { text: p.name }),
    p.goal ? h('p', { class: 'goal', text: p.goal }) : null,
    pending ? h('div', { class: 'pending-note', text: `Đang chuyển sang ${acc(pending.toAccountId)?.name || '?'}${pending.writtenAt ? ' · đã có bàn giao' : ' · chờ bàn giao'}` }) : null,
    h('div', { class: 'meta' },
      h('span', { text: `Bàn giao: ${ago(p.lastHandoffAt)}` }),
      h('span', { text: `${p.files} file` }),
      resumeLine(p),
      p.links?.length ? h('span', { text: `🔗 ${p.links.length} liên kết`, title: p.links.map((id) => S.projects.find((x) => x.id === id)?.name || id).join(', ') }) : null,
      p.digestNewer ? h('span', { class: 'badge warn', text: 'Có tóm tắt tự động mới' }) : null),
    h('div', { class: 'row' },
      pending
        ? h('button', { class: 'small primary', onclick: () => { moveWatch = p.id; moveKey = ''; refresh(); } }, 'Tiếp tục chuyển')
        : h('button', { class: 'small', title: 'Nhờ AI đang dùng viết bàn giao', onclick: () => handoffNow(p) }, 'Bàn giao ngay'),
      h('button', { class: 'small', title: 'Sao chép lời nhắn để AI tiếp tục dự án', onclick: () => copyResume(p) }, 'Làm tiếp'),
      h('button', { class: 'small', onclick: () => detailDialog(p) }, 'Chi tiết'),
      h('button', { class: 'small danger', title: 'Xoá dự án (chuyển vào Thùng rác)', onclick: () => deleteProjectConfirm(p) }, 'Xoá')));
  el.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/nuaxospt-project', p.id);
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
  return el;
}

// ---------- chế độ gần hết gói (Claude) ----------
async function toggleNearLimit(a) {
  const r = await safe(() => R.setNearLimit({ id: a.id, on: !a.nearLimit }));
  if (!r) return;
  await refresh();
  if (!r.prompt) {
    toast(`Đã tắt chế độ gần hết gói cho ${a.name}`);
    return;
  }
  openModal(`${a.name}: đã tới 95%`, [
    h('p', {}, 'Từ giờ, Claude sẽ tự ghi một bản bàn giao ngắn sau mỗi bước lớn cho các dự án của tài khoản này (tốn vài trăm token mỗi lần).'),
    h('p', {}, 'Nếu đang có cuộc trò chuyện mở, hãy dán lời nhắn sau vào đó (đã sao chép sẵn) để Claude áp dụng ngay:'),
    copyBox(r.prompt),
    h('p', { class: 'muted small-text', text: 'Cuộc trò chuyện mới sẽ tự biết qua cầu nối, không cần dán. Khi gói được làm mới, bấm lại nút để tắt.' }),
  ], [
    h('button', { onclick: () => R.openAiApp('claude-desktop') }, 'Mở Claude'),
    h('button', { class: 'primary', onclick: closeModal }, 'Xong'),
  ]);
}

// ---------- tài khoản ----------
// Đoán app AI từ tên con AI người dùng gõ (theo từ khoá của từng hồ sơ app, khớp dài nhất).
function guessKind(aiName) {
  const t = String(aiName || '').toLowerCase();
  if (!t.trim()) return null;
  let best = null;
  let len = 0;
  for (const ap of Object.values(S.kinds)) for (const al of ap.aliases || []) if (al && t.includes(al) && al.length > len) [best, len] = [ap.id, al.length];
  return best || 'other';
}
const aiSuggestions = () => Object.values(S.kinds).filter((k) => k.id !== 'other').map((k) => k.label);

function accountDialog(a = null) {
  const emails = [...new Set(S.accounts.map((x) => x.email).filter(Boolean))];
  const email = h('input', { type: 'text', value: a ? a.email || '' : '', placeholder: 'Ví dụ: umibiovietnam@gmail.com', list: 'nx-emails' });
  const aiName = h('input', { type: 'text', value: a?.aiName || '', placeholder: 'Ví dụ: Claude Ultra, ChatGPT Plus, Gemini…', list: 'nx-ai-names' });
  const kind = h('select', {},
    h('optgroup', { label: 'Có cầu nối (AI tự đọc/ghi bộ nhớ dự án)' }, Object.values(S.kinds).filter((k) => k.bridge !== 'none').map((v) => h('option', { value: v.id, selected: a?.kind === v.id }, v.label))),
    h('optgroup', { label: 'Tự dán và gửi' }, Object.values(S.kinds).filter((k) => k.bridge === 'none').map((v) => h('option', { value: v.id, selected: a?.kind === v.id }, v.label))));
  let kindTouched = !!a;
  kind.addEventListener('change', () => { kindTouched = true; syncAppRow(); });
  aiName.addEventListener('input', () => {
    const g = guessKind(aiName.value);
    if (g && !kindTouched) kind.value = g;
    syncAppRow();
  });
  const lists = [
    h('datalist', { id: 'nx-emails' }, emails.map((e) => h('option', { value: e }))),
    h('datalist', { id: 'nx-ai-names' }, aiSuggestions().map((e) => h('option', { value: e }))),
  ];
  const note = h('input', { type: 'text', value: a?.note || '', placeholder: 'Ví dụ: gói Pro, ngày gia hạn…' });
  const appHint = h('p', { class: 'muted small-text' });
  const syncAppRow = () => {
    const ap = S.kinds[kind.value];
    fill(appHint, 
      ap ? `${ap.appName ? `App trên Mac: ${ap.appName}` : ap.url ? `Mở trên web: ${ap.url}` : 'Chưa có app hay địa chỉ web'} · ${ap.bridge === 'none' ? 'gửi bằng cách dán tự động' : 'có cầu nối, AI tự đọc/ghi bộ nhớ dự án'}. ` : '',
      h('button', { class: 'link', onclick: () => appDialog(kind.value) }, 'Sửa thông tin app này'));
  };
  const foot = [];
  if (a) {
    foot.push(h('button', { onclick: async () => {
      if (!confirm(`Xoá tài khoản "${a.name}"? Các dự án của tài khoản này sẽ về cột "Chưa gán".`)) return;
      await safe(() => R.removeAccount(a.id), 'Đã xoá tài khoản');
      closeModal();
    } }, 'Xoá'));
  }
  foot.push(h('button', { onclick: closeModal }, 'Huỷ'));
  foot.push(h('button', { class: 'primary', onclick: async () => {
    const data = { email: email.value, aiName: aiName.value, kind: kind.value, note: note.value };
    const r = await safe(() => (a ? R.updateAccount({ id: a.id, patch: data }) : R.addAccount(data)), a ? 'Đã lưu' : 'Đã thêm tài khoản');
    if (r) closeModal();
  } }, a ? 'Lưu' : 'Thêm'));
  openModal(a ? 'Sửa tài khoản' : 'Thêm tài khoản', [
    h('p', { class: 'muted small-text', text: 'NuaXospt không đăng nhập hộ và không lưu mật khẩu. Đây chỉ là nhãn để bạn biết dự án đang ở tài khoản nào; bạn vẫn tự đăng nhập trong từng app.' }),
    h('label', {}, 'Email đăng nhập ', h('span', { class: 'hint', text: '(một email có thể thêm nhiều lần, mỗi lần một con AI)' })), email,
    h('label', {}, 'Tên con AI ', h('span', { class: 'hint', text: '(bạn tự đặt, ví dụ "Claude Ultra")' })), aiName,
    h('label', {}, 'Cách NuaXospt kết nối ', h('span', { class: 'hint', text: '(tự chọn theo tên con AI, có thể đổi)' })), kind,
    appHint,
    lists,
    h('label', {}, 'Ghi chú ', h('span', { class: 'hint', text: '(không bắt buộc)' })), note,
  ], foot);
  syncAppRow();
  (a ? aiName : email).focus();
}

/** Sửa hồ sơ một app AI (hoặc thêm app mới khi id = null). */
function appDialog(id) {
  const ap = id ? S.kinds[id] : { label: '', appName: '', url: '', newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: [], limitHint: '', bridge: 'none' };
  const f = (v, ph, type = 'text') => h('input', { type, value: v ?? '', placeholder: ph });
  const label = f(ap.label, 'Ví dụ: Kimi');
  const appName = f(ap.appName, 'Đúng tên trong thư mục Applications, ví dụ "Perplexity". Để trống nếu chỉ dùng web');
  const url = f(ap.url, 'https://… (mở khi không có app trên Mac)');
  const newChat = f(ap.newChatKey, 'Ví dụ: cmd+n, cmd+shift+o. Để trống nếu không có');
  newChat.setAttribute('list', 'nx-keys');
  const focusK = f(ap.focusKey, 'Không bắt buộc. Phím đưa con trỏ vào ô chat trước khi dán, ví dụ escape');
  focusK.setAttribute('list', 'nx-keys');
  const send = h('select', {}, [['enter', 'Enter'], ['cmd+enter', 'Cmd + Enter'], ['ctrl+enter', 'Ctrl + Enter']].map(([v, t]) => h('option', { value: v, selected: ap.sendKey === v }, t)));
  const delay = f(String(ap.openDelay ?? 1.5), '', 'number');
  delay.setAttribute('step', '0.5');
  const aliases = f((ap.aliases || []).join(', '), 'Ví dụ: kimi, moonshot');
  const hint = f(ap.limitHint, 'Ví dụ: app báo "đã đạt giới hạn"');
  const foot = [h('button', { onclick: () => settingsDialog() }, 'Quay lại')];
  if (id && ap.edited) {
    foot.push(h('button', { onclick: async () => {
      if (!ap.builtin && !confirm(`Xoá app "${ap.label}"?`)) return;
      if (await safe(() => R.resetApp(id), ap.builtin ? 'Đã khôi phục mặc định' : 'Đã xoá app')) {
        await refresh();
        settingsDialog();
      }
    } }, ap.builtin ? 'Khôi phục mặc định' : 'Xoá app'));
  }
  if (id && (ap.appName || ap.url) && ap.bridge !== 'cli') {
    foot.push(h('button', { title: 'Mở app và dán thử một dòng, không gửi', onclick: () => safe(() => R.testPaste(id)).then((r) => r && toast(r.ok ? `Đã dán thử vào ${ap.label} (không gửi)` : `Chưa được: ${r.error || ''}`, !r.ok)) }, 'Dán thử'));
  }
  foot.push(h('button', { class: 'primary', onclick: async () => {
    const data = { label: label.value, appName: appName.value, url: url.value, newChatKey: newChat.value, focusKey: focusK.value, sendKey: send.value, openDelay: Number(delay.value), aliases: aliases.value, limitHint: hint.value };
    if (await safe(() => R.saveApp({ id, data }), 'Đã lưu thông tin app')) {
      await refresh();
      settingsDialog();
    }
  } }, 'Lưu'));
  openModal(id ? `App AI: ${ap.label}` : 'Thêm app AI', [
    ap.bridge !== 'none'
      ? h('p', { class: 'muted small-text', text: 'App này có cầu nối: AI tự đọc và ghi bộ nhớ dự án. Phần dưới chỉ dùng để mở app và gửi lời nhắn.' })
      : h('p', { class: 'muted small-text', text: 'App này không có cầu nối: NuaXospt mở app, dán toàn bộ ngữ cảnh dự án vào ô chat rồi gửi (cần quyền Trợ năng).' }),
    h('label', {}, 'Tên hiển thị'), label,
    h('label', {}, 'Tên app trên Mac'), appName,
    h('label', {}, 'Địa chỉ web'), url,
    h('label', {}, 'Phím mở chat mới ', h('span', { class: 'hint', text: '(dùng khi bật "Tự mở chat mới" trong Cài đặt)' })), newChat,
    h('datalist', { id: 'nx-keys' }, ['cmd+n', 'cmd+shift+o', 'cmd+k', 'cmd+l', 'cmd+shift+n', 'cmd+t', 'escape', 'shift+escape'].map((k) => h('option', { value: k }))),
    h('label', {}, 'Phím đưa con trỏ vào ô chat ', h('span', { class: 'hint', text: '(thường để trống: NuaXospt tự tìm ô chat và kiểm tra chữ đã vào đúng ô trước khi gửi)' })), focusK,
    h('label', {}, 'Phím gửi tin nhắn'), send,
    h('label', {}, 'Chờ app mở (giây) ', h('span', { class: 'hint', text: '(tăng lên nếu app mở chậm và bị dán hụt)' })), delay,
    h('label', {}, 'Từ khoá nhận ra app ', h('span', { class: 'hint', text: '(khi bạn gõ tên con AI có từ này, NuaXospt tự chọn app này)' })), aliases,
    h('label', {}, 'Dấu hiệu sắp hết lượt ', h('span', { class: 'hint', text: '(để nhắc bạn bấm "Đã tới 95%")' })), hint,
  ], foot);
}

// ---------- dự án ----------
async function deleteProjectConfirm(p) {
  const workNote = p.workdir
    ? `\n\nThư mục làm việc "${p.workdir}" của bạn được GIỮ NGUYÊN, tuyệt đối không bị xoá.`
    : '\n\nCác thư mục làm việc bên ngoài trên máy bạn không bị ảnh hưởng.';
  if (!confirm(`Xoá dự án "${p.name}" khỏi NuaXospt?\n(Chỉ gỡ thông tin dự án trên NuaXospt.${workNote})`)) return;
  const r = await safe(() => R.removeProject(p.id), `Đã xoá "${p.name}" khỏi NuaXospt`);
  if (r) closeModal();
}

function projectDialog(p = null) {
  const name = h('input', { type: 'text', value: p?.name || '', placeholder: 'Ví dụ: Kênh video ẩm thực' });
  const goal = h('textarea', { placeholder: 'Dự án nhằm làm gì, kết quả mong muốn' });
  goal.value = p?.goal || '';
  goal.style.minHeight = '70px';
  const workdir = h('input', { type: 'text', value: p?.workdir || '', placeholder: 'Thư mục chính của dự án trên máy (mã nguồn, thư mục video…)' });
  const category = h('select', {}, Object.entries(S.categories || {}).map(([k, v]) => h('option', { value: k, selected: (p?.category || 'other') === k }, v)));
  const deadline = h('input', { type: 'date', value: p?.deadline || '' });
  // Mẫu quy trình (chỉ khi tạo mới): tạo sẵn mốc + công việc.
  const template = h('select', {}, h('option', { value: 'blank' }, 'Trống'));
  if (!p) R.listTemplates().then((list) => fill(template, list.map((t) => h('option', { value: t.id, title: t.milestones.map((m) => m.title).join(' → ') }, t.milestones.length ? `${t.label} — ${t.milestones.map((m) => m.title).join(' → ')}` : t.label)))).catch(() => {});
  template.addEventListener('change', () => {
    const cat = { 'video-short': 'video', 'video-youtube': 'video', 'app-web': 'code' }[template.value];
    if (cat) category.value = cat;
  });
  const others = S.projects.filter((x) => !p || x.id !== p.id);
  const linkBox = h('div', { class: 'links' }, others.map((x) => h('label', { class: 'inline check' },
    h('input', { type: 'checkbox', value: x.id, checked: !!p?.links?.includes(x.id) }), ' ', x.name)));
  const owner = h('select', {}, h('option', { value: '' }, '(chưa gán)'),
    S.accounts.map((a) => h('option', { value: a.id, selected: p ? p.ownerAccountId === a.id : false }, a.name)));
  openModal(p ? 'Sửa dự án' : 'Dự án mới', [
    h('label', {}, 'Tên dự án'), name,
    h('label', {}, 'Mục tiêu'), goal,
    p ? null : [h('label', {}, 'Mẫu quy trình ', h('span', { class: 'hint', text: '(tạo sẵn các mốc và công việc, sửa lại được)' })), template],
    h('div', { class: 'two-col' },
      h('div', {}, h('label', {}, 'Loại dự án'), category),
      h('div', {}, h('label', {}, 'Hạn chót ', h('span', { class: 'hint', text: '(không bắt buộc)' })), deadline)),
    h('label', {}, 'Thư mục chính trên máy ', h('span', { class: 'hint', text: p ? '(thêm thư mục phụ ở tab "Thư mục & file")' : '(thêm thư mục phụ sau ở tab "Thư mục & file")' })),
    h('div', { class: 'inline' }, workdir, h('button', { onclick: async () => {
      const d = await safe(() => R.pickFolder());
      if (d) workdir.value = d;
    } }, 'Chọn…')),
    p ? null : [h('label', {}, 'Tài khoản đang làm'), owner],
    others.length ? [h('label', {}, 'Liên kết với dự án ', h('span', { class: 'hint', text: '(AI của dự án này sẽ đọc được tóm tắt các dự án được chọn)' })), linkBox] : null,
  ], [
    p ? h('button', { class: 'danger', onclick: () => deleteProjectConfirm(p) }, 'Xoá dự án') : null,
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const data = { name: name.value, goal: goal.value, workdir: workdir.value.trim() || null, category: category.value, deadline: deadline.value || null };
      const r = await safe(() => (p ? R.updateProject({ id: p.id, patch: data }) : R.createProject({ ...data, ownerAccountId: owner.value || null, template: template.value })), p ? 'Đã lưu' : 'Đã tạo dự án');
      if (!r) return;
      const ids = [...linkBox.querySelectorAll('input:checked')].map((i) => i.value);
      if (others.length) await safe(() => R.setLinks({ id: r.id, ids }));
      if (!p) view = { name: 'project', id: r.id, tab: 'threads', thread: 'new' };
      closeModal();
    } }, p ? 'Lưu' : 'Tạo dự án'),
  ]);
  name.focus();
}

async function detailDialog(p) {
  const docs = await safe(() => R.readDocs(p.id));
  if (!docs) return;
  const view = h('div', { class: 'doc' });
  const tabsDef = [['state', 'Bàn giao (STATE)'], ['project', 'Dự án (PROJECT)'], ['decisions', 'Quyết định'], ['log', 'Nhật ký'], ['autoDigest', 'Tóm tắt tự động']];
  const tabs = h('div', { class: 'tabs' });
  const show = (key) => {
    view.textContent = docs[key] || '(trống)';
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.k === key);
  };
  for (const [k, label] of tabsDef) {
    const b = h('button', { class: 'small', onclick: () => show(k) }, label);
    b.dataset.k = k;
    tabs.append(b);
  }
  show('state');
  const owner = acc(p.ownerAccountId);
  openModal(p.name, [
    h('p', { class: 'muted small-text' }, `Đang ở: ${owner ? owner.name : 'chưa gán'} · Bàn giao gần nhất: ${ago(p.lastHandoffAt)} · Thư mục: ${p.dir}`),
    p.links?.length ? h('p', { class: 'small-text' }, `Liên kết với: ${p.links.map((id) => S.projects.find((x) => x.id === id)?.name || id).join(', ')}`) : null,
    tabs, view,
  ], [
    h('button', { onclick: () => projectDialog(p) }, 'Sửa'),
    h('button', { onclick: () => safe(() => R.addFiles(p.id)).then((n) => n && toast(`Đã thêm ${n} file`)) }, 'Thêm file'),
    p.workdir ? h('button', { title: 'Dựng từ lịch sử Claude Code/Codex trên máy, không tốn token', onclick: () => safe(() => R.autoDigest(p.id), 'Đã dựng tóm tắt tự động').then(closeModal) }, 'Tóm tắt từ lịch sử') : null,
    h('button', { onclick: () => R.openDoc({ id: p.id, doc: 'project' }) }, 'Sửa PROJECT.md'),
    h('button', { onclick: () => R.openFolder(p.id) }, 'Mở thư mục'),
    h('button', { class: 'danger', onclick: () => deleteProjectConfirm(p) }, 'Xoá'),
  ]);
}

const METHOD_TEXT = {
  cli: (r) => (r.ok ? `✓ ${r.tool === 'codex' ? 'Codex' : 'Claude Code'} đã tự ghi bàn giao.` : `Chưa tự ghi được: ${r.error || ''}. Đã lưu bản tóm tắt từ lịch sử trên máy thay thế.`),
  desktop: () => 'Đã gửi lời nhắn vào Claude. Đang chờ Claude ghi bàn giao qua cầu nối…',
  'desktop-reply': () => 'Đã gửi lời nhắn (đã kiểm tra nằm đúng ô chat). Khi AI trả lời xong, sao chép câu trả lời và dán vào ô bên dưới.',
  'need-permission': () => 'Cần cấp quyền Trợ năng cho NuaXospt để tự gửi lời nhắn (chỉ một lần).',
  manual: (r) => (r.error ? `Chưa gửi: ${r.error}` : 'Không tự gửi được.') + ' Lời nhắn đã được sao chép, có thể dán (Cmd+V) và gửi.',
};

/** Chờ cầu nối ghi bàn giao (lastHandoffAt đổi). */
async function waitForHandoff(id, since, timeoutMs = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const st = await R.state().catch(() => null);
    const p = st?.projects.find((x) => x.id === id);
    if (p?.lastHandoffAt && p.lastHandoffAt !== since) return true;
  }
  return false;
}

function permissionBlock() {
  return h('div', { class: 'step' },
    h('p', {}, 'Mở Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng, bật NuaXospt. Nếu macOS hỏi "NuaXospt muốn điều khiển System Events", chọn Cho phép. Sau đó bấm lại "Bàn giao ngay".'),
    h('button', { class: 'small primary', onclick: () => R.openAccessibility() }, 'Mở cài đặt Trợ năng'));
}

async function handoffNow(p) {
  const owner = acc(p.ownerAccountId);
  const status = h('p', { text: 'Đang bàn giao tự động…' });
  const extra = h('div', {});
  openModal('Bàn giao ngay', [status, extra], [h('button', { class: 'primary', onclick: closeModal }, 'Đóng')]);
  const r = await safe(() => R.autoHandoff(p.id));
  if (!r) return closeModal();
  status.textContent = METHOD_TEXT[r.method](r);
  const promptBox = h('details', {}, h('summary', { class: 'small-text muted', text: 'Xem lời nhắn (đã sao chép sẵn)' }), copyBox(r.prompt));
  if (r.method === 'cli') {
    fill(extra, r.ok ? h('span') : promptBox);
    refresh();
    return;
  }
  if (r.method === 'desktop') {
    fill(extra, promptBox);
    const ok = await waitForHandoff(p.id, r.since);
    status.textContent = ok
      ? '✓ Claude đã ghi bàn giao.'
      : 'Chưa thấy Claude ghi bàn giao sau 2 phút. Có thể Claude chưa mở đúng cuộc trò chuyện của dự án. Hãy mở đúng cuộc trò chuyện, dán (Cmd+V) và gửi.';
    refresh();
    return;
  }
  const sendNow = r.uncertain && r.accountId ? h('button', { class: 'small primary', onclick: async () => {
    const x = await safe(() => R.pressSend({ accountId: r.accountId }));
    if (x?.ok) toast('Đã gửi');
    else if (x) toast(`Chưa gửi được: ${x.error || ''}`, true);
  } }, 'Ô chat đã có nội dung, gửi ngay') : null;
  if (r.method === 'need-permission') fill(extra, permissionBlock(), promptBox);
  else if (r.method === 'desktop-reply' || !hasBridge(owner)) {
    const paste = h('textarea', { placeholder: 'Dán câu trả lời bàn giao của AI vào đây…' });
    fill(extra, sendNow || '', promptBox, h('label', {}, 'Câu trả lời của AI'), paste,
      h('button', { class: 'small primary', onclick: async () => {
        const ok = await safe(() => R.pasteHandoff({ id: p.id, text: paste.value, agent: owner?.name || 'AI' }), 'Đã lưu bàn giao');
        if (ok) closeModal();
      } }, 'Lưu bàn giao'));
  } else fill(extra, sendNow || '', copyBox(r.prompt),
    owner?.app ? h('button', { class: 'small', onclick: () => R.openAiApp(owner.id) }, `Mở ${owner.app}`) : null);
}

/** Ô chữ có nút "Sao chép" một chạm (lời nhắn, lệnh Terminal...). */
function copyBox(text) {
  const pre = h('pre', { class: 'prompt', text: text || '' });
  const btn = h('button', { class: 'small copy-btn', title: 'Sao chép vào bộ nhớ tạm', onclick: async () => {
    await R.copy(pre.textContent);
    btn.textContent = '✓ Đã chép';
    setTimeout(() => (btn.textContent = '📋 Sao chép'), 1500);
  } }, '📋 Sao chép');
  return h('div', { class: 'copy-box' }, btn, pre);
}
const canPasteTo = (a) => !!a?.app && S.kinds[a.kind]?.bridge !== 'cli';

function resumeLine(p) {
  if (!p.lastResume) return null;
  const a = acc(p.lastResume.accountId);
  const read = p.lastContextReadAt && p.lastContextReadAt >= p.lastResume.at;
  return h('span', {
    title: `Lời nhắn mở đầu bằng "[NuaXospt] Tiếp tục dự án \"${p.name}\"", tìm chat có dòng này trong ${a ? a.name : 'app AI'}.`,
    text: `💬 Làm tiếp ở ${a ? a.name : '?'} · ${ago(p.lastResume.at)}${read ? ' · AI đã đọc' : ''}`,
  });
}

/** Người dùng tự mở đúng chỗ trong Claude/ChatGPT, rồi NuaXospt dán và gửi vào cuộc trò chuyện đang mở. */
function resumeSendDialog(p, to, prompt, title, initial = null) {
  const app = to.app || kindLabel(to.kind);
  const bridge = hasBridge(to);
  const status = h('div', { class: 'auto-status hidden' });
  const sendBtn = h('button', { class: 'primary' }, `Gửi vào ${app}`);
  const showResult = (r) => {
    status.classList.remove('hidden');
    if (r.needPermission) {
      fill(status, h('p', { text: 'Cần quyền Trợ năng cho NuaXospt (Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng). Lời nhắn đã được sao chép sẵn, bạn có thể dán tay (Cmd+V).' }),
        h('button', { class: 'small', onclick: () => R.openAccessibility() }, 'Mở cài đặt Trợ năng'));
      return;
    }
    fill(status, 
      h('p', { text: r.error || 'Chưa gửi được.' }),
      h('p', { class: 'muted small-text', text: 'Lời nhắn vẫn nằm sẵn trong bộ nhớ tạm (hoặc bấm 📋 Sao chép bên trên) để dán tay bằng Cmd+V.' }),
      r.uncertain ? h('button', { class: 'small primary', onclick: async () => {
        const x = await safe(() => R.pressSend({ accountId: to.id, projectId: p.id }));
        if (x?.ok) {
          toast(`Đã gửi vào ${app}`);
          closeModal();
          refresh();
        } else if (x) toast(`Chưa gửi được: ${x.error || ''}`, true);
      } }, 'Ô chat đã có nội dung, gửi ngay') : null);
    sendBtn.textContent = 'Dán lại';
  };
  sendBtn.addEventListener('click', async () => {
    sendBtn.disabled = true;
    sendBtn.textContent = 'Đang dán và kiểm tra…';
    const r = await safe(() => R.sendResume(p.id));
    sendBtn.disabled = false;
    sendBtn.textContent = `Gửi vào ${app}`;
    if (!r) return;
    if (r.ok) {
      toast(`Đã kiểm tra và gửi vào ${app}`);
      closeModal();
      refresh();
    } else showResult(r);
  });
  openModal(title, [
    h('p', {}, `Dự án "${p.name}" đang thuộc ${to.name}. NuaXospt đã mở ${app}.`),
    h('div', { class: 'steps' },
      h('div', { class: 'step' }, h('h3', { text: `Trong ${app}: mở đúng chỗ làm tiếp` }),
        h('p', { text: to.kind === 'claude-desktop'
          ? 'Muốn chat thường: ở thanh bên trái bấm "New chat" khi KHÔNG đang ở trong Project nào (bấm logo Claude để về trang chủ trước). Muốn làm trong một Project: mở đúng Project đó rồi bấm chat mới. Kiểm tra đã đăng nhập ' + to.name + '.'
          : `Bấm chat mới ở đúng chỗ bạn muốn, kiểm tra đã đăng nhập ${to.name}. Nếu ô chat đang trích dẫn một câu trả lời cũ (khung xám có mũi tên ↪), bấm dấu X để bỏ trích dẫn.` })),
      h('div', { class: 'step' }, h('h3', { text: `Bấm "Gửi vào ${app}"` }),
        h('p', { text: (bridge
          ? `NuaXospt dán lời nhắn vào ô chat, kiểm tra chữ đã nằm đúng trong ô chat rồi mới gửi. Chat mới bắt đầu bằng "[NuaXospt] Tiếp tục dự án ${p.name}".`
          : `NuaXospt dán toàn bộ ngữ cảnh (kèm nội dung các file chữ) vào ô chat, kiểm tra rồi mới gửi. ${app} sẽ tóm tắt rồi làm tiếp ngay, không cần bạn tải file lên.`) })) ),
    copyBox(prompt),
    status,
  ], [
    h('button', { onclick: closeModal }, 'Để tôi tự dán'),
    sendBtn,
  ]);
  if (initial) showResult(initial);
}

async function copyResume(p) {
  const owner = acc(p.ownerAccountId);
  const prompt = await safe(() => R.resumePrompt({ id: p.id }));
  if (!prompt) return;
  await R.copy(prompt);
  if (canPasteTo(owner) && S.settings.autoPaste) {
    R.openAiApp(owner.id);
    return resumeSendDialog(p, owner, prompt, 'Làm tiếp dự án');
  }
  openModal('Làm tiếp dự án', [
    h('p', {}, `Đã sao chép lời nhắn. Mở ${owner ? owner.name : 'AI'} và dán vào cuộc trò chuyện mới.`),
    copyBox(prompt),
    hasBridge(owner) ? null : h('p', { class: 'muted small-text', text: 'Nếu dự án có file, hãy kéo các file trong thư mục files/ vào cuộc trò chuyện.' }),
  ], [
    hasBridge(owner) ? null : h('button', { onclick: () => R.openFiles(p.id) }, 'Mở thư mục file'),
    owner?.app ? h('button', { onclick: () => R.openAiApp(owner.id) }, `Mở ${owner.app}`) : null,
    h('button', { class: 'primary', onclick: closeModal }, 'Xong'),
  ].filter(Boolean));
}

// ---------- chuyển dự án A → B ----------
/** Kéo dự án sang con AI khác: hỏi trước nên viết bàn giao mới hay dùng bàn giao gần nhất. */
function startMove(p, to) {
  const from = acc(p.ownerAccountId);
  const has = !!p.lastHandoffAt;
  const preview = (p.statePreview || '').trim();
  openModal(`Chuyển "${p.name}" sang ${to.name}`, [
    h('p', {}, `Bàn giao gần nhất: `, h('b', { text: has ? `${ago(p.lastHandoffAt)} (${new Date(p.lastHandoffAt).toLocaleString('vi-VN')})` : 'chưa có' }), '.'),
    p.digestNewer ? h('p', { class: 'muted small-text', text: 'Có tóm tắt tự động mới hơn bàn giao này (từ lịch sử trên máy), AI mới cũng sẽ đọc được.' }) : null,
    has && preview ? h('details', {}, h('summary', { text: 'Xem bàn giao gần nhất' }), h('div', { class: 'doc', text: preview })) : null,
    h('div', { class: 'steps choices' },
      h('div', { class: 'step' }, h('h3', { text: 'Viết bàn giao mới' }),
        h('p', { text: `Nhờ ${from ? from.name : 'AI đang dùng'} viết lại bàn giao với tiến độ mới nhất. Tốn một ít lượt dùng của tài khoản cũ.` })),
      h('div', { class: 'step' }, h('h3', { text: has ? 'Dùng bàn giao gần nhất' : 'Chuyển luôn, không bàn giao' }),
        h('p', { text: has
          ? 'Không gọi AI cũ, chuyển ngay. Hợp khi từ lần bàn giao trước tới giờ chưa làm thêm gì, hoặc tài khoản cũ đã hết lượt.'
          : 'Không gọi AI cũ. AI mới chỉ có mục tiêu, nhật ký và file của dự án.' }))),
  ], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { onclick: async () => {
      const r = await safe(() => R.startMove({ id: p.id, toAccountId: to.id }));
      if (!r) return;
      await refresh();
      await finishMove(S.projects.find((x) => x.id === p.id) || p);
    } }, has ? 'Dùng bàn giao gần nhất' : 'Chuyển luôn'),
    h('button', { class: 'primary', onclick: () => { closeModal(); writeNewHandoffAndMove(p, to); } }, 'Viết bàn giao mới'),
  ]);
}

/** Hoàn tất chuyển rồi mở Claude/ChatGPT để làm tiếp. */
async function finishMove(p) {
  const r = await safe(() => R.completeMove(p.id));
  if (!r) return;
  moveWatch = null;
  if (!hasBridge(r.to)) R.openFiles(p.id);
  moveAuto = null;
  await refresh();
  if (r.canSend) return resumeSendDialog(p, r.to, r.prompt, 'Đã chuyển xong', r.sendError ? { error: r.sendError, uncertain: r.uncertain } : null);
  openModal('Đã chuyển xong', [
    h('p', {}, r.autoSent
      ? `Dự án đã thuộc ${r.to ? r.to.name : '?'}. NuaXospt đã mở chat mới và gửi lời nhắn "làm tiếp". Hãy chắc là bạn đã đăng nhập đúng tài khoản ${r.to ? r.to.name : ''}. Nếu chat mới nằm nhầm trong một Project của Claude, vào Cài đặt chọn "Để tôi mở đúng chỗ rồi bấm Gửi".`
      : `Dự án đã thuộc ${r.to ? r.to.name : '?'}. Lời nhắn sau đã được sao chép, dán vào cuộc trò chuyện mới${hasBridge(r.to) ? '' : ' và kéo các file trong thư mục vừa mở vào'}:`),
    copyBox(r.prompt),
  ], [h('button', { class: 'primary', onclick: closeModal }, 'Xong')]);
}

async function writeNewHandoffAndMove(p, to) {
  const r = await safe(() => R.startMove({ id: p.id, toAccountId: to.id }));
  if (!r) return;
  moveWatch = p.id;
  moveAuto = { id: p.id, result: { method: 'running' } };
  await refresh();
  const a = await R.autoHandoff(p.id).catch((e) => ({ method: 'manual', error: e.message }));
  moveAuto = { id: p.id, result: a };
  moveKey = '';
  await refresh();
}

function renderMove(id) {
  const p = S.projects.find((x) => x.id === id);
  if (!p || !p.pendingHandoff) {
    moveWatch = null;
    return;
  }
  const from = acc(p.pendingHandoff.fromAccountId);
  const to = acc(p.pendingHandoff.toAccountId);
  const written = !!p.pendingHandoff.writtenAt;
  const sameApp = from && to && from.kind === to.kind;

  const s1 = h('div', { class: 'step' + (written ? ' done' : '') }, h('h3', { text: `Bàn giao trên ${from ? from.name : 'tài khoản cũ'}` }));
  if (written) {
    s1.append(h('p', { text: `Đã nhận bàn giao (${ago(p.pendingHandoff.writtenAt)}).` }));
  } else {
    const auto = moveAuto?.id === p.id ? moveAuto.result : null;
    if (auto) {
      s1.append(h('p', { class: 'auto-status', text: auto.method === 'running' ? 'Đang tự bàn giao…' : METHOD_TEXT[auto.method](auto) }));
      if (auto.method === 'need-permission') s1.append(permissionBlock());
    }
    const prompt = h('pre', { class: 'prompt', text: '…' });
    R.handoffPrompt(p.id).then((t) => (prompt.textContent = t)).catch(() => {});
    s1.append(
      h('p', { text: hasBridge(from)
        ? 'Lời nhắn đã được sao chép. Dán vào cuộc trò chuyện đang làm dự án này và gửi. AI sẽ tự ghi bàn giao, bước này tự đánh dấu xong.'
        : 'Lời nhắn đã được sao chép. Dán vào cuộc trò chuyện đang làm, rồi dán câu trả lời của AI vào ô bên dưới.' }),
      prompt,
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => R.copy(prompt.textContent).then(() => toast('Đã sao chép')) }, 'Sao chép lại'),
        from?.app ? h('button', { class: 'small', onclick: () => R.openAiApp(from.id) }, `Mở ${from.app}`) : null),
    );
    if (!hasBridge(from)) {
      const paste = h('textarea', { placeholder: 'Dán câu trả lời bàn giao của AI vào đây…' });
      s1.append(paste, h('button', { class: 'small primary', onclick: () => safe(() => R.pasteHandoff({ id: p.id, text: paste.value, agent: from?.name || 'AI' }), 'Đã lưu bàn giao').then(refresh) }, 'Lưu bàn giao'));
    }
    s1.append(p.workdir
      ? h('p', { class: 'muted small-text' }, 'Tài khoản cũ đã hết lượt, không viết được? ',
        h('button', { class: 'link', onclick: () => safe(() => R.autoDigest(p.id), 'Đã dựng tóm tắt tự động (0 token)').then(refresh) }, 'Dựng từ lịch sử trên máy'),
        ', hoặc bấm Hoàn tất để dùng bàn giao gần nhất.')
      : h('p', { class: 'muted small-text', text: `Tài khoản cũ đã hết lượt, không viết được? Bấm Hoàn tất để dùng bàn giao gần nhất (${ago(p.lastHandoffAt)}).` }));
  }

  const s2 = h('div', { class: 'step' }, h('h3', { text: `Mở ${to ? to.name : 'tài khoản mới'}` }),
    h('p', { text: sameApp
      ? `Trong ${kindLabel(to.kind)}: đăng xuất "${from.name}" rồi đăng nhập "${to.name}". Cầu nối được cài theo máy nên vẫn giữ nguyên sau khi đổi tài khoản.`
      : `Mở ${to ? kindLabel(to.kind) : 'ứng dụng AI'} và đăng nhập "${to ? to.name : ''}" nếu cần.` }),
    to?.app ? h('button', { class: 'small', onclick: () => R.openAiApp(to.id) }, `Mở ${to.app}`) : null);

  const s3 = h('div', { class: 'step' }, h('h3', { text: 'Hoàn tất và làm tiếp' }),
    h('p', { text: hasBridge(to)
      ? (canPasteTo(to) && S.settings.autoPaste && S.settings.accessibility
        ? (S.settings.resumeMode === 'newchat'
          ? 'Sau khi đã đăng nhập tài khoản mới, bấm Hoàn tất: NuaXospt tự mở chat mới (Cmd+N) và gửi lời nhắn "làm tiếp". Lưu ý: nếu Claude đang mở một Project, chat mới sẽ nằm trong Project đó.'
          : 'Bấm Hoàn tất. Sau đó trong Claude, mở đúng chỗ muốn làm tiếp (chat mới ngoài mọi Project, hoặc đúng Project), rồi bấm "Gửi vào Claude" trong NuaXospt.')
        : 'Bấm Hoàn tất: lời nhắn tiếp tục được sao chép. Dán vào cuộc trò chuyện mới, AI sẽ tự đọc bộ nhớ dự án.')
      : 'Bấm Hoàn tất: toàn bộ ngữ cảnh được sao chép và thư mục file được mở. Dán vào cuộc trò chuyện mới và kéo các file vào.' }));

  openModal(`Chuyển "${p.name}" sang ${to ? to.name : '?'}`, h('div', { class: 'steps' }, s1, s2, s3), [
    h('button', { onclick: async () => {
      await safe(() => R.cancelMove(p.id), 'Đã huỷ chuyển');
      closeModal();
    } }, 'Huỷ chuyển'),
    h('button', { onclick: () => { moveWatch = null; modal.close(); } }, 'Để sau'),
    h('button', { class: 'primary', onclick: async () => {
      if (!written && !confirm('Chưa có bàn giao mới. Vẫn hoàn tất và dùng bàn giao gần nhất?')) return;
      await finishMove(p);
    } }, 'Hoàn tất'),
  ]);
}

// Tự làm mới khi đang chờ AI ghi bàn giao qua cầu nối.
setInterval(() => {
  if (moveWatch && modal.open) refresh();
}, 4000);

// ---------- cài đặt ----------
function settingsDialog() {
  const st = S.settings;
  const time = h('input', { type: 'time', value: st.dailyTime });
  const thr = h('input', { type: 'number', min: '50', max: '100', value: String(st.usageThreshold) });
  const keep = h('input', { type: 'number', min: '1', max: '90', value: String(st.keepSnapshots) });
  const login = h('input', { type: 'checkbox', checked: st.openAtLogin });
  const autoPaste = h('input', { type: 'checkbox', checked: st.autoPaste });
  const autoCli = h('input', { type: 'checkbox', checked: st.autoCliHandoff });
  const resumeMode = h('select', {},
    h('option', { value: 'ask', text: 'Để tôi mở đúng chỗ trong Claude rồi bấm Gửi (khuyên dùng)' }),
    h('option', { value: 'newchat', text: 'Tự mở chat mới bằng Cmd+N (có thể rơi vào Project Claude đang mở)' }));
  resumeMode.value = st.resumeMode || 'ask';
  const bridges = Object.keys(S.integrations).map((k) => {
    const s = S.integrations[k];
    return h('div', { class: 'bridge-row' },
      h('div', {}, h('b', { text: kindLabel(k) }), h('div', { class: 'muted small-text', text: s.installed ? `Đã cài · ${s.file}` : 'Chưa cài' })),
      h('button', { class: 'small' + (s.installed ? '' : ' primary'), onclick: async () => {
        const r = await safe(() => R.installBridge(k));
        if (r) {
          toast(r.note || 'Đã cài cầu nối');
          await refresh();
          settingsDialog();
        }
      } }, s.installed ? 'Cài lại' : 'Cài cầu nối'));
  });
  openModal('Cài đặt', [
    h('h3', { text: 'Cầu nối cho AI' }),
    h('p', { class: 'muted small-text', text: 'Cho phép Claude Desktop, Claude Code và Codex tự đọc và ghi bộ nhớ dự án. Sau khi cài, thoát hẳn app AI rồi mở lại. ChatGPT chưa hỗ trợ kiểu cầu nối này, NuaXospt sẽ dùng cách sao chép và dán.' }),
    bridges,
    h('h3', { text: 'Ứng dụng AI' }),
    h('p', { class: 'muted small-text', text: 'Thông tin để NuaXospt mở app, mở chat mới và tự gửi lời nhắn. Sửa nếu app của bạn dùng phím tắt khác, hoặc thêm app AI chưa có trong danh sách.' }),
    h('div', { class: 'links apps-list' }, Object.values(S.kinds).filter((k) => k.id !== 'other').map((k) => h('div', { class: 'bridge-row' },
      h('div', {}, h('b', { text: k.label }), k.edited ? h('span', { class: 'badge', text: k.builtin ? 'đã sửa' : 'tự thêm' }) : null,
        h('div', { class: 'muted small-text', text: [k.appName ? `App: ${k.appName}` : k.url ? `Web: ${k.url}` : 'Chưa có app/web', k.bridge === 'none' ? 'tự dán' : 'có cầu nối', k.newChatKey ? `chat mới: ${k.newChatKey}` : ''].filter(Boolean).join(' · ') })),
      h('button', { class: 'small', onclick: () => appDialog(k.id) }, 'Sửa')))),
    h('button', { class: 'small', onclick: () => appDialog(null) }, '+ Thêm app AI'),
    h('h3', { text: 'Bàn giao tự động' }),
    h('label', {}, 'Giờ chụp lại hằng ngày ', h('span', { class: 'hint', text: '(không gọi AI, không tốn token; app cần đang chạy)' })), time,
    h('label', {}, 'Tự lưu liên tục khi đã dùng từ (%) ', h('span', { class: 'hint', text: '(Codex: đọc % trên máy; Claude Code: khi báo sắp hết lượt)' })), thr,
    h('label', {}, 'Số bản chụp giữ lại cho mỗi dự án'), keep,
    h('label', { class: 'inline' }, login, ' Mở NuaXospt cùng máy'),
    h('h3', { text: 'Tự động gửi lời nhắn' }),
    h('label', { class: 'inline check' }, autoPaste, ' Tự dán và gửi lời nhắn vào Claude Desktop / ChatGPT'),
    h('p', { class: 'muted small-text' }, `Quyền Trợ năng: ${st.accessibility ? '✓ đã cấp' : 'chưa cấp'}. `,
      h('button', { class: 'link', onclick: () => R.openAccessibility() }, st.accessibility ? 'Mở cài đặt' : 'Cấp quyền'),
      ' · ',
      h('button', { class: 'link', onclick: () => safe(() => R.testPaste()).then((r) => r && toast(r.ok ? 'Đã thử dán vào Claude (không gửi)' : `Chưa được: ${r.error || ''}`, !r.ok)) }, 'Thử dán vào Claude')),
    h('label', {}, 'Sau khi chuyển, chat làm tiếp mở ở đâu'), resumeMode,
    h('p', { class: 'muted small-text', text: 'Trong Claude Desktop, Cmd+N mở chat mới bên trong Project Claude đang mở. Chọn cách đầu để không bao giờ rơi nhầm Project.' }),
    h('label', { class: 'inline check' }, autoCli, ' Tự nhờ Claude Code / Codex ghi bàn giao khi tới ngưỡng (không cần mở cửa sổ)'),
    h('p', { class: 'muted small-text' }, `Lần chụp gần nhất: ${st.lastDailyRun || 'chưa có'} · Dữ liệu nằm tại ${S.home}`),
    h('h3', { text: 'Dùng chung giữa các dự án' }),
    h('p', { class: 'muted small-text', text: 'Ghi chú chung (thông tin kênh, thương hiệu, phong cách…) được đưa vào ngữ cảnh của mọi dự án. Muốn một dự án đọc thông tin của dự án khác, mở dự án đó, bấm Sửa và chọn ở mục "Liên kết với dự án".' }),
    h('button', { class: 'small', onclick: () => R.openShared() }, 'Sửa ghi chú chung'),
  ], [
    h('button', { onclick: () => R.openHome() }, 'Mở thư mục dữ liệu'),
    h('button', { onclick: () => safe(() => R.runDailyNow(), 'Đã chụp lại tất cả dự án').then(refresh) }, 'Chụp ngay'),
    h('button', { title: 'Dựng tóm tắt từ lịch sử Claude Code/Codex cho mọi dự án ngay bây giờ', onclick: () => safe(() => R.autoSaveNow(), 'Đã lưu').then(refresh) }, 'Lưu ngay'),
    h('button', { class: 'primary', onclick: async () => {
      const r = await safe(() => R.updateSettings({ dailyTime: time.value, usageThreshold: Number(thr.value), keepSnapshots: Number(keep.value), openAtLogin: login.checked, autoPaste: autoPaste.checked, autoCliHandoff: autoCli.checked, resumeMode: resumeMode.value }), 'Đã lưu cài đặt');
      if (r) closeModal();
    } }, 'Lưu'),
  ]);
}

$('#btn-new-project').addEventListener('click', () => projectDialog());
$('#btn-import')?.addEventListener('click', () => importDialog());
$('#btn-new-account').addEventListener('click', () => accountDialog());
$('#btn-settings').addEventListener('click', () => settingsDialog());

refresh();
setInterval(() => {
  if (!modal.open) refresh();
}, 30000);

// Đang có Điều phối viên/việc con chạy: làm mới nhanh hơn để thấy trả lời.
setInterval(() => {
  const r = S?.running || {};
  if ((r.chats || r.jobs || S?.projects?.some((p) => p.openJobs)) && !modal.open) refresh();
}, 3000);
