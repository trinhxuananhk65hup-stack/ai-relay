// Theo dõi lượt dùng token của từng công cụ theo khung 5 giờ (giống cách ccusage tính "block") để biết công cụ nào sắp cạn.
import fs from 'node:fs';
import path from 'node:path';
import { relayHome } from './paths.js';

const file = () => path.join(relayHome(), 'usage.jsonl');
export const WINDOW_HOURS = 5;

/** Ghi một lần dùng (tokens = tổng token của lượt). */
export function recordUsage(toolId, usage, { projectId = null, kind = 'chat' } = {}) {
  const tokens = totalTokens(usage);
  if (!toolId || !tokens) return;
  fs.mkdirSync(relayHome(), { recursive: true });
  fs.appendFileSync(file(), JSON.stringify({ at: new Date().toISOString(), tool: toolId, tokens, projectId, kind }) + '\n');
}

export function totalTokens(u) {
  if (!u) return 0;
  if (typeof u === 'number') return u;
  if (u.total_tokens) return Number(u.total_tokens) || 0;
  return ['input_tokens', 'output_tokens', 'thinking_tokens', 'cache_creation_input_tokens'].reduce((s, k) => s + (Number(u[k]) || 0), 0);
}

function readAll(sinceMs) {
  try {
    return fs.readFileSync(file(), 'utf8').split('\n').filter(Boolean).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    }).filter((e) => e && Date.parse(e.at) >= sinceMs);
  } catch {
    return [];
  }
}

/** Tổng token và số lượt của mỗi công cụ trong khung giờ gần nhất. */
export function usageByTool({ hours = WINDOW_HOURS, now = Date.now() } = {}) {
  const out = {};
  for (const e of readAll(now - hours * 3600_000)) {
    const u = (out[e.tool] ||= { tokens: 0, turns: 0, first: e.at });
    u.tokens += e.tokens;
    u.turns++;
  }
  return out;
}

/** Tổng token theo dự án (để biết dự án nào tốn nhiều). */
export function usageByProject({ hours = 24 * 30, now = Date.now() } = {}) {
  const out = {};
  for (const e of readAll(now - hours * 3600_000)) if (e.projectId) out[e.projectId] = (out[e.projectId] || 0) + e.tokens;
  return out;
}
