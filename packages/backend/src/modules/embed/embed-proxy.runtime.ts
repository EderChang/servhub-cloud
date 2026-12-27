/*
 * 同进程嵌入代理运行时（connect/express 中间件版）
 * ---------------------------------------------------------------
 *  目标：把原本独立运行在 4100 端口的嵌入代理能力，直接挂载到
 *        Nest 主服务的 Express 实例上（路径 `/embed/:token`），
 *        与主服务共用同一进程 & 同一端口。
 *  收益：
 *   - 部署无需额外容器 / 端口，「一台服务器部署」不再需要额外
 *     启动 embed-proxy 服务或配置 nginx 反代。
 *   - 无需配置 EMBED_PROXY_PUBLIC_URL：未配置时 createSession
 *     返回相对路径 /embed/:token，iframe 直连同域即可访问。
 *  实现：从 embed-proxy.main.ts 提炼纯 handleProxy，通过
 *        createEmbedProxyMiddleware() 暴露一个 (req, res, next) 签名
 *        的 connect 中间件；cookieJar 保持进程内单例，与原独立
 *        embed-proxy 等价。
 * ---------------------------------------------------------------
 */
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { Readable } from 'stream';
import { verifyEmbedProxyToken, type EmbedProxyTokenPayload } from './embed-token';
import type { NextFunction, Request as ExpressRequest, Response as ExpressResponse } from 'express';

/**
 * 上游 fetch() 返回的 Web Response；与 express Response 重名时
 * 显式使用 Node 内置 globalThis.Response 避免类型冲突。
 */
type WebResponse = globalThis.Response;

interface StoredCookie {
  name: string;
  value: string;
  path: string;
  secure: boolean;
  expiresAt?: number;
}
interface CookieJarEntry {
  cookies: Map<string, StoredCookie>;
  lastAccessAt: number;
}

const cookieJars = new Map<string, CookieJarEntry>();
const maxRequestBody = Number.parseInt(process.env.EMBED_PROXY_MAX_BODY_SIZE || '20971520', 10);
const maxTextResponse = Number.parseInt(process.env.EMBED_PROXY_MAX_TEXT_SIZE || '8388608', 10);
const maxSessions = Math.max(16, Number.parseInt(process.env.EMBED_PROXY_MAX_SESSIONS || '256', 10) || 256);
const sessionTtlMs = Math.max(60_000, Number.parseInt(process.env.EMBED_PROXY_SESSION_TTL_MS || '1800000', 10) || 1_800_000);
const allowPrivateNetwork = process.env.EMBED_PROXY_ALLOW_PRIVATE_NETWORK === 'true';
const requestTimeout = Number.parseInt(process.env.EMBED_PROXY_REQUEST_TIMEOUT_MS || '30000', 10);

let cleanupTimerStarted = false;
function ensureCleanupTimer() {
  if (cleanupTimerStarted) return;
  cleanupTimerStarted = true;
  const timer = setInterval(() => cleanupCookieJars(), Math.min(300_000, sessionTtlMs));
  try { timer.unref(); } catch { /* node < 10 无 unref */ }
}

function cleanupCookieJars(now = Date.now()) {
  for (const [nonce, entry] of cookieJars) {
    if (now - entry.lastAccessAt > sessionTtlMs) cookieJars.delete(nonce);
  }
  while (cookieJars.size > maxSessions) {
    let oldestNonce: string | undefined;
    let oldestAccess = Number.POSITIVE_INFINITY;
    for (const [nonce, entry] of cookieJars) {
      if (entry.lastAccessAt < oldestAccess) {
        oldestNonce = nonce;
        oldestAccess = entry.lastAccessAt;
      }
    }
    if (!oldestNonce) break;
    cookieJars.delete(oldestNonce);
  }
}

function sendText(res: ServerResponse, status: number, message: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(message);
}

function isPrivateIp(address: string) {
  const normalized = address.toLowerCase().replace(/^::ffff:/, '');
  if (normalized === '::1' || normalized === '0.0.0.0' || normalized === '127.0.0.1') return true;
  if (normalized.startsWith('10.') || normalized.startsWith('192.168.') || normalized.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(normalized)) return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) return true;
  return normalized === '::' || normalized === '255.255.255.255';
}

