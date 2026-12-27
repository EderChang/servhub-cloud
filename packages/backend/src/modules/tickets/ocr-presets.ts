import type { OcrPresetKey } from './ocr-rules';

/** 通用预置字段提取结果（不含原电商/物流 5 个字段，它们沿用既有提取逻辑） */
export type GenericPresetKey = Exclude<
  OcrPresetKey,
  'orderNumber' | 'trackingNumber' | 'expressCompany' | 'sku' | 'platform'
>;

export interface PresetExtraction {
  value?: string;
  candidates: string[];
}

export const GENERIC_PRESET_KEYS: GenericPresetKey[] = [
  'name',
  'phone',
  'email',
  'company',
  'address',
  'idCard',
  'date',
  'amount',
  'number',
  'url',
  'productName',
];

const MAX_CANDIDATES = 10;

function clean(value: string): string {
  return String(value ?? '').replace(/[\u00a0\s]+/g, ' ').trim();
}

function pushUnique(list: string[], value: string | undefined, max = MAX_CANDIDATES): void {
  const cleaned = clean(value ?? '')
    .replace(/^[：:，,。;；、\-]+/, '')
    .replace(/[，,。;；、]+$/, '');
  if (!cleaned || cleaned.length > 200) return;
  if (list.some((item) => item.toLowerCase() === cleaned.toLowerCase())) return;
  if (list.length >= max) return;
  list.push(cleaned);
}

function escapeLabel(label: string): string {
  return label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 按「长标签优先」构造标签正则片段，避免「地址」抢先匹配「公司地址」 */
function labelsAlternation(labels: string[]): string {
  return [...labels]
    .sort((a, b) => b.length - a.length)
    .map(escapeLabel)
    .join('|');
}

interface LabeledOptions {
  /** 允许标签与值之间没有冒号或空白（用于容忍 OCR 丢标点、空隙） */
  optionalSep?: boolean;
  /** 允许标签后带单位括号，如「金额（元）：」 */
  allowUnit?: boolean;
}

/** 提取「标签：值」「标签: 值」「标签 值」「标签（可选空隙）值」中的值（单行） */
function labeledValues(
  text: string,
  labels: string[],
  valuePattern: string,
  options: LabeledOptions = {},
): string[] {
  const results: string[] = [];
  if (!labels.length) return results;
  const separator = options.optionalSep
    ? '(?:\\s*[:：;；|｜—–]?\\s*)'
    : '(?:\\s*[:：;；]\\s*|[\\s|｜—–-]+)';
  const unit = options.allowUnit
    ? '(?:\\s*[（(]\\s*(?:元|万元|人民币|RMB|CNY)?\\s*[）)])?'
    : '';
  const re = new RegExp(
    `(?<![\\u4e00-\\u9fa5A-Za-z0-9])(?:${labelsAlternation(labels)})${unit}${separator}(${valuePattern})`,
    'gi',
  );
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = re.exec(text)) !== null && guard < 60) {
    guard += 1;
    pushUnique(results, match[1]);
    if (match[0] === '') re.lastIndex += 1;
  }
  return results;
}

function trimAtStopwords(value: string, stopwords: string[]): string {
  if (!stopwords.length) return clean(value);
  // 仅在停顿词作为独立词出现（前面是空白或标点，后面是冒号、空白或结尾）时截断，避免误伤普通文字
  const re = new RegExp(
    `(?:\\s+|[,，;；、])\\s*(?:${labelsAlternation(stopwords)})(?:\\s*[:：].*|\\s+.*|$)`,
  );
  return clean(value.replace(re, ''));
}

function pickFirst(list: string[]): PresetExtraction {
  return { value: list[0], candidates: list.slice(0, MAX_CANDIDATES) };
}

const NAME_LABELS = [
  '联系人姓名',
  '客户姓名',
  '收件人姓名',
  '寄件人姓名',
  '申请人姓名',
  '经办人姓名',
  '员工姓名',
  '成员姓名',
  '甲方联系人',
  '乙方联系人',
  '项目联系人',
  '客户联系人',
  '法定代表人',
  '紧急联系人',
  '联系人',
  '收件人',
  '寄件人',
  '申请人',
  '报修人',
  '投诉人',
  '经办人',
  '负责人',
  '对接人',
  '提交人',
  '发起人',
  '创建人',
  '处理人',
  '跟进人',
  '收货人',
  '买家',
  '卖家',
  '会员',
  '成员',
  '员工',
  '业主',
  '客户',
  '姓名',
];
const NAME_VALUE_PATTERN = '[\\u4e00-\\u9fa5·•A-Za-z][\\u4e00-\\u9fa5·•A-Za-z. ]{1,19}';
const NAME_STOPWORDS = [
  '信息',
  '名称',
  '姓名',
  '电话',
  '手机',
  '邮箱',
  '地址',
  '公司',
  '单位',
  '工单',
  '服务',
  '项目',
  '问题',
  '备注',
  '投诉',
  '咨询',
  '报修',
  '部门',
  '职务',
  '时间',
  '日期',
  '编号',
  '订单',
  '金额',
  '联系',
  '处理',
  '记录',
  '详情',
  '列表',
  '状态',
  '来源',
  '类型',
  '分类',
  '说明',
  '描述',
  '待定',
  '暂无',
];
const NAME_PLACEHOLDERS = new Set([
  '暂无', '无', '未知', '待定', '未填写', '待补充', '待分配', '管理员', '系统', '系统管理员', '用户', '客户', '联系人', '姓名', '名称', '员工', '成员', '负责人',
]);

