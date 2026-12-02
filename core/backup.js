// Sao lưu bộ nhớ NuaXospt (~/NuaXospt) bằng git: có đủ lịch sử từng thay đổi, đẩy lên GitHub/GitLab
// hoặc lưu gói (bundle) vào thư mục iCloud/Google Drive/Dropbox/ổ ngoài. Khôi phục được trên máy mới.
// KHÔNG BAO GIỜ sao lưu secrets.json (API key).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { relayHome, projectsDir } from './paths.js';
import { loadConfig, saveConfig, slugify } from './store.js';

const GITIGNORE = `# Do NuaXospt tạo: không sao lưu bí mật và file tạm
secrets.json
secrets.json.tmp
activity.json
*.tmp
.DS_Store
projects/*/snapshots/
projects/*/worktrees/
projects/*/checkpoints/
# Tài nguyên lớn (video, âm thanh, file dựng) không đưa lên git: dùng nơi lưu trữ thư mục
projects/*/assets/**/*.mp4
projects/*/assets/**/*.mov
projects/*/assets/**/*.mkv
projects/*/assets/**/*.webm
projects/*/assets/**/*.wav
projects/*/assets/**/*.aiff
projects/*/assets/**/*.zip
`;

function git(args, { cwd = relayHome(), timeout = 120_000 } = {}) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || err?.message || '') });
    });
  });
}

function friendlyGitError(raw, fallback) {
  const s = String(raw || '').trim();
  if (/non-fast-forward|fetch first|integrate the remote changes/i.test(s)) {
    const err = new Error('Trên repo GitHub đang có sẵn lịch sử sao lưu cũ khác với máy này (Git chặn ghi đè để bảo vệ dữ liệu cũ). Bấm "Đồng bộ nối tiếp" để giữ nguyên lịch sử cũ và đẩy bản hiện tại lên, hoặc dùng mục "Khôi phục" bên dưới nếu muốn tải bản cũ về.');
    err.diverged = true;
    return err;
  }
  if (/Could not resolve host|Failed to connect|Network is unreachable|Connection timed out|Operation timed out|TLS|SSL_ERROR/i.test(s)) {
    const err = new Error('Chưa kết nối được Internet lúc sao lưu (máy vừa mở nắp hoặc Wi-Fi đang kết nối lại). Đã lưu an toàn trên máy và sẽ tự đẩy bù lên GitHub khi có mạng.');
    err.transient = true;
    return err;
  }
  if (/Repository not found/i.test(s)) return new Error('Không tìm thấy repo này trên GitHub/GitLab (hãy kiểm tra lại đường dẫn hoặc tạo repo trước).');
  if (/Authentication failed|Permission to .* denied|could not read Username/i.test(s)) return new Error('Chưa đăng nhập Git trên máy hoặc tài khoản Git chưa có quyền ghi vào repo này.');
  return new Error(s.split('\n').filter((l) => !/^hint:/i.test(l.trim())).slice(-3).join(' ') || fallback);
}

async function mustGit(args, opts) {
  const r = await git(args, opts);
  if (!r.ok) throw friendlyGitError(r.err, `git ${args[0]} lỗi`);
  return r.out;
}

/** Biến ~/NuaXospt thành kho git (một lần). */
export async function ensureRepo() {
  const home = relayHome();
  fs.mkdirSync(home, { recursive: true });
  const gi = path.join(home, '.gitignore');
  if (!fs.existsSync(gi) || !fs.readFileSync(gi, 'utf8').includes('worktrees')) fs.writeFileSync(gi, GITIGNORE);
  // Bản cũ lỡ đưa mốc kiểm tra/nhánh riêng vào git: gỡ khỏi git (file vẫn giữ trên máy).
  await git(['rm', '-r', '-q', '--cached', '--ignore-unmatch', 'projects/*/worktrees', 'projects/*/checkpoints']);
  if (!fs.existsSync(path.join(home, '.git'))) {
    await mustGit(['init', '-q']);
    await git(['checkout', '-q', '-b', 'main']);
  }
  // Danh tính chỉ cho kho này (không đụng cấu hình git chung của bạn).
  if (!(await git(['config', 'user.email'])).out.trim()) {
    await mustGit(['config', 'user.email', 'nuaxospt@localhost']);
    await mustGit(['config', 'user.name', 'NuaXospt']);
  }
  // Phòng hờ: secrets.json lỡ được theo dõi từ trước thì gỡ khỏi git (file vẫn giữ trên máy).
  await git(['rm', '-q', '--cached', '--ignore-unmatch', 'secrets.json']);
}

