/* NuaXospt v0.5: Chat với Điều phối viên, việc con, tài nguyên, lịch sử, Kho công cụ, Sao lưu, Quyền.
   Nạp TRƯỚC renderer.js; các hàm dùng tiện ích (h, fill, S, R, safe, toast, go…) của renderer.js khi chạy. */
'use strict';

const CAP_ICON = { orchestrate: '🧠', code: '💻', write: '✍️', image: '🖼️', video: '🎬', voice: '🎙️', research: '🔎' };
const JOB_LABEL = { queued: 'Chờ chạy', approval: 'Chờ bạn duyệt', running: 'Đang làm', waiting_result: 'Chờ nộp kết quả', done: 'Xong', failed: 'Lỗi', cancelled: 'Đã huỷ' };
const JOB_CLASS = { queued: 'working', approval: 'waiting', running: 'working', waiting_result: 'waiting', done: 'done', failed: 'failed', cancelled: 'idle' };
const MODE_LABEL = { cli: 'CLI chạy nền', api: 'API key', paste: 'Dán vào app' };
let TOOLS_CACHE = { at: 0, list: [], meta: null };

async function loadTools(force = false) {
  if (!force && Date.now() - TOOLS_CACHE.at < 5000 && TOOLS_CACHE.meta) return TOOLS_CACHE;
  const [list, meta] = await Promise.all([R.listTools(), R.toolMeta()]);
  TOOLS_CACHE = { at: Date.now(), list, meta };
  return TOOLS_CACHE;
}

function jobChip(j) {
  return h('span', { class: `status s-${JOB_CLASS[j.status] || 'idle'}`, text: JOB_LABEL[j.status] || j.status });
}

// Không để trình duyệt mở file khi lỡ thả ra ngoài ô nhận.
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

// ---------- 💬 Chat ----------
async function chatTab(body, p) {
  const [{ messages, busy }, T] = await Promise.all([R.readChat(p.id), loadTools()]);
  if (!$('#view').contains(body)) return;
  const orchTools = T.list.filter((t) => t.capabilities.includes('orchestrate'));
  const usable = orchTools.filter((t) => t.modes.cli);
  const cur = p.orchestrator?.toolId && usable.find((t) => t.id === p.orchestrator.toolId) ? p.orchestrator.toolId : usable[0]?.id || '';
  const sel = h('select', { class: 'small-select', onchange: (e) => safe(() => R.setOrchestrator({ id: p.id, toolId: e.target.value, model: model.value }), 'Đã đổi Điều phối viên').then(() => refresh(true)) },
    orchTools.map((t) => h('option', { value: t.id, selected: t.id === cur, disabled: !t.modes.cli }, `${t.label}${!t.modes.cli ? ' (chưa cài)' : t.status.state === 'exhausted' ? ' (hết token)' : ''}`)));
  const model = h('input', { type: 'text', class: 'model-input', value: p.orchestrator?.model || '', placeholder: 'Model (để trống = mặc định)' });
  model.addEventListener('change', () => safe(() => R.setOrchestrator({ id: p.id, toolId: sel.value, model: model.value }), 'Đã lưu model'));
  const auto = h('input', { type: 'checkbox', checked: p.autoContinue !== false, onchange: (e) => safe(() => R.setAutoContinue({ id: p.id, on: e.target.checked })) });

  const list = h('div', { class: 'chat-list' });
  if (!messages.length) {
    list.append(h('div', { class: 'chat-empty' },
      h('h3', { text: 'Chat với Điều phối viên của dự án' }),
      h('p', { class: 'muted small-text', text: 'Bạn chỉ cần nói muốn làm gì. Điều phối viên đọc dự án, tự làm phần code/viết trong thư mục dự án, và giao việc con cho công cụ khác (ví dụ ChatGPT vẽ ảnh) rồi dùng kết quả để làm tiếp.' }),
      h('div', { class: 'chips' }, ['Tóm tắt hiện trạng dự án và đề xuất bước tiếp theo', 'Lập danh sách công việc cho dự án này', 'Làm thumbnail cho video, dùng ChatGPT vẽ ảnh nền'].map((t) =>
        h('button', { class: 'small', onclick: () => { input.value = t; input.focus(); } }, t)))));
  }
  for (const m of messages) list.append(chatBubble(p, m));
  if (busy) list.append(h('div', { class: 'bubble assistant typing' }, h('span', { class: 'dots', text: 'Điều phối viên đang làm' })));

  const sw = p.switchSuggestion;
  const switchBox = sw ? h('div', { class: 'banner' },
    h('b', { text: `${sw.fromLabel} hết token.` }),
    sw.to ? ` Đề xuất chuyển Điều phối viên sang ${sw.toLabel}.` : ' Chưa có công cụ điều phối khác dùng được.',
    h('div', { class: 'row' },
      sw.to ? h('button', { class: 'small primary', onclick: () => safe(() => R.acceptSwitch({ id: p.id }), `Đang chuyển sang ${sw.toLabel}`).then(() => refresh(true)) }, `Chuyển sang ${sw.toLabel}`) : null,
      h('button', { class: 'small', onclick: () => safe(() => R.dismissSwitch(p.id)).then(() => refresh(true)) }, 'Bỏ qua'))) : null;

  const input = h('textarea', { class: 'chat-input', placeholder: busy ? 'Điều phối viên đang trả lời…' : 'Nhắn cho Điều phối viên… (Enter để gửi, Shift+Enter xuống dòng)' });
  const send = async () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    input.blur();
    if (await safe(() => R.sendChat({ id: p.id, text }))) refresh(true);
    else input.value = text;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  fill(body, h('div', { class: 'chat' },
    h('div', { class: 'chat-head' },
      h('span', { class: 'muted small-text', text: 'Điều phối viên:' }), sel, model,
      h('label', { class: 'inline check small-text', title: 'Khi việc con xong, tự báo kết quả để Điều phối viên làm tiếp' }, auto, ' Tự làm tiếp khi việc con xong'),
      !usable.length ? h('span', { class: 'badge warn', text: 'Chưa có công cụ CLI điều phối — xem Kho công cụ' }) : null),
    switchBox,
    list,
    h('div', { class: 'chat-compose' }, input, h('button', { class: 'primary', disabled: busy, onclick: send }, 'Gửi'))));
  list.scrollTop = list.scrollHeight;
  if (!busy && !messages.length) input.focus();
}

function mdLite(text, p = null) {
  // Hiển thị chữ an toàn: giữ xuống dòng, **đậm**, `mã`, khối ``` ```.
  const wrap = h('div', { class: 'md' });
  const parts = String(text || '').split(/```[a-z]*\n?/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      wrap.append(h('pre', { class: 'prompt', text: part.replace(/\n$/, '') }));
      return;
    }
    for (const line of part.split('\n')) {
      const el = h('div', { class: 'md-line' });
      const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/);
      for (const t of tokens) {
        const link = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        if (link) {
          const url = link[2];
          const file = url.startsWith('file://') ? decodeURIComponent(url.slice(7)) : null;
          el.append(h('button', { class: 'link', title: file || url, onclick: () => (file && p ? R.revealPath({ id: p.id, file }).catch(() => toast('File nằm ngoài dự án', true)) : /^https:\/\//.test(url) && window.open(url)) }, link[1]));
        } else if (/^\*\*[^*]+\*\*$/.test(t)) el.append(h('b', { text: t.slice(2, -2) }));
        else if (/^`[^`]+`$/.test(t)) el.append(h('code', { text: t.slice(1, -1) }));
        else if (t) el.append(document.createTextNode(t));
      }
      if (!line) el.append(h('br'));
      wrap.append(el);
    }
  });
  return wrap;
}

// Thay đổi file của một lượt AI (học từ khung xem diff của Conductor / Vibe Kanban) + hoàn tác (như /rewind).
function changesBox(p, cp, changes) {
  if (!changes?.length) return null;
  const ICON = { A: '🟢 thêm', M: '🟡 sửa', D: '🔴 xoá' };
  return h('details', { class: 'changes' },
    h('summary', { class: 'small-text', text: `📝 ${changes.length} file thay đổi` }),
    h('ul', { class: 'plain small-text' }, changes.slice(0, 200).map((c) => h('li', {},
      h('span', { class: 'muted', text: `${ICON[c.status] || c.status} ` }),
      h('button', { class: 'link', onclick: () => showDiff(p, cp, c) }, c.path)))),
    cp ? h('button', { class: 'small', onclick: () => revertTurn(p, cp, changes) }, '↩︎ Hoàn tác thay đổi của lượt này') : null);
}