function extractName(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, NAME_LABELS, NAME_VALUE_PATTERN, { optionalSep: true })) {
    const trimmed = trimAtStopwords(raw, NAME_STOPWORDS);
    if (trimmed.length < 2 || trimmed.length > 20) continue;
    if (/\d/.test(trimmed)) continue;
    if (NAME_PLACEHOLDERS.has(trimmed)) continue;
    if (NAME_STOPWORDS.some((word) => trimmed.includes(word))) continue;
    pushUnique(candidates, trimmed);
  }
  const honorificText = text.replace(/尊敬的|亲爱的|您好[，,\s]*/g, '');
  const honorific = /([\u4e00-\u9fa5]{1,4})(?:先生|女士|小姐)/g;
  let match: RegExpExecArray | null;
  while ((match = honorific.exec(honorificText)) !== null) {
    const candidate = match[1];
    if (/[尊亲您好]/.test(candidate)) continue;
    pushUnique(candidates, candidate);
  }
  // 无标签场景（如截图中的标签列丢失）：找独立成行的 2~5 字中文姓名，且附近有手机号/邮箱等联系方式
  if (candidates.length === 0) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const NAME_LINE_EXCLUDE = /(?:项目|平台|服务|系统|公司|单位|有限|科技|中心|软件|方案|产品|工程|建设|合同|工单|订单|编号|信息|详情|列表|省|市|区|县|路|街|号|大厦|广场|小区|楼|室)/;
    const isContactLine = (line: string): boolean =>
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(line)
      || /1[3-9](?:[-\s]*\d){9}/.test(line)
      || /^0\d{2,3}-?\d{7,8}$/.test(line)
      || /(?:电话|手机|邮箱|微信号)/.test(line);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!/^[\u4e00-\u9fa5·•]{2,5}$/.test(line)) continue;
      if (NAME_PLACEHOLDERS.has(line)) continue;
      if (NAME_STOPWORDS.some((word) => line.includes(word))) continue;
      if (NAME_LINE_EXCLUDE.test(line)) continue;
      const nearby = lines.slice(Math.max(0, i - 3), i + 4).some(isContactLine);
      if (nearby) {
        pushUnique(candidates, line);
        break;
      }
    }
    // 同行「姓名 手机号」场景
    if (candidates.length === 0) {
      const inline = text.match(/(?:^|\n)([\u4e00-\u9fa5·•]{2,5})[ \t,，:：]+[^\n]*1[3-9](?:[-\s]*\d){9}/);
      if (inline) {
        const candidate = inline[1];
        if (!NAME_PLACEHOLDERS.has(candidate) && !NAME_STOPWORDS.some((word) => candidate.includes(word)) && !NAME_LINE_EXCLUDE.test(candidate)) {
          pushUnique(candidates, candidate);
        }
      }
    }
  }
  return pickFirst(candidates);
}

const PHONE_LABELS = [
  '手机号码',
  '联系电话',
  '联系方式',
  '客服电话',
  '服务热线',
  '热线电话',
  '咨询电话',
  '预约电话',
  '电话号码',
  '移动电话',
  '座机号码',
  '手机号',
  '电话',
  '手机',
  '座机',
  '固话',
  '热线',
  'Tel',
  'TEL',
  'Phone',
];
const PHONE_VALUE_PATTERN = '(?:\\+?86[\\s\\-]*)?[0-9OoIl|(（][0-9OoIl|()（）\\-\\s]{5,26}[0-9OoIl|]';

function normalizePhone(raw: string): string | undefined {
  // 数字段常见 OCR 误读修复（O/o→0、I/l/|→1）
  const value = clean(raw).replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  if (!value) return undefined;
  // 允许 OCR 在每位数字之间插空格 / 横线（如 138 0013 8000、1 3 8 …）
  const spacedMobile = value.match(/(?<!\d)(?:\+?86[-\s]*)?(1[3-9](?:[-\s]*\d){9})(?!\d)/);
  if (spacedMobile) {
    const compactMobile = spacedMobile[1].replace(/\D/g, '');
    if (/^1[3-9]\d{9}$/.test(compactMobile)) return compactMobile;
  }
  const compact = value.replace(/^\+?86/, '').replace(/\D/g, '');
  if (/^1[3-9]\d{9}$/.test(compact)) return compact;
  if (/^(?:400|800)\d{7}$/.test(compact)) return compact;
  if (/^0\d{9,11}$/.test(compact)) {
    const areaLen = /^0(?:10|2\d)/.test(compact) ? 3 : 4;
    const area = compact.slice(0, areaLen);
    const rest = compact.slice(areaLen);
    if (rest.length === 7 || rest.length === 8) return `${area}-${rest}`;
  }
  if (/^\d{7,8}$/.test(compact)) return compact;
  return undefined;
}

function extractPhone(text: string): PresetExtraction {
  const normalizedList: string[] = [];
  const labeledRaw = labeledValues(text, PHONE_LABELS, PHONE_VALUE_PATTERN, { optionalSep: true });
  for (const raw of labeledRaw) {
    const normalized = normalizePhone(raw);
    pushUnique(normalizedList, normalized ?? raw);
  }
  const mobileRe = /(?<![0-9A-Za-z])(?:\+?86[-\s]*)?(1[3-9](?:[-\s]*[0-9OoIl|]){9})(?![0-9A-Za-z])/g;
  let match: RegExpExecArray | null;
  while ((match = mobileRe.exec(text)) !== null) {
    const normalized = normalizePhone(match[1]);
    if (normalized) pushUnique(normalizedList, normalized);
  }
  const serviceRe = /(?<![0-9A-Za-z])((?:400|800)[-\s]*[0-9OoIl|]{3}[-\s]*[0-9OoIl|]{4})(?![0-9A-Za-z])/g;
  while ((match = serviceRe.exec(text)) !== null) {
    const normalized = normalizePhone(match[1]);
    if (normalized) pushUnique(normalizedList, normalized);
  }
  const landlineRe = /(?<![0-9A-Za-z])(0[0-9OoIl|]{2,3})[-\s]*([0-9OoIl|]{7,8})(?![0-9A-Za-z])/g;
  while ((match = landlineRe.exec(text)) !== null) {
    const normalized = normalizePhone(`${match[1]}${match[2]}`);
    if (normalized) pushUnique(normalizedList, normalized);
  }
  // 手机号优先于座机/服务热线，避免同屏出现多个号码时取到座机
  const rank = (item: string): number => {
    if (/^1[3-9]\d{9}$/.test(item)) return 0;
    if (/^(?:400|800)/.test(item)) return 1;
    return 2;
  };
  const candidates = [...normalizedList].sort((a, b) => rank(a) - rank(b));
  return { value: candidates[0], candidates: candidates.slice(0, MAX_CANDIDATES) };
}

const EMAIL_LABELS = [
  '电子邮箱',
  '邮箱地址',
  '电子邮件',
  '邮箱',
  'E-mail',
  'E-Mail',
  'Email',
  'email',
  '邮件',
];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

