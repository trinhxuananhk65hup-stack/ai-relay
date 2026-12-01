import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sandbox } from './helpers.js';

let store, tools, secrets, jobs, runner, orch, tasks, backup, root, fakeAgy;

// Bộ mã hoá giả thay cho Keychain (đảo ngược chuỗi + đánh dấu), đủ để kiểm tra không lưu bản rõ.
const fakeCrypto = {
  available: () => true,
  encrypt: (t) => Buffer.from('ENC:' + [...t].reverse().join('')),
  decrypt: (b) => [...b.toString().slice(4)].reverse().join(''),
};

before(async () => {
  root = sandbox();
  store = await import('../core/store.js');
  tools = await import('../core/tools.js');
  secrets = await import('../core/secrets.js');
  jobs = await import('../core/jobs.js');
  runner = await import('../core/runner.js');
  orch = await import('../core/orchestrator.js');
  tasks = await import('../core/tasks.js');
  backup = await import('../core/backup.js');
  secrets.setSecretCrypto(fakeCrypto);
  // CLI "agy" giả: trả JSON như agy thật.
  fakeAgy = path.join(root, 'agy');
  fs.writeFileSync(fakeAgy, `#!${process.execPath}
const a = process.argv.slice(2);
const prompt = a[a.indexOf('-p') + 1] || '';
const conv = a.includes('--conversation') ? a[a.indexOf('--conversation') + 1] : null;
const out = (o, code = 0) => { process.stdout.write(JSON.stringify(o)); process.exit(code); };
if (prompt.includes('HET_TOKEN')) out({ status: 'ERROR', response: 'You have reached your usage limit' }, 1);
const m = prompt.match(/vào thư mục: (.+)/);
if (m) { require('fs').mkdirSync(m[1], { recursive: true }); require('fs').writeFileSync(m[1] + '/ket-qua.txt', 'xong'); out({ status: 'SUCCESS', conversation_id: 'job', response: 'Đã tạo ' + m[1] + '/ket-qua.txt' }); }
if (prompt.includes('VE_ANH')) out({ status: 'SUCCESS', conversation_id: 'c1', response: 'Mình giao ChatGPT vẽ ảnh.\\n\`\`\`nuaxospt\\n{"delegate": {"title": "Vẽ ảnh nền", "capability": "image", "prompt": "Ảnh nền Tết đỏ vàng"}}\\n\`\`\`\\n\`\`\`nuaxospt\\n{"add_task": {"text": "Ghép chữ", "milestone": "Thumbnail"}}\\n\`\`\`' });
out({ status: 'SUCCESS', conversation_id: conv || 'c1', response: 'Trả lời: ' + (conv ? 'phiên cũ ' + conv : 'phiên mới') + (prompt.includes('ĐIỀU PHỐI VIÊN') ? ' có preamble' : '') });
`);
  fs.chmodSync(fakeAgy, 0o755);
  tools.setCliFinder((name) => (name === 'agy' ? fakeAgy : null));
});

test('API key: mã hoá trước khi ghi, không lưu bản rõ, đọc lại đúng', () => {
  secrets.setSecret('api:openai', 'sk-test-1234567890');
  const raw = fs.readFileSync(secrets.secretsPath(), 'utf8');
  assert.ok(!raw.includes('sk-test-1234567890'));
  assert.equal(secrets.getSecret('api:openai'), 'sk-test-1234567890');
  assert.equal(secrets.maskSecret('sk-test-1234567890'), 'sk-…7890');
  secrets.setSecret('api:openai', '');
  assert.equal(secrets.hasSecret('api:openai'), false);
});

test('kho công cụ: cách kết nối theo CLI có trên máy / API key / dán; chọn công cụ theo năng lực và token', () => {
  let list = tools.listTools();
  const agy = list.find((t) => t.id === 'agy');
  assert.equal(agy.modes.cli, true);
  assert.equal(list.find((t) => t.id === 'claude-code').modes.cli, false);
  const gpt = list.find((t) => t.id === 'chatgpt');
  assert.equal(gpt.modes.api, false);
  assert.equal(gpt.modes.paste, true);
  // Ảnh: agy không có năng lực ảnh -> chọn ChatGPT bằng cách dán
  assert.equal(tools.pickTool({ capability: 'image' }).tool.id, 'chatgpt');
  assert.equal(tools.pickTool({ capability: 'image' }).mode, 'paste');
  // Bật API + có key -> dùng API trước dán
  secrets.setSecret('api:openai', 'sk-abc');
  tools.setToolEnabled('chatgpt', 'api', true);
  assert.equal(tools.pickTool({ capability: 'image' }).mode, 'api');
  // ChatGPT hết token -> chuyển sang Gemini
  tools.setToolStatus('chatgpt', 'exhausted', 'test');
  assert.equal(tools.pickTool({ capability: 'image' }).tool.id, 'gemini');
  tools.setToolStatus('chatgpt', 'ready');
  // Công cụ tự thêm
  const id = tools.saveTool(null, { label: 'Midjourney', capabilities: ['image'], app: 'other' });
  list = tools.listTools();
  assert.ok(list.find((t) => t.id === id));
  assert.throws(() => tools.saveTool(null, { label: 'X', capabilities: [] }), /năng lực/);
  tools.removeTool(id);
  assert.ok(!tools.listTools().find((t) => t.id === id));
  assert.equal(tools.looksExhausted('Error 429: Too Many Requests'), true);
  assert.equal(tools.looksExhausted('ok'), false);
  tools.setToolEnabled('chatgpt', 'api', false);
});

