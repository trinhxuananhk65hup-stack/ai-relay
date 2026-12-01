import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('kiểm tra cú pháp toàn bộ giao diện (v5.js + renderer.js nạp chung scope) và tiến trình chính để không bao giờ bị màn hình trắng', () => {
  const v5 = fs.readFileSync(path.join(root, 'app/renderer/v5.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'app/renderer/renderer.js'), 'utf8');

  // Nạp riêng từng file
  assert.doesNotThrow(() => new vm.Script(v5, { filename: 'v5.js' }));
  assert.doesNotThrow(() => new vm.Script(renderer, { filename: 'renderer.js' }));

  // Nạp chung một global scope giống hệt <script src="v5.js"> + <script src="renderer.js"> trong index.html
  assert.doesNotThrow(() => new vm.Script(`${v5}\n;\n${renderer}`, { filename: 'combined-renderer.js' }));

  // Kiểm tra cú pháp ESM của main.mjs, preload.cjs, mcp/server.js và toàn bộ core/*.js
  const filesToCheck = [
    'app/main.mjs',
    'app/preload.cjs',
    'mcp/server.js',
    ...fs.readdirSync(path.join(root, 'core')).filter((f) => f.endsWith('.js')).map((f) => `core/${f}`),
  ];
  for (const rel of filesToCheck) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }

  // Kiểm tra cú pháp các script .command trên macOS (chặn lỗi hỏng đầu dòng #!/bin/bash)
  for (const sh of ['chay-thu.command', 'donggoi.command', 'scripts/node-env.sh']) {
    const content = fs.readFileSync(path.join(root, sh), 'utf8');
    if (sh.endsWith('.command')) {
      assert.ok(content.startsWith('#!/bin/bash\n'), `${sh} phải bắt đầu bằng #!/bin/bash`);
    }
    execFileSync('/bin/bash', ['-n', path.join(root, sh)]);
  }
});