async function assertSafeTarget(target: URL) {
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('仅允许不含账号信息的 HTTP/HTTPS 地址');
  }
  if (allowPrivateNetwork) return;
  // 非捕获分组显式表达「去掉开头的 [ 或结尾的 ]」两个独立分支，避免 | 优先级歧义
  const host = target.hostname.replace(/(?:^\[)|(?:\]$)/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error('默认禁止代理本机地址');
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('默认禁止代理内网、回环或链路本地地址');
  }
}

function getSetCookieHeaders(headers: Headers) {
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  const values = extended.getSetCookie?.();
  if (values?.length) return values;
  const fallback = headers.get('set-cookie');
  return fallback ? [fallback] : [];
}

function storeCookies(nonce: string, headers: Headers) {
  const now = Date.now();
  let entry = cookieJars.get(nonce);
  if (!entry) {
    cleanupCookieJars(now);
    entry = { cookies: new Map(), lastAccessAt: now };
    cookieJars.set(nonce, entry);
  }
  entry.lastAccessAt = now;
  const jar = entry.cookies;
  for (const rawCookie of getSetCookieHeaders(headers)) {
    const parts = rawCookie.split(';').map((part) => part.trim());
    const separator = parts[0]?.indexOf('=') ?? -1;
    if (separator <= 0) continue;
    const name = parts[0].slice(0, separator);
    const value = parts[0].slice(separator + 1);
    const cookie: StoredCookie = { name, value, path: '/', secure: false };
    for (const attribute of parts.slice(1)) {
      const [rawName, ...rawValue] = attribute.split('=');
      const attributeName = rawName.toLowerCase();
      const attributeValue = rawValue.join('=');
      if (attributeName === 'path' && attributeValue) cookie.path = attributeValue;
      if (attributeName === 'secure') cookie.secure = true;
      if (attributeName === 'max-age') cookie.expiresAt = Date.now() + Number(attributeValue) * 1000;
      if (attributeName === 'expires') {
        const expiresAt = Date.parse(attributeValue);
        if (Number.isFinite(expiresAt)) cookie.expiresAt = expiresAt;
      }
    }
    if (cookie.expiresAt !== undefined && cookie.expiresAt <= Date.now()) jar.delete(name);
    else jar.set(name, cookie);
  }
}

function getCookieHeader(nonce: string, target: URL) {
  const entry = cookieJars.get(nonce);
  if (!entry) return '';
  entry.lastAccessAt = Date.now();
  const jar = entry.cookies;
  const values: string[] = [];
  for (const [name, cookie] of jar) {
    if (cookie.expiresAt !== undefined && cookie.expiresAt <= Date.now()) {
      jar.delete(name);
      continue;
    }
    if (cookie.secure && target.protocol !== 'https:') continue;
    if (!target.pathname.startsWith(cookie.path)) continue;
    values.push(`${cookie.name}=${cookie.value}`);
  }
  return values.join('; ');
}

async function readTextResponse(response: WebResponse) {
  if (!response.body) return '';
  const contentLength = Number.parseInt(response.headers.get('content-length') || '0', 10);
  if (contentLength > maxTextResponse) throw new Error('目标文本响应超过嵌入代理限制');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let output = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxTextResponse) {
      await reader.cancel();
      throw new Error('目标文本响应超过嵌入代理限制');
    }
    output += decoder.decode(value, { stream: true });
  }
  return output + decoder.decode();
}

async function readBody(req: IncomingMessage) {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxRequestBody) throw new Error('请求内容超过嵌入代理限制');
    chunks.push(buffer);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function proxyPath(token: string, targetUrl: string) {
  return `/embed/${encodeURIComponent(token)}?url=${encodeURIComponent(targetUrl)}`;
}

function resolveProxyUrl(rawValue: string, pageUrl: string, allowedOrigin: string, token: string) {
  const value = rawValue.trim();
  if (!value || value.startsWith('#') || /^(data|blob|javascript|mailto|tel):/i.test(value)) return rawValue;
  try {
    const resolved = new URL(value, pageUrl);
    if (resolved.origin !== allowedOrigin) return rawValue;
    resolved.hash = '';
    return proxyPath(token, resolved.toString());
  } catch {
    return rawValue;
  }
}

