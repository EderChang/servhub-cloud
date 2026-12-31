import { BadRequestException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ExtractTextDto } from './dto';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { calculatePagination, fromJsonString, toJsonString } from '../../common/utils';
import { currentTenantId } from '../../common/tenant';
import { existsSync } from 'fs';
import { resolve } from 'path';
import {
  OCR_PRESET_KEYS,
  OCR_RULES_CONFIG_VERSION,
  OCR_RULES_SETTING_KEY,
  applyOcrCorrections,
  compileOcrRule,
  defaultOcrConfig,
  matchRegexRule,
  normalizeOcrConfig,
  upgradeOcrConfig,
  type OcrPresetKey,
  type OcrRule,
  type OcrRulesConfig,
} from './ocr-rules';
import { GENERIC_PRESET_KEYS, extractGenericPresets, repairCodeOcr } from './ocr-presets';
const EXPRESS_MAP: Array<{ value: string; keywords: string[] }> = [
  { value: 'sf', keywords: ['顺丰', 'sf', 'SF', '顺风速运', '顺丰速运'] },
  { value: 'yt', keywords: ['圆通', 'yt', 'YT', '圆通速递', '圆通快递'] },
  { value: 'zt', keywords: ['中通', 'zt', 'ZT', '中通快递', '中通速递'] },
  { value: 'yd', keywords: ['韵达', 'yd', 'YD', '韵达速递', '韵达快递'] },
  { value: 'st', keywords: ['申通', 'st', 'ST', '申通快递', '申通速递'] },
  { value: 'ems', keywords: ['EMS', 'ems', '邮政', '中国邮政', 'EMS特快'] },
  { value: 'jd', keywords: ['京东', 'jd', 'JD', '京东物流', '京东快递'] },
  { value: 'db', keywords: ['德邦', 'db', 'DB', '德邦快递', '德邦物流'] },
  { value: 'jt', keywords: ['极兔', 'jt', 'JT', '极兔速递', '极兔快递'] },
];
const PLATFORM_KEYWORDS: Array<{ value: string; keywords: string[]; prefix?: RegExp; features: string[] }> = [
  {
    value: 'jd',
    keywords: ['京东', 'jd', 'JD', '京东物流', '京东快递', '京东自营', '京东商城', '京喜'],
    prefix: /^JD[0-9]/i,
    features: ['京东', 'jd', '京东自营', '京喜', 'PLUS会员', '京东E卡'],
  },
  {
    value: 'douyin',
    keywords: ['抖音', '抖店', 'DY', 'douyin', '抖音小店', '抖音电商', '巨量', '抖店后台'],
    prefix: /^DY[0-9]/i,
    features: ['抖店', '抖音', 'DY', '巨量', '抖音小店', '已发货', '运费险', '预售', '极速退'],
  },
  {
    value: 'pdd',
    keywords: ['拼多多', 'PDD', 'pdd', '拼多多订单', '多多进宝', '多多果园'],
    prefix: /^PDD[0-9]/i,
    features: ['拼多多', 'PDD', 'pdd', '多多', '砍价', '发起诉讼', '小额打款', '假一赔十'],
  },
  {
    value: 'tb',
    keywords: ['淘宝', 'TB', 'taobao', '淘宝订单', '淘宝天猫'],
    prefix: /^TB[0-9]/i,
    features: ['淘宝', 'TB', '亲', '淘宝订单', '淘金币'],
  },
  {
    value: 'tmall',
    keywords: ['天猫', 'TMALL', 'tmall', 'Tmall', '天猫超市', '天猫旗舰店', '品牌日'],
    prefix: /^TM[0-9]/i,
    features: ['天猫', 'TMALL', 'tmall', 'Tmall', '天猫超市', '旗舰店', '已评价', '售后完成'],
  },
  {
    value: 'wechat',
    keywords: ['微信视频号', '视频号', 'wx', '微信小店', '微信电商', '视频号小店'],
    prefix: /^WX[0-9]/i,
    features: ['微信视频号', '视频号', '微信小店', '微信电商', '视频号小店'],
  },
  {
    value: 'meituan',
    keywords: ['美团', 'MT', 'meituan', '美团外卖', '美团骑手'],
    prefix: /^MT[0-9]/i,
    features: ['美团', 'MT', 'meituan', '美团外卖', '美团骑手', '饿了么'],
  },
  {
    value: 'eleme',
    keywords: ['饿了么', 'EM', 'eleme', '饿了么骑手', '蜂鸟配送'],
    prefix: /^EM[0-9]/i,
    features: ['饿了么', 'EM', 'eleme', '蜂鸟配送'],
  },
  {
    value: 'kuaishou',
    keywords: ['快手', 'KS', 'kuaishou', '快手小店', '快手电商'],
    prefix: /^KS[0-9]/i,
    features: ['快手', 'KS', 'kuaishou', '快手小店', '快手电商', '老铁'],
  },
];

function detectPlatform(text: string, orderNumber?: string): string | undefined {
  if (!text) return undefined;
  const upper = text.toUpperCase();
  let best: { value: string; score: number } | null = null;

  for (const p of PLATFORM_KEYWORDS) {
    let score = 0;
    // 1) 关键词命中（每个关键词 +5 分，不区分大小写）
    for (const kw of p.keywords) {
      if (upper.includes(kw.toUpperCase())) score += 5;
    }
    // 2) 订单号前缀匹配（+20 分，优先级最高）
    if (p.prefix && orderNumber && p.prefix.test(orderNumber)) {
      score += 20;
    }
    // 3) 特征词命中（每个特征 +3 分，用来区分相似度高的平台，比如京东 vs 天猫 vs 淘宝）
    for (const feat of p.features) {
      if (upper.includes(feat.toUpperCase())) score += 3;
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { value: p.value, score };
    }
  }
  // 如果没有订单号前缀匹配，需要至少 8 分（关键词+特征词组合）
  if (!best) return undefined;
  const hasPrefixMatch = orderNumber && PLATFORM_KEYWORDS.some(
    (p) => p.prefix && p.prefix.test(orderNumber) && p.value === best!.value
  );
  if (!hasPrefixMatch && best.score < 8) return undefined;
  return best.value;
}

