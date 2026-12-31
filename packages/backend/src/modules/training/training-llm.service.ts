import { currentTenantId } from '../../common/tenant';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';
import { decryptSecret, encryptSecret } from '../../common/security/secret-crypto';
import {
  AI_PROMPT_MAP,
  AI_PROMPTS,
  AI_PROMPTS_SETTING_KEY,
  AI_PROMPT_MAX_LENGTH,
  AI_PROMPT_MIN_LENGTH,
  type AiPromptKey,
} from '../ai/ai-prompts';

/**
 * 培训学院 LLM 智能出题。
 *
 * 走 OpenAI 兼容的 /chat/completions 协议，因此 DeepSeek、通义千问、Kimi、
 * OpenAI、本地 Ollama / vLLM 等都能直接接。配置优先读 Setting(training.llm)，
 * 未配置时回退到环境变量 LLM_BASE_URL / LLM_API_KEY / LLM_MODEL，
 * 这样既能在管理页面里改，也支持部署时注入密钥而不落库。
 */
const SETTING_KEY = 'training.llm';
/** 单次送给模型的正文上限，避免超 token 与费用失控 */
const MAX_INPUT_CHARS = 12000;
const ALLOWED_TYPES = new Set(['single', 'judge', 'fill']);

/**
 * 已对接的厂商。各家都提供 OpenAI 兼容的 /chat/completions，但默认地址、
 * 模型名、以及「思考模式 / max_tokens 字段」等细节并不完全一致，
 * 所以这里按厂商区分，避免把某家的参数发给另一家。
 */
export type LlmProvider =
  | 'deepseek'
  | 'openai'
  | 'qwen'
  | 'zhipu'
  | 'moonshot'
  | 'volcengine'
  | 'ollama'
  | 'custom';

const PROVIDERS: LlmProvider[] = ['deepseek', 'openai', 'qwen', 'zhipu', 'moonshot', 'volcengine', 'ollama', 'custom'];
/** 支持 thinking 开关的厂商：DeepSeek / 火山方舟用 thinking.type，通义千问用 enable_thinking */
const THINKING_PROVIDERS = new Set<LlmProvider>(['deepseek', 'volcengine', 'qwen']);
/** 需要密钥才能调用的厂商（本地 Ollama 可以留空） */
const KEYLESS_PROVIDERS = new Set<LlmProvider>(['ollama']);
/** 禁止用户自定义覆盖的请求头，避免鉴权/编码被改坏 */
const RESERVED_HEADERS = new Set(['authorization', 'content-type', 'host', 'content-length']);

export interface LlmConfig {
  provider: LlmProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  /**
   * 厂商控制台里的追踪标识。DeepSeek 开放平台的 API Key 列表会展示 Tracking ID，
   * 它只是这把 Key 在平台侧的标识，官方 API 只校验 API Key、不读取该字段；
   * 这里保存下来用于服务端日志关联与用量核对，不会改变鉴权方式。
   */
  trackingId: string;
  temperature: number;
  timeoutMs: number;
  /** 用 response_format=json_object 约束模型输出；厂商不支持时自动降级重试 */
  jsonMode: boolean;
  /** 关闭思考模式：DeepSeek V4 默认开启，会把 max_tokens 消耗在 reasoning 上，导致内容为空 */
  disableThinking: boolean;
  maxTokensField: 'auto' | 'max_tokens' | 'max_completion_tokens';
  /** 厂商要求的额外请求头，如火山方舟的 X-Client-Request-Id */
  extraHeaders: Record<string, string>;
}

export interface AiGeneratedQuestion {
  type: 'single' | 'judge' | 'fill';
  stem: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  explanation: string;
  difficulty: number;
  skillTag: string;
  sourceDocTitle?: string | null;
}

export interface AiPreviewBody {
  docIds?: string[];
  text?: string;
  count?: number;
  types?: string[];
  difficulty?: number;
  skillTag?: string;
}

/** AI 生成实战演练场景：与学员端 scenarioDetail 的 stages 结构保持一致 */
export interface AiScenarioStage {
  name: string;
  goal: string;
  customer: string;
  options: Array<{ text: string; score: number; feedback: string }>;
}

export interface AiScenarioPreviewBody {
  topic?: string;
  material?: string;
  docIds?: string[];
  stageCount?: number;
  difficulty?: number;
  customerName?: string;
  customerRole?: string;
  customerMood?: string;
  skillFocus?: string[];
}

const DEFAULT_CONFIG: LlmConfig = {
  provider: 'custom',
  baseUrl: '',
  apiKey: '',
  model: '',
  trackingId: '',
  temperature: 0.7,
  timeoutMs: 120_000,
  jsonMode: true,
  disableThinking: true,
  maxTokensField: 'auto',
  extraHeaders: {},
};