function extractEmail(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, EMAIL_LABELS, '[^\\s，,。;；:：]{3,}@[^\\s，,。;；]{2,}', { optionalSep: true })) {
    const compact = raw.replace(/\s+/g, '');
    const found = compact.match(EMAIL_RE) ?? [];
    for (const item of found) pushUnique(candidates, item.toLowerCase());
  }
  const matches = text.replace(/\s*@\s*/g, '@').match(EMAIL_RE) ?? [];
  for (const item of matches) pushUnique(candidates, item.toLowerCase());
  return pickFirst(candidates);
}

const COMPANY_LABELS = [
  '公司名称',
  '单位名称',
  '公司全称',
  '客户单位',
  '企业名称',
  '工作单位',
  '机构名称',
  '甲方单位',
  '乙方单位',
  '建设单位',
  '承建单位',
  '项目单位',
  '发票抬头',
  '客户名称',
  '供应商',
  '服务商',
  '合作方',
  '委托方',
  '受托方',
  '收款方',
  '付款方',
  '甲方',
  '乙方',
  '抬头',
  '户名',
  '公司',
  '单位',
  '企业',
  '机构',
];
const COMPANY_VALUE_PATTERN = '[^\\n，,。;；:：]{2,60}';
const COMPANY_STOPWORDS = [
  '地址',
  '电话',
  '手机',
  '邮箱',
  '联系人',
  '联系电话',
  '统一社会信用代码',
  '纳税人识别号',
  '开户行',
  '账号',
  '日期',
  '金额',
  '备注',
  '说明',
];
const COMPANY_SUFFIX_RE =
  /[\u4e00-\u9fa5A-Za-z0-9（）()·&]{2,24}(?:股份有限公司|有限责任公司|集团有限公司|有限公司|集团|分公司|子公司|工作室|事务所|研究院|设计院|合作社|协会|学会|委员会|学校|大学|医院|银行|支行|分行|营业部|经营部|商行|商店|门市部|酒店|宾馆|农场)/g;
const COMPANY_PLACEHOLDERS = new Set([
  '公司', '单位', '企业', '机构', '名称', '贵司', '我司', '对方', '客户', '暂无', '无', '未知', '待定', '未填写',
  '地址', '电话', '手机', '邮箱', '联系人', '姓名', '编号', '日期', '金额', '备注', '说明', '状态', '类型', '来源', '开户行', '账号',
]);
const COMPANY_STOP_PREFIX = /^(?:地址|电话|手机|邮箱|联系人|开户行|账号|税号|统一社会信用代码|名称|信息|说明|备注)/;
const COMPANY_TRAIL_RE = /(?:地址|电话|手机|邮箱|联系人|统一社会信用代码|纳税人识别号|开户行|账号|日期|金额|备注|说明).*$/;

function extractCompany(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, COMPANY_LABELS, COMPANY_VALUE_PATTERN, { optionalSep: true })) {
    const trimmed = trimAtStopwords(raw, COMPANY_STOPWORDS).replace(COMPANY_TRAIL_RE, '').trim();
    if (trimmed.length < 2 || trimmed.length > 60) continue;
    if (COMPANY_PLACEHOLDERS.has(trimmed) || COMPANY_STOP_PREFIX.test(trimmed)) continue;
    pushUnique(candidates, trimmed);
  }
  const fallback = text.match(COMPANY_SUFFIX_RE) ?? [];
  for (const item of fallback) pushUnique(candidates, item);
  return pickFirst(candidates);
}

const ADDRESS_LABELS = [
  '收货地址',
  '联系地址',
  '通讯地址',
  '详细地址',
  '居住地址',
  '邮寄地址',
  '公司地址',
  '办公地址',
  '注册地址',
  '发货地址',
  '收件地址',
  '项目地址',
  '安装地址',
  '服务地址',
  '单位地址',
  '开票地址',
  '家庭住址',
  '户口地址',
  '户籍地址',
  '住址',
  '地址',
  '所在地',
];
const ADDRESS_STOPWORDS = [
  '电话',
  '手机',
  '联系人',
  '收件人',
  '邮箱',
  '电子邮箱',
  '备注',
  '说明',
  '描述',
  '日期',
  '时间',
  '身份证号',
  '身份证',
  '邮编',
  '邮政编码',
  '公司名称',
  '单位名称',
  '项目编号',
  '合同编号',
  '负责人',
  '预算',
  '金额',
];
const ADDRESS_PLACEHOLDERS = new Set([
  '地址', '暂无', '无', '未知', '待补充', '未填写', '详址', '所在地', '详细地址', '联系地址', '收货地址', '公司地址',
]);
const ADDRESS_STOP_PREFIX = /^(?:地址|住址|电话|手机|邮箱|联系人|姓名|公司|单位|日期|金额|编号|备注|说明|状态|类型|来源|开户行|账号|税号|合同编号)/;
const ADDRESS_DETAIL_HINT = /(?:省|自治区|特别行政区|市|区|县|旗|镇|乡|街道|路|街|大道|巷|弄|号|村|小区|大厦|广场|花园|公寓|楼|室|层|栋|单元|园|苑|基地|新区|开发区|园区|写字楼)/;
const ADDRESS_TAIL_RE = /(?:电话|手机|邮箱|联系人|收件人|备注|说明|日期|时间|身份证|邮编|邮政编码|公司名称|单位名称|项目编号|合同编号|负责人|预算|金额).*$/;
const ADDRESS_TAIL_YEAR_RE = /\s+(?:19|20)\d{2}(?:\s+\d{1,2}(?:\s+\d{1,2})?)?$/;
const ADDRESS_FALLBACK_RES: RegExp[] = [
  /(?:[\u4e00-\u9fa5]{2,8}(?:省|自治区|特别行政区)[ \t]*)?(?:[\u4e00-\u9fa5]{2,8}市|北京|上海|天津|重庆)[ \t]*[\u4e00-\u9fa5]{1,8}(?:区|县|旗)[ \t]*[\u4e00-\u9fa5A-Za-z0-9\-号路街巷弄村小区大厦广场中心花园公寓栋单元楼层室内 \t]{2,60}/g,
  /[\u4e00-\u9fa5]{2,8}(?:区|县|旗)[ \t]*[\u4e00-\u9fa5A-Za-z0-9\-号路街巷弄村小区大厦广场中心花园公寓栋单元楼层室内 \t]{2,60}/g,
  /[\u4e00-\u9fa5]{2,10}(?:路|街|大道|巷|弄)[ \t]*[A-Za-z0-9\- \t]{1,10}[ \t]*(?:号|院)[ \t]*[\u4e00-\u9fa5A-Za-z0-9\-号院栋单元楼层室 \t]{0,30}/g,
];

