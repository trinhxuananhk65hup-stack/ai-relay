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

function renderSidebarTasks() {
  const list = S.activities || [];
  const activeCount = list.filter((x) => x.status === 'running' || x.status === 'waiting').length;
  const hasFinished = list.some((x) => x.status === 'done' || x.status === 'error');
  const KIND_ICON = { import: '📥', move: '🔀', handoff: '📝', clone: '📋', backup: '☁︎' };
  const STATE_ICON = { running: '🔵', waiting: '🟠', done: '✅', error: '❌' };
  const STATE_TEXT = { running: 'Đang chạy', waiting: 'Đang chờ', done: 'Xong', error: 'Cần xem' };

  const onClickTask = (t) => {
    const p = t.projectId ? S.projects.find((x) => x.id === t.projectId) : null;
    if (t.kind === 'move' && p?.pendingHandoff) {
      moveWatch = p.id;
      renderMove(p.id);
      return;
    }
    if (t.kind === 'import' && (t.status === 'waiting' || t.status === 'error')) {
      importDialog(t.projectId || null, t.sourceApp || null);
      return;
    }
    if (p) go({ name: 'project', id: p.id, tab: 'overview' });
  };

  return [
    h('div', { class: 'nav-group nav-group-row' },
      h('span', { text: 'Tác vụ' }),
      activeCount
        ? h('span', { class: 'task-live-pill', text: `${activeCount} đang chạy` })
        : hasFinished
          ? h('button', { class: 'link tiny-link', onclick: () => R.clearDoneActivities() }, 'Xoá xong')
          : null),
    list.length === 0
      ? h('div', { class: 'sidebar-task-empty', text: 'Không có tác vụ nào đang chạy' })
      : h('div', { class: 'sidebar-tasks' }, list.slice(0, 6).map((t) =>
        h('div', {
          class: `sidebar-task st-${t.status}`,
          title: `${t.title}\n${t.detail || ''}`,
          onclick: () => onClickTask(t),
        },
        h('div', { class: 'st-top' },
          h('span', { class: 'st-title', text: `${STATE_ICON[t.status] || '•'} ${KIND_ICON[t.kind] || ''} ${t.title}` }),
          h('button', {
            class: 'st-dismiss',
            title: 'Ẩn tác vụ này',
            onclick: (e) => { e.stopPropagation(); R.dismissActivity(t.id); },
          }, '✕')),
        t.detail ? h('div', { class: 'st-detail', text: t.detail }) : null,
        h('div', { class: 'st-meta' },
          h('span', { class: `st-badge st-b-${t.status}`, text: STATE_TEXT[t.status] || t.status }),
          h('span', { text: ago(t.updatedAt) }))))),
  ];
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
    item('☁︎ Sao lưu', view.name === 'backup', () => go({ name: 'backup' }),
      S.backup?.failed ? h('span', { class: 'count warn-text', text: '⚠️' }) : S.backup?.lastBackupAt ? h('span', { class: 'count', text: ago(S.backup.lastBackupAt) }) : null),
    item('🔐 Quyền', view.name === 'perms', () => go({ name: 'perms' })),
    ...groups.map(([s, ps]) => [
      h('div', { class: 'nav-group', text: label[s] }),
      ps.map((p) => item(
        h('span', { class: 'nav-name', title: p.state?.reason || '' }, s === 'idle' ? '' : `${STATUS_ICON[s]} `, p.name),
        view.name === 'project' && view.id === p.id,
        () => go({ name: 'project', id: p.id, tab: view.id === p.id ? view.tab : 'overview' }),
        p.tasks?.total ? h('span', { class: 'count', text: `${p.tasks.percent}%` }) : null)),
    ]),
    ...renderSidebarTasks(),
    h('footer', { class: 'sidebar-credit' },
      h('div', { class: 'credit-brand', text: 'NuaXospt™ © Trịnh Xuân Anh' }),
      h('div', { text: 'ĐT: 0838801992' }),
      h('div', { text: 'trinhxuananhk65hup@gmail.com' })),
  );
}