/** 没存厂商时按接口地址反推，兼容历史配置 */
export function inferProvider(baseUrl: string): LlmProvider {
  let host = '';
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return 'custom';
  }
  if (host.endsWith('deepseek.com')) return 'deepseek';
  if (host.endsWith('openai.com')) return 'openai';
  if (host.includes('aliyuncs.com') || host.includes('dashscope')) return 'qwen';
  if (host.includes('bigmodel.cn')) return 'zhipu';
  if (host.includes('moonshot.cn') || host.includes('platform.kimi.com')) return 'moonshot';
  if (host.includes('volces.com') || host.includes('volcengine')) return 'volcengine';
  if (host.includes('11434') || host === 'localhost' || host === '127.0.0.1' || host === 'host.docker.internal') return 'ollama';
  return 'custom';
}

/** 智谱文档明确 temperature 取值 0~1，其余厂商按 OpenAI 的 0~2 */
export function temperatureMax(provider: LlmProvider): number {
  return provider === 'zhipu' ? 1 : 2;
}

/** OpenAI 的 o 系列 / gpt-5 以上推理模型不接受 temperature 与 max_tokens */
function isOpenAiReasoningModel(provider: LlmProvider, model: string): boolean {
  if (provider !== 'openai') return false;
  return /^(?:o[1-9]|gpt-5|gpt-6)/i.test(model.trim());
}

function normalizeProvider(value: unknown, baseUrl: string): LlmProvider {
  const raw = String(value ?? '').trim() as LlmProvider;
  if (PROVIDERS.includes(raw)) return raw;
  return inferProvider(baseUrl);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function parseExtraHeaders(value: unknown): Record<string, string> {
  const source = typeof value === 'string'
    ? (() => { try { return JSON.parse(value); } catch { return {}; } })()
    : value;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const result: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(source as Record<string, unknown>)) {
    const key = String(rawKey ?? '').trim();
    const headerValue = String(rawValue ?? '').trim();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(key)) continue;
    if (RESERVED_HEADERS.has(key.toLowerCase())) continue;
    if (!headerValue || /[\r\n]/.test(headerValue)) continue;
    result[key] = headerValue.slice(0, 512);
    if (Object.keys(result).length >= 20) break;
  }
  return result;
}


function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 3)}****${key.slice(-4)}`;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 从模型返回文本里抠出 JSON 数组（容忍 ```json 包裹、前后解释文字） */
function extractJsonArray(raw: string): unknown[] {
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end <= start) {
    throw new BadRequestException('模型返回的不是 JSON 数组，请换一个模型或重试');
  }
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (!Array.isArray(parsed)) throw new Error('not array');
    return parsed;
  } catch {
    throw new BadRequestException('模型返回的题目 JSON 无法解析，请重试');
  }
}

/** 从模型返回文本里抠出 JSON 对象（容忍 ```json 包裹、前后解释文字） */
function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new BadRequestException('模型返回的不是 JSON 对象，请换一个模型或重试');
  }
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new BadRequestException('模型返回的场景 JSON 无法解析，请重试');
  }
}

function str(v: unknown, fallback = '', max = 500): string {
  const s = typeof v === 'string' ? v.trim() : '';
  return (s || fallback).slice(0, max);
}

/** 把模型输出的阶段规范成学员端可直接消费的结构，并保证评分有区分度 */
/** 打乱数组（Fisher-Yates），返回新数组 */
export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 单选题答案位置均衡：打乱干扰项，并把正确项依次放到随机起点后的 A/B/C/D 位置。
 * 模型很容易把所有题的正确答案都写在 A，这里做一层确定性兜底，保证各位置分布均衡。
 */
/** 原地均衡单选题答案位置：直接修改传入数组，不返回引用 */
export function balanceChoiceQuestionsInPlace(questions: AiGeneratedQuestion[]): void {
  const singles = questions.filter((q) => q.type === 'single' && q.options.length >= 2);
  if (singles.length === 0) return;
  const slots = ['A', 'B', 'C', 'D'];
  let cursor = Math.floor(Math.random() * singles.length);
  for (const q of singles) {
    const correct = q.options.find((o) => o.key === q.answer);
    if (!correct) continue;
    const distractors = shuffleArray(q.options.filter((o) => o.key !== q.answer).map((o) => o.text));
    if (distractors.length === 0) continue;
    const count = Math.min(q.options.length, slots.length);
    const answerIndex = cursor % count;
    cursor += 1;
    const rebuilt: Array<{ key: string; text: string }> = [];
    let di = 0;
    for (let i = 0; i < count; i += 1) {
      rebuilt.push({
        key: slots[i],
        text: i === answerIndex ? correct.text : distractors[di++] ?? '',
      });
    }
    q.options = rebuilt;
    q.answer = slots[answerIndex];
  }
}