async function showDiff(p, cp, c) {
  const d = await R.fileDiff({ id: p.id, cp, file: c.path }).catch(() => null);
  const pre = h('pre', { class: 'diff' });
  if (!d) pre.textContent = 'Thư mục này không phải kho git nên chỉ biết file đã đổi, không xem được nội dung thay đổi.';
  else for (const line of d.split('\n')) pre.append(h('div', { class: line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hunk' : '', text: line || ' ' }));
  openModal(`Thay đổi: ${c.path}`, [pre], [h('button', { class: 'primary', onclick: closeModal }, 'Đóng')]);
}

async function revertTurn(p, cp, changes) {
  const added = changes.filter((c) => c.status === 'A');
  const msg = `Hoàn tác về trước lượt này?\n• Khôi phục ${changes.length - added.length} file đã sửa/xoá\n${added.length ? `• Chuyển ${added.length} file mới tạo vào Thùng rác` : ''}\n(Chỉ với thư mục là kho git.)`;
  if (!confirm(msg)) return;
  const r = await safe(() => R.revertCheckpoint({ id: p.id, cp, trashAdded: true }));
  if (r) toast(`Đã khôi phục ${r.restored} file${r.trashed ? `, chuyển ${r.trashed} file mới vào Thùng rác` : ''}`);
}

function chatBubble(p, m) {
  const who = m.role === 'user' ? 'Bạn' : m.role === 'system' ? 'NuaXospt' : `Điều phối viên${m.tool ? ` · ${m.tool}` : ''}`;
  return h('div', { class: `bubble ${m.role}${m.error ? ' error' : ''}` },
    h('div', { class: 'bubble-head muted small-text', text: `${who} · ${new Date(m.at).toLocaleString('vi-VN')}` }),
    m.role === 'system' ? h('details', {}, h('summary', { class: 'small-text', text: String(m.text).split('\n')[0].slice(0, 120) }), mdLite(m.text, p)) : mdLite(m.text, p),
    m.jobs?.length ? h('div', { class: 'chips' }, m.jobs.map((j) => h('button', { class: 'small', onclick: () => go({ ...view, tab: 'jobs' }) }, `🔧 Việc #${j.n}: ${j.title} → ${j.tool || '?'}`))) : null,
    changesBox(p, m.checkpoint, m.changes),
    m.usage?.total_tokens ? h('div', { class: 'muted small-text', text: `${Number(m.usage.total_tokens).toLocaleString('vi-VN')} token` }) : null);
}

// ---------- Việc con ----------
async function jobsTab(body, p) {
  const [list, T] = await Promise.all([R.listJobs(p.id), loadTools()]);
  if (!$('#view').contains(body)) return;
  const prompt = h('textarea', { placeholder: 'Mô tả việc cần làm, ví dụ: Vẽ ảnh nền Tết đỏ vàng 16:9, có khoảng trống bên phải để ghép chữ…' });
  prompt.style.minHeight = '70px';
  const cap = h('select', { class: 'small-select' }, h('option', { value: '' }, 'Năng lực: tự chọn'), Object.entries(T.meta.capabilities).filter(([k]) => k !== 'orchestrate').map(([k, v]) => h('option', { value: k }, `${CAP_ICON[k]} ${v}`)));
  const tool = h('select', { class: 'small-select' }, h('option', { value: '' }, 'Công cụ: tự chọn theo năng lực'), T.list.filter((t) => t.available).map((t) => h('option', { value: t.id }, `${t.label} (${Object.keys(t.modes).filter((m) => t.modes[m]).map((m) => MODE_LABEL[m]).join(', ')})`)));
  const create = async () => {
    if (!prompt.value.trim()) return toast('Cần mô tả việc', true);
    const j = await safe(() => R.createJob({ id: p.id, prompt: prompt.value, capability: cap.value || null, toolId: tool.value || null }));
    if (j) {
      toast(j.status === 'failed' ? j.error : `Đã giao việc #${j.n} cho ${j.toolLabel}`, j.status === 'failed');
      prompt.value = '';
      refresh(true);
    }
  };
  fill(body,
    h('div', { class: 'panel' },
      h('h3', { text: 'Giao việc cho công cụ' }),
      h('p', { class: 'muted small-text', text: 'Thường Điều phối viên tự giao việc khi bạn chat. Bạn cũng có thể giao tay ở đây. Việc dán vào app (ChatGPT, Gemini…) sẽ mở app, dán và gửi; bạn bấm Tải xuống trong app, NuaXospt tự bắt file trong Downloads.' }),
      prompt, h('div', { class: 'row', style: 'margin-top:8px' }, cap, tool, h('button', { class: 'primary', onclick: create }, 'Giao việc'))),
    list.length ? list.map((j) => jobCard(p, j, T)) : h('p', { class: 'muted', text: 'Chưa có việc con nào.' }));
}

function jobCard(p, j, T) {
  const files = j.result?.files || [];
  const actions = [];
  if (j.status === 'approval') {
    const usable = T.list.filter((t) => t.available && (!j.capability || t.capabilities.includes(j.capability)));
    const pick = h('select', { class: 'small-select' }, usable.map((t) => h('option', { value: t.id, selected: t.id === (j.suggestTool?.id || j.toolId) }, `${t.label}${t.status.state === 'exhausted' ? ' (hết token)' : ''}`)));
    actions.push(pick, h('button', { class: 'small primary', onclick: () => safe(() => R.approveJob({ jobId: j.id, toolId: pick.value || null }), 'Đã duyệt, đang chạy').then(() => refresh(true)) }, 'Duyệt & chạy'));
  }
  if (['approval', 'queued', 'running', 'waiting_result'].includes(j.status)) actions.push(h('button', { class: 'small', onclick: () => confirm(`Huỷ việc #${j.n}?`) && safe(() => R.cancelJob(j.id), 'Đã huỷ').then(() => refresh(true)) }, 'Huỷ'));
  if (['failed', 'cancelled'].includes(j.status)) actions.push(h('button', { class: 'small', onclick: () => safe(() => R.retryJob(j.id), 'Đang chạy lại').then(() => refresh(true)) }, 'Chạy lại'));
  let drop = null;
  if (j.status === 'waiting_result') {
    const txt = h('textarea', { placeholder: 'Hoặc dán kết quả dạng chữ vào đây…' });
    txt.style.minHeight = '60px';
    drop = h('div', { class: 'dropzone' },
      h('p', { text: '⬇︎ Kéo ảnh/video/file kết quả vào đây — hoặc bấm Tải xuống trong app, NuaXospt tự bắt file mới trong Downloads.' }),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => safe(() => R.submitJobFiles({ jobId: j.id }), 'Đã nhận kết quả').then(() => refresh(true)) }, 'Chọn file…'),
        h('button', { class: 'small', onclick: () => safe(() => R.copyJobPrompt(j.id), 'Đã chép lời nhắn, dán vào app (Cmd+V)') }, 'Chép lại lời nhắn')),
      txt,
      h('button', { class: 'small primary', onclick: () => txt.value.trim() && safe(() => R.submitJobText({ jobId: j.id, text: txt.value }), 'Đã nhận kết quả').then(() => refresh(true)) }, 'Nộp chữ'));
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drop'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drop'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('drop');
      const paths = [...e.dataTransfer.files].map((f) => R.pathForFile(f)).filter(Boolean);
      if (paths.length) safe(() => R.submitJobFiles({ jobId: j.id, paths }), `Đã nhận ${paths.length} file`).then(() => refresh(true));
    });
  }
  const thumbs = h('div', { class: 'thumbs' });
  for (const f of files) {
    const t = h('button', { class: 'thumb', title: f, onclick: () => R.openPath({ id: p.id, file: f }) }, h('span', { class: 'small-text', text: f.split('/').pop() }));
    thumbs.append(t);
    if (/\.(png|jpe?g|gif|webp)$/i.test(f)) R.assetPreview({ id: p.id, file: f }).then((src) => src && t.prepend(h('img', { src }))).catch(() => {});
  }
  return h('section', { class: 'panel job' },
    h('div', { class: 'ms-head' },
      h('h3', { text: `#${j.n} ${j.title}` }), jobChip(j),
      h('span', { class: 'muted small-text', text: `${j.toolLabel || '?'} · ${MODE_LABEL[j.mode] || '-'} · ${j.requestedBy} · ${ago(j.createdAt)}` })),
    j.error ? h('p', { class: 'small-text state-reason', text: j.error }) : null,
    j.note && j.status === 'waiting_result' ? h('p', { class: 'small-text', text: j.note }) : null,
    h('details', {}, h('summary', { class: 'small-text', text: 'Lời nhắn đã giao' }), h('pre', { class: 'prompt', text: j.prompt })),
    j.result?.text ? h('details', { open: !files.length }, h('summary', { class: 'small-text', text: 'Kết quả' }), mdLite(j.result.text, p)) : null,
    files.length ? thumbs : null,
    changesBox(p, j.checkpoint, j.changes),
    drop,
    actions.length ? h('div', { class: 'row' }, actions) : null);
}

// ---------- Tài nguyên ----------
async function assetsTab(body, p) {
  const list = await safe(() => R.listAssets(p.id));
  if (!list || !$('#view').contains(body)) return;
  const grid = h('div', { class: 'asset-grid' });
  for (const a of list) {
    const card = h('div', { class: 'asset' },
      h('div', { class: 'asset-prev' }, h('span', { class: 'muted', text: a.name.split('.').pop().toUpperCase() })),
      h('div', { class: 'small-text asset-name', title: a.path, text: a.name }),
      h('div', { class: 'muted small-text', text: `${fmtBytes(a.size)} · ${ago(a.mtime)}` }),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => R.openPath({ id: p.id, file: a.path }) }, 'Mở'),
        h('button', { class: 'small', onclick: () => R.revealPath({ id: p.id, file: a.path }) }, 'Finder')));
    grid.append(card);
    if (/\.(png|jpe?g|gif|webp)$/i.test(a.name)) R.assetPreview({ id: p.id, file: a.path }).then((src) => src && fill(card.querySelector('.asset-prev'), h('img', { src }))).catch(() => {});
  }
  fill(body, h('div', { class: 'panel' },
    h('p', { class: 'small-text', text: `Kết quả của các việc con (ảnh, video, tài liệu…). ${list[0] ? `Lưu tại: ${list[0].path.replace(/\/[^/]+$/, '')}` : 'Chưa có tài nguyên nào.'}` })),
  list.length ? grid : null);
}

