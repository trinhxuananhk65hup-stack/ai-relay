import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox } from './helpers.js';

let integ;
const launch = { command: '/Applications/NuaXospt.app/Contents/MacOS/NuaXospt', args: ['/x/mcp/server.js'], env: { ELECTRON_RUN_AS_NODE: '1', AI_RELAY_MCP: '1' } };

before(async () => {
  sandbox();
  integ = await import('../core/integrations.js');
});

test('Claude Desktop: giữ cấu hình cũ, thêm nuaxospt, sao lưu', () => {
  const file = integ.claudeDesktopConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { khac: { command: 'x' } }, theme: 'dark' }));
  integ.installClaudeDesktop(launch);
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(cfg.theme, 'dark');
  assert.equal(cfg.mcpServers.khac.command, 'x');
  assert.equal(cfg.mcpServers['nuaxospt'].env.ELECTRON_RUN_AS_NODE, '1');
  assert.ok(fs.existsSync(file + '.bak-nuaxospt'));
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
  assert.equal(cfg.mcpServers['nuaxospt'].type, 'stdio');
  assert.equal(integ.claudeCodeInstalled(), true);
});

test('Codex: thêm bảng TOML, cài lại không bị nhân đôi, giữ bảng khác', () => {
  const file = integ.codexConfigPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'model = "gpt-5"\n\n[mcp_servers.khac]\ncommand = "y"\n');
  integ.installCodex(launch);
  integ.installCodex(launch);
  const t = fs.readFileSync(file, 'utf8');
  assert.equal(t.match(/\[mcp_servers\.nuaxospt\]/g).length, 1);
  assert.match(t, /model = "gpt-5"/);
  assert.match(t, /\[mcp_servers\.khac\]\ncommand = "y"/);
  assert.match(t, /command = "\/Applications\/NuaXospt.app\/Contents\/MacOS\/NuaXospt"/);
  assert.match(t, /env = \{ "ELECTRON_RUN_AS_NODE" = "1", "AI_RELAY_MCP" = "1" \}/);
  assert.equal(integ.codexInstalled(), true);
});

test('stripCodexBlock xoá cả bảng con', () => {
  const t = 'a = 1\n[mcp_servers.nuaxospt]\ncommand = "x"\n[mcp_servers.nuaxospt.env]\nK = "v"\n[other]\nb = 2\n';
  assert.equal(integ.stripCodexBlock(t), 'a = 1\n[other]\nb = 2\n');
});

test('cầu nối MCP tổng quát: thêm AI bất kỳ với đường dẫn JSON và key tuỳ chọn, cài 1 bấm', async () => {
  const store = await import('../core/store.js');
  const custom = store.saveApp(null, {
    label: 'Custom MCP IDE',
    appName: 'CustomIDE',
    bridge: 'mcp',
    mcpConfigPath: '~/.config/custom-mcp-ide/settings.json',
    mcpKey: 'context_servers',
  });
  const apps = store.listApps();
  const before = integ.integrationStatus(apps);
  assert.ok(before[custom.id]);
  assert.equal(before[custom.id].installed, false);
  assert.equal(before[custom.id].custom, true);

  integ.install(custom.id, launch, apps);
  const after = integ.integrationStatus(apps);
  assert.equal(after[custom.id].installed, true);

  const written = JSON.parse(fs.readFileSync(after[custom.id].file, 'utf8'));
  assert.equal(written.context_servers.nuaxospt.command, launch.command);

  const snippet = JSON.parse(integ.mcpSnippet(launch));
  assert.equal(snippet.mcpServers.nuaxospt.env.AI_RELAY_MCP, '1');

  const acc = store.addAccount({ email: 'zed@test.com', aiName: 'Zed AI', kind: custom.id });
  assert.equal(store.setAccountTokenState(acc.id, 'near').nearLimit, true);
  assert.equal(store.setAccountTokenState(acc.id, 'exhausted').tokenState, 'exhausted');
  assert.equal(store.setAccountTokenState(acc.id, 'ready').nearLimit, false);

  // Tự chữa đường dẫn cầu nối MCP khi chuyển từ bản dev sang bản /Applications/NuaXospt.app
  const prodLaunch = { command: '/Applications/NuaXospt.app/Contents/MacOS/NuaXospt', args: ['/Applications/NuaXospt.app/Contents/Resources/app/mcp/server.js'], env: { ELECTRON_RUN_AS_NODE: '1', AI_RELAY_MCP: '1' } };
  const repaired = integ.repairInstalledBridges(prodLaunch, store.listApps());
  assert.ok(repaired.includes(custom.id));
  const healed = JSON.parse(fs.readFileSync(after[custom.id].file, 'utf8'));
  assert.equal(healed.context_servers.nuaxospt.command, prodLaunch.command);

  store.removeAccount(acc.id);
  store.resetApp(custom.id);
});
