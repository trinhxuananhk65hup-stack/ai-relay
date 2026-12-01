import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** Tạo thư mục tạm riêng cho mỗi bài kiểm thử, trỏ AI Relay và HOME giả vào đó. */
export function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-relay-test-'));
  process.env.AI_RELAY_HOME = path.join(root, 'AI-Relay');
  process.env.AI_RELAY_USER_HOME = path.join(root, 'home');
  fs.mkdirSync(process.env.AI_RELAY_USER_HOME, { recursive: true });
  return root;
}