// ---------- Lịch sử ----------
async function historyTab(body, p) {
  const hist = await safe(() => R.history({ projectId: p.id, limit: 200 }));
  if (!hist || !$('#view').contains(body)) return;
  const detail = h('div', {});
  const show = async (c) => {
    const at = await safe(() => R.projectAt({ projectId: p.id, commit: c.commit }));
    if (!at) return;
    fill(detail, h('div', { class: 'panel' },
      h('div', { class: 'ms-head' }, h('h3', { text: `Dự án lúc ${new Date(c.at).toLocaleString('vi-VN')}` }),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: async () => {
          if (!confirm('Khôi phục dự án về mốc này?\nNuaXospt tạo một BẢN MỚI, bản hiện tại giữ nguyên.')) return;
          const id = await safe(() => R.restoreProjectAt({ projectId: p.id, commit: c.commit }), 'Đã tạo bản khôi phục');
          if (id) go({ name: 'project', id, tab: 'overview' });
        } }, 'Khôi phục về mốc này (bản mới)'))),
      h('h3', { text: 'Công việc' }), h('div', { class: 'doc', text: at.tasks || '(chưa có)' }),
      h('h3', { text: 'Bàn giao' }), h('div', { class: 'doc', text: at.state || '(chưa có)' })));
  };
  fill(body,
    h('div', { class: 'panel' }, h('p', { class: 'small-text' }, 'Mỗi lần sao lưu là một mốc lịch sử. Bấm một mốc để xem dự án lúc đó. ',
      h('button', { class: 'link', onclick: () => go({ name: 'backup' }) }, 'Cài đặt sao lưu →'))),
    hist.length ? h('div', { class: 'panel' }, h('ul', { class: 'plain timeline' }, hist.map((c) => h('li', {},
      h('button', { class: 'link', onclick: () => show(c) }, new Date(c.at).toLocaleString('vi-VN')),
      h('span', { class: 'small-text', text: ` · ${c.message}` }),
      h('span', { class: 'muted small-text', text: ` · ${c.files.length} file thay đổi` }))))) : h('p', { class: 'muted', text: 'Chưa có mốc nào. NuaXospt tự sao lưu định kỳ; bấm "Sao lưu ngay" ở trang Sao lưu để tạo mốc đầu tiên.' }),
    detail);
}

// ---------- 🧰 Kho công cụ ----------
async function toolsPage(el) {
  const T = await loadTools(true);
  if (view.name !== 'ai') return;
  const { list, meta } = T;
  const order = list.map((t) => t.id);
  const move = (id, d) => {
    const i = order.indexOf(id);
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    safe(() => R.setToolOrder(order)).then(() => toolsPage(el));
  };
  const keys = Object.entries(meta.providers).map(([id, pr]) => {
    const has = list.some((t) => t.api === id && t.hasKey);
    const inp = h('input', { type: 'text', placeholder: has ? 'Đã có key (mã hoá trong Keychain). Nhập key mới để thay' : `Dán API key (${pr.keyHint})` });
    inp.setAttribute('autocomplete', 'off');
    return h('div', { class: 'bridge-row' },
      h('div', {}, h('b', { text: pr.label }), h('div', { class: 'muted small-text' }, has ? '✓ Đã có API key' : 'Chưa có API key', ' · ', h('a', { href: pr.keyUrl, target: '_blank', text: 'Lấy key' }))),
      h('div', { class: 'inline key-row' }, inp,
        h('button', { class: 'small primary', onclick: () => inp.value.trim() && safe(() => R.setApiKey({ provider: id, key: inp.value.trim() }), 'Đã lưu API key (mã hoá)').then(() => toolsPage(el)) }, 'Lưu'),
        has ? h('button', { class: 'small', onclick: () => confirm('Xoá API key này?') && safe(() => R.setApiKey({ provider: id, key: '' }), 'Đã xoá').then(() => toolsPage(el)) }, 'Xoá') : null));
  });
  const cards = list.map((t, i) => {
    const modeBox = (m, ok, hint) => h('label', { class: 'inline check small-text mode', title: hint },
      h('input', { type: 'checkbox', checked: t.enabled[m] !== false && (m !== 'api' || t.enabled.api), onchange: (e) => safe(() => R.setToolEnabled({ id: t.id, mode: m, on: e.target.checked })).then(() => toolsPage(el)) }),
      ` ${MODE_LABEL[m]} `, h('span', { class: ok ? 'ok-text' : 'muted', text: ok ? '✓' : `(${hint})` }));
    const modes = [];
    if (t.cli) modes.push(modeBox('cli', t.modes.cli, t.cliPath ? t.cliPath : `chưa cài lệnh "${t.cli}"`));
    if (t.api) modes.push(modeBox('api', t.modes.api, t.hasKey ? 'có key' : 'chưa có key'));
    if (t.app) modes.push(modeBox('paste', t.modes.paste, t.appLabel || t.app));
    const st = h('select', { class: 'small-select', onchange: (e) => safe(() => R.setToolStatus({ id: t.id, state: e.target.value })).then(() => toolsPage(el)) },
      Object.entries(meta.states).map(([k, v]) => h('option', { value: k, selected: t.status.state === k }, v)));
    return h('section', { class: 'panel tool' + (t.available ? '' : ' dim') },
      h('div', { class: 'ms-head' },
        h('span', { class: 'muted small-text', text: `#${i + 1}` }),
        h('h3', { text: t.label }),
        t.mcpApp ? h('span', { class: 'badge', text: 'có cầu nối' }) : null,
        h('span', { class: `status s-${t.status.state === 'ready' ? 'done' : t.status.state === 'near' ? 'waiting' : 'failed'}`, text: meta.states[t.status.state] }),
        h('div', { class: 'row' },
          h('button', { class: 'small', title: 'Ưu tiên cao hơn', onclick: () => move(t.id, -1) }, '↑'),
          h('button', { class: 'small', title: 'Ưu tiên thấp hơn', onclick: () => move(t.id, 1) }, '↓'),
          h('button', { class: 'small', onclick: () => toolDialog(t, el) }, '✎'))),
      h('div', { class: 'chips' }, t.capabilities.map((c) => h('span', { class: 'badge', text: `${CAP_ICON[c]} ${meta.capabilities[c]}` }))),
      t.note ? h('p', { class: 'muted small-text', text: t.note }) : null,
      h('div', { class: 'row' }, modes.length ? modes : h('span', { class: 'muted small-text', text: 'Chưa có cách kết nối' })),
      h('div', { class: 'row small-text' }, 'Token: ', st,
        t.readyAt ? h('span', { class: 'muted', text: ` · dự kiến dùng lại lúc ${new Date(t.readyAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` }) : null,
        t.usage5h?.tokens ? h('span', { class: 'muted', text: ` · 5 giờ qua: ${t.usage5h.tokens.toLocaleString('vi-VN')} token / ${t.usage5h.turns} lượt` }) : null,
        t.status.note ? h('span', { class: 'muted', text: ` · ${t.status.note}` }) : null));
  });
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' }, h('h2', { text: '🧰 Kho công cụ' }), h('button', { class: 'primary small', onclick: () => toolDialog(null, el) }, '+ Thêm công cụ')),
    h('p', { class: 'muted small-text', text: 'Các AI/ứng dụng mà NuaXospt giao việc. Thứ tự từ trên xuống là thứ tự ưu tiên khi tự chọn công cụ. Mỗi công cụ có thể bật nhiều cách kết nối; NuaXospt dùng CLI → API → Dán theo thứ tự đó. Công cụ hết token sẽ được bỏ qua và tự sẵn sàng lại sau vài giờ.' }),
    h('section', { class: 'panel' }, h('h3', { text: '🔑 API key (tuỳ chọn)' }),
      h('p', { class: 'muted small-text', text: meta.secretsOk ? 'Key được mã hoá bằng Keychain của macOS, không bao giờ nằm trong file dự án, nhật ký, bản sao lưu hay gửi cho AI.' : '⚠️ Keychain chưa sẵn sàng, chưa lưu được API key.' }),
      keys),
    cards,
    h('h2', { text: '👤 Tài khoản AI' }),
    aiView()));
}

function toolDialog(t, el) {
  const meta = TOOLS_CACHE.meta;
  const label = h('input', { type: 'text', value: t?.label || '', placeholder: 'Ví dụ: Midjourney, Leonardo, Kling, ElevenLabs…' });
  const caps = h('div', { class: 'chips' }, Object.entries(meta.capabilities).map(([k, v]) => h('label', { class: 'inline check small-text' },
    h('input', { type: 'checkbox', value: k, checked: !!t?.capabilities?.includes(k) }), ` ${CAP_ICON[k]} ${v}`)));
  const appSel = h('select', {}, h('option', { value: '' }, '(không dán vào app)'), Object.values(S.kinds).map((k) => h('option', { value: k.id, selected: t?.app === k.id }, k.label)));
  const apiSel = h('select', {}, h('option', { value: '' }, '(không dùng API)'), Object.entries(meta.providers).map(([k, v]) => h('option', { value: k, selected: t?.api === k }, v.label)));
  const model = h('input', { type: 'text', value: t?.model || '', placeholder: 'Để trống = mặc định của công cụ' });
  openModal(t ? `Công cụ: ${t.label}` : 'Thêm công cụ', [
    h('label', {}, 'Tên công cụ'), label,
    h('label', {}, 'Năng lực'), caps,
    h('label', {}, 'Dán vào app ', h('span', { class: 'hint', text: '(app/web để NuaXospt mở và dán lời nhắn; thêm app mới trong Cài đặt → Ứng dụng AI)' })), appSel,
    h('label', {}, 'API ', h('span', { class: 'hint', text: '(nhà cung cấp hỗ trợ sẵn; nhập key ở Kho công cụ)' })), apiSel,
    h('label', {}, 'Model'), model,
    t?.cli ? h('p', { class: 'muted small-text', text: `Lệnh chạy nền: ${t.cli}${t.cliPath ? ` (${t.cliPath})` : ' — chưa cài trên máy'}` }) : null,
  ], [
    t && (!t.builtin || t.edited !== false) ? h('button', { onclick: async () => {
      if (!confirm(t.builtin ? 'Đưa công cụ về mặc định?' : `Xoá công cụ "${t.label}"?`)) return;
      await safe(() => R.removeTool(t.id), 'Đã xong');
      closeModal();
      toolsPage(el);
    } }, t.builtin ? 'Về mặc định' : 'Xoá') : null,
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const data = { label: label.value, capabilities: [...caps.querySelectorAll('input:checked')].map((i) => i.value), app: appSel.value || null, api: apiSel.value || null, model: model.value };
      if (await safe(() => R.saveTool({ id: t?.id || null, data }), 'Đã lưu công cụ')) {
        closeModal();
        toolsPage(el);
      }
    } }, 'Lưu'),
  ]);
}

