// Kho lưu trữ Rule (quy tắc) và Skill (kỹ năng / kinh nghiệm đúc rút) dùng chung cho mọi dự án.
// Lưu dạng file Markdown thuần trong ~/NuaXospt/library/{rules,skills}/<id>.md để tự động được sao lưu cùng git của NuaXospt.
import fs from 'node:fs';
import path from 'node:path';
import { relayHome } from './paths.js';
import { slugify, getProject, requireProject, updateProject, readProjectDocs, appendLog } from './store.js';

export const LIBRARY_KINDS = { rule: 'Rule (quy tắc)', skill: 'Skill (kỹ năng)' };

export const libraryDir = () => path.join(relayHome(), 'library');
export const kindDir = (kind) => {
  if (!LIBRARY_KINDS[kind]) throw new Error(`Loại không hợp lệ: ${kind} (chỉ nhận rule hoặc skill)`);
  return path.join(libraryDir(), kind === 'rule' ? 'rules' : 'skills');
};

function itemPath(kind, id) {
  if (!/^[a-z0-9-]{1,80}$/.test(String(id))) throw new Error('Mã Rule/Skill không hợp lệ');
  return path.join(kindDir(kind), `${id}.md`);
}

function parseFrontmatter(raw) {
  const s = String(raw || '');
  const m = s.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: s.trim() };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) meta[kv[1].trim()] = kv[2].trim();
  }
  return { meta, body: m[2].trim() };
}

function renderFrontmatter(meta, body) {
  const lines = ['---'];
  for (const [k, v] of Object.entries(meta)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') lines.push(`${k}: ${String(v).replace(/\n+/g, ' ').trim()}`);
  }
  lines.push('---', '', String(body || '').trim(), '');
  return lines.join('\n');
}

function readItem(kind, id) {
  const file = itemPath(kind, id);
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const st = fs.statSync(file);
  return {
    id,
    kind,
    title: meta.title || id,
    description: meta.description || '',
    tags: meta.tags ? meta.tags.split(',').map((x) => x.trim()).filter(Boolean) : [],
    sourceProject: meta.sourceProject || '',
    updatedAt: meta.updatedAt || st.mtime.toISOString(),
    file,
    content: body,
  };
}

