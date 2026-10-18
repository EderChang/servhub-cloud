#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ISSUER = 'servhub-license-config';
const SCHEMA_VERSION = 1;
const EMERGENCY_ISSUER = 'servhub-emergency-license';
const EMERGENCY_DOMAIN = 'servhub-emergency-license:v1\n';

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

function parseArgs(values) {
  const result = { _: [] };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith('--')) {
      result._.push(value);
      continue;
    }
    const key = value.slice(2);
    const next = values[index + 1];
    if (!next || next.startsWith('--')) {
      result[key] = true;
    } else {
      result[key] = next;
      index += 1;
    }
  }
  return result;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function normalizeBaseUrl(value, { allowHttp = false } = {}) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new Error(allowHttp ? 'base-url 必须使用 HTTP 或 HTTPS' : 'base-url 必须使用 HTTPS（HTTP 地址请加 --allow-http）');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('base-url 不能包含账号、密码、查询参数或片段');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname === '/' ? '' : pathname}`;
}

function publicKeyId(publicKeyPem) {
  return `sha256:${sha256(publicKeyPem)}`;
}

function canonicalSignedContent(document) {
  return JSON.stringify({
    signatureAlgorithm: document.signatureAlgorithm,
    signingKeyId: document.signingKeyId,
    payload: {
      schemaVersion: document.payload.schemaVersion,
      issuer: document.payload.issuer,
      configVersion: document.payload.configVersion,
      baseUrl: document.payload.baseUrl,
      sdkKeyId: document.payload.sdkKeyId,
      clientKeySha256: document.payload.clientKeySha256,
      issuedAt: document.payload.issuedAt,
    },
  });
}

function canonicalEmergencyContent(payload) {
  return `${EMERGENCY_DOMAIN}${JSON.stringify({
    schemaVersion: payload.schemaVersion,
    issuer: payload.issuer,
    signingKeyId: payload.signingKeyId,
    licenseId: payload.licenseId,
    installationId: payload.installationId,
    issuedAt: payload.issuedAt,
    redeemBy: payload.redeemBy,
    durationDays: payload.durationDays,
    seatsLimit: payload.seatsLimit,
  })}`;
}

function assertUuid(value, name) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${name} 必须是 UUID v4`);
  }
}

function readSecretFile(filePath) {
  const value = fs.readFileSync(filePath, 'utf8').trim();
  if (!value) throw new Error(`密钥文件为空: ${filePath}`);
  return value;
}

