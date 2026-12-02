// Đồng bộ 2 chiều tiến độ & bộ nhớ dự án ngay trong thư mục làm việc của dự án (<workdir>/.nuaxospt/).
// Mục đích:
// 1. Khi bàn giao sang bất kỳ con AI mới nào (Antigravity, Claude, Cursor, Windsurf, Codex…), AI mở thư mục dự án là tự đọc được ngay
//    mục tiêu, tiến độ công việc, bàn giao mới nhất, Rule/Skill và các dự án liên kết thông qua `.nuaxospt/TIEN-DO.md`.
// 2. Ngay cả khi AI đang làm bị hết sạch 100% token giữa chừng hoặc chưa cài cầu nối MCP, nếu AI đã cập nhật `.nuaxospt/STATE.md`
//    hoặc `.nuaxospt/TASKS.md` trực tiếp trong thư mục, NuaXospt sẽ tự hút ngược bản mới nhất đó về bộ nhớ trung tâm (0 token).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getProject,
  getAccount,
  projectPaths,
  readProjectDocs,
  tailLines,
  linkedProjects,
  appendLog,
  setFolderSyncHook,
} from './store.js';
import { tasksPath, listTasks, setTaskSyncHook, reconcileTasksFromStateMarkdown } from './tasks.js';
import { libraryContextForProject } from './library.js';

export const SYNC_DIR_NAME = '.nuaxospt';

const sha256 = (s) => crypto.createHash('sha256').update(String(s || ''), 'utf8').digest('hex');