test('việc con: CLI chạy ngay, dán thì chờ duyệt; nộp kết quả lưu file vào tài nguyên; trạng thái dự án theo việc', async () => {
  const p = store.createProject({ name: 'Điều phối' });
  const j1 = jobs.createJob(p.id, { prompt: 'Viết README', capability: 'code' });
  assert.equal(j1.toolId, 'agy');
  assert.equal(j1.status, 'queued');
  const done = await orch.executeJob(j1.id, { findCli: (n) => (n === 'agy' ? fakeAgy : null), getSecret: secrets.getSecret, paste: async () => ({ ok: true }) });
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.result.files.length, 1);
  assert.ok(fs.existsSync(done.result.files[0]));

  const j2 = jobs.createJob(p.id, { title: 'Ảnh nền', prompt: 'Vẽ ảnh nền', capability: 'image' });
  assert.equal(j2.mode, 'paste');
  assert.equal(j2.status, 'approval');
  assert.equal(store.getProject(p.id).state.state, 'waiting');
  jobs.approveJob(j2.id);
  let pasted = null;
  const after = await orch.executeJob(j2.id, { findCli: () => null, getSecret: () => null, paste: async (app, text) => { pasted = { app, text }; return { ok: true }; } });
  assert.equal(after.status, 'waiting_result');
  assert.equal(pasted.app, 'chatgpt');
  assert.match(pasted.text, /Vẽ ảnh nền/);
  const img = path.join(root, 'anh.png');
  fs.writeFileSync(img, 'PNG');
  const sub = jobs.submitJobResult(j2.id, { files: [{ from: img }], by: 'Bạn' });
  assert.equal(sub.status, 'done');
  assert.ok(sub.result.files[0].endsWith('.png'));
  assert.ok(jobs.listAssets(p.id).length >= 2);
  // Không ghi đè file trùng tên
  const again = jobs.saveAsset(p.id, { from: img });
  assert.notEqual(again, sub.result.files[0]);
});

test('API: gọi OpenAI tạo ảnh (fetch giả), lưu ảnh; 429 coi là hết token', async () => {
  const fakeFetch = async (url, opt) => ({ ok: true, status: 200, text: async () => JSON.stringify(url.includes('images') ? { data: [{ b64_json: Buffer.from('IMG').toString('base64') }] } : { choices: [{ message: { content: 'chào' } }] }) });
  const r = await runner.callApi({ provider: 'openai', key: 'k', kind: 'image', prompt: 'x', fetchImpl: fakeFetch });
  assert.equal(r.files[0].data.toString(), 'IMG');
  const t = await runner.callApi({ provider: 'openai', key: 'k', kind: 'text', prompt: 'x', fetchImpl: fakeFetch });
  assert.equal(t.text, 'chào');
  const f429 = async () => ({ ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'quota' } }) });
  await assert.rejects(runner.callApi({ provider: 'gemini', key: 'k', kind: 'text', prompt: 'x', fetchImpl: f429 }), (e) => e.exhausted === true);
});

test('Điều phối viên: lượt đầu có ngữ cảnh, lượt sau dùng phiên cũ; khối nuaxospt tạo việc con + công việc', async () => {
  const p = store.createProject({ name: 'Chat dự án' });
  const deps = { findCli: (n) => (n === 'agy' ? fakeAgy : null), tasks };
  let r = await orch.sendChat(p.id, 'Xin chào', deps);
  assert.equal(r.ok, true);
  assert.match(r.message.text, /phiên mới có preamble/);
  assert.equal(store.getProject(p.id).orchestratorSessions.agy, 'c1');
  r = await orch.sendChat(p.id, 'Tiếp', deps);
  assert.match(r.message.text, /phiên cũ c1/);
  r = await orch.sendChat(p.id, 'VE_ANH cho thumbnail', deps);
  assert.equal(r.message.jobs.length, 1);
  assert.equal(r.message.jobs[0].tool, 'ChatGPT');
  assert.ok(!r.message.text.includes('```nuaxospt'));
  assert.equal(tasks.listTasks(p.id).total, 1);
  assert.equal(orch.readChat(p.id).length, 6);
  assert.equal(store.getProject(p.id).state.state, 'waiting'); // việc dán chờ duyệt
});

