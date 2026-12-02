#!/usr/bin/env node
// Cầu nối MCP "nuaxospt": cho Claude Desktop, Claude Code, Codex đọc và ghi bộ nhớ dự án trên máy.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { pathToFileURL } from 'node:url';
import * as store from '../core/store.js';
import { projectContextForAgent } from '../core/handoff.js';
import fs from 'node:fs';
import * as tasks from '../core/tasks.js';
import * as jobs from '../core/jobs.js';
import * as toolsMod from '../core/tools.js';
import * as backup from '../core/backup.js';
import * as templates from '../core/templates.js';
import * as library from '../core/library.js';
import * as importer from '../core/importer.js';
import { findCli } from '../core/automation.js';

toolsMod.setCliFinder(findCli);

const INSTRUCTIONS = `NuaXospt lưu bộ nhớ dự án trên máy người dùng để nhiều tài khoản/ứng dụng AI làm tiếp cùng một dự án.
- Khi người dùng nói "tiếp tục dự án X" hoặc nhắc tới một dự án: gọi get_project_context, tóm tắt hiện trạng, chờ xác nhận rồi mới làm.
- KHÔNG ghi liên tục trong lúc làm (để tiết kiệm lượt dùng), TRỪ KHI ngữ cảnh dự án báo tài khoản đã tới khoảng 95% gói: khi đó gọi write_handoff ngắn gọn sau mỗi bước lớn. Chỉ gọi write_handoff khi: người dùng yêu cầu bàn giao/chuyển tài khoản, hoặc bạn thấy cảnh báo sắp hết lượt dùng/sắp chạm giới hạn phiên.
- Bản bàn giao phải đủ để AI khác làm tiếp mà không cần đọc lại cuộc trò chuyện: ghi cụ thể tên file, thông số, việc đang dở, và những cách đã thử thất bại.
- Cần thông tin từ dự án khác: get_project_context với id dự án đó, hoặc search_projects. Dự án đã liên kết tự hiện phần tóm tắt.
- Nội dung quan trọng chưa nằm trong file nào (kịch bản, prompt, code) thì lưu bằng save_file trước khi bàn giao.
- NuaXospt là trung tâm điều phối: cần năng lực bạn không có (tạo ảnh, video, giọng nói…) hoặc người dùng chỉ định công cụ khác thì dùng delegate (xem list_tools), rồi get_job để lấy kết quả. Lời nhắn có ghi job_id thì khi xong gọi submit_result. Sắp hết token thì gọi report_limit.
- CẬP NHẬT TIẾN ĐỘ TRỰC TIẾP: Mỗi khi bạn hoàn thành một công việc có trong danh sách TASKS.md (#n), hãy gọi ngay \`update_task\` (done: true) để thanh Tiến độ trên NuaXospt tự động nhảy % theo thời gian thực; nếu phát sinh đầu việc mới cần làm tiếp thì gọi \`add_task\`.`;

const ok = (text) => ({ content: [{ type: 'text', text }] });
// Nhắc lại quy tắc gần hết gói trong mọi câu trả lời liên quan tới dự án đó.
const okFor = (projectId, text) =>
  ok(store.projectNearLimit(projectId) ? `${text}\n\n⚠️ ${store.NEAR_LIMIT_RULE}` : text);
const fail = (e) => ({ content: [{ type: 'text', text: `Lỗi: ${e.message || e}` }], isError: true });
const wrap = (fn) => async (args) => {
  try {
    return await fn(args || {});
  } catch (e) {
    return fail(e);
  }
};

