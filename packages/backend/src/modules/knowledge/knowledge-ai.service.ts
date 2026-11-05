import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { KnowledgeService, toPlainText } from './knowledge.service';
import { TrainingLlmService } from '../training/training-llm.service';

/** 单篇文档提供给模型的正文上限，防止一个长文档吃掉整个上下文 */
const PER_DOC_CHARS = 1800;
/** 所有资料合计上限 */
const MAX_MATERIAL_CHARS = 6000;

export interface KnowledgeAskSource {
  id: string;
  title: string;
  snippet: string;
  score: number;
}

export interface KnowledgeAskResult {
  answer: string;
  sources: KnowledgeAskSource[];
  model?: string;
  /** no_knowledge = 没检索到资料；not_configured = 没配模型 */
  reason?: 'no_knowledge';
}

/**
 * 知识库问答 / AI 建议回复。
 *
 * 没有引入向量库：先走关键词召回（suggest）拿到最相关的 3-5 篇，再把正文塞进上下文让模型作答。
 * 对客服场景（话术/SOP/FAQ）来说，词面召回已经覆盖大部分问题，且私有化部署零额外依赖；
 * 等文档量上去、同义改写变多，再换成 chunk + embedding 的召回层。
 */
@Injectable()
export class KnowledgeAiService {
  private readonly logger = new Logger(KnowledgeAiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgeService: KnowledgeService,
    private readonly llm: TrainingLlmService,
  ) {}

  async ask(
    params: {
      q?: string;
      projectId?: string;
      ticketId?: string;
      /** answer = 给坐席看的解答；reply = 可直接发给客户的话术 */
      mode?: 'answer' | 'reply';
      /** 调用来源，用于埋点区分（ticket / open-api / ask） */
      scene?: string;
    },
    user: AuthenticatedUser,
  ): Promise<KnowledgeAskResult> {
    const question = (params.q ?? '').trim();
    if (question.length < 2) {
      throw new BadRequestException('请输入要提问的内容');
    }

    const sources = await this.knowledgeService.suggest(
      {
        q: question,
        projectId: params.projectId,
        ticketId: params.ticketId,
        limit: 5,
        scene: params.scene ?? 'ask',
      },
      user,
    );
    if (sources.length === 0) {
      return { answer: '', sources: [], reason: 'no_knowledge' };
    }

    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { id: { in: sources.map((item) => item.id) } },
      select: { id: true, title: true, content: true },
    });
    const contentMap = new Map(docs.map((doc) => [doc.id, doc.content ?? '']));

    let material = '';
    sources.forEach((source, index) => {
      const plain = toPlainText(contentMap.get(source.id) ?? '').slice(0, PER_DOC_CHARS);
      if (!plain) return;
      const block = `【${index + 1}】${source.title}\n${plain}\n\n`;
      if (material.length + block.length > MAX_MATERIAL_CHARS) return;
      material += block;
    });
    if (!material.trim()) {
      return { answer: '', sources: [], reason: 'no_knowledge' };
    }

    const isReply = params.mode === 'reply';
    const system = isReply
      ? [
          '你是电商/客服团队的知识助手。只能依据下面给出的【资料】写回复，不得编造。',
          '要求：',
          '1. 直接输出可以发给客户的回复正文，不要写“根据资料”“以上”这类解释；',
          '2. 语气礼貌、简洁，控制在 150 字以内；',
          '3. 涉及时效、金额、流程必须与资料一致；资料没写的部分不要补充；',
          '4. 如果资料不足以回答，只输出：资料不足，建议转人工核实。',
        ].join('\n')
      : [
          '你是客服团队的知识助手。只能依据下面给出的【资料】回答问题，不得编造。',
          '要求：',
          '1. 先给结论，再给 2-4 条要点；',
          '2. 每个要点后用 [序号] 标注引用的资料；',
          '3. 资料不足时明确说“知识库暂未覆盖”，并建议补充哪类内容；',
          '4. 不要复述资料原文，用客服能直接照做的口吻。',
        ].join('\n');

    const userPrompt = [
      '资料开始：',
      material.trim(),
      '资料结束。',
      '',
      `问题：${question}`,
    ].join('\n');

    const result = await this.llm.chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: userPrompt },
      ],
      isReply ? 600 : 900,
    );

    this.logger.log(
      `知识问答完成 mode=${isReply ? 'reply' : 'answer'} sources=${sources.length} model=${result.model}`,
    );

    return {
      answer: result.content.trim(),
      sources: sources.map((item) => ({
        id: item.id,
        title: item.title,
        snippet: item.snippet,
        score: item.score,
      })),
      model: result.model,
    };
  }
}