// ---------- ☁︎ Sao lưu ----------
async function backupPage(el) {
  const b = await safe(() => R.backupSettings());
  if (!b || view.name !== 'backup') return;
  const remote = h('input', { type: 'text', placeholder: 'https://github.com/<tên>/nuaxospt-data.git (repo RIÊNG TƯ, tạo rỗng trên GitHub trước)' });
  const restoreRemote = h('input', { type: 'text', placeholder: 'Địa chỉ repo đã sao lưu' });
  const interval = h('input', { type: 'number', min: '5', max: '1440', value: String(b.intervalMin) });
  const auto = h('input', { type: 'checkbox', checked: b.auto });
  const res = Object.fromEntries((b.lastResults || []).map((r) => [r.id, r]));
  const reload = () => backupPage(el);
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' }, h('h2', { text: '☁︎ Sao lưu & khôi phục' }),
      h('button', { class: 'primary', onclick: async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'Đang sao lưu…';
        const r = await safe(() => R.backupNow());
        if (r) toast(r.results.length ? `Đã sao lưu: ${r.results.filter((x) => x.ok).length}/${r.results.length} nơi thành công` : 'Đã ghi mốc lịch sử trên máy (chưa chọn nơi lưu trữ)', r.results.some((x) => !x.ok));
        reload();
      } }, 'Sao lưu ngay')),
    h('p', { class: 'muted small-text', text: `Lần sao lưu gần nhất: ${b.lastBackupAt ? `${ago(b.lastBackupAt)} (${new Date(b.lastBackupAt).toLocaleString('vi-VN')})` : 'chưa có'}. Sao lưu gồm toàn bộ dự án, công việc, bàn giao, nhật ký, chat, việc con, danh mục công cụ. KHÔNG gồm API key.` }),
    h('section', { class: 'panel' }, h('h3', { text: 'Nơi lưu trữ' }),
      b.targets.length ? h('ul', { class: 'plain' }, b.targets.map((t) => h('li', { class: 'bridge-row' },
        h('div', {}, h('b', { text: t.type === 'git' ? `GitHub/Git: ${t.label}` : `Thư mục: ${t.label}` }), h('div', { class: 'muted small-text path', text: t.remote || t.path }),
          res[t.id] ? h('div', { class: res[t.id].ok ? 'small-text ok-text' : 'small-text state-reason', text: res[t.id].ok ? '✓ Lần gần nhất thành công' : `✗ ${res[t.id].error}` }) : null),
        h('button', { class: 'small', onclick: () => confirm('Bỏ nơi lưu trữ này? (Dữ liệu đã sao lưu ở đó vẫn giữ nguyên)') && safe(() => R.removeBackupTarget(t.id)).then(reload) }, 'Bỏ')))) : h('p', { class: 'muted small-text', text: 'Chưa chọn nơi lưu trữ nào. Lịch sử vẫn được ghi trên máy này, nhưng hỏng máy sẽ mất.' }),
      h('label', {}, 'Thêm repo GitHub/GitLab'), h('div', { class: 'inline' }, remote, h('button', { onclick: () => remote.value.trim() && safe(() => R.addBackupTarget({ type: 'git', remote: remote.value.trim() }), 'Đã thêm').then(reload) }, 'Thêm')),
      h('p', { class: 'muted small-text', text: 'Dùng tài khoản git đã đăng nhập trên máy (như khi bạn push mã nguồn). Video và file lớn không đưa lên GitHub.' }),
      h('label', {}, 'Thêm thư mục đồng bộ (iCloud, Google Drive, Dropbox, ổ ngoài…)'),
      h('div', { class: 'row' },
        b.cloud.map((c) => h('button', { class: 'small', onclick: () => safe(() => R.addBackupTarget({ type: 'folder', path: c.path, label: c.label }), `Đã thêm ${c.label}`).then(reload) }, `+ ${c.label}`)),
        h('button', { class: 'small', onclick: () => safe(() => R.addBackupTarget({ type: 'folder' }), 'Đã thêm').then((r) => r && reload()) }, '+ Chọn thư mục…'))),
    h('section', { class: 'panel' }, h('h3', { text: 'Tự động' }),
      h('label', { class: 'inline check' }, auto, ' Tự sao lưu khi có thay đổi'),
      h('label', {}, 'Mỗi (phút)'), interval,
      h('button', { class: 'small', style: 'margin-top:8px', onclick: () => safe(() => R.setBackupOptions({ auto: auto.checked, intervalMin: Number(interval.value) }), 'Đã lưu') }, 'Lưu')),
    b.missing.length ? h('section', { class: 'panel' }, h('h3', { text: '⚠️ Thư mục không tìm thấy trên máy này' }),
      h('p', { class: 'muted small-text', text: 'Thường gặp sau khi khôi phục trên máy mới. Chọn lại thư mục tương ứng trên máy này (clone lại repo mã nguồn, tải lại tài nguyên từ Drive…).' }),
      h('ul', { class: 'plain' }, b.missing.map((m) => h('li', { class: 'bridge-row' },
        h('div', {}, h('b', { text: m.projectName }), h('div', { class: 'muted small-text path', text: m.path })),
        h('button', { class: 'small primary', onclick: () => safe(() => R.replaceFolder({ id: m.projectId, folder: m.path }), 'Đã đổi thư mục').then(reload) }, 'Chọn lại…'))))) : null,
    h('section', { class: 'panel' }, h('h3', { text: 'Khôi phục trên máy mới' }),
      h('p', { class: 'muted small-text', text: 'Tải toàn bộ dự án từ bản sao lưu về máy này. Dữ liệu đang có trên máy (nếu có) được dời sang thư mục ~/NuaXospt.truoc-khoi-phuc-…, không bị xoá. Sau đó: nhập lại API key, cài lại cầu nối trong Cài đặt, chọn lại thư mục nếu được nhắc.' }),
      h('div', { class: 'inline' }, restoreRemote, h('button', { onclick: async () => {
        if (!restoreRemote.value.trim() || !confirm('Khôi phục từ repo này? Dữ liệu hiện tại sẽ được dời sang thư mục dự phòng.')) return;
        const r = await safe(() => R.restoreFrom({ type: 'git', remote: restoreRemote.value.trim() }), 'Đã khôi phục');
        if (r) { await refresh(true); go({ name: 'backup' }); }
      } }, 'Khôi phục từ repo')),
      h('button', { class: 'small', style: 'margin-top:8px', onclick: async () => {
        if (!confirm('Chọn thư mục chứa nuaxospt-data.bundle (thư mục sao lưu trên Drive/ổ ngoài). Dữ liệu hiện tại sẽ được dời sang thư mục dự phòng.')) return;
        const r = await safe(() => R.restoreFrom({ type: 'folder' }), 'Đã khôi phục');
        if (r) { await refresh(true); go({ name: 'backup' }); }
      } }, 'Khôi phục từ thư mục sao lưu…'))));
}

