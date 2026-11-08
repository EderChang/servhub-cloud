import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { TrainingLlmService } from '../training/training-llm.service';

export interface BiSummaryResult {
  available: boolean;
  text?: string;
  model?: string;
  reason?: 'not_configured' | 'llm_error';
}

/** 交给模型的字符上限：只传聚合事实，不传明细行，避免撑爆上下文 */
const MAX_FACTS_CHARS = 12_000;

/**
 * BI「数据总结」的 AI 增强层。
 *
 * 前端内置的规则分析始终可用，这里是纯可选项：
 * - 未配置 LLM（或调用失败）时返回 available=false，前端自动回退到内置结论；
 * - 复用培训学院那套 OpenAI 兼容配置（TrainingLlmService），不新增密钥管理；
 * - 只接收聚合后的事实清单，服务端不再查库，也不接触原始明细。
 */
@Injectable()
export class BiSummaryService {
  private readonly logger = new Logger(BiSummaryService.name);

  constructor(private readonly llm: TrainingLlmService) {}

  async generate(body: { facts?: Record<string, unknown>; focus?: string }): Promise<BiSummaryResult> {
    const facts = body?.facts;
    if (!facts || typeof facts !== 'object' || Array.isArray(facts)) {
      throw new BadRequestException('缺少分析数据');
    }

    const config = await this.llm.publicConfig();
    if (!config.configured) {
      return { available: false, reason: 'not_configured' };
    }

    const system = [
      '你是企业数据看板的数据分析师，只能依据下方【数据事实】写结论，严禁编造事实里的数字或日期。',
      '要求：',
      '1. 用简体中文，先给一句总体判断，再给 3-5 条要点，每条一句话，控制在 300 字以内；',
      '2. 必须引用事实里出现的具体数值与百分比，说明变化方向、结构集中度和异常点；',
      '3. 结合「重点方向」决定结论的侧重点，但不要省略其他维度的关键发现；',
      '4. 给出 1-2 条可执行的业务建议，不要写「建议持续关注」这类空话；',
      '5. 直接输出正文，不要使用 Markdown 标题/表格，不要复述「根据数据事实」这类开场白；',
      '6. 数据不足时明确说明缺少什么，不要臆测。',
    ].join('\n');

    let payload: string;
    try {
      payload = JSON.stringify({ ...facts, 重点方向: body.focus ?? 'overview' }, null, 2).slice(0, MAX_FACTS_CHARS);
    } catch {
      throw new BadRequestException('分析数据无法序列化');
    }

    try {
      const result = await this.llm.chat(
        [
          { role: 'system', content: system },
          { role: 'user', content: `【数据事实】\n${payload}\n\n请输出面向业务人员的数据解读。` },
        ],
        900,
      );
      return { available: true, text: result.content.trim(), model: result.model };
    } catch (error) {
      this.logger.warn(`BI 总结 AI 调用失败，前端将回退内置规则分析：${(error as Error)?.message ?? error}`);
      return { available: false, reason: 'llm_error' };
    }
  }
}
