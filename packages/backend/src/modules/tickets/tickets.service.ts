import { BadRequestException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ExtractTextDto } from './dto';
/** 快递公司映射：关键词 -> 枚举 value */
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
/**
 * 平台识别规则：关键词 + 订单号前缀 + 平台特征词三重匹配
 *  value 对应 Ticket.platform 枚举：jd/douyin/pdd/tb/tmall/wechat/meituan/eleme/kuaishou
 */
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

/** 从文本识别订单来源平台 */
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

  // 阈值：至少需要有较强的证据才能返回平台
  // 如果没有订单号前缀匹配，需要至少 8 分（关键词+特征词组合）
  if (!best) return undefined;
  const hasPrefixMatch = orderNumber && PLATFORM_KEYWORDS.some(
    (p) => p.prefix && p.prefix.test(orderNumber) && p.value === best!.value
  );
  if (!hasPrefixMatch && best.score < 8) return undefined;
  return best.value;
}



/**
 * 运单号 (trackingNumber) 规则：
 *  - 顺丰：SF 开头 + 12 位数字 / 12-15 位数字
 *  - EMS：EE/EQ/EA 等开头 + 9 位数字 + CN / 纯 13 位数字
 *  - 京东：JD 开头 + 10~13 位数字 / 纯 10~13 位数字
 *  - 圆通/中通/韵达/申通/极兔等：纯 12~15 位数字（较长）
 * 订单号 (orderNumber) 规则：
 *  - 常见格式：字母前缀 + 数字（JD/DD/TB/PDD + 8~20 位）
 *  - 纯数字 8~20 位
 * 为了降低误匹配，优先匹配含字母前缀的组合，纯数字用长度+上下文区分
 */
const TRACKING_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'sf', regex: /SF[0-9]{10,15}/gi },
  { name: 'ems', regex: /[A-Z]{2}[0-9]{9}[A-Z]{0,2}/gi },
  { name: 'jd', regex: /JD[0-9]{10,15}/gi },
  { name: 'yt', regex: /YT[0-9]{10,15}/gi },
  { name: 'zt', regex: /ZT[0-9]{10,15}/gi },
  { name: 'yd', regex: /YD[0-9]{10,15}/gi },
  { name: 'st', regex: /ST[0-9]{10,15}/gi },
  { name: 'jt', regex: /JT[0-9]{10,15}/gi },
  { name: 'db', regex: /DB[0-9]{10,15}/gi },
  // 通用纯数字：长度 12~18 的连续数字串。注意不要误伤日期/电话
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

/** 从文本中按正则提取所有命中，去重并保持顺序 */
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

/** 从文本中推断快递公司 */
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

/**
 * 用户指定规则：从「物流动态」等标签后面提取快递公司+运单号
 * 格式：快递公司名 + 逗号/空格 + 运单号
 * 例："物流动态：中通快递，79016024452128"
 *   → expressCompany = 'zt', trackingNumber = '79016024452128'
 */
function extractExpressAndTracking(text: string): { expressCompany?: string; trackingNumber?: string } {
  const labels = ['物流动态', '物流信息', '物流状态', '物流：', '物流:', '运单', '快递', '物流单号'];

  for (const label of labels) {
    const idx = text.indexOf(label);
    if (idx === -1) continue;

    // 取标签后面的文本（最多 300 字符）
    const afterText = text.slice(idx + label.length, idx + label.length + 300);

    // 尝试匹配：快递公司关键词 + 可选标点 + 数字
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

/**
 * 按上下文关键字为候选排序：
 * 文本中靠近 "订单号" / "运单号" 字样的候选优先
 */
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

// ===== Tesseract.js 内置 OCR =====
// 使用单例 worker，避免每次请求都重新初始化
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tesseractWorker: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tesseractLoadingPromise: Promise<any> | null = null;

async function getTesseractWorker(logger: Logger) {
  if (tesseractWorker) return tesseractWorker;
  if (tesseractLoadingPromise) return tesseractLoadingPromise;

  tesseractLoadingPromise = (async () => {
    logger.log('正在初始化 Tesseract OCR 引擎（首次使用需下载中文语言包，请稍候）...');
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('chi_sim+eng', 1, {
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') {
          logger.debug(`Tesseract 识别进度: ${Math.round(m.progress * 100)}%`);
        } else {
          logger.log(`Tesseract: ${m.status} ${Math.round((m.progress ?? 0) * 100)}%`);
        }
      },
    });
    tesseractWorker = worker;
    logger.log('Tesseract OCR 引擎就绪');
    return worker;
  })();

  return tesseractLoadingPromise;
}