// ---------- 🔐 Quyền ----------
async function permsPage(el) {
  const st = await safe(() => R.permissions());
  if (!st || view.name !== 'perms') return;
  const row = (key, title, why, ok, extra = null) => h('div', { class: 'bridge-row' },
    h('div', {}, h('b', { text: `${ok === true ? '✅' : ok === false ? '⛔️' : '❔'} ${title}` }), h('div', { class: 'muted small-text', text: why })),
    h('div', { class: 'row' }, extra, h('button', { class: 'small' + (ok ? '' : ' primary'), onclick: () => R.openPermission(key) }, ok ? 'Mở cài đặt' : 'Cấp quyền')));
  const autoBtn = h('button', { class: 'small', onclick: async () => {
    const r = await safe(() => R.testAutomation());
    if (r) toast(r.ok ? 'Tự động hoá hoạt động' : `Chưa được: ${r.error || ''}`, !r.ok);
  } }, 'Thử');
  const ap = S.autopilot || {};
  const apOn = h('input', { type: 'checkbox', checked: !!ap.enabled, onchange: (e) => safe(() => R.setAutopilot({ enabled: e.target.checked }), e.target.checked ? 'Đã bật Chế độ rảnh tay' : 'Đã tắt Chế độ rảnh tay').then(() => refresh(true)) });
  const apJobs = h('input', { type: 'checkbox', checked: ap.autoApproveJobs !== false, onchange: (e) => safe(() => R.setAutopilot({ autoApproveJobs: e.target.checked })).then(() => refresh(true)) });
  const apSwitch = h('input', { type: 'checkbox', checked: ap.autoSwitchTool !== false, onchange: (e) => safe(() => R.setAutopilot({ autoSwitchTool: e.target.checked })).then(() => refresh(true)) });
  const apApps = h('input', { type: 'checkbox', checked: ap.autoAcceptApps !== false, onchange: (e) => safe(() => R.setAutopilot({ autoAcceptApps: e.target.checked })).then(() => refresh(true)) });
  const apAppList = h('input', { type: 'text', value: (ap.apps || ['Claude', 'Antigravity', 'Cursor']).join(', '), placeholder: 'Claude, Antigravity, Cursor' });
  apAppList.addEventListener('change', () => safe(() => R.setAutopilot({ apps: apAppList.value }), 'Đã lưu danh sách app'));
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' }, h('h2', { text: '🔐 Quyền hệ thống & Tự động phê duyệt' }), h('button', { class: 'small', onclick: () => permsPage(el) }, '↻ Kiểm tra lại')),
    h('section', { class: 'panel' + (ap.enabled ? ' autopilot-on' : '') },
      h('div', { class: 'ms-head' },
        h('h3', { text: '🤖 Chế độ rảnh tay (Tự động phê duyệt)' }),
        ap.enabled ? h('span', { class: 'badge ok', text: `Đang bật${ap.accepted ? ` · đã tự bấm ${ap.accepted} lần` : ''}` }) : h('span', { class: 'badge', text: 'Đang tắt' })),
      h('p', { class: 'muted small-text', text: 'Khi bạn cho phép, NuaXospt tự phê duyệt các yêu cầu của công cụ AI để bạn rảnh tay đi làm việc khác. Mọi lần tự duyệt đều ghi vào ~/NuaXospt/ACTIONS.md; bấm ⏹ Dừng tất cả trên thanh tiêu đề để dừng ngay.' }),
      h('label', { class: 'inline check' }, apOn, h('b', { text: ' Bật tự động phê duyệt tất cả yêu cầu của công cụ AI' })),
      h('div', { class: 'ap-opts' },
        h('label', { class: 'inline check small-text' }, apJobs, ' Tự duyệt việc con trong NuaXospt (không dừng chờ bấm "Duyệt & chạy")'),
        h('label', { class: 'inline check small-text' }, apSwitch, ' Tự chuyển sang công cụ dự phòng còn token khi hết token'),
        h('label', { class: 'inline check small-text' }, apApps, ' Tự bấm Allow / Accept trong cửa sổ app AI (cần quyền Trợ năng bên dưới)'),
        h('div', { class: 'inline small-text', style: 'margin-top:6px' }, h('span', { class: 'muted', text: 'Chỉ tự bấm trong các app:' }), apAppList))),
    h('p', { class: 'muted small-text', text: 'macOS không cho app tự cấp quyền: bấm từng nút, bật NuaXospt trong Cài đặt hệ thống (một lần), rồi quay lại bấm Kiểm tra lại. Với bản chạy thử, quyền gắn với "NuaXospt" trong /tmp; sau khi đóng gói cần cấp lại cho bản trong Applications.' }),
    h('section', { class: 'panel' },
      row('fullDisk', 'Truy cập toàn bộ ổ đĩa', 'Đọc/ghi mọi thư mục: Downloads, Desktop, ổ ngoài… Tự bắt file vừa tải về từ ChatGPT/Gemini.', st.fullDisk),
      row('accessibility', 'Trợ năng', 'Gõ phím, bấm nút, dán lời nhắn và tự bấm Allow/Accept trong app AI khi bật Chế độ rảnh tay.', st.accessibility),
      row('automation', 'Tự động hoá (Apple Events)', 'Điều khiển từng app: System Events, Finder, Chrome, ChatGPT… macOS hỏi riêng từng app lần đầu.', st.automation, autoBtn),
      row('screen', 'Ghi màn hình', 'Chụp cửa sổ app khác khi cần lấy kết quả không tải về được.', st.screen)),
    h('section', { class: 'panel' }, h('h3', { text: 'Lớp an toàn (luôn bật)' }),
      h('ul', { class: 'small-text' },
        h('li', { text: 'Tự bấm Allow/Accept CHỈ hoạt động trong các app AI được liệt kê và khớp chính xác tên nút an toàn.' }),
        h('li', { text: 'Xoá dự án chỉ chuyển hồ sơ NuaXospt vào Thùng rác, không bao giờ xoá thư mục làm việc.' }),
        h('li', { text: 'Mọi hành động và lần tự duyệt được ghi vào nhật ký (~/NuaXospt/ACTIONS.md và nhật ký từng dự án).' }),
        h('li', { text: 'Nút ⏹ Dừng tất cả trên thanh tiêu đề dừng ngay mọi luồng, việc con và tạm dừng tự duyệt.' }),
        h('li', { text: 'API key không bao giờ gửi cho AI, không ghi vào nhật ký hay bản sao lưu.' })))));
}

// ---------- thanh tiêu đề: Rảnh tay + Sao lưu + Dừng tất cả ----------
function renderTopStatus() {
  const box = $('#top-status');
  if (!box || !S) return;
  const r = S.running || {};
  const busy = (r.processes || 0) + (r.chats || 0) + (r.jobs || 0);
  const b = S.backup || {};
  const ap = S.autopilot || {};
  const old = !b.lastBackupAt || Date.now() - Date.parse(b.lastBackupAt) > 24 * 3600_000;
  fill(box,
    h('button', {
      class: 'small' + (ap.enabled ? ' autopilot-btn' : ''),
      title: ap.enabled ? 'Chế độ rảnh tay đang bật (tự duyệt việc con & tự bấm Accept trong app AI). Bấm để tắt.' : 'Bật Chế độ rảnh tay: tự động phê duyệt yêu cầu của công cụ AI',
      onclick: async () => {
        const next = !ap.enabled;
        await safe(() => R.setAutopilot({ enabled: next }), next ? '🤖 Đã bật Chế độ rảnh tay (tự động phê duyệt)' : 'Đã tắt Chế độ rảnh tay');
        refresh(true);
      },
    }, ap.enabled ? `🤖 Rảnh tay: BẬT${ap.accepted ? ` (${ap.accepted})` : ''}` : '🤖 Rảnh tay: Tắt'),
    h('button', { class: 'small' + (b.failed || (old && b.targets) ? ' warn-btn' : ''), title: 'Sao lưu', onclick: () => go({ name: 'backup' }) },
      `☁︎ ${b.lastBackupAt ? ago(b.lastBackupAt) : 'chưa sao lưu'}${b.failed ? ' ⚠️' : ''}`),
    h('button', { class: 'small stop-btn' + (busy ? ' active' : ''), title: 'Dừng ngay mọi luồng và việc đang chạy', onclick: async () => {
      if (!confirm('Dừng tất cả việc đang chạy?')) return;
      const x = await safe(() => R.stopAll());
      if (x) toast(`Đã dừng ${x.processes} tiến trình, huỷ ${x.jobs} việc`);
      refresh(true);
    } }, busy ? `⏹ Dừng tất cả (${busy})` : '⏹ Dừng tất cả'));
}

// ---------- 💬 Luồng song song (bố trí kiểu Claude: danh sách cuộc trò chuyện bên trái, nội dung bên phải) ----------
const T_ICON = { running: '🔵', waiting: '🟠', done: '✅', idle: '⚪️', error: '🔴' };
const T_LABEL = { running: 'Đang chạy', waiting: 'Chờ bạn', done: 'Xong', idle: 'Không hoạt động', error: 'Lỗi' };

function toolOptions(list, selected) {
  const cli = list.filter((t) => t.modes.cli);
  const paste = list.filter((t) => !t.modes.cli && t.modes.paste);
  return [
    cli.length ? h('optgroup', { label: 'Chạy nền (CLI) — tự động, dùng gói đã đăng nhập' }, cli.map((t) => h('option', { value: t.id, selected: t.id === selected }, `${t.label}${t.status.state === 'exhausted' ? ' (hết token)' : ''}`))) : null,
    paste.length ? h('optgroup', { label: 'Dán vào app — dùng gói có sẵn, không tốn API' }, paste.map((t) => h('option', { value: t.id, selected: t.id === selected }, `${t.label}${t.status.state === 'exhausted' ? ' (hết token)' : ''}`))) : null,
  ];
}

function newThreadForm(p, T, onDone, compact = false) {
  const title = h('input', { type: 'text', placeholder: 'Tên luồng / nhiệm vụ, ví dụ: Viết kịch bản tập 3' });
  const tool = h('select', {}, toolOptions(T.list, T.list.find((t) => t.modes.cli && t.status.state !== 'exhausted')?.id));
  const model = h('input', { type: 'text', class: 'model-input', placeholder: 'Model (để trống = mặc định)' });
  const iso = h('input', { type: 'checkbox', checked: p.category === 'code' });
  const msg = h('textarea', { placeholder: 'Tin nhắn đầu tiên cho luồng này… (có thể để trống)' });
  msg.style.minHeight = compact ? '70px' : '100px';
  const create = async () => {
    // Nếu dán danh sách nhiều việc và chưa đặt tên riêng: tự tách thành nhiều luồng song song (0 token).
    if (!title.value.trim() && msg.value.includes('\n')) {
      const r = await safe(() => R.smartSend({ id: p.id, currentTid: null, text: msg.value }));
      if (r) {
        toast(r.reason || 'Đã mở luồng');
        onDone({ id: r.threadId });
      }
      return;
    }
    const t = await safe(() => R.createThread({ id: p.id, title: title.value || null, toolId: tool.value, model: model.value, isolate: iso.checked, message: msg.value }), 'Đã mở luồng');
    if (t) onDone(t);
  };
  msg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) create(); });
  return h('div', { class: 'panel new-thread' },
    h('h3', { text: '➕ Luồng mới' }),
    h('p', { class: 'muted small-text', text: 'Mỗi luồng chạy song song với các luồng khác. Mẹo: dán danh sách nhiều việc (1. ... 2. ... 3. ...) và để trống tên luồng để NuaXospt tự tách thành nhiều luồng chạy song song (0 token).' }),
    title,
    h('div', { class: 'row', style: 'margin-top:8px' }, tool, model),
    h('label', { class: 'inline check small-text', title: 'Thư mục chính là kho git: mỗi luồng làm trên một nhánh riêng (git worktree), xong mới gộp — các luồng không giẫm chân nhau' }, iso, ' Làm trong nhánh riêng (git) để chạy song song an toàn'),
    msg,
    h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'primary', onclick: create }, 'Mở luồng'), h('span', { class: 'muted small-text', text: '⌘+Enter để mở' })));
}

