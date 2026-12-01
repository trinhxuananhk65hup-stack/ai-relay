// Bí mật (API key) của người dùng: mã hoá bằng Keychain macOS (Electron safeStorage) trước khi ghi ra đĩa.
// File ~/NuaXospt/secrets.json KHÔNG BAO GIỜ được sao lưu, đưa vào ngữ cảnh AI hay ghi vào nhật ký.
import fs from 'node:fs';
import path from 'node:path';
import { relayHome } from './paths.js';

let crypto = null; // { encrypt(text) -> Buffer, decrypt(Buffer) -> text, available() -> bool }

/** Tiến trình chính gắn bộ mã hoá (safeStorage). Kiểm thử gắn bộ giả. */
export function setSecretCrypto(c) {
  crypto = c;
}

export const secretsPath = () => path.join(relayHome(), 'secrets.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(secretsPath(), 'utf8'));
  } catch {
    return {};
  }
}

function save(data) {
  fs.mkdirSync(relayHome(), { recursive: true });
  const tmp = `${secretsPath()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, secretsPath());
}

export function secretsAvailable() {
  return !!crypto && crypto.available();
}

export function setSecret(name, value) {
  if (!secretsAvailable()) throw new Error('Chưa dùng được Keychain để mã hoá API key trên máy này.');
  const v = String(value || '').trim();
  const data = load();
  if (!v) delete data[name];
  else data[name] = crypto.encrypt(v).toString('base64');
  save(data);
}

export function getSecret(name) {
  const enc = load()[name];
  if (!enc || !secretsAvailable()) return null;
  try {
    return crypto.decrypt(Buffer.from(enc, 'base64'));
  } catch {
    return null;
  }
}

export function hasSecret(name) {
  return !!load()[name];
}

export function deleteSecret(name) {
  const data = load();
  delete data[name];
  save(data);
}

/** Che API key khi hiển thị: sk-…abcd */
export function maskSecret(v) {
  const s = String(v || '');
  return s.length <= 8 ? '••••' : `${s.slice(0, 3)}…${s.slice(-4)}`;
}
