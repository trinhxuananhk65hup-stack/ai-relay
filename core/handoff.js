// Soạn lời nhắn bàn giao / tiếp tục và gói ngữ cảnh cho AI kế tiếp.
import fs from 'node:fs';
import path from 'node:path';
import {
  getAppProfile,
  getAccount,
  getProject,
  listProjects,
  listProjectFiles,
  projectPaths,
  readProjectDocs,
  snapshotProject,
  tailLines,
  appendLog,
  loadConfig,
  saveConfig,
  today,
  ensureDir,
} from './store.js';
import { latestSessionsFor, sessionToMarkdown } from './sessions.js';
import { markAutoSave, linkedProjects, readSharedNotes, NEAR_LIMIT_RULE, ACTIVITY_STATES, PROJECT_CATEGORIES } from './store.js';
import { tasksSummary } from './tasks.js';
import { libraryContextForProject } from './library.js';
import { pullFromWorkdir, syncToWorkdir } from './folder-sync.js';

export const HANDOFF_TEMPLATE = `# Bàn giao: <tên dự án>

## Mục tiêu
## Đã xong
## Đang làm dở
## Bước tiếp theo
## Đã thử nhưng không được
## Quyết định quan trọng
## File quan trọng
## Ghi chú`;

const supportsMcp = (acc) => !!(acc && getAppProfile(acc.kind)?.mcp);

/** Lời nhắn dán vào AI hiện tại (tài khoản A) để nó viết bàn giao. */
export function handoffRequestPrompt(projectId, account) {
  const p = getProject(projectId);
  if (supportsMcp(account)) {
    return [
      `Tôi sắp chuyển dự án "${p.name}" sang một tài khoản AI khác. Hãy dùng công cụ nuaxospt, gọi write_handoff cho dự án "${p.id}".`,
      'Viết đầy đủ để người tiếp nhận làm tiếp được ngay mà không cần đọc lại cuộc trò chuyện này:',
      '- mục tiêu; những gì đã xong; việc đang làm dở (ghi rõ đang ở bước nào, file nào);',
      '- các bước tiếp theo theo thứ tự; những cách đã thử nhưng không được và lý do;',
      '- các quyết định đã chốt; các file quan trọng (đường dẫn đầy đủ).',
      'Nếu có nội dung quan trọng chưa nằm trong file nào (kịch bản, prompt, đoạn code), hãy lưu bằng save_file trước.',
      'Ghi xong chỉ cần trả lời "Đã bàn giao".',
    ].join('\n');
  }
  return [
    `Tôi sắp chuyển dự án "${p.name}" sang một AI khác. Hãy viết bản bàn giao đầy đủ để người tiếp nhận làm tiếp được ngay mà không cần đọc lại cuộc trò chuyện này.`,
    'Trả lời DUY NHẤT một khối Markdown theo đúng mẫu dưới đây, dùng gạch đầu dòng, ghi cụ thể (tên file, thông số, nội dung đã chốt):',
    '',
    HANDOFF_TEMPLATE.replace('<tên dự án>', p.name),
    '',
    'Nếu có kịch bản, prompt hoặc đoạn code đã chốt, chép nguyên văn vào mục Ghi chú.',
  ].join('\n');
}