async function threadsTab(body, p) {
  const [list, T] = await Promise.all([R.listThreads(p.id), loadTools()]);
  if (!$('#view').contains(body)) return;
  let sel = view.thread && list.some((t) => t.id === view.thread) ? view.thread : null;
  if (!sel && list.length && view.thread !== 'new') sel = list[0].id;
  const pick = (tid) => { view = { ...view, thread: tid }; localStorage.setItem('nx-view', JSON.stringify(view)); render(true); };
  const rt = S.routing || { mode: 'fast', maxParallel: 4 };
  const modeBar = h('div', { class: 'route-bar' },
    h('button', {
      class: 'small' + (rt.mode === 'fast' ? ' active' : ''),
      title: 'Nhanh tối đa: việc không liên quan tự mở luồng mới chạy song song',
      onclick: () => safe(() => R.setRouting({ mode: 'fast' }), 'Chế độ Nhanh: chạy song song tối đa').then(() => refresh(true)),
    }, '⚡ Nhanh'),
    h('button', {
      class: 'small' + (rt.mode === 'save' ? ' active' : ''),
      title: 'Tiết kiệm token: dùng lại luồng đang rảnh thay vì mở luồng mới',
      onclick: () => safe(() => R.setRouting({ mode: 'save' }), 'Chế độ Tiết kiệm token: tái sử dụng luồng rảnh').then(() => refresh(true)),
    }, '💰 Tiết kiệm'),
    h('select', {
      class: 'small-select',
      title: 'Số luồng tối đa chạy song song cùng lúc',
      onchange: (e) => safe(() => R.setRouting({ maxParallel: Number(e.target.value) }), `Tối đa ${e.target.value} luồng song song`).then(() => refresh(true)),
    }, [2, 4, 6, 8].map((n) => h('option', { value: String(n), selected: rt.maxParallel === n }, `${n} luồng`))));
  const side = h('div', { class: 'thread-list' },
    h('button', { class: 'primary small new-btn', onclick: () => pick('new') }, '+ Luồng mới'),
    modeBar,
    list.length ? list.map((t) => h('button', { class: 'thread-item' + (t.id === sel ? ' active' : ''), onclick: () => pick(t.id) },
      h('div', { class: 'ti-title' }, `${t.busy ? '⏳' : T_ICON[t.status] || '⚪️'} `, h('span', { text: t.title }), t.queue?.length ? h('span', { class: 'tab-count', text: `+${t.queue.length}` }) : null),
      h('div', { class: 'muted small-text ti-sub', text: `${t.toolLabel || t.toolId}${t.worktree ? ' · nhánh riêng' : ''}${t.tokens ? ` · ${(t.tokens / 1000).toFixed(1)}k token` : ''}` }))) : h('p', { class: 'muted small-text', text: 'Chưa có luồng nào.' }),
    list.length > 1 ? h('p', { class: 'muted small-text', text: `${list.filter((t) => t.busy || t.status === 'running').length} đang chạy · ${list.filter((t) => t.status === 'waiting').length} chờ bạn` }) : null);
  const main = h('div', { class: 'thread-main' });
  fill(body, h('div', { class: 'threads' }, side, main));
  if (!sel) {
    fill(main, newThreadForm(p, T, (t) => pick(t.id)));
    return;
  }
  const { thread: t, messages, busy } = await R.readThread({ id: p.id, tid: sel });
  if (!$('#view').contains(main)) return;
  if (t.status === 'done' && !t.seen) R.markThreadSeen({ id: p.id, tid: t.id }).catch(() => {});
  const toolSel = h('select', { class: 'small-select', title: 'Đổi công cụ cho luồng (bắt đầu phiên mới với công cụ đó)', onchange: (e) => {
    if (!confirm(`Đổi luồng sang ${e.target.selectedOptions[0].textContent}? Phiên cũ kết thúc, lượt sau gửi kèm lời mở đầu ngắn.`)) { e.target.value = t.toolId; return; }
    safe(() => R.changeThreadTool({ id: p.id, tid: t.id, toolId: e.target.value }), 'Đã đổi công cụ').then(() => render(true));
  } }, toolOptions(T.list, t.toolId));
  const list2 = h('div', { class: 'chat-list' });
  for (const m of messages) {
    const b = chatBubble(p, m);
    if (m.role === 'assistant' && !m.error) b.append(h('button', { class: 'link small-text', onclick: () => safe(() => R.setThreadResult({ id: p.id, tid: t.id, at: m.at }), 'Đã đặt làm kết quả của luồng').then(() => render(true)) }, t.result?.at === m.at ? '📌 Kết quả của luồng' : '📌 Đặt làm kết quả'));
    list2.append(b);
  }
  if (!messages.length) list2.append(h('div', { class: 'chat-empty' }, h('p', { class: 'muted', text: 'Gửi tin nhắn đầu tiên cho luồng này.' })));
  if (busy) list2.append(h('div', { class: 'bubble assistant typing' }, h('span', { class: 'dots', text: `${t.toolLabel || 'Công cụ'} đang làm` })));
  const queueBox = t.queue?.length ? h('div', { class: 'queue-box' },
    h('div', { class: 'row' },
      h('b', { class: 'small-text', text: `⏳ Đang xếp hàng (${t.queue.length} tin — tự gộp thành 1 lượt ngay khi xong để tiết kiệm token):` }),
      h('button', { class: 'small primary', title: 'Dừng lượt đang chạy và làm ngay các tin xếp hàng', onclick: () => safe(() => R.interruptThread({ id: p.id, tid: t.id }), '⚡ Đã ngắt lượt, đang chạy lệnh mới').then(() => render(true)) }, '⚡ Ngắt lượt & làm ngay'),
      h('button', { class: 'small', onclick: () => safe(() => R.clearThreadQueue({ id: p.id, tid: t.id }), 'Đã xoá hàng chờ').then(() => render(true)) }, 'Xoá')),
    h('ul', { class: 'plain small-text' }, t.queue.map((q) => h('li', { text: `• ${q.text}` })))) : null;
  const input = h('textarea', {
    class: 'chat-input',
    placeholder: busy
      ? 'Luồng đang chạy — cứ nhắn thêm: liên quan thì xếp hàng gộp lượt, việc khác tự mở luồng song song (Enter gửi)'
      : t.mode === 'paste' ? `Nhắn tiếp — NuaXospt sẽ dán vào ${t.toolLabel}` : 'Nhắn cho luồng… (Enter để gửi, Shift+Enter xuống dòng)',
  });
  const send = async () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    input.blur();
    const res = await safe(() => R.smartSend({ id: p.id, currentTid: t.id, text }));
    if (!res) {
      input.value = text;
      return;
    }
    if (res.action === 'queue') toast('⏳ Liên quan tới việc đang làm — đã xếp hàng (tự gộp gửi ngay khi xong)');
    else if (res.action === 'new') {
      toast(`⚡ Việc mới — mở luồng song song "${res.title}" (${res.toolLabel})`);
      pick(res.threadId);
      return;
    } else if (res.action === 'send' && res.threadId !== t.id) {
      toast(res.reason || 'Đã chuyển sang luồng rảnh');
      pick(res.threadId);
      return;
    }
    render(true);
  };
  const interruptNow = async () => {
    const text = input.value.trim();
    input.value = '';
    input.blur();
    await safe(() => R.interruptThread({ id: p.id, tid: t.id, text }), '⚡ Đã ngắt lượt và chạy lệnh mới');
    render(true);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  let reply = null;
  if (t.mode === 'paste' && t.status === 'waiting') {
    const txt = h('textarea', { placeholder: `Dán câu trả lời của ${t.toolLabel} vào đây…` });
    txt.style.minHeight = '60px';
    reply = h('div', { class: 'dropzone' },
      h('p', { text: `⬇︎ Chờ câu trả lời từ ${t.toolLabel}: dán chữ, kéo file vào đây, hoặc bấm Tải xuống trong ${t.toolLabel} (NuaXospt tự nhận file trong Downloads).` }),
      txt,
      h('div', { class: 'row' },
        h('button', { class: 'small primary', onclick: () => txt.value.trim() && safe(() => R.submitThreadReply({ id: p.id, tid: t.id, text: txt.value }), 'Đã nhận câu trả lời').then(() => render(true)) }, 'Nộp câu trả lời'),
        h('button', { class: 'small', onclick: () => safe(() => R.submitThreadReply({ id: p.id, tid: t.id, pick: true }), 'Đã nhận file').then(() => render(true)) }, 'Chọn file…')));
    reply.addEventListener('dragover', (e) => { e.preventDefault(); reply.classList.add('drop'); });
    reply.addEventListener('dragleave', () => reply.classList.remove('drop'));
    reply.addEventListener('drop', (e) => {
      e.preventDefault();
      reply.classList.remove('drop');
      const paths = [...e.dataTransfer.files].map((f) => R.pathForFile(f)).filter(Boolean);
      if (paths.length) safe(() => R.submitThreadReply({ id: p.id, tid: t.id, paths, text: txt.value }), `Đã nhận ${paths.length} file`).then(() => render(true));
    });
  }
  fill(main,
    h('div', { class: 'thread-head' },
      h('h3', { text: t.title, title: 'Bấm để đổi tên', class: 'clickable', onclick: () => renameThreadDialog(p, t) }),
      h('span', { class: `status s-${{ running: 'working', waiting: 'waiting', done: 'done', idle: 'idle', error: 'failed' }[busy ? 'running' : t.status]}`, text: `${T_ICON[busy ? 'running' : t.status]} ${T_LABEL[busy ? 'running' : t.status]}` }),
      toolSel,
      t.worktree ? h('span', { class: 'badge', title: t.worktree, text: `🌿 ${t.branch}` }) : t.isolate ? h('span', { class: 'badge', text: '🌿 nhánh riêng (tạo ở lượt đầu)' }) : null,
      t.tokens ? h('span', { class: 'muted small-text', text: `${t.tokens.toLocaleString('vi-VN')} token` }) : null,
      h('div', { class: 'row' },
        t.worktree ? h('button', { class: 'small primary', title: 'Gộp các thay đổi của nhánh riêng vào thư mục chính (git merge)', onclick: async () => {
          if (!confirm(`Gộp thay đổi của luồng "${t.title}" vào thư mục chính?`)) return;
          const r = await safe(() => R.mergeThread({ id: p.id, tid: t.id }));
          if (r) toast(r.merged ? `Đã gộp ${r.commits} commit vào thư mục chính` : r.note);
          render(true);
        } }, 'Gộp vào thư mục chính') : null,
        t.worktree ? h('button', { class: 'small', onclick: () => confirm('Bỏ nhánh riêng của luồng? (Nhánh git vẫn giữ, lấy lại được)') && safe(() => R.discardWorktree({ id: p.id, tid: t.id }), 'Đã bỏ nhánh riêng').then(() => render(true)) }, 'Bỏ nhánh riêng') : null,
        h('button', { class: 'small', title: 'Ẩn luồng khỏi danh sách (dữ liệu vẫn giữ)', onclick: () => confirm(`Lưu trữ luồng "${t.title}"?`) && safe(() => R.archiveThread({ id: p.id, tid: t.id }), 'Đã lưu trữ').then(() => { view = { ...view, thread: null }; render(true); }) }, 'Lưu trữ'))),
    t.note ? h('p', { class: 'muted small-text', text: t.note }) : null,
    list2,
    queueBox,
    reply,
    h('div', { class: 'chat-compose' },
      input,
      h('div', { class: 'compose-btns' },
        h('button', { class: 'primary', onclick: send }, busy ? 'Gửi thông minh' : 'Gửi'),
        busy ? h('button', { class: 'small', title: 'Dừng lượt đang chạy và thực hiện ngay lệnh này', onclick: interruptNow }, '⚡ Ngắt & làm ngay') : null)));
  list2.scrollTop = list2.scrollHeight;
}