function looksLikeAddress(value: string): boolean {
  const trimmed = clean(value);
  if (trimmed.length < 4) return false;
  if (ADDRESS_PLACEHOLDERS.has(trimmed)) return false;
  if (ADDRESS_STOP_PREFIX.test(trimmed)) return false;
  if (!/[\u4e00-\u9fa5]{2,}/.test(trimmed)) return false;
  return ADDRESS_DETAIL_HINT.test(trimmed);
}

function extractAddress(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, ADDRESS_LABELS, '[^\\n;；]{4,100}', { optionalSep: true })) {
    const trimmed = trimAtStopwords(raw, ADDRESS_STOPWORDS)
      .replace(ADDRESS_TAIL_RE, '')
      .replace(/[，,。;；]+$/, '')
      .trim();
    if (looksLikeAddress(trimmed)) pushUnique(candidates, trimmed);
  }
  for (const re of ADDRESS_FALLBACK_RES) {
    const matcher = new RegExp(re.source, re.flags);
    let match: RegExpExecArray | null;
    while ((match = matcher.exec(text)) !== null) {
      const trimmed = trimAtStopwords(match[0], ADDRESS_STOPWORDS)
        .replace(ADDRESS_TAIL_RE, '')
        .replace(ADDRESS_TAIL_YEAR_RE, '')
        .replace(/[，,。;；]+$/, '')
        .trim();
      if (looksLikeAddress(trimmed)) pushUnique(candidates, trimmed);
    }
  }
  // 合并互为子串的候选（如「江苏省…」与「苏省…」），保留更完整的一条
  const deduped = candidates.filter((item) => !candidates.some((other) => other !== item && other.includes(item)));
  return pickFirst(deduped.length ? deduped : candidates);
}

const ID_CARD_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CARD_CHECK_CODES = '10X98765432';

function isValidIdCardChecksum(id: string): boolean {
  if (!/^\d{17}[\dX]$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(id[i]) * ID_CARD_WEIGHTS[i];
  return ID_CARD_CHECK_CODES[sum % 11] === id[17];
}

function normalizeIdCard(raw: string): string | undefined {
  let value = clean(raw).replace(/[\s\-/]/g, '').toUpperCase();
  if (value.length === 18) {
    const lastChar = value[17] === 'X' ? 'X' : value[17].replace(/[OQD]/g, '0');
    // 数字段常见 OCR 误读修复：O/Q/D→0、I/L→1
    value = `${value.slice(0, 17).replace(/[OQD]/g, '0').replace(/[IL]/g, '1')}${lastChar}`;
    if (/^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX]$/.test(value)) return value;
  }
  if (value.length === 15 && /^[1-9]\d{14}$/.test(value)) return value;
  return undefined;
}

const ID_CARD_LABELS = ['身份证号码', '身份证件号', '居民身份证号', '身份证号', '证件号码', '证件号', '身份证'];
const ID_CARD_SHAPE_RE = /^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX]$/;

function extractIdCard(text: string): PresetExtraction {
  const valid: string[] = [];
  const shaped: string[] = [];
  const shaped15: string[] = [];
  const consider = (raw: string) => {
    const normalized = normalizeIdCard(raw);
    if (!normalized) return;
    if (normalized.length === 18) {
      if (isValidIdCardChecksum(normalized)) pushUnique(valid, normalized);
      else pushUnique(shaped, normalized);
    } else {
      pushUnique(shaped15, normalized);
    }
  };
  for (const raw of labeledValues(text, ID_CARD_LABELS, '[0-9OoQqDdIiLlSs][0-9OoQqDdIiLlSsXx\\- \\t]{14,30}', { optionalSep: true })) {
    consider(raw);
  }
  const spacedRe = /(?<![0-9A-Za-z])([1-9](?:[ \t]*\d){16}[ \t]*[\dXx])(?![0-9A-Za-z])/g;
  let match: RegExpExecArray | null;
  while ((match = spacedRe.exec(text)) !== null) consider(match[1]);
  const re18 = /(?<![0-9A-Za-z])([1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?![0-9A-Za-z])/g;
  while ((match = re18.exec(text)) !== null) {
    const id = match[1].toUpperCase();
    if (ID_CARD_SHAPE_RE.test(id)) {
      if (isValidIdCardChecksum(id)) pushUnique(valid, id);
      else pushUnique(shaped, id);
    }
  }
  const re15 = /(?<![0-9A-Za-z])([1-9]\d{5}\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3})(?![0-9A-Za-z])/g;
  while ((match = re15.exec(text)) !== null) pushUnique(shaped15, match[1]);
  const candidates: string[] = [];
  for (const item of [...valid, ...shaped, ...shaped15]) pushUnique(candidates, item);
  return pickFirst(candidates);
}

const DATE_LABELS = [
  '截止日期',
  '截止时间',
  '交付日期',
  '交付时间',
  '开工日期',
  '签订日期',
  '签署日期',
  '签约日期',
  '受理日期',
  '发生日期',
  '创建时间',
  '提交时间',
  '更新时间',
  '下单时间',
  '完成时间',
  '有效期至',
  '有效期',
  '到期日期',
  '到期日',
  '立项日期',
  '验收日期',
  '服务日期',
  '开票日期',
  '账单日期',
  '报销日期',
  '出生日期',
  '生日',
  '日期',
  '时间',
];
const DATE_FRAGMENT = '(?:19|20)\\d{2}\\s*[年/\\-.]\\s*\\d{1,2}\\s*[月/\\-.]\\s*\\d{1,2}\\s*日?';