/**
 * SKU / 款号 / 货号 / 商品条码 识别规则：
 *  - 前缀匹配（优先级最高）：SKU / 款号 / 货号 / 商品编号 / 商品ID / 条形码 / 条码 / 编号（天猫截图里的「编号」）
 *  - 69 开头的 13 位商品条码 EAN13（排除在运单号里，这里在 SKU 里专门提取）
 *  - 978/977 开头的 13 位 ISBN（也视为商品编码）
 *  - 4-20 位字母数字 + -/_/ 混合（服装款号、内部SKU编码）
 */
const SKU_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  // SKU / 编号 / 款号 / 货号 / 条形码 前缀提取（捕获组1为内容）
  {
    name: 'prefix_keyword',
    regex: /(?:SKU|sku|商品编号|商品ID|款号|货号|条形码|条码|规格编号|编号)[\s]*[:：]?[\s]*([A-Za-z0-9\-_/]{4,32})/gi,
  },
  // 69/978/977 开头的 13 位中国商品条码 / ISBN
  {
    name: 'ean13_isbn',
    regex: /(?<![A-Za-z0-9])(?:69\d{11}|978\d{10}|977\d{10})(?![A-Za-z0-9])/g,
  },
  // 通用 SKU（带字母的字母数字混合，避免误伤纯数字单号）
  {
    name: 'generic_alphanum',
    regex: /(?<![A-Za-z0-9])(?![A-Z]{2}\d{10,})(?=.*[A-Za-z\-_/])(?=.*\d)[A-Za-z0-9\-_/]{4,20}(?![A-Za-z0-9])/g,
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
      const cleaned = raw.trim();
      if (cleaned.length < 4) continue;
      if (set.has(cleaned)) continue;
      // —— 后期过滤：排除明显不是 SKU 的候选
      // 日期格式 YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
      if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(cleaned)) continue;
      // 4~8 位纯数字（大概率是价格/数量/时间戳片段）
      if (/^\d{4,8}$/.test(cleaned)) continue;
      // 时间格式：HH:MM 或 HH:MM:SS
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
  const labels = ['SKU', 'sku', '款号', '货号', '商品编号', '商品ID', '条形码', '条码', '规格编号', '编号'];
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

/**
 * 商品名称识别：
 *  - 前缀匹配：商品名称 / 品名 / 宝贝 / 宝贝标题 / 商品标题 / 商品：/ 宝贝：
 *  - Fallback：在「SKU/编号/款号/货号」行上方附近找一条长中文描述（3+汉字，非纯价格/时间/状态）
 */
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
  //    特征：汉字占比高 (>=3)、长度 4~120、不是价格/状态/时间/物流/收货行、不含 ¥/￥/元/优惠/实付 字样强烈干扰。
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
      // 打分：汉字多、含有商品关键词（杀虫剂/药/喷雾/家用 等泛词不硬写，用含 「/」分隔号、不含标点冒号结尾的更像标题）加分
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



/**
 * 运单号候选后处理：过滤掉明显不是运单号的纯数字串
 *   - 69 开头的 13 位纯数字 = 商品条码 EAN13，不是运单号
 *   - SKU: / 编号: / 款号: / 货号: / 条形码: / 条码: 前缀后跟的数字串 = 商品编号，不是运单号
 *   - 978/977 开头的 13 位 = ISBN 图书条码
 */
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
    // 黑名单命中：紧挨 SKU/款号/货号等前缀
    if (blacklist.has(cand)) {
      return false;
    }
    return true;
  });
}


export class TicketsService implements OnModuleDestroy {
  private readonly logger = new Logger(TicketsService.name);