function normalizeStages(raw: unknown, limit: number): AiScenarioStage[] {
  const arr = Array.isArray(raw) ? raw : [];
  const result: AiScenarioStage[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const rawOpts = Array.isArray(s.options) ? s.options : [];
    const options = rawOpts
      .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
      .map((o) => ({
        text: str(o.text, '（话术待补充）', 300),
        score: Math.min(10, Math.max(0, Math.round(Number(o.score) || 0))),
        feedback: str(o.feedback, '请结合本阶段目标复盘该话术。', 300),
      }))
      .slice(0, 4);
    if (options.length < 2) continue;
    // 至少要有 1 个高分最佳项和 1 个低分错误项，否则练习没有区分度
    if (!options.some((o) => o.score >= 8)) {
      const best = options.reduce((a, b) => (b.score > a.score ? b : a), options[0]);
      best.score = 9;
    }
    if (!options.some((o) => o.score <= 3)) {
      const worst = options.reduce((a, b) => (b.score < a.score ? b : a), options[0]);
      worst.score = 2;
    }
    result.push({
      name: str(s.name, `第 ${result.length + 1} 阶段`, 40),
      goal: str(s.goal, '妥善回应客户诉求', 80),
      customer: str(s.customer, '（客户发言）', 300),
      // 打乱选项顺序，避免最佳话术总是排在第一位
      options: shuffleArray(options),
    });
    if (result.length >= limit) break;
  }
  return result;
}

/** 把模型输出规范成可入库的题目，逐条过滤掉不合格的 */
function normalizeQuestions(raw: unknown[], fallback: { difficulty: number; skillTag: string; docTitle?: string }): AiGeneratedQuestion[] {
  const result: AiGeneratedQuestion[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const q = item as Record<string, unknown>;
    const type = String(q.type ?? '').toLowerCase();
    if (!ALLOWED_TYPES.has(type)) continue;
    const stem = String(q.stem ?? '').trim();
    const answer = String(q.answer ?? '').trim();
    if (!stem || !answer) continue;
    const key = `${type}::${stem}`;
    if (seen.has(key)) continue;

    const optionsRaw = Array.isArray(q.options) ? q.options : [];
    let options: Array<{ key: string; text: string }> = [];
    let finalAnswer = answer;

    if (type === 'single') {
      options = optionsRaw
        .map((o, i) => {
          const obj = (o && typeof o === 'object' ? o : { text: String(o) }) as Record<string, unknown>;
          return {
            key: String(obj.key ?? 'ABCD'[i] ?? String(i + 1)).toUpperCase(),
            text: String(obj.text ?? '').trim(),
          };
        })
        .filter((o) => o.text)
        .slice(0, 4)
        .map((o, i) => ({ key: 'ABCD'[i], text: o.text }));
      if (options.length < 2) continue;
      finalAnswer = answer.toUpperCase().replace(/[^A-D]/g, '');
      if (!options.some((o) => o.key === finalAnswer)) continue;
    } else if (type === 'judge') {
      const yes = ['对', '正确', 'true', 'yes', 't', '√'].includes(answer.toLowerCase());
      const no = ['错', '错误', 'false', 'no', 'f', '×'].includes(answer.toLowerCase());
      if (!yes && !no) continue;
      finalAnswer = yes ? '对' : '错';
    }

    seen.add(key);
    result.push({
      type: type as AiGeneratedQuestion['type'],
      stem: stem.slice(0, 500),
      options,
      answer: finalAnswer.slice(0, 200),
      explanation: String(q.explanation ?? '').trim().slice(0, 500),
      difficulty: Math.min(Math.max(Number(q.difficulty) || fallback.difficulty, 1), 3),
      skillTag: String(q.skillTag ?? '').trim() || fallback.skillTag,
      sourceDocTitle: fallback.docTitle ?? null,
    });
  }
  return result;
}

@Injectable()
export class TrainingLlmService {
  private readonly logger = new Logger(TrainingLlmService.name);

  constructor(private readonly prisma: PrismaService) {}

  private envConfig(): Partial<LlmConfig> {
    const flag = (raw?: string) => (raw ? !/^(0|false|no|off)$/i.test(raw) : undefined);
    return {
      provider: process.env.LLM_PROVIDER as LlmProvider | undefined,
      baseUrl: process.env.LLM_BASE_URL || undefined,
      apiKey: process.env.LLM_API_KEY || undefined,
      model: process.env.LLM_MODEL || undefined,
      trackingId: process.env.LLM_TRACKING_ID || undefined,
      temperature: process.env.LLM_TEMPERATURE ? Number(process.env.LLM_TEMPERATURE) : undefined,
      timeoutMs: process.env.LLM_TIMEOUT_MS ? Number(process.env.LLM_TIMEOUT_MS) : undefined,
      jsonMode: flag(process.env.LLM_JSON_MODE),
      disableThinking: flag(process.env.LLM_DISABLE_THINKING),
      extraHeaders: process.env.LLM_EXTRA_HEADERS ? parseExtraHeaders(process.env.LLM_EXTRA_HEADERS) : undefined,
    };
  }