const TRACKING_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'sf', regex: /SF[0-9]{10,15}(?![0-9])/gi },
  { name: 'ems', regex: /[A-Z]{2}[0-9]{9}[A-Z]{0,2}(?![0-9])/gi },
  { name: 'jd', regex: /JD[0-9]{10,15}(?![0-9])/gi },
  { name: 'yt', regex: /YT[0-9]{10,15}(?![0-9])/gi },
  { name: 'zt', regex: /ZT[0-9]{10,15}(?![0-9])/gi },
  { name: 'yd', regex: /YD[0-9]{10,15}(?![0-9])/gi },
  { name: 'st', regex: /ST[0-9]{10,15}(?![0-9])/gi },
  { name: 'jt', regex: /JT[0-9]{10,15}(?![0-9])/gi },
  { name: 'db', regex: /DB[0-9]{10,15}(?![0-9])/gi },
  { name: 'generic_long', regex: /(?<!\d)\d{12,18}(?!\d)/g },
];

const ORDER_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'jd_order', regex: /JD[0-9]{10,20}/gi },
  { name: 'tb_order', regex: /TB[0-9]{10,20}/gi },
  { name: 'pdd_order', regex: /(PDD|DD)[0-9]{10,20}/gi },
  { name: 'alphanum', regex: /[A-Z]{1,5}[-_]?[0-9]{8,20}/gi },
  // 天猫/淘宝/抖音/快手 平台订单号通常是 16-22 位纯数字（比通用运单号更长）
  { name: 'tmall_long', regex: /(?<![A-Za-z0-9])\d{16,22}(?![A-Za-z0-9])/g },
  // 8~15 位的纯数字作为订单候选（短于或等于通用运单号，通过上下文区分）
  { name: 'generic_short', regex: /(?<!\d)\d{8,15}(?!\d)/g },
];

function extractAll(text: string, patterns: Array<{ name: string; regex: RegExp }>): string[] {
  const set = new Set<string>();
  const result: string[] = [];
  for (const p of patterns) {
    const matches = text.match(p.regex) ?? [];
    for (const m of matches) {
      const cleaned = m.replace(/[-_\s]/g, '').toUpperCase();
      if (!set.has(cleaned)) {
        set.add(cleaned);
        // 保留原始匹配值（用于位置查找）和清理后的值（用于去重）
        result.push(m.trim());
      }
    }
  }
  return result;
}

function normalizeOcrText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[：﹕∶︰]/g, ':')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/[\u00a0\u3000 ]+/g, ' ')
    .replace(/\r\n?/g, '\n')
    // OCR 常在冒号、连字符两侧插入空格，统一收紧（不跨换行）
    .replace(/[ \t]*:[ \t]*/g, ':')
    .replace(/([A-Za-z0-9])[ \t]*-[ \t]*(?=[A-Za-z0-9])/g, '$1-')
    .trim();
}

/** OCR 逐字识别时可能把中文拆成「客 户 ： 张 三」，额外生成去掉中文字间空格的文本做兜底匹配 */
function compactCjkSpaces(text: string): string {
  return text.replace(/(?<=[\u4e00-\u9fa5])[ \t]+(?=[\u4e00-\u9fa5])/g, '');
}

/** 对全文中的字母数字 token 做 OCR 易混字符修复（编号/单号/条码），生成额外的提取变体 */
function repairOcrCodesInText(text: string): string {
  return text.replace(/[A-Za-z0-9][A-Za-z0-9\-_/]{3,}/g, (token) => {
    if (!/[A-Za-z]/.test(token) || !/\d/.test(token)) return token;
    return repairCodeOcr(token);
  });
}

/**
 * 原文、OCR 易混字符修复文本、去中文字间空格文本（组合去重）作为提取变体。
 * 修复后的变体排在最前，使已发生误读的编号/订单号/运单号优先使用修复值，原文仍保留为候选。
 */
function ocrTextVariants(text: string): string[] {
  const variants: string[] = [];
  const push = (value: string) => {
    if (value && !variants.includes(value)) variants.push(value);
  };
  const repaired = repairOcrCodesInText(text);
  push(repaired);
  push(text);
  push(compactCjkSpaces(repaired));
  push(compactCjkSpaces(text));
  return variants;
}

function repairOcrIdentifier(value: string): string {
  const compact = value
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-Z0-9|]/g, '');
  if (!compact || compact.length < 8) return compact.replace(/\|/g, '1');

  const digitCount = (compact.match(/\d/g) ?? []).length;
  // 数字占比过低的多为产品编码/SKU，不做易混字母替换
  const repaired = digitCount / compact.length >= 0.55 ? repairCodeOcr(compact) : compact;
  return repaired.replace(/\|/g, '1');
}

function isPhoneOrIdCardLike(value: string): boolean {
  const compact = value.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (/^1[3-9]\d{9}$/.test(compact)) return true;
  return /^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX]$/.test(compact);
}

/** 把标签后按空格拆开的单号分段拼回；遇到日期/时间/纯字母单词即停止，避免吞入同行其他字段 */
function parseIdentifierTokens(raw: string): string {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i].replace(/^[#＃]/, '').replace(/[.,，。;；:：]+$/g, '');
    if (!token) continue;
    if (i > 0) {
      if (!/\d/.test(token)) break;
      if (/^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(token)) break;
      if (out.join('').length + token.length > 24) break;
    }
    out.push(token);
  }
  return out.join('');
}

