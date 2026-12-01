import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeApps, guessApp } from '../core/apps.js';
import { install, integrationStatus } from '../core/integrations.js';

test('Antigravity có sẵn trong danh sách AI phổ biến và hỗ trợ cài cầu nối MCP', () => {
  const apps = mergeApps({});
  assert.ok(apps.antigravity);
  assert.equal(apps.antigravity.label, 'Antigravity');
  assert.equal(guessApp(apps, 'Antigra Pro'), 'antigravity');
  assert.equal(guessApp(apps, 'agy cli'), 'antigravity');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nuaxospt-anti-'));
  process.env.AI_RELAY_USER_HOME = tmp;
  assert.equal(integrationStatus().antigravity.installed, false);
  install('antigravity', { command: '/bin/node', args: ['mcp/server.js'] });
  assert.equal(integrationStatus().antigravity.installed, true);
  delete process.env.AI_RELAY_USER_HOME;
  fs.rmSync(tmp, { recursive: true, force: true });
});