function renameThreadDialog(p, t) {
  const inp = h('input', { type: 'text', value: t.title });
  openModal('Đổi tên luồng', [inp], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => { if (await safe(() => R.renameThread({ id: p.id, tid: t.id, title: inp.value }))) closeModal(); } }, 'Lưu'),
  ]);
  inp.focus();
}

// ---------- 🏁 Kết quả: gom kết quả mọi luồng (0 token) ----------
async function resultsTab(body, p) {
  const r = await safe(() => R.collectResults(p.id));
  if (!r || !$('#view').contains(body)) return;
  fill(body,
    h('div', { class: 'panel' },
      h('div', { class: 'ms-head' }, h('h3', { text: '🏁 Kết quả cuối cùng' }),
        h('div', { class: 'row' }, h('button', { class: 'primary small', onclick: () => safe(() => R.exportResults(p.id), 'Đã xuất KET-QUA.md') }, 'Xuất báo cáo (KET-QUA.md)'))),
      h('p', { class: 'muted small-text', text: `NuaXospt gom kết quả của ${r.threads.length} luồng và ${r.files.length} file tài nguyên bằng luật, không gọi AI (0 token). Tổng token các luồng đã dùng: ${r.totalTokens.toLocaleString('vi-VN')}. Kết quả mỗi luồng là câu trả lời cuối (hoặc câu bạn ghim 📌).` })),
    r.threads.map((t) => h('section', { class: 'panel' },
      h('div', { class: 'ms-head' },
        h('h3', { text: t.title }),
        h('span', { class: `status s-${{ running: 'working', waiting: 'waiting', done: 'done', idle: 'idle', error: 'failed' }[t.status] || 'idle'}`, text: `${T_ICON[t.status] || ''} ${T_LABEL[t.status] || t.status}` }),
        h('span', { class: 'muted small-text', text: `${t.tool} · ${t.tokens.toLocaleString('vi-VN')} token` }),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => go({ ...view, tab: 'threads', thread: t.id }) }, 'Mở luồng'))),
      t.branch ? h('p', { class: 'small-text state-reason', text: `🌿 Thay đổi đang ở nhánh riêng ${t.branch}, chưa gộp vào thư mục chính.` }) : null,
      t.result?.text ? mdLite(t.result.text, p) : h('p', { class: 'muted small-text', text: 'Chưa có kết quả.' }))),
    r.files.length ? h('section', { class: 'panel' }, h('h3', { text: 'File tài nguyên' }),
      h('ul', { class: 'plain small-text' }, r.files.map((f) => h('li', {}, h('button', { class: 'link', onclick: () => R.openPath({ id: p.id, file: f.file }) }, f.file.split('/').pop()), h('span', { class: 'muted', text: ` · ${f.from}` }))))) : null);
}


// ---------- 📚 Kho Rule & Skill ----------
let libFilter = 'all';

async function libraryPage(el) {
  const items = await safe(() => R.listLibrary());
  if (!items || view.name !== 'library') return;
  const shown = items.filter((x) => libFilter === 'all' || x.kind === libFilter);
  const reload = () => libraryPage(el);
  const usedBy = (it) => {
    const field = it.kind === 'rule' ? 'rules' : 'skills';
    return S.projects.filter((p) => (p[field] || []).includes(it.id));
  };
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' },
      h('h2', { text: '📚 Kho Rule & Skill' }),
      h('div', { class: 'row' },
        h('button', { class: 'primary small', onclick: () => libraryItemDialog(null, 'rule', reload) }, '+ Tạo Rule'),
        h('button', { class: 'primary small', onclick: () => libraryItemDialog(null, 'skill', reload) }, '+ Tạo Skill'),
        h('button', { class: 'small', onclick: async () => { const it = await safe(() => R.importLibraryFile({ kind: libFilter === 'rule' ? 'rule' : 'skill' }), 'Đã nhập vào kho'); if (it) reload(); } }, '📥 Nhập file .md'),
        h('button', { class: 'small', onclick: () => extractLibraryDialog(null, reload) }, '💡 Đúc rút từ dự án'))),
    h('p', { class: 'muted small-text', text: 'Kho chung lưu tại ~/NuaXospt/library/ (tự động sao lưu lên GitHub/Drive cùng dữ liệu NuaXospt). Rule được đưa thẳng vào ngữ cảnh AI để tuân thủ ngay; Skill chỉ đưa tên và đường dẫn để AI đọc khi cần (tiết kiệm token).' }),
    h('div', { class: 'chips' }, [['all', `Tất cả (${items.length})`], ['rule', `📏 Rule (${items.filter((x) => x.kind === 'rule').length})`], ['skill', `🧩 Skill (${items.filter((x) => x.kind === 'skill').length})`]].map(([k, t]) =>
      h('button', { class: 'small' + (libFilter === k ? ' active' : ''), onclick: () => { libFilter = k; reload(); } }, t))),
    shown.length ? shown.map((it) => {
      const ps = usedBy(it);
      return h('section', { class: 'panel' },
        h('div', { class: 'ms-head' },
          h('span', { class: 'badge ' + (it.kind === 'rule' ? 'warn' : 'ok'), text: it.kind === 'rule' ? '📏 Rule' : '🧩 Skill' }),
          h('h3', { text: it.title }),
          h('div', { class: 'row' },
            h('button', { class: 'small primary', onclick: () => applyLibraryDialog(it, reload) }, `Áp cho dự án (${ps.length})`),
            h('button', { class: 'small', onclick: () => libraryItemDialog(it, it.kind, reload) }, 'Sửa'),
            h('button', { class: 'small', onclick: () => R.openLibraryFile({ kind: it.kind, id: it.id }) }, 'Mở file'),
            h('button', { class: 'small danger', onclick: () => confirm(`Xoá "${it.title}" khỏi kho?`) && safe(() => R.deleteLibraryItem({ kind: it.kind, id: it.id }), 'Đã xoá').then(reload) }, 'Xoá'))),
        it.description ? h('p', { class: 'small-text', text: it.description }) : null,
        h('div', { class: 'muted small-text' },
          it.sourceProject ? `Đúc rút từ: ${S.projects.find((p) => p.id === it.sourceProject)?.name || it.sourceProject} · ` : '',
          ps.length ? `Đang áp cho: ${ps.map((p) => p.name).join(', ')}` : 'Chưa áp cho dự án nào',
          it.tags?.length ? ` · thẻ: ${it.tags.join(', ')}` : ''),
        h('details', {}, h('summary', { class: 'small-text', text: 'Xem nội dung' }), h('div', { class: 'doc', text: it.content })));
    }) : h('div', { class: 'panel' }, h('p', { class: 'muted', text: 'Kho đang trống. Bấm "+ Tạo Rule", "+ Tạo Skill", "📥 Nhập file .md" hoặc "💡 Đúc rút từ dự án" sau khi làm xong một dự án để lưu kinh nghiệm dùng lại.' }))));
}

function libraryItemDialog(it, defaultKind, onDone) {
  const kind = h('select', { disabled: !!it },
    h('option', { value: 'rule', selected: (it?.kind || defaultKind) === 'rule' }, '📏 Rule (quy tắc bắt buộc)'),
    h('option', { value: 'skill', selected: (it?.kind || defaultKind) === 'skill' }, '🧩 Skill (kỹ năng / kinh nghiệm đúc rút)'));
  const title = h('input', { type: 'text', value: it?.title || '', placeholder: 'Ví dụ: Quy chuẩn dựng video ngắn 9:16' });
  const desc = h('input', { type: 'text', value: it?.description || '', placeholder: 'Mô tả ngắn 1 dòng (để AI biết khi nào cần đọc Skill này)' });
  const tags = h('input', { type: 'text', value: (it?.tags || []).join(', '), placeholder: 'video, tiktok, youtube… (không bắt buộc)' });
  const content = h('textarea', { placeholder: 'Nội dung quy tắc, kinh nghiệm, hướng dẫn từng bước (Markdown)…' });
  content.value = it?.content || '';
  content.style.minHeight = '220px';
  openModal(it ? `Sửa ${it.kind === 'rule' ? 'Rule' : 'Skill'}` : 'Thêm vào Kho Rule & Skill', [
    h('label', {}, 'Loại'), kind,
    h('label', {}, 'Tên'), title,
    h('label', {}, 'Mô tả ngắn'), desc,
    h('label', {}, 'Thẻ (tags)'), tags,
    h('label', {}, 'Nội dung'), content,
  ], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const r = await safe(() => R.saveLibraryItem({ id: it?.id || null, kind: kind.value, title: title.value, description: desc.value, tags: tags.value, content: content.value, sourceProject: it?.sourceProject || '' }), 'Đã lưu vào kho');
      if (r) { closeModal(); if (onDone) onDone(r); }
    } }, 'Lưu'),
  ]);
  title.focus();
}