function escapeAttribute(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function rewriteCss(css: string, pageUrl: string, payload: EmbedProxyTokenPayload, token: string) {
  return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (match, quote: string, value: string) => {
    const rewritten = resolveProxyUrl(value, pageUrl, payload.allowedOrigin, token);
    return rewritten === value ? match : `url(${quote}${rewritten}${quote})`;
  });
}

function createBridgeScript(pageUrl: string, payload: EmbedProxyTokenPayload, token: string) {
  const config = JSON.stringify({
    pageUrl,
    targetOrigin: payload.allowedOrigin,
    proxyPrefix: `/embed/${encodeURIComponent(token)}`,
  }).replace(/</g, '\\u003c');
  return `<script>(function(){
var C=${config};
function p(v){
  if(typeof v!=='string'||!v||/^(data|blob|javascript|mailto|tel):/i.test(v)||v.charAt(0)==='#')return v;
  if(v===C.proxyPrefix||v.indexOf(C.proxyPrefix+'?')===0||v.indexOf(location.origin+C.proxyPrefix)===0)return v;
  try{
    var u=new URL(v,C.pageUrl);
    if(u.origin===location.origin&&!u.pathname.startsWith(C.proxyPrefix)){u=new URL(u.pathname+u.search+u.hash,C.targetOrigin);}
    if(u.origin!==C.targetOrigin)return v;
    u.hash='';return C.proxyPrefix+'?url='+encodeURIComponent(u.href);
  }catch(_){return v;}
}
function pc(v){return typeof v==='string'?v.replace(/url\(\s*(['"]?)(.*?)\\1\s*\)/gi,function(m,q,u){var n=p(u);return n===u?m:'url('+q+n+q+')';}):v;}
var xo=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(m,u){arguments[1]=p(String(u));return xo.apply(this,arguments);};
var of=window.fetch;
if(of)window.fetch=function(input,init){
  try{if(input instanceof Request)input=new Request(p(input.url),input);else input=p(String(input));}catch(_){}
  return of.call(this,input,init);
};
var osa=Element.prototype.setAttribute;
Element.prototype.setAttribute=function(n,v){if(/^(src|href|action|poster|data-src)$/i.test(n))v=p(String(v));else if(/^style$/i.test(n))v=pc(String(v));return osa.call(this,n,v);};
if(window.CSSStyleDeclaration){
  var osp=CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty=function(n,v){arguments[1]=pc(String(v));return osp.apply(this,arguments);};
  ['cssText','background','backgroundImage','borderImage','listStyleImage','cursor','content'].forEach(function(n){try{var d=Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype,n);if(d&&d.set&&d.get&&d.configurable)Object.defineProperty(CSSStyleDeclaration.prototype,n,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){d.set.call(this,pc(String(v)));}});}catch(_){}});
}
function rw1(n){if(!n||n.nodeType!==1)return;['src','href','action','poster','data-src'].forEach(function(a){if(!n.hasAttribute||!n.hasAttribute(a))return;var v=n.getAttribute(a),nv=p(v);if(nv!==v)osa.call(n,a,nv);});if(n.hasAttribute&&n.hasAttribute('style')){var s=n.getAttribute('style'),ns=pc(s);if(ns!==s)osa.call(n,'style',ns);}}
function rw(n){if(!n)return n;if(n.nodeType===1){rw1(n);if(n.querySelectorAll)Array.prototype.forEach.call(n.querySelectorAll('[src],[href],[action],[poster],[data-src],[style]'),rw1);}else if(n.nodeType===11&&n.querySelectorAll)Array.prototype.forEach.call(n.querySelectorAll('[src],[href],[action],[poster],[data-src],[style]'),rw1);return n;}
var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){return oa.call(this,rw(n));};
var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n,r){return oi.call(this,rw(n),r);};
if(window.MutationObserver){new MutationObserver(function(ms){ms.forEach(function(m){if(m.type==='attributes')rw1(m.target);else Array.prototype.forEach.call(m.addedNodes,rw);});}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','action','poster','data-src']});}
var ow=window.open;window.open=function(u){if(arguments.length)arguments[0]=p(String(u));return ow.apply(this,arguments);};
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a||e.defaultPrevented)return;var u=p(a.getAttribute('href'));if(u!==a.getAttribute('href')){e.preventDefault();if(a.target==='_blank')window.open(u,'_blank');else location.href=u;}},true);
document.addEventListener('submit',function(e){var f=e.target;if(f&&f.action){var u=p(f.action);if(u!==f.action)f.action=u;}},true);
})();</script>`;
}