export function listLibrary(kind = null) {
  const kinds = kind ? [kind] : ['rule', 'skill'];
  const out = [];
  for (const k of kinds) {
    const dir = kindDir(k);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md')) continue;
      const id = f.slice(0, -3);
      try {
        const it = readItem(k, id);
        if (it) out.push(it);
      } catch { /* bỏ qua file tên không hợp lệ */ }
    }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export function getLibraryItem(kind, id) {
  const it = readItem(kind, id);
  if (!it) throw new Error(`Không tìm thấy ${kind} "${id}" trong kho`);
  return it;
}

/** Tạo mới (id = null) hoặc cập nhật một Rule / Skill trong kho. */
export function saveLibraryItem({ id = null, kind, title, description = '', content = '', tags = [], sourceProject = '' }) {
  if (!LIBRARY_KINDS[kind]) throw new Error(`Loại không hợp lệ: ${kind}`);
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Cần đặt tên cho Rule/Skill');
  const cleanContent = String(content || '').trim();
  if (!cleanContent) throw new Error('Cần nội dung cho Rule/Skill');
  fs.mkdirSync(kindDir(kind), { recursive: true });
  let finalId = id ? slugify(id) : slugify(cleanTitle);
  if (!id) {
    const base = finalId;
    let i = 2;
    while (fs.existsSync(itemPath(kind, finalId))) finalId = `${base}-${i++}`;
  }
  const tagStr = (Array.isArray(tags) ? tags : String(tags || '').split(',')).map((x) => x.trim()).filter(Boolean).join(', ');
  const raw = renderFrontmatter({
    title: cleanTitle,
    description: String(description || '').trim(),
    tags: tagStr,
    sourceProject: String(sourceProject || '').trim(),
    updatedAt: new Date().toISOString(),
  }, cleanContent);
  const file = itemPath(kind, finalId);
  fs.writeFileSync(`${file}.tmp`, raw);
  fs.renameSync(`${file}.tmp`, file);
  return getLibraryItem(kind, finalId);
}

/** Nhập một file .md từ máy vào kho Rule/Skill. */
export function importLibraryFile({ kind, filePath, title = '' }) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('Không tìm thấy file để nhập');
  const raw = fs.readFileSync(filePath, 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  const fallbackTitle = path.basename(filePath, path.extname(filePath));
  return saveLibraryItem({
    kind,
    title: title || meta.title || heading || fallbackTitle,
    description: meta.description || `Nhập từ ${path.basename(filePath)}`,
    tags: meta.tags || '',
    content: body || raw,
  });
}

/** Đúc rút nhanh kinh nghiệm (DECISIONS.md + STATE.md) của một dự án thành một Rule hoặc Skill mới trong kho. */
export function extractFromProject(projectId, { kind = 'skill', title = '', description = '' } = {}) {
  const p = requireProject(projectId);
  const docs = readProjectDocs(p.id);
  const parts = [];
  if (docs.decisions && docs.decisions.trim()) parts.push(docs.decisions.trim());
  const pick = (h) => {
    const m = docs.state.match(new RegExp(`## ${h}\\n([\\s\\S]*?)(?=\\n## |$)`));
    return m ? m[1].trim() : '';
  };
  for (const sec of ['Quyết định quan trọng', 'Đã thử nhưng không được', 'Ghi chú']) {
    const txt = pick(sec);
    if (txt) parts.push(`## ${sec}\n\n${txt}`);
  }
  const content = parts.length ? parts.join('\n\n') : (docs.project || '').trim() || `Kinh nghiệm từ dự án ${p.name}`;
  return saveLibraryItem({
    kind,
    title: title || `Kinh nghiệm từ ${p.name}`,
    description: description || `Đúc rút từ dự án "${p.name}"`,
    sourceProject: p.id,
    content,
  });
}

export function deleteLibraryItem(kind, id) {
  const file = itemPath(kind, id);
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
}

// ---------- Áp Rule / Skill cho dự án ----------
export function projectLibrary(projectId) {
  const p = getProject(projectId);
  if (!p) return { rules: [], skills: [] };
  const rules = (p.rules || []).map((id) => readItem('rule', id)).filter(Boolean);
  const skills = (p.skills || []).map((id) => readItem('skill', id)).filter(Boolean);
  return { rules, skills };
}

export function setProjectLibrary(projectId, { rules, skills }) {
  const p = requireProject(projectId);
  const patch = {};
  if (rules !== undefined) patch.rules = [...new Set(rules)].filter((id) => !!readItem('rule', id));
  if (skills !== undefined) patch.skills = [...new Set(skills)].filter((id) => !!readItem('skill', id));
  const updated = updateProject(p.id, patch);
  appendLog(p.id, `Cập nhật Rule/Skill (${(updated.rules || []).length} rule, ${(updated.skills || []).length} skill)`, 'Người dùng');
  return updated;
}

/** Áp (hoặc gỡ) một Rule/Skill cho nhiều dự án cùng lúc. */
export function applyItemToProjects(kind, id, projectIds, attach = true) {
  getLibraryItem(kind, id);
  const field = kind === 'rule' ? 'rules' : 'skills';
  const changed = [];
  for (const pid of projectIds) {
    const p = getProject(pid);
    if (!p) continue;
    const cur = new Set(p[field] || []);
    if (attach) cur.add(id);
    else cur.delete(id);
    updateProject(p.id, { [field]: [...cur] });
    changed.push(p.id);
  }
  return changed;
}

/**
 * Đoạn tóm tắt đưa vào ngữ cảnh AI (tiết kiệm token):
 * - Rules: nhúng trực tiếp nội dung (giới hạn 2.500 ký tự/rule, tổng 6.000) vì AI phải tuân thủ ngay.
 * - Skills: chỉ liệt kê tên, mô tả ngắn và đường dẫn file (AI tự đọc khi cần bằng get_library_item hoặc đọc file).
 */
export function libraryContextForProject(projectId, { compact = false } = {}) {
  const { rules, skills } = projectLibrary(projectId);
  const out = [];
  if (rules.length) {
    out.push(compact ? 'Quy tắc (Rules) bắt buộc áp dụng:' : '## Quy tắc (Rules) áp dụng cho dự án này');
    let used = 0;
    for (const r of rules) {
      const cap = compact ? 500 : 2500;
      const maxTotal = compact ? 1500 : 6000;
      const body = r.content.length > cap ? `${r.content.slice(0, cap)} … (đọc đầy đủ: ${r.file})` : r.content;
      if (used + body.length > maxTotal) {
        out.push(`- **${r.title}** (id: ${r.id}): đọc tại ${r.file}`);
      } else {
        out.push(`### Rule: ${r.title} (id: ${r.id})`, body);
        used += body.length;
      }
    }
  }
  if (skills.length) {
    out.push('', compact ? 'Kỹ năng (Skills) đã gắn (chỉ đọc file khi cần):' : '## Kỹ năng (Skills) đã gắn cho dự án (đọc chi tiết khi cần bằng get_library_item hoặc mở file)');
    for (const s of skills) {
      out.push(`- **${s.title}** (id: ${s.id})${s.description ? `: ${s.description}` : ''} — file: ${s.file}`);
    }
  }
  return out.join('\n').trim();
}