/** Ghi một mốc lịch sử nếu có thay đổi. Trả về mã commit hoặc null. */
export async function commitAll(message = 'Sao lưu') {
  await ensureRepo();
  await mustGit(['add', '-A']);
  const st = await mustGit(['status', '--porcelain']);
  if (!st.trim()) return null;
  await mustGit(['commit', '-q', '-m', message]);
  return (await mustGit(['rev-parse', '--short', 'HEAD'])).trim();
}

export async function isDirty() {
  if (!fs.existsSync(path.join(relayHome(), '.git'))) return true;
  const r = await git(['status', '--porcelain']);
  return !!r.out.trim();
}

// ---------- nơi lưu trữ ----------
export function backupSettings() {
  const b = loadConfig().backup || {};
  return { targets: b.targets || [], auto: b.auto !== false, intervalMin: b.intervalMin || 15, lastBackupAt: b.lastBackupAt || null, lastResults: b.lastResults || [] };
}

function saveBackupSettings(patch) {
  const cfg = loadConfig();
  cfg.backup = { ...(cfg.backup || {}), ...patch };
  saveConfig(cfg);
  return backupSettings();
}

export function setBackupOptions({ auto, intervalMin }) {
  const patch = {};
  if (auto !== undefined) patch.auto = !!auto;
  if (intervalMin !== undefined) patch.intervalMin = Math.max(5, Math.min(1440, Number(intervalMin) || 15));
  return saveBackupSettings(patch);
}

/** Thêm nơi lưu trữ: { type: 'git', remote, branch } hoặc { type: 'folder', path, label }. */
export function addBackupTarget(t) {
  const targets = backupSettings().targets;
  let clean;
  if (t.type === 'git') {
    const remote = String(t.remote || '').trim();
    if (!/^(https:\/\/|git@|ssh:\/\/|file:\/\/|\/)/.test(remote)) throw new Error('Địa chỉ repo phải dạng https://github.com/<tên>/<repo>.git hoặc git@github.com:<tên>/<repo>.git');
    clean = { type: 'git', remote, branch: String(t.branch || 'main').trim() || 'main', label: t.label || remote.replace(/^https:\/\/|\.git$/g, '') };
  } else if (t.type === 'folder') {
    const p = String(t.path || '').trim();
    if (!p) throw new Error('Cần chọn thư mục lưu trữ');
    clean = { type: 'folder', path: path.resolve(p), label: t.label || path.basename(p) };
  } else throw new Error('Loại nơi lưu trữ không hợp lệ');
  clean.id = slugify(`${clean.type}-${clean.label}`);
  if (targets.some((x) => x.id === clean.id)) throw new Error('Nơi lưu trữ này đã có');
  return saveBackupSettings({ targets: [...targets, clean] });
}

export function removeBackupTarget(id) {
  return saveBackupSettings({ targets: backupSettings().targets.filter((t) => t.id !== id) });
}

/** Gợi ý thư mục đồng bộ đám mây có trên máy (iCloud, Google Drive, Dropbox, OneDrive). */
export function suggestCloudFolders(home) {
  const c = [
    ['iCloud Drive', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')],
    ['Dropbox', path.join(home, 'Dropbox')],
    ['OneDrive', path.join(home, 'OneDrive')],
  ];
  try {
    const cs = path.join(home, 'Library', 'CloudStorage');
    for (const d of fs.readdirSync(cs, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.') || /^iCloudDrive/i.test(d.name)) continue;
      const m = d.name.match(/^([A-Za-z]+)-(.+)$/);
      const brand = m ? m[1].replace(/([a-z])([A-Z])/g, '$1 $2') : d.name;
      // Google Drive: thư mục "My Drive"/"Drive của tôi" bên trong mới đồng bộ được.
      const inner = ['My Drive', 'Drive của tôi'].map((x) => path.join(cs, d.name, x)).find((x) => fs.existsSync(x));
      c.push([m ? `${brand} (${m[2]})` : brand, inner || path.join(cs, d.name)]);
    }
  } catch { /* không có */ }
  return c.filter(([, p]) => fs.existsSync(p)).map(([label, p]) => ({ label, path: path.join(p, 'NuaXospt-sao-luu') }));
}

/** Copy bản đọc được (không gồm .git và bí mật) để mở xem trực tiếp trên Drive. */
function mirrorFiles(dest) {
  const src = relayHome();
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    force: true,
    filter: (f) => {
      const rel = path.relative(src, f);
      return !(rel === '.git' || rel.startsWith(`.git${path.sep}`) || /(^|\/)secrets\.json/.test(rel) || /\/snapshots(\/|$)/.test(rel));
    },
  });
}

