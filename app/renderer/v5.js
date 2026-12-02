/* Các trang mở rộng của Trung tâm chỉ huy NuaXospt:
   Kho AI & Kho API Key, Kho Rule & Skill, Nối dự án, Sao lưu, Quyền, Lịch sử, Nhập từ AI & Nhân bản dự án.
   Nạp TRƯỚC renderer.js; dùng chung tiện ích (h, fill, S, R, safe, toast, go…) của renderer.js khi chạy. */
'use strict';

// Không để cửa sổ trình duyệt tự mở file khi lỡ kéo-thả ra ngoài ô nhận.
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

// ---------- 🕘 Mốc lịch sử sao lưu của dự án ----------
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
          if (!confirm('Khôi phục dự án về mốc này?\nNuaXospt tạo một BẢN MỚI, bản hiện tại vẫn giữ nguyên.')) return;
          const id = await safe(() => R.restoreProjectAt({ projectId: p.id, commit: c.commit }), 'Đã tạo bản khôi phục');
          if (id) go({ name: 'project', id, tab: 'overview' });
        } }, 'Khôi phục về mốc này (tạo bản mới)'))),
      h('h3', { text: 'Công việc' }), h('div', { class: 'doc', text: at.tasks || '(chưa có)' }),
      h('h3', { text: 'Bàn giao' }), h('div', { class: 'doc', text: at.state || '(chưa có)' })));
  };
  fill(body,
    h('div', { class: 'panel' }, h('p', { class: 'small-text' }, 'Mỗi lần sao lưu là một mốc lịch sử. Bấm một mốc để xem lại dự án lúc đó. ',
      h('button', { class: 'link', onclick: () => go({ name: 'backup' }) }, 'Cài đặt sao lưu →'))),
    hist.length ? h('div', { class: 'panel' }, h('ul', { class: 'plain timeline' }, hist.map((c) => h('li', {},
      h('button', { class: 'link', onclick: () => show(c) }, new Date(c.at).toLocaleString('vi-VN')),
      h('span', { class: 'small-text', text: ` · ${c.message}` }),
      h('span', { class: 'muted small-text', text: ` · ${c.files.length} file thay đổi` }))))) : h('p', { class: 'muted', text: 'Chưa có mốc sao lưu nào. Bấm "Sao lưu ngay" ở trang ☁︎ Sao lưu để tạo mốc đầu tiên.' }),
    detail);
}

// ---------- 🤖 Kho AI & 🔑 Kho API Key ----------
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

