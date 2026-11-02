import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { toJsonString } from '../../common/utils';

/**
 * 一键出题引擎（规则版）
 *
 * 从知识库文档（KnowledgeDoc，含飞书同步文档）正文中提取句子，
 * 用确定性规则生成三类题目草稿：
 *   1. 挖空填空  —— 抽取句中关键名词/数字挖空
 *   2. 判断题    —— 原句答案"对"；同文档他句关键词替换生成"错"句
 *   3. 单选题    —— "以下说法正确的是"：原句为正确项，同文档他句改写为干扰项
 *
 * 生成结果全部落库为 draft，由管理员审核（approve）后进入练习/考试题库。
 * 预留 LLM 接入点：generateFromDoc() 内可将句子批量交给大模型生成更高质量题目，
 * 当前版本先走规则引擎保证离线可用与零成本。
 */

interface GeneratedQuestion {
  type: 'single' | 'judge' | 'fill';
  stem: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  explanation: string;
  difficulty: number;
  skillTag: string;
}

const OPTION_KEYS = ['A', 'B', 'C', 'D'];
/** 需要剔除的停止词（用于挑选挖空关键词） */
const STOP_WORDS = new Set([
  '我们', '你们', '他们', '客户', '如果', '可以', '需要', '进行', '对于', '以及',
  '并且', '但是', '因此', '所以', '同时', '之后', '然后', '时候', '问题', '情况',
  '这个', '那个', '这些', '那些', '一个', '以上', '以下', '应该', '必须', '已经',
]);

@Injectable()
export class TrainingQuizgenService {
  private readonly logger = new Logger(TrainingQuizgenService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** HTML → 纯文本句子列表 */
  htmlToSentences(html: string): string[] {
    const text = html
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"');
    return text
      .split(/[\n。；;！!？?]+/)
      .map((s) => s.trim().replace(/^[-•·\d.)\s]+/, ''))
      .filter((s) => s.length >= 12 && s.length <= 120 && !/^https?:/.test(s));
  }

