import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sandbox } from './helpers.js';

let secrets;
let apiKeys;
let paths;

const fakeCrypto = {
  available: () => true,
  encrypt: (t) => Buffer.from(`ENC:${t}`, 'utf8'),
  decrypt: (b) => {
    const s = b.toString('utf8');
    if (!s.startsWith('ENC:')) throw new Error('bad');
    return s.slice(4);
  },
};

before(async () => {
  sandbox();
  secrets = await import('../core/secrets.js');
  paths = await import('../core/paths.js');
  apiKeys = await import('../core/apikeys.js');
  secrets.setSecretCrypto(fakeCrypto);
});

test('Kho API key: không giới hạn app, nhiều key cho cùng 1 app, mã hoá riêng, đổi key chính và dự phòng khi hết hạn mức', () => {
  // Thêm 2 key cho OpenAI + 2 key cho một app tuỳ ý (Kling AI / app tự đặt)
  const o1 = apiKeys.saveApiKey({ service: 'OpenAI (ChatGPT)', label: 'Key công ty', value: 'sk-company-11111111' });
  const o2 = apiKeys.saveApiKey({ service: 'openai', label: 'Key dự phòng', value: 'sk-backup-22222222' });
  const c1 = apiKeys.saveApiKey({ service: 'Kling AI', label: 'Video chính', value: 'klg-secret-aaaa9999', note: 'Gói Pro' });
  const c2 = apiKeys.saveApiKey({ service: 'My Custom Studio', label: 'Key 1', value: 'mcs-xxxx-8888', baseUrl: 'https://api.mycustom.ai/v1' });

  assert.equal(o1.isDefault, true);
  assert.equal(o2.isDefault, false);
  assert.equal(o1.masked, 'sk-…1111');
  assert.equal(c1.service, 'kling');
  assert.equal(c2.service, 'my-custom-studio');
  assert.equal(apiKeys.listApiKeys().length, 4);

  // Key gốc KHÔNG bao giờ xuất hiện trong config.json
  const cfgRaw = fs.readFileSync(paths.configPath(), 'utf8');
  assert.doesNotMatch(cfgRaw, /sk-company-11111111/);
  assert.doesNotMatch(cfgRaw, /klg-secret-aaaa9999/);

  // Key chính OpenAI mặc định là o1 và tự đồng bộ sang api:openai
  assert.equal(apiKeys.getActiveApiKey('openai'), 'sk-company-11111111');
  assert.equal(secrets.getSecret('api:openai'), 'sk-company-11111111');

  // Khi o1 hết hạn mức -> tự động lùi sang o2 còn sẵn sàng
  apiKeys.setApiKeyState(o1.id, 'exhausted');
  assert.equal(apiKeys.getActiveApiKey('openai'), 'sk-backup-22222222');
  assert.equal(secrets.getSecret('api:openai'), 'sk-backup-22222222');

  // Đổi key mặc định sang o2 và kiểm tra giải mã
  apiKeys.setDefaultApiKey(o2.id);
  const afterDef = apiKeys.listApiKeys().filter((k) => k.service === 'openai');
  assert.equal(afterDef.find((k) => k.id === o2.id).isDefault, true);
  assert.equal(afterDef.find((k) => k.id === o1.id).isDefault, false);
  assert.equal(apiKeys.revealApiKey(c1.id), 'klg-secret-aaaa9999');

  // Sửa metadata mà không nhập lại value -> giữ nguyên key đã mã hoá
  apiKeys.saveApiKey({ id: c1.id, service: 'Kling AI', label: 'Video chính (đã đổi tên)', note: 'Gói Max' });
  assert.equal(apiKeys.revealApiKey(c1.id), 'klg-secret-aaaa9999');

  // Xoá key chính -> key còn lại tự lên làm mặc định
  apiKeys.removeApiKey(o2.id);
  const remainOpenai = apiKeys.listApiKeys().filter((k) => k.service === 'openai');
  assert.equal(remainOpenai.length, 1);
  assert.equal(remainOpenai[0].isDefault, true);
});