function toolsPage(el) {
  if (view.name !== 'ai') return;
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' },
      h('h2', { text: '🤖 Kho AI' }),
      h('div', { class: 'row' },
        h('button', { class: 'primary small', onclick: () => accountDialog() }, '+ Tài khoản AI'),
        h('button', { class: 'small', onclick: () => appDialog(null, { defaultBridge: 'mcp' }) }, '+ Thêm app AI'),
        h('button', { class: 'small', onclick: () => mcpSnippetDialog() }, '📋 Cấu hình MCP chuẩn'))),
    aiView(),
    apiVaultSection(el)));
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
    h('p', { class: 'muted small-text', text: `Lần sao lưu gần nhất: ${b.lastBackupAt ? `${ago(b.lastBackupAt)} (${new Date(b.lastBackupAt).toLocaleString('vi-VN')})` : 'chưa có'}. Sao lưu gồm toàn bộ dự án, công việc, bàn giao, nhật ký và Kho Rule & Skill. KHÔNG bao giờ gồm API key.` }),
    h('section', { class: 'panel' }, h('h3', { text: 'Nơi lưu trữ' }),
      b.targets.length ? h('ul', { class: 'plain' }, b.targets.map((t) => {
        const r = res[t.id];
        const looksDiverged = r && !r.ok && (r.diverged || /non-fast-forward|integrate the remote changes|lịch sử sao lưu cũ/i.test(r.error || ''));
        return h('li', { class: 'bridge-row' },
          h('div', {}, h('b', { text: t.type === 'git' ? `GitHub/Git: ${t.label}` : `Thư mục: ${t.label}` }), h('div', { class: 'muted small-text path', text: t.remote || t.path }),
            r ? h('div', { class: r.ok ? 'small-text ok-text' : 'small-text state-reason', text: r.ok ? '✓ Lần gần nhất thành công' : `✗ ${r.error}` }) : null),
          h('div', { class: 'row' },
            looksDiverged && t.type === 'git' ? h('button', {
              class: 'small primary',
              onclick: async () => {
                if (!confirm('Nối tiếp dữ liệu hiện tại của máy này lên repo GitHub?\n(Toàn bộ lịch sử cũ trên GitHub vẫn được giữ nguyên trong lịch sử mốc, không bị xoá.)')) return;
                const ok = await safe(() => R.syncBackupTarget(t.id), '✓ Đã đồng bộ nối tiếp và sao lưu lên GitHub');
                if (ok) reload();
              },
            }, 'Đồng bộ nối tiếp') : null,
            h('button', { class: 'small', onclick: () => confirm('Bỏ nơi lưu trữ này? (Dữ liệu đã sao lưu ở đó vẫn giữ nguyên)') && safe(() => R.removeBackupTarget(t.id)).then(reload) }, 'Bỏ')));
      })) : h('p', { class: 'muted small-text', text: 'Chưa chọn nơi lưu trữ ngoài máy. Mốc lịch sử vẫn được ghi trên máy này.' }),
      h('label', {}, 'Thêm repo GitHub/GitLab'), h('div', { class: 'inline' }, remote, h('button', { onclick: () => remote.value.trim() && safe(() => R.addBackupTarget({ type: 'git', remote: remote.value.trim() }), 'Đã thêm').then(reload) }, 'Thêm')),
      h('label', {}, 'Thêm thư mục đồng bộ (iCloud, Google Drive, Dropbox, ổ ngoài…)'),
      h('div', { class: 'row' },
        b.cloud.map((c) => h('button', { class: 'small', onclick: () => safe(() => R.addBackupTarget({ type: 'folder', path: c.path, label: c.label }), `Đã thêm ${c.label}`).then(reload) }, `+ ${c.label}`)),
        h('button', { class: 'small', onclick: () => safe(() => R.addBackupTarget({ type: 'folder' }), 'Đã thêm').then((r) => r && reload()) }, '+ Chọn thư mục…'))),
    h('section', { class: 'panel' }, h('h3', { text: 'Tự động sao lưu' }),
      h('label', { class: 'inline check' }, auto, ' Tự sao lưu khi dự án có thay đổi'),
      h('label', {}, 'Chu kỳ kiểm tra (phút)'), interval,
      h('button', { class: 'small', style: 'margin-top:8px', onclick: () => safe(() => R.setBackupOptions({ auto: auto.checked, intervalMin: Number(interval.value) }), 'Đã lưu') }, 'Lưu')),
    b.missing.length ? h('section', { class: 'panel' }, h('h3', { text: '⚠️ Thư mục không tìm thấy trên máy này' }),
      h('p', { class: 'muted small-text', text: 'Thường gặp sau khi khôi phục sang máy mới. Chọn lại thư mục tương ứng trên máy này:' }),
      h('ul', { class: 'plain' }, b.missing.map((m) => h('li', { class: 'bridge-row' },
        h('div', {}, h('b', { text: m.projectName }), h('div', { class: 'muted small-text path', text: m.path })),
        h('button', { class: 'small primary', onclick: () => safe(() => R.replaceFolder({ id: m.projectId, folder: m.path }), 'Đã đổi thư mục').then(reload) }, 'Chọn lại…'))))) : null,
    h('section', { class: 'panel' }, h('h3', { text: 'Khôi phục trên máy mới' }),
      h('p', { class: 'muted small-text', text: 'Tải toàn bộ dự án từ bản sao lưu về máy này. Dữ liệu đang có (nếu có) được dời sang thư mục dự phòng ~/NuaXospt.truoc-khoi-phuc-…, không bị xoá.' }),
      h('div', { class: 'inline' }, restoreRemote, h('button', { onclick: async () => {
        if (!restoreRemote.value.trim() || !confirm('Khôi phục từ repo này? Dữ liệu hiện tại sẽ được dời sang thư mục dự phòng.')) return;
        const r = await safe(() => R.restoreFrom({ type: 'git', remote: restoreRemote.value.trim() }), 'Đã khôi phục');
        if (r) { await refresh(true); go({ name: 'backup' }); }
      } }, 'Khôi phục từ repo')),
      h('button', { class: 'small', style: 'margin-top:8px', onclick: async () => {
        if (!confirm('Chọn thư mục chứa nuaxospt-data.bundle (thư mục sao lưu trên Drive/ổ ngoài).')) return;
        const r = await safe(() => R.restoreFrom({ type: 'folder' }), 'Đã khôi phục');
        if (r) { await refresh(true); go({ name: 'backup' }); }
      } }, 'Khôi phục từ thư mục sao lưu…'))));
}