function extractLabeledIdentifiers(
  text: string,
  labels: string[],
): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const escapedLabels = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(
    `(?:${escapedLabels.join('|')})\\s*[:：#＃]?\\s*([A-Za-z0-9OoQDIl|][A-Za-z0-9OoQDIl| \\t_-]{3,40})`,
    'gi',
  );
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const joined = parseIdentifierTokens(match[1] ?? '');
    const repaired = repairOcrIdentifier(joined);
    if (repaired.length < 8 || repaired.length > 24 || seen.has(repaired)) continue;
    if (!/^[A-Z0-9]+$/.test(repaired)) continue;
    seen.add(repaired);
    results.push(repaired);
  }
  return results;
}

function detectExpressCompany(text: string): string | undefined {
  const upper = text.toUpperCase();
  for (const entry of EXPRESS_MAP) {
    for (const kw of entry.keywords) {
      if (upper.includes(kw.toUpperCase())) return entry.value;
    }
  }
  // 根据带前缀的运单号推断
  const prefixTests: Array<[string, RegExp]> = [
    ['sf', /SF\d+/i],
    ['yt', /YT\d+/i],
    ['zt', /ZT\d+/i],
    ['yd', /YD\d+/i],
    ['st', /ST\d+/i],
    ['ems', /[A-Z]{2}\d{9}[A-Z]{0,2}/i],
    ['jd', /JD\d+/i],
    ['db', /DB\d+/i],
    ['jt', /JT\d+/i],
  ];
  for (const [value, re] of prefixTests) {
    if (re.test(text)) return value;
  }
  return undefined;
}

function extractExpressAndTracking(text: string): { expressCompany?: string; trackingNumber?: string } {
  const labels = ['物流动态', '物流信息', '物流状态', '物流：', '物流:', '运单', '快递', '物流单号'];

  for (const label of labels) {
    const idx = text.indexOf(label);
    if (idx === -1) continue;

    // 取标签后面的文本（最多 300 字符）
    const afterText = text.slice(idx + label.length, idx + label.length + 300);
    // 先在 EXPRESS_MAP 中找匹配的快递公司
    for (const entry of EXPRESS_MAP) {
      for (const kw of entry.keywords) {
        const kwIdx = afterText.indexOf(kw);
        if (kwIdx === -1) continue;

        // 在关键词后面找数字
        const afterKw = afterText.slice(kwIdx + kw.length, kwIdx + kw.length + 50);
        // 跳过逗号、空格、冒号等分隔符
        const numMatch = afterKw.match(/[,，、\s:：]*([0-9]{8,20})/);
        if (numMatch && numMatch[1]) {
          return {
            expressCompany: entry.value,
            trackingNumber: numMatch[1],
          };
        }
      }
    }

    // 如果没匹配到快递公司，尝试直接找数字作为运单号
    const numMatch = afterText.match(/[,，、\s:：]*([0-9]{10,20})/);
    if (numMatch && numMatch[1]) {
      return { trackingNumber: numMatch[1] };
    }
  }

  return {};
}

function pickClosest(text: string, candidates: string[], labels: string[]): string | undefined {
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];

  // 查找最近的标签出现位置（使用不区分大小写查找）
  const upperText = text.toUpperCase();
  let bestIdx = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    // 尝试原始值、大写值、去除分隔符后的值
    const cand = candidates[i];
    let candPos = text.indexOf(cand);
    if (candPos === -1) candPos = upperText.indexOf(cand.toUpperCase());
    if (candPos === -1) candPos = upperText.indexOf(cand.replace(/[-_\s]/g, '').toUpperCase());
    if (candPos === -1) continue;
    for (const label of labels) {
      const labelPos = text.lastIndexOf(label, candPos);
      if (labelPos !== -1) {
        const dist = candPos - labelPos;
        if (dist < bestDistance) {
          bestDistance = dist;
          bestIdx = i;
        }
      }
    }
  }
  return candidates[bestIdx];
}
// 使用单例 worker，避免每次请求都重新初始化
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tesseractWorker: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tesseractLoadingPromise: Promise<any> | null = null;
let tesseractIdleTimer: NodeJS.Timeout | null = null;
let tesseractQueue: Promise<void> = Promise.resolve();
/** 定位随仓库/镜像分发的 Tesseract 语言包目录（支持 OCR_LANG_PATH 覆盖） */
function resolveTesseractLangDir(): string | undefined {
  const candidates = [
    process.env.OCR_LANG_PATH?.trim(),
    resolve(__dirname, '../../..'),
    process.cwd(),
    resolve(process.cwd(), 'packages/backend'),
  ].filter((item): item is string => Boolean(item));
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'chi_sim.traineddata')) && existsSync(resolve(dir, 'eng.traineddata'))) {
      return dir;
    }
  }
  return undefined;
}


function scheduleTesseractRelease(logger: Logger) {
  if (tesseractIdleTimer) clearTimeout(tesseractIdleTimer);
  const idleMs = Math.max(0, Number.parseInt(process.env.OCR_TESSERACT_IDLE_MS || '120000', 10) || 0);
  if (!idleMs) return;
  tesseractIdleTimer = setTimeout(() => {
    const worker = tesseractWorker;
    tesseractWorker = null;
    tesseractLoadingPromise = null;
    tesseractIdleTimer = null;
    if (worker) {
      worker.terminate().catch(() => undefined)
        .then(() => logger.log('Tesseract OCR 空闲 worker 已释放'))
        .catch(() => undefined);
    }
  }, idleMs);
  tesseractIdleTimer.unref();
}