function normalizeDate(year: number, month: number, day: number): string | undefined {
  if (year < 1900 || year > 2100) return undefined;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return undefined;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function collectDates(source: string): string[] {
  const out: string[] = [];
  const normalizedSource = source
    .replace(/(?<=\d)[Oo](?=[\d年月./-])/g, '0')
    .replace(/(?<=\d)[Il|](?=[\d年月./-])/g, '1');
  const re = new RegExp(`(?<!\\d)((?:19|20)\\d{2})\\s*[年/\\-.]\\s*(\\d{1,2})\\s*[月/\\-.]\\s*(\\d{1,2})\\s*日?(?!\\d)`, 'g');
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalizedSource)) !== null) {
    const normalized = normalizeDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (normalized) pushUnique(out, normalized);
  }
  return out;
}

function extractDate(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, DATE_LABELS, `${DATE_FRAGMENT}(?:\\s+\\d{1,2}:\\d{2}(?::\\d{2})?)?`, { optionalSep: true })) {
    for (const item of collectDates(raw)) pushUnique(candidates, item);
  }
  const compactLabeled = labeledValues(
    text,
    DATE_LABELS,
    '(?:19|20)\\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])(?!\\d)',
    { optionalSep: true },
  );
  for (const raw of compactLabeled) {
    const digits = raw.replace(/\D/g, '');
    const normalized = normalizeDate(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)), Number(digits.slice(6, 8)));
    if (normalized) pushUnique(candidates, normalized);
  }
  for (const item of collectDates(text)) pushUnique(candidates, item);
  return pickFirst(candidates);
}

const AMOUNT_LABELS = [
  '合同金额',
  '合同总价',
  '合同额',
  '付款金额',
  '开票金额',
  '报销金额',
  '借款金额',
  '预算金额',
  '到账金额',
  '实付金额',
  '实收金额',
  '总金额',
  '应收金额',
  '应付金额',
  '报价金额',
  '金额',
  '合计',
  '总计',
  '总价',
  '总费用',
  '服务费',
  '月费',
  '年费',
  '费用',
  '报价',
  '价格',
  '预算',
  '单价',
  '成本',
  '收入',
  '实付',
  '实收',
];
const AMOUNT_VALUE_PATTERN =
  '(?:[¥￥Y$#]\\s*)?(?:RMB|CNY)?\\s*(?:\\d[0-9OoIlSs|]{0,2}(?:,[0-9OoIlSs|]{3})+|\\d[0-9OoIlSs|]*)(?:\\.\\d[0-9OoIlSs|]{0,1})?\\s*(?:万元|元|块钱|块)?';

