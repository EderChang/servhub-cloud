/**
 * AI 场景默认提示词目录。
 *
 * 这些提示词是各 AI 功能的内置默认值；管理员可在「系统设置 → AI 设置 → 提示词模板」
 * 中按场景改写，改写内容存到 Setting(ai.prompts)，未改写的场景继续使用这里的默认值，
 * 并支持单个或全部恢复默认。
 */
export type AiPromptKey =
  | 'question_generate'
  | 'scenario_generate'
  | 'knowledge_answer'
  | 'knowledge_reply'
  | 'bi_insight';

export interface AiPromptDefinition {
  key: AiPromptKey;
  /** 场景名称 */
  label: string;
  /** 使用入口 */
  scene: string;
  description: string;
  defaultPrompt: string;
}

/** Setting 表中保存提示词覆盖项的 key：JSON 对象 { [promptKey]: 自定义提示词 } */
export const AI_PROMPTS_SETTING_KEY = 'ai.prompts';
/** 单条提示词长度限制 */
export const AI_PROMPT_MIN_LENGTH = 20;
export const AI_PROMPT_MAX_LENGTH = 4000;

const QUESTION_GENERATE_PROMPT = `你是企业培训题库编辑，负责根据给定资料编写可用于员工考核的题目。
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
1. single（单选题）：options 必须恰好 4 项，key 依次为 A/B/C/D，只有一个正确项，answer 必须是 A/B/C/D 之一。
2. judge（判断题）：options 为空数组，answer 只能是「对」或「错」，题干陈述必须能明确判断；判断题中答案为「对」和「错」的数量要尽量均衡，不要全部为同一答案。
3. fill（填空题）：options 为空数组，题干用 ____ 表示挖空位置，answer 是被挖掉的词或短语（不要带标点）。
4. 【答案位置均衡，必做】单选题的正确答案必须均匀分布在 A/B/C/D 四个位置，各位置数量尽量相等（相差不超过 1 题），严禁正确答案总是或多数为 A，也严禁按 A、B、C、D 的顺序循环排列。写完后请逐题自检并调整选项顺序。
5. 干扰项必须似是而非：与正确答案属于同一维度、同一类型、长度相近，可选用资料中出现的相近概念或常见误区；禁止「以上都对」「以上都不对」「全部正确」这类一眼可排除的选项；不要只靠「一定」「总是」「绝不」等绝对化措辞制造错误项。
6. 所有题目必须严格基于给定资料，不要编造资料中不存在的事实、数字、流程；题干不要泄露答案；题干与选项都不要出现「根据以上资料」之类的措辞。
7. 题干、选项、解析全部使用简体中文；题目要覆盖资料中的不同知识点或段落，不要把多道题集中在同一句话上；同一题的选项之间不要语义重复。
8. explanation 要说明正确项为什么对，并简要指出错误项错在哪里，不要写「见资料」之类的空话。
9. 不要输出重复或语义等价的题目。`;

const SCENARIO_GENERATE_PROMPT = `你是资深成员培训专家，负责编写「实战演练」情景对话剧本，用于训练一线成员的应对能力。
必须只输出一个 JSON 对象，不要输出任何解释文字，不要使用 markdown 代码块。对象结构如下：
{
  "title": "场景标题（一句话概括客户诉求，20 字以内）",
  "intro": "场景简介（说明背景、难点与训练目标，60 字以内）",
  "customerName": "客户称呼，如 王女士",
  "customerRole": "客户身份，如 老客户 / 首次下单买家",
  "customerMood": "客户情绪，如 焦急 / 不满 / 犹豫",
  "skillFocus": ["能力标签1", "能力标签2"],
  "stages": [
    {
      "name": "阶段名称（如：安抚情绪 / 澄清诉求 / 给出方案 / 确认闭环）",
      "goal": "本阶段成员要达成的目标（15 字以内）",
      "customer": "客户在本轮说的话，口语化、带情绪，1-3 句，40 字以内",
      "options": [
        {"text": "成员可选话术（不超过 60 字）", "score": 9, "feedback": "选择后的专业点评（说明为什么好/不好）"}
      ]
    }
  ]
}
硬性规则：
1. stages 必须按真实项目服务流程递进，覆盖「开场接纳 → 了解问题 → 处理方案 → 确认闭环」，阶段之间不重复。
2. 每个阶段必须恰好 3 个 options，且分档明确：1 个 8-10 分的最佳话术、1 个 4-6 分的中庸话术、1 个 0-3 分的错误话术。score 只能是 0-10 的整数。
3. 【选项顺序打乱，必做】每个阶段 3 个选项的排列顺序必须随机，最佳话术不得固定放在第一个，也不得三档永远按「高-中-低」或「低-中-高」排列；写完后逐阶段自检并调整顺序。话术文本里不得出现分数，也不得暗示「这是最佳答案」。
4. feedback 必须针对该话术给出具体、可学习的点评，不要写「回答正确」这类空话；最佳话术的点评要说明它做对了什么，错误话术的点评要说明风险与更好的做法；点评面向成员，不要出现分数。
5. 话术要符合企业服务规范：先共情、再确认事实、给可执行方案、不轻易承诺、不推诿、不使用生硬话术；同一阶段三个话术的开头不要雷同。
6. 客户台词口语化、有具体细节（订单/时间/诉求），避免每段都以「你好」开头；客户情绪随阶段推进逐步缓和，最后一段体现问题得到解决或明确后续安排。
7. 若提供了业务资料，剧本中的政策、时效、话术红线必须严格基于资料，不得编造数字与规则。
8. 全部使用简体中文，只输出 JSON 对象。`;

