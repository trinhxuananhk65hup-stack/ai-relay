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

// ---------- 🧰 Kho AI, Kho API Key & Công cụ chạy nền ----------
let advToolsOpen = false;
let apiKeySearch = '';

function apiKeyDialog(existing = null, presetService = '') {
  const suggestions = S.apiKeyMeta?.suggestions || [];
  const existingServices = [...new Map((S.apiKeys || []).map((k) => [k.service, { id: k.service, label: k.serviceLabel }])).values()];
  const allOptions = [...suggestions];
  for (const es of existingServices) {
    if (!allOptions.some((x) => x.id === es.id || x.label.toLowerCase() === es.label.toLowerCase())) {
      allOptions.push({ id: es.id, label: es.label });
    }
  }
  const listId = 'api-service-suggestions';
  const dl = h('datalist', { id: listId }, allOptions.map((s) => h('option', { value: s.label })));
  const serviceInp = h('input', {
    type: 'text',
    list: listId,
    value: existing?.serviceLabel || presetService || '',
    placeholder: 'VD: OpenAI (ChatGPT), Google Gemini, ElevenLabs, Kling AI, HeyGen…',
  });
  const labelInp = h('input', {
    type: 'text',
    value: existing?.label || '',
    placeholder: 'VD: Key cá nhân, Key công ty #1, Dự phòng 2…',
  });
  const valInp = h('input', {
    type: 'password',
    value: '',
    placeholder: existing ? 'Để trống nếu giữ nguyên key đã mã hoá cũ' : 'Dán giá trị API key (sk-..., AIza..., ...)',
  });
  valInp.setAttribute('autocomplete', 'off');
  const toggleEye = h('button', {
    type: 'button',
    class: 'small',
    title: 'Hiện / ẩn key',
    onclick: () => { valInp.type = valInp.type === 'password' ? 'text' : 'password'; },
  }, '👁');
  const stateSel = h('select', {},
    h('option', { value: 'ready', selected: (existing?.state || 'ready') === 'ready' }, '🟢 Sẵn sàng'),
    h('option', { value: 'near', selected: existing?.state === 'near' }, '🟠 Gần hết'),
    h('option', { value: 'exhausted', selected: existing?.state === 'exhausted' }, '🔴 Hết hạn mức'));
  const baseUrlInp = h('input', {
    type: 'text',
    value: existing?.baseUrl || '',
    placeholder: 'Tuỳ chọn — VD: https://openrouter.ai/api/v1 hoặc proxy riêng',
  });
  const noteInp = h('input', {
    type: 'text',
    value: existing?.note || '',
    placeholder: 'Tuỳ chọn — VD: Gói $20/tháng, dùng cho tạo video…',
  });
  const defChk = h('input', { type: 'checkbox', checked: existing ? !!existing.isDefault : false });

  openModal(existing ? `Sửa API key: ${existing.label}` : '🔑 Thêm API key mới', [
    dl,
    h('label', {}, 'Ứng dụng / Dịch vụ ', h('span', { class: 'hint', text: '(chọn gợi ý hoặc gõ bất kỳ app nào — không giới hạn)' })), serviceInp,
    h('label', {}, 'Tên gợi nhớ cho key ', h('span', { class: 'hint', text: '(giúp phân biệt khi 1 app có nhiều key)' })), labelInp,
    h('label', {}, 'Giá trị API key ', h('span', { class: 'hint', text: '(mã hoá trong macOS Keychain)' })),
    h('div', { class: 'inline' }, valInp, toggleEye),
    h('label', {}, 'Trạng thái hạn mức'), stateSel,
    h('label', {}, 'Base URL ', h('span', { class: 'hint', text: '(tuỳ chọn)' })), baseUrlInp,
    h('label', {}, 'Ghi chú ', h('span', { class: 'hint', text: '(tuỳ chọn)' })), noteInp,
    h('label', { class: 'inline check', style: 'margin-top:8px' }, defChk, ' Đặt làm key chính (★) cho dịch vụ này'),
  ], [
    existing ? h('button', { class: 'danger', onclick: async () => {
      if (!confirm(`Xoá API key "${existing.label}" (${existing.serviceLabel}) khỏi Keychain?`)) return;
      await safe(() => R.removeApiKey(existing.id), 'Đã xoá API key');
      closeModal();
      refresh(true);
    } }, 'Xoá') : null,
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const ok = await safe(() => R.saveApiKey({
        id: existing?.id || null,
        service: serviceInp.value,
        label: labelInp.value,
        value: valInp.value,
        state: stateSel.value,
        isDefault: defChk.checked,
        baseUrl: baseUrlInp.value,
        note: noteInp.value,
      }), existing ? 'Đã cập nhật API key' : 'Đã lưu API key (mã hoá Keychain)');
      if (ok) {
        closeModal();
        refresh(true);
      }
    } }, 'Lưu'),
  ]);
}