function parseAmount(raw: string): string | undefined {
  const value = clean(raw).replace(/(\d) (?=\d)/g, '$1');
  const isTenThousand = /万/.test(value);
  // 金额数字常见 OCR 误读修复（O/Q/D→0、I/l→1、S→5、B→8、Z→2、G→6）
  const numericSource = value
    .replace(/[¥￥Y$#]/g, '')
    .replace(/(?:RMB|CNY)/gi, '')
    .replace(/[OoDQ]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8')
    .replace(/[Zz]/g, '2')
    .replace(/[Gg]/g, '6');
  const numericMatch = numericSource.match(/(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/);
  if (!numericMatch) return undefined;
  const numeric = Number(`${numericMatch[1].replace(/,/g, '')}${numericMatch[2] ? `.${numericMatch[2]}` : ''}`);
  if (!Number.isFinite(numeric) || numeric < 0) return undefined;
  const finalValue = isTenThousand ? numeric * 10000 : numeric;
  return Number.isInteger(finalValue) ? String(finalValue) : String(Number(finalValue.toFixed(2)));
}

function extractAmount(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, AMOUNT_LABELS, AMOUNT_VALUE_PATTERN, { optionalSep: true, allowUnit: true })) {
    const parsed = parseAmount(raw);
    if (parsed) pushUnique(candidates, parsed);
  }
  const currencyRe = /[¥￥#]\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)/g;
  let match: RegExpExecArray | null;
  while ((match = currencyRe.exec(text)) !== null) {
    const parsed = parseAmount(match[1]);
    if (parsed) pushUnique(candidates, parsed);
  }
  // OCR 常把「¥」识别成「Y」，兼容 Y + 千分位/四位以上数字或带小数的金额
  const yCurrencyRe = /(?<![A-Za-z0-9])Y[ \t]*((?:\d{1,3}(?:,\d{3})+|\d{4,})(?:\.\d{1,2})?)(?![\d,.])/g;
  while ((match = yCurrencyRe.exec(text)) !== null) {
    const parsed = parseAmount(match[1]);
    if (parsed) pushUnique(candidates, parsed);
  }
  const unitRe = /(?<![\d.])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)[ \t]*(?:万元|元|块钱|块)(?:整)?(?![\u4e00-\u9fa5])/g;
  while ((match = unitRe.exec(text)) !== null) {
    const parsed = parseAmount(`${match[1]}${match[0].includes('万') ? '万元' : '元'}`);
    if (parsed) pushUnique(candidates, parsed);
  }
  return pickFirst(candidates);
}

const NUMBER_LABELS = [
  '统一社会信用代码',
  '纳税人识别号',
  '设备序列号',
  '商品编号',
  '商品编码',
  '商品条码',
  '商品ID',
  '物料编码',
  '物料编号',
  '物料号',
  '产品编号',
  '产品编码',
  '规格编号',
  '合同编号',
  '合同编码',
  '合同号',
  '项目编号',
  '项目编码',
  '项目号',
  '工单编号',
  '工单编码',
  '工单号',
  '申请编号',
  '申请编码',
  '申请单号',
  '审批编号',
  '审批编码',
  '审批单号',
  '订单编号',
  '订单编码',
  '订单号',
  '商户订单号',
  '运单编号',
  '运单号',
  '快递单号',
  '快递编号',
  '物流编号',
  '物流单号',
  '邮政单号',
  '挂号单号',
  '发票号码',
  '发票代码',
  '发票号',
  '收据编号',
  '收据号',
  '凭证编号',
  '凭证号',
  '票据号',
  '票据号码',
  '受理编号',
  '受理单号',
  '受理号',
  '回执编号',
  '回执号',
  '备案编号',
  '备案号',
  '证书编号',
  '证书号',
  '保单编号',
  '保单号',
  '设备编号',
  '设备号',
  '资产编号',
  '资产号',
  '档案编号',
  '档案号',
  '业务编号',
  '协议编号',
  '协议号',
  '流水号',
  '流水编号',
  '交易流水号',
  '支付流水号',
  '支付单号',
  '退款单号',
  '退款编号',
  '单据编号',
  '单据号',
  '报销单号',
  '报销编号',
  '付款单号',
  '收款单号',
  '结算单号',
  '对账单号',
  '对账编号',
  '出库单号',
  '入库单号',
  '领料单号',
  '采购单号',
  '采购编号',
  '销售单号',
  '销售编号',
  '发货单号',
  '退货单号',
  '报修单号',
  '报修编号',
  '服务单号',
  '服务编号',
  '派工单号',
  '派工编号',
  '联系单号',
  '联络单号',
  '维修单号',
  '安装单号',
  '验收单号',
  '调拨单号',
  '盘点单号',
  '生产单号',
  '生产批号',
  '任务编号',
  '任务号',
  '需求编号',
  '缺陷编号',
  '事件编号',
  '变更编号',
  '发布编号',
  '客户编号',
  '客户编码',
  '供应商编号',
  '供应商编码',
  '会员号',
  '会员编号',
  '工号',
  '员工编号',
  '门店编号',
  '网点编号',
  '序列号',
  '序号',
  '批次号',
  '批号',
  '货号',
  '款号',
  '条码',
  '条形码',
  'SN',
  'S/N',
  'No.',
  'NO.',
  'No',
  'NO',
  '编号',
  '单号',
  '编码',
  '号码',
];
/** 宽泛标签兜底：中文前缀 + 常见编号后缀，覆盖「售后服务单编号」「出库单号」等未穷举的组合标签 */
const NUMBER_SUFFIX_PATTERN =
  '[\\u4e00-\\u9fa5]{1,8}(?:编号|编码|单号|号码|序号|序列号|流水号|批次号|批号|货号|款号|条形码|条码|代码)';
/** 含这些词的标签不是业务编号（手机/身份证/邮编等），命中后跳过，避免「手机号码」被当作编号 */
const NUMBER_LABEL_EXCLUDE = /(?:身份证|证件|手机|电话|传真|邮编|邮政编码|信用代码|银行卡|账号|卡号|密码|邮箱|网址)/;

const CODE_CONFUSABLE_MAP: Record<string, string> = {
  O: '0',
  o: '0',
  Q: '0',
  q: '0',
  D: '0',
  d: '0',
  I: '1',
  i: '1',
  L: '1',
  l: '1',
  '|': '1',
  S: '5',
  s: '5',
  B: '8',
  b: '8',
  Z: '2',
  z: '2',
  G: '6',
  g: '6',
};
/** 数字中最常见的误读字母，始终按邻近数字纠正 */
const CODE_NARROW_CONFUSABLES = new Set(['O', 'o', 'I', 'i', 'L', 'l', '|']);
/** 仅在「数字占绝对多数且没有其他字母」时才纠正的字母，避免误伤 A1B2C3 这类刻意混排编码 */
const CODE_EXTENDED_CONFUSABLES = new Set(['Q', 'q', 'D', 'd', 'S', 's', 'B', 'b', 'Z', 'z', 'G', 'g']);

/**
 * 修复编号 / 单号中的 OCR 误读字母（O→0、I/L→1、S→5、B→8、Z→2、G→6、Q/D→0）。
 * - 首位数字之前的字母前缀受保护（如 S2026001 中的 S、AB12 中的 AB 不被改写）；
 * - O/I/L 只要紧邻数字就纠正；
 * - Q/D/S/B/Z/G 仅在首位数字之后全部是「数字/易混字母/分隔符」且数字占比 ≥ 70% 时纠正。
 */
export function repairCodeOcr(value: string): string {
  const normalized = value.normalize('NFKC').trim();
  const firstDigit = normalized.search(/\d/);
  if (firstDigit === -1) return normalized;
  const chars = Array.from(normalized);
  const tailChars = chars.slice(firstDigit);
  const tailLetters = tailChars.filter((ch) => /[A-Za-z|]/.test(ch));
  if (!tailLetters.length) return normalized;
  const tailPure = tailLetters.every(
    (ch) => CODE_NARROW_CONFUSABLES.has(ch) || CODE_EXTENDED_CONFUSABLES.has(ch),
  );
  const digits = tailChars.filter((ch) => /\d/.test(ch)).length;
  const allowExtended = tailPure && digits / (digits + tailLetters.length) >= 0.7;
  // 按 - _ / . 分段：扩展纠错只作用于「整段字母都是易混字母」的纯数字段，
  // 避免把 SN-A1B2-0088、AB12 这类刻意混排的编码改坏
  const segmentPure = chars.map(() => false);
  for (let i = 0; i < chars.length; ) {
    if (!/[A-Za-z0-9|]/.test(chars[i])) {
      i += 1;
      continue;
    }
    let end = i;
    while (end < chars.length && /[A-Za-z0-9|]/.test(chars[end])) end += 1;
    const segment = chars.slice(i, end);
    const pure = segment.every(
      (ch) =>
        !/[A-Za-z|]/.test(ch) ||
        CODE_NARROW_CONFUSABLES.has(ch) ||
        CODE_EXTENDED_CONFUSABLES.has(ch),
    );
    for (let j = i; j < end; j += 1) segmentPure[j] = pure;
    i = end;
  }
  const out = [...chars];
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (let i = firstDigit; i < out.length; i += 1) {
      const ch = out[i];
      const mapped = CODE_CONFUSABLE_MAP[ch];
      if (!mapped) continue;
      const narrow = CODE_NARROW_CONFUSABLES.has(ch);
      const extended = CODE_EXTENDED_CONFUSABLES.has(ch);
      if (!narrow && !(extended && allowExtended && segmentPure[i])) continue;
      const left = out[i - 1] ?? '';
      const right = out[i + 1] ?? '';
      if (/\d/.test(left) || /\d/.test(right)) {
        out[i] = mapped;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out.join('');
}

const NUMBER_VALUE_TOKEN = '[#＃]?[A-Za-z0-9][A-Za-z0-9\\-_/.]*';
const NUMBER_VALUE_PATTERN = `${NUMBER_VALUE_TOKEN}(?:[ \\t]+${NUMBER_VALUE_TOKEN}){0,6}`;

function cleanCodeValue(raw: string): string {
  return clean(raw)
    .replace(/^[#＃\s]+/, '')
    .replace(/[.,，。;；:：]+$/g, '')
    .trim();
}

/**
 * 把 OCR 按空格拆开的编号分段拼回（如 `JD 2026 1201 0001`、`6222 0202 0012 3456`）。
 * 仅当前一段是编号时，后续纯数字分段才继续拼接；遇到日期 / 时间 / 普通单词立即停止。
 */
function parseNumberTokens(raw: string): string {
  const tokens = clean(raw).split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = cleanCodeValue(tokens[i]).replace(/^[#＃]/, '');
    if (!token) continue;
    if (i > 0) {
      if (!/^\d{1,10}$/.test(token)) break;
      if (/^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(token)) break;
      if (out.join('').length + token.length > 32) break;
    }
    out.push(token);
  }
  return out.join('');
}

function isValidNumberValue(value: string): boolean {
  if (value.length < 3 || value.length > 32) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(value)) return false;
  if (!/\d/.test(value)) return false;
  // 排除金额小数（如 12.50）与日期 / 时间 / 手机号 / 身份证号 / 年份，避免「编号」预置误吞其他预置字段
  if (/^\d+(?:\.\d+)+$/.test(value)) return false;
  if (/^(?:19|20)\d{2}$/.test(value)) return false;
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(value)) return false;
  if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(value)) return false;
  if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(value)) return false;
  if (/^1[3-9]\d{9}$/.test(value)) return false;
  if (/^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(value)) return false;
  return true;
}

function extractNumber(text: string): PresetExtraction {
  const candidates: string[] = [];
  const labelSource = `${labelsAlternation(NUMBER_LABELS)}|${NUMBER_SUFFIX_PATTERN}`;
  const labeledRe = new RegExp(
    `(?<![\\u4e00-\\u9fa5A-Za-z0-9])(${labelSource})(?:\\s*[（(][^）)]{0,8}[）)])?\\s*[:：;；|｜—–]?\\s*(${NUMBER_VALUE_PATTERN})`,
    'gi',
  );
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = labeledRe.exec(text)) !== null && guard < 80) {
    guard += 1;
    const label = match[1] ?? '';
    if (NUMBER_LABEL_EXCLUDE.test(label)) continue;
    const joined = parseNumberTokens(match[2] ?? '');
    const repaired = repairCodeOcr(cleanCodeValue(joined));
    if (!isValidNumberValue(repaired)) continue;
    pushUnique(candidates, repaired);
    const original = cleanCodeValue(joined);
    if (original !== repaired && isValidNumberValue(original)) pushUnique(candidates, original);
  }
  // 无标签场景（如截图中的标签列丢失）：优先整行编号，其次正文中独立的字母数字编号
  if (candidates.length === 0) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    for (const rawLine of lines) {
      const line = cleanCodeValue(rawLine.replace(/^[•·\-*]\s*/, ''));
      if (!/^[A-Za-z0-9][A-Za-z0-9\-_/]{2,31}$/.test(line)) continue;
      if (!/[A-Za-z]/.test(line) && line.length < 6) continue;
      const repaired = repairCodeOcr(line);
      if (!isValidNumberValue(repaired)) continue;
      pushUnique(candidates, repaired);
      if (candidates.length >= 3) break;
    }
    if (candidates.length === 0) {
      const tokenRe = /[A-Za-z0-9][A-Za-z0-9\-_/]{2,31}/g;
      while ((match = tokenRe.exec(text)) !== null) {
        const token = repairCodeOcr(match[0]);
        if (!isValidNumberValue(token)) continue;
        const hasLetter = /[A-Za-z]/.test(token);
        const digits = (token.match(/\d/g) ?? []).length;
        // 无标签正文里只收「字母+数字混合且足够像编号」的 token，纯数字整行已在上一步处理
        if (!hasLetter) continue;
        if (digits < 4 && !/[-_/]/.test(token)) continue;
        if (!/\d{3,}/.test(token)) continue;
        pushUnique(candidates, token);
        if (candidates.length >= 5) break;
      }
    }
  }
  return pickFirst(candidates);
}