  async getRawConfig(): Promise<LlmConfig> {
    const row = await this.prisma.setting.findFirst({ where: { key: SETTING_KEY } });
    let saved: Partial<LlmConfig> = {};
    try {
      saved = fromJsonString<Partial<LlmConfig>>(row?.value ?? '{}', {});
    } catch {
      saved = {};
    }
    const env = this.envConfig();
    const baseUrl = String(saved.baseUrl || env.baseUrl || '').trim().replace(/\/+$/, '');
    // 历史配置没有 provider，按地址反推，保证老配置也能拿到正确的厂商参数
    const provider = normalizeProvider(saved.provider || env.provider, baseUrl);
    const maxTokensField = String(saved.maxTokensField ?? 'auto');
    let savedApiKey = '';
    if (saved.apiKey) {
      try {
        savedApiKey = decryptSecret(String(saved.apiKey));
      } catch {
        this.logger.warn('LLM API Key 解密失败，请管理员重新保存模型配置');
        savedApiKey = '';
      }
    }
    return {
      provider,
      baseUrl,
      apiKey: String(savedApiKey || env.apiKey || '').trim(),
      model: String(saved.model || env.model || '').trim(),
      trackingId: String(saved.trackingId ?? env.trackingId ?? '').trim(),
      temperature: clampNumber(
        saved.temperature ?? env.temperature,
        0,
        temperatureMax(provider),
        DEFAULT_CONFIG.temperature,
      ),
      timeoutMs: clampNumber(saved.timeoutMs ?? env.timeoutMs, 10_000, 300_000, DEFAULT_CONFIG.timeoutMs),
      jsonMode: saved.jsonMode ?? env.jsonMode ?? DEFAULT_CONFIG.jsonMode,
      disableThinking: saved.disableThinking ?? env.disableThinking ?? DEFAULT_CONFIG.disableThinking,
      maxTokensField: maxTokensField === 'max_tokens' || maxTokensField === 'max_completion_tokens'
        ? maxTokensField
        : 'auto',
      extraHeaders: parseExtraHeaders(saved.extraHeaders ?? env.extraHeaders),
    };
  }

  /** 管理端读配置：密钥脱敏，绝不返回明文 */
  async publicConfig() {
    const c = await this.getRawConfig();
    const env = this.envConfig();
    return {
      configured: this.isConfigured(c),
      provider: c.provider,
      baseUrl: c.baseUrl,
      model: c.model,
      trackingId: c.trackingId,
      temperature: c.temperature,
      temperatureMax: temperatureMax(c.provider),
      timeoutMs: c.timeoutMs,
      jsonMode: c.jsonMode,
      disableThinking: c.disableThinking,
      maxTokensField: c.maxTokensField,
      extraHeaders: c.extraHeaders,
      supportsThinking: THINKING_PROVIDERS.has(c.provider),
      keyOptional: KEYLESS_PROVIDERS.has(c.provider),
      apiKeyMasked: maskKey(c.apiKey),
      fromEnv: Boolean(env.apiKey && c.apiKey === env.apiKey),
    };
  }

  private isConfigured(cfg: LlmConfig): boolean {
    return Boolean(cfg.baseUrl && cfg.model && (cfg.apiKey || KEYLESS_PROVIDERS.has(cfg.provider)));
  }

  /** 把前端/环境变量给的部分配置规范成完整配置，顺便做校验 */
  private normalizeConfig(body: Partial<LlmConfig>, current: LlmConfig): LlmConfig {
    const baseUrl = String(body.baseUrl ?? current.baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) {
      throw new BadRequestException('接口地址必须是 http:// 或 https:// 开头，例如 https://api.deepseek.com');
    }
    const provider = normalizeProvider(body.provider ?? current.provider, baseUrl);
    const model = String(body.model ?? current.model ?? '').trim();
    if (!model) {
      throw new BadRequestException('请填写模型名称（火山方舟可填模型 ID 或接入点 ID）');
    }
    // 前端回显的是脱敏串，没改动就继续用旧密钥
    const rawKey = body.apiKey;
    const keyChanged = typeof rawKey === 'string' && rawKey.trim() !== '' && !rawKey.includes('****');
    const apiKey = keyChanged ? String(rawKey).trim() : current.apiKey;
    if (!apiKey && !KEYLESS_PROVIDERS.has(provider)) {
      throw new BadRequestException('请填写 API Key（本地 Ollama 可以留空）');
    }
    const maxTokensField = String(body.maxTokensField ?? current.maxTokensField ?? 'auto');
    return {
      provider,
      baseUrl,
      apiKey,
      model,
      trackingId: String(body.trackingId ?? current.trackingId ?? '')
        .replace(/[\r\n]/g, '')
        .trim()
        .slice(0, 128),
      temperature: clampNumber(
        body.temperature ?? current.temperature,
        0,
        temperatureMax(provider),
        DEFAULT_CONFIG.temperature,
      ),
      timeoutMs: clampNumber(body.timeoutMs ?? current.timeoutMs, 10_000, 300_000, DEFAULT_CONFIG.timeoutMs),
      jsonMode: body.jsonMode ?? current.jsonMode,
      disableThinking: body.disableThinking ?? current.disableThinking,
      maxTokensField: maxTokensField === 'max_tokens' || maxTokensField === 'max_completion_tokens'
        ? maxTokensField
        : 'auto',
      extraHeaders: parseExtraHeaders(body.extraHeaders ?? current.extraHeaders),
    };
  }