async function getTesseractWorker(logger: Logger) {
  if (tesseractWorker) return tesseractWorker;
  if (tesseractLoadingPromise) return tesseractLoadingPromise;

  tesseractLoadingPromise = (async () => {
    logger.log('正在初始化 Tesseract OCR 引擎（加载本地中英文语言包，请稍候）...');
    const { createWorker } = await import('tesseract.js');
    const langDir = resolveTesseractLangDir();
    if (langDir) logger.log(`Tesseract 语言包目录: ${langDir}`);
    const worker = await createWorker('chi_sim+eng', 1, {
      ...(langDir ? { langPath: langDir, cachePath: langDir, gzip: false } : {}),
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') {
          logger.debug(`Tesseract 识别进度: ${Math.round(m.progress * 100)}%`);
        } else {
          logger.log(`Tesseract: ${m.status} ${Math.round((m.progress ?? 0) * 100)}%`);
        }
      },
    });
    await worker.setParameters({
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });
    tesseractWorker = worker;
    logger.log('Tesseract OCR 引擎就绪');
    return worker;
  })();

  return tesseractLoadingPromise;
}

const SKU_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  // SKU / 编号 / 款号 / 货号 / 条形码 前缀提取（捕获组1为内容）
  {
    name: 'prefix_keyword',
    regex: /(?:SKU|sku|商品编号|商品编码|商品ID|款号|货号|规格编号|物料编码|物料编号|条形码|条码|编号)[\s]*[:：]?[\s]*([A-Za-z0-9\-_/]{4,32})/gi,
  },
  // 69/978/977 开头的 13 位中国商品条码 / ISBN
  {
    name: 'ean13_isbn',
    regex: /(?<![A-Za-z0-9])(?:69\d{11}|978\d{10}|977\d{10})(?![A-Za-z0-9])/g,
  },
  // 通用 SKU（带字母的字母数字混合，避免误伤纯数字单号）
  {
    name: 'generic_alphanum',
    regex: /(?<![A-Za-z0-9])(?![A-Z]{2}\d{10,})(?=[A-Za-z0-9\-_/]*[A-Za-z])(?=[A-Za-z0-9\-_/]*\d)[A-Za-z0-9\-_/]{4,20}(?![A-Za-z0-9])/g,
  },
];

function extractSkuCandidates(text: string): string[] {
  const set = new Set<string>();
  const result: string[] = [];
  for (const p of SKU_PATTERNS) {
    const re = new RegExp(p.regex.source, p.regex.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const raw = m.length > 1 && m[1] ? m[1] : m[0];
      const cleaned = repairCodeOcr(raw.trim());
      if (cleaned.length < 4) continue;
      if (set.has(cleaned)) continue;
      // —— 后期过滤：排除明显不是 SKU 的候选
      // 日期格式 YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
      if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(cleaned)) continue;
      // 4~8 位纯数字（大概率是价格/数量/时间戳片段）
      if (/^\d{4,8}$/.test(cleaned)) continue;
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(cleaned)) continue;
      set.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function pickClosestSku(text: string, candidates: string[]): string | undefined {
  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];
  const labels = ['SKU', 'sku', '款号', '货号', '商品编号', '商品编码', '商品ID', '物料编码', '条形码', '条码', '规格编号', '编号'];
  let bestIdx = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const candPos = text.indexOf(candidates[i]);
    if (candPos === -1) continue;
    for (const label of labels) {
      const labelPos = text.lastIndexOf(label, candPos);
      if (labelPos !== -1) {
        const dist = candPos - labelPos;
        if (dist < bestDistance) {
          bestDistance = dist;
          bestIdx = i;
        }
      }
    }
  }
  return candidates[bestIdx];
}

