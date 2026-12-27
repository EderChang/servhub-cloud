#!/usr/bin/env node
/**
 * 构建产物档案（build profile）生成脚本
 * ------------------------------------------------------------------
 * 1) --init-key：生成 Ed25519 发布签名密钥（保存到 config/runtime-profile.key，权限 600，不提交仓库），
 *    并打印需要写入 packages/backend/src/common/runtime/build-profile.ts 的公钥。
 * 2) 默认：扫描后端与共享包构建产物（dist/**\/*.js）及 config/license-config.json，
 *    计算 SHA-256 档案并用私钥签名，写入 config/build-profile.json。
 *
 * 发布流程：npm run build（后端）后执行 node scripts/sync-build-profile.cjs，
 * 使运行期产物档案与代码一致；缺少该步骤时已签名部署会判定产物不一致并锁定。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const KEY_FILE = process.env.RUNTIME_PROFILE_KEY_FILE || path.join(ROOT, 'config', 'runtime-profile.key');
const OUT_FILE = process.env.RUNTIME_PROFILE_FILE || path.join(ROOT, 'config', 'build-profile.json');
const ENVELOPE_TAG = 'servhub-artifact-profile-v1';

function initKey() {
  if (fs.existsSync(KEY_FILE)) {
    const existing = fs.readFileSync(KEY_FILE, 'utf8');
    const pub = crypto.createPublicKey(crypto.createPrivateKey(existing)).export({ type: 'spki', format: 'der' }).toString('base64');
    console.log('密钥已存在:', KEY_FILE);
    console.log('PUBLIC_KEY_BASE64=' + pub);
    return;
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, pem, { mode: 0o600 });
  if (process.platform !== 'win32') fs.chmodSync(KEY_FILE, 0o600);
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  console.log('已生成发布签名密钥:', KEY_FILE, '（请妥善备份，不要提交到仓库）');
  console.log('PUBLIC_KEY_BASE64=' + pub);
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function generate() {
  if (!fs.existsSync(KEY_FILE)) {
    console.error('缺少发布签名密钥，请先执行: node scripts/sync-build-profile.cjs --init-key');
    process.exit(1);
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(KEY_FILE, 'utf8'));
  const files = {};
  const targets = [];
  for (const dir of ['packages/backend/dist', 'packages/shared/dist']) {
    for (const file of walk(path.join(ROOT, dir))) targets.push(file);
  }
  const licenseConfig = path.join(ROOT, 'config', 'license-config.json');
  if (fs.existsSync(licenseConfig)) targets.push(licenseConfig);
  for (const abs of targets.sort()) {
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    files[rel] = sha256File(abs);
  }
  const canonical = `${ENVELOPE_TAG}\n${JSON.stringify({ v: 1, alg: 'sha256', files })}`;
  const signature = crypto.sign(null, Buffer.from(canonical, 'utf8'), privateKey).toString('base64');
  const document = {
    v: 1,
    alg: 'sha256',
    generatedAt: new Date().toISOString(),
    fileCount: Object.keys(files).length,
    files,
    signature,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(document, null, 2) + '\n');
  console.log(`已生成构建产物档案: ${OUT_FILE}（${document.fileCount} 个文件）`);
}

if (process.argv.includes('--init-key')) initKey();
else generate();