/** Sao lưu ngay lên mọi nơi lưu trữ đã chọn. */
export async function backupNow({ message = null, reason = 'Bấm tay' } = {}) {
  const commit = await commitAll(message || `Sao lưu ${new Date().toLocaleString('vi-VN')} (${reason})`);
  const results = [];
  for (const t of backupSettings().targets) {
    try {
      if (t.type === 'git') {
        await mustGit(['push', '-q', t.remote, `HEAD:refs/heads/${t.branch || 'main'}`], { timeout: 180_000 });
        results.push({ id: t.id, ok: true });
      } else {
        fs.mkdirSync(t.path, { recursive: true });
        const bundle = path.join(t.path, 'nuaxospt-data.bundle');
        await mustGit(['bundle', 'create', `${bundle}.tmp`, '--all']);
        fs.renameSync(`${bundle}.tmp`, bundle);
        mirrorFiles(path.join(t.path, 'nuaxospt-data'));
        results.push({ id: t.id, ok: true });
      }
    } catch (e) {
      results.push({ id: t.id, ok: false, error: e.message, diverged: !!e.diverged, transient: !!e.transient });
    }
  }
  const at = new Date().toISOString();
  saveBackupSettings({ lastBackupAt: at, lastResults: results });
  return { commit, results, at };
}

/**
 * Nối tiếp lịch sử hiện tại lên trên lịch sử cũ đang có trên repo từ xa (không mất lịch sử cũ,
 * giữ nguyên 100% dữ liệu đang có trên máy hiện tại và đẩy fast-forward sạch lên GitHub/GitLab).
 */
export async function syncBackupTarget(id) {
  const t = backupSettings().targets.find((x) => x.id === id && x.type === 'git');
  if (!t) throw new Error('Không tìm thấy repo sao lưu');
  await commitAll('Trước khi đồng bộ nối tiếp lịch sử sao lưu');
  if (!(await git(['rev-parse', '--verify', 'HEAD'])).ok) {
    await mustGit(['commit', '--allow-empty', '-q', '-m', 'Khởi tạo kho sao lưu']);
  }
  const branch = t.branch || 'main';
  await mustGit(['fetch', '-q', t.remote, branch], { timeout: 180_000 });
  const anc = await git(['merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD']);
  if (!anc.ok) {
    const tree = (await mustGit(['rev-parse', 'HEAD^{tree}'])).trim();
    const head = (await mustGit(['rev-parse', 'HEAD'])).trim();
    const remoteHead = (await mustGit(['rev-parse', 'FETCH_HEAD'])).trim();
    const merged = (await mustGit(['commit-tree', tree, '-p', head, '-p', remoteHead, '-m', 'Đồng bộ nối tiếp lịch sử sao lưu từ xa'])).trim();
    await mustGit(['reset', '--soft', merged]);
  }
  return backupNow({ reason: 'Đồng bộ nối tiếp' });
}

// ---------- lịch sử ----------
/** Các mốc lịch sử (mới nhất trước), có thể lọc theo dự án. */
export async function history({ projectId = null, limit = 100 } = {}) {
  if (!fs.existsSync(path.join(relayHome(), '.git'))) return [];
  const args = ['log', `-n${limit}`, '--format=%H%x09%cI%x09%s', '--name-only'];
  if (projectId) args.push('--', `projects/${projectId}/`);
  const r = await git(args);
  if (!r.ok) return [];
  const out = [];
  let cur = null;
  for (const line of r.out.split('\n')) {
    const m = line.match(/^([0-9a-f]{40})\t([^\t]+)\t(.*)$/);
    if (m) {
      cur = { commit: m[1], short: m[1].slice(0, 7), at: m[2], message: m[3], files: [] };
      out.push(cur);
    } else if (line.trim() && cur) cur.files.push(line.trim());
  }
  return out;
}