const URL_LABELS = ['网址', '链接', '网页', '官网', 'URL', 'url'];
const URL_RE = /(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/gi;

function normalizeUrl(value: string): string {
  return clean(value)
    .replace(/[.,;，。；)）\]】"'<>]+$/g, '')
    // 常见域名后缀 OCR 误读修正（如 .cor / .c0m / .comy → .com）
    .replace(/\.(?:corn|comy|comr|con|cor|c0m|ccm)(?=\/|$)/gi, '.com');
}

function extractUrl(text: string): PresetExtraction {
  const candidates: string[] = [];
  for (const raw of labeledValues(text, URL_LABELS, '(?:https?:\\/\\/|www\\.)[^\\s，,。；;）)】]+', { optionalSep: true })) {
    const normalized = normalizeUrl(raw);
    if (normalized.length > 8) pushUnique(candidates, normalized);
  }
  const matches = text.match(URL_RE) ?? [];
  for (const item of matches) {
    const normalized = normalizeUrl(item);
    if (normalized.length > 8) pushUnique(candidates, normalized);
  }
  return pickFirst(candidates);
}

const PRODUCT_NAME_LABELS = [
  '项目名称',
  '服务名称',
  '事项名称',
  '产品名称',
  '商品名称',
  '物料名称',
  '设备名称',
  '方案名称',
  '需求名称',
  '任务名称',
  '工单标题',
  '商品标题',
  '产品标题',
  '项目标题',
  '服务项目',
  '服务内容',
  '项目内容',
  '事项内容',
  '品名',
  '标题',
  '主题',
  '名称',
];
const PRODUCT_GENERIC_LABELS = ['项目', '服务', '事项', '产品', '商品'];
const PRODUCT_GENERIC_RE = new RegExp(
  `(?<![\\u4e00-\\u9fa5A-Za-z0-9])(?:${PRODUCT_GENERIC_LABELS.join('|')})\\s*[:：]\\s*([^\\n，,。;；:：]{2,80})`,
  'g',
);
const PRODUCT_NAME_STOPWORDS = [
  '预算',
  '金额',
  '负责人',
  '联系人',
  '客户',
  '电话',
  '手机',
  '邮箱',
  '地址',
  '公司',
  '单位',
  '姓名',
  '工期',
  '日期',
  '时间',
  '备注',
  '说明',
  '描述',
  '状态',
  '类型',
  '来源',
  '编号',
  '合同',
  '账号',
  '开户',
  '税号',
  '数量',
  '单价',
  '总价',
  '需求',
  '周期',
  '阶段',
  '部门',
  '项目',
  '服务',
  '事项',
  '产品',
  '商品',
];
const PRODUCT_NAME_PLACEHOLDERS = new Set([
  '名称', '项目', '服务', '事项', '产品', '商品', '暂无', '无', '未知', '待定', '未填写', '待补充', '标题', '主题',
]);
const PRODUCT_NAME_STOP_PREFIX = /^(?:地址|电话|手机|邮箱|联系人|姓名|编号|日期|金额|备注|说明|状态|类型|来源|公司|单位|客户|项目编号|合同编号|负责人|预算)/;

function extractProductName(text: string): PresetExtraction {
  const candidates: string[] = [];
  const rawList = labeledValues(text, PRODUCT_NAME_LABELS, '[^\\n，,。;；:：]{2,80}', { optionalSep: true });
  const matcher = new RegExp(PRODUCT_GENERIC_RE.source, PRODUCT_GENERIC_RE.flags);
  let generic: RegExpExecArray | null;
  while ((generic = matcher.exec(text)) !== null) {
    rawList.push(generic[1]);
  }
  for (const raw of rawList) {
    const trimmed = trimAtStopwords(raw, PRODUCT_NAME_STOPWORDS);
    if (trimmed.length < 2 || trimmed.length > 80) continue;
    if (PRODUCT_NAME_PLACEHOLDERS.has(trimmed)) continue;
    if (PRODUCT_NAME_STOP_PREFIX.test(trimmed)) continue;
    if (!/[\u4e00-\u9fa5A-Za-z]/.test(trimmed)) continue;
    pushUnique(candidates, trimmed);
  }
  // 无标签场景：识别包含「项目/平台/系统/服务/建设」等业务词的独立标题行
  if (candidates.length === 0) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const PRODUCT_HINT = /(?:项目|平台|系统|服务|方案|产品|商品|设备|工程|建设|改造|开发|运维|采购|安装|培训|咨询|实施|升级|迁移|集成|软件|硬件|需求|任务)/;
    const PRODUCT_LINE_EXCLUDE = /(?:信息|详情|列表|概览|总览|页面|菜单|中心|公司|有限|地址|电话|手机|邮箱|身份|合同|编号|日期|金额)$/;
    for (const line of lines) {
      if (line.length < 4 || line.length > 60) continue;
      if (!/^[\u4e00-\u9fa5A-Za-z0-9（）()·&+\-_ ]+$/.test(line)) continue;
      if (/[：:]/.test(line)) continue;
      if (!/[\u4e00-\u9fa5]{3,}/.test(line)) continue;
      if (!PRODUCT_HINT.test(line)) continue;
      if (PRODUCT_LINE_EXCLUDE.test(line)) continue;
      if (/(?:省|市|区|县|路|街|巷|号|大厦|广场|小区|楼|室)/.test(line)) continue;
      if (PRODUCT_NAME_PLACEHOLDERS.has(line) || PRODUCT_NAME_STOP_PREFIX.test(line)) continue;
      pushUnique(candidates, line);
      if (candidates.length >= 3) break;
    }
  }
  return pickFirst(candidates);
}