// ---------- Trang chủ: lưới dự án + tìm kiếm nhanh ----------
let homeFilter = { category: 'all', q: '' };
function homeView() {
  if (!S.projects.length) {
    return h('div', { class: 'empty' },
      h('h2', { text: 'Chào mừng đến với NuaXospt™' }),
      h('ol', {},
        h('li', {}, 'Bấm ', h('b', { text: '+ Dự án' }), ' để tạo mới, hoặc bấm ', h('b', { text: '📥 Nhập từ AI' }), ' nếu bạn đang làm dở trên một app AI khác.'),
        h('li', {}, 'Vào ', h('b', { text: '🤖 Kho AI' }), ' thêm các tài khoản AI & API key bạn đang dùng và cài cầu nối 1 chạm.'),
        h('li', {}, 'Khi cần đổi sang AI khác làm tiếp, chọn ', h('b', { text: 'Chuyển sang AI…' }), ' ngay trong trang Dự án.')));
  }
  const chips = (key, opts) => h('div', { class: 'chips' }, [['all', 'Tất cả'], ...opts].map(([v, t]) =>
    h('button', { class: 'small' + (homeFilter[key] === v ? ' active' : ''), onclick: () => { homeFilter[key] = v; render(true); } }, t)));
  const q = homeFilter.q.trim().toLowerCase();
  const searchInp = S.projects.length > 3 ? h('input', {
    type: 'search',
    class: 'api-search',
    value: homeFilter.q,
    placeholder: 'Tìm nhanh dự án…',
    oninput: (e) => {
      homeFilter.q = e.target.value;
      render(true);
      const box = $('#view .api-search');
      if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
    },
  }) : null;
  const list = S.projects
    .filter((p) => (homeFilter.category === 'all' || p.category === homeFilter.category) && (!q || `${p.name} ${p.goal || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => STATUS_ORDER.indexOf(stateOf(a)) - STATUS_ORDER.indexOf(stateOf(b)) || byRecent(a, b));
  return h('div', { class: 'home' },
    h('div', { class: 'filters', style: 'justify-content:space-between;align-items:center' },
      chips('category', Object.entries(S.categories || {})),
      searchInp),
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

// ---------- Kho AI: lưới gọn theo loại AI (bình đẳng mọi AI, không khung kéo-thả trống rỗng) ----------
function mcpSnippetDialog() {
  openModal('📋 Cấu hình cầu nối MCP chuẩn (cho mọi app AI)', [
    h('p', { class: 'muted small-text', text: 'Bất kỳ app AI nào hỗ trợ giao thức MCP (Claude, Antigravity, Cursor, Windsurf, VS Code, Zed, Cherry Studio, LM Studio…) đều dùng được đoạn cấu hình chuẩn này. Dán vào phần MCP Servers của app đó rồi mở lại app:' }),
    copyBox(S.mcpSnippet || ''),
    h('p', { class: 'muted small-text', text: 'Mẹo: nếu app lưu cấu hình ở một file JSON trên máy, hãy vào "+ Thêm app AI" điền đường dẫn file đó để NuaXospt tự cài chỉ bằng 1 bấm.' }),
  ], [h('button', { class: 'primary', onclick: closeModal }, 'Đóng')]);
}

function aiView() {
  if (!S.accounts.length) {
    return h('div', { class: 'panel' },
      h('p', { class: 'muted', text: 'Chưa có tài khoản AI nào. Bấm "+ Tài khoản AI" để thêm các tài khoản bạn đang dùng (Claude, Antigravity, ChatGPT, Gemini, Windsurf, hoặc bất kỳ AI nào khác).' }));
  }
  const groups = new Map();
  for (const a of S.accounts) {
    if (!groups.has(a.kind)) groups.set(a.kind, []);
    groups.get(a.kind).push(a);
  }
  const cards = [...groups].map(([kind, accounts]) => {
    const ap = S.kinds[kind];
    const integ = S.integrations[kind];
    const bridgeEl = integ
      ? (integ.installed
        ? h('span', { class: 'badge ok', title: integ.file, text: '✓ Đã cài cầu nối' })
        : h('button', { class: 'small primary', onclick: async () => {
          const r = await safe(() => R.installBridge(kind));
          if (r) { toast(r.note || 'Đã cài cầu nối'); refresh(true); }
        } }, 'Cài cầu nối'))
      : h('button', { class: 'small', title: 'Khai báo file JSON cầu nối MCP hoặc sửa phím dán cho app này', onclick: () => appDialog(kind) }, '⚙️ Cầu nối / App');

    const rows = accounts.map((a) => {
      const state = a.tokenState || (a.nearLimit ? 'near' : 'ready');
      const ps = S.projects.filter((p) => p.ownerAccountId === a.id);
      const tokenSel = h('select', {
        class: `small-select tok-${state}`,
        title: 'Trạng thái lượt dùng / token của tài khoản này',
        onchange: async (e) => {
          const st = e.target.value;
          await safe(() => R.setAccountTokenState({ id: a.id, state: st }),
            st === 'ready' ? `${a.name}: Sẵn sàng` : st === 'near' ? `${a.name}: Gần hết 95% (AI sẽ tự ghi bàn giao ngắn)` : `${a.name}: Đã đánh dấu Hết token`);
          refresh(true);
        },
      },
      h('option', { value: 'ready', selected: state === 'ready' }, '🟢 Sẵn sàng'),
      h('option', { value: 'near', selected: state === 'near' }, '🟠 Gần hết 95%'),
      h('option', { value: 'exhausted', selected: state === 'exhausted' }, '🔴 Hết token'));

      return h('div', { class: 'ai-acc-row' },
        h('div', { class: 'ai-acc-top' },
          h('div', { class: 'col-name', title: [a.name, a.note].filter(Boolean).join('\n') },
            h('div', { class: 'acct-email', text: a.email || a.name }),
            a.aiName && a.aiName !== kindLabel(a.kind) ? h('div', { class: 'col-email', text: a.aiName }) : null),
          h('div', { class: 'row', style: 'flex-wrap:nowrap' },
            tokenSel,
            a.app ? h('button', { class: 'small', title: `Mở ${a.app}`, onclick: () => R.openAiApp(a.id) }, 'Mở') : null,
            h('button', { class: 'small', title: 'Sửa tài khoản', onclick: () => accountDialog(a) }, '✎'))),
        ps.length ? h('div', { class: 'chips', style: 'margin-top:4px' }, ps.map((p) =>
          h('button', { class: 'small', title: `Mở dự án "${p.name}"`, onclick: () => go({ name: 'project', id: p.id, tab: 'overview' }) }, `📁 ${p.name}`))) : null);
    });

    return h('section', { class: 'panel ai-group' },
      h('div', { class: 'ms-head' },
        h('h3', { text: ap?.label || kindLabel(kind) }),
        h('span', { class: 'badge', text: `${accounts.length} tài khoản` }),
        h('div', { class: 'row' }, bridgeEl)),
      h('div', { class: 'ai-acc-list' }, rows));
  });

  return h('div', { class: 'ai-grid' }, cards);
}

// ---------- Trang một dự án (5 tab gọn gàng cho mô hình Trung tâm chỉ huy) ----------
const TABS = [
  ['overview', '📋 Tổng quan'],
  ['tasks', '✓ Công việc'],
  ['files', '📁 Thư mục dự án'],
  ['links', '🔗 Nối & Rule'],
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
      k === 'links' && ((p.links?.length || 0) + (p.rules?.length || 0) + (p.skills?.length || 0)) ? h('span', { class: 'tab-count', text: String((p.links?.length || 0) + (p.rules?.length || 0) + (p.skills?.length || 0)) }) : null))),
    body));
  if (tab === 'overview') overviewTab(body, p);
  else if (tab === 'tasks') tasksTab(body, p);
  else if (tab === 'files') filesTab(body, p);
  else if (tab === 'links') linksAndRulesTab(body, p);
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
    p.workdirSync?.enabled ? h('div', { class: 'row small-text', style: 'margin:6px 0' },
      h('span', { class: 'badge ok', title: p.workdirSync.overview || '', text: p.workdirSync.exists ? `✓ Đã lưu .nuaxospt/TIEN-DO.md (${ago(p.workdirSync.syncedAt)})` : '⏳ Sẵn sàng tạo .nuaxospt/TIEN-DO.md' }),
      h('button', { class: 'small', title: 'Đồng bộ 2 chiều ngay (hút cập nhật mới từ thư mục & ghi lại TIEN-DO.md)', onclick: async () => {
        const r = await safe(() => R.syncProjectFolder(p.id));
        if (r) {
          toast(r.pulled?.length ? `Đã hút cập nhật (${r.pulled.join(', ')}) từ thư mục dự án` : 'Đã đồng bộ .nuaxospt/TIEN-DO.md trong thư mục');
          refresh(true);
        }
      } }, '↻ Đồng bộ'),
      h('button', { class: 'small', title: 'Mở file .nuaxospt/TIEN-DO.md trong thư mục dự án', onclick: () => safe(() => R.openWorkdirProgress(p.id)) }, '📄 Xem TIEN-DO.md')) : null,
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
      h('button', { class: 'small', title: 'Kéo ảnh, kịch bản, mã nguồn hoặc gói .zip tải từ bản online ghép thẳng vào thư mục dự án', onclick: () => onlineFilesOnlyDialog(p) }, '📦 Gom file / .zip từ AI online'),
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
  const email = h('input', { type: 'text', value: a ? a.email || '' : '', placeholder: 'Nhập email đăng nhập…', list: 'nx-emails' });
  const aiName = h('input', { type: 'text', value: a?.aiName || '', placeholder: 'Nhập tên gợi nhớ…', list: 'nx-ai-names' });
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
  const note = h('input', { type: 'text', value: a?.note || '', placeholder: 'Nhập ghi chú (nếu có)…' });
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
      if (!confirm(`Xoá tài khoản "${a.name}"? Các dự án đang gắn với tài khoản này sẽ chuyển sang trạng thái chưa gán AI.`)) return;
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
    h('label', {}, 'Tên con AI ', h('span', { class: 'hint', text: '(tự đặt để phân biệt)' })), aiName,
    h('label', {}, 'Cách NuaXospt kết nối ', h('span', { class: 'hint', text: '(tự chọn theo tên con AI, có thể đổi)' })), kind,
    appHint,
    lists,
    h('label', {}, 'Ghi chú ', h('span', { class: 'hint', text: '(không bắt buộc)' })), note,
  ], foot);
  syncAppRow();
  (a ? aiName : email).focus();
}

/** Sửa hồ sơ một app AI (hoặc thêm app mới khi id = null). Mọi AI đều bình đẳng, đều khai báo được cầu nối MCP. */
function appDialog(id, { defaultBridge = 'none', returnToSettings = false } = {}) {
  const ap = id ? S.kinds[id] : { label: '', appName: '', url: '', newChatKey: '', sendKey: 'enter', openDelay: 1.5, aliases: [], limitHint: '', bridge: defaultBridge, mcpConfigPath: '', mcpKey: 'mcpServers' };
  const f = (v, ph, type = 'text') => h('input', { type, value: v ?? '', placeholder: ph });
  const label = f(ap.label, 'Ví dụ: Windsurf, Kimi, Cherry Studio, Zed…');
  const bridgeSel = h('select', {},
    h('option', { value: 'mcp', selected: ap.bridge === 'mcp' || ap.bridge === 'cli' }, '🔌 Có cầu nối MCP (AI tự đọc/ghi bộ nhớ dự án)'),
    h('option', { value: 'none', selected: ap.bridge === 'none' }, '📋 Không có cầu nối (mở app, tự dán và gửi)'));
  const mcpPath = f(ap.mcpConfigPath || '', 'Ví dụ: ~/.codeium/windsurf/mcp_config.json (để trống nếu dán cấu hình trong giao diện app)');
  const mcpKey = f(ap.mcpKey || 'mcpServers', 'mcpServers (hoặc servers / context_servers)');
  const appName = f(ap.appName, 'Đúng tên trong thư mục Applications, ví dụ "Windsurf". Để trống nếu chỉ dùng web');
  const url = f(ap.url, 'https://… (mở khi không có app trên Mac)');
  const newChat = f(ap.newChatKey, 'Ví dụ: cmd+n, cmd+shift+o. Để trống nếu không có');
  newChat.setAttribute('list', 'nx-keys');
  const focusK = f(ap.focusKey, 'Không bắt buộc. Phím đưa con trỏ vào ô chat trước khi dán, ví dụ escape');
  focusK.setAttribute('list', 'nx-keys');
  const send = h('select', {}, [['enter', 'Enter'], ['cmd+enter', 'Cmd + Enter'], ['ctrl+enter', 'Ctrl + Enter']].map(([v, t]) => h('option', { value: v, selected: ap.sendKey === v }, t)));
  const delay = f(String(ap.openDelay ?? 1.5), '', 'number');
  delay.setAttribute('step', '0.5');
  const aliases = f((ap.aliases || []).join(', '), 'Ví dụ: windsurf, codeium');
  const hint = f(ap.limitHint, 'Ví dụ: app báo "đã đạt giới hạn"');
  const doneNav = () => (returnToSettings ? settingsDialog() : closeModal());
  const foot = [h('button', { onclick: doneNav }, returnToSettings ? 'Quay lại' : 'Huỷ')];
  if (id && ap.edited) {
    foot.push(h('button', { onclick: async () => {
      if (!ap.builtin && !confirm(`Xoá app "${ap.label}"?`)) return;
      if (await safe(() => R.resetApp(id), ap.builtin ? 'Đã khôi phục mặc định' : 'Đã xoá app')) {
        await refresh();
        doneNav();
      }
    } }, ap.builtin ? 'Khôi phục mặc định' : 'Xoá app'));
  }
  if (id && (ap.appName || ap.url) && ap.bridge !== 'cli') {
    foot.push(h('button', { title: 'Mở app và dán thử một dòng, không gửi', onclick: () => safe(() => R.testPaste(id)).then((r) => r && toast(r.ok ? `Đã dán thử vào ${ap.label} (không gửi)` : `Chưa được: ${r.error || ''}`, !r.ok)) }, 'Dán thử'));
  }
  foot.push(h('button', { class: 'primary', onclick: async () => {
    const data = {
      label: label.value, bridge: bridgeSel.value, mcpConfigPath: mcpPath.value.trim(), mcpKey: mcpKey.value.trim() || 'mcpServers',
      appName: appName.value, url: url.value, newChatKey: newChat.value, focusKey: focusK.value, sendKey: send.value,
      openDelay: Number(delay.value), aliases: aliases.value, limitHint: hint.value,
    };
    if (await safe(() => R.saveApp({ id, data }), 'Đã lưu thông tin app AI')) {
      await refresh();
      doneNav();
    }
  } }, 'Lưu'));
  openModal(id ? `App AI: ${ap.label}` : 'Thêm app AI mới', [
    h('p', { class: 'muted small-text', text: 'Mọi app AI đều bình đẳng: nếu app hỗ trợ giao thức MCP, điền đường dẫn file JSON cấu hình MCP để NuaXospt cài cầu nối chỉ bằng 1 bấm; nếu không, NuaXospt sẽ mở app và dán ngữ cảnh tự động.' }),
    h('label', {}, 'Tên hiển thị'), label,
    h('label', {}, 'Kiểu kết nối'), bridgeSel,
    h('label', {}, 'Đường dẫn file cấu hình MCP (JSON) ', h('span', { class: 'hint', text: '(hỗ trợ ~/… — dùng cho mọi app có MCP)' })), mcpPath,
    h('label', {}, 'Tên mục chứa MCP trong file JSON ', h('span', { class: 'hint', text: '(mặc định: mcpServers; VS Code dùng servers; Zed dùng context_servers)' })), mcpKey,
    h('label', {}, 'Tên app trên Mac'), appName,
    h('label', {}, 'Địa chỉ web'), url,
    h('label', {}, 'Phím mở chat mới ', h('span', { class: 'hint', text: '(dùng khi bật "Tự mở chat mới" trong Cài đặt)' })), newChat,
    h('datalist', { id: 'nx-keys' }, ['cmd+n', 'cmd+shift+o', 'cmd+k', 'cmd+l', 'cmd+shift+n', 'cmd+t', 'escape', 'shift+escape'].map((k) => h('option', { value: k }))),
    h('label', {}, 'Phím đưa con trỏ vào ô chat ', h('span', { class: 'hint', text: '(thường để trống: NuaXospt tự tìm ô chat)' })), focusK,
    h('label', {}, 'Phím gửi tin nhắn'), send,
    h('label', {}, 'Chờ app mở (giây)'), delay,
    h('label', {}, 'Từ khoá nhận ra app'), aliases,
    h('label', {}, 'Dấu hiệu sắp hết lượt'), hint,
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
  const owner = h('select', {}, h('option', { value: '' }, '(chưa gán)'),
    S.accounts.map((a) => h('option', { value: a.id, selected: p ? p.ownerAccountId === a.id : false }, a.name)));
  openModal(p ? 'Sửa dự án' : 'Dự án mới', [
    h('label', {}, 'Tên dự án'), name,
    h('label', {}, 'Mục tiêu'), goal,
    p ? null : [h('label', {}, 'Mẫu quy trình ', h('span', { class: 'hint', text: '(tạo sẵn các mốc và công việc, sửa lại được)' })), template],
    h('div', { class: 'two-col' },
      h('div', {}, h('label', {}, 'Loại dự án'), category),
      h('div', {}, h('label', {}, 'Hạn chót ', h('span', { class: 'hint', text: '(không bắt buộc)' })), deadline)),
    h('label', {}, 'Thư mục chính trên máy ', h('span', { class: 'hint', text: '(thêm thư mục phụ ở tab "📁 Thư mục & tài nguyên")' })),
    h('div', { class: 'inline' }, workdir, h('button', { onclick: async () => {
      const d = await safe(() => R.pickFolder());
      if (d) workdir.value = d;
    } }, 'Chọn…')),
    p ? null : [h('label', {}, 'Tài khoản đang làm'), owner],
  ], [
    p ? h('button', { class: 'danger', onclick: () => deleteProjectConfirm(p) }, 'Xoá dự án') : null,
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const data = { name: name.value, goal: goal.value, workdir: workdir.value.trim() || null, category: category.value, deadline: deadline.value || null };
      const r = await safe(() => (p ? R.updateProject({ id: p.id, patch: data }) : R.createProject({ ...data, ownerAccountId: owner.value || null, template: template.value })), p ? 'Đã lưu' : 'Đã tạo dự án');
      if (!r) return;
      if (!p) view = { name: 'project', id: r.id, tab: 'overview' };
      closeModal();
    } }, p ? 'Lưu' : 'Tạo dự án'),
  ]);
  name.focus();
}

const METHOD_TEXT = {
  cli: (r) => (r.ok ? `✓ ${r.tool === 'codex' ? 'Codex' : 'Claude Code'} đã tự ghi bàn giao.` : `Chưa tự ghi được: ${r.error || ''}. Đã lưu bản tóm tắt từ lịch sử trên máy thay thế.`),
  desktop: () => 'Đã gửi lời nhắn vào app AI. Đang chờ AI ghi bàn giao qua cầu nối…',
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
    const appLabel = owner ? kindLabel(owner.kind) : 'App AI';
    fill(extra, promptBox);
    const ok = await waitForHandoff(p.id, r.since);
    status.textContent = ok
      ? `✓ ${appLabel} đã ghi bàn giao.`
      : `Chưa thấy ${appLabel} ghi bàn giao sau 2 phút. Hãy mở đúng cuộc trò chuyện của dự án trong ${appLabel}, dán (Cmd+V) và gửi.`;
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

  const toLabel = to ? (to.app || kindLabel(to.kind)) : 'app AI';
  const s3 = h('div', { class: 'step' }, h('h3', { text: 'Hoàn tất và làm tiếp' }),
    h('p', { text: hasBridge(to)
      ? (canPasteTo(to) && S.settings.autoPaste && S.settings.accessibility
        ? (S.settings.resumeMode === 'newchat'
          ? `Sau khi đăng nhập tài khoản mới, bấm Hoàn tất: NuaXospt tự mở chat mới trong ${toLabel} và gửi lời nhắn làm tiếp.`
          : `Bấm Hoàn tất. Sau đó trong ${toLabel}, mở sẵn cuộc trò chuyện muốn làm tiếp rồi bấm "Gửi vào ${toLabel}" trong NuaXospt.`)
        : 'Bấm Hoàn tất: lời nhắn tiếp tục được sao chép. Dán vào cuộc trò chuyện mới, AI sẽ tự đọc bộ nhớ dự án.')
      : 'Bấm Hoàn tất: toàn bộ ngữ cảnh được sao chép và thư mục file được mở. Dán vào cuộc trò chuyện mới.' }));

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
  const keep = h('input', { type: 'number', min: '1', max: '90', value: String(st.keepSnapshots) });
  const login = h('input', { type: 'checkbox', checked: st.openAtLogin });
  const autoPaste = h('input', { type: 'checkbox', checked: st.autoPaste });
  const resumeMode = h('select', {},
    h('option', { value: 'ask', text: 'Để tôi tự mở đúng chỗ trên app AI rồi bấm Gửi (khuyên dùng)' }),
    h('option', { value: 'newchat', text: 'Tự bấm phím mở chat mới rồi gửi ngay' }));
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
  const allAppsList = Object.values(S.kinds).filter((k) => k.id !== 'other');
  openModal('⚙︎ Cài đặt', [
    h('h3', { text: '1. Cầu nối MCP (bình đẳng cho mọi AI)' }),
    h('p', { class: 'muted small-text', text: 'Giúp app AI tự đọc/ghi dự án trong NuaXospt. Cài 1 chạm bên dưới, khai báo file JSON cho AI mới, hoặc sao chép đoạn cấu hình MCP chuẩn:' }),
    bridges,
    h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { class: 'small', onclick: () => appDialog(null, { defaultBridge: 'mcp', returnToSettings: true }) }, '+ Thêm cầu nối cho AI khác'),
      h('button', { class: 'small', onclick: () => mcpSnippetDialog() }, '📋 Sao chép cấu hình MCP chuẩn (JSON)')),

    h('details', { style: 'margin-top:12px' },
      h('summary', {}, h('b', { text: `2. Danh mục ứng dụng AI & phím tắt (${allAppsList.length} công cụ)` })),
      h('p', { class: 'muted small-text', text: 'Cấu hình cách mở app/web, đường dẫn MCP hoặc phím tắt dán tự động cho từng công cụ AI:' }),
      h('div', { class: 'links apps-list' }, allAppsList.map((k) => h('div', { class: 'bridge-row' },
        h('div', {}, h('b', { text: k.label }), k.edited ? h('span', { class: 'badge', text: k.builtin ? 'đã sửa' : 'tự thêm' }) : null,
          h('div', { class: 'muted small-text', text: [k.appName ? `App: ${k.appName}` : k.url ? `Web: ${k.url}` : 'Chưa có app/web', k.bridge === 'none' ? 'tự dán' : 'có cầu nối MCP', k.newChatKey ? `chat mới: ${k.newChatKey}` : ''].filter(Boolean).join(' · ') })),
        h('button', { class: 'small', onclick: () => appDialog(k.id, { returnToSettings: true }) }, 'Sửa')))),
      h('button', { class: 'small', style: 'margin-top:6px', onclick: () => appDialog(null, { returnToSettings: true }) }, '+ Thêm app AI')),

    h('h3', { text: '3. Tự động gửi & Bàn giao' }),
    h('label', { class: 'inline check' }, autoPaste, ' Tự mở app AI, dán và gửi lời nhắn tự động'),
    h('p', { class: 'muted small-text' }, `Quyền Trợ năng: ${st.accessibility ? '✓ đã cấp' : 'chưa cấp'}. `,
      h('button', { class: 'link', onclick: () => { closeModal(); go({ name: 'perms' }); } }, 'Quản lý ở trang 🔐 Quyền')),
    h('label', {}, 'Khi chuyển sang app AI mới, gửi lời nhắn vào đâu?'), resumeMode,

    h('h3', { text: '4. Chụp dự phòng hằng ngày & Ghi chú chung' }),
    h('div', { class: 'two-col' },
      h('div', {}, h('label', {}, 'Giờ tự chụp hằng ngày (0 token)'), time),
      h('div', {}, h('label', {}, 'Số bản chụp giữ lại'), keep)),
    h('label', { class: 'inline check', style: 'margin-top:6px' }, login, ' Khởi động NuaXospt cùng macOS'),
    h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { class: 'small', onclick: () => R.openShared() }, '📝 Sửa ghi chú chung cho mọi dự án'),
      h('button', { class: 'small', onclick: () => R.openHome() }, '📂 Mở thư mục dữ liệu NuaXospt')),
    h('p', { class: 'muted small-text' }, `Lần chụp gần nhất: ${st.lastDailyRun || 'chưa có'} · Thư mục dữ liệu: ${S.home}`),

    h('h3', { text: 'Thương hiệu & Bản quyền' }),
    h('p', { class: 'muted small-text', text: 'NuaXospt™ — Thương hiệu và bản quyền phần mềm thuộc về Trịnh Xuân Anh · ĐT: 0838801992 · Email: trinhxuananhk65hup@gmail.com' }),
  ], [
    h('button', { onclick: () => safe(() => R.runDailyNow(), 'Đã chụp lại tất cả dự án').then(refresh) }, 'Chụp ngay'),
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const r = await safe(() => R.updateSettings({
        dailyTime: time.value,
        usageThreshold: st.usageThreshold,
        keepSnapshots: Number(keep.value),
        openAtLogin: login.checked,
        autoPaste: autoPaste.checked,
        autoCliHandoff: st.autoCliHandoff,
        resumeMode: resumeMode.value,
      }), 'Đã lưu cài đặt');
      if (r) closeModal();
    } }, 'Lưu cài đặt'),
  ]);
}

$('#btn-new-project').addEventListener('click', () => projectDialog());
$('#btn-import')?.addEventListener('click', () => importDialog());
$('#btn-settings').addEventListener('click', () => settingsDialog());

refresh();
setInterval(() => {
  if (!modal.open) refresh();
}, 30000);