  /** 挑选句中的关键词（最长且非停用词的词，或数字串） */
  private pickKeyword(sentence: string): string | null {
    const numMatch = sentence.match(/\d+(?:\.\d+)?(?:小时|天|日|个月|分钟|%|元|个工作日)?/);
    if (numMatch && numMatch[0].length >= 2) return numMatch[0];
    const candidates = sentence
      .split(/[，,、：:""''（）()\s]/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 2 && w.length <= 12 && !STOP_WORDS.has(w));
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.length - a.length);
    return candidates[0];
  }

  /** 句子 → 填空题 */
  private makeFill(sentence: string): GeneratedQuestion | null {
    const keyword = this.pickKeyword(sentence);
    if (!keyword) return null;
    const stem = sentence.replace(keyword, '____');
    if (stem === sentence) return null;
    return {
      type: 'fill',
      stem: `填空：${stem}`,
      options: [],
      answer: keyword,
      explanation: `原句出自知识文档：「${sentence}」`,
      difficulty: 1,
      skillTag: '产品知识',
    };
  }

  /** 句子 → 判断题（正确）+ 反例（错误） */
  private makeJudge(sentence: string, otherSentences: string[]): GeneratedQuestion | null {
    if (sentence.length < 15 || sentence.length > 80) return null;
    // 生成错误表述：用另一句的关键词替换本句关键词
    const keyword = this.pickKeyword(sentence);
    if (!keyword) return null;
    const foreignKeyword = otherSentences
      .map((s) => this.pickKeyword(s))
      .find((k) => k && k !== keyword);
    if (!foreignKeyword) return null;
    const wrongSentence = sentence.replace(keyword, foreignKeyword);
    if (wrongSentence === sentence) return null;
    return {
      type: 'judge',
      stem: `判断：「${wrongSentence}」这一说法是否正确？`,
      options: [],
      answer: '错',
      explanation: `正确说法应为：「${sentence}」`,
      difficulty: 1,
      skillTag: '产品知识',
    };
  }

  /** 句子 → 单选题（原句为正确项，同文档他句为干扰项） */
  private makeSingle(sentence: string, otherSentences: string[]): GeneratedQuestion | null {
    if (sentence.length < 15 || sentence.length > 90) return null;
    const keyword = this.pickKeyword(sentence);
    if (!keyword) return null;
    const distractors = otherSentences
      .filter((s) => s.length >= 10 && s.length <= 90 && s !== sentence)
      .slice(0, 8)
      .map((s) => {
        const k = this.pickKeyword(s);
        return k && k !== keyword ? sentence.replace(keyword, k) : null;
      })
      .filter((v): v is string => Boolean(v) && v !== sentence);
    const unique = Array.from(new Set(distractors)).slice(0, 3);
    if (unique.length < 3) return null;
    const options = [sentence, ...unique].map((text, i) => ({
      key: OPTION_KEYS[i],
      text,
    }));
    return {
      type: 'single',
      stem: `以下关于「${keyword}」的说法，正确的是：`,
      options,
      answer: 'A',
      explanation: `正确说法出自知识文档：「${sentence}」`,
      difficulty: 2,
      skillTag: '产品知识',
    };
  }

  /** 从单个知识文档生成题目（不入库） */
  generateFromDoc(
    docTitle: string,
    html: string,
    opts: { perFill?: number; perJudge?: number; perSingle?: number; skillTag?: string } = {},
  ): GeneratedQuestion[] {
    const sentences = this.htmlToSentences(html);
    const questions: GeneratedQuestion[] = [];
    const perFill = opts.perFill ?? 2;
    const perJudge = opts.perJudge ?? 2;
    const perSingle = opts.perSingle ?? 2;

    for (const sentence of sentences) {
      if (questions.filter((q) => q.type === 'fill').length >= perFill) break;
      const q = this.makeFill(sentence);
      if (q) {
        if (opts.skillTag) q.skillTag = opts.skillTag;
        questions.push(q);
      }
    }
    for (const sentence of sentences) {
      if (questions.filter((q) => q.type === 'judge').length >= perJudge) break;
      const q = this.makeJudge(sentence, sentences.filter((s) => s !== sentence));
      if (q) {
        if (opts.skillTag) q.skillTag = opts.skillTag;
        questions.push(q);
      }
    }
    for (const sentence of sentences) {
      if (questions.filter((q) => q.type === 'single').length >= perSingle) break;
      const q = this.makeSingle(sentence, sentences.filter((s) => s !== sentence));
      if (q) {
        if (opts.skillTag) q.skillTag = opts.skillTag;
        questions.push(q);
      }
    }
    void docTitle;
    return questions;
  }

  /** 预览：不落库 */
  async preview(docIds: string[], skillTag?: string) {
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { id: { in: docIds }, type: 'document', deletedAt: null },
      select: { id: true, title: true, content: true },
    });
    return docs.map((doc) => {
      const questions = this.generateFromDoc(doc.title, doc.content, { skillTag });
      return {
        docId: doc.id,
        docTitle: doc.title,
        count: questions.length,
        questions,
      };
    });
  }

  /** 一键出题：生成题目并以 draft 状态入库 */
  async generate(docIds: string[], skillTag: string | undefined, userId?: string) {
    const docs = await this.prisma.knowledgeDoc.findMany({
      where: { id: { in: docIds }, type: 'document', deletedAt: null },
      select: { id: true, title: true, content: true },
    });
    if (docs.length === 0) {
      return { created: 0, docs: [] as Array<{ docId: string; docTitle: string; count: number }> };
    }
    const summary: Array<{ docId: string; docTitle: string; count: number }> = [];
    for (const doc of docs) {
      const questions = this.generateFromDoc(doc.title, doc.content, { skillTag });
      for (const q of questions) {
        await this.prisma.trainingQuestion.create({
          data: {
            type: q.type,
            stem: q.stem,
            options: toJsonString(q.options),
            answer: q.answer,
            explanation: q.explanation,
            difficulty: q.difficulty,
            skillTag: q.skillTag,
            status: 'draft',
            sourceType: 'feishu-auto',
            sourceDocId: doc.id,
            sourceDocTitle: doc.title,
            createdById: userId ?? null,
          },
        });
      }
      summary.push({ docId: doc.id, docTitle: doc.title, count: questions.length });
    }
    const created = summary.reduce((acc, s) => acc + s.count, 0);
    this.logger.log(`一键出题完成：${docs.length} 篇文档，生成 ${created} 道草稿题。`);
    return { created, docs: summary };
  }
}