function extractProductName(text: string, skuHint: string | undefined): string | undefined {
  // 1) 精确关键词前缀匹配：商品名称 / 品名 / 宝贝名称 / 宝贝标题 / 商品标题 / 商品： / 宝贝：
  const patterns: Array<{ name: string; regex: RegExp }> = [
    { name: 'kw', regex: /(?:商品名称|品名|宝贝名称|宝贝标题|商品标题)[\s]*[:：][\s]*([^\n]{3,200})/gi },
  ];
  const collected: string[] = [];
  for (const p of patterns) {
    const re = new RegExp(p.regex.source, p.regex.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) {
        const cleaned = m[1].trim().replace(/\s+/g, ' ').trim();
        if (cleaned.length >= 3 && cleaned.length <= 200) collected.push(cleaned);
      }
    }
  }
  if (collected.length > 0) {
    return collected.sort((a, b) => b.length - a.length)[0];
  }

  // 2) Fallback：在「SKU / 编号 / 款号 / 货号 / 规格」行的上方 1-8 行，找最有「商品标题特征」的一行：
  const lines = text.split(/\r?\n/);
  let anchorIdx = -1;
  if (skuHint) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(skuHint)) { anchorIdx = i; break; }
    }
  }
  if (anchorIdx === -1) {
    for (let i = 0; i < lines.length; i++) {
      if (/(^|[\s])(SKU|sku|编号|款号|货号|规格)[\s]*[:：]/.test(lines[i])) { anchorIdx = i; break; }
    }
  }
  if (anchorIdx !== -1) {
    const scored: Array<{ score: number; line: string }> = [];
    for (let i = anchorIdx - 1; i >= Math.max(0, anchorIdx - 8); i--) {
      let line = lines[i].trim();
      if (!line) continue;
      // 去掉行首的 emoji / 小图标字符
      line = line.replace(/^[^\u4e00-\u9fa5A-Za-z0-9【\[]+/, '').trim();
      if (line.length < 4 || line.length > 120) continue;
      const hanCount = (line.match(/[\u4e00-\u9fa5]/g) || []).length;
      if (hanCount < 3) continue;
      // —— 强排除：价格/金额/优惠
      if (/[¥￥]/.test(line) && !/[\u4e00-\u9fa5]{6,}/.test(line)) continue;
      if (/^[0-9¥￥\.\s,，元/\-:%（）()【】·]+$/.test(line)) continue;
      // —— 排除：订单页状态/时间/收货/备注 等功能行
      if (/^(已评价|售后期|售后完成|优惠|订单总价|实收|实付|价保信息|价保|发货时间|收货信息|下单时间|下单日期|订单备注|问题:|问题：|快递|物流|退货宝|物流动态|查看评价|物流助手|查看价保|说明书|小额打款|快捷复制|补发|退款组成|查看详情|开单|工单|订单号|运单号|快递公司|支持价保|保障中|价保信息支持)/.test(line)) continue;
      let score = hanCount * 1 + line.length * 0.2;
      if (/\.{3}|…|\.\.\./.test(line)) score += 8;  // "非无毒..." 这样的商品标题省略号特征
      if (/[A-Za-z]/.test(line)) score += 2;         // 含英文（品牌/型号）
      if (/[（(【\[]/.test(line)) score += 2;        // 括号说明
      if (/[:：]/.test(line)) score -= 5;            // 含冒号的一般是「标签：值」行，不是商品标题
      if (/实收|实付|优惠|价保|发货|退货/.test(line)) score -= 10;
      scored.push({ score, line });
    }
    if (scored.length > 0) {
      scored.sort((a, b) => b.score - a.score);
      return scored[0].line.replace(/\s+/g, ' ').trim();
    }
  }
  return undefined;
}

function filterTrackingCandidates(
  candidates: string[],
  text: string,
): string[] {
  // 先把文本里非运单号前缀后面紧跟的数字序列收集到黑名单
  const blacklist = new Set<string>();
  const prefixRe = /(?:SKU|sku|商品编号|商品ID|款号|货号|条形码|条码)\s*[:：]?\s*(\d{8,16})/g;
  let m: RegExpExecArray | null;
  while ((m = prefixRe.exec(text)) !== null) {
    blacklist.add(m[1]);
  }

  return candidates.filter((cand) => {
    const digitsOnly = /^\d+$/.test(cand);
    // 69/978/977 开头 13 位 → 商品条码/ISBN
    if (digitsOnly && cand.length === 13 && (cand.startsWith('69') || cand.startsWith('978') || cand.startsWith('977'))) {
      return false;
    }
    if (blacklist.has(cand)) {
      return false;
    }
    return true;
  });
}

@Injectable()
export class TicketsService implements OnModuleDestroy {
  private readonly logger = new Logger(TicketsService.name);

  async getOcrRules(): Promise<OcrRulesConfig> {
    const row = await this.prisma.setting.findUnique({
      where: { tenantId_key: { tenantId: currentTenantId(), key: OCR_RULES_SETTING_KEY } },
    });
    if (!row?.value) return defaultOcrConfig();
    const parsed = fromJsonString<OcrRulesConfig>(row.value, defaultOcrConfig());
    const isLegacyConfig = !(Number(parsed?.version) >= OCR_RULES_CONFIG_VERSION);
    try {
      const normalized = normalizeOcrConfig(parsed);
      // 旧版（v1）只包含 5 个电商/物流预置字段；读取时自动补齐新增的通用预置字段
      return isLegacyConfig ? upgradeOcrConfig(normalized) : normalized;
    } catch {
      return defaultOcrConfig();
    }
  }

  async saveOcrRules(body: unknown): Promise<OcrRulesConfig> {
    const config = normalizeOcrConfig(body);
    config.version = OCR_RULES_CONFIG_VERSION;
    // 保存前验证所有正则均可编译
    for (const rule of config.rules) {
      if (rule.mode === 'regex') compileOcrRule(rule);
    }
    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key: OCR_RULES_SETTING_KEY } },
      create: { key: OCR_RULES_SETTING_KEY, value: toJsonString(config), type: 'json' },
      update: { value: toJsonString(config), type: 'json' },
    });
    return config;
  }

  async resetOcrRules(): Promise<OcrRulesConfig> {
    await this.prisma.setting
      .deleteMany({ where: { key: OCR_RULES_SETTING_KEY } })
      .catch(() => undefined);
    return defaultOcrConfig();
  }

  private buildRuleFields(
    text: string,
    legacy: ReturnType<TicketsService['extractLegacyFields']>,
    config: OcrRulesConfig,
  ) {
    const fields: Array<{
      ruleId: string;
      name: string;
      mode: string;
      preset?: string;
      fieldKey?: string;
      value: string;
      candidates: string[];
    }> = [];
    const warnings: string[] = [];
    const enabledPresets = new Set<OcrPresetKey>();
    for (const rule of config.rules) {
      if (!rule.enabled) continue;
      if (rule.mode === 'preset' && rule.preset) {
        enabledPresets.add(rule.preset);
        const hit = legacy.candidatesByPreset[rule.preset] ?? { candidates: [] };
        fields.push({
          ruleId: rule.id,
          name: rule.name,
          mode: 'preset',
          preset: rule.preset,
          ...(rule.fieldKey ? { fieldKey: rule.fieldKey } : {}),
          value: hit.value ?? '',
          candidates: hit.candidates.slice(0, 10),
        });
        continue;
      }
      if (rule.mode === 'regex') {
        const candidates: string[] = [];
        let ruleError: string | undefined;
        for (const variant of ocrTextVariants(text)) {
          const matched = matchRegexRule(variant, rule);
          if (matched.error && !ruleError) ruleError = matched.error;
          for (const candidate of matched.candidates) {
            if (candidates.length >= 10) break;
            if (!candidates.includes(candidate)) candidates.push(candidate);
          }
          if (candidates.length >= 10) break;
        }
        if (ruleError) warnings.push(`OCR 规则「${rule.name}」无效：${ruleError}`);
        fields.push({
          ruleId: rule.id,
          name: rule.name,
          mode: 'regex',
          ...(rule.fieldKey ? { fieldKey: rule.fieldKey } : {}),
          value: candidates[0] ?? '',
          candidates,
        });
      }
    }
    // 只有启用的预置规则才返回顶层字段与候选，避免“设置里关了/没配却还自动回填”
    const legacyFiltered: Record<string, unknown> = {};
    for (const key of OCR_PRESET_KEYS) {
      if (enabledPresets.has(key)) {
        const value = legacy.candidatesByPreset[key]?.value;
        if (value) legacyFiltered[key] = value;
      }
    }
    const candidates: Record<string, string[]> = {};
    if (enabledPresets.has('orderNumber')) candidates.orderNumbers = legacy.candidates?.orderNumbers ?? [];
    if (enabledPresets.has('trackingNumber')) candidates.trackingNumbers = legacy.candidates?.trackingNumbers ?? [];
    if (enabledPresets.has('sku')) candidates.skuNumbers = legacy.candidates?.skuNumbers ?? [];
    if (enabledPresets.has('platform')) candidates.platforms = legacy.candidates?.platforms ?? [];
    return {
      fields,
      warnings,
      legacyFiltered: {
        ...legacyFiltered,
        rawText: legacy.rawText,
        candidates,
      },
    };
  }

  /** 合并原文与去除中文字间空格后的兜底提取结果：已有值优先，候选合并 */
  private mergeLegacyExtractions(
    list: Array<ReturnType<TicketsService['extractLegacyFields']>>,
  ) {
    const first = list[0];
    if (list.length <= 1) return first;
    const merged = { ...first };
    const candidatesByPreset = {} as Record<OcrPresetKey, { value?: string; candidates: string[] }>;
    for (const key of OCR_PRESET_KEYS) {
      let value: string | undefined;
      const candidates: string[] = [];
      for (const item of list) {
        const hit = item.candidatesByPreset[key];
        if (!hit) continue;
        if (!value && hit.value) value = hit.value;
        for (const candidate of hit.candidates) {
          if (!candidates.includes(candidate)) candidates.push(candidate);
        }
      }
      candidatesByPreset[key] = { value, candidates };
      (merged as unknown as Record<string, unknown>)[key] = value;
    }
    const mergeList = (pick: (item: typeof first) => string[] | undefined): string[] => {
      const out: string[] = [];
      for (const item of list) {
        for (const value of pick(item) ?? []) {
          if (!out.includes(value)) out.push(value);
        }
      }
      return out;
    };
    merged.candidates = {
      orderNumbers: mergeList((item) => item.candidates?.orderNumbers),
      trackingNumbers: mergeList((item) => item.candidates?.trackingNumbers),
      skuNumbers: mergeList((item) => item.candidates?.skuNumbers),
      platforms: mergeList((item) => item.candidates?.platforms),
    };
    merged.candidatesByPreset = candidatesByPreset;
    const warnings: string[] = [];
    for (const item of list) {
      for (const warning of item.warnings ?? []) {
        if (!warnings.includes(warning)) warnings.push(warning);
      }
    }
    merged.warnings = warnings;
    merged.needsReview = list.some((item) => item.needsReview);
    return merged;
  }

  async extractFromText(dto: ExtractTextDto) {
    const normalized = normalizeOcrText(dto.text ?? '');
    if (!normalized) {
      throw new BadRequestException('text 不能为空');
    }
    const config = await this.getOcrRules();
    // 先按管理员维护的错别字词库纠正，再做字段提取与规则匹配
    const text = applyOcrCorrections(normalized, config.corrections);
    const legacy = this.mergeLegacyExtractions(
      ocrTextVariants(text).map((variant) => this.extractLegacyFields(variant)),
    );
    const { fields, warnings: ruleWarnings, legacyFiltered } = this.buildRuleFields(text, legacy, config);
    return {
      ...legacyFiltered,
      text: text.slice(0, 20000),
      fields,
      rawText: text.slice(0, 500),
      needsReview: Boolean(legacy.needsReview) || ruleWarnings.length > 0,
      warnings: [...(legacy.warnings ?? []), ...ruleWarnings].slice(0, 20),
    };
  }

  private extractLegacyFields(text: string) {
    const labeledTrackingCandidates = extractLabeledIdentifiers(text, [
      '运单号', '运单编号', '物流单号', '物流编号', '快递单号', '快递编号', '快递号', '包裹单号', '邮政单号', '挂号单号', '发货单号', '配送单号', '派送单号', '物流单', '快递单',
    ]);
    const labeledOrderCandidates = extractLabeledIdentifiers(text, [
      '订单号', '订单编号', '订单编码', '订单ID', '订单号码', '交易单号', '交易编号', '交易流水号', '订单流水号', '商户订单号', '支付单号', '支付流水号', '流水号', '交易号',
    ]);
    const labeledTrackingSet = new Set(labeledTrackingCandidates.map((item) => item.toUpperCase()));
    const labeledOrderSet = new Set(labeledOrderCandidates.map((item) => item.toUpperCase()));
    // 手机号/身份证号不应当作运单号或订单号（带明确标签的除外）
    const trackingCandidates = filterTrackingCandidates(
      [...new Set([...labeledTrackingCandidates, ...extractAll(text, TRACKING_PATTERNS)])],
      text,
    ).filter((candidate) => labeledTrackingSet.has(candidate.toUpperCase()) || !isPhoneOrIdCardLike(candidate));
    const orderCandidates = [
      ...new Set([...labeledOrderCandidates, ...extractAll(text, ORDER_PATTERNS)]),
    ].filter((candidate) => labeledOrderSet.has(candidate.toUpperCase()) || !isPhoneOrIdCardLike(candidate));
    // 避免运单号候选重复出现在订单号候选中（因为订单号规则更宽泛）
    const trackingSet = new Set(trackingCandidates.map((s) => s.toUpperCase()));
    const orderFiltered = orderCandidates.filter(
      (c) => !trackingSet.has(c.toUpperCase()),
    );

    // 1) 订单号：在「订单状态/已评价/售后完成」之前，卡片顶部
    const orderNumber = labeledOrderCandidates.find((item) => orderFiltered.includes(item))
      || pickClosest(text, orderFiltered, ['订单号', '订单编号', '订单ID', '交易单号', '订单', '订单状态', '已评价', '售后完成', '售后期', '订单总价']);

    // 2) 快递公司+运单号：优先用「物流动态」上下文规则
    const expressAndTracking = extractExpressAndTracking(text);
    let trackingNumber = labeledTrackingCandidates.find((item) => trackingCandidates.includes(item))
      || expressAndTracking.trackingNumber;
    let expressCompany = expressAndTracking.expressCompany;

    // 如果物流动态规则没匹配到，回退到通用匹配
    if (!trackingNumber) {
      trackingNumber = pickClosest(text, trackingCandidates, ['运单号', '物流单号', '快递单号', '快递号', '物流', '物流动态', '发货']);
    }
    if (!expressCompany) {
      expressCompany = detectExpressCompany(text);
    }

    // 3) SKU：「编号/款号/货号」后面的数字
    const knownIdentifiers = new Set(
      [...orderFiltered, ...trackingCandidates].map(repairOcrIdentifier),
    );
    const skuCandidates = extractSkuCandidates(text).filter(
      (candidate) => !knownIdentifiers.has(repairOcrIdentifier(candidate)),
    );
    const sku = pickClosestSku(text, skuCandidates);

    // 4) 平台识别（订单号有字母前缀时直接推断，纯数字时加强上下文分析）
    let platform = detectPlatform(text, orderNumber);
    // 若未识别到平台且订单号为纯数字，尝试用更强的上下文规则
    if (!platform && orderNumber && /^\d+$/.test(orderNumber)) {
      // 天猫/淘宝/抖音/快手 的纯数字订单号通常伴随特定上下文
      if (/天猫|TMALL|品牌日|旗舰店|天猫超市/.test(text)) platform = 'tmall';
      else if (/淘宝|TAOBAO|淘金币|亲，/.test(text)) platform = 'tb';
      else if (/抖音|抖店|DY|抖音小店|巨量/.test(text)) platform = 'douyin';
      else if (/拼多多|PDD|多多|砍价|小额打款/.test(text)) platform = 'pdd';
      else if (/快手|KS|快手小店|老铁/.test(text)) platform = 'kuaishou';
      else if (/京东|JD|京东物流|京东自营|京喜/.test(text)) platform = 'jd';
    }

    const warnings: string[] = [];
    if (orderFiltered.length > 1 && !labeledOrderCandidates.length) {
      warnings.push('检测到多个订单号候选，请确认后再应用');
    }
    if (trackingCandidates.length > 1 && !labeledTrackingCandidates.length) {
      warnings.push('检测到多个运单号候选，请确认后再应用');
    }
    if (orderNumber && trackingNumber && orderNumber === trackingNumber) {
      warnings.push('订单号与运单号相同，可能存在识别混淆');
    }

    const generic = extractGenericPresets(text);
    const genericValues: Record<string, string | undefined> = {};
    for (const key of GENERIC_PRESET_KEYS) {
      genericValues[key] = generic[key].value;
    }
    const candidatesByPreset: Record<OcrPresetKey, { value?: string; candidates: string[] }> = {
      orderNumber: { value: orderNumber, candidates: orderFiltered },
      trackingNumber: { value: trackingNumber, candidates: trackingCandidates },
      expressCompany: { value: expressCompany, candidates: expressCompany ? [expressCompany] : [] },
      sku: { value: sku, candidates: skuCandidates },
      platform: { value: platform, candidates: platform ? [platform] : [] },
      ...generic,
    };
    return {
      orderNumber,
      trackingNumber,
      expressCompany,
      sku,
      platform,
      ...genericValues,
      rawText: text.slice(0, 500),
      needsReview: warnings.length > 0,
      warnings,
      candidates: {
        orderNumbers: orderFiltered,
        trackingNumbers: trackingCandidates,
        skuNumbers: skuCandidates,
        platforms: platform ? [platform] : [],
      },
      candidatesByPreset,
    };
  }

  async recognizeFromImage(
    file: Express.Multer.File | undefined,
  ) {
    if (!file) {
      throw new BadRequestException('未提供图片');
    }
    const fileName = file.originalname || '';
    this.logger.debug(
      `识别图片: name=${fileName} size=${file.size} mimetype=${file.mimetype}`,
    );

    // 从文件名里尝试提取（常见于系统命名的截图："JD2025080123456789_20250801.png" 等）
    const fromFilename = await this.extractFromText({ text: fileName });

    // 1. 如果配置了外部 OCR（baidu 等），优先使用
    const provider = process.env.OCR_PROVIDER;
    let ocrText: string | undefined;

    if (provider && provider !== 'tesseract' && process.env.OCR_API_KEY) {
      try {
        ocrText = await this.callExternalOcr(file, provider);
        this.logger.debug(`外部OCR返回文本长度: ${ocrText?.length ?? 0}`);
      } catch (e) {
        this.logger.warn(`外部OCR调用失败（provider=${provider}）: ${e}`);
      }
    }

    // 2. 没有外部OCR或外部失败，使用内置 Tesseract.js
    if (!ocrText) {
      try {
        ocrText = await this.runTesseractOcr(file);
        this.logger.debug(`Tesseract OCR返回文本长度: ${ocrText?.length ?? 0}`);
      } catch (e) {
        this.logger.warn(`Tesseract OCR失败: ${e}`);
      }
    }

    if (ocrText && ocrText.trim()) {
      const fromOcr = await this.extractFromText({ text: ocrText });
      const warnings = [...(fromOcr.warnings ?? [])];
      const matchedAnyField = (fromOcr.fields ?? []).some((field) => field.value);
      if (!matchedAnyField) {
        warnings.push('OCR 已返回文字，但当前规则未匹配到字段，可查看识别全文或在「系统设置 → OCR 识别」中调整规则');
      }
      const fromOcrValues = fromOcr as Record<string, unknown>;
      const fromFilenameValues = fromFilename as Record<string, unknown>;
      const presetValues: Record<string, unknown> = {};
      for (const key of OCR_PRESET_KEYS) {
        presetValues[key] = fromOcrValues[key] || fromFilenameValues[key] || undefined;
      }
      return {
        ...presetValues,
        text: fromOcr.text || ocrText.slice(0, 20000),
        fields: fromOcr.fields,
        rawText: fromOcr.rawText || (fromOcr.text || ocrText).slice(0, 500),
        // 通用 OCR 有文字即视为成功；多条候选/规则异常时才需要人工复核
        needsReview: warnings.length > 0,
        warnings,
        candidates: {
          ...fromOcr.candidates,
          orderNumbers: [
            ...new Set([
              ...(fromFilename.candidates?.orderNumbers ?? []),
              ...(fromOcr.candidates?.orderNumbers ?? []),
            ]),
          ],
          trackingNumbers: [
            ...new Set([
              ...(fromFilename.candidates?.trackingNumbers ?? []),
              ...(fromOcr.candidates?.trackingNumbers ?? []),
            ]),
          ],
          skuNumbers: [
            ...new Set([
              ...(fromFilename.candidates?.skuNumbers ?? []),
              ...(fromOcr.candidates?.skuNumbers ?? []),
            ]),
          ],
          platforms: [
            ...new Set([
              ...(fromFilename.candidates?.platforms ?? []),
              ...(fromOcr.candidates?.platforms ?? []),
            ]),
          ],
        },
      };
    }

    // OCR 都失败了，返回从文件名提取的结果，并标记待确认
    const fromFilenameValues = fromFilename as Record<string, unknown>;
    const filenamePresets: Record<string, unknown> = {};
    for (const key of OCR_PRESET_KEYS) {
      filenamePresets[key] = fromFilenameValues[key] || undefined;
    }
    return {
      ...filenamePresets,
      text: '',
      fields: fromFilename.fields ?? [],
      rawText: 'OCR_PENDING',
      needsReview: true,
      warnings: ['OCR 服务未返回可用文字，请改用文本提取或重新上传更清晰的图片'],
      candidates: fromFilename.candidates,
    };
  }

  private async runTesseractOcr(file: Express.Multer.File): Promise<string> {
    const task = tesseractQueue.then(async () => {
      if (tesseractIdleTimer) {
        clearTimeout(tesseractIdleTimer);
        tesseractIdleTimer = null;
      }
      const worker = await getTesseractWorker(this.logger);
      try {
        const { data } = await worker.recognize(file.buffer);
        return (data?.text ?? '').trim();
      } finally {
        scheduleTesseractRelease(this.logger);
      }
    });
    tesseractQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  private async callExternalOcr(
    file: Express.Multer.File,
    provider: string,
  ): Promise<string> {
    if (provider === 'baidu') {
      const apiKey = process.env.OCR_API_KEY;
      const secretKey = process.env.OCR_SECRET_KEY;
      if (!apiKey || !secretKey) throw new Error('缺少 OCR_API_KEY / OCR_SECRET_KEY');
      const tokenUrl = `https://aip.baidubce.com/oauth/2.0/token?grant_type=client_credentials&client_id=${apiKey}&client_secret=${secretKey}`;
      const tokenResp = await fetch(tokenUrl, { method: 'POST' });
      const tokenJson = (await tokenResp.json()) as any;
      const accessToken = tokenJson.access_token;
      if (!accessToken) throw new Error('百度OCR获取token失败: ' + JSON.stringify(tokenJson));
      const imageBase64 = file.buffer.toString('base64');
      const ocrUrl = `https://aip.baidubce.com/rest/2.0/ocr/v1/general_basic?access_token=${accessToken}`;
      const body = new URLSearchParams({ image: imageBase64 });
      const resp = await fetch(ocrUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const json = (await resp.json()) as any;
      const words: string[] = (json.words_result ?? []).map((w: any) => w.words ?? '');
      return words.join('\n');
    }
    throw new Error(`不支持的 OCR_PROVIDER: ${provider}`);
  }

  async onModuleDestroy() {
    if (tesseractIdleTimer) {
      clearTimeout(tesseractIdleTimer);
      tesseractIdleTimer = null;
    }
    if (tesseractWorker) {
      try {
        await tesseractWorker.terminate();
        this.logger.log('Tesseract worker 已关闭');
      } catch {
        // ignore
      }
      tesseractWorker = null;
      tesseractLoadingPromise = null;
    }
  }

  constructor(private readonly prisma: PrismaService) {}
    }