test('Điều phối viên hết token: đánh dấu công cụ, gợi ý chuyển (chờ bạn xác nhận)', async () => {
  const p = store.createProject({ name: 'Hết token' });
  const deps = { findCli: (n) => (n === 'agy' ? fakeAgy : null), tasks };
  const r = await orch.sendChat(p.id, 'HET_TOKEN làm tiếp', deps);
  assert.equal(r.ok, false);
  assert.equal(r.exhausted, true);
  assert.equal(tools.getTool('agy').status.state, 'exhausted');
  const q = store.getProject(p.id);
  assert.equal(q.state.state, 'waiting');
  assert.equal(q.switchSuggestion.from, 'agy');
  tools.setToolStatus('agy', 'ready');
});

test('sao lưu: kho git, đẩy lên repo (bare), gói vào thư mục; lịch sử; khôi phục dự án về mốc; khôi phục trên máy mới', async () => {
  const p = store.createProject({ name: 'Sao lưu' });
  secrets.setSecret('api:gemini', 'AIza-bi-mat');
  const bare = path.join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', bare]);
  backup.addBackupTarget({ type: 'git', remote: bare });
  const drive = path.join(root, 'Drive', 'NuaXospt-sao-luu');
  backup.addBackupTarget({ type: 'folder', path: drive });
  let r = await backup.backupNow({ reason: 'test' });
  assert.ok(r.commit);
  assert.ok(r.results.every((x) => x.ok), JSON.stringify(r.results));
  assert.ok(fs.existsSync(path.join(drive, 'nuaxospt-data.bundle')));
  assert.ok(fs.existsSync(path.join(drive, 'nuaxospt-data', 'projects', p.id, 'relay.json')));
  assert.ok(!fs.existsSync(path.join(drive, 'nuaxospt-data', 'secrets.json')), 'không sao lưu bí mật');
  const tracked = execFileSync('git', ['-C', process.env.AI_RELAY_HOME, 'ls-files'], { encoding: 'utf8' });
  assert.ok(!tracked.includes('secrets.json'));
  const firstCommit = r.commit;
  tasks.addTask(p.id, 'Việc sau mốc 1');
  r = await backup.backupNow({ reason: 'test 2' });
  const hist = await backup.history({ projectId: p.id });
  assert.ok(hist.length >= 2);
  const at = await backup.projectAt(p.id, hist[hist.length - 1].commit);
  assert.equal(at.tasks, '');
  const restoredId = await backup.restoreProjectAt(p.id, firstCommit);
  assert.match(store.getProject(restoredId).name, /khôi phục/);
  assert.equal(tasks.listTasks(restoredId).total, 0);
  assert.equal(tasks.listTasks(p.id).total, 1, 'bản hiện tại giữ nguyên');
  // Máy mới: khôi phục từ repo
  const res = await backup.restoreFrom({ type: 'git', remote: bare });
  assert.ok(res.movedTo && fs.existsSync(res.movedTo));
  assert.ok(store.getProject(p.id));
  assert.equal(tasks.listTasks(p.id).total, 1);
  assert.equal(secrets.getSecret('api:gemini'), 'AIza-bi-mat', 'giữ API key của máy này');
  // Khôi phục từ gói trong thư mục Drive
  const res2 = await backup.restoreFrom({ type: 'folder', path: drive });
  assert.ok(res2.restored);
  assert.ok(store.getProject(p.id));

  // Khi tạo lại kho mới trên máy trùng repo Git cũ: báo tiếng Việt dễ hiểu + syncBackupTarget nối tiếp lịch sử
  fs.rmSync(path.join(process.env.AI_RELAY_HOME, '.git'), { recursive: true, force: true });
  store.createProject({ name: 'Dự án mới tinh' });
  const rDiv = await backup.backupNow({ reason: 'lệch lịch sử' });
  const gitRes = rDiv.results.find((x) => x.id.startsWith('git-'));
  assert.equal(gitRes.ok, false);
  assert.equal(gitRes.diverged, true);
  assert.match(gitRes.error, /Đồng bộ nối tiếp/);
  const rSync = await backup.syncBackupTarget(gitRes.id);
  assert.ok(rSync.results.every((x) => x.ok), JSON.stringify(rSync.results));
  assert.ok(store.listProjects().some((x) => x.name === 'Dự án mới tinh'));
});