function generateKeypair(args) {
  const outDir = path.resolve(String(args['out-dir'] || '.'));
  const name = String(args.name || 'servhub-license-config');
  fs.mkdirSync(outDir, { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privatePath = path.join(outDir, `${name}-private.pem`);
  const publicPath = path.join(outDir, `${name}-public.pem`);
  fs.writeFileSync(privatePath, privatePem, { mode: 0o600 });
  fs.writeFileSync(publicPath, publicPem, { mode: 0o644 });
  process.stdout.write(`私钥: ${privatePath}\n`);
  process.stdout.write(`公钥: ${publicPath}\n`);
  process.stdout.write(`签名公钥 ID: ${publicKeyId(publicPem)}\n`);
}

function signConfig(args) {
  for (const required of ['private-key', 'client-key-file', 'base-url', 'sdk-key-id', 'output']) {
    if (!args[required]) throw new Error(`缺少参数 --${required}`);
  }
  const privatePem = fs.readFileSync(path.resolve(String(args['private-key'])), 'utf8');
  const publicPem = crypto
    .createPublicKey(privatePem)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  const clientKey = readSecretFile(path.resolve(String(args['client-key-file'])));
  const configVersion = Number(args['config-version'] || 1);
  if (!Number.isInteger(configVersion) || configVersion < 1) {
    throw new Error('config-version 必须是大于等于 1 的整数');
  }
  const sdkKeyId = String(args['sdk-key-id']).trim();
  if (!/^[a-fA-F0-9_-]{8,128}$/.test(sdkKeyId)) {
    throw new Error('sdk-key-id 格式无效');
  }
  const unsignedDocument = {
    signatureAlgorithm: 'Ed25519',
    signingKeyId: publicKeyId(publicPem),
    payload: {
      schemaVersion: SCHEMA_VERSION,
      issuer: ISSUER,
      configVersion,
      baseUrl: normalizeBaseUrl(String(args['base-url']), { allowHttp: Boolean(args['allow-http']) }),
      sdkKeyId,
      clientKeySha256: sha256(clientKey),
      issuedAt: new Date().toISOString(),
    },
  };
  const signature = crypto
    .sign(null, Buffer.from(canonicalSignedContent(unsignedDocument), 'utf8'), privatePem)
    .toString('base64');
  const outputPath = path.resolve(String(args.output));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify({ ...unsignedDocument, signature }, null, 2)}\n`, {
    mode: 0o600,
  });
  process.stdout.write(`签名配置已生成: ${outputPath}\n`);
  process.stdout.write(`签名公钥 ID: ${unsignedDocument.signingKeyId}\n`);
  process.stdout.write(`配置版本: ${configVersion}\n`);
}

function verifyConfig(args) {
  for (const required of ['public-key', 'client-key-file', 'config']) {
    if (!args[required]) throw new Error(`缺少参数 --${required}`);
  }
  const publicPem = fs.readFileSync(path.resolve(String(args['public-key'])), 'utf8');
  const clientKey = readSecretFile(path.resolve(String(args['client-key-file'])));
  const document = JSON.parse(fs.readFileSync(path.resolve(String(args.config)), 'utf8'));
  if (document.signingKeyId !== publicKeyId(publicPem)) {
    throw new Error('配置中的签名公钥 ID 与提供的公钥不一致');
  }
  if (document.payload.clientKeySha256 !== sha256(clientKey)) {
    throw new Error('客户端密钥指纹不一致');
  }
  const valid = crypto.verify(
    null,
    Buffer.from(canonicalSignedContent(document), 'utf8'),
    publicPem,
    Buffer.from(document.signature, 'base64'),
  );
  if (!valid) throw new Error('签名验证失败');
  process.stdout.write('签名配置验证通过\n');
}

function hashMaintenancePassword(args) {
  if (!args['password-file']) throw new Error('缺少参数 --password-file');
  const password = readSecretFile(path.resolve(String(args['password-file'])));
  if (password.length < 8 || password.length > 128) {
    throw new Error('维护口令长度必须为 8-128 位');
  }
  const salt = crypto.randomBytes(32);
  const hash = crypto.scryptSync(password, salt, 64);
  process.stdout.write(`MAINTENANCE_PASSWORD_SALT_HEX=${salt.toString('hex')}\n`);
  process.stdout.write(`MAINTENANCE_PASSWORD_HASH_HEX=${hash.toString('hex')}\n`);
}

function signEmergency(args) {
  for (const required of ['private-key', 'installation-id', 'seats-limit', 'output']) {
    if (!args[required]) throw new Error(`缺少参数 --${required}`);
  }
  const privatePem = fs.readFileSync(path.resolve(String(args['private-key'])), 'utf8');
  const publicPem = crypto
    .createPublicKey(privatePem)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  const installationId = String(args['installation-id']).trim().toLowerCase();
  assertUuid(installationId, 'installation-id');
  const seatsLimit = Number(args['seats-limit']);
  if (!Number.isInteger(seatsLimit) || seatsLimit < 1 || seatsLimit > 100000) {
    throw new Error('seats-limit 必须是 1 到 100000 之间的整数');
  }
  const redeemHours = Number(args['redeem-hours'] || 24);
  if (!Number.isInteger(redeemHours) || redeemHours < 1 || redeemHours > 24) {
    throw new Error('redeem-hours 必须是 1 到 24 之间的整数');
  }
  const licenseId = String(args['license-id'] || crypto.randomUUID()).trim().toLowerCase();
  assertUuid(licenseId, 'license-id');
  const issuedAt = new Date();
  const payload = {
    schemaVersion: 1,
    issuer: EMERGENCY_ISSUER,
    signingKeyId: publicKeyId(publicPem),
    licenseId,
    installationId,
    issuedAt: issuedAt.toISOString(),
    redeemBy: new Date(issuedAt.getTime() + redeemHours * 60 * 60 * 1000).toISOString(),
    durationDays: 7,
    seatsLimit,
  };
  const payloadSegment = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signatureSegment = crypto
    .sign(null, Buffer.from(canonicalEmergencyContent(payload), 'utf8'), privatePem)
    .toString('base64url');
  const outputPath = path.resolve(String(args.output));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `EMG1.${payloadSegment}.${signatureSegment}\n`, { mode: 0o600 });
  if (process.platform !== 'win32') fs.chmodSync(outputPath, 0o600);
  process.stdout.write(`应急授权码已生成: ${outputPath}\n`);
  process.stdout.write(`安装实例: ${installationId}\n`);
  process.stdout.write(`授权码 ID: ${licenseId}\n`);
  process.stdout.write(`兑换截止: ${payload.redeemBy}\n`);
  process.stdout.write('兑换成功后有效期: 7 天\n');
}

function verifyEmergency(args) {
  for (const required of ['public-key', 'code-file']) {
    if (!args[required]) throw new Error(`缺少参数 --${required}`);
  }
  const publicPem = fs.readFileSync(path.resolve(String(args['public-key'])), 'utf8');
  const code = fs.readFileSync(path.resolve(String(args['code-file'])), 'utf8').trim();
  const parts = code.split('.');
  if (parts.length !== 3 || parts[0] !== 'EMG1') throw new Error('应急授权码格式无效');
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (payload.signingKeyId !== publicKeyId(publicPem)) {
    throw new Error('应急授权码签名公钥 ID 与提供的公钥不一致');
  }
  const valid = crypto.verify(
    null,
    Buffer.from(canonicalEmergencyContent(payload), 'utf8'),
    publicPem,
    Buffer.from(parts[2], 'base64url'),
  );
  if (!valid) throw new Error('应急授权码签名验证失败');
  process.stdout.write('应急授权码签名验证通过\n');
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function printHelp() {
  process.stdout.write(`ServHub 授权配置签名工具

生成离线签名密钥：
  npm run license:config -- generate-keypair --out-dir <目录>

签发配置（客户端密钥只从权限为 600 的文件读取）：
  npm run license:config -- sign --private-key <私钥.pem> --client-key-file <密钥文件> \\
    --base-url <HTTPS地址> --sdk-key-id <Key ID> --config-version <整数> --output <配置.json>

  授权服务器仅监听内网或裸 IP 的 HTTP 地址时，追加 --allow-http，
  并需同时在部署环境设置 LICENSE_CONFIG_REQUIRE_HTTPS=false。

离线验证：
  npm run license:config -- verify --public-key <公钥.pem> --client-key-file <密钥文件> \\
    --config <配置.json>

生成维护口令 scrypt 盐与哈希（口令只从权限为 600 的文件读取）：
  npm run license:config -- hash-maintenance-password --password-file <口令文件>

签发七天应急离线授权（私钥只在离线管理机保存）：
  npm run license:config -- sign-emergency --private-key <私钥.pem> \\
    --installation-id <激活页显示的安装实例ID> --seats-limit <账号数> \\
    --redeem-hours <1-24> --output <应急码.txt>

离线验证应急授权码：
  npm run license:config -- verify-emergency --public-key <公钥.pem> \\
    --code-file <应急码.txt>
`);
}

try {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (command === 'generate-keypair') generateKeypair(args);
  else if (command === 'sign') signConfig(args);
  else if (command === 'verify') verifyConfig(args);
  else if (command === 'hash-maintenance-password') hashMaintenancePassword(args);
  else if (command === 'sign-emergency') signEmergency(args);
  else if (command === 'verify-emergency') verifyEmergency(args);
  else printHelp();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