// ---------- 🔐 Quyền hệ thống & Tự bấm Allow ----------
async function permsPage(el, force = false) {
  const st = await safe(() => R.permissions({ force }));
  if (!st || view.name !== 'perms') return;
  const row = (key, title, why, ok, extra = null) => h('div', { class: 'bridge-row' },
    h('div', {}, h('b', { text: `${ok === true ? '✅' : ok === false ? '⛔️' : '❔'} ${title}` }), h('div', { class: 'muted small-text', text: why })),
    h('div', { class: 'row' }, extra, h('button', { class: 'small' + (ok ? '' : ' primary'), onclick: async () => {
      await safe(() => R.openPermission(key));
      setTimeout(() => { if (view.name === 'perms') permsPage(el, true); }, 800);
    } }, ok ? 'Mở cài đặt' : 'Cấp quyền')));
  const autoBtn = h('button', { class: 'small', onclick: async () => {
    const r = await safe(() => R.testAutomation());
    if (r) {
      toast(r.ok ? 'Tự động hoá hoạt động tốt' : `Chưa được: ${r.error || ''}`, !r.ok);
      permsPage(el, false);
    }
  } }, 'Thử');
  const ap = S.autopilot || {};
  const apOn = h('input', {
    type: 'checkbox',
    checked: !!ap.enabled,
    onchange: (e) => safe(() => R.setAutopilot({ enabled: e.target.checked, autoAcceptApps: e.target.checked }), e.target.checked ? 'Đã bật tự bấm Allow trong app AI' : 'Đã tắt tự bấm Allow').then(() => refresh(true)),
  });
  const apAppList = h('input', { type: 'text', value: (ap.apps || ['Claude', 'Antigravity', 'Cursor']).join(', '), placeholder: 'Claude, Antigravity, Cursor' });
  apAppList.addEventListener('change', () => safe(() => R.setAutopilot({ apps: apAppList.value }), 'Đã lưu danh sách app'));

  const needHint = !st.accessibility || !st.fullDisk;
  fill(el, h('div', { class: 'project-page' },
    h('div', { class: 'pp-head' },
      h('h2', { text: '🔐 Quyền hệ thống' }),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => permsPage(el, true) }, '↻ Kiểm tra lại'),
        h('button', { class: 'small', onclick: () => R.relaunchApp() }, '🔄 Khởi động lại app'))),
    h('p', { class: 'muted small-text', text: 'Các quyền dưới đây giúp NuaXospt đọc thư mục dự án, tự dán ngữ cảnh sang app AI khi bàn giao và tự nhận file tải về.' }),
    h('section', { class: 'panel' },
      row('accessibility', 'Trợ năng (Accessibility)', 'Cho phép NuaXospt tự dán và gửi lời nhắn bàn giao sang cửa sổ app AI.', st.accessibility),
      row('automation', 'Tự động hoá (Apple Events)', 'Điều khiển System Events / Finder mở đúng app và cửa sổ khi bạn bấm Làm tiếp.', st.automation, autoBtn),
      row('fullDisk', 'Truy cập ổ đĩa (tuỳ chọn)', 'Quét nhanh các file vừa tải trong Downloads hoặc ổ ngoài.', st.fullDisk)),
    needHint ? h('section', { class: 'panel' },
      h('h3', { text: '💡 Đã bật công tắc trên macOS nhưng vẫn báo ⛔️?' }),
      h('ol', { class: 'small-text' },
        h('li', { text: 'Khi cài đè bản mới (hoặc chuyển từ bản chạy thử sang bản /Applications), macOS vẫn giữ chữ ký của bản cũ trong danh sách.' }),
        h('li', { text: 'Trong Cài đặt hệ thống (Trợ năng / Truy cập toàn bộ ổ đĩa): chọn dòng "NuaXospt" → bấm dấu trừ (−) ở dưới để xoá dòng cũ → bấm dấu cộng (+) chọn lại /Applications/NuaXospt.app.' }),
        h('li', { text: 'Bấm "🔄 Khởi động lại app" ở góc trên để macOS áp dụng quyền mới ngay.' }))) : null,
    h('section', { class: 'panel' + (ap.enabled ? ' autopilot-on' : '') },
      h('div', { class: 'ms-head' },
        h('h3', { text: '🤖 Rảnh tay: Tự bấm Allow / Accept trên app AI (tuỳ chọn)' }),
        ap.enabled ? h('span', { class: 'badge ok', text: `Đang bật${ap.accepted ? ` · đã bấm ${ap.accepted} lần` : ''}` }) : h('span', { class: 'badge', text: 'Đang tắt' })),
      h('p', { class: 'muted small-text', text: 'Khi bạn làm việc trên Claude, Antigravity, Cursor… mà không muốn ngồi canh bấm Allow/Accept liên tục, bật tính năng này (cần quyền Trợ năng ở trên).' }),
      h('label', { class: 'inline check' }, apOn, ' Tự bấm nút Allow / Accept an toàn trong các app AI sau:'),
      h('div', { style: 'margin-top:6px' }, apAppList)),
    h('section', { class: 'panel' }, h('h3', { text: 'Cam kết an toàn dữ liệu' }),
      h('ul', { class: 'small-text' },
        h('li', { text: 'Xoá dự án trên NuaXospt KHÔNG BAO GIỜ xoá thư mục làm việc của bạn trên ổ cứng.' }),
        h('li', { text: 'API key được mã hoá bằng macOS Keychain — không bao giờ vào bản sao lưu hay gửi cho AI.' }),
        h('li', { text: 'Cầu nối MCP luôn tạo bản dự phòng (.bak-nuaxospt) trước khi ghi vào file cấu hình của app AI.' })))));
}

