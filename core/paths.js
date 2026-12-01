import os from 'node:os';
import path from 'node:path';

/** Thư mục gốc lưu toàn bộ dữ liệu của AI Relay (mặc định ~/AI-Relay). */
export function relayHome() {
  return process.env.AI_RELAY_HOME || path.join(os.homedir(), 'AI-Relay');
}

/** Thư mục home của người dùng (cho phép ghi đè khi kiểm thử). */
export function userHome() {
  return process.env.AI_RELAY_USER_HOME || os.homedir();
}

export const projectsDir = () => path.join(relayHome(), 'projects');
export const configPath = () => path.join(relayHome(), 'config.json');
export const projectDir = (id) => path.join(projectsDir(), id);
