import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { fromJsonString, toJsonString } from '../../common/utils';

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

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
  timeoutMs: number;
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

const DEFAULT_CONFIG: LlmConfig = {
  baseUrl: '',
  apiKey: '',
  model: '',
  temperature: 0.7,
  timeoutMs: 120_000,
};

const SYSTEM_PROMPT = `你是企业培训题库编辑，负责根据给定资料编写可用于员工考核的题目。
必须只输出一个 JSON 数组，不要输出任何解释文字，不要使用 markdown 代码块。
数组中每个元素是一个对象，字段如下：
{
  "type": "single" | "judge" | "fill",
  "stem": "题干文本",
  "options": [{"key":"A","text":"选项内容"}],
  "answer": "正确答案",
  "explanation": "答案解析",
  "difficulty": 1 | 2 | 3,
  "skillTag": "能力标签"
}
硬性规则：
1. single（单选题）：options 必须恰好 4 项，key 依次为 A/B/C/D，只有一个正确项，answer 必须是 A/B/C/D 之一；干扰项要 plausible，不能明显荒谬。
2. judge（判断题）：options 为空数组，answer 只能是「对」或「错」，题干陈述必须能明确判断。
3. fill（填空题）：options 为空数组，题干用 ____ 表示挖空位置，answer 是被挖掉的词或短语（不要带标点）。
4. 所有题目必须严格基于给定资料，不要编造资料中不存在的事实、数字、流程。
5. 题干、选项、解析全部使用简体中文，避免与资料重复度过高，不要出现"根据以上资料"之类的措辞。
6. 不要输出重复或语义等价的题目。`;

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
    return {
      baseUrl: process.env.LLM_BASE_URL || undefined,
      apiKey: process.env.LLM_API_KEY || undefined,
      model: process.env.LLM_MODEL || undefined,
      temperature: process.env.LLM_TEMPERATURE ? Number(process.env.LLM_TEMPERATURE) : undefined,
      timeoutMs: process.env.LLM_TIMEOUT_MS ? Number(process.env.LLM_TIMEOUT_MS) : undefined,
    };
  }

  async getRawConfig(): Promise<LlmConfig> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETTING_KEY } });
    let saved: Partial<LlmConfig> = {};
    try {
      saved = fromJsonString<Partial<LlmConfig>>(row?.value ?? '{}', {});
    } catch {
      saved = {};
    }
    const env = this.envConfig();
    return {
      baseUrl: String(saved.baseUrl || env.baseUrl || '').trim(),
      apiKey: String(saved.apiKey || env.apiKey || '').trim(),
      model: String(saved.model || env.model || '').trim(),
      temperature: Number(saved.temperature ?? env.temperature ?? DEFAULT_CONFIG.temperature),
      timeoutMs: Number(saved.timeoutMs ?? env.timeoutMs ?? DEFAULT_CONFIG.timeoutMs),
    };
  }

  /** 管理端读配置：密钥脱敏，绝不返回明文 */
  async publicConfig() {
    const c = await this.getRawConfig();
    const env = this.envConfig();
    return {
      configured: Boolean(c.baseUrl && c.apiKey && c.model),
      baseUrl: c.baseUrl,
      model: c.model,
      temperature: c.temperature,
      timeoutMs: c.timeoutMs,
      apiKeyMasked: maskKey(c.apiKey),
      fromEnv: Boolean(env.apiKey && c.apiKey === env.apiKey),
    };
  }

  async saveConfig(body: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    temperature?: number;
    timeoutMs?: number;
  }) {
    const current = await this.getRawConfig();
    const baseUrl = String(body.baseUrl ?? current.baseUrl).trim();
    const model = String(body.model ?? current.model).trim();
    // 前端回显的是脱敏串，没改动就继续用旧密钥
    const keyChanged = body.apiKey && !String(body.apiKey).includes('****');
    const apiKey = keyChanged ? String(body.apiKey).trim() : current.apiKey;
    if (!/^https?:\/\//i.test(baseUrl)) {
      throw new BadRequestException('接口地址必须是 http:// 或 https:// 开头');
    }
    if (!model) throw new BadRequestException('请填写模型名称');
    const next: LlmConfig = {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      apiKey,
      model,
      temperature: Math.min(Math.max(Number(body.temperature ?? current.temperature) || 0.7, 0), 2),
      timeoutMs: Math.min(Math.max(Number(body.timeoutMs ?? current.timeoutMs) || 120_000, 10_000), 300_000),
    };
    await this.prisma.setting.upsert({
      where: { key: SETTING_KEY },
      create: { key: SETTING_KEY, value: toJsonString(next), type: 'json' },
      update: { value: toJsonString(next), type: 'json' },
    });
    return this.publicConfig();
  }

  private endpoint(baseUrl: string): string {
    return /\/chat\/completions$/i.test(baseUrl) ? baseUrl : `${baseUrl}/chat/completions`;
  }

  /** OpenAI 兼容 chat/completions 调用 */
  async chat(messages: Array<{ role: 'system' | 'user'; content: string }>, maxTokens?: number) {
    const cfg = await this.getRawConfig();
    if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) {
      throw new BadRequestException('尚未配置 LLM，请先在「AI 设置」中填写接口地址、密钥与模型');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    let response: Response;
    try {
      response = await fetch(this.endpoint(cfg.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: cfg.temperature,
          max_tokens: maxTokens ?? 4000,
          stream: false,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = (err as Error)?.name === 'AbortError';
      throw new BadRequestException(aborted ? `模型响应超时（${Math.round(cfg.timeoutMs / 1000)} 秒），可调大超时或换更快的模型` : `无法连接模型服务：${(err as Error)?.message ?? '网络错误'}`);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      if (response.status === 401 || response.status === 403) {
        throw new BadRequestException('模型服务拒绝了密钥（401/403），请检查 API Key');
      }
      if (response.status === 429) {
        throw new BadRequestException('模型服务限流（429），请稍后重试');
      }
      throw new BadRequestException(`模型服务返回 ${response.status}：${detail || '无响应内容'}`);
    }
    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    const content = json?.choices?.[0]?.message?.content;
    if (!content) throw new BadRequestException('模型返回内容为空，请重试');
    return { content, usage: json.usage ?? null, model: cfg.model };
  }

  /** 连通性自检：发一个极小的请求，返回延迟 */
  async test() {
    const started = Date.now();
    const { content, model } = await this.chat(
      [
        { role: 'system', content: '只回复两个字：正常' },
        { role: 'user', content: '连通性测试' },
      ],
      16,
    );
    return { ok: true, model, latencyMs: Date.now() - started, reply: content.trim().slice(0, 50) };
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
      '',
      '资料开始：',
      material,
      '资料结束。',
      '',
      '现在只输出 JSON 数组。',
    ].join('\n');

    const { content, usage, model } = await this.chat([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt },
    ]);
    const items = normalizeQuestions(extractJsonArray(content), {
      difficulty,
      skillTag,
      docTitle: docTitles.join(' / ') || undefined,
    });
    if (items.length === 0) {
      throw new BadRequestException('模型生成的题目都不合规，请调整资料或换一个模型重试');
    }
    this.logger.log(`LLM 智能出题：模型 ${model}，生成 ${items.length} 道题，tokens=${usage?.total_tokens ?? '-'}`);
    return { items, model, usage, docs: docTitles, requested: count };
  }
}