// ---------- Thanh trạng thái gọn trên đỉnh ----------
function renderTopStatus() {
  const box = $('#top-status');
  if (!box || !S) return;
  const ap = S.autopilot || {};
  fill(box,
    h('button', {
      class: 'small' + (ap.enabled ? ' autopilot-btn' : ''),
      title: ap.enabled ? 'Đang tự bấm Allow/Accept trong app AI. Bấm để tắt.' : 'Bật tự bấm Allow/Accept khi làm việc trên app AI',
      onclick: async () => {
        const next = !ap.enabled;
        await safe(() => R.setAutopilot({ enabled: next, autoAcceptApps: next }), next ? '🤖 Đã bật tự bấm Allow trên app AI' : 'Đã tắt tự bấm Allow');
        refresh(true);
      },
    }, ap.enabled ? `🤖 Rảnh tay: BẬT${ap.accepted ? ` (${ap.accepted})` : ''}` : '🤖 Rảnh tay'));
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
    h('p', { class: 'muted small-text', text: 'Lưu các quy tắc và kinh nghiệm đúc rút để áp nhanh cho nhiều dự án. Rule được đưa thẳng vào ngữ cảnh để AI tuân thủ ngay; Skill chỉ đưa tên + mô tả ngắn để AI đọc khi cần (tiết kiệm token).' }),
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
    }) : h('div', { class: 'panel' }, h('p', { class: 'muted', text: 'Kho đang trống. Sau khi hoàn thành một dự án, bấm "💡 Đúc rút từ dự án" hoặc "+ Tạo Rule / Skill" để lưu lại kinh nghiệm cho các dự án sau.' }))));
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
    h('p', { class: 'muted small-text', text: 'Chọn các dự án muốn nối. Khi làm dự án này, AI sẽ đọc được tóm tắt, thư mục và sử dụng/chép được file của các dự án đã nối.' }),
    others.length ? h('div', { class: 'chips' }, others.map((x) => h('label', { class: 'inline check small-text badge' },
      h('input', { type: 'checkbox', checked: curLinks.has(x.id), onchange: (e) => toggleLink(x.id, e.target.checked) }), ` ${x.name}`)))
      : h('p', { class: 'muted small-text', text: 'Cần có ít nhất 2 dự án để nối với nhau.' }));

  const linkedCards = linkedRep.map((r) => h('section', { class: 'panel' },
    h('div', { class: 'ms-head' },
      h('h3', { text: `🔗 ${r.name}` }),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => go({ name: 'project', id: r.id, tab: 'overview' }) }, 'Mở dự án'),
        r.workdir ? h('button', { class: 'small', onclick: () => R.openLinkedPath({ id: p.id, otherId: r.id, file: r.workdir }) }, 'Mở thư mục') : null,
        h('button', { class: 'small', onclick: () => toggleLink(r.id, false) }, 'Bỏ nối'))),
    r.goal ? h('p', { class: 'muted small-text', text: r.goal }) : null,
    r.workdir ? h('div', { class: 'muted small-text path', text: r.workdir }) : null,
    r.files.length ? h('ul', { class: 'plain small-text' }, r.files.slice(0, 20).map((f) => h('li', { class: 'bridge-row' },
      h('div', {}, h('span', { class: 'badge', text: f.source }), ' ', h('button', { class: 'link', onclick: () => R.openLinkedPath({ id: p.id, otherId: r.id, file: f.path }) }, f.rel), h('span', { class: 'muted', text: ` · ${fmtBytes(f.size)}` })),
      h('button', { class: 'small', title: 'Chép file này sang dự án hiện tại', onclick: () => safe(() => R.copyLinkedFile({ id: p.id, otherId: r.id, file: f.path }), `Đã chép "${f.rel}" sang dự án này`).then(() => refresh(true)) }, '📋 Chép sang dự án này'))))
      : h('p', { class: 'muted small-text', text: 'Dự án này chưa có file nào.' })));

  const libSection = h('section', { class: 'panel' },
    h('div', { class: 'ms-head' },
      h('h3', { text: '📚 Rule & Skill áp dụng cho dự án này' }),
      h('div', { class: 'row' },
        h('button', { class: 'small primary', onclick: () => extractLibraryDialog(p.id, () => refresh(true)) }, '💡 Đúc rút từ dự án này → Kho'),
        h('button', { class: 'small', onclick: () => go({ name: 'library' }) }, 'Mở Kho Rule & Skill'))),
    h('p', { class: 'muted small-text', text: 'Tick để áp nhanh từ kho chung (đồng bộ tự động ra file .nuaxospt/TIEN-DO.md trong thư mục dự án).' }),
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

// ---------- Tab Lịch sử & Nhật ký ----------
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
  const m = stem.match(/^(.+?)\s+\((\d+)\)$/) || stem.match(/^(.+?)[-_](?:v|ver|rev|lan|sua-lan)[-_]?(\d+)$/i) || stem.match(/^(.+?)[-_](?:final|chot|moi-nhat|latest)$/i);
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
      h('b', { text: '📦 Gom file chốt từ bản Online vào thư mục dự án: ' }),
      'kéo-thả ảnh, video, kịch bản, mã nguồn hoặc gói ',
      h('code', { text: '.zip' }),
      ' tải từ AI online (tự loại bỏ nháp/rác, gộp bản tải trùng và giải nén sạch vào thư mục dự án).'),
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
            h('div', { class: 'muted small-text', style: 'margin-bottom:4px', text: 'Chọn nhanh các file bản mới nhất trong Downloads (đã lọc bỏ nháp/bản cũ):' }),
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
      ? `Mọi file và gói .zip chọn bên dưới sẽ được chắt lọc bản mới nhất và ghép thẳng vào thư mục dự án: ${project.workdir}`
      : 'Dự án chưa có thư mục — NuaXospt sẽ tự tạo thư mục dự án mới để chứa file.' }),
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

