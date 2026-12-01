// Chế độ rảnh tay (Autopilot): tự động phê duyệt các yêu cầu của công cụ AI KHI BẠN CHO PHÉP.
// - Tự duyệt việc con trong NuaXospt (không dừng chờ bấm "Duyệt & chạy").
// - Tự chuyển sang công cụ dự phòng còn token khi hết token.
// - (macOS, cần quyền Trợ năng) Tự bấm nút Allow / Accept trong cửa sổ các app AI được liệt kê (Claude, Antigravity, Cursor…),
//   CHỈ khớp đúng tên nút an toàn, KHÔNG bấm vào app ngoài danh sách. Mọi lần tự bấm đều ghi vào ACTIONS.md.
import { execFile } from 'node:child_process';
import { loadConfig, saveConfig } from './store.js';

export const DEFAULT_AUTOPILOT = {
  enabled: false,
  autoApproveJobs: true,
  autoSwitchTool: true,
  autoAcceptApps: true,
  apps: ['Claude', 'Antigravity', 'Cursor'],
  buttons: ['Allow for this chat', 'Allow Once', 'Allow once', 'Always allow', 'Allow', 'Approve', 'Accept', 'Cho phép'],
};

const SAFE_NAME = /^[\p{L}\p{N} ._()&+-]{1,60}$/u;

export function autopilotSettings() {
  const raw = loadConfig().autopilot || {};
  return {
    ...DEFAULT_AUTOPILOT,
    ...raw,
    apps: Array.isArray(raw.apps) && raw.apps.length ? raw.apps : DEFAULT_AUTOPILOT.apps,
    buttons: Array.isArray(raw.buttons) && raw.buttons.length ? raw.buttons : DEFAULT_AUTOPILOT.buttons,
  };
}

export function setAutopilotSettings(patch) {
  const cfg = loadConfig();
  const cur = autopilotSettings();
  if (patch.enabled !== undefined) cur.enabled = !!patch.enabled;
  if (patch.autoApproveJobs !== undefined) cur.autoApproveJobs = !!patch.autoApproveJobs;
  if (patch.autoSwitchTool !== undefined) cur.autoSwitchTool = !!patch.autoSwitchTool;
  if (patch.autoAcceptApps !== undefined) cur.autoAcceptApps = !!patch.autoAcceptApps;
  if (patch.apps !== undefined) {
    const arr = (Array.isArray(patch.apps) ? patch.apps : String(patch.apps).split(',')).map((x) => x.trim()).filter((x) => SAFE_NAME.test(x));
    if (arr.length) cur.apps = [...new Set(arr)];
  }
  cfg.autopilot = cur;
  saveConfig(cfg);
  return cur;
}

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * Dựng AppleScript kiểm tra hộp thoại/cửa sổ của các app AI trong danh sách trắng.
 * Nếu thấy nút khớp chính xác tên trong `buttons` thì bấm và trả về "<app>|<nút>".
 */
export function buildAcceptScript(apps = DEFAULT_AUTOPILOT.apps, buttons = DEFAULT_AUTOPILOT.buttons) {
  const safeApps = apps.filter((a) => SAFE_NAME.test(a));
  const safeBtns = buttons.filter((b) => SAFE_NAME.test(b));
  if (!safeApps.length || !safeBtns.length) return '';
  const appList = `{${safeApps.map((a) => `"${esc(a)}"`).join(', ')}}`;
  const btnList = `{${safeBtns.map((b) => `"${esc(b)}"`).join(', ')}}`;
  return `
set targetApps to ${appList}
set targetBtns to ${btnList}
tell application "System Events"
  repeat with appName in targetApps
    if exists (process appName) then
      tell process appName
        try
          repeat with w in windows
            -- Ưu tiên hộp thoại (sheet) trước, sau đó mới tới nút trong cửa sổ
            try
              repeat with sh in sheets of w
                repeat with b in buttons of sh
                  set bt to name of b
                  if bt is in targetBtns then
                    click b
                    return (appName as text) & "|" & bt
                  end if
                end repeat
              end repeat
            end try
            try
              set allBtns to entire contents of w
              repeat with el in allBtns
                if class of el is button then
                  set bt to name of el
                  if bt is in targetBtns then
                    click el
                    return (appName as text) & "|" & bt
                  end if
                end if
              end repeat
            end try
          end repeat
        end try
      end tell
    end if
  end repeat
end tell
return ""
`.trim();
}

/** Quét một nhịp và tự bấm Accept nếu có hộp thoại xin quyền trong app AI. */
export function scanAndAcceptApps({ settings = autopilotSettings(), platform = process.platform, runner = null } = {}) {
  if (platform !== 'darwin' || !settings.enabled || !settings.autoAcceptApps) {
    return Promise.resolve({ clicked: false });
  }
  const script = buildAcceptScript(settings.apps, settings.buttons);
  if (!script) return Promise.resolve({ clicked: false });
  const run = runner || ((sc) => new Promise((resolve) => {
    execFile('osascript', ['-e', sc], { timeout: 6000 }, (err, out) => resolve({ ok: !err, out: String(out || '').trim() }));
  }));
  return run(script).then((r) => {
    if (!r.ok || !r.out || !r.out.includes('|')) return { clicked: false };
    const [app, button] = r.out.split('|');
    return { clicked: true, app, button };
  });
}