function rewriteHtml(html: string, pageUrl: string, payload: EmbedProxyTokenPayload, token: string) {
  let output = html.replace(/<base\b[^>]*>/gi, '');
  output = output.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_match, attributes: string, css: string) => (
    `<style${attributes}>${rewriteCss(css, pageUrl, payload, token)}</style>`
  ));
  output = output.replace(/\b(src|href|action|poster|data-src)\s*=\s*(["'])(.*?)\2/gi, (match, name: string, quote: string, value: string) => {
    const rewritten = resolveProxyUrl(value, pageUrl, payload.allowedOrigin, token);
    return rewritten === value ? match : `${name}=${quote}${escapeAttribute(rewritten)}${quote}`;
  });
  output = output.replace(/\bsrcset\s*=\s*(["'])(.*?)\1/gi, (match, quote: string, value: string) => {
    const rewritten = value.split(',').map((candidate) => {
      const [url, ...descriptor] = candidate.trim().split(/\s+/);
      return [resolveProxyUrl(url, pageUrl, payload.allowedOrigin, token), ...descriptor].join(' ');
    }).join(', ');
    return `srcset=${quote}${escapeAttribute(rewritten)}${quote}`;
  });
  output = output.replace(/style\s*=\s*(["'])(.*?)\1/gi, (match, quote: string, value: string) => `style=${quote}${rewriteCss(value, pageUrl, payload, token)}${quote}`);
  const bridge = createBridgeScript(pageUrl, payload, token);
  return /<head[^>]*>/i.test(output)
    ? output.replace(/<head([^>]*)>/i, `<head$1>${bridge}`)
    : `${bridge}${output}`;
}

async function fetchTarget(
  initialTarget: URL,
  payload: EmbedProxyTokenPayload,
  req: IncomingMessage,
  initialBody: Buffer | undefined,
): Promise<{ response: WebResponse; target: URL }> {
  let target = initialTarget;
  let method = (req.method || 'GET').toUpperCase();
  let body = initialBody;
  for (let redirects = 0; redirects <= 8; redirects += 1) {
    await assertSafeTarget(target);
    if (target.origin !== payload.allowedOrigin) throw new Error('目标跳转超出已授权来源');
    const headers: Record<string, string> = {
      accept: req.headers.accept || '*/*',
      'accept-language': req.headers['accept-language'] || 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': req.headers['user-agent'] || 'Mozilla/5.0 ServHub-Embed-Proxy/1.0',
      referer: payload.baseUrl,
    };
    if (req.headers['content-type']) headers['content-type'] = String(req.headers['content-type']);
    if (req.headers['x-requested-with']) headers['x-requested-with'] = String(req.headers['x-requested-with']);
    const cookie = getCookieHeader(payload.nonce, target);
    if (cookie) headers.cookie = cookie;
    if (!['GET', 'HEAD'].includes(method)) headers.origin = payload.allowedOrigin;
    const response: WebResponse = await fetch(target, {
      method,
      headers,
      body: ['GET', 'HEAD'].includes(method) ? undefined : body,
      redirect: 'manual',
      signal: AbortSignal.timeout(requestTimeout),
    });
    storeCookies(payload.nonce, response.headers);
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, target };
    const location = response.headers.get('location');
    if (!location) return { response, target };
    const nextTarget = new URL(location, target);
    if (nextTarget.origin !== payload.allowedOrigin) throw new Error('目标页面尝试跳转到未授权来源');
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      method = 'GET';
      body = undefined;
    }
    target = nextTarget;
  }
  throw new Error('目标页面重定向次数过多');
}

function setResponseHeaders(res: ServerResponse, response: WebResponse, contentType: string) {
  res.statusCode = response.status;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src * data: blob:; script-src * data: blob: 'unsafe-inline' 'unsafe-eval'; style-src * data: blob: 'unsafe-inline'; img-src * data: blob:; connect-src * data: blob:; font-src * data: blob:; frame-src *; frame-ancestors *",
  );
  const disposition = response.headers.get('content-disposition');
  if (disposition) res.setHeader('Content-Disposition', disposition.replace(/[\r\n]/g, ''));
}

async function handleProxy(req: IncomingMessage, res: ServerResponse, token: string, requestUrl: URL) {
  const payload = verifyEmbedProxyToken(token);
  const requestedUrl = requestUrl.searchParams.get('url');
  const target = requestedUrl ? new URL(requestedUrl) : new URL(payload.baseUrl);
  target.hash = '';
  if (target.origin !== payload.allowedOrigin) throw new Error('请求目标超出已授权来源');
  const body = await readBody(req);
  const { response, target: finalTarget } = await fetchTarget(target, payload, req, body);
  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  setResponseHeaders(res, response, contentType);
  res.removeHeader('Set-Cookie');
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  if (/text\/html|application\/xhtml\+xml/i.test(contentType)) {
    const html = await readTextResponse(response);
    res.end(rewriteHtml(html, finalTarget.toString(), payload, token));
    return;
  }
  if (/text\/css/i.test(contentType)) {
    const css = await readTextResponse(response);
    res.end(rewriteCss(css, finalTarget.toString(), payload, token));
    return;
  }
  if (!response.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(response.body as any);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/**
 * Express / Connect 兼容的嵌入代理中间件。
 * 匹配 `/:token` 路径（挂载点已在 `/embed`），未命中则 next() 放行。
 */
export function createEmbedProxyMiddleware() {
  ensureCleanupTimer();
  return async function embedProxyMiddleware(
    req: IncomingMessage & ExpressRequest,
    res: ServerResponse & ExpressResponse,
    next: NextFunction,
  ) {
    try {
      // req.url 是去掉挂载点后的子路径：/token 或 /token?...
      const relPath = (req.url || '/').split('?')[0] || '/';
      const match = relPath.match(/^\/([^/]+)\/?$/);
      if (!match) {
        if (relPath === '/' || relPath === '') {
          sendText(res, 404, '嵌入代理路径不存在');
          return;
        }
        next();
        return;
      }
      const requestUrl = new URL(req.url || '/', 'https://embed-proxy.local');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.setHeader('Allow', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
        res.end();
        return;
      }
      await handleProxy(req, res, decodeURIComponent(match[1]), requestUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = /过期|签名|无效|授权/.test(message) ? 403 : /超过/.test(message) ? 413 : 502;
      sendText(res, status, `兼容嵌入加载失败：${message}`);
    }
  };
}

/**
 * 用于非 Nest 场景（保持原有独立 embed-proxy.main.ts 可独立运行）
 * 暴露一个可被 Node `createServer()` 直接调用的 handler。
 */
export function createStandaloneEmbedProxyHandler() {
  ensureCleanupTimer();
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const requestUrl = new URL(req.url || '/', 'https://embed-proxy.local');
      if (requestUrl.pathname === '/health') {
        sendText(res, 200, 'ok');
        return;
      }
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.setHeader('Allow', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
        res.end();
        return;
      }
      const match = requestUrl.pathname.match(/^\/embed\/([^/]+)\/?$/);
      if (!match) {
        sendText(res, 404, '嵌入代理路径不存在');
        return;
      }
      await handleProxy(req, res, decodeURIComponent(match[1]), requestUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = /过期|签名|无效|授权/.test(message) ? 403 : /超过/.test(message) ? 413 : 502;
      sendText(res, status, `兼容嵌入加载失败：${message}`);
    }
  };
}

/* 兼容旧 standalone：直接 `node embed-proxy.main.ts` 走独立端口。 */
export function runStandaloneServer() {
  const handler = createStandaloneEmbedProxyHandler();
  const server = createServer(handler);
  const port = Number.parseInt(process.env.EMBED_PROXY_PORT || '4100', 10);
  const host = process.env.EMBED_PROXY_HOST || '0.0.0.0';
  const cookieCleanupTimer = setInterval(() => cleanupCookieJars(), Math.min(300_000, sessionTtlMs));
  try { cookieCleanupTimer.unref(); } catch { /* noop */ }
  server.listen(port, host, () => {
    console.log(`ServHub 独立嵌入代理已启动：http://${host}:${port}`);
  });
  function shutdown() {
    clearInterval(cookieCleanupTimer);
    cookieJars.clear();
    server.close(() => process.exit(0));
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
