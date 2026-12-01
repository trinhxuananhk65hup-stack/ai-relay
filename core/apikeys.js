// Kho API Key (Keychain Vault): quản lý không giới hạn ứng dụng/dịch vụ,
// mỗi dịch vụ có thể lưu nhiều API key với tên gợi nhớ, trạng thái hạn mức và key mặc định.
// Giá trị key thực tế luôn được mã hoá bằng macOS Keychain trong secrets.json, không bao giờ nằm trong config.json hay bản sao lưu.
import crypto from 'node:crypto';
import { loadConfig, saveConfig, slugify } from './store.js';
import { setSecret, getSecret, hasSecret, deleteSecret, maskSecret, secretsAvailable } from './secrets.js';

export const API_KEY_STATES = {
  ready: 'Sẵn sàng',
  near: 'Gần hết',
  exhausted: 'Hết hạn mức',
};

// Gợi ý các dịch vụ phổ biến (người dùng hoàn toàn có thể gõ bất kỳ tên app/dịch vụ nào khác).
export const SUGGESTED_SERVICES = [
  { id: 'openai', label: 'OpenAI (ChatGPT)', hint: 'sk-...', url: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', label: 'Google Gemini', hint: 'AIza...', url: 'https://aistudio.google.com/apikey' },
  { id: 'anthropic', label: 'Anthropic (Claude)', hint: 'sk-ant-...', url: 'https://console.anthropic.com/settings/keys' },
  { id: 'openrouter', label: 'OpenRouter', hint: 'sk-or-...', url: 'https://openrouter.ai/keys' },
  { id: 'deepseek', label: 'DeepSeek', hint: 'sk-...', url: 'https://platform.deepseek.com/api_keys' },
  { id: 'groq', label: 'Groq', hint: 'gsk_...', url: 'https://console.groq.com/keys' },
  { id: 'xai', label: 'xAI (Grok)', hint: 'xai-...', url: 'https://console.x.ai' },
  { id: 'perplexity', label: 'Perplexity', hint: 'pplx-...', url: 'https://www.perplexity.ai/settings/api' },
  { id: 'elevenlabs', label: 'ElevenLabs', hint: 'sk_...', url: 'https://elevenlabs.io/app/settings/api-keys' },
  { id: 'kling', label: 'Kling AI', hint: 'API key', url: 'https://klingai.com' },
  { id: 'heygen', label: 'HeyGen', hint: 'API key', url: 'https://app.heygen.com/settings' },
  { id: 'fal', label: 'Fal.ai', hint: 'key:secret', url: 'https://fal.ai/dashboard/keys' },
  { id: 'replicate', label: 'Replicate', hint: 'r8_...', url: 'https://replicate.com/account/api-tokens' },
  { id: 'mistral', label: 'Mistral', hint: 'API key', url: 'https://console.mistral.ai/api-keys' },
];

const secretName = (id) => `apikey:${id}`;
const now = () => new Date().toISOString();

function findSuggested(rawService) {
  const s = String(rawService || '').trim();
  const sl = slugify(s);
  return SUGGESTED_SERVICES.find((x) => x.id === sl || x.label.toLowerCase() === s.toLowerCase() || slugify(x.label) === sl) || null;
}

/** Đồng bộ key mặc định sẵn sàng cho các dịch vụ runner hỗ trợ sẵn (openai, gemini) để giữ tương thích ngược. */
function syncLegacyProviderSecret(cfg, serviceId) {
  if (!['openai', 'gemini'].includes(serviceId)) return;
  if (!secretsAvailable()) return;
  const list = (cfg.apiKeys || []).filter((k) => k.service === serviceId);
  const pick =
    list.find((k) => k.isDefault && k.state !== 'exhausted' && hasSecret(secretName(k.id))) ||
    list.find((k) => k.state !== 'exhausted' && hasSecret(secretName(k.id))) ||
    list.find((k) => hasSecret(secretName(k.id)));
  if (pick) {
    const val = getSecret(secretName(pick.id));
    if (val) setSecret(`api:${serviceId}`, val);
  } else {
    deleteSecret(`api:${serviceId}`);
  }
}

/** Liệt kê toàn bộ API key (chỉ trả metadata + bản che, không trả key thật). */
export function listApiKeys() {
  const cfg = loadConfig();
  const list = Array.isArray(cfg.apiKeys) ? cfg.apiKeys : [];
  return list.map((k) => ({
    ...k,
    hasValue: hasSecret(secretName(k.id)),
  }));
}

/** Thêm hoặc sửa một API key. Nếu sửa mà để trống `value`, giữ nguyên key đã mã hoá cũ. */
export function saveApiKey({ id = null, service, label = '', value = '', state = 'ready', isDefault = false, baseUrl = '', note = '' }) {
  const rawService = String(service || '').trim();
  if (!rawService) throw new Error('Cần nhập tên app hoặc dịch vụ (VD: OpenAI, Gemini, ElevenLabs…)');
  const sug = findSuggested(rawService);
  const serviceId = sug ? sug.id : slugify(rawService);
  const serviceLabel = sug && (rawService.toLowerCase() === sug.id || rawService.toLowerCase() === sug.label.toLowerCase()) ? sug.label : rawService;
  const cleanState = API_KEY_STATES[state] ? state : 'ready';
  const cleanUrl = String(baseUrl || '').trim();
  if (cleanUrl && !/^https?:\/\/[^\s"'\\]+$/.test(cleanUrl)) {
    throw new Error('Base URL phải bắt đầu bằng https:// hoặc http:// và không chứa dấu cách');
  }

  const cfg = loadConfig();
  cfg.apiKeys = Array.isArray(cfg.apiKeys) ? cfg.apiKeys : [];
  const rawVal = String(value || '').trim();

  if (id) {
    const item = cfg.apiKeys.find((k) => k.id === id);
    if (!item) throw new Error('Không tìm thấy API key cần sửa');
    const oldService = item.service;
    if (rawVal) {
      setSecret(secretName(id), rawVal);
      item.masked = maskSecret(rawVal);
    }
    item.service = serviceId;
    item.serviceLabel = serviceLabel;
    item.label = String(label || '').trim() || item.label || 'Key mặc định';
    item.state = cleanState;
    item.baseUrl = cleanUrl;
    item.note = String(note || '').trim();
    item.updatedAt = now();
    if (isDefault) {
      for (const k of cfg.apiKeys) if (k.service === serviceId) k.isDefault = k.id === id;
    }
    saveConfig(cfg);
    syncLegacyProviderSecret(cfg, oldService);
    if (serviceId !== oldService) syncLegacyProviderSecret(cfg, serviceId);
    return { ...item, hasValue: hasSecret(secretName(id)) };
  }

  if (!rawVal) throw new Error('Cần dán giá trị API key');
  const newId = `k_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  setSecret(secretName(newId), rawVal);

  const sameService = cfg.apiKeys.filter((k) => k.service === serviceId);
  const makeDefault = !!isDefault || sameService.length === 0;
  if (makeDefault) {
    for (const k of sameService) k.isDefault = false;
  }

  const item = {
    id: newId,
    service: serviceId,
    serviceLabel,
    label: String(label || '').trim() || `Key #${sameService.length + 1}`,
    masked: maskSecret(rawVal),
    state: cleanState,
    isDefault: makeDefault,
    baseUrl: cleanUrl,
    note: String(note || '').trim(),
    createdAt: now(),
    updatedAt: now(),
  };
  cfg.apiKeys.push(item);
  saveConfig(cfg);
  syncLegacyProviderSecret(cfg, serviceId);
  return { ...item, hasValue: true };
}

/** Đổi trạng thái hạn mức của một API key ('ready' | 'near' | 'exhausted'). */
export function setApiKeyState(id, state) {
  if (!API_KEY_STATES[state]) throw new Error('Trạng thái API key không hợp lệ');
  const cfg = loadConfig();
  const item = (cfg.apiKeys || []).find((k) => k.id === id);
  if (!item) throw new Error('Không tìm thấy API key');
  item.state = state;
  item.updatedAt = now();
  saveConfig(cfg);
  syncLegacyProviderSecret(cfg, item.service);
  return { ...item, hasValue: hasSecret(secretName(id)) };
}

/** Đặt một API key làm key chính (mặc định) cho dịch vụ đó. */
export function setDefaultApiKey(id) {
  const cfg = loadConfig();
  const item = (cfg.apiKeys || []).find((k) => k.id === id);
  if (!item) throw new Error('Không tìm thấy API key');
  for (const k of cfg.apiKeys) {
    if (k.service === item.service) k.isDefault = k.id === id;
  }
  item.updatedAt = now();
  saveConfig(cfg);
  syncLegacyProviderSecret(cfg, item.service);
  return { ...item, hasValue: hasSecret(secretName(id)) };
}

/** Xoá một API key (xoá cả metadata lẫn bản mã hoá trong Keychain). */
export function removeApiKey(id) {
  const cfg = loadConfig();
  const list = Array.isArray(cfg.apiKeys) ? cfg.apiKeys : [];
  const item = list.find((k) => k.id === id);
  if (!item) return false;
  cfg.apiKeys = list.filter((k) => k.id !== id);
  deleteSecret(secretName(id));
  // Nếu xoá đúng key mặc định thì tự đẩy key còn lại đầu tiên lên làm mặc định.
  const remain = cfg.apiKeys.filter((k) => k.service === item.service);
  if (remain.length && !remain.some((k) => k.isDefault)) remain[0].isDefault = true;
  saveConfig(cfg);
  syncLegacyProviderSecret(cfg, item.service);
  return true;
}

/** Giải mã giá trị thực của một API key (chỉ dùng khi người dùng bấm Sao chép / Hiện, hoặc runner nội bộ gọi API). */
export function revealApiKey(id) {
  return getSecret(secretName(id));
}

/** Lấy API key sẵn sàng tốt nhất cho một dịch vụ (ưu tiên key mặc định còn hạn mức, dự phòng sang key sẵn sàng khác). */
export function getActiveApiKey(service) {
  const serviceId = slugify(service);
  const cfg = loadConfig();
  const list = (cfg.apiKeys || []).filter((k) => k.service === serviceId);
  const pick =
    list.find((k) => k.isDefault && k.state !== 'exhausted' && hasSecret(secretName(k.id))) ||
    list.find((k) => k.state !== 'exhausted' && hasSecret(secretName(k.id)));
  if (pick) return getSecret(secretName(pick.id));
  return getSecret(`api:${serviceId}`);
}