function apiVaultSection(el) {
  const all = S.apiKeys || [];
  const meta = S.apiKeyMeta || {};
  const q = apiKeySearch.trim().toLowerCase();
  const filtered = q
    ? all.filter((k) => [k.serviceLabel, k.service, k.label, k.note, k.baseUrl].join(' ').toLowerCase().includes(q))
    : all;
  const groups = new Map();
  for (const k of filtered) {
    if (!groups.has(k.service)) groups.set(k.service, { label: k.serviceLabel || k.service, keys: [] });
    groups.get(k.service).keys.push(k);
  }
  const totalServices = new Set(all.map((k) => k.service)).size;

  const searchInp = all.length > 3 ? h('input', {
    type: 'search',
    class: 'api-search',
    value: apiKeySearch,
    placeholder: 'Tìm theo tên app hoặc tên key…',
    oninput: (e) => {
      apiKeySearch = e.target.value;
      toolsPage(el);
    },
  }) : null;

  const body = !all.length
    ? h('p', { class: 'muted small-text', text: 'Chưa lưu API key nào. Bấm "+ Thêm API key" để lưu key của bất kỳ app nào (OpenAI, Gemini, Anthropic, ElevenLabs, Kling, OpenRouter…). Một app có thể lưu nhiều key, chuyển key chính chỉ bằng 1 bấm.' })
    : !groups.size
      ? h('p', { class: 'muted small-text', text: 'Không tìm thấy API key nào khớp từ khoá.' })
      : h('div', { class: 'ai-grid' }, [...groups].map(([, g]) => h('section', { class: 'panel ai-group' },
        h('div', { class: 'ms-head' },
          h('h3', { text: g.label }),
          h('span', { class: 'badge', text: `${g.keys.length} key` }),
          h('button', { class: 'small', title: `Thêm key mới cho ${g.label}`, onclick: () => apiKeyDialog(null, g.label) }, '+ Key')),
        h('div', { class: 'ai-acc-list' }, g.keys.map((k) => {
          const stSel = h('select', {
            class: `small-select tok-${k.state || 'ready'}`,
            title: 'Trạng thái hạn mức của key này',
            onchange: async (e) => {
              await safe(() => R.setApiKeyState({ id: k.id, state: e.target.value }));
              refresh(true);
            },
          },
          h('option', { value: 'ready', selected: (k.state || 'ready') === 'ready' }, '🟢 Sẵn sàng'),
          h('option', { value: 'near', selected: k.state === 'near' }, '🟠 Gần hết'),
          h('option', { value: 'exhausted', selected: k.state === 'exhausted' }, '🔴 Hết'));

          return h('div', { class: 'ai-acc-row' },
            h('div', { class: 'ai-acc-top' },
              h('button', {
                class: 'star-btn' + (k.isDefault ? ' active' : ''),
                title: k.isDefault ? 'Key chính (mặc định) cho dịch vụ này' : 'Bấm để đặt làm key chính cho dịch vụ này',
                onclick: async () => {
                  if (k.isDefault) return;
                  await safe(() => R.setDefaultApiKey(k.id), `Đã đặt "${k.label}" làm key chính cho ${g.label}`);
                  refresh(true);
                },
              }, k.isDefault ? '★' : '☆'),
              h('div', { class: 'col-name', title: [k.note, k.baseUrl].filter(Boolean).join('\n') },
                h('div', { class: 'acct-email', text: k.label }),
                h('div', { class: 'col-email mono', text: k.masked || '••••' })),
              h('div', { class: 'row', style: 'flex-wrap:nowrap' },
                stSel,
                h('button', {
                  class: 'small',
                  title: 'Sao chép API key vào clipboard',
                  onclick: () => safe(() => R.copyApiKey(k.id), `Đã sao chép key "${k.label}"`),
                }, '📋'),
                h('button', { class: 'small', title: 'Sửa / xoá API key', onclick: () => apiKeyDialog(k) }, '✎'))),
            (k.note || k.baseUrl) ? h('div', { class: 'muted small-text', style: 'padding-left:24px', text: [k.note, k.baseUrl].filter(Boolean).join(' · ') }) : null);
        })))));

  return h('section', { class: 'panel', style: 'margin-top:14px' },
    h('div', { class: 'ms-head' },
      h('h3', { text: '🔑 Kho API Key' }),
      all.length ? h('span', { class: 'badge', text: `${all.length} key · ${totalServices} app` }) : null,
      h('div', { class: 'row' },
        searchInp,
        h('button', { class: 'primary small', onclick: () => apiKeyDialog() }, '+ Thêm API key'))),
    h('p', { class: 'muted small-text', text: meta.secretsOk !== false
      ? 'Lưu không giới hạn app và nhiều key trên mỗi app. Key được mã hoá bằng macOS Keychain — không bao giờ vào bản sao lưu hay gửi cho AI.'
      : '⚠️ Keychain chưa sẵn sàng, chưa lưu được API key.' }),
    body);
}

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

  const advDetails = h('details', { style: 'margin-top:14px' },
    h('summary', { class: 'small-text' }, h('b', { text: '⚙️ Nâng cao: Công cụ chạy nền tự động (CLI) — không bắt buộc' })),
    h('p', { class: 'muted small-text', text: 'Chỉ dùng khi bạn muốn NuaXospt tự chạy lệnh ngầm trong tab "⚡ Chạy song song". Nếu bạn tự mở app AI (Antigravity, Claude, ChatGPT, Gemini…) để làm việc hàng ngày thì có thể bỏ qua mục này.' }),
    cards);
  advDetails.open = advToolsOpen;
  advDetails.addEventListener('toggle', () => { advToolsOpen = advDetails.open; });

  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' },
      h('h2', { text: '🤖 Kho AI' }),
      h('div', { class: 'row' },
        h('button', { class: 'primary small', onclick: () => accountDialog() }, '+ Tài khoản AI'),
        h('button', { class: 'small', onclick: () => appDialog(null, { defaultBridge: 'mcp' }) }, '+ Thêm app AI'),
        h('button', { class: 'small', onclick: () => mcpSnippetDialog() }, '📋 Cấu hình MCP chuẩn'))),
    aiView(),
    apiVaultSection(el),
    advDetails));
}