export function createServer() {
  const server = new McpServer({ name: 'nuaxospt', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const strList = z.array(z.string()).optional();

  server.registerTool(
    'list_projects',
    { description: 'Liệt kê các dự án trong NuaXospt, kèm tài khoản đang phụ trách và thời điểm bàn giao gần nhất.', inputSchema: {} },
    wrap(async () => {
      const ps = store.listProjects();
      if (!ps.length) return ok('Chưa có dự án nào. Dùng create_project để tạo.');
      return ok(
        ps
          .map((p) => {
            const acc = store.getAccount(p.ownerAccountId);
            return `- ${p.name} (id: ${p.id}) · phụ trách: ${acc ? acc.name : 'chưa gán'} · bàn giao gần nhất: ${p.lastHandoffAt || 'chưa có'}${p.pendingHandoff ? ' · ĐANG CHỜ BÀN GIAO' : ''}`;
          })
          .join('\n'),
      );
    }),
  );

  server.registerTool(
    'get_project_context',
    {
      description: 'Đọc toàn bộ ngữ cảnh của một dự án (mục tiêu, bàn giao mới nhất, quyết định, nhật ký, danh sách file) để làm tiếp.',
      inputSchema: { project: z.string().describe('Id hoặc tên dự án') },
    },
    wrap(async ({ project }) => {
      const p = store.requireProject(project);
      store.markContextRead(p.id);
      return ok(projectContextForAgent(p.id));
    }),
  );

  server.registerTool(
    'write_handoff',
    {
      description:
        'Ghi bản bàn giao cho dự án (thay STATE.md). Chỉ gọi khi người dùng yêu cầu bàn giao/chuyển tài khoản hoặc khi sắp hết lượt dùng.',
      inputSchema: {
        project: z.string().describe('Id hoặc tên dự án'),
        agent: z.string().optional().describe('Tên AI/ứng dụng đang ghi, ví dụ "Claude Desktop"'),
        goal: z.string().optional(),
        done: strList.describe('Những việc đã xong'),
        inProgress: strList.describe('Việc đang làm dở, ghi rõ đang ở bước nào'),
        nextSteps: strList.describe('Các bước tiếp theo theo thứ tự'),
        triedFailed: strList.describe('Những cách đã thử nhưng không được, kèm lý do'),
        decisions: strList.describe('Các quyết định đã chốt'),
        files: strList.describe('File quan trọng (đường dẫn đầy đủ)'),
        notes: z.string().optional().describe('Ghi chú, nội dung đã chốt cần chép nguyên văn'),
        summary: z.string().optional().describe('Một câu tóm tắt cho nhật ký'),
      },
    },
    wrap(async (a) => {
      const p = store.requireProject(a.project);
      const updated = store.writeHandoff(p.id, a, a.agent || 'AI');
      try {
        tasks.reconcileTasks(p.id, { done: a.done || [], nextSteps: a.nextSteps || [], addNewNext: true }, a.agent || 'AI');
      } catch { /* bỏ qua */ }
      const pending = updated.pendingHandoff
        ? ` Dự án đang chờ chuyển sang "${store.getAccount(updated.pendingHandoff.toAccountId)?.name || '?'}"; người dùng sẽ hoàn tất trong app NuaXospt.`
        : '';
      return okFor(p.id, `Đã ghi bàn giao cho "${p.name}" vào ${store.projectPaths(p.id).state}.${pending}`);
    }),
  );

  server.registerTool(
    'create_project',
    {
      description: 'Tạo dự án mới trong NuaXospt.',
      inputSchema: {
        name: z.string(),
        goal: z.string().optional(),
        details: z.string().optional().describe('Yêu cầu, phong cách, quy định cố định'),
        workdir: z.string().optional().describe('Thư mục code/làm việc trên máy, nếu có'),
        template: z.enum(['blank', 'video-short', 'video-youtube', 'image-design', 'app-web', 'marketing']).optional().describe('Mẫu quy trình: tạo sẵn mốc và công việc'),
      },
    },
    wrap(async (a) => {
      const p = store.createProject(a);
      const t = a.template ? await templates.applyTemplate(p.id, a.template) : null;
      return ok(`Đã tạo dự án "${p.name}" (id: ${p.id}) tại ${p.dir}${t ? ` theo mẫu "${t}"` : ''}`);
    }),
  );

  server.registerTool(
    'save_file',
    {
      description: 'Lưu một file (kịch bản, tài liệu dài, code, cấu hình, hoặc file có sẵn trên máy) thẳng vào dự án và Thư mục chính (workdir). Dùng để đẩy từng file dài sang NuaXospt (hỗ trợ append: true khi chia nhiều phần cho file cực lớn, và local_path để chép file trên máy 0 token) thay vì bắt người dùng tải tay.',
      inputSchema: {
        project: z.string(),
        path: z.string().describe('Đường dẫn tương đối, ví dụ "HANDOFF.md" hoặc "deploy/hosting/tu-cap-nhat.sh"'),
        content: z.string().optional().describe('Nội dung chữ của file (hoặc phần nối tiếp khi append = true)'),
        append: z.boolean().optional().describe('Đặt true khi file rất dài cần nối tiếp phần 2, phần 3… vào cuối file đã lưu ở lượt trước'),
        local_path: z.string().optional().describe('Đường dẫn tuyệt đối trên máy Mac nếu file đã nằm sẵn trên ổ cứng (ảnh, zip, video, tài liệu) — NuaXospt tự chép 0 token'),
      },
    },
    wrap(async ({ project, path: rel, content = '', append = false, local_path = '' }) => {
      const p = store.requireProject(project);
      const r = importer.saveSingleProjectFile(p.id, { path: rel, content, append, localPath: local_path, agent: 'AI' });
      store.appendLog(p.id, `Lưu file ${rel}${append ? ' (nối tiếp)' : ''}`, 'AI');
      return okFor(p.id, `Đã lưu ${r.savedPath}`);
    }),
  );

  server.registerTool(
    'read_file',
    { description: 'Đọc một file trong thư mục files/ của dự án.', inputSchema: { project: z.string(), path: z.string() } },
    wrap(async ({ project, path: rel }) => {
      const p = store.requireProject(project);
      return ok(store.readProjectFile(p.id, rel));
    }),
  );

  server.registerTool(
    'add_note',
    {
      description: 'Ghi nhanh một dòng nhật ký hoặc một quyết định quan trọng (dùng tiết kiệm, không ghi liên tục).',
      inputSchema: { project: z.string(), text: z.string(), kind: z.enum(['log', 'decision', 'tried_failed']).optional() },
    },
    wrap(async ({ project, text, kind = 'log' }) => {
      const p = store.requireProject(project);
      if (kind === 'decision') store.addDecisions(p.id, { decisions: [text] });
      else if (kind === 'tried_failed') store.addDecisions(p.id, { triedFailed: [text] });
      else store.appendLog(p.id, text, 'AI');
      return okFor(p.id, 'Đã ghi.');
    }),
  );

  server.registerTool(
    'search_projects',
    {
      description: 'Tìm thông tin trong TẤT CẢ dự án (mục tiêu, bàn giao, quyết định, tên file), không phân biệt dấu. Dùng khi cần thông tin từ dự án khác.',
      inputSchema: { query: z.string().describe('Từ khoá') },
    },
    wrap(async ({ query }) => {
      const r = store.searchProjects(query);
      if (!r.length) return ok(`Không thấy "${query}" trong dự án nào.`);
      return ok(r.map((p) => [`- ${p.name} (id: ${p.id})${p.goal ? ': ' + p.goal : ''}`, ...p.hits.map((h) => `    [${h.source}] ${h.text}`)].join('\n')).join('\n') +
        '\nGọi get_project_context với id để đọc đầy đủ.');
    }),
  );

  server.registerTool(
    'link_projects',
    {
      description: 'Liên kết (hoặc bỏ liên kết) hai dự án. Dự án đã liên kết sẽ tự có phần tóm tắt của nhau trong get_project_context.',
      inputSchema: { project: z.string(), other: z.string(), unlink: z.boolean().optional() },
    },
    wrap(async ({ project, other, unlink }) => {
      const a = store.requireProject(project);
      const b = store.requireProject(other);
      store.linkProjects(a.id, b.id, !unlink);
      return ok(`${unlink ? 'Đã bỏ liên kết' : 'Đã liên kết'} "${a.name}" và "${b.name}".`);
    }),
  );

  server.registerTool(
    'add_shared_note',
    {
      description: 'Ghi một thông tin dùng chung cho MỌI dự án (ví dụ thông tin kênh, phong cách thương hiệu). Chỉ dùng khi người dùng yêu cầu.',
      inputSchema: { text: z.string() },
    },
    wrap(async ({ text }) => {
      store.appendSharedNote(text);
      return ok('Đã ghi vào ghi chú chung.');
    }),
  );

  // ---------- Điều phối: công việc, việc con, công cụ, lịch sử ----------
  server.registerTool(
    'get_tasks',
    { description: 'Xem danh sách công việc (checklist theo mốc) và tiến độ của dự án.', inputSchema: { project: z.string() } },
    wrap(async ({ project }) => {
      const p = store.requireProject(project);
      const d = tasks.listTasks(p.id);
      if (!d.total) return ok('Chưa có công việc nào. Dùng add_task để thêm.');
      return ok([`Tiến độ ${d.done}/${d.total} (${d.percent}%)`, ...d.milestones.map((ms) => [`## ${ms.title} (${ms.done}/${ms.total})`, ...ms.tasks.map((t) => `- [${t.done ? 'x' : ' '}] #${t.n} ${t.text}`)].join('\n'))].join('\n'));
    }),
  );

  server.registerTool(
    'next_task',
    { description: 'Việc tiếp theo nên làm của dự án (việc chưa xong đầu tiên theo thứ tự mốc).', inputSchema: { project: z.string() } },
    wrap(async ({ project }) => {
      const p = store.requireProject(project);
      const t = tasks.nextTask(p.id);
      return ok(t ? `Việc tiếp theo: #${t.n} ${t.text} (mốc: ${t.milestone}). Tiến độ ${t.progress}. Làm xong thì gọi update_task.` : 'Đã xong mọi công việc (hoặc chưa có công việc).');
    }),
  );

  server.registerTool(
    'add_task',
    { description: 'Thêm một công việc vào dự án (có thể chỉ định mốc).', inputSchema: { project: z.string(), text: z.string(), milestone: z.string().optional() } },
    wrap(async ({ project, text, milestone }) => {
      const p = store.requireProject(project);
      const d = tasks.addTask(p.id, text, { milestone }, 'AI');
      return ok(`Đã thêm. Tiến độ ${d.done}/${d.total}.`);
    }),
  );

  server.registerTool(
    'update_task',
    { description: 'Đánh dấu xong / mở lại một công việc theo số #n.', inputSchema: { project: z.string(), n: z.number(), done: z.boolean().optional() } },
    wrap(async ({ project, n, done = true }) => {
      const p = store.requireProject(project);
      const d = tasks.setTaskDone(p.id, n, done, 'AI');
      return ok(`Đã cập nhật việc #${n}. Tiến độ ${d.done}/${d.total} (${d.percent}%).`);
    }),
  );

  server.registerTool(
    'list_tools',
    { description: 'Liệt kê các công cụ AI NuaXospt có thể giao việc (năng lực, cách chạy, còn token hay không).', inputSchema: {} },
    wrap(async () => {
      const list = toolsMod.listTools().filter((t) => t.available);
      return ok(list.map((t) => `- ${t.id}: ${t.label} · ${t.capabilities.join(', ')} · ${Object.entries(t.modes).filter(([, v]) => v).map(([k]) => k).join('/')} · ${toolsMod.TOOL_STATES[t.status.state]}`).join('\n') || 'Chưa có công cụ nào dùng được.');
    }),
  );

  server.registerTool(
    'delegate',
    {
      description:
        'Giao một việc con cho công cụ AI khác (ví dụ tạo ảnh bằng ChatGPT, tạo video, viết nội dung). NuaXospt chọn công cụ theo năng lực (hoặc theo tool chỉ định), chạy ngay nếu là CLI/API, hoặc chờ người dùng duyệt nếu phải mở app. Kết quả (file) lưu vào thư mục tài nguyên của dự án; xem bằng get_job.',
      inputSchema: {
        project: z.string(),
        prompt: z.string().describe('Mô tả việc thật chi tiết (với ảnh: bố cục, màu, chữ, kích thước…)'),
        capability: z.enum(['code', 'write', 'image', 'video', 'voice', 'research']).optional(),
        tool: z.string().optional().describe('Id công cụ muốn dùng (xem list_tools), ví dụ "chatgpt"'),
        title: z.string().optional(),
      },
    },
    wrap(async ({ project, prompt, capability, tool, title }) => {
      const p = store.requireProject(project);
      // Gọi từ một luồng của NuaXospt: biến môi trường cho biết luồng nào để báo kết quả về đúng luồng.
      const threadId = process.env.NUAXOSPT_PROJECT === p.id ? process.env.NUAXOSPT_THREAD || null : null;
      const j = jobs.createJob(p.id, { title, prompt, capability: capability || null, toolId: tool || null, requestedBy: threadId ? 'Luồng' : 'Điều phối viên', threadId });
      if (j.status === 'failed') return ok(`Không giao được: ${j.error}`);
      return ok(`Đã giao việc ${j.id} cho ${j.toolLabel} (${j.mode}). Trạng thái: ${jobs.JOB_STATES[j.status]}.${j.status === 'approval' ? ' Việc này cần người dùng duyệt trong NuaXospt.' : ''} Gọi get_job("${j.id}") để xem kết quả; NuaXospt cũng sẽ tự báo khi xong.`);
    }),
  );

  server.registerTool(
    'list_jobs',
    { description: 'Liệt kê các việc con của dự án và trạng thái.', inputSchema: { project: z.string() } },
    wrap(async ({ project }) => {
      const p = store.requireProject(project);
      return ok(jobs.jobsSummary(p.id, { max: 30 }) || 'Chưa có việc con nào.');
    }),
  );

  server.registerTool(
    'get_job',
    { description: 'Xem chi tiết một việc con (trạng thái, kết quả chữ, đường dẫn file kết quả).', inputSchema: { job_id: z.string().describe('Dạng <id dự án>#<số>') } },
    wrap(async ({ job_id }) => {
      const j = jobs.getJob(job_id);
      return ok([`Việc ${j.id}: ${j.title}`, `Công cụ: ${j.toolLabel} (${j.mode}) · Trạng thái: ${jobs.JOB_STATES[j.status]}`, j.result?.files?.length ? `File: ${j.result.files.join(', ')}` : '', j.result?.text ? `Kết quả:\n${j.result.text}` : '', j.error ? `Lỗi/ghi chú: ${j.error}` : ''].filter(Boolean).join('\n'));
    }),
  );

  server.registerTool(
    'submit_result',
    {
      description: 'Nộp kết quả cho một việc con NuaXospt đã giao cho bạn (lời nhắn có ghi job_id). Kèm nội dung chữ và/hoặc đường dẫn file trên máy.',
      inputSchema: { job_id: z.string(), text: z.string().optional(), files: z.array(z.string()).optional().describe('Đường dẫn đầy đủ các file kết quả trên máy'), agent: z.string().optional() },
    },
    wrap(async ({ job_id, text = '', files = [], agent = 'AI' }) => {
      const missing = files.filter((f) => !fs.existsSync(f));
      if (missing.length) return ok(`Không thấy file: ${missing.join(', ')}`);
      const j = jobs.submitJobResult(job_id, { text, files: files.map((f) => ({ from: f })), by: agent });
      return ok(`Đã nộp kết quả cho việc ${j.id}. File lưu tại: ${(j.result.files || []).join(', ') || '(không có file)'}`);
    }),
  );

  server.registerTool(
    'report_limit',
    { description: 'Báo NuaXospt rằng công cụ/AI bạn đang chạy sắp hết hoặc đã hết token/lượt dùng, để NuaXospt gợi ý chuyển sang công cụ khác.', inputSchema: { tool: z.string().describe('Id công cụ, ví dụ "claude-desktop", "agy"'), exhausted: z.boolean().optional().describe('true = đã hết, false = sắp hết') } },
    wrap(async ({ tool, exhausted = true }) => {
      toolsMod.setToolStatus(tool, exhausted ? 'exhausted' : 'near', 'AI tự báo');
      return ok(`Đã ghi nhận ${tool} ${exhausted ? 'hết' : 'sắp hết'} token. Hãy ghi bàn giao ngắn bằng write_handoff nếu đang làm dở.`);
    }),
  );

  server.registerTool(
    'query_history',
    { description: 'Tra lịch sử dự án theo thời gian (các mốc sao lưu và nhật ký), có thể lọc theo từ khoá.', inputSchema: { project: z.string(), keyword: z.string().optional(), limit: z.number().optional() } },
    wrap(async ({ project, keyword, limit = 40 }) => {
      const p = store.requireProject(project);
      const kw = keyword ? store.slugify(keyword) : null;
      const log = store.readProjectDocs(p.id).log.split('\n').filter((l) => l.startsWith('- ['));
      const hits = (kw ? log.filter((l) => store.slugify(l).includes(kw)) : log).slice(-limit);
      const hist = (await backup.history({ projectId: p.id, limit: 15 })).map((h) => `- ${h.at} ${h.short} ${h.message}`);
      return ok([`## Nhật ký${kw ? ` (lọc "${keyword}")` : ''}`, hits.join('\n') || '(không có)', '', '## Mốc sao lưu', hist.join('\n') || '(chưa sao lưu)'].join('\n'));
    }),
  );

  // ---------- Kho Rule & Skill + Dùng file dự án đã nối ----------
  server.registerTool(
    'list_library',
    {
      description: 'Liệt kê các Rule (quy tắc) và Skill (kỹ năng / kinh nghiệm đúc rút) trong kho lưu trữ chung của NuaXospt.',
      inputSchema: { kind: z.enum(['rule', 'skill']).optional().describe('Lọc chỉ rule hoặc skill; bỏ trống để xem cả hai') },
    },
    wrap(async ({ kind }) => {
      const items = library.listLibrary(kind || null);
      if (!items.length) return ok('Kho Rule & Skill đang trống. Dùng save_library_item để lưu kinh nghiệm/quy tắc mới.');
      return ok(items.map((x) => `- [${x.kind}] ${x.title} (id: ${x.id})${x.description ? `: ${x.description}` : ''} — ${x.file}`).join('\n'));
    }),
  );

  server.registerTool(
    'get_library_item',
    {
      description: 'Đọc đầy đủ nội dung một Rule hoặc Skill trong kho NuaXospt.',
      inputSchema: { kind: z.enum(['rule', 'skill']), id: z.string() },
    },
    wrap(async ({ kind, id }) => {
      const it = library.getLibraryItem(kind, id);
      return ok(`# [${it.kind}] ${it.title}\n${it.description ? `_${it.description}_\n` : ''}\n${it.content}`);
    }),
  );

  server.registerTool(
    'save_library_item',
    {
      description: 'Lưu một Rule (quy tắc) hoặc Skill (kinh nghiệm đúc rút từ dự án) vào kho chung của NuaXospt để tái sử dụng cho nhiều dự án khác. Có thể áp luôn cho một dự án.',
      inputSchema: {
        kind: z.enum(['rule', 'skill']),
        title: z.string(),
        content: z.string(),
        description: z.string().optional(),
        tags: z.array(z.string()).optional(),
        source_project: z.string().optional().describe('Id dự án nguồn nếu đúc rút từ một dự án'),
        apply_to_project: z.string().optional().describe('Áp luôn cho dự án này nếu muốn'),
      },
    },
    wrap(async ({ kind, title, content, description, tags, source_project, apply_to_project }) => {
      const it = library.saveLibraryItem({ kind, title, content, description, tags, sourceProject: source_project || '' });
      if (apply_to_project) {
        const p = store.requireProject(apply_to_project);
        library.applyItemToProjects(kind, it.id, [p.id], true);
      }
      return ok(`Đã lưu ${kind} "${it.title}" (id: ${it.id}) tại ${it.file}.${apply_to_project ? ` Đã áp cho dự án ${apply_to_project}.` : ''}`);
    }),
  );

  server.registerTool(
    'list_linked_files',
    {
      description: 'Liệt kê thư mục và các file có sẵn của các dự án ĐÃ NỐI với dự án hiện tại, để đọc nội dung hoặc chép sang dùng.',
      inputSchema: { project: z.string() },
    },
    wrap(async ({ project }) => {
      const p = store.requireProject(project);
      const rep = store.linkedFilesReport(p.id);
      if (!rep.length) return ok(`Dự án "${p.name}" chưa nối với dự án nào.`);
      return ok(rep.map((r) => [
        `## ${r.name} (id: ${r.id})${r.workdir ? ` · thư mục: ${r.workdir}` : ''}`,
        r.files.length ? r.files.map((f) => `- [${f.source}] ${f.rel} (${f.size} B) — ${f.path}`).join('\n') : '(chưa có file)',
      ].join('\n')).join('\n\n'));
    }),
  );

  server.registerTool(
    'read_linked_file',
    {
      description: 'Đọc nội dung một file từ một dự án ĐÃ NỐI với dự án hiện tại.',
      inputSchema: { project: z.string(), other_project: z.string().describe('Id hoặc tên dự án đã nối'), path: z.string().describe('Đường dẫn tương đối hoặc đường dẫn đầy đủ từ list_linked_files') },
    },
    wrap(async ({ project, other_project, path: rel }) => {
      const r = store.readLinkedFile(project, other_project, rel);
      return ok(`File: ${r.path}\n\n${r.content}`);
    }),
  );

  server.registerTool(
    'copy_linked_file',
    {
      description: 'Chép một file (ảnh, video, tài liệu, code…) từ dự án ĐÃ NỐI sang thư mục tài nguyên của dự án hiện tại để sử dụng trực tiếp.',
      inputSchema: { project: z.string(), other_project: z.string(), file_path: z.string().describe('Đường dẫn đầy đủ của file lấy từ list_linked_files') },
    },
    wrap(async ({ project, other_project, file_path }) => {
      const dest = store.copyFromLinkedProject(project, other_project, file_path);
      return ok(`Đã chép sang dự án hiện tại: ${dest}`);
    }),
  );

  // ---------- Nhập từ cuộc trò chuyện đang mở & Nhân bản dự án ----------
  server.registerTool(
    'import_session',
    {
      description:
        'Nhập toàn bộ một cuộc trò chuyện / dự án đang làm vào NuaXospt: tạo dự án mới (khi không truyền target_project) hoặc cập nhật vào dự án đang có, lưu bàn giao STATE.md, quyết định, và tự tạo công việc từ nextSteps. LƯU Ý: Với các file dài không tiện nhét chung vào extracted_files trong 1 lần gọi, hãy gọi tiếp công cụ save_file cho từng file ngay sau lệnh này (tuyệt đối không xuất file đính kèm bắt người dùng tải tay).',
      inputSchema: {
        target_project: z.string().optional().describe('Id hoặc tên dự án đang có (để trống = tạo dự án mới)'),
        name: z.string().optional().describe('Tên dự án mới (nếu tạo mới)'),
        goal: z.string().optional(),
        workdir: z.string().optional().describe('Thư mục làm việc trên máy nếu có'),
        category: z.enum(['code', 'video', 'other']).optional(),
        agent: z.string().optional().describe('Tên AI đang nhập, ví dụ "Claude Desktop", "Antigravity"'),
        done: strList,
        inProgress: strList,
        nextSteps: strList,
        triedFailed: strList,
        decisions: strList,
        files: strList,
        extracted_files: z
          .array(z.object({ path: z.string(), content: z.string() }))
          .optional()
          .describe('Danh sách các file QUAN TRỌNG & BẢN MỚI NHẤT ĐÃ CHỐT của dự án (mã nguồn chính, kịch bản chốt, prompt chuẩn, cấu hình). Nếu 1 file đã sửa nhiều lần thì CHỈ lấy duy nhất 1 bản cập nhật mới nhất, KHÔNG lấy bản nháp cũ hay đoạn thử nghiệm lỗi.'),
        notes: z.string().optional(),
        summary: z.string().optional(),
      },
    },
    wrap(async (a) => {
      const p = importer.importStructured({
        targetProject: a.target_project || null,
        name: a.name || '',
        goal: a.goal || '',
        workdir: a.workdir || null,
        autoCreateWorkdir: !!(a.extracted_files && a.extracted_files.length),
        category: a.category || 'other',
        agent: a.agent || 'AI',
        done: a.done || [],
        inProgress: a.inProgress || [],
        nextSteps: a.nextSteps || [],
        triedFailed: a.triedFailed || [],
        decisions: a.decisions || [],
        files: a.files || [],
        extractedFiles: a.extracted_files || [],
        notes: a.notes || '',
        summary: a.summary || '',
      });
      return ok(`Đã nhập vào NuaXospt: dự án "${p.name}" (id: ${p.id})${p.workdir ? ` · thư mục dự án: ${p.workdir}` : ''}${p.extractedCount ? ` · đã ghi ${p.extractedCount} file` : ''}.`);
    }),
  );

  server.registerTool(
    'clone_project',
    {
      description: 'Nhân bản (sao chép) một dự án trong NuaXospt thành dự án mới để làm đợt/phiên bản tiếp theo.',
      inputSchema: {
        source: z.string().describe('Id hoặc tên dự án gốc'),
        name: z.string().describe('Tên dự án mới'),
        goal: z.string().optional(),
        workdir: z.string().optional(),
        reset_tasks: z.boolean().optional().describe('Đặt lại các công việc thành chưa xong (mặc định true)'),
        copy_state: z.boolean().optional().describe('Chép luôn bản bàn giao STATE.md (mặc định false)'),
        copy_files: z.boolean().optional().describe('Chép các file trong bộ nhớ dự án (mặc định false)'),
        link_to_source: z.boolean().optional().describe('Tự động nối dự án mới với dự án gốc (mặc định true)'),
      },
    },
    wrap(async (a) => {
      const p = importer.cloneProject(a.source, {
        name: a.name,
        goal: a.goal ?? null,
        workdir: a.workdir || null,
        resetTasks: a.reset_tasks !== false,
        copyState: !!a.copy_state,
        copyFiles: !!a.copy_files,
        linkToSource: a.link_to_source !== false,
      });
      return ok(`Đã nhân bản thành dự án "${p.name}" (id: ${p.id})${a.link_to_source !== false ? ' và đã nối với dự án gốc' : ''}.`);
    }),
  );

  return server;
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain || process.env.AI_RELAY_MCP === '1') {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}
