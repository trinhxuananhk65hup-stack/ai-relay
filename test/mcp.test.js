import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandbox } from './helpers.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let client;

before(async () => {
  sandbox();
  // Chạy cầu nối như Claude Desktop/Codex sẽ chạy: một tiến trình riêng qua stdio.
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, '..', 'mcp', 'server.js')],
    env: { ...process.env },
  });
  client = new Client({ name: 'test', version: '0' });
  await client.connect(transport);
});
after(async () => client?.close());

const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
};

test('liệt kê công cụ và hướng dẫn', async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['add_note', 'add_shared_note', 'add_task', 'clone_project', 'copy_linked_file', 'create_project', 'delegate', 'get_job', 'get_library_item', 'get_project_context', 'get_tasks', 'import_session', 'link_projects', 'list_jobs', 'list_library', 'list_linked_files', 'list_projects', 'list_tools', 'next_task', 'query_history', 'read_file', 'read_linked_file', 'report_limit', 'save_file', 'save_library_item', 'search_projects', 'submit_result', 'update_task', 'write_handoff']);
  assert.match(client.getInstructions(), /delegate/);
  assert.match(client.getInstructions(), /KHÔNG ghi liên tục/);
});

test('luồng đầy đủ: tạo, lưu file, bàn giao, đọc lại', async () => {
  assert.match((await call('list_projects')).text, /Chưa có dự án/);
  assert.match((await call('create_project', { name: 'Phim hoạt hình ngắn', goal: '10 tập' })).text, /phim-hoat-hinh-ngan/);
  assert.match((await call('save_file', { project: 'phim hoạt hình', path: 'kich-ban/tap-1.md', content: 'Cảnh 1' })).text, /Đã lưu/);
  const w = await call('write_handoff', {
    project: 'phim-hoat-hinh-ngan', agent: 'Claude Desktop',
    done: ['Kịch bản tập 1'], nextSteps: ['Vẽ storyboard tập 1'], triedFailed: ['Phong cách 3D quá chậm'],
  });
  assert.equal(w.isError, false);
  const ctx = (await call('get_project_context', { project: 'Phim hoạt hình ngắn' })).text;
  assert.match(ctx, /Vẽ storyboard tập 1/);
  assert.match(ctx, /Phong cách 3D quá chậm/);
  assert.match(ctx, /files\/kich-ban\/tap-1.md/);
  assert.equal((await call('read_file', { project: 'phim-hoat-hinh-ngan', path: 'kich-ban/tap-1.md' })).text, 'Cảnh 1');
  assert.equal((await call('add_note', { project: 'phim-hoat-hinh-ngan', text: 'Chốt 24fps', kind: 'decision' })).isError, false);
});

test('lỗi rõ ràng khi sai tên dự án', async () => {
  const r = await call('get_project_context', { project: 'không có' });
  assert.equal(r.isError, true);
  assert.match(r.text, /Không tìm thấy dự án/);
});

test('liên kết và tìm giữa các dự án qua MCP', async () => {
  await call('create_project', { name: 'Thương hiệu', goal: 'Logo và màu' });
  await call('add_note', { project: 'thuong-hieu', text: 'Màu chính cam #E85D04', kind: 'decision' });
  assert.match((await call('link_projects', { project: 'phim-hoat-hinh-ngan', other: 'thuong-hieu' })).text, /Đã liên kết/);
  assert.match((await call('search_projects', { query: 'mau chinh cam' })).text, /thuong-hieu/);
  assert.match((await call('get_project_context', { project: 'phim-hoat-hinh-ngan' })).text, /Dự án liên quan[\s\S]*Thương hiệu/);
});

test('chế độ gần hết gói được nhắc lại trong câu trả lời của cầu nối', async () => {
  const store = await import('../core/store.js');
  store.addAccount({ name: 'Claude Max', kind: 'claude-desktop' });
  store.updateProject('phim-hoat-hinh-ngan', { ownerAccountId: 'claude-max' });
  assert.doesNotMatch((await call('add_note', { project: 'phim-hoat-hinh-ngan', text: 'x' })).text, /95%/);
  store.setAccountNearLimit('claude-max', true);
  assert.match((await call('add_note', { project: 'phim-hoat-hinh-ngan', text: 'y' })).text, /95% GÓI/);
  assert.match((await call('get_project_context', { project: 'phim-hoat-hinh-ngan' })).text, /95% GÓI/);
});

test('điều phối qua cầu nối: công việc, giao việc tạo ảnh, nộp kết quả', async () => {
  await call('create_project', { name: 'Thumbnail Tết' });
  assert.match((await call('add_task', { project: 'thumbnail-tet', text: 'Vẽ ảnh nền', milestone: 'Ảnh' })).text, /0\/1/);
  assert.match((await call('update_task', { project: 'thumbnail-tet', n: 1 })).text, /1\/1/);
  assert.match((await call('get_tasks', { project: 'thumbnail-tet' })).text, /\[x\] #1 Vẽ ảnh nền/);
  const d = (await call('delegate', { project: 'thumbnail-tet', prompt: 'Ảnh nền Tết đỏ vàng', capability: 'image', tool: 'chatgpt' })).text;
  assert.match(d, /thumbnail-tet#1/);
  assert.match(d, /ChatGPT/);
  assert.match((await call('list_jobs', { project: 'thumbnail-tet' })).text, /Chờ bạn duyệt/);
  const fs = await import('node:fs');
  const os = await import('node:os');
  const img = path.join(os.tmpdir(), `nx-mcp-${Date.now()}.png`);
  fs.writeFileSync(img, 'PNG');
  assert.match((await call('submit_result', { job_id: 'thumbnail-tet#1', text: 'Ảnh đây', files: [img], agent: 'Claude Desktop' })).text, /Đã nộp/);
  const j = (await call('get_job', { job_id: 'thumbnail-tet#1' })).text;
  assert.match(j, /Xong/);
  assert.match(j, /\.png/);
  assert.match((await call('query_history', { project: 'thumbnail-tet', keyword: 'giao viec' })).text, /Giao việc #1/);
  assert.match((await call('report_limit', { tool: 'chatgpt' })).text, /hết token/);
});
