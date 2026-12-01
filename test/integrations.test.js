import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let integ;
const launch = { command: '/Applications/AI Relay.app/Contents/MacOS/AI Relay', args: ['/x/mcp/server.js'], env: { ELECTRON_RUN_AS_NODE: '1', AI_RELAY_MCP: '1' } };

before(async () => {
  sandbox();
  integ = await import('../core/integrations.js');
});

test('Claude Desktop: giữ cấu hình cũ, thêm ai-relay, sao lưu', () => {
  const file = integ.claudeDesktopConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { khac: { command: 'x' } }, theme: 'dark' }));
  integ.installClaudeDesktop(launch);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(cfg.theme, 'dark');
  assert.equal(cfg.mcpServers.khac.command, 'x');
  assert.equal(cfg.mcpServers['ai-relay'].env.ELECTRON_RUN_AS_NODE, '1');
  assert.ok(fs.existsSync(file + '.bak-ai-relay'));
  assert.equal(integ.claudeDesktopInstalled(), true);
});

test('Claude Desktop: file hỏng thì báo lỗi, không ghi đè', () => {
  const file = integ.claudeDesktopConfigPath();
  fs.writeFileSync(file, '{ hỏng');
  assert.throws(() => integ.installClaudeDesktop(launch));
  assert.equal(fs.readFileSync(file, 'utf8'), '{ hỏng');
});

test('Claude Code: sửa ~/.claude.json khi không có lệnh claude', () => {
  fs.writeFileSync(integ.claudeCodeConfigPath(), JSON.stringify({ numStartups: 5 }));
  integ.installClaudeCode(launch, { useCli: false });
  const cfg = JSON.parse(fs.readFileSync(integ.claudeCodeConfigPath(), 'utf8'));
  assert.equal(cfg.numStartups, 5);
  assert.equal(cfg.mcpServers['ai-relay'].type, 'stdio');
  assert.equal(integ.claudeCodeInstalled(), true);
});

test('Codex: thêm bảng TOML, cài lại không bị nhân đôi, giữ bảng khác', () => {
  const file = integ.codexConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'model = "gpt-5"\n\n[mcp_servers.khac]\ncommand = "y"\n');
  integ.installCodex(launch);
  integ.installCodex(launch);
  const t = fs.readFileSync(file, 'utf8');
  assert.equal(t.match(/\[mcp_servers\.ai-relay\]/g).length, 1);
  assert.match(t, /model = "gpt-5"/);
  assert.match(t, /\[mcp_servers\.khac\]\ncommand = "y"/);
  assert.match(t, /command = "\/Applications\/AI Relay.app\/Contents\/MacOS\/AI Relay"/);
  assert.match(t, /env = \{ "ELECTRON_RUN_AS_NODE" = "1", "AI_RELAY_MCP" = "1" \}/);
  assert.equal(integ.codexInstalled(), true);
});

test('stripCodexBlock xoá cả bảng con', () => {
  const t = 'a = 1\n[mcp_servers.ai-relay]\ncommand = "x"\n[mcp_servers.ai-relay.env]\nK = "v"\n[other]\nb = 2\n';
  assert.equal(integ.stripCodexBlock(t), 'a = 1\n[other]\nb = 2\n');
});