  /** 从纯文本中提取订单号 / 运单号 / 快递公司 */
  extractFromText(dto: ExtractTextDto) {
    const text = (dto.text ?? '').trim();
    if (!text) {
      throw new BadRequestException('text 不能为空');
    }

    const trackingCandidates = filterTrackingCandidates(
      extractAll(text, TRACKING_PATTERNS),
      text,
    );
    const orderCandidates = extractAll(text, ORDER_PATTERNS);
    // 避免运单号候选重复出现在订单号候选中（因为订单号规则更宽泛）
    const trackingSet = new Set(trackingCandidates.map((s) => s.toUpperCase()));
    const orderFiltered = orderCandidates.filter(
      (c) => !trackingSet.has(c.toUpperCase()),
    );

    // 1) 订单号：在「订单状态/已评价/售后完成」之前，卡片顶部
    const orderNumber = pickClosest(text, orderFiltered, ['订单号', '订单编号', '订单ID', '订单', '订单状态', '已评价', '售后完成', '售后期', '订单总价']);

    // 2) 快递公司+运单号：优先用「物流动态」上下文规则
    const expressAndTracking = extractExpressAndTracking(text);
    let trackingNumber = expressAndTracking.trackingNumber;
    let expressCompany = expressAndTracking.expressCompany;

    // 如果物流动态规则没匹配到，回退到通用匹配
    if (!trackingNumber) {
      trackingNumber = pickClosest(text, trackingCandidates, ['运单号', '物流单号', '快递单号', '快递号', '物流', '物流动态', '发货']);
    }
    if (!expressCompany) {
      expressCompany = detectExpressCompany(text);
    }

    // 3) SKU：「编号/款号/货号」后面的数字
    const skuCandidates = extractSkuCandidates(text);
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

    return {
      orderNumber,
      trackingNumber,
      expressCompany,
      sku,
      platform,
      rawText: text.slice(0, 500),
      candidates: {
        orderNumbers: orderFiltered,
        trackingNumbers: trackingCandidates,
        skuNumbers: skuCandidates,
        platforms: platform ? [platform] : [],
      },
    };
  }

  /**
   * 基于图片的 OCR 识别。
   * 识别策略（按优先级）：
   *   1. 若配置了 OCR_PROVIDER（baidu / tencent 等）+ 对应密钥 → 调用外部 OCR
   *   2. 否则（默认）→ 使用内置 Tesseract.js 进行本地 OCR
   *   3. 都失败 → 从文件名提取线索，标记 OCR_PENDING
   * 图片仅在内存中处理，识别后不保存。
   */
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
    const fromFilename = this.extractFromText({ text: fileName });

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
      const fromOcr = this.extractFromText({ text: ocrText });
      return {
        orderNumber: fromOcr.orderNumber || fromFilename.orderNumber,
        trackingNumber: fromOcr.trackingNumber || fromFilename.trackingNumber,
        expressCompany: fromOcr.expressCompany || fromFilename.expressCompany,
        sku: fromOcr.sku || fromFilename.sku,
        platform: fromOcr.platform || fromFilename.platform,
        rawText: ocrText.slice(0, 500),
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
    return {
      orderNumber: fromFilename.orderNumber,
      trackingNumber: fromFilename.trackingNumber,
      expressCompany: fromFilename.expressCompany,
      sku: fromFilename.sku,
      platform: fromFilename.platform,
      rawText: 'OCR_PENDING',
      candidates: fromFilename.candidates,
    };
  }

  /** 使用内置 Tesseract.js 进行 OCR 识别 */
  private async runTesseractOcr(file: Express.Multer.File): Promise<string> {
    const worker = await getTesseractWorker(this.logger);
    const { data } = await worker.recognize(file.buffer);
    return (data?.text ?? '').trim();
  }

  /**
   * 调用外部 OCR。需要配置 env：
   *   OCR_PROVIDER=baidu
   *   OCR_API_KEY=your_baidu_api_key
   *   OCR_SECRET_KEY=your_baidu_secret_key
   */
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

  /** 模块销毁时清理 Tesseract worker */
  async onModuleDestroy() {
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
}