/** 提取全部通用预置字段（姓名、手机号、邮箱、公司、地址、身份证、日期、金额、编号、网址、名称） */
export function extractGenericPresets(text: string): Record<GenericPresetKey, PresetExtraction> {
  const idCard = extractIdCard(text);
  const phone = extractPhone(text);
  // 避免身份证分段数字被当成手机号（如 110105 19491231 002X 中识别出 11 位数字）
  const idDigits = [idCard.value, ...idCard.candidates]
    .filter((item): item is string => Boolean(item))
    .map((item) => item.replace(/\D/g, '').slice(0, 17));
  if (idDigits.length > 0) {
    phone.candidates = phone.candidates.filter((candidate) => {
      const digits = candidate.replace(/\D/g, '');
      if (digits.length < 7) return true;
      return !idDigits.some((id) => id.includes(digits) || digits.includes(id));
    });
    phone.value = phone.candidates[0];
  }
  const email = extractEmail(text);
  const company = extractCompany(text);
  const address = extractAddress(text);
  const date = extractDate(text);
  const amount = extractAmount(text);
  const number = extractNumber(text);
  const url = extractUrl(text);
  const productName = extractProductName(text);
  // 编号候选不应是身份证号 / 网址 / 邮箱的片段（如身份证末四位「002X」、URL 中的「com/project/88」）
  const idStrings = [idCard.value, ...idCard.candidates]
    .filter((item): item is string => Boolean(item))
    .map((item) => item.toUpperCase().replace(/[^0-9X]/g, ''));
  const urlStrings = [url.value, ...url.candidates].filter((item): item is string => Boolean(item));
  const emailStrings = [email.value, ...email.candidates].filter((item): item is string => Boolean(item));
  const isFragmentOf = (candidate: string, sources: string[]): boolean => {
    const compact = candidate.toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (compact.length < 3) return false;
    return sources.some((source) => source.toUpperCase().replace(/[^0-9A-Z]/g, '').includes(compact));
  };
  number.candidates = number.candidates.filter(
    (candidate) =>
      !(idStrings.length > 0 && isFragmentOf(candidate, idStrings))
      && !(urlStrings.length > 0 && isFragmentOf(candidate, urlStrings))
      && !(emailStrings.length > 0 && isFragmentOf(candidate, emailStrings)),
  );
  number.value = number.candidates[0];
  return {
    name: extractName(text),
    phone,
    email,
    company,
    address,
    idCard,
    date,
    amount,
    number,
    url,
    productName,
  };
}
