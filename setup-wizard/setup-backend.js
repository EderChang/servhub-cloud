/**
 * ServHub 设置向导 · 轻量 Node 后端
 *
 * 设计原则：零外部依赖（只用 Node 内置 http/fs/child_process/crypto），
 * 这样 Dockerfile 只要官方 node:20-alpine 镜像，不用 npm install，体积最小。
 *
 * 主要接口：
 *   GET  /api/health                    健康检查（shell 脚本里的 curl 会用到）
 *   GET  /api/env-defaults              读取项目根 .env.example，回显给前端作为占位符 / 表单默认值
 *   POST /api/validate                  前端每一步实时校验必填项（返回 errors 数组）
 *   POST /api/write-env                 向导「保存配置」：生成完整 .env.production 落盘
 *   POST /api/deploy                    向导「一键部署」：write-env + 执行 docker compose up -d --build，返回流式事件
 *   GET  /api/deploy/log                轮询式读取部署日志尾（从 /tmp/sverhub-deploy.log 读）
 *   POST /api/security-backup           部署成功后生成并下载加密安全备份（不落盘、不记录口令）
 *
 * 挂载约定（见 docker-compose.yml）：
 *   - 宿主 INSTALL_DIR  → 容器内 /app/project （只读不行，必须可写，因为要写 .env.production 还要 exec compose）
 *   - 宿主 /var/run/docker.sock → 容器内同路径 （这样容器内 docker compose 就是控制宿主机的 docker daemon）
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');
const cp   = require('child_process');
const crypto = require('crypto');

const PORT = Number(process.env.WIZARD_BACKEND_PORT || 8787);
const HOST = process.env.WIZARD_BACKEND_HOST || '0.0.0.0';
const WIZARD_ACCESS_TOKEN = String(process.env.WIZARD_ACCESS_TOKEN || '');
if (WIZARD_ACCESS_TOKEN.length < 32) {
  throw new Error('WIZARD_ACCESS_TOKEN 未设置或长度不足 32 位，拒绝启动高权限安装向导');
}
// 项目根目录（容器挂载点）
const PROJECT_ROOT = process.env.PROJECT_ROOT || path.resolve(__dirname, '..');
const ENV_EXAMPLE  = path.join(PROJECT_ROOT, '.env.example');
const ENV_OUTPUT   = path.join(PROJECT_ROOT, '.env.production');
const SIGNED_LICENSE_CONFIG_FILE = path.join(PROJECT_ROOT, 'config', 'license-config.json');
const OFFICIAL_LICENSE_SECRET_FILE = path.join(PROJECT_ROOT, '.secrets', 'license-client-key');
const DEPLOY_LOG   = '/tmp/sverhub-deploy.log';
// 结构化进度文件（前端进度条 + 步骤明细从此文件读）
const PROGRESS_FILE = process.env.SVERHUB_PROGRESS_FILE || '/tmp/sverhub-deploy-progress.json';
// 原生模式（宿主机没 nginx 时）：把这个环境变量指向 public 目录，
// Node 后端就同时承担托管静态 SPA 的任务，即使没 nginx 也能打开向导页面。
const SERVE_STATIC_FROM = process.env.SERVE_STATIC_FROM || '';
const STATIC_ROOT = (() => {
  if (SERVE_STATIC_FROM) {
    try { return fs.statSync(SERVE_STATIC_FROM).isDirectory() ? SERVE_STATIC_FROM : ''; } catch (_) { return ''; }
  }
  return '';
})();

if (STATIC_ROOT) {
  console.log(`[setup-backend] SERVE_STATIC_FROM=$SERVE_STATIC_FROM 已设置，SPA 静态资源直接由 Node 托管（无 nginx 也能跑）`);
}

// -------- 工具函数 --------
const randHex = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
const nowIso  = () => new Date().toISOString();
const sendJson = (res, code, data) => {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
};
const sendBinary = (res, code, body, headers = {}) => {
  res.writeHead(code, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache',
    ...headers,
  });
  res.end(body);
};
const parseJsonBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { chunks.push(c); size += c.length; if (size > 4 * 1024 * 1024) reject(new Error('body too large')); });
  req.on('end',  () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); }});
  req.on('error', reject);
});
const fileExists = (p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } };

function hasValidWizardToken(req) {
  const providedValue = req.headers['x-servhub-setup-token'];
  const provided = Buffer.from(typeof providedValue === 'string' ? providedValue : '', 'utf8');
  const expected = Buffer.from(WIZARD_ACCESS_TOKEN, 'utf8');
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

function readEnvValue(filePath, key) {
  if (!fileExists(filePath)) return '';
  try {
    const prefix = `${key}=`;
    const line = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).find((item) => item.trimStart().startsWith(prefix));
    if (!line) return '';
    let value = line.trim().slice(prefix.length).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\"/g, '"');
    } else if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    return value.trim();
  } catch (_) {
    return '';
  }
}

function ensureOfficialLicenseSecret() {
  try {
    if (fileExists(OFFICIAL_LICENSE_SECRET_FILE)) {
      const existing = fs.readFileSync(OFFICIAL_LICENSE_SECRET_FILE, 'utf8').trim();
      if (existing) return existing;
    }

    // 兼容旧版安装：旧 .env.production 可能仍有 LICENSE_CLIENT_KEY，
    // 首次打开向导时迁移到本地 600 权限 Secret 文件。
    const legacy = readEnvValue(ENV_OUTPUT, 'LICENSE_CLIENT_KEY');
    if (!legacy || ['officially_managed', 'your_client_key_here', 'replace_with_license_client_key'].includes(legacy)) {
      return '';
    }
    fs.mkdirSync(path.dirname(OFFICIAL_LICENSE_SECRET_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(OFFICIAL_LICENSE_SECRET_FILE, `${legacy}\n`, { mode: 0o600 });
    if (process.platform !== 'win32') {
      fs.chmodSync(path.dirname(OFFICIAL_LICENSE_SECRET_FILE), 0o700);
      fs.chmodSync(OFFICIAL_LICENSE_SECRET_FILE, 0o600);
    }
    return legacy.trim();
  } catch (_) {
    return '';
  }
}

function officialLicenseStatus() {
  try {
    const document = JSON.parse(fs.readFileSync(SIGNED_LICENSE_CONFIG_FILE, 'utf8'));
    const payload = document && document.payload;
    if (!payload || !payload.baseUrl || !payload.sdkKeyId || !/^[a-f0-9]{64}$/i.test(payload.clientKeySha256 || '')) {
      throw new Error('官方签名配置格式无效');
    }
    const clientKey = ensureOfficialLicenseSecret();
    if (!clientKey) throw new Error('官方授权凭据文件不存在，请先准备 .secrets/license-client-key');
    const actualSha256 = crypto.createHash('sha256').update(clientKey, 'utf8').digest('hex');
    if (actualSha256 !== String(payload.clientKeySha256).toLowerCase()) {
      throw new Error('官方授权凭据与签名配置不匹配');
    }
    return { ready: true, baseUrl: String(payload.baseUrl), keyId: String(payload.sdkKeyId) };
  } catch (error) {
    return { ready: false, message: error instanceof Error ? error.message : String(error) };
  }
}

// -------- 部署后安全备份 --------
// 备份只在请求处理期间存在于内存中，接口直接返回加密文件，不在项目目录或 /tmp 保存明文/密文。
// 这样即使安装向导被中途关闭，也不会遗留一份可被服务器其他进程读取的备份。
const SECURITY_BACKUP_MAGIC = 'servhub-security-backup-v1';
const SECURITY_BACKUP_MAX_FILE_BYTES = 2 * 1024 * 1024;
const SECURITY_BACKUP_FILES = [
  { relativePath: '.env.production', absolutePath: ENV_OUTPUT, label: '生产环境配置' },
  { relativePath: '.secrets/license-client-key', absolutePath: OFFICIAL_LICENSE_SECRET_FILE, label: '授权 Client Key Secret' },
  { relativePath: 'config/license-config.json', absolutePath: SIGNED_LICENSE_CONFIG_FILE, label: '签名授权配置元数据' },
];

function backupError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function readBackupFile(file) {
  if (!fileExists(file.absolutePath)) {
    throw backupError(409, `无法生成安全备份：缺少${file.label}（${file.relativePath}）`);
  }
  const stat = fs.statSync(file.absolutePath);
  if (!stat.isFile() || stat.size > SECURITY_BACKUP_MAX_FILE_BYTES) {
    throw backupError(413, `无法生成安全备份：${file.relativePath} 文件过大或不是普通文件`);
  }
  const content = fs.readFileSync(file.absolutePath);
  return {
    path: file.relativePath,
    label: file.label,
    encoding: 'base64',
    sha256: crypto.createHash('sha256').update(content).digest('hex'),
    content: content.toString('base64'),
  };
}

function assertBackupPassword(password, confirmPassword, authorizationPassword) {
  if (typeof password !== 'string' || typeof confirmPassword !== 'string') {
    throw backupError(400, '请输入独立的安全备份口令，并再次确认');
  }
  const length = Array.from(password).length;
  if (length < 12) throw backupError(400, '安全备份口令至少需要 12 位');
  if (length > 256) throw backupError(400, '安全备份口令不能超过 256 位');
  if (password !== confirmPassword) throw backupError(400, '两次输入的安全备份口令不一致');
  if (typeof authorizationPassword !== 'string' || !authorizationPassword) {
    throw backupError(400, '请输入安装时设置的管理员密码以确认身份');
  }
  const expectedAuthorization = readEnvValue(ENV_OUTPUT, 'ADMIN_PASSWORD');
  if (!expectedAuthorization) throw backupError(409, '生产环境配置中没有可用于确认身份的管理员密码');
  const provided = Buffer.from(authorizationPassword, 'utf8');
  const expected = Buffer.from(expectedAuthorization, 'utf8');
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    throw backupError(403, '管理员密码校验失败，未生成安全备份');
  }
}

function buildSecurityBackup(password, confirmPassword, authorizationPassword) {
  assertBackupPassword(password, confirmPassword, authorizationPassword);
  const licenseStatus = officialLicenseStatus();
  if (!licenseStatus.ready) {
    throw backupError(409, licenseStatus.message || '官方授权凭据尚未准备完成，暂时不能生成备份');
  }

  const files = SECURITY_BACKUP_FILES.map(readBackupFile);
  const bundle = {
    format: SECURITY_BACKUP_MAGIC,
    version: 1,
    createdAt: nowIso(),
    project: '客策 ServHub',
    files,
    excluded: [
      'Ed25519 离线签名私钥（只保存在维护电脑，不上传服务器）',
      'SSH 私钥、Gitee Token、激活码和数据库数据卷',
      '项目 .env 开发环境文件、上传文件和日志',
    ],
    restoreHint: '解密后按 path 恢复文件，并保持 .secrets/license-client-key 权限为 600；恢复后重新运行 docker compose up -d。',
  };
  const plaintext = Buffer.from(JSON.stringify(bundle), 'utf8');
  const compressed = require('zlib').gzipSync(plaintext, { level: 9 });
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(SECURITY_BACKUP_MAGIC, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const envelope = {
    magic: SECURITY_BACKUP_MAGIC,
    version: 1,
    cipher: 'aes-256-gcm',
    kdf: 'scrypt',
    kdfParams: { N: 32768, r: 8, p: 1, keyLength: 32 },
    compression: 'gzip',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
  // 使用固定魔数 + JSON 信封，便于后续维护工具在不依赖第三方库的情况下恢复。
  return Buffer.from(`${SECURITY_BACKUP_MAGIC}\n${JSON.stringify(envelope)}\n`, 'utf8');
}

function securityBackupFilename() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `ServHub-安全备份-${stamp}.enc`;
}

// -------- 结构化进度（给前端"安装明细 & 进度条"用）--------
// 全局状态：共享 progress 对象，每一步变更都刷一份 JSON 到 PROGRESS_FILE
// status 枚举：pending | running | ok | fail | skipped
const DEFAULT_DEPLOY_STEPS = () => ([
  { id:'write_env',     name:'生成配置文件',   desc:'写入 .env.production（含自动生成的密钥）', percent:6,  status:'pending', logs:[] },
  { id:'stop_old',      name:'准备平滑替换',   desc:'保留当前服务，构建完成后由 Compose 原地替换容器', percent:4,  status:'pending', logs:[] },
  { id:'pull_base',     name:'拉取基础镜像',   desc:'拉 PostgreSQL 16 / Node 20 / Nginx Alpine 镜像',     percent:28, status:'pending', logs:[] },
  { id:'build_backend', name:'构建后端镜像',   desc:'npm install + 打包 ServHub 后端服务',                  percent:20, status:'pending', logs:[] },
  { id:'build_front',   name:'构建前端镜像',   desc:'npm build 打包 SPA 静态资源 + 注入 Nginx 配置',       percent:18, status:'pending', logs:[] },
  { id:'start_db',      name:'启动数据库',     desc:'创建数据卷 + 启 PostgreSQL 容器 + 健康检查',          percent:10, status:'pending', logs:[] },
  { id:'start_app',     name:'启动业务容器',   desc:'frontend / backend / embed_proxy 三个服务拉起',       percent:10, status:'pending', logs:[] },
  { id:'final_check',   name:'健康检查 & 收尾', desc:'4 个服务全部 healthy + 打印对外访问地址',             percent:4,  status:'pending', logs:[] },
]);
function buildInitialProgress(phase = 'config') {
  return {
    version: 1,
    // phase 枚举：
    //   config   = 用户还在填 5 步表单（进度条不显示百分比，提示"准备中..."）
    //   bootstrap= 原生 RUN_NATIVE=1 正在装依赖/启 Node/启 nginx/健康检查
    //   deploy   = 点了一键部署正在跑 docker compose
    //   done     = 全部完成
    //   error    = 失败
    phase,
    phaseText: phase === 'config'    ? '准备中：请完成 5 步配置'
             : phase === 'bootstrap' ? '启动向导：正在准备运行环境'
             : phase === 'deploy'    ? '部署中：正在构建镜像并启动服务'
             : phase === 'done'      ? '部署完成'
             :                         '执行出错',
    startedAt: null,
    updatedAt: nowIso(),
    finishedAt: null,
    overallPercent: 0,
    currentStepId: null,
    estimatedSecondsLeft: null,
    // bootstrap 阶段的 step（shell 脚本会写）；deploy 阶段用 deploySteps
    bootstrapSteps: [
      { id:'prepare_dir',    name:'准备安装目录',           status:'pending', desc:'检查 git / 创建 /opt/sverhub（或自定义目录）' },
      { id:'clone_pull',     name:'拉取项目代码',           status:'pending', desc:'git clone（首次）或 git pull（更新）到 Gitee main 分支最新代码' },
      { id:'install_deps',   name:'安装系统依赖（node/nginx）', status:'pending', desc:'apt/yum 安装 nodejs + 可选 nginx' },
      { id:'start_backend',  name:'启动向导后端服务',       status:'pending', desc:'启动 Node setup-backend.js（端口 8787）' },
      { id:'start_proxy',    name:'启动前端代理（可选）',   status:'pending', desc:'启临时 nginx 暴露 8088；如 NGINX_DISABLE=1 则跳过' },
      { id:'health_check',   name:'健康检查',               status:'pending', desc:'curl 本地 /api/health 返回 200' },
    ],
    deploySteps: DEFAULT_DEPLOY_STEPS(),
    notes: [],
    lastError: null,
  };
}
let progress = null;
try {
  // 允许同一个 /tmp 文件被多次运行复用：已存在就 load，否则新建一份
  if (fileExists(PROGRESS_FILE)) {
    progress = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8') || 'null');
    if (!progress || !progress.deploySteps || !Array.isArray(progress.deploySteps)) progress = buildInitialProgress('config');
  } else {
    progress = buildInitialProgress('config');
    fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2), 'utf8');
  }
} catch (_) {
  progress = buildInitialProgress('config');
}
function saveProgress() {
  progress.updatedAt = nowIso();
  try { fs.writeFileSync(PROGRESS_FILE, JSON.stringify(progress, null, 2), 'utf8'); } catch (_) {}
}
function setPhase(phase, phaseText) {
  progress.phase = phase;
  if (phaseText) progress.phaseText = phaseText;
  if (phase === 'deploy' && !progress.startedAt) progress.startedAt = nowIso();
  if ((phase === 'done' || phase === 'error') && !progress.finishedAt) progress.finishedAt = nowIso();
  saveProgress();
}
function recalcOverallPercent() {
  const arr = progress.phase === 'bootstrap' ? progress.bootstrapSteps : progress.deploySteps;
  let sum = 0;
  let doneWeights = 0;
  for (const s of arr) {
    const weight = typeof s.percent === 'number' ? s.percent : (progress.phase === 'bootstrap' ? 100 / (arr.length || 1) : 0);
    sum += weight;
    if (s.status === 'ok' || s.status === 'skipped') doneWeights += weight;
    else if (s.status === 'running') doneWeights += weight * 0.5;
    else if (s.status === 'fail') doneWeights += 0;
  }
  const pct = sum > 0 ? Math.round((doneWeights / sum) * 100) : 0;
  progress.overallPercent = Math.max(0, Math.min(100, pct));
}
// --- bootstrap 阶段用（shell 脚本也会直接写这个 JSON 对应字段，Node 读回来就行）---
function bootstrapStepStatus(id, status, extra) {
  const step = progress.bootstrapSteps.find(s => s.id === id);
  if (!step) return;
  step.status = status;
  if (extra && typeof extra === 'object') Object.assign(step, extra);
  if (status === 'running') progress.currentStepId = id;
  recalcOverallPercent();
  saveProgress();
}
// --- deploy 阶段用 ---
function deployStep(id) { return progress.deploySteps.find(s => s.id === id); }
function deploySetStatus(id, status, extra) {
  const step = deployStep(id);
  if (!step) return;
  step.status = status;
  if (status === 'running') progress.currentStepId = id;
  if (status === 'ok' && !step.finishedAt) step.finishedAt = nowIso();
  if (status === 'fail' && !step.failedAt) step.failedAt = nowIso();
  if (extra && typeof extra === 'object') Object.assign(step, extra);
  // 推进到下一个步骤 running（如果后面还是 pending）
  if ((status === 'ok' || status === 'skipped')) {
    const idx = progress.deploySteps.findIndex(s => s.id === id);
    for (let i = idx + 1; i < progress.deploySteps.length; i++) {
      const nx = progress.deploySteps[i];
      if (nx.status === 'pending') { nx.status = 'running'; progress.currentStepId = nx.id; break; }
    }
  }
  recalcOverallPercent();
  saveProgress();
}
function deployAppendLog(id, line) {
  const step = deployStep(id);
  if (!step) return;
  step.logs = step.logs || [];
  step.logs.push({ t: nowIso(), line });
  if (step.logs.length > 120) step.logs = step.logs.slice(-120);
  saveProgress();
}
// 解析 docker compose 的 stdout/stderr 关键字来推进步骤
function deployDigestLine(rawLine, tag) {
  const line = String(rawLine || '');
  // 如果当前没有 running 的步骤，自动把第一个 pending 拉起来
  let runningStep = progress.deploySteps.find(s => s.status === 'running');
  if (!runningStep) {
    const firstPending = progress.deploySteps.find(s => s.status === 'pending');
    if (firstPending) { firstPending.status = 'running'; progress.currentStepId = firstPending.id; saveProgress(); runningStep = firstPending; }
  }
  if (!runningStep) return;
  deployAppendLog(runningStep.id, `[${tag||'LOG'}] ${line}`);
  // --- 阶段识别规则 ---
  if (/Container servhub_db.*(Started|Running|Healthy|healthy)/i.test(line)) deploySetStatus('start_db', 'ok');
  if (/Container servhub_backend.*Started/i.test(line)) deploySetStatus('start_app', 'running');
  if (/Container servhub_frontend.*Started/i.test(line)) deploySetStatus('start_app', 'running');
  if (/Container servhub_embed_proxy.*Started/i.test(line)) deploySetStatus('start_app', 'running');
  if (/Building\s+backend/i.test(line))   { deploySetStatus('pull_base',  'ok',      { note: '基础镜像就绪（或本地已缓存）' }); deploySetStatus('build_backend','running'); }
  if (/Building\s+frontend/i.test(line))  { deploySetStatus('build_backend','ok');   deploySetStatus('build_front','running'); }
  if (/#\d+\s+DONE\s+\d+\.\d+s/i.test(line) || /Successfully built/i.test(line) || /naming to/i.test(line)) {
    // 后端构建完的标志：先 build_backend running 时遇到 build 结束
    if (deployStep('build_backend').status === 'running') deploySetStatus('build_backend', 'ok');
    else if (deployStep('build_front').status === 'running') deploySetStatus('build_front', 'ok');
  }
  if (/Pulling\s+\(.*\)|Pull complete|Download complete|Downloaded newer image/i.test(line)) deploySetStatus('pull_base', 'running');
}
function markDeployFinished(exitCode) {
  // 把还在 running 的收尾一下
  for (const s of progress.deploySteps) {
    if (s.status === 'running') {
      if (exitCode === 0) deploySetStatus(s.id, 'ok');
      else deploySetStatus(s.id, 'fail');
    }
  }
  if (exitCode === 0) {
    // docker compose up 0 退出码一般代表 up 完成了（容器会 detach），最后 final_check 人工标记为 ok
    deploySetStatus('final_check', 'ok', { note: 'docker compose -d 完成，容器将继续在后台初始化' });
    // 进度文件可能被服务器上的其他进程读取，只记录非敏感部署摘要。
    try {
      const adminUser = readEnvValue(ENV_OUTPUT, 'ADMIN_USERNAME') || 'admin';
      const appUrl    = readEnvValue(ENV_OUTPUT, 'APP_PUBLIC_URL')   || '';
      progress.notes = progress.notes || [];
      progress.notes.push(`部署完成时间：${nowIso()}`);
      progress.notes.push(`访问地址：${appUrl}`);
      progress.notes.push(`管理员账号：${adminUser}`);
      const oldNote = (deployStep('final_check').note || '');
      deploySetStatus('final_check', 'ok', {
        note: (oldNote ? oldNote + '；' : '') + `管理员账号 ${adminUser}（密码仅在当前向导页面显示）`
      });
    } catch (_) {}
    setPhase('done', '部署完成：请按下方访问地址打开系统');
  } else {
    progress.lastError = `docker compose 退出码 ${exitCode}，请查看日志中的 [STDERR] 段落`;
    setPhase('error', `部署失败（退出码 ${exitCode}）`);
  }
  saveProgress();
}

// -------- 读 .env.example，抽出字段与默认值 --------
function loadEnvExampleFields() {
  const fields = [];
  if (fileExists(ENV_EXAMPLE)) {
    const raw = fs.readFileSync(ENV_EXAMPLE, 'utf8').split(/\r?\n/);
    for (const line of raw) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      const eq = s.indexOf('=');
      if (eq < 0) continue;
      const k = s.slice(0, eq).trim();
      const v = s.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      fields.push({ key: k, default: v });
    }
  }
  return fields;
}

// -------- 根据前端 payload 生成 .env.production 内容 --------
function buildEnvContent(payload) {
  const fields = loadEnvExampleFields();
  const merged = new Map();
  // 1) 先把 .env.example 里的默认值填进去兜底
  for (const f of fields) merged.set(f.key, f.default);
  // 2) 再用用户填的覆盖
  for (const [k, v] of Object.entries(payload.env || {})) merged.set(k, String(v ?? ''));

  // 3) 自动生成 6 个密钥（如果用户没填且当前是空）
  const autoKeyIfMissing = (k, bytes=32) => {
    const cur = merged.get(k);
    if (typeof cur === 'string' && cur.length >= 16) return;
    merged.set(k, randHex(bytes));
  };
  autoKeyIfMissing('POSTGRES_PASSWORD');
  autoKeyIfMissing('JWT_ACCESS_SECRET');
  autoKeyIfMissing('JWT_REFRESH_SECRET');
  autoKeyIfMissing('MAIL_CONFIG_SECRET');
  autoKeyIfMissing('EMBED_PROXY_SECRET');
  autoKeyIfMissing('ENCRYPTION_KEY', 16);
  // 管理员密码兜底
  if (!merged.get('ADMIN_PASSWORD')) merged.set('ADMIN_PASSWORD', randHex(6));

  // 4) 域名 / URL 以站点表单为准，不能沿用 .env.example 中的 localhost。
  const scheme = (payload.tls || {}).enabled ? 'https' : 'http';
  const rawHost = String((payload.site || {}).publicHost || '127.0.0.1').trim();
  const port   = Number((payload.site || {}).httpPort) || 8090;
  let host = rawHost;
  try {
    const parsed = new URL(/^https?:\/\//i.test(rawHost) ? rawHost : `${scheme}://${rawHost}`);
    host = parsed.hostname || '127.0.0.1';
  } catch (_) {
    host = rawHost.replace(/^https?:\/\//i, '').split('/')[0].replace(/:\d+$/, '') || '127.0.0.1';
  }
  const appPublicUrl = `${scheme}://${host}${port===80||port===443?'':':'+port}`;
  merged.set('APP_PUBLIC_URL', appPublicUrl);
  merged.set('CORS_ORIGIN', appPublicUrl);
  if (!merged.get('PORT'))            merged.set('PORT', 4000);
  merged.set('SERVHUB_HTTP_PORT', port);
  merged.set('SERVHUB_EMBED_PROXY_PORT', Number((payload.site || {}).embedProxyPort) || 8091);

  // 授权元数据由签名文件固定；Client Key 只存在仓库外 Secret 文件，不写入 env。
  const officialLicense = officialLicenseStatus();
  if (!officialLicense.ready) throw new Error(officialLicense.message || '缺少官方授权凭据包');
  merged.delete('LICENSE_CLIENT_KEY');
  merged.set('LICENSE_BASE_URL', officialLicense.baseUrl);
  merged.set('LICENSE_KEY_ID', officialLicense.keyId);
  merged.set('LICENSE_CLIENT_KEY_FILE', '/run/secrets/servhub_license_client_key');
  merged.set('LICENSE_CONFIG_LOCK_MODE', 'signed');
  merged.set('LICENSE_CONFIG_FILE', '/app/default-license-config.json');
  merged.set('LICENSE_CONFIG_AUDIT_FILE', '/app/data/license-config-audit.log');

  // 5) 按 "自动生成 + 用户填过的 + license + mail + 其它" 顺序排列，输出时加上分组注释
  const order = [
    { title: '------ 基础站点配置 ------', keys: ['COMPOSE_PROJECT_NAME','APP_ENV','APP_PUBLIC_URL','CORS_ORIGIN','SERVHUB_HTTP_PORT','SERVHUB_EMBED_PROXY_PORT','PORT'] },
    { title: '------ PostgreSQL ------',   keys: ['POSTGRES_HOST','POSTGRES_PORT','POSTGRES_USER','POSTGRES_PASSWORD','POSTGRES_DB'] },
    { title: '------ JWT / 密钥 ------',  keys: ['JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','MAIL_CONFIG_SECRET','EMBED_PROXY_SECRET','ENCRYPTION_KEY'] },
    { title: '------ 初始管理员 ------',  keys: ['ADMIN_USERNAME','ADMIN_PASSWORD','ADMIN_EMAIL'] },
    { title: '------ 官方授权系统（自动写入，请勿手工修改）------',keys: ['LICENSE_BASE_URL','LICENSE_KEY_ID','LICENSE_CLIENT_KEY_FILE','LICENSE_CONFIG_LOCK_MODE','LICENSE_CONFIG_FILE','LICENSE_CONFIG_AUDIT_FILE'] },
    { title: '------ 邮箱（可选）------', keys: ['MAIL_ENABLED','SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','MAIL_FROM_NAME','MAIL_FROM_ADDRESS','MAIL_CONFIG_SECRET'] },
    { title: '------ 其它 / 兼容字段 ------' },
  ];
  const written = new Set();
  const lines = [
    '# ==========================================',
    '# 由 ServHub 设置向导自动生成  ' + nowIso(),
    '# 常规配置可修改后重启；授权系统字段由签名配置保护，禁止直接修改',
    '#   docker compose --env-file .env.production restart',
    '# ==========================================',
    ''
  ];
  for (const group of order) {
    lines.push('# ' + group.title);
    const keys = group.keys || Array.from(merged.keys()).filter(k => !written.has(k));
    for (const k of keys) {
      if (!merged.has(k) || written.has(k)) continue;
      const v = merged.get(k);
      // 如果有特殊字符（空格 # " = :）就双引号包一下，否则裸写
      const needQuote = typeof v === 'string' && /[\s"#=:]/.test(v);
      lines.push(`${k}=${needQuote ? '"' + v.replace(/"/g,'\\"') + '"' : v}`);
      written.add(k);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// -------- 静态文件托管（SERVE_STATIC_FROM 启用时使用：原生无 nginx 模式） --------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',
  '.webp': 'image/webp',
  '.ico':  'image/x-icon',
  '.woff': 'font/woff',
  '.woff2':'font/woff2',
  '.map':  'application/json; charset=utf-8'
};
function safeStaticPath(urlPath) {
  // 把 URL 路径转成 STATIC_ROOT 下的绝对路径，且禁止穿越（../）
  let p = decodeURIComponent(urlPath.split('?')[0]);
  p = p.replace(/\/+/g, '/');
  const abs = path.resolve(STATIC_ROOT, '.' + p);
  if (abs !== STATIC_ROOT && !abs.startsWith(STATIC_ROOT + path.sep)) return null;
  return abs;
}
function tryStatic(req, res) {
  if (!STATIC_ROOT) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let urlPath = req.url === '/' ? '/index.html' : req.url;
  // 去掉查询串
  urlPath = urlPath.split('?')[0];
  // 【关键】/api/ 前缀一律不能走 SPA fallback 成 index.html，否则所有 API 都返回 HTML
  if (/^\/api(\/|$)/i.test(urlPath)) {
    let filePath = safeStaticPath(urlPath);
    if (!filePath) return false;
    let stat = null;
    try { stat = fs.statSync(filePath); if (stat && stat.isDirectory()) return false; } catch (_) { return false; }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': Buffer.byteLength(content),
      'Cache-Control': 'no-cache'
    });
    res.end(req.method === 'HEAD' ? undefined : content);
    return true;
  }
  let filePath = safeStaticPath(urlPath);
  if (!filePath) return false;
  let stat = null;
  try {
    stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = fs.statSync(filePath);
    }
  } catch (_) { stat = null; }
  // SPA 兜底：文件不存在时返回 /index.html
  if (!stat) {
    try {
      filePath = path.join(STATIC_ROOT, 'index.html');
      stat = fs.statSync(filePath);
    } catch (_) { return false; }
  }
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(content),
    'Cache-Control': ext === '.html' || ext === '' ? 'no-cache' : 'public, max-age=3600'
  });
  res.end(req.method === 'HEAD' ? undefined : content);
  return true;
}

// -------- 校验 --------
function validateForm(payload) {
  const errs = [];
  const site = payload.site || {};
  const admin = payload.admin || {};
  // step 1 基础域名端口
  if (!site.httpPort || isNaN(Number(site.httpPort))) errs.push({step:1, field:'httpPort', msg:'HTTP 端口需为数字'});
  if (!site.embedProxyPort || isNaN(Number(site.embedProxyPort))) errs.push({step:1, field:'embedProxyPort', msg:'嵌入代理端口需为数字'});
  if (site.httpPort == site.embedProxyPort) errs.push({step:1, field:'httpPort', msg:'HTTP 端口与嵌入代理端口不能相同'});
  // step 2 管理员
  if (!admin.username || admin.username.length < 2) errs.push({step:2, field:'username', msg:'管理员账号至少 2 位'});
  if (!admin.email || !/^\S+@\S+\.\S+$/.test(admin.email)) errs.push({step:2, field:'email', msg:'管理员邮箱格式不正确'});
  if (admin.password && admin.password.length < 6) errs.push({step:2, field:'password', msg:'管理员密码至少 6 位（留空则自动生成）'});
  const licenseStatus = officialLicenseStatus();
  if (!licenseStatus.ready) errs.push({step:3, field:'licenseSecret', msg: licenseStatus.message || '缺少官方授权凭据包'});
  return errs;
}

// -------- 路由 --------
const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, time: nowIso(), projectRoot: PROJECT_ROOT, hasEnvExample: fileExists(ENV_EXAMPLE) });
    }

    // API 鉴权必须先于静态文件处理，避免 public/api 下意外出现文件时绕过令牌。
    if (/^\/api(?:\/|$)/i.test(pathname) && !hasValidWizardToken(req)) {
      return sendJson(res, 401, { ok: false, error: '安装向导访问令牌无效，请使用启动脚本打印的完整地址重新打开' });
    }

    if (req.method === 'OPTIONS') return sendJson(res, 405, { ok: false, error: 'method not allowed' });

    // 静态文件（原生模式没 nginx 时，Node 同时托管 SPA）。
    if (tryStatic(req, res)) return;

    if (req.method === 'GET' && pathname === '/api/env-defaults') {
      const licenseStatus = officialLicenseStatus();
      return sendJson(res, 200, {
        ok: true,
        projectRoot: PROJECT_ROOT,
        envOutputExists: fileExists(ENV_OUTPUT),
        exampleFields: loadEnvExampleFields().map(f => ({ key: f.key, default: f.default })),
        suggested: {
          admin: { username: 'admin', email: 'admin@example.com' },
          site:  { httpPort: 8090, embedProxyPort: 8091, publicHost: '127.0.0.1' },
          licenseManaged: true,
          licenseSecretReady: licenseStatus.ready,
          licenseSecretMessage: licenseStatus.ready ? '' : licenseStatus.message,
          tls: { enabled: false }
        }
      });
    }

    if (req.method === 'POST' && pathname === '/api/validate') {
      const body = await parseJsonBody(req);
      const errs = validateForm(body);
      return sendJson(res, 200, { ok: errs.length === 0, errors: errs });
    }

    if (req.method === 'POST' && pathname === '/api/write-env') {
      const body = await parseJsonBody(req);
      const errs = validateForm(body);
      if (errs.length) return sendJson(res, 400, { ok:false, errors:errs });
      const content = buildEnvContent(body);
      fs.writeFileSync(ENV_OUTPUT, content, 'utf8');
      return sendJson(res, 200, { ok: true, file: ENV_OUTPUT, bytes: content.length });
    }

    if (req.method === 'GET' && pathname === '/api/deploy/log') {
      const txt = fileExists(DEPLOY_LOG) ? fs.readFileSync(DEPLOY_LOG, 'utf8') : '';
      return sendJson(res, 200, { ok: true, lines: txt.split(/\r?\n/).slice(-200) });
    }

    // 部署成功后生成安全备份。调用者必须同时知道安装时的管理员密码和新建的独立备份口令。
    // 明文文件不会写入磁盘，接口直接返回 AES-256-GCM 密文。
    if (req.method === 'POST' && pathname === '/api/security-backup') {
      const body = await parseJsonBody(req);
      try {
        const encrypted = buildSecurityBackup(body.password, body.confirmPassword, body.authorizationPassword);
        return sendBinary(res, 200, encrypted, {
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(securityBackupFilename())}`,
        });
      } catch (error) {
        return sendJson(res, Number(error && error.statusCode) || 400, { ok: false, error: error && error.message || String(error) });
      }
    }

    // 新接口：结构化进度（前端常驻安装明细 & 进度条主要从这个拿）
    if (req.method === 'GET' && pathname === '/api/progress') {
      // 读文件最新版本（因为 RUN_NATIVE=1 时 shell 会在 bootstrap 阶段写同一个 progress JSON）
      try {
        if (fileExists(PROGRESS_FILE)) {
          const fresh = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8') || 'null');
          if (fresh && Array.isArray(fresh.deploySteps)) progress = fresh;
        }
      } catch (_) {}
      // 顺便估一下剩余时间（简单版：running 超过 2 步就线性外推）
      if (progress.startedAt && (progress.phase === 'bootstrap' || progress.phase === 'deploy')) {
        try {
          const secs = Math.max(1, Math.round((Date.now() - new Date(progress.startedAt).getTime()) / 1000));
          const pct  = Math.max(1, progress.overallPercent || 1);
          progress.estimatedSecondsLeft = Math.max(3, Math.round(secs * (100 - pct) / pct));
        } catch (_) {}
      }
      return sendJson(res, 200, { ok: true, progress });
    }

    // 新接口：允许外部（setup-wizard.sh）POST 过来更新 bootstrap 阶段的步骤状态
    if (req.method === 'POST' && pathname === '/api/progress/bootstrap') {
      const body = await parseJsonBody(req);
      const steps = Array.isArray(body.steps) ? body.steps : [];
      if (progress.phase !== 'bootstrap' && progress.phase === 'config') setPhase('bootstrap');
      for (const s of steps) {
        if (!s || !s.id) continue;
        bootstrapStepStatus(s.id, s.status || 'running', s.extra || {});
      }
      if (body.phaseText) progress.phaseText = String(body.phaseText);
      if (body.overallPercent != null) progress.overallPercent = Number(body.overallPercent) || 0;
      saveProgress();
      return sendJson(res, 200, { ok: true, progress });
    }

    if (req.method === 'POST' && pathname === '/api/deploy') {
      const body = await parseJsonBody(req);
      // 1) 先写 env
      const errs = validateForm(body);
      if (errs.length) return sendJson(res, 400, { ok:false, errors:errs });

      // 1.1) 重置 deploySteps 到全新状态（保留 bootstrap 的 history 也无所谓，只重置 deploy 部分）
      progress.deploySteps = DEFAULT_DEPLOY_STEPS();
      progress.startedAt = nowIso();
      progress.finishedAt = null;
      progress.lastError = null;
      progress.overallPercent = 0;
      progress.notes = progress.notes || [];
      progress.notes.push(`一键部署开始：${nowIso()}`);
      setPhase('deploy', '部署中：正在生成配置文件');
      deploySetStatus('write_env', 'running');

      const envContent = buildEnvContent(body);
      fs.writeFileSync(ENV_OUTPUT, envContent, 'utf8');
      deployAppendLog('write_env', `写入环境文件 ${ENV_OUTPUT}（${envContent.length} bytes）`);
      // env 里含所有自动生成密钥，这一步对用户来说基本瞬时
      deploySetStatus('write_env', 'ok', { note: `.env.production 已写入，长度 ${envContent.length} B` });

      fs.writeFileSync(DEPLOY_LOG, `[${nowIso()}] >> 开始执行 ServHub 一键部署 <<\n`, 'utf8');
      // 2) 保留当前容器继续服务。Compose 会在新镜像构建完成后原地替换。
      deployAppendLog('stop_old', '跳过 docker compose down，保留当前服务直到新容器可替换');
      deploySetStatus('stop_old', 'skipped', { note: '未提前停机，将由 Compose 原地替换' });

      // 3) 异步执行 docker compose up --build（可能跑 5~15 分钟，避免 HTTP 超时，启动完立即返回一个 "started"）
      const composeArgs = ['compose', '--env-file', '.env.production'];
      composeArgs.push('up', '-d', '--build', '--remove-orphans');
      const child = cp.spawn('docker', composeArgs, {
        cwd: PROJECT_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, DOCKER_CONTENT_TRUST: '0' }
      });
      const logStream = fs.createWriteStream(DEPLOY_LOG, { flags: 'a' });
      const appendLog = (tag, data) => {
        const lines = String(data).split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
          const framed = `[${nowIso()}] [${tag}] ${line}` + '\n';
          logStream.write(framed);
          // 同时 feed 给结构化进度解析器
          try { deployDigestLine(line, tag); } catch (_) {}
        }
      };
      child.stdout.on('data', d => appendLog('STDOUT', d));
      child.stderr.on('data', d => appendLog('STDERR', d));
      child.on('close', code => {
        appendLog('DONE', `进程退出码 ${code}`);
        logStream.end(() => {
          try { markDeployFinished(code); } catch (_) {}
        });
      });
      return sendJson(res, 200, {
        ok: true,
        started: true,
        pid: child.pid,
        envFile: ENV_OUTPUT,
        cmd: 'docker ' + composeArgs.join(' '),
        logPollUrl: '/api/deploy/log',
        progressPollUrl: '/api/progress',
      });
    }

    // 未命中路由 → 404
    return sendJson(res, 404, { ok:false, error:'not found', url: req.url });
  } catch (e) {
    return sendJson(res, 500, { ok:false, error: e && e.message || String(e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[setup-backend] listening on ${HOST}:${PORT}, project root: ${PROJECT_ROOT}`);
});