async function importDialog(defaultTargetProjectId = null, defaultSourceApp = null) {
  const wsRoot = (await safe(() => R.defaultWorkspaceRoot())) || '~/NuaXospt/workspace';
  const allApps = Object.values(S.kinds).filter((k) => k.id !== 'other');
  const usedKinds = [...new Set((S.accounts || []).map((a) => a.kind).filter((k) => S.kinds[k] && k !== 'other'))];
  const otherApps = allApps.filter((a) => !usedKinds.includes(a.id));

  let picked = (defaultSourceApp && S.kinds[defaultSourceApp]) ? defaultSourceApp : (usedKinds[0] || allApps[0]?.id || 'chatgpt');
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
  const folderRow = h('div', { style: 'margin-top:8px' });
  const primaryDirOf = (proj) => proj?.workdir || proj?.folders?.find((f) => f.primary)?.path || proj?.folders?.[0]?.path || '';
  const updateFolderRow = () => {
    const existingProj = targetSel.value ? S.projects.find((p) => p.id === targetSel.value) : null;
    const lockedDir = existingProj ? primaryDirOf(existingProj) : '';
    folderRow.classList.toggle('hidden', picked === 'folder');
    if (existingProj && lockedDir) {
      workdirInp.value = '';
      fill(folderRow,
        h('label', {}, 'Thư mục dự án trên máy ', h('span', { class: 'hint', text: `(dùng luôn thư mục chính của dự án "${existingProj.name}")` })),
        h('input', { type: 'text', value: lockedDir, readonly: true, style: 'background:var(--bg-soft,#f3f2ee);color:var(--muted,#555)' }));
    } else {
      workdirInp.placeholder = existingProj
        ? `Dự án "${existingProj.name}" chưa gắn thư mục chính — chọn thư mục hoặc để trống để tự tạo tại ${wsRoot}/${existingProj.id}`
        : `Để trống = tự tạo thư mục mới trong ${wsRoot}/<tên-dự-án>`;
      fill(folderRow,
        h('label', {}, 'Thư mục dự án trên máy ', h('span', { class: 'hint', text: '(nơi chứa các file bản mới nhất rút trích về)' })),
        h('div', { class: 'inline' },
          workdirInp,
          h('button', { type: 'button', class: 'small', onclick: async () => { const d = await safe(() => R.pickFolder()); if (d) workdirInp.value = d; } }, '📁 Chọn thư mục…')));
    }
  };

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
              const r = await safe(() => R.sendImportPromptToApp({
                appId: appObj.id,
                text: prompt,
                targetProjectId: targetSel.value || null,
                newName: newName.value.trim(),
              }));
              if (r?.ok) toast(`Đã gửi lệnh chắt lọc bản mới nhất sang ${appObj.label}. Copy câu trả lời dán vào ô bên dưới nhé!`);
              else toast('Đã sao chép câu lệnh — hãy mở chat AI online và dán Cmd+V.');
            },
          }, `💬 Gửi sang ${appObj.label}`) : null,
          h('button', {
            type: 'button',
            class: 'small',
            onclick: async () => {
              await R.copy(prompt || '');
              await R.trackImportWait({
                appId: appObj?.id || picked,
                targetProjectId: targetSel.value || null,
                newName: newName.value.trim(),
              }).catch(() => {});
              toast('Đã sao chép câu lệnh chắt lọc bản mới nhất — dán Cmd+V vào chat AI đang mở!');
            },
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
        }, targetSel.value ? '✓ Ghép vào dự án & Thư mục chính' : '✓ Tạo dự án & Ghép các file đã chọn')));
  };

  const renderBody = async () => {
    const isExisting = !!targetSel.value;
    nameWrap.classList.toggle('hidden', isExisting);
    updateFolderRow();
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
      const fallbackPanel = await renderPasteAndFilesPanel(`${ap.label} (Project đám mây / Online)`, ap);
      const statusNote = h('div', { class: 'auto-status hidden', style: 'margin-top:8px' });
      const fallbackDetails = h('details', { style: 'margin-top:8px' },
        h('summary', { class: 'small-text' }, h('b', { text: `📋 Hoặc dán câu trả lời của ${ap.label} / chọn thêm ảnh, video, gói .zip tải về (dùng khi chat ở Project/Cowork đám mây hoặc Web)` })),
        h('div', { style: 'margin-top:8px' }, fallbackPanel));
      const buildMcpPrompt = () => safe(() => R.importChatPrompt({
        mode: 'mcp',
        targetProjectId: targetSel.value || null,
        newName: newName.value.trim(),
        workdir: workdirInp.value.trim(),
        copy: false,
      }));
      fill(contentBox,
        h('div', { class: 'panel' },
          h('p', { class: 'small-text' },
            `Mở cuộc trò chuyện đang làm dở trong `, h('b', { text: ap.label }),
            ` rồi bấm nút dưới đây — nếu chat có MCP dự án sẽ tự lưu thẳng; nếu đang ở Project / Cowork đám mây chưa có MCP thì ${ap.label} sẽ tự xuất sẵn nội dung chuẩn để bạn dán ngay vào ô bên dưới:`),
          h('div', { class: 'row', style: 'margin:10px 0' },
            h('button', { type: 'button', class: 'primary', onclick: async (ev) => {
              const btn = ev.currentTarget;
              btn.disabled = true;
              const beforeIds = new Set(S.projects.map((p) => p.id));
              const beforeUpdated = Object.fromEntries(S.projects.map((p) => [p.id, p.updatedAt]));
              const freshPrompt = await buildMcpPrompt();
              const r = await safe(() => R.sendImportPromptToApp({
                appId: ap.id,
                text: freshPrompt,
                targetProjectId: targetSel.value || null,
                newName: newName.value.trim(),
              }));
              btn.disabled = false;
              fallbackDetails.open = true;
              statusNote.classList.remove('hidden');
              if (r?.ok) {
                fill(statusNote, h('p', { class: 'small-text', text: `⏳ Đã gửi sang ${ap.label}! Nếu phiên chat có MCP nuaxospt, dự án sẽ tự mở ngay khi AI xử lý xong. Nếu là chat Project/Cowork đám mây không có MCP, ${ap.label} sẽ trả lời sẵn bản chắt lọc — bạn chỉ cần copy dán vào ô bên dưới.` }));
              } else {
                fill(statusNote, h('p', { class: 'small-text', text: `📋 Đã chép sẵn câu lệnh vào bộ nhớ tạm — hãy mở ${ap.label} dán (Cmd+V) và gửi.` }));
              }
              // Theo dõi tự động 90 giây: nếu AI gọi import_session qua MCP thì tự mở thẳng dự án vừa nhập!
              const t0 = Date.now();
              while (modal.open && Date.now() - t0 < 90_000) {
                await new Promise((res) => setTimeout(res, 2500));
                const st = await R.state().catch(() => null);
                if (!st || !modal.open) break;
                const created = st.projects.find((p) => !beforeIds.has(p.id));
                const updatedTarget = targetSel.value ? st.projects.find((p) => p.id === targetSel.value && p.updatedAt !== beforeUpdated[p.id]) : null;
                const hit = created || updatedTarget;
                if (hit) {
                  S = st;
                  toast(`✓ Đã tự hút dự án "${hit.name}" thành công!`);
                  closeModal();
                  go({ name: 'project', id: hit.id, tab: 'overview' });
                  break;
                }
              }
            } }, `🚀 Hút dự án & file chốt từ ${ap.label}`),
            h('button', { type: 'button', class: 'small', onclick: async () => {
              const freshPrompt = await buildMcpPrompt();
              await R.copy(freshPrompt || '');
              await R.trackImportWait({
                appId: ap.id,
                targetProjectId: targetSel.value || null,
                newName: newName.value.trim(),
              }).catch(() => {});
              fallbackDetails.open = true;
              toast('Đã sao chép câu lệnh để bạn tự dán Cmd+V');
            } }, '📋 Sao chép để tự dán')),
          statusNote,
          fallbackDetails));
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