function toolDialog(t, el) {
  const meta = TOOLS_CACHE.meta;
  const label = h('input', { type: 'text', value: t?.label || '', placeholder: 'Ví dụ: Midjourney, Leonardo, Kling, ElevenLabs…' });
  const caps = h('div', { class: 'chips' }, Object.entries(meta.capabilities).map(([k, v]) => h('label', { class: 'inline check small-text' },
    h('input', { type: 'checkbox', value: k, checked: !!t?.capabilities?.includes(k) }), ` ${CAP_ICON[k]} ${v}`)));
  const appSel = h('select', {}, h('option', { value: '' }, '(không dán vào app)'), Object.values(S.kinds).map((k) => h('option', { value: k.id, selected: t?.app === k.id }, k.label)));
  const apiSel = h('select', {}, h('option', { value: '' }, '(không dùng API)'), Object.entries(meta.providers).map(([k, v]) => h('option', { value: k, selected: t?.api === k }, v.label)));
  openModal(t ? `Công cụ: ${t.label}` : 'Thêm công cụ', [
    h('label', {}, 'Tên công cụ'), label,
    h('label', {}, 'Năng lực'), caps,
    h('label', {}, 'Dán vào app ', h('span', { class: 'hint', text: '(app/web để NuaXospt mở và dán lời nhắn; thêm app mới trong Cài đặt → Ứng dụng AI)' })), appSel,
    h('label', {}, 'API ', h('span', { class: 'hint', text: '(nhà cung cấp hỗ trợ sẵn; nhập key ở Kho AI)' })), apiSel,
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
      const data = { label: label.value, capabilities: [...caps.querySelectorAll('input:checked')].map((i) => i.value), app: appSel.value || null, api: apiSel.value || null };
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

// ---------- thanh tiêu đề: Rảnh tay + Dừng tất cả (khi có việc đang chạy) ----------
function renderTopStatus() {
  const box = $('#top-status');
  if (!box || !S) return;
  const r = S.running || {};
  const busy = (r.processes || 0) + (r.chats || 0) + (r.jobs || 0);
  const ap = S.autopilot || {};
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
    busy ? h('button', { class: 'small stop-btn active', title: 'Dừng ngay mọi luồng và việc đang chạy', onclick: async () => {
      if (!confirm('Dừng tất cả việc đang chạy?')) return;
      const x = await safe(() => R.stopAll());
      if (x) toast(`Đã dừng ${x.processes} tiến trình, huỷ ${x.jobs} việc`);
      refresh(true);
    } }, `⏹ Dừng tất cả (${busy})`) : null);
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
    const t = await safe(() => R.createThread({ id: p.id, title: title.value || null, toolId: tool.value, isolate: iso.checked, message: msg.value }), 'Đã mở luồng');
    if (t) onDone(t);
  };
  msg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) create(); });
  return h('div', { class: 'panel new-thread' },
    h('h3', { text: '➕ Luồng mới' }),
    h('p', { class: 'muted small-text', text: 'Mỗi luồng chạy song song với các luồng khác. Mẹo: dán danh sách nhiều việc (1. ... 2. ... 3. ...) và để trống tên luồng để NuaXospt tự tách thành nhiều luồng chạy song song (0 token).' }),
    title,
    h('div', { class: 'row', style: 'margin-top:8px' }, tool),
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


// ---------- Các tab gộp gọn gàng (v0.7) ----------
function filesAndAssetsTab(body, p) {
  const sub = view.sub === 'assets' ? 'assets' : 'folders';
  const inner = h('div', { class: 'tab-body' });
  fill(body,
    h('div', { class: 'chips' }, [
      ['folders', '📁 Thư mục trên máy'],
      ['assets', '🖼️ Tài nguyên & kết quả'],
    ].map(([k, label]) => h('button', { class: 'small' + (sub === k ? ' active' : ''), onclick: () => go({ ...view, sub: k }) }, label))),
    inner);
  if (sub === 'assets') assetsTab(inner, p);
  else filesTab(inner, p);
}

function parallelHubTab(body, p) {
  const sub = ['threads', 'jobs', 'results'].includes(view.sub) ? view.sub : 'threads';
  const inner = h('div', { class: 'tab-body' });
  fill(body,
    h('div', { class: 'chips' }, [
      ['threads', '💬 Luồng song song'],
      ['jobs', `🔧 Việc con${p.openJobs ? ` (${p.openJobs})` : ''}`],
      ['results', '🏁 Kết quả (KET-QUA.md)'],
    ].map(([k, label]) => h('button', { class: 'small' + (sub === k ? ' active' : ''), onclick: () => go({ ...view, sub: k }) }, label))),
    inner);
  if (sub === 'jobs') jobsTab(inner, p);
  else if (sub === 'results') resultsTab(inner, p);
  else threadsTab(inner, p);
}

function historyAndDocsTab(body, p) {
  const sub = view.sub === 'backup' ? 'backup' : 'docs';
  const inner = h('div', { class: 'tab-body' });
  fill(body,
    h('div', { class: 'chips' }, [
      ['docs', '📄 Bàn giao, Quyết định & Nhật ký'],
      ['backup', '🕘 Mốc lịch sử sao lưu'],
    ].map(([k, label]) => h('button', { class: 'small' + (sub === k ? ' active' : ''), onclick: () => go({ ...view, sub: k }) }, label))),
    inner);
  if (sub === 'backup') historyTab(inner, p);
  else docsTab(inner, p);
}

// ---------- 📥 Đưa dự án & chắt lọc file bản mới nhất từ MỌI nguồn AI về NuaXospt ----------
function normalizePreviewPath(raw) {
  let s = String(raw || '').trim().replace(/\\/g, '/').replace(/^[`"']+|[`"':]+$/g, '').replace(/^(?:\.\/|\/)+/, '');
  if (!s) return null;
  const parts = s.split('/').filter(Boolean);
  const junkDirs = new Set(['.DS_Store', '__MACOSX', 'Thumbs.db', 'node_modules', '.git', 'dist', 'build', 'out', '.next', '.cache', 'coverage', '__pycache__', '.venv', 'venv', 'tmp', 'temp']);
  if (parts.some((seg) => junkDirs.has(seg) || seg === '..')) return null;
  const base = parts[parts.length - 1];
  if (/\.(?:log|tmp|temp|bak|old|orig|rej|swp|swo|crdownload|download|part)$/i.test(base)) return null;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  const stem = base.slice(0, dot);
  const ext = base.slice(dot);
  if (/(?:^|[-_.])(?:old|bak|backup|draft|nhap|ban-nhap|loi|bi-loi|broken|failed|deprecated|obsolete|trash|temp|tmp)(?:[-_.]?\d*)?$/i.test(stem)) return null;
  const dir = parts.slice(0, -1).join('/');
  let m = stem.match(/^(.+?)\s+\((\d+)\)$/) || stem.match(/^(.+?)[-_](?:v|ver|rev|lan|sua-lan)[-_]?(\d+)$/i) || stem.match(/^(.+?)[-_](?:final|chot|moi-nhat|latest)$/i);
  const canonBase = m ? `${m[1].trim()}${ext}` : base;
  return dir ? `${dir}/${canonBase}` : canonBase;
}

function previewExtractedFileNames(text) {
  const src = String(text || '');
  const found = new Set();
  const markerRe = /^===\s*FILE:\s*([^\n=]+?)\s*===/gim;
  let m;
  while ((m = markerRe.exec(src)) !== null) {
    const p = normalizePreviewPath(m[1]);
    if (p) found.add(p);
  }
  const simpleFenceRe = /```([^\n`]*)\r?\n[\s\S]*?```/g;
  const validExt = /^(?:[\w.-]+\/)*[\w.-]+\.[a-z0-9]{1,10}$/i;
  while ((m = simpleFenceRe.exec(src)) !== null) {
    const info = String(m[1] || '').trim();
    const tok = info.split(/[\s:]+/).find((t) => validExt.test(t));
    if (tok) {
      const p = normalizePreviewPath(tok);
      if (p) found.add(p);
      continue;
    }
    const prevLine = (src.slice(0, m.index).trimEnd().split(/\r?\n/).pop() || '')
      .replace(/^(?:#{1,6}|\*+|[-•]|\d+[.)])\s*/, '')
      .replace(/^(?:File|Tệp|Đường dẫn|Path)\s*:\s*/i, '')
      .replace(/[*`:]+$/g, '')
      .replace(/^[*`]+/g, '')
      .trim();
    if (validExt.test(prevLine)) {
      const p = normalizePreviewPath(prevLine);
      if (p) found.add(p);
    }
  }
  return [...found];
}

function buildOnlineFilesCollector(selectedPaths) {
  const listEl = h('div', { class: 'chips', style: 'margin-top:6px' });
  const dlBox = h('div', { style: 'margin-top:6px' });

  const redrawSelected = () => {
    const arr = [...selectedPaths];
    if (!arr.length) {
      fill(listEl);
      return;
    }
    fill(listEl, arr.map((fp) => {
      const base = fp.split(/[\\/]/).pop();
      const isZip = base.toLowerCase().endsWith('.zip');
      return h('span', { class: 'badge ok', title: fp },
        `${isZip ? '📦 (tự giải nén) ' : '📎 '}${base} `,
        h('button', {
          class: 'link',
          style: 'padding:0 2px',
          onclick: () => { selectedPaths.delete(fp); redrawSelected(); },
        }, '×'));
    }));
  };

  const dz = h('div', { class: 'dropzone' },
    h('p', {},
      h('b', { text: '📦 Gom file từ bản Online vào thư mục dự án: ' }),
      'kéo-thả vào đây ảnh, video, file kịch bản, mã nguồn hoặc gói ',
      h('code', { text: '.zip' }),
      ' tải từ AI online (gói .zip sẽ tự giải nén sạch vào thư mục dự án).'),
    h('div', { class: 'row' },
      h('button', {
        type: 'button',
        class: 'small',
        onclick: async () => {
          const picked = await safe(() => R.pickImportFiles());
          for (const f of picked || []) selectedPaths.add(f);
          redrawSelected();
        },
      }, '📎 Chọn file / gói .zip…'),
      h('button', {
        type: 'button',
        class: 'small',
        onclick: async () => {
          const recent = await safe(() => R.scanRecentDownloads());
          if (!recent?.length) {
            fill(dlBox, h('p', { class: 'muted small-text', text: 'Không thấy file mới tải trong thư mục Downloads 72 giờ qua.' }));
            return;
          }
          fill(dlBox,
            h('div', { class: 'muted small-text', style: 'margin-bottom:4px', text: 'Chọn nhanh các file bạn vừa bấm tải về trong Downloads:' }),
            h('ul', { class: 'plain small-text', style: 'max-height:140px;overflow-y:auto' }, recent.slice(0, 15).map((item) => {
              const chk = h('input', {
                type: 'checkbox',
                checked: selectedPaths.has(item.path),
                onchange: (e) => {
                  if (e.target.checked) selectedPaths.add(item.path);
                  else selectedPaths.delete(item.path);
                  redrawSelected();
                },
              });
              return h('li', {}, h('label', { class: 'inline check' },
                chk,
                ` ${item.isZip ? '📦 ' : '📄 '}${item.name}`,
                h('span', { class: 'muted', text: ` · ${ago(item.mtime)}` })));
            })));
        },
      }, '📥 Quét file vừa tải (Downloads)')),
    listEl,
    dlBox);

  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drop'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drop'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drop');
    for (const file of e.dataTransfer?.files || []) {
      const fp = R.pathForFile(file);
      if (fp) selectedPaths.add(fp);
    }
    redrawSelected();
  });

  return dz;
}

async function onlineFilesOnlyDialog(project) {
  const selectedPaths = new Set();
  const collector = buildOnlineFilesCollector(selectedPaths);
  openModal(`📦 Gom file / .zip từ AI online vào "${project.name}"`, [
    h('p', { class: 'muted small-text', text: project.workdir
      ? `Mọi file và gói .zip chọn bên dưới sẽ được giải nén / chép thẳng vào thư mục dự án: ${project.workdir}`
      : 'Dự án chưa có thư mục — NuaXospt sẽ tự tạo thư mục dự án mới để chứa toàn bộ file.' }),
    collector,
  ], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      if (!selectedPaths.size) return toast('Hãy chọn hoặc kéo vào ít nhất 1 file / gói .zip', true);
      const r = await safe(() => R.ingestProjectFiles({ id: project.id, paths: [...selectedPaths], autoCreateWorkdir: true }));
      if (r) {
        toast(`Đã ghép ${r.imported.length} file vào ${r.workdir}`);
        folderCache = { id: null };
        closeModal();
        refresh(true);
      }
    } }, '✓ Ghép vào thư mục dự án'),
  ]);
}

async function importDialog(defaultTargetProjectId = null) {
  const wsRoot = (await safe(() => R.defaultWorkspaceRoot())) || '~/NuaXospt/workspace';
  const allApps = Object.values(S.kinds).filter((k) => k.id !== 'other');
  const usedKinds = [...new Set((S.accounts || []).map((a) => a.kind).filter((k) => S.kinds[k] && k !== 'other'))];
  const otherApps = allApps.filter((a) => !usedKinds.includes(a.id));

  let picked = usedKinds[0] || allApps[0]?.id || 'chatgpt'; // id app AI, 'custom-once', hoặc 'folder'
  let customSourceName = '';
  const selectedExternalPaths = new Set();

  const hasWorkingBridge = (kind) => {
    const ap = S.kinds[kind];
    if (!ap || ap.bridge === 'none') return false;
    const st = S.integrations?.[kind];
    return st ? !!st.installed : ap.bridge === 'mcp';
  };

  const optionLabel = (k) => {
    const ap = S.kinds[k];
    if (!ap) return k;
    return `🤖 ${ap.label}${hasWorkingBridge(k) ? ' — tự hút 1 chạm' : ''}`;
  };

  const sourceSel = h('select', {},
    usedKinds.length ? h('optgroup', { label: 'Đang dùng trên máy của bạn' },
      usedKinds.map((k) => h('option', { value: k, selected: picked === k }, optionLabel(k)))) : null,
    otherApps.length ? h('optgroup', { label: 'Công cụ AI phổ biến khác' },
      otherApps.map((a) => h('option', { value: a.id, selected: picked === a.id && !usedKinds.includes(a.id) }, optionLabel(a.id)))) : null,
    h('optgroup', { label: 'Nguồn khác & Mở rộng không giới hạn' },
      h('option', { value: 'custom-once' }, '✨ Công cụ AI lạ / mới (tự gõ tên ngay)…'),
      h('option', { value: 'folder' }, '📁 Từ thư mục dự án có sẵn trên máy'),
      h('option', { value: '__add_app__' }, '➕ Thêm hẳn công cụ AI mới vào danh sách…')));

  const targetSel = h('select', {},
    h('option', { value: '' }, '➕ Tạo thành dự án mới'),
    S.projects.map((p) => h('option', { value: p.id, selected: p.id === defaultTargetProjectId }, `Ghép vào dự án đang có: ${p.name}`)));
  const newName = h('input', { type: 'text', placeholder: 'Để trống = tự đặt tên theo nội dung' });
  const nameWrap = h('div', {}, h('label', {}, 'Tên dự án mới (không bắt buộc)'), newName);

  const workdirInp = h('input', {
    type: 'text',
    placeholder: `Để trống = tự tạo thư mục mới trong ${wsRoot}/<tên-dự-án>`,
  });
  const folderRow = h('div', { style: 'margin-top:8px' },
    h('label', {}, 'Thư mục dự án trên máy ', h('span', { class: 'hint', text: '(nơi chứa toàn bộ code, kịch bản, ảnh, .zip rút trích về)' })),
    h('div', { class: 'inline' },
      workdirInp,
      h('button', { type: 'button', class: 'small', onclick: async () => { const d = await safe(() => R.pickFolder()); if (d) workdirInp.value = d; } }, '📁 Chọn thư mục…')));

  const contentBox = h('div', { class: 'tab-body', style: 'margin-top:10px' });

  const renderPasteAndFilesPanel = async (sourceLabel, appObj = null) => {
    const targetProjectId = targetSel.value || null;
    const prompt = await safe(() => R.importChatPrompt({ mode: 'paste', targetProjectId, newName: newName.value.trim(), copy: false }));
    const pasted = h('textarea', {
      placeholder: `Dán câu trả lời từ ${sourceLabel} (hoặc copy thẳng nội dung kịch bản / code / cuộc trò chuyện) vào đây…`,
    });
    pasted.style.minHeight = '115px';
    const excludedSet = new Set();
    const detectedInfo = h('div', { class: 'small-text hidden', style: 'margin-top:6px' });
    const redrawDetected = () => {
      const files = previewExtractedFileNames(pasted.value);
      if (!files.length) {
        detectedInfo.classList.add('hidden');
        fill(detectedInfo);
        return;
      }
      detectedInfo.classList.remove('hidden');
      fill(detectedInfo,
        h('div', { class: 'ok-text', style: 'margin-bottom:4px', text: `✓ Đã chắt lọc ${files.length} file bản mới nhất (tự gộp bản sửa nhiều lần & bỏ nháp/lỗi). Bỏ tick file nào bạn không muốn lấy:` }),
        h('div', { class: 'chips' }, files.map((fp) => h('label', { class: 'inline check badge' },
          h('input', {
            type: 'checkbox',
            checked: !excludedSet.has(fp),
            onchange: (e) => {
              if (e.target.checked) excludedSet.delete(fp);
              else excludedSet.add(fp);
            },
          }),
          ` ${fp}`))));
    };
    pasted.addEventListener('input', redrawDetected);

    const customNameInp = picked === 'custom-once' ? h('input', {
      type: 'text',
      value: customSourceName,
      placeholder: 'Nhập tên công cụ AI (VD: Hailuo, Genspark, Minimax, Devin, Coze…)',
      oninput: (e) => { customSourceName = e.target.value; },
    }) : null;

    const collector = buildOnlineFilesCollector(selectedExternalPaths);

    return h('div', { class: 'panel' },
      customNameInp ? h('div', { style: 'margin-bottom:8px' }, h('label', {}, 'Tên nguồn AI mới / lạ'), customNameInp) : null,
      h('div', { class: 'row small-text', style: 'justify-content:space-between' },
        h('span', {}, h('b', { text: 'Bước 1: ' }), `Chắt lọc tóm tắt & bản chốt mới nhất của các file quan trọng từ ${sourceLabel}`),
        h('div', { class: 'row' },
          appObj && (appObj.appName || appObj.url) ? h('button', {
            type: 'button',
            class: 'small',
            onclick: async () => {
              const r = await safe(() => R.sendImportPromptToApp({ appId: appObj.id, text: prompt }));
              if (r?.ok) toast(`Đã gửi lệnh chắt lọc bản mới nhất sang ${appObj.label}. Copy câu trả lời dán vào ô bên dưới nhé!`);
              else toast('Đã sao chép câu lệnh — hãy mở chat AI online và dán Cmd+V.');
            },
          }, `💬 Gửi sang ${appObj.label}`) : null,
          h('button', {
            type: 'button',
            class: 'small',
            onclick: () => R.copy(prompt || '').then(() => toast('Đã sao chép câu lệnh chắt lọc bản mới nhất — dán Cmd+V vào chat AI đang mở!')),
          }, '📋 Chép câu lệnh chắt lọc file'))),
      h('div', { style: 'margin-top:6px' }, pasted, detectedInfo),
      collector,
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', {
          type: 'button',
          class: 'primary',
          onclick: async () => {
            const agentLabel = picked === 'custom-once' ? (customSourceName.trim() || 'AI khác') : sourceLabel;
            const p = await safe(() => R.importFromMarkdown({
              text: pasted.value,
              targetProject: targetSel.value || null,
              name: newName.value.trim(),
              workdir: workdirInp.value.trim() || null,
              autoCreateWorkdir: true,
              externalPaths: [...selectedExternalPaths],
              excludedFiles: [...excludedSet],
              agent: agentLabel,
            }));
            if (p) {
              const totalFiles = (p.extractedCount || 0) + (p.importedCount || 0);
              toast(totalFiles
                ? `Đã lưu dự án & ghép ${totalFiles} file bản mới nhất vào ${p.workdir}`
                : 'Đã lưu dự án vào NuaXospt');
              closeModal();
              go({ name: 'project', id: p.id, tab: 'overview' });
            }
          },
        }, '✓ Tạo dự án & Ghép các file đã chọn')));
  };

  const renderBody = async () => {
    const isExisting = !!targetSel.value;
    nameWrap.classList.toggle('hidden', isExisting);
    folderRow.classList.toggle('hidden', picked === 'folder');
    sourceSel.value = picked;

    const targetProjectId = targetSel.value || null;

    if (picked === 'folder') {
      const cat = h('select', {}, Object.entries(S.categories || {}).map(([k, v]) => h('option', { value: k, selected: k === 'code' }, v)));
      fill(contentBox,
        h('div', { class: 'panel' },
          h('p', { class: 'small-text', text: 'Chọn thư mục dự án đã có trên máy: NuaXospt tự đọc tên thư mục, README và Git để tạo dự án và gắn thư mục chính.' }),
          h('label', {}, 'Loại dự án'), cat,
          h('button', { type: 'button', class: 'primary', style: 'margin-top:10px', onclick: async () => {
            const p = await safe(() => R.importFromFolder({ name: newName.value.trim(), category: cat.value }), 'Đã tạo dự án từ thư mục');
            if (p) { closeModal(); go({ name: 'project', id: p.id, tab: 'overview' }); }
          } }, '📁 Chọn thư mục trên máy…')));
      return;
    }

    if (picked === 'custom-once') {
      fill(contentBox, await renderPasteAndFilesPanel(customSourceName.trim() || 'AI đang dùng', null));
      return;
    }

    const ap = S.kinds[picked];
    if (hasWorkingBridge(picked)) {
      const prompt = await safe(() => R.importChatPrompt({ mode: 'mcp', targetProjectId, newName: newName.value.trim(), copy: false }));
      const fallbackPanel = await renderPasteAndFilesPanel(`${ap.label} (bản Web / Online)`, ap);
      fill(contentBox,
        h('div', { class: 'panel' },
          h('p', { class: 'small-text' },
            `Mở cuộc trò chuyện đang làm dở trong app `, h('b', { text: ap.label }),
            ` trên máy, rồi bấm nút dưới đây — AI sẽ tự gom mục tiêu, tiến độ `,
            h('b', { text: 'VÀ rút trích toàn bộ file code / kịch bản / Artifacts' }),
            ` ghi thẳng vào thư mục dự án:`),
          h('div', { class: 'row', style: 'margin:10px 0' },
            h('button', { type: 'button', class: 'primary', onclick: async () => {
              const r = await safe(() => R.sendImportPromptToApp({ appId: ap.id, text: prompt }));
              if (r?.ok) {
                toast(`Đã gửi lệnh hút dự án & toàn bộ file sang ${ap.label}. Đợi vài giây dự án sẽ tự hiện!`);
                closeModal();
              } else if (r) {
                toast(r.error || `Đã sao chép câu lệnh — hãy bấm Cmd+V vào ${ap.label}.`, true);
              }
            } }, `🚀 Hút dự án & toàn bộ file từ ${ap.label}`),
            h('button', { type: 'button', class: 'small', onclick: () => R.copy(prompt || '').then(() => toast('Đã sao chép câu lệnh để bạn tự dán Cmd+V')) }, '📋 Sao chép để tự dán')),
          h('details', { style: 'margin-top:8px' },
            h('summary', { class: 'small-text' }, h('b', { text: `🌐 Dự án cũ đang nằm trên ${ap.label} bản Online / có kèm ảnh, video, gói .zip tải về? Bấm vào đây` })),
            h('div', { style: 'margin-top:8px' }, fallbackPanel))));
    } else {
      fill(contentBox, await renderPasteAndFilesPanel(ap?.label || picked, ap));
    }
  };

  sourceSel.addEventListener('change', () => {
    if (sourceSel.value === '__add_app__') {
      sourceSel.value = picked;
      closeModal();
      appDialog(null, { defaultBridge: 'none' });
      return;
    }
    picked = sourceSel.value;
    renderBody();
  });
  targetSel.addEventListener('change', renderBody);
  newName.addEventListener('change', renderBody);

  openModal('📥 Đưa dự án & file từ AI về NuaXospt', [
    h('div', { class: 'two-col' },
      h('div', {}, h('label', {}, 'Lưu vào đâu?'), targetSel),
      nameWrap),
    h('label', { style: 'margin-top:8px' }, 'Bạn đang làm dở ở đâu?'),
    h('div', { class: 'inline' },
      sourceSel,
      h('button', { type: 'button', class: 'small', title: 'Thêm hẳn một công cụ AI mới vào danh sách cố định', onclick: () => { closeModal(); appDialog(null, { defaultBridge: 'none' }); } }, '+ Thêm AI mới')),
    folderRow,
    contentBox,
  ], [h('button', { onclick: closeModal }, 'Đóng')]);
  renderBody();
}

// ---------- 📋 Nhân bản (sao chép) dự án thành dự án khác ----------
function cloneProjectDialog(p) {
  const name = h('input', { type: 'text', value: `${p.name} (bản sao)` });
  const goal = h('input', { type: 'text', value: p.goal || '' });
  const workdir = h('input', { type: 'text', placeholder: 'Để trống hoặc chọn thư mục làm việc mới (không tự copy thư mục cũ)' });
  const copyTasks = h('input', { type: 'checkbox', checked: true });
  const resetTasks = h('input', { type: 'checkbox', checked: true });
  const copyLibrary = h('input', { type: 'checkbox', checked: true });
  const copyDecisions = h('input', { type: 'checkbox', checked: true });
  const copyState = h('input', { type: 'checkbox', checked: false });
  const copyFiles = h('input', { type: 'checkbox', checked: false });
  const linkToSource = h('input', { type: 'checkbox', checked: true });
  openModal(`📋 Nhân bản dự án "${p.name}"`, [
    h('p', { class: 'muted small-text', text: 'Tạo một dự án mới dựa trên khung, quy định và Rule/Skill của dự án này để làm đợt/phiên bản tiếp theo.' }),
    h('label', {}, 'Tên dự án mới'), name,
    h('label', {}, 'Mục tiêu'), goal,
    h('label', {}, 'Thư mục làm việc mới (tuỳ chọn)'),
    h('div', { class: 'inline' }, workdir, h('button', { onclick: async () => { const d = await safe(() => R.pickFolder()); if (d) workdir.value = d; } }, 'Chọn…')),
    h('label', {}, 'Sao chép những gì'),
    h('div', { class: 'ap-opts' },
      h('label', { class: 'inline check small-text' }, copyTasks, ' Khung công việc (TASKS.md)'),
      h('label', { class: 'inline check small-text' }, resetTasks, ' Đặt lại toàn bộ công việc thành chưa xong (để làm đợt mới)'),
      h('label', { class: 'inline check small-text' }, copyLibrary, ' Các Rule & Skill đã áp'),
      h('label', { class: 'inline check small-text' }, copyDecisions, ' Quyết định & kinh nghiệm đã thử (DECISIONS.md)'),
      h('label', { class: 'inline check small-text' }, copyState, ' Bản bàn giao gần nhất (STATE.md)'),
      h('label', { class: 'inline check small-text' }, copyFiles, ' File trong bộ nhớ dự án (files/)'),
      h('label', { class: 'inline check small-text' }, linkToSource, ' Tự động nối với dự án gốc (để đọc nội dung & dùng file của dự án gốc)')),
  ], [
    h('button', { onclick: closeModal }, 'Huỷ'),
    h('button', { class: 'primary', onclick: async () => {
      const dst = await safe(() => R.cloneProject({
        sourceId: p.id,
        name: name.value.trim(),
        goal: goal.value.trim(),
        workdir: workdir.value.trim() || null,
        copyTasks: copyTasks.checked,
        resetTasks: resetTasks.checked,
        copyLibrary: copyLibrary.checked,
        copyDecisions: copyDecisions.checked,
        copyState: copyState.checked,
        copyFiles: copyFiles.checked,
        linkToSource: linkToSource.checked,
      }), 'Đã nhân bản dự án');
      if (dst) { closeModal(); go({ name: 'project', id: dst.id, tab: 'overview' }); }
    } }, 'Nhân bản'),
  ]);
  name.select();
}