  async saveConfig(body: Partial<LlmConfig>) {
    const current = await this.getRawConfig();
    const next = this.normalizeConfig(body, current);
    // 等保二级：API Key 落库前 AES-256-GCM 加密，不再明文保存
    const stored = {
      ...next,
      apiKey: next.apiKey ? encryptSecret(next.apiKey) : '',
    };
    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key: SETTING_KEY } },
      create: { key: SETTING_KEY, value: toJsonString(stored), type: 'json' },
      update: { value: toJsonString(stored), type: 'json' },
    });
    return this.publicConfig();
  }

  // ── AI 提示词模板：默认值在 ai-prompts.ts，自定义覆盖项存 Setting(ai.prompts) ──

  private async readPromptOverrides(): Promise<Partial<Record<AiPromptKey, string>>> {
    const row = await this.prisma.setting.findFirst({ where: { key: AI_PROMPTS_SETTING_KEY } });
    if (!row?.value) return {};
    try {
      const raw = fromJsonString<Record<string, unknown>>(row.value, {});
      const overrides: Partial<Record<AiPromptKey, string>> = {};
      for (const def of AI_PROMPTS) {
        const text = typeof raw?.[def.key] === 'string' ? String(raw[def.key]).trim() : '';
        if (text) overrides[def.key] = text;
      }
      return overrides;
    } catch {
      return {};
    }
  }

  private async writePromptOverrides(overrides: Partial<Record<AiPromptKey, string>>) {
    await this.prisma.setting.upsert({
      where: { tenantId_key: { tenantId: currentTenantId(), key: AI_PROMPTS_SETTING_KEY } },
      create: { key: AI_PROMPTS_SETTING_KEY, value: toJsonString(overrides), type: 'json' },
      update: { value: toJsonString(overrides), type: 'json' },
    });
  }

  /** 读取某场景实际生效的系统提示词：管理员自定义优先，否则用内置默认 */
  async getPrompt(key: AiPromptKey): Promise<string> {
    const def = AI_PROMPT_MAP[key];
    if (!def) throw new BadRequestException('未知的提示词类型');
    const overrides = await this.readPromptOverrides();
    return overrides[key] ?? def.defaultPrompt;
  }

  async listPrompts() {
    const overrides = await this.readPromptOverrides();
    return {
      items: AI_PROMPTS.map((def) => ({
        key: def.key,
        label: def.label,
        scene: def.scene,
        description: def.description,
        prompt: overrides[def.key] ?? def.defaultPrompt,
        defaultPrompt: def.defaultPrompt,
        customized: Boolean(overrides[def.key]),
      })),
    };
  }

  async savePrompt(key: string, prompt: string) {
    const def = AI_PROMPT_MAP[key as AiPromptKey];
    if (!def) throw new BadRequestException('未知的提示词类型');
    const text = String(prompt ?? '').trim();
    if (text.length < AI_PROMPT_MIN_LENGTH) {
      throw new BadRequestException(`提示词内容过短（至少 ${AI_PROMPT_MIN_LENGTH} 个字），如需默认请点击恢复默认`);
    }
    if (text.length > AI_PROMPT_MAX_LENGTH) {
      throw new BadRequestException(`提示词过长（最多 ${AI_PROMPT_MAX_LENGTH} 字）`);
    }
    const overrides = await this.readPromptOverrides();
    overrides[def.key] = text;
    await this.writePromptOverrides(overrides);
    return this.listPrompts();
  }

  /** 恢复单个场景（传 key）或全部场景（不传 key）为默认提示词 */
  async resetPrompt(key?: string) {
    const overrides = await this.readPromptOverrides();
    if (key) {
      if (!AI_PROMPT_MAP[key as AiPromptKey]) throw new BadRequestException('未知的提示词类型');
      delete overrides[key as AiPromptKey];
    } else {
      for (const k of Object.keys(overrides)) delete overrides[k as AiPromptKey];
    }
    await this.writePromptOverrides(overrides);
    return this.listPrompts();
  }

  private endpoint(baseUrl: string): string {
    return /\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  }

  /**
   * 组装请求体。各家差异集中在这里：
   * - OpenAI o 系列 / gpt-5 以上推理模型不接受 temperature 和 max_tokens，要用 max_completion_tokens；
   * - DeepSeek V4 默认开启思考模式，会把 max_tokens 全用在 reasoning_content 上导致内容为空；
   * - 通义千问用 enable_thinking，DeepSeek / 火山方舟用 thinking.type。
   */
  private buildBody(
    cfg: LlmConfig,
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
  ): Record<string, unknown> {
    const reasoningModel = isOpenAiReasoningModel(cfg.provider, cfg.model);
    const body: Record<string, unknown> = { model: cfg.model, messages, stream: false };
    const maxField = cfg.maxTokensField === 'auto'
      ? (reasoningModel ? 'max_completion_tokens' : 'max_tokens')
      : cfg.maxTokensField;
    body[maxField] = maxTokens;
    if (!reasoningModel) {
      body.temperature = cfg.temperature;
    }
    if (cfg.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    if (THINKING_PROVIDERS.has(cfg.provider)) {
      if (cfg.provider === 'qwen') {
        body.enable_thinking = !cfg.disableThinking;
      } else {
        body.thinking = { type: cfg.disableThinking ? 'disabled' : 'enabled' };
      }
    }
    return body;
  }

  private post(cfg: LlmConfig, body: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...cfg.extraHeaders,
    };
    // 本地 Ollama 不需要密钥，带上空 Authorization 反而可能被网关拒绝
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    return fetch(this.endpoint(cfg.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  }

  /** 厂商不认识的可选参数（json_object / thinking / max_tokens）降级重试一次 */
  private stripUnsupported(body: Record<string, unknown>, detail: string): Record<string, unknown> | null {
    const next = { ...body };
    let changed = false;
    if ('response_format' in next && /response_format|json_object|json mode|json mode|json 模式/i.test(detail)) {
      delete next.response_format;
      changed = true;
    }
    if ('enable_thinking' in next && /enable_thinking|thinking|reasoning/i.test(detail)) {
      delete next.enable_thinking;
      changed = true;
    }
    if ('thinking' in next && /thinking|reasoning/i.test(detail)) {
      delete next.thinking;
      changed = true;
    }
    if ('temperature' in next && /temperature/i.test(detail)) {
      delete next.temperature;
      changed = true;
    }
    if ('max_tokens' in next && /max_tokens/i.test(detail)) {
      next.max_completion_tokens = next.max_tokens;
      delete next.max_tokens;
      changed = true;
    } else if ('max_completion_tokens' in next && /max_completion_tokens/i.test(detail)) {
      next.max_tokens = next.max_completion_tokens;
      delete next.max_completion_tokens;
      changed = true;
    }
    return changed ? next : null;
  }

  private httpError(status: number, detail: string, cfg: LlmConfig): BadRequestException {
    const providerName = cfg.provider === 'custom' ? '模型服务' : cfg.provider;
    if (status === 401 || status === 403) {
      return new BadRequestException(
        `${providerName} 拒绝了密钥（${status}），请确认 API Key 与接口地址属于同一平台/地域`,
      );
    }
    if (status === 402) {
      return new BadRequestException(`${providerName} 账户余额不足（402），请先充值`);
    }
    if (status === 404) {
      return new BadRequestException(
        `接口地址可能不对（404）：Base URL 应填到版本前缀为止，如 https://api.deepseek.com 或 https://api.deepseek.com/v1`,
      );
    }
    if (status === 429) {
      return new BadRequestException(`${providerName} 限流或额度用尽（429），请稍后重试`);
    }
    return new BadRequestException(`${providerName} 返回 ${status}：${detail || '无响应内容'}`);
  }

  /** OpenAI 兼容 chat/completions 调用 */
  async chat(
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens?: number,
    configOverride?: LlmConfig,
  ) {
    const cfg = configOverride ?? await this.getRawConfig();
    if (!this.isConfigured(cfg)) {
      throw new BadRequestException(
        KEYLESS_PROVIDERS.has(cfg.provider)
          ? '尚未配置 LLM，请先在「系统设置 → AI 设置」中填写接口地址与模型名称'
          : '尚未配置 LLM，请先在「系统设置 → AI 设置」中填写接口地址、密钥与模型',
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    let response: Response;
    try {
      const body = this.buildBody(cfg, messages, maxTokens ?? 4000);
      response = await this.post(cfg, body, controller.signal);
      // 某些厂商/模型不支持 response_format、thinking、max_completion_tokens，按报错自动降级一次
      if (response.status === 400) {
        const detail = (await response.text().catch(() => '')).slice(0, 600);
        const retryBody = this.stripUnsupported(body, detail);
        if (retryBody) {
          this.logger.warn(`模型不接受部分可选参数，降级重试：${detail.slice(0, 160)}`);
          response = await this.post(cfg, retryBody, controller.signal);
        } else {
          throw this.httpError(400, detail, cfg);
        }
      }
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      const aborted = (err as Error)?.name === 'AbortError';
      throw new BadRequestException(
        aborted
          ? `模型响应超时（${Math.round(cfg.timeoutMs / 1000)} 秒），可调大超时或换更快的模型`
          : `无法连接模型服务：${(err as Error)?.message ?? '网络错误'}`,
      );
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw this.httpError(response.status, detail, cfg);
    }
    const json = (await response.json()) as {
      choices?: Array<{
        finish_reason?: string;
        message?: { content?: string; reasoning_content?: string };
      }>;
      usage?: { total_tokens?: number };
    };
    const choice = json?.choices?.[0];
    const content = choice?.message?.content;
    if (!content) {
      // DeepSeek V4 默认开启思考：max_tokens 被 reasoning 吃掉时 content 为空且 finish_reason=length
      if (choice?.finish_reason === 'length' && choice?.message?.reasoning_content) {
        throw new BadRequestException(
          '模型把 max_tokens 用在了思考过程上，没有产出正文：请在「系统设置 → AI 设置」里关闭思考模式，或调大最大输出 token',
        );
      }
      throw new BadRequestException('模型返回内容为空，请重试');
    }
    this.logger.log(
      `LLM 调用成功 provider=${cfg.provider} model=${cfg.model} tracking=${cfg.trackingId || '-'} tokens=${json.usage?.total_tokens ?? '-'}`,
    );
    return { content, usage: json.usage ?? null, model: cfg.model };
  }

  /** 连通性自检：默认用已保存配置，也支持用页面上尚未保存的配置直接测 */
  async test(override?: Partial<LlmConfig>) {
    const cfg = override && Object.keys(override).length > 0
      ? this.normalizeConfig(override, await this.getRawConfig())
      : await this.getRawConfig();
    const started = Date.now();
    const { content, model } = await this.chat(
      [
        { role: 'system', content: '只回复两个字：正常' },
        { role: 'user', content: '连通性测试' },
      ],
      128,
      cfg,
    );
    return {
      ok: true,
      provider: cfg.provider,
      model,
      latencyMs: Date.now() - started,
      reply: content.trim().slice(0, 50),
      trackingId: cfg.trackingId || null,
      jsonMode: cfg.jsonMode,
      thinking: THINKING_PROVIDERS.has(cfg.provider) ? (cfg.disableThinking ? 'disabled' : 'enabled') : null,
    };
  }


  /** 智能出题预览：不落库，返回规范化后的题目 */
  async preview(body: AiPreviewBody) {
    const count = Math.min(Math.max(Number(body.count) || 10, 1), 50);
    const difficulty = Math.min(Math.max(Number(body.difficulty) || 2, 1), 3);
    const skillTag = String(body.skillTag || '通用').trim();
    const types = (body.types?.length ? body.types : ['single', 'judge', 'fill'])
      .filter((t) => ALLOWED_TYPES.has(t));

    const parts: string[] = [];
    const docTitles: string[] = [];
    if (body.docIds?.length) {
      const docs = await this.prisma.knowledgeDoc.findMany({
        where: { id: { in: body.docIds }, type: 'document', deletedAt: null },
        select: { id: true, title: true, content: true },
      });
      for (const d of docs) {
        const text = stripHtml(String(d.content ?? ''));
        if (!text) continue;
        parts.push(`【资料：${d.title}】\n${text}`);
        docTitles.push(d.title);
      }
    }
    if (body.text?.trim()) {
      parts.push(`【补充资料】\n${stripHtml(body.text.trim())}`);
      docTitles.push('手工粘贴资料');
    }
    const material = parts.join('\n\n---\n\n').slice(0, MAX_INPUT_CHARS);
    if (!material) throw new BadRequestException('请选择知识库文档或粘贴资料正文');

    const typeNames: Record<string, string> = { single: '单选题', judge: '判断题', fill: '填空题' };
    const userPrompt = [
      `请根据以下资料生成 ${count} 道题，题型限定为：${types.map((t) => typeNames[t]).join('、')}（尽量均匀分布）。`,
      `整体难度 ${difficulty} 星（1-3），能力标签统一使用「${skillTag}」。`,
      `题目数量必须尽量接近 ${count} 道，且不得重复。`,
      '单选题的正确答案必须在 A/B/C/D 四个位置均衡分布，不要集中或固定在 A。',
      '判断题中「对」「错」答案的数量尽量均衡。',
      '',
      '资料开始：',
      material,
      '资料结束。',
      '',
      '现在只输出 JSON 数组。',
    ].join('\n');

    const systemPrompt = await this.getPrompt('question_generate');
    const { content, usage, model } = await this.chat([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ], 8000);
    const items = normalizeQuestions(extractJsonArray(content), {
      difficulty,
      skillTag,
      docTitle: docTitles.join(' / ') || undefined,
    });
    balanceChoiceQuestionsInPlace(items);
    if (items.length === 0) {
      throw new BadRequestException('模型生成的题目都不合规，请调整资料或换一个模型重试');
    }
    this.logger.log(`LLM 智能出题：模型 ${model}，生成 ${items.length} 道题，tokens=${usage?.total_tokens ?? '-'}`);
    return { items, model, usage, docs: docTitles, requested: count };
  }

  /** AI 生成实战演练场景：返回可直接填入管理端编辑器的元信息 + 分阶段剧本（不落库） */
  async previewScenario(body: AiScenarioPreviewBody) {
    const stageCount = Math.min(Math.max(Number(body.stageCount) || 5, 3), 8);
    const difficulty = Math.min(Math.max(Number(body.difficulty) || 2, 1), 4);

    const parts: string[] = [];
    const docTitles: string[] = [];
    if (body.docIds?.length) {
      const docs = await this.prisma.knowledgeDoc.findMany({
        where: { id: { in: body.docIds }, type: 'document', deletedAt: null },
        select: { id: true, title: true, content: true },
      });
      for (const d of docs) {
        const text = stripHtml(String(d.content ?? ''));
        if (!text) continue;
        parts.push(`【资料：${d.title}】\n${text}`);
        docTitles.push(d.title);
      }
    }
    const handMaterial = stripHtml(String(body.material ?? '').trim());
    if (handMaterial) {
      parts.push(`【补充资料】\n${handMaterial}`);
      docTitles.push('手工粘贴资料');
    }
    const material = parts.join('\n\n---\n\n').slice(0, MAX_INPUT_CHARS);
    const topic = String(body.topic ?? '').trim();
    if (!topic && !material) {
      throw new BadRequestException('请填写场景主题，或选择知识库文档 / 粘贴业务资料');
    }

    const customerHints = [
      body.customerName && `客户称呼：${body.customerName}`,
      body.customerRole && `客户身份：${body.customerRole}`,
      body.customerMood && `客户情绪：${body.customerMood}`,
      body.skillFocus?.length && `重点考察能力：${body.skillFocus.join('、')}`,
    ].filter(Boolean).join('；');

    const userPrompt = [
      `请生成一个项目实战演练场景，共 ${stageCount} 个阶段，整体难度 ${difficulty} 星（1-4）。`,
      topic ? `场景主题：${topic}` : '场景主题：请根据所给业务资料自行提炼一个典型客户诉求。',
      customerHints || '客户设定：请自行设计一个典型客户身份与情绪。',
      '每个阶段必须给出 3 个话术选项，并按 8-10 分 / 4-6 分 / 0-3 分三档打分；选项顺序必须随机打乱，最佳话术不要固定放在第一个。',
      material ? `\n业务资料开始：\n${material}\n业务资料结束。\n` : '',
      '现在只输出 JSON 对象。',
    ].filter(Boolean).join('\n');

    const scenarioPrompt = await this.getPrompt('scenario_generate');
    const { content, usage, model } = await this.chat([
      { role: 'system', content: scenarioPrompt },
      { role: 'user', content: userPrompt },
    ], 8000);

    // 部分模型会忽略「对象」要求只吐数组，这里做一次兜底
    let parsed: Record<string, unknown>;
    try {
      parsed = extractJsonObject(content);
    } catch {
      parsed = { stages: extractJsonArray(content) };
    }
    const stages = normalizeStages(parsed.stages, stageCount);
    if (!stages.length) {
      throw new BadRequestException('模型生成的阶段都不合规，请调整主题或换一个模型重试');
    }

    this.logger.log(
      `LLM 场景生成：模型 ${model}，生成 ${stages.length} 个阶段，tokens=${usage?.total_tokens ?? '-'}`,
    );
    return {
      title: str(parsed.title, topic || 'AI 生成演练场景', 60),
      intro: str(parsed.intro, '', 300),
      customerName: str(parsed.customerName, body.customerName || '', 40),
      customerRole: str(parsed.customerRole, body.customerRole || '', 60),
      customerMood: str(parsed.customerMood, body.customerMood || '', 40),
      skillFocus: Array.isArray(parsed.skillFocus)
        ? parsed.skillFocus
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim())
            .filter(Boolean)
            .slice(0, 6)
        : (body.skillFocus ?? []),
      difficulty,
      stages,
      model,
      usage,
      docs: docTitles,
      requested: stageCount,
    };
  }
}