function readTextSafe(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function mtimeMsSafe(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export function workdirSyncPaths(workdir) {
  if (!workdir) return null;
  const dir = path.join(path.resolve(workdir), SYNC_DIR_NAME);
  return {
    root: path.resolve(workdir),
    dir,
    gitignore: path.join(dir, '.gitignore'),
    overview: path.join(dir, 'TIEN-DO.md'),
    state: path.join(dir, 'STATE.md'),
    tasks: path.join(dir, 'TASKS.md'),
    project: path.join(dir, 'PROJECT.md'),
    decisions: path.join(dir, 'DECISIONS.md'),
    meta: path.join(dir, 'meta.json'),
  };
}

function renderOverview(p, docs, tasksText) {
  const owner = p.ownerAccountId ? getAccount(p.ownerAccountId) : null;
  const links = linkedProjects(p.id);
  const libText = libraryContextForProject(p.id, { maxChars: 10000 });
  const otherFolders = (p.folders || []).filter((f) => !f.primary);

  const lines = [
    `# Tiến độ & Bộ nhớ dự án: ${p.name}`,
    '',
    `> File này được **NuaXospt** tự động cập nhật trong thư mục dự án (\`.nuaxospt/TIEN-DO.md\`).`,
    `> - **Khi bắt đầu phiên mới / chuyển sang AI mới:** đọc file này là nắm trọn mục tiêu, việc đã xong, việc đang dở và Rule/Skill của dự án.`,
    `> - **Khi đang làm việc:** sau mỗi bước quan trọng, hãy cập nhật \`.nuaxospt/STATE.md\` và đánh dấu \`[x]\` trong \`.nuaxospt/TASKS.md\` (hoặc gọi \`write_handoff\` / \`complete_task\` nếu có cầu nối MCP \`nuaxospt\`). Nhờ vậy, nếu tài khoản hết sạch token đột ngột, AI kế tiếp mở thư mục này vẫn nối tiếp được 100%.`,
    '',
    '## Thông tin chung',
    `- **Mã dự án:** \`${p.id}\``,
    p.goal ? `- **Mục tiêu:** ${p.goal}` : '',
    `- **Thư mục chính:** \`${p.workdir}\``,
    otherFolders.length ? `- **Thư mục phụ:** ${otherFolders.map((f) => `\`${f.path}\`${f.label ? ` (${f.label})` : ''}`).join(', ')}` : '',
    p.deadline ? `- **Hạn hoàn thành:** ${p.deadline}` : '',
    owner ? `- **AI đang phụ trách:** ${owner.name}` : '',
    `- **Cập nhật đồng bộ lúc:** ${new Date().toISOString()}`,
    '',
    '---',
    '',
    '## 1. Danh sách công việc (`.nuaxospt/TASKS.md`)',
    tasksText.trim() || '_Chưa có danh sách công việc._',
    '',
    '---',
    '',
    '## 2. Bản bàn giao hiện trạng (`.nuaxospt/STATE.md`)',
    docs.state.trim() || '_Chưa có bản bàn giao._',
  ];

  if (docs.autoDigest && docs.autoDigest.trim()) {
    lines.push(
      '',
      '---',
      '',
      '## 3. Tóm tắt tự động từ phiên gần nhất (`AUTO-DIGEST`)',
      docs.autoDigest.trim().slice(0, 8000),
    );
  }

  lines.push(
    '',
    '---',
    '',
    '## 4. Quyết định & Cách đã thử (`.nuaxospt/DECISIONS.md`)',
    docs.decisions.trim() || '_Chưa có ghi nhận._',
  );

  if (libText) {
    lines.push('', '---', '', libText);
  }

  if (links.length) {
    lines.push(
      '',
      '---',
      '',
      '## Dự án liên kết (được phép đọc chéo)',
      ...links.map((l) => `- **${l.name}** (\`${l.id}\`)${l.workdir ? ` — thư mục: \`${l.workdir}\`` : ''}${l.goal ? ` — ${l.goal}` : ''}`),
    );
  }

  const recentLog = tailLines(docs.log || '', 20).trim();
  if (recentLog) {
    lines.push('', '---', '', '## Nhật ký gần đây', recentLog);
  }

  return lines.filter((x) => x !== undefined).join('\n') + '\n';
}

let inSync = false;

/**
 * Ghi bộ file tiến độ mới nhất từ NuaXospt vào `<workdir>/.nuaxospt/`.
 * Chỉ ghi khi thư mục chính (`p.workdir`) đang tồn tại trên ổ đĩa; không bao giờ tạo thư mục gốc hộ người dùng nếu ổ đĩa chưa gắn.
 */
export function syncToWorkdir(projectId) {
  if (inSync) return null;
  const p = getProject(projectId);
  if (!p?.workdir) return null;
  let st;
  try {
    st = fs.statSync(p.workdir);
  } catch {
    return null;
  }
  if (!st.isDirectory()) return null;

  inSync = true;
  try {
    const sp = workdirSyncPaths(p.workdir);
    fs.mkdirSync(sp.dir, { recursive: true });
    // Giữ git status của dự án sạch sẽ trừ khi người dùng chủ động bỏ ignore.
    if (!fs.existsSync(sp.gitignore)) {
      fs.writeFileSync(sp.gitignore, '*\n');
    }

    const docs = readProjectDocs(p.id);
    const tPath = tasksPath(p.id);
    const tasksText = fs.existsSync(tPath) ? readTextSafe(tPath) : '# Công việc\n';

    fs.writeFileSync(sp.project, docs.project || '');
    fs.writeFileSync(sp.state, docs.state || '');
    fs.writeFileSync(sp.decisions, docs.decisions || '');
    fs.writeFileSync(sp.tasks, tasksText);
    fs.writeFileSync(sp.overview, renderOverview(p, docs, tasksText));

    const meta = {
      projectId: p.id,
      projectName: p.name,
      syncedAt: new Date().toISOString(),
      hashes: {
        state: sha256(docs.state || ''),
        tasks: sha256(tasksText),
        decisions: sha256(docs.decisions || ''),
        project: sha256(docs.project || ''),
      },
    };
    fs.writeFileSync(sp.meta, JSON.stringify(meta, null, 2) + '\n');
    return { synced: true, dir: sp.dir, overview: sp.overview, syncedAt: meta.syncedAt };
  } finally {
    inSync = false;
  }
}

/**
 * Kiểm tra xem AI hoặc người dùng có vừa sửa trực tiếp `.nuaxospt/STATE.md`, `TASKS.md`, `DECISIONS.md`
 * ngay trong thư mục dự án hay không. Nếu có bản mới hơn, tự hút ngược về NuaXospt rồi đồng bộ lại `TIEN-DO.md`.
 */
export function pullFromWorkdir(projectId) {
  if (inSync) return { pulled: [] };
  const p = getProject(projectId);
  if (!p?.workdir) return { pulled: [] };
  const sp = workdirSyncPaths(p.workdir);
  if (!sp || !fs.existsSync(sp.dir)) {
    // Chưa có .nuaxospt trong thư mục -> khởi tạo luôn để sẵn sàng cho AI đọc
    const init = syncToWorkdir(p.id);
    return { pulled: [], initialized: !!init };
  }

  let savedMeta = null;
  try {
    savedMeta = JSON.parse(fs.readFileSync(sp.meta, 'utf8'));
  } catch {
    savedMeta = null;
  }
  // Tránh hút nhầm nếu thư mục đang chứa .nuaxospt của một dự án khác
  if (savedMeta?.projectId && savedMeta.projectId !== p.id) {
    return { pulled: [], conflictProjectId: savedMeta.projectId };
  }

  const baseHashes = savedMeta?.hashes || {};
  const pp = projectPaths(p.id);
  const tPath = tasksPath(p.id);
  const pairs = [
    { key: 'state', workFile: sp.state, centralFile: pp.state },
    { key: 'tasks', workFile: sp.tasks, centralFile: tPath },
    { key: 'decisions', workFile: sp.decisions, centralFile: pp.decisions },
  ];

  const pulled = [];
  inSync = true;
  try {
    for (const { key, workFile, centralFile } of pairs) {
      if (!fs.existsSync(workFile)) continue;
      const workText = readTextSafe(workFile);
      if (!workText.trim()) continue;
      const centralText = readTextSafe(centralFile);
      const workHash = sha256(workText);
      const centralHash = sha256(centralText);
      if (workHash === centralHash) continue;

      const baseHash = baseHashes[key];
      let takeWork = false;
      if (baseHash) {
        if (workHash !== baseHash && centralHash === baseHash) {
          // Chỉ có file ngoài thư mục được AI/người dùng sửa -> lấy chắc chắn 100%
          takeWork = true;
        } else if (workHash !== baseHash && centralHash !== baseHash) {
          // Cả hai bên cùng đổi -> bên nào sửa mới hơn theo mtime thì thắng
          takeWork = mtimeMsSafe(workFile) > mtimeMsSafe(centralFile);
        }
      } else {
        takeWork = mtimeMsSafe(workFile) > mtimeMsSafe(centralFile);
      }

      if (takeWork) {
        fs.mkdirSync(path.dirname(centralFile), { recursive: true });
        fs.writeFileSync(centralFile, workText);
        pulled.push(key);
      }
    }

    if (pulled.length) {
      appendLog(p.id, `Tự hút cập nhật mới từ thư mục dự án (.nuaxospt: ${pulled.join(', ')})`, 'NuaXospt');
    }
  } finally {
    inSync = false;
  }

  // Nếu AI bên ngoài cập nhật .nuaxospt/STATE.md (mục Đã xong) mà chưa sửa TASKS.md, tự động đối chiếu tick tiến độ luôn!
  if (pulled.includes('state') && !pulled.includes('tasks')) {
    try {
      reconcileTasksFromStateMarkdown(p.id, readTextSafe(projectPaths(p.id).state), { addNewNext: false }, 'Đồng bộ thư mục');
    } catch { /* bỏ qua */ }
  }
  // Luôn làm mới lại TIEN-DO.md và bảng băm để hai đầu khớp nhau hoàn toàn
  const synced = syncToWorkdir(p.id);
  // Đảm bảo listTasks hợp lệ nếu TASKS.md vừa được cập nhật
  if (pulled.includes('tasks')) {
    try { listTasks(p.id); } catch { /* bỏ qua */ }
  }
  return { pulled, syncedAt: synced?.syncedAt || null, overview: sp.overview };
}

/** Trạng thái đồng bộ thư mục của một dự án (dùng hiển thị trên giao diện). */
export function workdirSyncStatus(projectId) {
  const p = getProject(projectId);
  if (!p?.workdir) return { enabled: false };
  const sp = workdirSyncPaths(p.workdir);
  if (!fs.existsSync(sp.overview)) return { enabled: true, exists: false, overview: sp.overview, dir: sp.dir };
  let syncedAt = null;
  try {
    syncedAt = JSON.parse(fs.readFileSync(sp.meta, 'utf8')).syncedAt || null;
  } catch {
    syncedAt = new Date(mtimeMsSafe(sp.overview)).toISOString();
  }
  return { enabled: true, exists: true, overview: sp.overview, dir: sp.dir, syncedAt };
}

// Tự đăng ký hook đồng bộ ngay khi module được nạp.
setFolderSyncHook(syncToWorkdir);
setTaskSyncHook(syncToWorkdir);
