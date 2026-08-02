/**
 * ServHub 设置向导 · 轻量 Node 后端
 *
 * 设计原则：零外部依赖（只用 Node 内置 http/fs/child_process/crypto），
 * 这样 Dockerfile 只要官方 node:20-alpine 镜像，不用 npm install，体积最小。
 *
 * 暴露 6 个接口：
 *   GET  /api/health                    健康检查（shell 脚本里的 curl 会用到）
 *   GET  /api/env-defaults              读取项目根 .env.example，回显给前端作为占位符 / 表单默认值
 *   POST /api/validate                  前端每一步实时校验必填项（返回 errors 数组）
 *   POST /api/write-env                 向导「保存配置」：生成完整 .env.production 落盘
 *   POST /api/deploy                    向导「一键部署」：write-env + 执行 docker compose up -d --build，返回流式事件
 *   GET  /api/deploy/log                轮询式读取部署日志尾（从 /tmp/sverhub-deploy.log 读）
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
// 项目根目录（容器挂载点）
const PROJECT_ROOT = process.env.PROJECT_ROOT || path.resolve(__dirname, '..');
const ENV_EXAMPLE  = path.join(PROJECT_ROOT, '.env.example');
const ENV_OUTPUT   = path.join(PROJECT_ROOT, '.env.production');
const DEPLOY_LOG   = '/tmp/sverhub-deploy.log';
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
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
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

  // 4) 域名 / URL 自动补全（如果用户没显式填）
  const scheme = (payload.tls || {}).enabled ? 'https' : 'http';
  const host   = (payload.site || {}).publicHost || '127.0.0.1';
  const port   = Number((payload.site || {}).httpPort) || 8090;
  if (!merged.get('APP_PUBLIC_URL')) merged.set('APP_PUBLIC_URL', `${scheme}://${host}${port===80||port===443?'':':'+port}`);
  if (!merged.get('CORS_ORIGIN'))    merged.set('CORS_ORIGIN',    merged.get('APP_PUBLIC_URL'));
  if (!merged.get('PORT'))            merged.set('PORT', 4000);
  if (!merged.get('SERVHUB_HTTP_PORT')) merged.set('SERVHUB_HTTP_PORT', port);
  if (!merged.get('SERVHUB_EMBED_PROXY_PORT')) merged.set('SERVHUB_EMBED_PROXY_PORT', Number((payload.site || {}).embedProxyPort) || 8091);

  // 5) 按 "自动生成 + 用户填过的 + license + mail + 其它" 顺序排列，输出时加上分组注释
  const order = [
    { title: '------ 基础站点配置 ------', keys: ['COMPOSE_PROJECT_NAME','APP_ENV','APP_PUBLIC_URL','CORS_ORIGIN','SERVHUB_HTTP_PORT','SERVHUB_EMBED_PROXY_PORT','PORT'] },
    { title: '------ PostgreSQL ------',   keys: ['POSTGRES_HOST','POSTGRES_PORT','POSTGRES_USER','POSTGRES_PASSWORD','POSTGRES_DB'] },
    { title: '------ JWT / 密钥 ------',  keys: ['JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','MAIL_CONFIG_SECRET','EMBED_PROXY_SECRET','ENCRYPTION_KEY'] },
    { title: '------ 初始管理员 ------',  keys: ['ADMIN_USERNAME','ADMIN_PASSWORD','ADMIN_EMAIL'] },
    { title: '------ 授权系统对接 ------',keys: ['LICENSE_BASE_URL','LICENSE_KEY_ID','LICENSE_CLIENT_KEY'] },
    { title: '------ 邮箱（可选）------', keys: ['MAIL_ENABLED','SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','MAIL_FROM_NAME','MAIL_FROM_ADDRESS','MAIL_CONFIG_SECRET'] },
    { title: '------ 其它 / 兼容字段 ------' },
  ];
  const written = new Set();
  const lines = [
    '# ==========================================',
    '# 由 ServHub 设置向导自动生成  ' + nowIso(),
    '# 如需修改：直接改本文件后执行',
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
  if (!abs.startsWith(STATIC_ROOT)) return null;
  return abs;
}
function tryStatic(req, res) {
  if (!STATIC_ROOT) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let urlPath = req.url === '/' ? '/index.html' : req.url;
  // 去掉查询串
  urlPath = urlPath.split('?')[0];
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
  const lic = payload.license || {};
  // step 1 基础域名端口
  if (!site.httpPort || isNaN(Number(site.httpPort))) errs.push({step:1, field:'httpPort', msg:'HTTP 端口需为数字'});
  if (!site.embedProxyPort || isNaN(Number(site.embedProxyPort))) errs.push({step:1, field:'embedProxyPort', msg:'嵌入代理端口需为数字'});
  if (site.httpPort == site.embedProxyPort) errs.push({step:1, field:'httpPort', msg:'HTTP 端口与嵌入代理端口不能相同'});
  // step 2 管理员
  if (!admin.username || admin.username.length < 2) errs.push({step:2, field:'username', msg:'管理员账号至少 2 位'});
  if (!admin.email || !/^\S+@\S+\.\S+$/.test(admin.email)) errs.push({step:2, field:'email', msg:'管理员邮箱格式不正确'});
  if (admin.password && admin.password.length < 6) errs.push({step:2, field:'password', msg:'管理员密码至少 6 位（留空则自动生成）'});
  // step 3 授权（非必填，但填了 key_id 就要同时填 client_key）
  if ((lic.keyId && !lic.clientKey) || (!lic.keyId && lic.clientKey)) errs.push({step:3, field:'license', msg:'LICENSE_KEY_ID 和 LICENSE_CLIENT_KEY 必须同时填写或同时留空'});
  if (lic.baseUrl && !/^https?:\/\//.test(lic.baseUrl)) errs.push({step:3, field:'license', msg:'LICENSE_BASE_URL 需以 http(s):// 开头'});
  return errs;
}

// -------- 路由 --------
const server = http.createServer(async (req, res) => {
  // CORS 预检
  if (req.method === 'OPTIONS') return sendJson(res, 204, null);

  try {
    // 静态文件（原生模式没 nginx 时，先尝试静态，命中就直接返回不走下面 API 路由）
    if (tryStatic(req, res)) return;

    if (req.method === 'GET' && req.url === '/api/health') {
      return sendJson(res, 200, { ok: true, time: nowIso(), projectRoot: PROJECT_ROOT, hasEnvExample: fileExists(ENV_EXAMPLE) });
    }

    if (req.method === 'GET' && req.url === '/api/env-defaults') {
      return sendJson(res, 200, {
        ok: true,
        projectRoot: PROJECT_ROOT,
        envOutputExists: fileExists(ENV_OUTPUT),
        exampleFields: loadEnvExampleFields().map(f => ({ key: f.key, default: f.default })),
        suggested: {
          admin: { username: 'admin', email: 'admin@example.com' },
          site:  { httpPort: 8090, embedProxyPort: 8091, publicHost: '127.0.0.1' },
          license: { baseUrl: 'https://cdkf.work/auth' },
          tls: { enabled: false }
        }
      });
    }

    if (req.method === 'POST' && req.url === '/api/validate') {
      const body = await parseJsonBody(req);
      const errs = validateForm(body);
      return sendJson(res, 200, { ok: errs.length === 0, errors: errs });
    }

    if (req.method === 'POST' && req.url === '/api/write-env') {
      const body = await parseJsonBody(req);
      const errs = validateForm(body);
      if (errs.length) return sendJson(res, 400, { ok:false, errors:errs });
      const content = buildEnvContent(body);
      fs.writeFileSync(ENV_OUTPUT, content, 'utf8');
      return sendJson(res, 200, { ok: true, file: ENV_OUTPUT, bytes: content.length });
    }

    if (req.method === 'GET' && req.url === '/api/deploy/log') {
      const txt = fileExists(DEPLOY_LOG) ? fs.readFileSync(DEPLOY_LOG, 'utf8') : '';
      return sendJson(res, 200, { ok: true, lines: txt.split(/\r?\n/).slice(-200) });
    }

    if (req.method === 'POST' && req.url === '/api/deploy') {
      const body = await parseJsonBody(req);
      // 1) 先写 env
      const errs = validateForm(body);
      if (errs.length) return sendJson(res, 400, { ok:false, errors:errs });
      fs.writeFileSync(ENV_OUTPUT, buildEnvContent(body), 'utf8');
      fs.writeFileSync(DEPLOY_LOG, `[${nowIso()}] >> 开始执行 ServHub 一键部署 <<\n`, 'utf8');
      // 2) 异步执行 docker compose up --build（可能跑 5~15 分钟，避免 HTTP 超时，启动完立即返回一个 "started"）
      const useLowMem = Boolean(body.useLowMemory);
      const composeArgs = ['compose'];
      if (!useLowMem) composeArgs.push('--env-file', '.env.production');
      composeArgs.push(...(useLowMem ? ['-f', 'docker-compose.low-memory.yml', '--env-file', '.env.production'] : []));
      composeArgs.push('up', '-d', '--build');
      const child = cp.spawn('docker', composeArgs, {
        cwd: PROJECT_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, DOCKER_CONTENT_TRUST: '0' }
      });
      const logStream = fs.createWriteStream(DEPLOY_LOG, { flags: 'a' });
      const appendLog = (tag, data) => {
        const lines = String(data).split(/\r?\n/).filter(Boolean).map(l => `[${nowIso()}] [${tag}] ${l}`).join('\n') + '\n';
        logStream.write(lines);
      };
      child.stdout.on('data', d => appendLog('STDOUT', d));
      child.stderr.on('data', d => appendLog('STDERR', d));
      child.on('close', code => {
        appendLog('DONE', `进程退出码 ${code}`);
        logStream.end();
      });
      return sendJson(res, 200, {
        ok: true,
        started: true,
        pid: child.pid,
        envFile: ENV_OUTPUT,
        useLowMemory: useLowMem,
        cmd: 'docker ' + composeArgs.join(' '),
        logPollUrl: '/api/deploy/log'
      });
    }

    // 未命中路由 → 404
    return sendJson(res, 404, { ok:false, error:'not found', url: req.url });
  } catch (e) {
    return sendJson(res, 500, { ok:false, error: e && e.message || String(e), stack: e && e.stack });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[setup-backend] listening on 0.0.0.0:${PORT}, project root: ${PROJECT_ROOT}`);
});