/** Nội dung dự án tại một mốc lịch sử. */
export async function projectAt(projectId, commit) {
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Error('Mã mốc lịch sử không hợp lệ');
  const show = async (f) => (await git(['show', `${commit}:projects/${projectId}/${f}`])).out;
  return { state: await show('STATE.md'), tasks: await show('TASKS.md'), log: await show('LOG.md'), project: await show('PROJECT.md'), meta: await show('relay.json') };
}

/** Khôi phục dự án về một mốc: tạo BẢN MỚI "<tên> (khôi phục …)", không đụng bản hiện tại. */
export async function restoreProjectAt(projectId, commit) {
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Error('Mã mốc lịch sử không hợp lệ');
  const files = (await mustGit(['ls-tree', '-r', '--name-only', commit, `projects/${projectId}/`])).split('\n').filter(Boolean);
  if (!files.length) throw new Error('Mốc này không có dự án đó');
  const stamp = new Date().toISOString().slice(0, 10);
  let id = `${projectId}-khoi-phuc-${stamp}`;
  let i = 2;
  while (fs.existsSync(path.join(projectsDir(), id))) id = `${projectId}-khoi-phuc-${stamp}-${i++}`;
  const dest = path.join(projectsDir(), id);
  for (const f of files) {
    const rel = f.slice(`projects/${projectId}/`.length);
    const target = path.join(dest, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const r = await new Promise((resolve) => execFile('git', ['show', `${commit}:${f}`], { cwd: relayHome(), encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 }, (err, out) => resolve(err ? null : out)));
    if (r) fs.writeFileSync(target, r);
  }
  const metaFile = path.join(dest, 'relay.json');
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    meta.name = `${meta.name} (khôi phục ${commit.slice(0, 7)})`;
    meta.links = [];
    meta.pendingHandoff = null;
    meta.orchestratorSessions = {};
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n');
  } catch { /* bỏ qua */ }
  return id;
}

// ---------- khôi phục trên máy mới ----------
/**
 * Tải bộ nhớ NuaXospt từ nơi sao lưu về máy này.
 * source: { type: 'git', remote } | { type: 'folder', path } (thư mục chứa nuaxospt-data.bundle).
 * Dữ liệu đang có trên máy (nếu có) được dời sang ~/NuaXospt.truoc-khoi-phuc-<thời điểm>, không xoá.
 */
export async function restoreFrom(source) {
  const home = relayHome();
  let from;
  if (source.type === 'git') from = String(source.remote || '').trim();
  else {
    from = path.join(path.resolve(source.path), 'nuaxospt-data.bundle');
    if (!fs.existsSync(from)) throw new Error(`Không thấy file nuaxospt-data.bundle trong ${source.path}`);
  }
  if (!from) throw new Error('Cần địa chỉ repo hoặc thư mục sao lưu');
  const tmp = `${home}.dang-khoi-phuc`;
  fs.rmSync(tmp, { recursive: true, force: true });
  await mustGit(['clone', '-q', from, tmp], { cwd: path.dirname(home), timeout: 600_000 });
  let movedTo = null;
  if (fs.existsSync(home)) {
    movedTo = `${home}.truoc-khoi-phuc-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.renameSync(home, movedTo);
  }
  fs.renameSync(tmp, home);
  // Giữ API key của máy này (nếu có) — bí mật không nằm trong bản sao lưu.
  if (movedTo && fs.existsSync(path.join(movedTo, 'secrets.json'))) fs.copyFileSync(path.join(movedTo, 'secrets.json'), path.join(home, 'secrets.json'));
  await git(['remote', 'remove', 'origin']);
  const cfg = loadConfig();
  if (source.type === 'git' && !(cfg.backup?.targets || []).some((t) => t.remote === from)) {
    try { addBackupTarget({ type: 'git', remote: from }); } catch { /* đã có */ }
  }
  return { restored: true, movedTo };
}

/** Thư mục của dự án không còn trên máy này (cần chọn lại sau khi khôi phục). */
export function missingFolders(projects) {
  const out = [];
  for (const p of projects) for (const f of p.folders || []) if (!fs.existsSync(f.path)) out.push({ projectId: p.id, projectName: p.name, ...f });
  return out;
}
