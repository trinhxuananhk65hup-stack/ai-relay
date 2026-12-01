#!/usr/bin/env node
// Cầu nối MCP "nuaxospt": cho Claude Desktop, Claude Code, Codex đọc và ghi bộ nhớ dự án trên máy.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { pathToFileURL } from 'node:url';
import * as store from '../core/store.js';
import { projectContextForAgent } from '../core/handoff.js';

const INSTRUCTIONS = `NuaXospt lưu bộ nhớ dự án trên máy người dùng để nhiều tài khoản/ứng dụng AI làm tiếp cùng một dự án.
- Khi người dùng nói "tiếp tục dự án X" hoặc nhắc tới một dự án: gọi get_project_context, tóm tắt hiện trạng, chờ xác nhận rồi mới làm.
- KHÔNG ghi liên tục trong lúc làm (để tiết kiệm lượt dùng), TRỪ KHI ngữ cảnh dự án báo tài khoản đã tới khoảng 95% gói: khi đó gọi write_handoff ngắn gọn sau mỗi bước lớn. Chỉ gọi write_handoff khi: người dùng yêu cầu bàn giao/chuyển tài khoản, hoặc bạn thấy cảnh báo sắp hết lượt dùng/sắp chạm giới hạn phiên.
- Bản bàn giao phải đủ để AI khác làm tiếp mà không cần đọc lại cuộc trò chuyện: ghi cụ thể tên file, thông số, việc đang dở, và những cách đã thử thất bại.
- Cần thông tin từ dự án khác: get_project_context với id dự án đó, hoặc search_projects. Dự án đã liên kết tự hiện phần tóm tắt.
- Nội dung quan trọng chưa nằm trong file nào (kịch bản, prompt, code) thì lưu bằng save_file trước khi bàn giao.`;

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
      },
    },
    wrap(async (a) => {
      const p = store.createProject(a);
      return ok(`Đã tạo dự án "${p.name}" (id: ${p.id}) tại ${p.dir}`);
    }),
  );

  server.registerTool(
    'save_file',
    {
      description: 'Lưu một file chữ (kịch bản, prompt, code, ghi chú) vào thư mục files/ của dự án để AI sau dùng lại.',
      inputSchema: { project: z.string(), path: z.string().describe('Đường dẫn tương đối, ví dụ "kich-ban/tap-1.md"'), content: z.string() },
    },
    wrap(async ({ project, path: rel, content }) => {
      const p = store.requireProject(project);
      const full = store.saveProjectFile(p.id, rel, content);
      store.appendLog(p.id, `Lưu file ${rel}`, 'AI');
      return okFor(p.id, `Đã lưu ${full}`);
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

  return server;
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain || process.env.AI_RELAY_MCP === '1') {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}