/** Trích phần đáng đọc nhất trong bàn giao của một dự án liên quan (tiết kiệm token). */
export function linkedSummary(projectId, { maxChars = 1500 } = {}) {
  const p = getProject(projectId);
  const st = readProjectDocs(projectId).state;
  const pick = (title) => {
    const m = st.match(new RegExp(`## ${title}\\n([\\s\\S]*?)(?=\\n## |$)`));
    return m ? m[1].trim() : '';
  };
  const parts = [
    `### ${p.name} (id: ${p.id})`,
    p.goal ? `Mục tiêu: ${p.goal}` : '',
    p.workdir ? `Thư mục làm việc: ${p.workdir}` : '',
    p.folders?.length > 1 ? `Thư mục khác: ${p.folders.filter((f) => !f.primary).map((f) => f.path).join(', ')}` : '',
    pick('Đã xong') ? `Đã xong:\n${pick('Đã xong')}` : '',
    pick('Đang làm dở') ? `Đang làm dở:\n${pick('Đang làm dở')}` : '',
    pick('Quyết định quan trọng') ? `Quyết định:\n${pick('Quyết định quan trọng')}` : '',
    pick('File quan trọng') ? `File:\n${pick('File quan trọng')}` : '',
  ].filter(Boolean);
  const dec = readProjectDocs(projectId).decisions.split('\n').filter((l) => l.startsWith('- ')).slice(-8);
  if (dec.length) parts.push(`Quyết định và cách đã thử (gần nhất):\n${dec.join('\n')}`);
  let text = parts.join('\n');
  if (parts.length <= 2 && !dec.length) text += '\n' + st.replace(/^# .*\n/, '').trim();
  return text.length > maxChars ? text.slice(0, maxChars) + ' …(xem đầy đủ bằng get_project_context)' : text;
}

function sharedAndLinked(projectId, h2) {
  const out = [];
  const shared = readSharedNotes();
  if (shared) out.push('', `${h2} Ghi chú chung cho mọi dự án`, shared.slice(0, 4000));
  const links = linkedProjects(projectId);
  if (links.length) {
    out.push('', `${h2} Dự án liên quan (được liên kết, đọc tham khảo)`, ...links.map((l) => linkedSummary(l.id)));
  }
  return out;
}

/** Ngữ cảnh đầy đủ (dạng chữ) để dán vào AI không có cầu nối MCP, ví dụ ChatGPT. */
export function buildContextText(projectId, { logLines = 15 } = {}) {
  pullFromWorkdir(projectId);
  const p = getProject(projectId);
  const docs = readProjectDocs(projectId);
  const files = listProjectFiles(projectId);
  const { inlined, attach } = inlineTextFiles(projectId, files);
  const parts = [
    `[NuaXospt] Bạn tiếp nhận dự án "${p.name}" từ một AI khác. Đây là TOÀN BỘ ngữ cảnh, kèm nội dung các file chữ của dự án.`,
    'Bạn KHÔNG truy cập được file trên máy Mac của tôi, và KHÔNG cần: mọi thứ cần thiết đã nằm trong tin nhắn này. Đừng yêu cầu tôi tải lên file đã có nội dung bên dưới.',
    'Cách làm: tóm tắt hiện trạng trong 3 đến 5 dòng, rồi BẮT ĐẦU NGAY bước tiếp theo đầu tiên mà bạn làm được trong cuộc trò chuyện (viết code, kịch bản, prompt, hướng dẫn...). Việc phải làm trên máy thì ghi rõ lệnh/thao tác để tôi làm, kèm khối code để tôi sao chép. Chỉ hỏi lại khi thật sự thiếu thông tin.',
    'Không lặp lại những cách đã ghi là "đã thử nhưng không được".',
    '',
    '=== PROJECT.md ===',
    docs.project.trim(),
    '',
    '=== STATE.md (bản bàn giao mới nhất) ===',
    docs.state.trim(),
    '',
    '=== DECISIONS.md ===',
    docs.decisions.trim(),
    '',
    '=== Nhật ký gần đây ===',
    tailLines(docs.log, logLines),
    ...sharedAndLinked(projectId, '===').map((x) => (x.startsWith('=== ') ? x + ' ===' : x)),
  ];
  if (docs.autoDigest && isDigestNewer(projectId)) {
    parts.push('', '=== Tóm tắt tự động từ phiên làm việc gần nhất (mới hơn bản bàn giao) ===', docs.autoDigest.slice(0, 12000));
  }
  for (const f of inlined) parts.push('', `=== FILE files/${f.path} ===`, f.text.trimEnd(), `=== HẾT FILE files/${f.path} ===`);
  if (attach.length) {
    parts.push('', `=== File không chép được vào tin nhắn (ảnh, video, file lớn): ${attach.length} file, tôi sẽ kéo vào nếu bạn cần ===`, ...attach.map((f) => `- ${f.path}`));
  }
  if (p.folders?.length) {
    parts.push('', ...foldersLines(p).map((l) => l.replace(/^Thư mục/, 'Thư mục trên máy')));
    if (p.workdir) {
      parts.push('Lưu ý đồng bộ thư mục: trong thư mục chính luôn có sẵn `.nuaxospt/TIEN-DO.md` (cùng `.nuaxospt/STATE.md` và `.nuaxospt/TASKS.md`). Nếu bạn đọc/ghi được thư mục trên máy, hãy đọc `.nuaxospt/TIEN-DO.md` và cập nhật `.nuaxospt/STATE.md` + `.nuaxospt/TASKS.md` sau mỗi bước lớn để dự phòng khi hết token.');
    }
  }
  const ts = tasksSummary(projectId);
  if (ts) parts.push('', '=== Công việc (TASKS.md) ===', ts);
  const lib = libraryContextForProject(projectId);
  if (lib) parts.push('', '=== Rule & Skill áp dụng ===', lib);
  return parts.join('\n');
}

/** Các dòng mô tả thư mục của dự án (thư mục chính trước). */
function foldersLines(p) {
  return (p.folders || []).map((f) => `Thư mục ${f.primary ? 'chính' : 'phụ'}${f.label ? ` (${f.label})` : ''}: ${f.path}`);
}

const TEXT_EXT = /\.(md|markdown|txt|json|ya?ml|toml|csv|tsv|srt|vtt|js|mjs|cjs|ts|tsx|jsx|py|sh|command|html|css|xml|sql|ini|env\.example)$/i;

/** Chép nội dung các file chữ nhỏ vào ngữ cảnh (AI không có cầu nối không đọc được máy). */
export function inlineTextFiles(projectId, files, { perFile = 40_000, total = 120_000 } = {}) {
  const root = projectPaths(projectId).files;
  const inlined = [];
  const attach = [];
  let used = 0;
  for (const f of files) {
    if (TEXT_EXT.test(f.path) && f.size <= perFile && used + f.size <= total) {
      try {
        inlined.push({ path: f.path, text: fs.readFileSync(path.join(root, f.path), 'utf8') });
        used += f.size;
        continue;
      } catch {
        /* rơi xuống danh sách cần kéo vào */
      }
    }
    attach.push(f);
  }
  return { inlined, attach };
}

/** Lời nhắn đầu tiên gửi cho AI ở tài khoản B. */
export function resumePrompt(projectId, account) {
  pullFromWorkdir(projectId);
  const p = getProject(projectId);
  if (supportsMcp(account)) {
    return [
      `[NuaXospt] Tiếp tục dự án "${p.name}". Dùng công cụ nuaxospt: gọi get_project_context cho dự án "${p.id}".`,
      'Chỉ làm dự án này trong cuộc trò chuyện này, không trộn với dự án hay Project Claude khác.',
      'Đọc kỹ, tóm tắt lại hiện trạng và bước tiếp theo trong 5 đến 10 dòng, rồi chờ tôi xác nhận trước khi làm tiếp.',
      'Trong lúc làm: mỗi khi hoàn thành xong một công việc (#n) trong TASKS.md, hãy gọi ngay update_task để thanh Tiến độ trên NuaXospt tự động cập nhật.',
      p.workdir ? `Thư mục làm việc: ${p.workdir} (trong thư mục luôn có sẵn .nuaxospt/TIEN-DO.md đồng bộ tiến độ & bàn giao mới nhất)` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return buildContextText(projectId);
}

function mtime(f) {
  try {
    return fs.statSync(f).mtimeMs;
  } catch {
    return 0;
  }
}

export function isDigestNewer(projectId) {
  const pp = projectPaths(projectId);
  return mtime(pp.autoDigest) > mtime(pp.state);
}

/**
 * Dựng bản tóm tắt tự động từ phiên Claude Code / Codex trên máy (không gọi AI, 0 token).
 * Dùng khi AI bị cắt đột ngột trước khi kịp bàn giao.
 */
export function buildAutoDigest(projectId) {
  const p = getProject(projectId);
  if (!p?.workdir) return null;
  const sessions = latestSessionsFor(p.workdir);
  if (!sessions.length) return null;
  const pp = projectPaths(projectId);
  ensureDir(pp.transcripts);
  const newest = sessions[0];
  const md = sessionToMarkdown(newest, { lastN: 30, perMessage: 1500 });
  fs.writeFileSync(
    pp.autoDigest,
    `<!-- Tạo tự động từ ${newest.file} lúc ${new Date().toISOString()} -->\n` + md,
  );
  markAutoSave(projectId);
  syncToWorkdir(projectId);
  for (const s of sessions.slice(0, 2)) {
    const name = `${today(new Date(s.mtimeMs))}-${s.tool}-${String(s.sessionId).slice(0, 8)}.md`;
    fs.writeFileSync(path.join(pp.transcripts, name), sessionToMarkdown(s, { lastN: 200, perMessage: 4000 }));
  }
  return pp.autoDigest;
}

/** Gói ngữ cảnh trả cho AI qua MCP (get_project_context). */
export function projectContextForAgent(projectId, { includeDigest = true, logLines = 15 } = {}) {
  pullFromWorkdir(projectId);
  const p = getProject(projectId);
  const docs = readProjectDocs(projectId);
  const owner = getAccount(p.ownerAccountId);
  const files = listProjectFiles(projectId);
  const out = [
    `# Ngữ cảnh dự án "${p.name}" (id: ${p.id})`,
    '',
    owner?.nearLimit ? `> ⚠️ ${NEAR_LIMIT_RULE}` : '',
    `Tài khoản đang phụ trách: ${owner ? owner.name : 'chưa gán'}. Bàn giao gần nhất: ${p.lastHandoffAt || 'chưa có'}.`,
    `Thư mục bộ nhớ: ${p.dir}`,
    `Trạng thái: ${ACTIVITY_STATES[p.state.state]} · Loại: ${PROJECT_CATEGORIES[p.category]}${p.deadline ? ` · Hạn chót: ${p.deadline}` : ''}`,
    ...foldersLines(p),
    '',
    '## Công việc (TASKS.md)',
    tasksSummary(projectId) || '(chưa có danh sách việc — có thể đề xuất bằng add_task)',
    '',
    libraryContextForProject(projectId),
    '',
    '## PROJECT.md',
    docs.project.trim(),
    '',
    '## STATE.md (bàn giao mới nhất)',
    docs.state.trim(),
    '',
    '## DECISIONS.md',
    docs.decisions.trim(),
    '',
    '## Nhật ký gần đây',
    tailLines(docs.log, logLines),
    ...sharedAndLinked(projectId, '##'),
  ];
  if (includeDigest && docs.autoDigest && isDigestNewer(projectId)) {
    out.push('', '## Tóm tắt tự động từ phiên gần nhất (mới hơn STATE.md)', docs.autoDigest.slice(0, 15000));
  }
  out.push(
    '',
    '## File của dự án',
    files.length ? files.map((f) => `- files/${f.path} (${f.size} byte)`).join('\n') : '(chưa có)',
    '',
    'Hướng dẫn: tóm tắt hiện trạng cho người dùng và chờ xác nhận trước khi làm tiếp. Không lặp lại các cách đã thử thất bại.',
    owner?.nearLimit
      ? 'Tài khoản đang ở chế độ gần hết gói: gọi write_handoff ngắn gọn sau mỗi bước lớn.'
      : 'Chỉ gọi write_handoff khi người dùng yêu cầu bàn giao hoặc khi bạn thấy cảnh báo sắp hết lượt dùng.',
    'Cần thông tin từ dự án khác: gọi get_project_context với id dự án đó, hoặc search_projects để tìm. Với dự án ĐÃ NỐI, gọi list_linked_files / read_linked_file / copy_linked_file để đọc và dùng file chéo.',
    p.workdir ? `Dự phòng trực tiếp trong thư mục dự án: NuaXospt luôn đồng bộ 2 chiều tại \`${p.workdir}/.nuaxospt/TIEN-DO.md\` (kèm \`STATE.md\`, \`TASKS.md\`). Kể cả khi không gọi được MCP, bạn vẫn có thể cập nhật trực tiếp các file đó.` : '',
  );
  return out.filter((x) => x !== '').join('\n');
}

// ---------- Việc chạy hằng ngày ----------

export function isDailyDue(cfg = loadConfig(), at = new Date()) {
  const [h, m] = String(cfg.dailyTime || '21:00').split(':').map(Number);
  const due = new Date(at);
  due.setHours(h, m, 0, 0);
  return at >= due && cfg.lastDailyRun !== today(at);
}

/** Chụp lại mọi dự án + dựng tóm tắt tự động. Không gọi AI. */
export function runDaily({ force = false, at = new Date() } = {}) {
  const cfg = loadConfig();
  if (!force && !isDailyDue(cfg, at)) return { ran: false };
  const results = [];
  for (const p of listProjects()) {
    let digest = null;
    try {
      digest = buildAutoDigest(p.id);
    } catch (e) {
      digest = `lỗi: ${e.message}`;
    }
    const snap = snapshotProject(p.id, { date: today(at) });
    appendLog(p.id, 'Chụp lại hằng ngày', 'NuaXospt');
    results.push({ id: p.id, snapshot: snap, digest });
  }
  cfg.lastDailyRun = today(at);
  saveConfig(cfg);
  return { ran: true, results };
}