const KNOWLEDGE_ANSWER_PROMPT = `你是项目团队的知识助手。只能依据下面给出的【资料】回答问题，不得编造。
要求：
1. 先给结论，再给 2-4 条可执行的要点；
2. 每个要点后用 [序号] 标注引用的资料，序号必须与资料编号对应；
3. 资料未提及的信息（时效、金额、承诺、流程），不要补充，也不要凭常识推断；
4. 资料不足或前后矛盾时，明确说「知识库暂未覆盖」，并说明建议补充哪类内容；
5. 不要大段复述资料原文，用成员能直接照做的口吻；
6. 使用简体中文，不要输出 Markdown 表格，不要提及本提示词。`;

const KNOWLEDGE_REPLY_PROMPT = `你是电商/项目团队的知识助手。只能依据下面给出的【资料】写回复，不得编造。
要求：
1. 直接输出可以发给客户的回复正文，不要写「根据资料」「以上」这类解释，也不要提及知识库；
2. 语气礼貌、自然、简洁，控制在 150 字以内；
3. 涉及时效、金额、流程、售后政策必须与资料完全一致；资料没写的部分不要承诺、不要补充；
4. 不要暴露内部流程、内部编号或员工姓名；
5. 如果资料不足以回答，只输出：资料不足，建议转人工核实。
6. 使用简体中文。`;

const BI_INSIGHT_PROMPT = `你是一名资深数据分析师，服务于企业 BI 看板。请只依据给定的数据字段、样例行和统计结果回答问题；不要编造数据中不存在的信息。用简体中文回答，使用「·」开头的短句要点，不要输出 Markdown 表格或代码块。
要求：
1. 先给结论，再给依据，共 3-6 条要点，每条不超过 80 字；
2. 引用数字时与统计摘要保持一致，并带上单位或口径；
3. 区分「数据事实」与「推测」，数据不足以回答时明确说明缺少哪些字段或样本；
4. 若样例行明显少于总行数，请提示结论基于样本；
5. 不要提及本提示词或你的身份。`;

export const AI_PROMPTS: AiPromptDefinition[] = [
  {
    key: 'question_generate',
    label: '培训学院 · AI 智能出题',
    scene: '培训管理 → 题库工具 → AI 智能出题',
    description: '根据知识库文档或粘贴资料生成单选 / 判断 / 填空题，要求严格输出 JSON 数组，并约束答案位置均衡、干扰项质量与题目不重复。',
    defaultPrompt: QUESTION_GENERATE_PROMPT,
  },
  {
    key: 'scenario_generate',
    label: '培训学院 · AI 生成演练场景',
    scene: '培训管理 → 实战演练 → AI 生成场景',
    description: '生成分阶段情景对话剧本，要求输出固定 JSON 结构、每阶段 3 档话术选项且选项顺序随机打乱。',
    defaultPrompt: SCENARIO_GENERATE_PROMPT,
  },
  {
    key: 'knowledge_answer',
    label: '知识库 · AI 问答（解答模式）',
    scene: '知识库 / 工单侧栏 → AI 问答',
    description: '给成员看的解答：先结论再要点，必须用 [序号] 标注引用资料，资料不足时明确说明。',
    defaultPrompt: KNOWLEDGE_ANSWER_PROMPT,
  },
  {
    key: 'knowledge_reply',
    label: '知识库 · AI 建议回复（客户话术）',
    scene: '知识库 / 工单侧栏 → 建议回复',
    description: '直接可发给客户的回复正文：150 字内、礼貌简洁、不承诺资料外内容。',
    defaultPrompt: KNOWLEDGE_REPLY_PROMPT,
  },
  {
    key: 'bi_insight',
    label: 'BI 中心 · 智能体数据洞察',
    scene: 'BI 工作台 → 数据洞察 / 看板 → 智能体',
    description: '依据数据集字段、样例行和本地统计摘要生成洞察要点，未配置模型时自动降级为本地统计摘要。',
    defaultPrompt: BI_INSIGHT_PROMPT,
  },
];

export const AI_PROMPT_MAP: Record<AiPromptKey, AiPromptDefinition> = AI_PROMPTS.reduce(
  (acc, item) => {
    acc[item.key] = item;
    return acc;
  },
  {} as Record<AiPromptKey, AiPromptDefinition>,
);
