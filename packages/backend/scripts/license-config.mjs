#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ISSUER = 'servhub-license-config';
const SCHEMA_VERSION = 1;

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

function normalizeBaseUrl(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:') throw new Error('base-url 必须使用 HTTPS');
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
      baseUrl: normalizeBaseUrl(String(args['base-url'])),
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

function printHelp() {
  process.stdout.write(`ServHub 授权配置签名工具

生成离线签名密钥：
  npm run license:config -- generate-keypair --out-dir <目录>

签发配置（客户端密钥只从权限为 600 的文件读取）：
  npm run license:config -- sign --private-key <私钥.pem> --client-key-file <密钥文件> \\
    --base-url <HTTPS地址> --sdk-key-id <Key ID> --config-version <整数> --output <配置.json>

离线验证：
  npm run license:config -- verify --public-key <公钥.pem> --client-key-file <密钥文件> \\
    --config <配置.json>
`);
}

try {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (command === 'generate-keypair') generateKeypair(args);
  else if (command === 'sign') signConfig(args);
  else if (command === 'verify') verifyConfig(args);
  else printHelp();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