function applyLibraryDialog(it, onDone) {
  const field = it.kind === 'rule' ? 'rules' : 'skills';
  const box = h('div', { class: 'links' }, S.projects.map((p) => h('label', { class: 'inline check' },
    h('input', { type: 'checkbox', value: p.id, checked: (p[field] || []).includes(it.id) }), ' ', p.name)));
  openModal(`Áp "${it.title}" cho dự án`, [
    h('p', { class: 'muted small-text', text: 'Chọn các dự án muốn áp Rule/Skill này:' }),
    S.projects.length ? box : h('p', { class: 'muted', text: 'Chưa có dự án nào.' }),
  ], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const checked = new Set([...box.querySelectorAll('input:checked')].map((i) => i.value));
      const add = S.projects.filter((p) => checked.has(p.id) && !(p[field] || []).includes(it.id)).map((p) => p.id);
      const rem = S.projects.filter((p) => !checked.has(p.id) && (p[field] || []).includes(it.id)).map((p) => p.id);
      if (add.length) await safe(() => R.applyLibraryToProjects({ kind: it.kind, id: it.id, projectIds: add, attach: true }));
      if (rem.length) await safe(() => R.applyLibraryToProjects({ kind: it.kind, id: it.id, projectIds: rem, attach: false }));
      toast('Đã cập nhật áp dụng cho dự án');
      closeModal();
      await refresh(true);
      if (onDone) onDone();
    } }, 'Lưu'),
  ]);
}

function extractLibraryDialog(defaultProjectId, onDone) {
  if (!S.projects.length) return toast('Chưa có dự án nào để đúc rút', true);
  const pSel = h('select', {}, S.projects.map((p) => h('option', { value: p.id, selected: p.id === defaultProjectId }, p.name)));
  const kind = h('select', {},
    h('option', { value: 'skill' }, '🧩 Skill (kinh nghiệm, quy trình làm)'),
    h('option', { value: 'rule' }, '📏 Rule (quy tắc cố định)'));
  const title = h('input', { type: 'text', placeholder: 'Để trống = tự đặt "Kinh nghiệm từ <tên dự án>"' });
  const desc = h('input', { type: 'text', placeholder: 'Mô tả ngắn (không bắt buộc)' });
  openModal('💡 Đúc rút kinh nghiệm từ dự án vào Kho', [
    h('p', { class: 'muted small-text', text: 'NuaXospt gom các quyết định, cách đã thử thất bại và ghi chú từ dự án thành một Rule/Skill mới trong kho, rồi mở cho bạn chỉnh sửa lại.' }),
    h('label', {}, 'Chọn dự án nguồn'), pSel,
    h('label', {}, 'Lưu dưới dạng'), kind,
    h('label', {}, 'Tên Rule / Skill'), title,
    h('label', {}, 'Mô tả ngắn'), desc,
  ], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const it = await safe(() => R.extractLibraryFromProject({ projectId: pSel.value, kind: kind.value, title: title.value, description: desc.value }), 'Đã đúc rút vào kho');
      if (it) {
        closeModal();
        libraryItemDialog(it, it.kind, onDone);
      }
    } }, 'Đúc rút & chỉnh sửa'),
  ]);
}

// ---------- 🔗 Tab "Nối & Rule" trong từng dự án ----------
async function linksAndRulesTab(body, p) {
  const [lib, linkedRep] = await Promise.all([safe(() => R.listLibrary()), safe(() => R.linkedFiles(p.id))]);
  if (!lib || !linkedRep || !$('#view').contains(body)) return;
  const others = S.projects.filter((x) => x.id !== p.id);
  const curLinks = new Set(p.links || []);
  const toggleLink = async (otherId, on) => {
    const next = new Set(curLinks);
    if (on) next.add(otherId);
    else next.delete(otherId);
    await safe(() => R.setLinks({ id: p.id, ids: [...next] }), on ? 'Đã nối dự án' : 'Đã bỏ nối dự án');
    refresh(true);
  };
  const rules = lib.filter((x) => x.kind === 'rule');
  const skills = lib.filter((x) => x.kind === 'skill');
  const toggleLib = async (kind, id, on) => {
    const field = kind === 'rule' ? 'rules' : 'skills';
    const next = new Set(p[field] || []);
    if (on) next.add(id);
    else next.delete(id);
    await safe(() => R.setProjectLibrary({ id: p.id, [field]: [...next] }), on ? `Đã áp ${kind}` : `Đã gỡ ${kind}`);
    refresh(true);
  };

  const linksSection = h('section', { class: 'panel' },
    h('div', { class: 'ms-head' }, h('h3', { text: '🔗 Nối với dự án khác (đọc nội dung & dùng file chéo)' })),
    h('p', { class: 'muted small-text', text: 'Chọn các dự án muốn nối. Các luồng AI của dự án này sẽ tự đọc được tóm tắt, thư mục và file của dự án đã nối (và chép file sang dùng được ngay).' }),
    others.length ? h('div', { class: 'chips' }, others.map((x) => h('label', { class: 'inline check small-text badge' },
      h('input', { type: 'checkbox', checked: curLinks.has(x.id), onchange: (e) => toggleLink(x.id, e.target.checked) }), ` ${x.name}`)))
      : h('p', { class: 'muted small-text', text: 'Cần có ít nhất 2 dự án để nối với nhau.' }));

  const linkedCards = linkedRep.map((r) => h('section', { class: 'panel' },
    h('div', { class: 'ms-head' },
      h('h3', { text: `🔗 ${r.name}` }),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => go({ name: 'project', id: r.id, tab: 'threads' }) }, 'Mở dự án'),
        r.workdir ? h('button', { class: 'small', onclick: () => R.openLinkedPath({ id: p.id, otherId: r.id, file: r.workdir }) }, 'Mở thư mục') : null,
        h('button', { class: 'small', onclick: () => toggleLink(r.id, false) }, 'Bỏ nối'))),
    r.goal ? h('p', { class: 'muted small-text', text: r.goal }) : null,
    r.workdir ? h('div', { class: 'muted small-text path', text: r.workdir }) : null,
    r.files.length ? h('ul', { class: 'plain small-text' }, r.files.slice(0, 20).map((f) => h('li', { class: 'bridge-row' },
      h('div', {}, h('span', { class: 'badge', text: f.source }), ' ', h('button', { class: 'link', onclick: () => R.openLinkedPath({ id: p.id, otherId: r.id, file: f.path }) }, f.rel), h('span', { class: 'muted', text: ` · ${fmtBytes(f.size)}` })),
      h('button', { class: 'small', title: 'Chép file này vào thư mục tài nguyên của dự án hiện tại', onclick: () => safe(() => R.copyLinkedFile({ id: p.id, otherId: r.id, file: f.path }), `Đã chép "${f.rel}" sang dự án này`).then(() => refresh(true)) }, '📋 Chép sang dự án này'))))
      : h('p', { class: 'muted small-text', text: 'Dự án này chưa có file nào.' })));

  const libSection = h('section', { class: 'panel' },
    h('div', { class: 'ms-head' },
      h('h3', { text: '📚 Rule & Skill áp dụng cho dự án này' }),
      h('div', { class: 'row' },
        h('button', { class: 'small primary', onclick: () => extractLibraryDialog(p.id, () => refresh(true)) }, '💡 Đúc rút từ dự án này → Kho'),
        h('button', { class: 'small', onclick: () => go({ name: 'library' }) }, 'Mở Kho Rule & Skill'))),
    h('p', { class: 'muted small-text', text: 'Tick để áp nhanh từ kho chung. Rule được AI tuân thủ ngay; Skill chỉ đưa tên + mô tả ngắn để AI tự đọc khi cần (tiết kiệm token).' }),
    h('div', { class: 'two-col' },
      h('div', {}, h('b', { class: 'small-text', text: '📏 Rules' }),
        rules.length ? h('ul', { class: 'plain small-text' }, rules.map((r) => h('li', {}, h('label', { class: 'inline check', title: r.description || '' },
          h('input', { type: 'checkbox', checked: (p.rules || []).includes(r.id), onchange: (e) => toggleLib('rule', r.id, e.target.checked) }), ` ${r.title}`))))
          : h('p', { class: 'muted small-text', text: 'Chưa có Rule nào trong kho.' })),
      h('div', {}, h('b', { class: 'small-text', text: '🧩 Skills' }),
        skills.length ? h('ul', { class: 'plain small-text' }, skills.map((s) => h('li', {}, h('label', { class: 'inline check', title: s.description || '' },
          h('input', { type: 'checkbox', checked: (p.skills || []).includes(s.id), onchange: (e) => toggleLib('skill', s.id, e.target.checked) }), ` ${s.title}`, s.description ? h('span', { class: 'muted', text: ` — ${s.description}` }) : null))))
          : h('p', { class: 'muted small-text', text: 'Chưa có Skill nào trong kho.' }))));

  fill(body, linksSection, ...linkedCards, libSection);
}
