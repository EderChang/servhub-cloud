/**
 * 培训学院内置内容（初始化种子数据）
 * 业务文案面向项目交付真实场景；上线后可在管理端继续维护，
 * 本文件仅作为首次部署的基础内容底座。
 */

export interface SeedLesson {
  slug: string;
  title: string;
  summary: string;
  kind: 'reading' | 'video' | 'dialogue' | 'quiz';
  durationMin: number;
  xpReward: number;
  content: string; // HTML
}

export interface SeedCourse {
  slug: string;
  title: string;
  summary: string;
  category: string;
  level: number;
  skills: string[];
  objectives: string[];
  icon: string;
  color: string;
  lessons: SeedLesson[];
}

const h = (heading: string, ...paras: string[]) =>
  `<h3>${heading}</h3>${paras.map((p) => `<p>${p}</p>`).join('')}`;

export const SEED_COURSES: SeedCourse[] = [
  {
    slug: 'cs-101',
    title: '项目成员职业认知与服务礼仪',
    summary: '从职业价值、行业全景到声音礼仪与正面表达，帮助新人建立专业服务形象，是进入项目岗位的第一门必修课。',
    category: '基础必修',
    level: 1,
    skills: ['沟通表达'],
    objectives: ['理解项目岗位的职业价值与发展路径', '掌握声音礼仪三要素', '能用正面表达替换常见服务禁语'],
    icon: 'headset',
    color: '#1677ff',
    lessons: [
      {
        slug: 'cs-101-01',
        title: '项目成员的价值与职业发展路径',
        summary: '项目成员不是"接电话的"，而是企业与客户之间的信任枢纽。',
        kind: 'video',
        durationMin: 12,
        xpReward: 20,
        content: h(
          '为什么项目成员很重要',
          '项目成员是客户接触企业的"第一人"与"最后一人"。一次好的服务能挽回流失客户，一次糟糕的服务可能直接引发投诉升级。对 BPO 项目而言，项目交付质量直接决定续约率。',
          '项目成员的核心价值：解决问题、传递温度、反馈情报。一线发现的共性问题往往是最宝贵的产品改进线索。',
        ) + h(
          '职业发展路径',
          '典型路径：项目专员 → 资深成员 → 组长/质检 → 培训导师/运营 → 客户成功/项目总监。每一步的能力要求都会写在《培训学院》的分级课程里，跟着学即可。',
        ),
      },
      {
        slug: 'cs-101-02',
        title: 'BPO 行业全景与典型服务场景',
        summary: '了解行业与项目类型，理解自己每天处理的是哪一类业务。',
        kind: 'video',
        durationMin: 15,
        xpReward: 20,
        content: h(
          'BPO 行业全景',
          'BPO（业务流程外包）指企业把服务、售后、营销等非核心流程委托给专业服务商。常见项目类型包括：电商售前售后、金融催收、技术支持、政务热线等。',
          '不同项目的考核侧重不同：电商看首解率与响应速度，金融看合规，技术支持看一次解决率。入职后请先弄清自己项目的主考核指标。',
        ) + h(
          '典型服务场景',
          '咨询类（发票/物流/规则）、故障类（页面异常/无法登录）、纠纷类（退款/赔付）、升级类（威胁投诉/涉媒）。不同场景对应不同的处理话术与升级路径，后续课程逐一展开。',
        ),
      },
      {
        slug: 'cs-101-03',
        title: '声音礼仪：语气、语速与微笑训练',
        summary: '客户看不见你的表情，但听得见你的微笑。',
        kind: 'dialogue',
        durationMin: 18,
        xpReward: 30,
        content: h(
          '声音三要素',
          '语速：每分钟 180-220 字为宜，客户年长或焦虑时主动放慢。音量：以客户"听得清但不刺耳"为准。语调：句尾微微上扬传递积极态度，避免平直呆板。',
          '微笑训练：开口前先扬起嘴角，声音会自然变得亲和。这是可以刻意练习的肌肉记忆。',
        ) + h(
          '自检方法',
          '每天挑一段自己的通话录音回听，问三个问题：语速是否偏快？句尾是否下沉？有没有不耐烦的语气词？坚持两周即可明显改善。',
        ),
      },
      {
        slug: 'cs-101-04',
        title: '服务禁语与正面表达转换',
        summary: '同一件事，换个说法，客户的感受完全不同。',
        kind: 'reading',
        durationMin: 10,
        xpReward: 15,
        content: h(
          '禁语 → 正面表达 对照',
          '× 不归我管 → √ 这件事我帮您转到对应的同事那里，请稍等。<br/>× 你听我说 → √ 我理解您的意思，同时还有个信息补充给您。<br/>× 这不行 → √ 可以这样做：……<br/>× 系统就这样 → √ 系统目前的规则是……，我能帮您争取的是……',
        ) + h(
          '转换公式',
          '正面表达 = 给出下一步动作 + 表达协助意愿。即使无法直接解决，也要"接住"客户，而不是把客户推走。',
        ),
      },
      {
        slug: 'cs-101-05',
        title: '随堂测：服务礼仪规范',
        summary: '检验本课程所学，通过后计入课程进度。',
        kind: 'quiz',
        durationMin: 8,
        xpReward: 25,
        content: h('随堂测说明', '本课时为随堂测验入口，请前往「在线练习」按课程《项目成员职业认知与服务礼仪》筛选题目作答，正确率达 80% 以上即视为通过。'),
      },
    ],
  },
  {
    slug: 'cs-102',
    title: '服务沟通基础话术',
    summary: '围绕接待开场、倾听记录、提问与复述确认四大基本功，逐句拆解标准话术，让沟通一开口就专业。',
    category: '基础必修',
    level: 1,
    skills: ['沟通表达'],
    objectives: ['掌握开场三句话标准', '学会复述确认技巧', '能区分开放式与封闭式提问'],
    icon: 'chat',
    color: '#1677ff',
    lessons: [
      {
        slug: 'cs-102-01',
        title: '标准开场白：三句话留住客户',
        summary: '问候、报身份、问需求——开场三要素。',
        kind: 'dialogue',
        durationMin: 15,
        xpReward: 30,
        content: h(
          '开场三句话',
          '第一句问候："您好，很高兴为您服务。"<br/>第二句报身份："我是客策 ServHub 的项目成员，工号 8001。"<br/>第三句问需求："请问有什么可以帮您？"',
          '报身份既便于客户核实，也带来专业感。三句话要在 10 秒内完成，拖沓的开场会放大客户等待的负面情绪。',
        ),
      },
      {
        slug: 'cs-102-02',
        title: '倾听与记录：抓住客户核心诉求',
        summary: '先听完，再动笔；边听边抓关键词。',
        kind: 'video',
        durationMin: 12,
        xpReward: 20,
        content: h(
          '倾听三步',
          '1. 不打断：让客户把第一段完整说完，情绪类来电尤其如此。<br/>2. 抓关键词：时间、订单号、金额、诉求动词（要退/要修/要赔）。<br/>3. 复述记录：用一句话同步"您遇到的是……对吗？"。',
        ) + h(
          '为什么要记录',
          '重复来电客户最反感"重新陈述一遍"。首通就写清工单摘要，后续接手人无需客户再讲，首解体验立刻提升。',
        ),
      },
      {
        slug: 'cs-102-03',
        title: '提问技巧：开放式与封闭式',
        summary: '用开放式收集信息，用封闭式确认结论。',
        kind: 'video',
        durationMin: 14,
        xpReward: 20,
        content: h(
          '两种提问',
          '开放式："能具体说说当时的情况吗？"——用于发散信息、了解背景。<br/>封闭式："您是 10 月 8 日下的单，对吗？"——用于确认事实、收窄范围。',
          '诊断诉求时先用开放式铺开，再用封闭式锁定。全程只问封闭式会显得像审讯，全程开放式则效率低下。',
        ),
      },
      {
        slug: 'cs-102-04',
        title: '复述确认：让客户感到被理解',
        summary: '复述确认（Paraphrasing）是沟通基本功中的基本功。',
        kind: 'dialogue',
        durationMin: 16,
        xpReward: 30,
        content: h(
          '复述确认模板',
          '"我确认一下，您遇到的是【事实】，对吗？您希望的是【诉求】，我理解得对吗？"',
          '复述确认有两个作用：一是确保信息理解一致，避免做错方向；二是让客户感到被倾听，情绪自然降温。每次接到模糊诉求时务必使用。',
        ),
      },
      {
        slug: 'cs-102-05',
        title: '随堂测：沟通基础',
        summary: '检验本课程所学，通过后计入课程进度。',
        kind: 'quiz',
        durationMin: 8,
        xpReward: 25,
        content: h('随堂测说明', '本课时为随堂测验入口，请前往「在线练习」按课程《服务沟通基础话术》筛选题目作答，正确率达 80% 以上即视为通过。'),
      },
    ],
  },
  {
    slug: 'cs-103',
    title: '工单系统操作实务',
    summary: '以真实工单为例讲透创建、流转、升级与关闭全生命周期，掌握字段规范与优先级判定，减少无效流转。',
    category: '基础必修',
    level: 1,
    skills: ['流程规范'],
    objectives: ['掌握工单全生命周期', '能独立判定工单优先级', '理解"假闭环"的危害'],
    icon: 'ticket',
    color: '#52c41a',
    lessons: [
      {
        slug: 'cs-103-01',
        title: '工单全生命周期：创建到关闭',
        summary: '受理定级 → 处理答复 → 回访确认 → 客户确认后关闭。',
        kind: 'video',
        durationMin: 16,
        xpReward: 20,
        content: h(
          '四个环节',
          '受理：创建工单、判定优先级、写清摘要。<br/>处理：按 SLA 时限跟进，每一步把进展同步客户。<br/>回访：确认问题是否真正解决，收集满意度。<br/>关闭：以客户确认为准，不得自行关闭。',
        ) + h(
          '假闭环的危害',
          '客户没确认就关单 = 假闭环，会直接触发重复来电与升级投诉。关闭前必须获得客户明确确认或超时无异议。',
        ),
      },
      {
        slug: 'cs-103-02',
        title: '字段规范与优先级判定',
        summary: 'P1-P3 的判定标准与字段填写规范。',
        kind: 'reading',
        durationMin: 12,
        xpReward: 15,
        content: h(
          '优先级判定',
          'P1（最高）：影响客户核心业务运行、涉资金/安全/大面积故障，需立即响应。<br/>P2（高）：影响客户正常使用但有替代方案。<br/>P3（普通）：常规咨询与建议。',
        ) + h(
          '字段规范',
          '摘要 = 客户身份 + 事件 + 诉求；描述必须包含时间、订单号、金额等可查证信息。模糊摘要会让后续接手人无法跟进，是无效流转的第一大原因。',
        ),
      },
      {
        slug: 'cs-103-03',
        title: '常见工单流转场景演练',
        summary: '转接、升级、跨部门协查的规范动作。',
        kind: 'dialogue',
        durationMin: 20,
        xpReward: 30,
        content: h(
          '规范转接',
          '转接 = 说明原因 + 同步上下文。先向客户说明转接原因与接手人，再把工单摘要同步给接手人，避免客户重复陈述。',
        ) + h(
          '升级流程',
          '升级信号：威胁投诉、涉媒涉众、重大赔付。发现即按高危工单流程上报主管，如实记录，隐瞒不报是重大流程违规。',
        ),
      },
      {
        slug: 'cs-103-04',
        title: '随堂测：工单规范',
        summary: '检验本课程所学，通过后计入课程进度。',
        kind: 'quiz',
        durationMin: 8,
        xpReward: 25,
        content: h('随堂测说明', '本课时为随堂测验入口，请前往「在线练习」按课程《工单系统操作实务》筛选题目作答，正确率达 80% 以上即视为通过。'),
      },
    ],
  },
  {
    slug: 'cs-201',
    title: '高效提问与需求诊断',
    summary: '学会用三层提问法穿透表面诉求，定位客户真实期望，把模糊问题拆成可执行的解决方案。',
    category: '进阶提升',
    level: 2,
    skills: ['沟通表达'],
    objectives: ['掌握三层提问法', '能把模糊需求拆解为可执行步骤'],
    icon: 'search',
    color: '#722ed1',
    lessons: [
      {
        slug: 'cs-201-01',
        title: '三层提问法：定位真实诉求',
        summary: '表象 → 原因 → 期望，逐层逼近真实诉求。',
        kind: 'video',
        durationMin: 15,
        xpReward: 25,
        content: h(
          '三层结构',
          '第一层问表象："具体是什么现象？"<br/>第二层问原因："这个问题是什么时候开始的？之前做过什么操作？"<br/>第三层问期望："您希望我们做到什么程度？"',
          '多数投诉的根源是期望错位。三层问完，真实诉求自然浮出水面，方案也就有了靶心。',
        ),
      },
      {
        slug: 'cs-201-02',
        title: '场景演练：模糊需求拆解',
        summary: '客户说"就是不好用"，怎么拆？',
        kind: 'dialogue',
        durationMin: 18,
        xpReward: 30,
        content: h(
          '演练示范',
          '客户："你们这个系统太难用了。"<br/>第一步（表象）："您指的是哪一步操作呢？方便描述一下您当时点了什么吗？"<br/>第二步（原因）："这个问题是今天才出现的，还是一直如此？"<br/>第三步（期望）："您希望我们怎么改进，或者说您希望达成什么效果？"',
          '把"不好用"拆成具体场景+原因+期望后，问题就从抱怨变成了可执行的需求。',
        ),
      },
      {
        slug: 'cs-201-03',
        title: '复杂咨询的结构化诊断',
        summary: '多问题交织时，先分类再逐个击破。',
        kind: 'video',
        durationMin: 16,
        xpReward: 25,
        content: h(
          '结构化诊断',
          '客户一口气提三个问题时：1. 先复述并列出问题清单；2. 和客户确认优先级（先解决哪个）；3. 逐个处理，每解决一个明确告知。',
          '切忌边听边答、跳跃处理，客户会感到混乱。结构化 = 让客户始终知道"现在在解决什么"。',
        ),
      },
      {
        slug: 'cs-201-04',
        title: '随堂测：需求诊断',
        summary: '检验本课程所学，通过后计入课程进度。',
        kind: 'quiz',
        durationMin: 10,
        xpReward: 30,
        content: h('随堂测说明', '本课时为随堂测验入口，请前往「在线练习」按课程《高效提问与需求诊断》筛选题目作答，正确率达 80% 以上即视为通过。'),
      },
    ],
  },
  {
    slug: 'cs-202',
    title: '客户情绪安抚实战',
    summary: '识别情绪信号，掌握共情表达三板斧与高压对话降温技巧，在情绪风暴中稳住对话节奏。',
    category: '进阶提升',
    level: 2,
    skills: ['情绪管理'],
    objectives: ['识别情绪失控前兆', '掌握共情三板斧', '学会高压对话降温'],
    icon: 'safety',
    color: '#fa8c16',
    lessons: [
      {
        slug: 'cs-202-01',
        title: '情绪信号识别：从语气到用词',
        summary: '重复强调、翻旧账、声调陡升是失控前兆。',
        kind: 'video',
        durationMin: 14,
        xpReward: 25,
        content: h(
          '信号分级',
          '轻度：语速变快、开始叹气。<br/>中度：出现"再说一遍""我最后说一次"等重复强调，或开始翻旧账。<br/>重度：咆哮、辱骂、威胁曝光。中度即应升级安抚并放缓节奏，重度按高危流程上报。',
        ),
      },
      {
        slug: 'cs-202-02',
        title: '共情表达三板斧',
        summary: '命名感受 + 表达帮助意愿；不说"别激动"。',
        kind: 'dialogue',
        durationMin: 16,
        xpReward: 30,
        content: h(
          '三板斧',
          '1. 命名感受："遇到这种情况，确实会让人生气。"<br/>2. 表达意愿："我来帮您处理。"<br/>3. 给出行动："我现在马上为您核查……"',
          '禁忌："您先别激动"（否定感受）、"这很常见"（淡化问题）、"按规定就是这样"（机械冰冷）。',
        ),
      },
      {
        slug: 'cs-202-03',
        title: '高压对话降温演练',
        summary: '先处理情绪，再处理事情。',
        kind: 'dialogue',
        durationMin: 22,
        xpReward: 35,
        content: h(
          '降温节奏',
          '第一步：暂停辩解，让客户说完（说完了才听得进话）。<br/>第二步：简短共情 + 复述核心诉求。<br/>第三步：给出可执行的第一步动作与时限。',
          '客户情绪激动时，先让TA说完是降温的第一步。争辩"谁对谁错"只会火上浇油。',
        ),
      },
      {
        slug: 'cs-202-04',
        title: '随堂测：情绪安抚',
        summary: '检验本课程所学，通过后计入课程进度。',
        kind: 'quiz',
        durationMin: 10,
        xpReward: 30,
        content: h('随堂测说明', '本课时为随堂测验入口，请前往「在线练习」按课程《客户情绪安抚实战》筛选题目作答，正确率达 80% 以上即视为通过。'),
      },
    ],
  },
  {
    slug: 'cs-203',
    title: '投诉处理与危机应对',
    summary: '以 LAST 法则为主线，覆盖退款纠纷、威胁升级等高频投诉场景，守住服务底线，化危为机。',
    category: '进阶提升',
    level: 2,
    skills: ['应急处置'],
    objectives: ['掌握 LAST 法则', '能识别高危升级信号', '学会给出"确定感"'],
    icon: 'safety',
    color: '#f5222d',
    lessons: [
      {
        slug: 'cs-203-01',
        title: '投诉处理 LAST 法则',
        summary: 'Listen 倾听 / Apologize 致歉 / Solve 解决 / Thank 感谢。',
        kind: 'video',
        durationMin: 18,
        xpReward: 25,
        content: h(
          '四步框架',
          'Listen：让客户把完整表述说完，不打断。<br/>Apologize：为遭遇真诚致歉（对事不对人）。<br/>Solve：给出方案与时限。<br/>Thank：感谢客户反馈，闭环收尾。',
          '顺序错了，共情就变成敷衍。先听完整，再致歉，然后才谈方案。',
        ),
      },
      {
        slug: 'cs-203-02',
        title: '场景演练：退款纠纷',
        summary: '同一故障两次维修未解决，客户要求退款。',
        kind: 'dialogue',
        durationMin: 20,
        xpReward: 35,
        content: h(
          '处理要点',
          '先致歉共情再核对信息；查证后给出明确处理依据（如"30 天内两次维修未解决，符合退款条件"）；方案要有金额、时限、跟进方式三要素。',
          '客户要的是"确定感"：什么时间、什么结果、谁来跟进。模糊承诺等于没有承诺。',
        ),
      },
      {
        slug: 'cs-203-03',
        title: '升级流程：何时转接专家坐席',
        summary: '涉媒涉众、重大赔付、超出授权即升级。',
        kind: 'reading',
        durationMin: 12,
        xpReward: 15,
        content: h(
          '高危四要素',
          '涉媒（媒体曝光）、涉众（群体投诉）、涉人身安全、涉大额资金。命中任一立即按高危流程上报主管与专项接口。',
        ) + h(
          '转接专家坐席的边界',
          '法务条款解读、重大赔付方案、跨部门复杂协查且超出一线授权时，转接专家坐席。转接前先收集完整信息，避免错误承诺。',
        ),
      },
      {
        slug: 'cs-203-04',
        title: '随堂测：投诉处理',
        summary: '检验本课程所学，通过后计入课程进度。',
        kind: 'quiz',
        durationMin: 10,
        xpReward: 30,
        content: h('随堂测说明', '本课时为随堂测验入口，请前往「在线练习」按课程《投诉处理与危机应对》筛选题目作答，正确率达 80% 以上即视为通过。'),
      },
    ],
  },
  {
    slug: 'cs-301',
    title: '售后全流程与升级处理',
    summary: '打通退换货、高危工单、回访关怀的售后全链路，用时效管理与升级路径守住每一张工单的闭环质量。',
    category: '进阶提升',
    level: 3,
    skills: ['流程规范', '产品知识'],
    objectives: ['掌握退换货时效管理', '理解回访与二次关怀设计'],
    icon: 'gift',
    color: '#13c2c2',
    lessons: [
      {
        slug: 'cs-301-01',
        title: '退换货全流程与时效管理',
        summary: '七天无理由的核心条件与各环节时限。',
        kind: 'video',
        durationMin: 18,
        xpReward: 30,
        content: h(
          '七天无理由要点',
          '签收后 7 日内 + 商品完好不影响二次销售，即可支持；特殊品类（生鲜、定制）除外需提前告知。答复发核时引用规则原文，避免"应该可以吧"式模糊答复。',
        ) + h(
          '时效管理',
          '退货审核 24h、退款 3 个工作日原路退回。主动告知时限节点，比被动等客户来催好十倍。',
        ),
      },
      {
        slug: 'cs-301-02',
        title: '高危工单识别与升级路径',
        summary: '识别即上报，如实记录。',
        kind: 'reading',
        durationMin: 14,
        xpReward: 20,
        content: h(
          '识别与上报',
          '客户提及 12315、媒体曝光、群体投诉、人身伤害或大额资金损失时，判定为高危工单：安抚后如实标注升级风险，按高危流程上报主管，隐瞒不报是重大流程违规。',
        ),
      },
      {
        slug: 'cs-301-03',
        title: '回访与二次关怀设计',
        summary: '主动回访是把差评变好评的关键。',
        kind: 'dialogue',
        durationMin: 16,
        xpReward: 30,
        content: h(
          '回访五步',
          '亮身份 → 确认问题是否恢复 → 解答新疑问 → 收集满意度评价 → 感谢配合并告知后续通道。',
          '对高危与投诉工单，第 3 天主动回访并附带补偿（如权益券），能把危机客户转化为回头客。',
        ),
      },
    ],
  },
  {
    slug: 'cs-302',
    title: '话术设计与知识库运营',
    summary: '把个人经验变成组织资产：知识库结构设计、高频话术沉淀、新人带教与话术萃取工作坊。',
    category: '专家精选',
    level: 3,
    skills: ['产品知识'],
    objectives: ['掌握知识库结构设计', '能组织话术萃取工作坊'],
    icon: 'book',
    color: '#2f54eb',
    lessons: [
      {
        slug: 'cs-302-01',
        title: '知识库结构设计与维护',
        summary: '知识库是活的，一线是缺陷的第一发现人。',
        kind: 'video',
        durationMin: 16,
        xpReward: 30,
        content: h(
          '结构与日清机制',
          '按"业务线 → 高频问题 → 标准话术 → 升级边界"四层组织。一线发现话术缺陷或新问题时应及时提交更新建议，"发现—提交—审核—发布"形成日清闭环，而非季度才更新一次。',
        ),
      },
      {
        slug: 'cs-302-02',
        title: '高频问题话术库建设',
        summary: '用数据找高频问题，用话术库统一口径。',
        kind: 'reading',
        durationMin: 14,
        xpReward: 20,
        content: h(
          '建设方法',
          '每月从工单系统拉出 Top 20 高频问题，逐条编写标准话术与禁忌表达，审核后入库。新人上岗前刷完高频 30 问，上手速度提升一倍。',
        ),
      },
      {
        slug: 'cs-302-03',
        title: '新人带教与话术萃取工作坊',
        summary: '把老员工的隐性经验变成显性话术。',
        kind: 'video',
        durationMin: 20,
        xpReward: 35,
        content: h(
          '萃取工作坊',
          '每期围绕一个主题（如投诉降温），请绩优员工复盘真实录音，主持人按"场景 → 动作 → 话术"模板记录，会后 48 小时内审核入库。三次工作坊即可沉淀一套实战话术手册。',
        ),
      },
    ],
  },
  {
    slug: 'cs-401',
    title: '项目数据分析与团队管理',
    summary: '读懂首解率、满意度与人力成本，用数据驱动排班与改进，掌握绩效面谈与团队改进计划方法。',
    category: '专家精选',
    level: 4,
    skills: ['流程规范'],
    objectives: ['读懂核心服务指标', '掌握绩效面谈方法'],
    icon: 'chart',
    color: '#eb2f96',
    lessons: [
      {
        slug: 'cs-401-01',
        title: '核心指标：首解率 / 满意度 / 一次解决率',
        summary: '指标定义决定改进方向。',
        kind: 'video',
        durationMin: 18,
        xpReward: 35,
        content: h(
          '三个指标',
          '首解率（FCR）：客户第一次进线即得到解决的比例，与重复来电率负相关，是效率与体验的核心指标。<br/>满意度（CSAT）：服务结束后客户评价。<br/>NPS：推荐者占比 − 贬损者占比（7-8 分被动者不计入）。',
        ),
      },
      {
        slug: 'cs-401-02',
        title: '排班与人力成本测算',
        summary: '话务量预测 → 人员配置 → 成本测算。',
        kind: 'reading',
        durationMin: 16,
        xpReward: 25,
        content: h(
          '测算思路',
          '以历史话务量预测未来周期业务量，按人均产能与覆盖率倒推排班人数，再叠加薪酬、社保、场地等成本项得到单人成本。ServHub 的 HRMS 与成本测算中心已内置该模型。',
        ),
      },
      {
        slug: 'cs-401-03',
        title: '绩效面谈与改进计划',
        summary: '面谈谈数据与行为，不谈人。',
        kind: 'dialogue',
        durationMin: 22,
        xpReward: 40,
        content: h(
          '面谈结构',
          '1. 亮数据：本期指标与团队均值对比。<br/>2. 找行为：数据背后的具体行为（如摘要不完整导致流转慢）。<br/>3. 定计划：两周改进项 + 复查时间。<br/>4. 给支持：陪听、话术卡、导师带教。',
          '只批评不给出路的面谈，结果是员工流失而不是绩效提升。',
        ),
      },
    ],
  },
  {
    slug: 'cs-402',
    title: '服务体验设计与 NPS 提升',
    summary: '用客户旅程地图定位关键触点，解读 NPS 数据形成改进闭环，设计令人记住的峰值服务时刻。',
    category: '专家精选',
    level: 4,
    skills: ['沟通表达'],
    objectives: ['能绘制客户旅程地图', '理解峰终定律并应用于服务设计'],
    icon: 'star',
    color: '#faad14',
    lessons: [
      {
        slug: 'cs-402-01',
        title: '客户旅程地图与服务触点',
        summary: '从进线到闭环，客户经历了什么。',
        kind: 'video',
        durationMin: 20,
        xpReward: 35,
        content: h(
          '旅程地图',
          '按"进线 → 等待 → 描述问题 → 处理 → 结果 → 回访"绘制客户情绪曲线，找出情绪低谷的触点（通常是等待与重复陈述）优先改进。',
        ),
      },
      {
        slug: 'cs-402-02',
        title: 'NPS 数据解读与改进闭环',
        summary: '先分类贬损者，再归因改进。',
        kind: 'reading',
        durationMin: 16,
        xpReward: 25,
        content: h(
          '改进闭环',
          'NPS = 推荐者(9-10分)占比 − 贬损者(0-6分)占比。对贬损者逐个回访归因，把原因归类为产品/流程/态度三类，每月输出 Top 3 改进项并跟踪到闭环。',
        ),
      },
      {
        slug: 'cs-402-03',
        title: '服务剧本与峰值时刻设计',
        summary: '峰终定律：记忆由峰值与终值决定。',
        kind: 'video',
        durationMin: 18,
        xpReward: 35,
        content: h(
          '峰值设计',
          '客户对服务的记忆取决于峰值时刻与结束时刻的体验。设计好"问题解决瞬间"（如主动补偿）和"结束收尾"（如短信凭证+祝福），满意度会显著提升，而不必追求每分钟完美。',
        ),
      },
    ],
  },
];

/** 能力标签 */
export const SEED_SKILLS = ['沟通表达', '产品知识', '流程规范', '情绪管理', '应急处置'];

/** 经验等级 */
export const XP_LEVELS = [
  { level: 1, name: '见习成员', min: 0 },
  { level: 2, name: '正式成员', min: 100 },
  { level: 3, name: '资深成员', min: 300 },
  { level: 4, name: '项目组长', min: 600 },
  { level: 5, name: '培训导师', min: 1000 },
  { level: 6, name: '首席服务官', min: 1600 },
];

/** 学习路径目标 */
export const PATH_GOALS = [
  { id: 'newbie', name: '新人快速上手', desc: '入职 0-3 个月，掌握标准服务流程与基础话术' },
  { id: 'complaint', name: '投诉处理专家', desc: '专攻高难度沟通，成为团队疑难工单终结者' },
  { id: 'efficiency', name: '效率与质量提升', desc: '提升首解率与一次性解决能力' },
  { id: 'manage', name: '管理储备培养', desc: '面向组长 / 主管的管理能力储备' },
];

/** 成就徽章定义 */
export const BADGES = [
  { key: 'lesson1', name: '破茧第一课', desc: '完成第 1 个课时', tier: 'bronze' },
  { key: 'lesson10', name: '十课之约', desc: '累计完成 10 个课时', tier: 'bronze' },
  { key: 'course1', name: '学有所成', desc: '完整学完 1 门课程', tier: 'silver' },
  { key: 'practice50', name: '百炼成钢', desc: '累计练习 50 道题', tier: 'silver' },
  { key: 'perfect', name: '完美一练', desc: '单次练习正确率 100%（不少于 5 题）', tier: 'silver' },
  { key: 'exam', name: '初试锋芒', desc: '通过任意一场认证考试', tier: 'silver' },
  { key: 'exam90', name: '出类拔萃', desc: '认证考试取得 90 分及以上', tier: 'gold' },
  { key: 'train3', name: '实战之星', desc: '任意场景训练获得三星评价', tier: 'gold' },
  { key: 'trainall', name: '全场景通关', desc: '全部训练场景达到二星及以上', tier: 'gold' },
  { key: 'xp500', name: '日积月累', desc: '累计经验达到 500', tier: 'gold' },
  { key: 'post', name: '初试啼声', desc: '发布第一篇社区帖子', tier: 'bronze' },
  { key: 'popular', name: '备受欢迎', desc: '单篇帖子获得 10 个赞', tier: 'gold' },
];

export interface SeedQuestion {
  type: 'single' | 'judge' | 'fill';
  stem: string;
  options: Array<{ key: string; text: string }>;
  answer: string;
  explanation: string;
  difficulty: number;
  skillTag: string;
}

/** 34 题基础题库（approved 直接可用） */
export const SEED_QUESTIONS: SeedQuestion[] = [
  { type: 'single', stem: '接听客户来电时，规范的开场方式是：', options: [{ key: 'A', text: '直接问"什么事？"，提高效率' }, { key: 'B', text: '先报出企业/项目名称与工号，再询问客户需求' }, { key: 'C', text: '等客户先开口，避免打断' }, { key: 'D', text: '先寒暄天气拉近距离' }], answer: 'B', explanation: '标准开场三要素：问候、报身份（企业+工号）、询问需求，既专业又便于客户核实身份。', difficulty: 1, skillTag: '沟通表达' },
  { type: 'single', stem: '客户表达诉求含糊不清时，成员首先应该：', options: [{ key: 'A', text: '按自己的理解直接处理' }, { key: 'B', text: '请客户"说重点"' }, { key: 'C', text: '复述自己的理解并向客户确认' }, { key: 'D', text: '转接给其他同事' }], answer: 'C', explanation: '复述确认（Paraphrasing）能让客户感到被倾听，同时确保信息理解一致，是沟通基本功。', difficulty: 1, skillTag: '沟通表达' },
  { type: 'single', stem: '"这不归我管，你问别人去"属于服务禁语，更恰当的正面表达是：', options: [{ key: 'A', text: '这件事我帮您转到对应的同事那里，请稍等' }, { key: 'B', text: '我不管这块业务' }, { key: 'C', text: '你打错电话了' }, { key: 'D', text: '谁受理的你找谁' }], answer: 'A', explanation: '正面表达 = 给出下一步动作 + 表达协助意愿，即使无法直接解决也要"接住"客户。', difficulty: 1, skillTag: '沟通表达' },
  { type: 'single', stem: '服务结束时的规范结束语应包含：', options: [{ key: 'A', text: '请求客户给五星好评' }, { key: 'B', text: '确认事项是否解决 + 感谢来电 + 欢迎再次咨询' }, { key: 'C', text: '直接挂断节省时长' }, { key: 'D', text: '提醒客户不要重复来电' }], answer: 'B', explanation: '结束语三要素：确认闭环、感谢、欢迎再次咨询，让服务有温度地收尾。', difficulty: 1, skillTag: '沟通表达' },
  { type: 'single', stem: '以下工单中，应判定为 P1（最高优先级）的是：', options: [{ key: 'A', text: '客户咨询发票抬头修改' }, { key: 'B', text: '客户反馈产品页面无法访问，影响其线上营业' }, { key: 'C', text: '客户催促物流，要求今日送达' }, { key: 'D', text: '客户建议增加夜间服务' }], answer: 'B', explanation: 'P1 判定标准：影响客户核心业务运行、涉及资金/安全/大面积故障，需立即响应。', difficulty: 1, skillTag: '流程规范' },
  { type: 'single', stem: '项目工单可以执行"关闭"操作的前提是：', options: [{ key: 'A', text: '处理人自己认为已解决' }, { key: 'B', text: '客户明确确认问题已解决或超时无异议' }, { key: 'C', text: '工单创建满 24 小时' }, { key: 'D', text: '主管口头同意' }], answer: 'B', explanation: '工单关闭必须以客户确认为准，未经确认不得关闭，避免"假闭环"。', difficulty: 1, skillTag: '流程规范' },
  { type: 'single', stem: '关于来电转接，下列做法正确的是：', options: [{ key: 'A', text: '直接盲转，节省时间' }, { key: 'B', text: '先向客户说明转接原因与接手人，并同步工单摘要后再转' }, { key: 'C', text: '让客户自己重新拨打' }, { key: 'D', text: '挂断后由同事回拨' }], answer: 'B', explanation: '规范转接 = 说明原因 + 同步上下文，避免客户重复陈述，降低服务断点。', difficulty: 1, skillTag: '流程规范' },
  { type: 'single', stem: '客户购买的商品已签收 5 天，申请"七天无理由退货"，以下说法正确的是：', options: [{ key: 'A', text: '已签收不能退' }, { key: 'B', text: '商品完好且不影响二次销售的，支持七天无理由退货' }, { key: 'C', text: '需要提供质量问题证明才能退' }, { key: 'D', text: '只能换货不能退货' }], answer: 'B', explanation: '七天无理由的核心条件：签收后 7 日内 + 商品完好不影响二次销售；特殊品类除外需提前告知。', difficulty: 1, skillTag: '产品知识' },
  { type: 'single', stem: '关于运费险，正确的是：', options: [{ key: 'A', text: '退货成功后运费险自动理赔到付款账户' }, { key: 'B', text: '所有商品都自带运费险' }, { key: 'C', text: '运费险赔付金额固定为 10 元' }, { key: 'D', text: '超过 90 天理赔有效期仍可赔付' }], answer: 'A', explanation: '退货成功后运费险自动理赔至原支付账户；不同保单额度与有效期不同，需按保单条款答复。', difficulty: 1, skillTag: '产品知识' },
  { type: 'single', stem: '客户语速快、音量高、频繁打断你说话，最合适的应对是：', options: [{ key: 'A', text: '提高音量压制对方' }, { key: 'B', text: '暂停辩解，先让客户说完并用简短共情回应' }, { key: 'C', text: '直接转接主管' }, { key: 'D', text: '按流程念标准话术' }], answer: 'B', explanation: '客户情绪激动时，先处理情绪再处理事情：让TA说完是降温的第一步。', difficulty: 1, skillTag: '情绪管理' },
  { type: 'single', stem: '【情景】客户进线第一句话就是："你们到底怎么回事？昨天说今天解决，现在还没人联系我！"此时最优先的动作是：', options: [{ key: 'A', text: '解释昨天的承诺是另一位同事说的' }, { key: 'B', text: '先致歉并承接："让您久等了，我现在就跟您核对处理进度"' }, { key: 'C', text: '请客户提供工单号再说话' }, { key: 'D', text: '说明最近业务量大，请谅解' }], answer: 'B', explanation: '先致歉承接情绪，再核对信息；推诿和找借口都会火上浇油。', difficulty: 1, skillTag: '应急处置' },
  { type: 'single', stem: '"三层提问法"的正确层次顺序是：', options: [{ key: 'A', text: '期望 → 原因 → 表象' }, { key: 'B', text: '表象 → 原因 → 期望' }, { key: 'C', text: '原因 → 表象 → 期望' }, { key: 'D', text: '表象 → 期望 → 原因' }], answer: 'B', explanation: '先问清表面现象，再挖背后的原因，最后确认客户期望的结果，逐层逼近真实诉求。', difficulty: 2, skillTag: '沟通表达' },
  { type: 'single', stem: '投诉处理 LAST 法则中，四个字母依次代表：', options: [{ key: 'A', text: 'Listen 倾听 / Apologize 致歉 / Solve 解决 / Thank 感谢' }, { key: 'B', text: 'Look 观查 / Ask 提问 / Say 表达 / Tell 告知' }, { key: 'C', text: 'Limit 限制 / Action 行动 / Support 支持 / Track 跟踪' }, { key: 'D', text: 'Listen 倾听 / Argue 争辩 / Solve 解决 / Track 跟踪' }], answer: 'A', explanation: 'LAST：倾听 → 致歉 → 解决 → 感谢，是投诉处理的通用框架。', difficulty: 2, skillTag: '应急处置' },
  { type: 'single', stem: '以下哪句是恰当的共情表达？', options: [{ key: 'A', text: '"这真的很常见，很多人都遇到过"' }, { key: 'B', text: '"遇到这种情况，确实会让人生气，我来帮您处理"' }, { key: 'C', text: '"您先别激动，激动解决不了问题"' }, { key: 'D', text: '"按规定就是这样的"' }], answer: 'B', explanation: '共情 = 命名对方感受 + 表达帮助意愿；"别激动""很常见"会否定或淡化客户感受。', difficulty: 2, skillTag: '情绪管理' },
  { type: 'single', stem: '【情景】客户情绪激动，反复要求"让你们领导接电话"。更妥当的做法是：', options: [{ key: 'A', text: '直接转接领导，让领导处理' }, { key: 'B', text: '先表达重视并了解核心诉求，告知升级通道与时限，同时同步主管介入' }, { key: 'C', text: '拒绝并告知领导不会接客户电话' }, { key: 'D', text: '假装转接后自己继续接听' }], answer: 'B', explanation: '既要给客户"被重视"的升级出口，也要先收集诉求信息；盲目转接会把矛盾上移。', difficulty: 2, skillTag: '应急处置' },
  { type: 'single', stem: '客户在通话中表示"再不解决就打 12315 / 发视频曝光"，成员应：', options: [{ key: 'A', text: '当作没听见，继续正常流程' }, { key: 'B', text: '安抚后在工单中如实标注升级风险，并按高危工单流程上报' }, { key: 'C', text: '威胁客户这样做对他没好处' }, { key: 'D', text: '直接挂断避免被录音' }], answer: 'B', explanation: '升级风险信号必须如实记录并触发高危流程，隐瞒不报是重大流程违规。', difficulty: 2, skillTag: '流程规范' },
  { type: 'single', stem: '电话中客户长时间沉默，较好的处理方式是：', options: [{ key: 'A', text: '立即挂断' }, { key: 'B', text: '耐心等待 3-5 秒后温和询问："请问您还有什么顾虑，或者需要我补充什么信息吗？"' }, { key: 'C', text: '不停说话填充沉默' }, { key: 'D', text: '转接其他同事' }], answer: 'B', explanation: '沉默常代表犹豫或有顾虑，主动邀请表达比填充沉默更有效。', difficulty: 2, skillTag: '沟通表达' },
  { type: 'single', stem: '以下哪种信号提示客户情绪已接近失控临界点？', options: [{ key: 'A', text: '语速变慢，开始叹气' }, { key: 'B', text: '出现"再说一遍""我最后说一次"等重复强调，或开始翻旧账' }, { key: 'C', text: '客户主动询问处理进度' }, { key: 'D', text: '客户语气平稳地提出新问题' }], answer: 'B', explanation: '重复强调、翻旧账、声调陡升是失控前兆，应立即升级安抚并放缓节奏。', difficulty: 2, skillTag: '情绪管理' },
  { type: 'single', stem: '【情景】客户一周内第三次来电催同一张工单，开场就说"别再让我重复一遍了！"。最佳开场是：', options: [{ key: 'A', text: '"抱歉让您再次来电，我已经看过您前面的记录，是关于物流异常的催单，对吗？"' }, { key: 'B', text: '"您把单号再说一遍。"' }, { key: 'C', text: '"这次一定给您解决，您放心。"' }, { key: 'D', text: '"系统里都有记录，不用重复的。"' }], answer: 'A', explanation: '重复来电客户最反感"重新陈述"；主动同步已有记录 = 展示已跟进 + 节省客户时间。', difficulty: 2, skillTag: '沟通表达' },
  { type: 'single', stem: '"峰终定律"对成员服务的启示是：', options: [{ key: 'A', text: '服务过程的每分钟都必须完美' }, { key: 'B', text: '客户对服务的记忆取决于峰值时刻与结束时刻的体验' }, { key: 'C', text: '开场最重要，结尾可以省略' }, { key: 'D', text: '只需在客户投诉时才需要努力' }], answer: 'B', explanation: '峰终定律：记忆由峰值与终值决定。设计好"问题解决瞬间"和"结束收尾"能大幅提升满意度。', difficulty: 2, skillTag: '沟通表达' },
  { type: 'single', stem: '【情景】68 岁的阿姨反复说"我学不会这个APP，你们太复杂了"。更妥当的回应是：', options: [{ key: 'A', text: '"很简单的，您多试几次就会了"' }, { key: 'B', text: '"阿姨，我一步一步带您操作，现在屏幕最下面有一排字，您看到"我的"两个字了吗？"' }, { key: 'C', text: '"让家里年轻人帮您弄一下。"' }, { key: 'D', text: '"建议您去线下营业厅办理。"' }], answer: 'B', explanation: '对年长客户：放慢节奏、一次一个指令、用具象指位（"最下面一排"）代替抽象菜单名。', difficulty: 2, skillTag: '沟通表达' },
  { type: 'single', stem: '"首解率（First Contact Resolution）"的准确定义是：', options: [{ key: 'A', text: '首次响应用户来电的比例' }, { key: 'B', text: '客户首次进线即解决问题的比例' }, { key: 'C', text: '首次通话时长内挂机的比例' }, { key: 'D', text: '一次工单闭环的比例' }], answer: 'B', explanation: '首解率 = 客户第一次进线就得到解决的比例，是效率与体验的核心指标，与重复来电率负相关。', difficulty: 3, skillTag: '流程规范' },
  { type: 'single', stem: 'NPS（净推荐值）的计算方法是：', options: [{ key: 'A', text: '推荐者比例 − 贬损者比例' }, { key: 'B', text: '满意度评分的平均值' }, { key: 'C', text: '好评数 ÷ 总评价数' }, { key: 'D', text: '复购客户占比' }], answer: 'A', explanation: 'NPS = 推荐者(9-10分)占比 − 贬损者(0-6分)占比；7-8 分为被动者不计入公式。', difficulty: 3, skillTag: '流程规范' },
  { type: 'single', stem: '以下哪种情况应立即识别为"高危工单"并升级？', options: [{ key: 'A', text: '客户咨询会员积分规则' }, { key: 'B', text: '客户提及媒体曝光、群体投诉、人身伤害或大额资金损失' }, { key: 'C', text: '客户催促物流' }, { key: 'D', text: '客户要求更换对接成员' }], answer: 'B', explanation: '涉媒、涉众、涉人身安全、涉大额资金是高危四要素，须立即按升级路径上报。', difficulty: 3, skillTag: '应急处置' },
  { type: 'single', stem: '【情景】大客户在续约谈判中说："今年投诉率不降反升，服务没提升还涨价，说得过去吗？"作为客户经理，最佳回应是：', options: [{ key: 'A', text: '"投诉率受大环境影响，不全是我们的问题"' }, { key: 'B', text: '"您反馈的数据我记下了，这确实是我们去年的短板，今天带来的改进方案里，投诉类工单已纳入 SLA 考核"' }, { key: 'C', text: '"各家的投诉率其实都差不多"' }, { key: 'D', text: '"那您觉得多少价格合适？"' }], answer: 'B', explanation: '先认领问题（不甩锅），再给出可验证的改进承诺（SLA），把谈判拉回价值而非价格。', difficulty: 3, skillTag: '沟通表达' },
  { type: 'single', stem: '下列哪种情形应当转接"专家坐席"而不是继续自行处理？', options: [{ key: 'A', text: '客户咨询常规退换货流程' }, { key: 'B', text: '涉及法务条款解读、重大赔付方案或跨部门复杂协查且超出授权范围' }, { key: 'C', text: '客户询问营业时间' }, { key: 'D', text: '客户修改收货地址' }], answer: 'B', explanation: '超出一线授权与专业边界（法务、重大赔付、复杂协查）时应及时转接专家，避免错误承诺。', difficulty: 3, skillTag: '流程规范' },
  { type: 'single', stem: '【情景】客户在电话中表示"我已经约了电视台的记者，明天就曝光你们"。除了安抚，流程上首先应：', options: [{ key: 'A', text: '答应客户任何条件换取撤诉' }, { key: 'B', text: '立即按涉媒高危流程上报主管与公关接口，同时记录关键事实' }, { key: 'C', text: '建议客户先不要找媒体，等我们慢慢处理' }, { key: 'D', text: '把电话转给领导后不再跟进' }], answer: 'B', explanation: '涉媒事件时间敏感：第一时间上报触发应急机制，同时持续跟进解决客户核心诉求。', difficulty: 3, skillTag: '应急处置' },
  { type: 'single', stem: '关于团队知识库运营，正确的做法是：', options: [{ key: 'A', text: '知识库由专人负责，一线成员无权反馈' }, { key: 'B', text: '一线发现话术缺陷或新问题时应及时提交更新建议，形成日清机制' }, { key: 'C', text: '知识库内容越多越好，不需要审核' }, { key: 'D', text: '只在季度考核时更新一次' }], answer: 'B', explanation: '知识库是活的：一线是缺陷的第一发现人，"发现—提交—审核—发布"要形成日清闭环。', difficulty: 3, skillTag: '产品知识' },
  { type: 'judge', stem: '客户情绪激动时，应当先让客户把话说完，再做简短共情回应，而不是急于解释。', options: [], answer: '对', explanation: '先处理情绪再处理事情，让客户说完是降温的第一步。', difficulty: 1, skillTag: '情绪管理' },
  { type: 'judge', stem: '客户要求让领导接电话时，应立即转接给主管处理。', options: [], answer: '错', explanation: '应先表达重视并了解核心诉求，告知升级通道与时限，再同步主管介入；盲目转接会把矛盾上移。', difficulty: 2, skillTag: '应急处置' },
  { type: 'judge', stem: '工单摘要只需要写"客户来电咨询"即可，详情客户会自己再说一遍。', options: [], answer: '错', explanation: '摘要 = 客户身份 + 事件 + 诉求，模糊摘要会让后续接手人无法跟进，是无效流转的第一大原因。', difficulty: 1, skillTag: '流程规范' },
  { type: 'fill', stem: '投诉处理 LAST 法则的四个步骤依次是：____、致歉、解决、感谢。', options: [], answer: '倾听', explanation: 'LAST：Listen 倾听 → Apologize 致歉 → Solve 解决 → Thank 感谢。', difficulty: 2, skillTag: '应急处置' },
  { type: 'fill', stem: '正面表达公式 = 给出下一步动作 + 表达____。', options: [], answer: '协助意愿', explanation: '即使无法直接解决，也要"接住"客户：给出下一步动作并表达协助意愿。', difficulty: 1, skillTag: '沟通表达' },
  { type: 'fill', stem: 'NPS = 推荐者占比 − ____占比。', options: [], answer: '贬损者', explanation: 'NPS = 推荐者(9-10分)占比 − 贬损者(0-6分)占比，7-8 分为被动者不计入。', difficulty: 3, skillTag: '流程规范' },
];

/** 课程 slug → 关联题库 skillTag（随堂测取题范围） */
export const COURSE_SKILL_MAP: Record<string, string[]> = {
  'cs-101': ['沟通表达'],
  'cs-102': ['沟通表达'],
  'cs-103': ['流程规范'],
  'cs-201': ['沟通表达'],
  'cs-202': ['情绪管理'],
  'cs-203': ['应急处置'],
  'cs-301': ['流程规范', '产品知识'],
  'cs-302': ['产品知识'],
  'cs-401': ['流程规范'],
  'cs-402': ['沟通表达'],
};

export interface SeedScenario {
  slug: string;
  title: string;
  intro: string;
  difficulty: number;
  customerName: string;
  customerRole: string;
  customerMood: string;
  skillFocus: string[];
  stages: Array<{
    name: string;
    goal: string;
    customer: string;
    options: Array<{ text: string; score: number; feedback: string }>;
  }>;
}

/** 六阶段实战对话场景 */
export const SEED_SCENARIOS: SeedScenario[] = [
  {
    slug: 'tr-refund-angry',
    title: '愤怒的退款诉求',
    intro: '客户购买的空气净化器出现异响，第二次报修仍未解决，进线即要求立即退款，并威胁投诉。请在各服务阶段中选出恰当的应对。',
    difficulty: 3,
    customerName: '王先生',
    customerRole: '个人客户',
    customerMood: '愤怒',
    skillFocus: ['应急处置', '情绪管理'],
    stages: [
      {
        name: '接待开场', goal: '稳住开场，表明解决意愿',
        customer: '我上次报修过你们这台破机器，修了还是响！今天必须给我退款，不然我就去投诉你们！',
        options: [
          { text: '您先消消气，机器问题我们有专门的售后流程，您把订单号给我，我帮您看看。', score: 6, feedback: '有承接意愿但跳过了共情，客户会觉得你在走流程。' },
          { text: '王先生实在抱歉，让您跑了两次维修还没解决，换我我也会着急。我马上帮您跟进，请您放心。', score: 10, feedback: '先致歉共情、再表明行动意愿，开场稳住了对话。' },
          { text: '退款需要符合退换货政策，不是说退就能退的。', score: 0, feedback: '开场即对抗，客户情绪会立刻升级。' },
        ],
      },
      {
        name: '倾听共情', goal: '让客户把不满说完，并准确共情',
        customer: '我不是无理取闹！买来是给老人用的，噪音大得根本没法睡觉，你们知道多耽误事吗？',
        options: [
          { text: '您的心情我完全理解，家里有老人休息不好确实让人担心，这个诉求很合理。', score: 10, feedback: '准确共情了"老人休息"这个具体处境，客户感到被听见。' },
          { text: '行行行，您说得对，我这就给您处理。', score: 5, feedback: '敷衍式附和，缺少真正的情感回应。' },
          { text: '机器噪音是在国家标准范围内的，不算质量问题。', score: 0, feedback: '讲道理式反驳会让客户觉得你在推卸责任。' },
        ],
      },
      {
        name: '诊断定位', goal: '核实订单与维修记录，确认处理依据',
        customer: '订单号 20260912-3382，9 月 20 号报修过一次，10 月 8 号又修了一次。',
        options: [
          { text: '好的，我查到两次维修记录了。同一故障 30 天内两次维修未解决，符合退款条件，我现在为您提交。', score: 10, feedback: '查证 + 给出明确处理依据，客户对"为什么能退"有了确定感。' },
          { text: '稍等，我查一下……嗯，有记录。那您想怎么处理？', score: 5, feedback: '查到了记录却把判断抛回给客户，显得不专业。' },
          { text: '记录我是看到了，但退款要走审批，能不能退我说了不算。', score: 2, feedback: '推诿式表达会瞬间消耗刚刚建立的信任。' },
        ],
      },
      {
        name: '方案提出', goal: '给出明确方案、时限与跟进方式',
        customer: '那到底多久能退到钱？我可不想再等半个月。',
        options: [
          { text: '今天内为您提交退款申请，审批 24 小时内完成，款项 3 个工作日内原路退回，我会全程跟进并短信告知进度。', score: 10, feedback: '方案有时限、有路径、有跟进承诺，是标准的"确定感"话术。' },
          { text: '大概一个星期吧，您再等等。', score: 3, feedback: '模糊承诺等于没有承诺，还会引发二次催单。' },
          { text: '退款流程不是我能控制的，到时候看进度。', score: 0, feedback: '把不确定性全部推给客户，必然触发升级。' },
        ],
      },
      {
        name: '确认闭环', goal: '确认客户认可方案，并主动补救',
        customer: '行吧，希望你说到做到。这次真是把老人折腾得不轻。',
        options: [
          { text: '感谢您的耐心。为表歉意我为您申请一张 50 元无门槛优惠券，稍后发到您账户，后续有优先处理通道。', score: 10, feedback: '确认闭环 + 主动补偿，把危机客户转化为回头客。' },
          { text: '好的，那就这样，您注意查收。', score: 4, feedback: '缺少主动补救与确认，闭环质量打折。' },
          { text: '优惠券没有这个政策，抱歉哈。', score: 2, feedback: '在客户已让步时拒绝补救，得不偿失。' },
        ],
      },
      {
        name: '暖心结束', goal: '留下处理凭证，温暖收尾',
        customer: '谢谢，那我等消息。',
        options: [
          { text: '不客气，王先生。稍后我把处理单号发您短信，有任何进展第一时间同步您。祝老人家早日睡个好觉。', score: 10, feedback: '留下凭证 + 祝福收尾，峰终定律的"终值"拿满分。' },
          { text: '好的，再见。', score: 5, feedback: '收尾过于潦草，前面的努力打了折扣。' },
          { text: '麻烦您给个五星好评哦。', score: 2, feedback: '问题刚闭环就索要好评，观感很差。' },
        ],
      },
    ],
  },
  {
    slug: 'tr-senior-app',
    title: '高龄客户的APP操作求助',
    intro: '68 岁的李阿姨看不懂话费账单，儿子给装的APP也不会操作。请用适合银发客户的方式一步步带她完成查询。',
    difficulty: 1,
    customerName: '李阿姨',
    customerRole: '银发客户',
    customerMood: '困惑',
    skillFocus: ['沟通表达', '情绪管理'],
    stages: [
      {
        name: '接待开场', goal: '让客户放松，建立"有人帮我"的安全感',
        customer: '小姑娘，我这个话费账单怎么看不懂哦，儿子给我装的APP我点不出来。',
        options: [
          { text: '阿姨您别着急，我一步一步带着您操作，很快就能看明白。', score: 10, feedback: '放慢节奏 + 陪伴式表达，给银发客户安全感。' },
          { text: '您让家里年轻人帮您看一下呗。', score: 0, feedback: '把客户推走，是银发服务的大忌。' },
          { text: 'APP的使用方法建议您自行学习一下哦。', score: 0, feedback: '缺乏服务温度，直接否定了客户的求助。' },
        ],
      },
      {
        name: '倾听共情', goal: '回应客户的顾虑而不是急于给答案',
        customer: '我眼睛花了，字太小。你先说下，我点错了会不会扣钱啊？',
        options: [
          { text: '您放心，查看账单不会产生任何费用。我先把APP字体调大的方法告诉您，您就能看清了。', score: 10, feedback: '先消除顾虑（不扣钱），再解决看不清的真问题。' },
          { text: '没扣钱，您放心好了。', score: 6, feedback: '回答正确但没有解决"字太小"这个隐藏诉求。' },
          { text: '这个我们没法保证哦。', score: 0, feedback: '错误答复，查询类操作不产生费用是确定的。' },
        ],
      },
      {
        name: '诊断定位', goal: '用"具象指位"引导，一次只说一步',
        customer: '那你说，我从哪里点进去看哦？',
        options: [
          { text: '您先打开APP，看到最下面一排有"我的"两个字吗？点进去第一行就是"账单查询"。', score: 10, feedback: '一次一步 + 屏幕具象指位，银发客户最需要的引导方式。' },
          { text: '在设置里面找找，很好找的。', score: 3, feedback: '模糊指引，老人会立刻迷失。' },
          { text: '您截个图发给我看看吧。', score: 4, feedback: '电话场景下客户可能不会截图，优先语音引导。' },
        ],
      },
      {
        name: '方案提出', goal: '确认客户找到入口，继续推进',
        customer: '看到了看到了！就是这里吗？然后呢？',
        options: [
          { text: '对，就是这里！您点第一行的"月账单"，屏幕中间就会显示本月话费明细了。', score: 10, feedback: '及时肯定 + 继续单步引导，节奏把握得当。' },
          { text: '下面您自己应该会了吧。', score: 2, feedback: '中途撒手，前面建立的信任会归零。' },
          { text: '要不我给您转线下柜台办理吧。', score: 4, feedback: '放弃引导太早，客户明明已经找到入口。' },
        ],
      },
      {
        name: '暖心结束', goal: '留下"防忘"凭证，温暖收尾',
        customer: '看到了！原来是这里，真是太谢谢你了。',
        options: [
          { text: '不客气阿姨，我把操作步骤发到您手机短信，忘记的时候照着做就行。以后有任何问题随时找我。', score: 10, feedback: '短信留凭证 + 长期陪伴承诺，银发服务范本收尾。' },
          { text: '嗯，没其他问题的话就先这样。', score: 5, feedback: '收尾平淡，缺少主动的后续关怀。' },
          { text: '阿姨，帮我们APP打个五星好评呗。', score: 2, feedback: '对刚学会操作的老人索要好评并不合适。' },
        ],
      },
    ],
  },
  {
    slug: 'tr-urgent-follow',
    title: '催单：重复来电的焦躁客户',
    intro: '张女士一周内第三次来电催同一件快递，样品明天开会就要用。请展示"不让客户重复陈述"的进阶沟通能力。',
    difficulty: 2,
    customerName: '张女士',
    customerRole: '普通会员',
    customerMood: '焦躁',
    skillFocus: ['沟通表达', '流程规范'],
    stages: [
      {
        name: '接待开场', goal: '主动同步已有记录，不让客户重复',
        customer: '我已经第三个电话了！我的快递三天了还在"运输中"，你们到底送不送？',
        options: [
          { text: '张女士抱歉让您反复来电了，我先用您的手机号查一下最新物流状态，这次一定给您跟踪到底。', score: 10, feedback: '致歉 + 主动带出历史记录意识，重复来电客户的第一安抚要素。' },
          { text: '催也没用，大促期间都这样，您再等等。', score: 0, feedback: '直接否定了客户的催问正当性。' },
          { text: '您别急，物流显示正在运输中，属于正常时效。', score: 4, feedback: '援引"正常时效"对三天没动的包裹毫无说服力。' },
        ],
      },
      {
        name: '倾听共情', goal: '识别真实风险点（时效）并回应',
        customer: '里面是我明天开会要用的样品，误了我的事你们负责吗？',
        options: [
          { text: '理解您，明天就要用的东西确实等不起，我马上为您核查能不能加急。', score: 10, feedback: '抓住了"时效"这个核心风险并立即行动。' },
          { text: '我们只负责配送，签收前的问题您找商家。', score: 0, feedback: '甩锅式回答，会直接触发升级。' },
          { text: '一般不会丢的，您放心。', score: 4, feedback: '客户担心的不是丢件，是耽误开会，没听懂诉求。' },
        ],
      },
      {
        name: '诊断定位', goal: '查出根因，给出确定性信息',
        customer: '快查！单号 SF20261028-7712。',
        options: [
          { text: '查到了，包裹已到达本地网点，但分拣异常滞留了一天。我马上为您提交催派工单，标注"时效紧急"。', score: 10, feedback: '查出根因（分拣异常）+ 立即行动（催派 + 标注），诊断到位。' },
          { text: '系统就显示在运输中，我也看不到更多了。', score: 2, feedback: '把系统局限当挡箭牌，客户只会更愤怒。' },
          { text: '应该马上就到了，您再等一天。', score: 4, feedback: '"应该"是大促服务禁语，客户要的是确定。' },
        ],
      },
      {
        name: '方案提出', goal: '给出主方案 + 兜底方案',
        customer: '那明天上午能到吗？到不了我怎么办？',
        options: [
          { text: '我已为您申请优先派送，预计明早 10 点前送达；若明早 9 点仍未出库，我们优先为您安排补寄并承担费用。', score: 10, feedback: '主方案 + 兜底方案，给了客户"最坏也有路"的安全感。' },
          { text: '不确定，到时候看情况。', score: 2, feedback: '对时效敏感客户说"不确定"，等于点燃引信。' },
          { text: '您可以自己联系网点问问。', score: 3, feedback: '让客户自己解决，服务断点又回来了。' },
        ],
      },
      {
        name: '确认闭环', goal: '约定主动同步机制',
        customer: '行，你可说好了，明天 10 点。',
        options: [
          { text: '是的，我把催派单号发您短信，明早 8 点和 10 点各同步一次进度，没按时到您随时找我。', score: 10, feedback: '主动同步机制 = 把"客户追我们"变成"我们追进度"。' },
          { text: '好的，应该没问题。', score: 5, feedback: '承诺明确但缺少同步机制，客户仍会忐忑。' },
          { text: '一切以实际物流为准哈。', score: 3, feedback: '免责式收尾，刚建立的信任打了折。' },
        ],
      },
    ],
  },
  {
    slug: 'tr-b2b-renewal',
    title: '大客户的续约异议',
    intro: '年度续约谈判：客户对 15% 涨价与去年投诉率表达强烈异议。请展现"先认领问题、再呈现价值"的专家级沟通。',
    difficulty: 3,
    customerName: '陈总',
    customerRole: '企业采购负责人',
    customerMood: '冷静试探',
    skillFocus: ['沟通表达', '应急处置'],
    stages: [
      {
        name: '接待开场', goal: '不回避价格，先探真实关切',
        customer: '我们采购你家的服务外包，今年报价涨 15%？这个幅度我不能接受。',
        options: [
          { text: '陈总，理解您对成本的关注。方便说说您最在意的是价格本身，还是涨价对应的服务价值吗？', score: 10, feedback: '先接住情绪，再用提问拆解"涨价"背后的真实关切。' },
          { text: '全行业都涨价了，我们也没办法。', score: 2, feedback: '"行业如此"是最无力的开场，只会激化对立。' },
          { text: '价格是公司定的，我也做不了主。', score: 0, feedback: '自我抽离，客户会觉得谈判对象失效了。' },
        ],
      },
      {
        name: '倾听共情', goal: '认领问题，不甩锅不辩解',
        customer: '去年投诉率不降反升，服务没提升还涨价，说得过去吗？',
        options: [
          { text: '您反馈的投诉率数据我记下了，这确实是我们去年的短板，今天我也带来了改进方案的落点。', score: 10, feedback: '认领短板 + 预告改进方案，把指责转化为谈判筹码。' },
          { text: '投诉率受大环境影响的，不全是我们的问题。', score: 3, feedback: '甩锅大环境，B2B 谈判中等于宣告失去专业信任。' },
          { text: '数据可能有些出入吧。', score: 0, feedback: '质疑客户数据 = 质疑客户智商，致命错误。' },
        ],
      },
      {
        name: '诊断定位', goal: '用可验证的承诺回应质疑',
        customer: '那就说说你的方案，我怎么知道今年会不一样？',
        options: [
          { text: '今年为贵司配置专属小组：投诉类工单 2 小时首响、月度复盘会、投诉率纳入 SLA 考核，未达标按比例减免服务费。', score: 10, feedback: '机制化承诺（SLA + 罚则）让"会更好"变得可验证。' },
          { text: '我们今年会加强培训，肯定比去年好。', score: 5, feedback: '"肯定更好"没有验证机制，客户听过太多次了。' },
          { text: '具体方案要签约后再细化。', score: 2, feedback: '先签约后细化，客户只会怀疑你在藏牌。' },
        ],
      },
      {
        name: '方案提出', goal: '在让步中交换条件，保住双方价值',
        customer: 'SLA 我可以签，但涨幅最多 5%。',
        options: [
          { text: '5% 我们可以接受。作为交换，希望合同期签两年、并把月度复盘会纳入正式流程，这对双方的服务稳定都有利。', score: 10, feedback: '让步 + 交换，把单点价格战升级为长期合作设计。' },
          { text: '5% 太低了，我做不了主，回头再谈吧。', score: 4, feedback: '谈判中断，让客户的热度与信任冷却。' },
          { text: '那我只向领导申请降价 3% 了。', score: 3, feedback: '急于降价又没换来任何交换条件，输了两头。' },
        ],
      },
      {
        name: '确认闭环', goal: '锁定下一步动作与时间',
        customer: '行，你把方案发我，下周签约前我们过一遍。',
        options: [
          { text: '好的陈总，我今天下班前把含 SLA 条款与两年报价的方案发您邮箱，周四上午我再到访当面为您过一遍。', score: 10, feedback: '动作 + 时间 + 形式三要素齐全，专业收官。' },
          { text: '好嘞，那您随时找我。', score: 6, feedback: '把推进责任交给客户，谈判节奏会失控。' },
          { text: '记得帮我在老板面前多美言几句。', score: 2, feedback: '不合时宜的玩笑，消解了前面的专业感。' },
        ],
      },
    ],
  },
  {
    slug: 'tr-bigpromo',
    title: '大促爆仓的批量安抚',
    intro: '双十一物流爆仓，客户订单 8 天未发货且影响直播备货。请在信息受限的情况下给出"不空泛"的安抚与兜底方案。',
    difficulty: 3,
    customerName: '林女士',
    customerRole: '大促商家',
    customerMood: '焦急',
    skillFocus: ['应急处置', '沟通表达'],
    stages: [
      {
        name: '接待开场', goal: '承认现实，承诺"逐单核查"而非空泛安抚',
        customer: '都等了 8 天了！你们双十一是不是只管收钱不管发货？',
        options: [
          { text: '非常抱歉让您等了 8 天，大促期间订单量激增导致部分包裹延迟。我现在逐单核查给您准确时效，不让您干等。', score: 10, feedback: '承认延迟原因 + 承诺具体动作，"不空泛"是大促安抚的核心。' },
          { text: '大促都这样，全网快递都慢。', score: 2, feedback: '横向比较式开脱，客户只会更火。' },
          { text: '您可以选择退货哦。', score: 0, feedback: '对等了 8 天的客户提退货，等于赶客。' },
        ],
      },
      {
        name: '倾听共情', goal: '接住对"标准话术"的不满',
        customer: '延迟就算了，项目成员还一直说"请耐心等待"，我等的是耐心吗？我等的是货！',
        options: [
          { text: '您说得对，"耐心等待"不该是唯一的答复。我直接给您查到仓库级的进度和预计送达日。', score: 10, feedback: '承认话术问题 + 立即升级信息颗粒度，回应精准。' },
          { text: '抱歉，这是标准话术，我们也是照着说的。', score: 2, feedback: '把责任推给"标准话术"，坐实了不走心。' },
          { text: '您这话我没法回答。', score: 0, feedback: '弃权式回应，冲突必然升级。' },
        ],
      },
      {
        name: '诊断定位', goal: '在信息受限时给出最精确的定位',
        customer: '那你说，我的订单 DD20261101-0007 到底什么时候能发？',
        options: [
          { text: '查到了：您的订单已在杭州仓完成拣货，因爆仓排队出库，当前排在第 120 位，预计 48 小时内发出。', score: 10, feedback: '仓库级定位 + 排队位次 + 预计时限，信息颗粒度拉满。' },
          { text: '仓库爆单了，真的发不出，您再等等。', score: 3, feedback: '只陈述困难不给定位，等于承认无能为力。' },
          { text: '订单太多，我看不到排队情况。', score: 2, feedback: '连基本定位都放弃，会立刻被投诉。' },
        ],
      },
      {
        name: '方案提出', goal: '设置"自动触发"的兜底机制',
        customer: '48 小时后要还不发呢？我等着这批货做直播的！',
        options: [
          { text: '我为您登记"时效受损"标签，若 48 小时未发出，自动升级为优先补发并赠送 30 元延迟补偿券，无需您再次来电。', score: 10, feedback: '自动触发式兜底 = 客户零成本获得保障，高级感拉满。' },
          { text: '那就只能给您退款了。', score: 4, feedback: '兜底方案直接跳到退款，没有优先级设计。' },
          { text: '到时候您再打过来，我们再看。', score: 2, feedback: '让客户承担跟进成本，是最差的兜底。' },
        ],
      },
      {
        name: '暖心结束', goal: '落实同步方式，收在人情味上',
        customer: '行，这次说的要是能落实，我就不投诉了。',
        options: [
          { text: '一定落实，处理进度我会短信同步您。直播筹备不易，祝您大促顺利，有任何问题优先为您插队处理。', score: 10, feedback: '承诺落实 + 祝福事业 + 优先通道，峰终收尾满分。' },
          { text: '好的，感谢您的理解。', score: 6, feedback: '及格收尾，但缺少同步方式与情感连接。' },
          { text: '麻烦您高抬贵手别投诉。', score: 2, feedback: '恳求式收尾，暴露服务方弱势且不专业。' },
        ],
      },
    ],
  },
];

/** 社区种子帖（userId 置空，seed 时挂到首个管理员） */
export const SEED_POSTS = [
  {
    topic: '平台公告', title: '培训学院上线：新增「实战训练」与「一键出题」', pinned: true,
    body: '各位伙伴：\n培训学院正式接入 ServHub，三大亮点：\n1. 实战训练：沉浸式客户对话场景，逐轮选择话术、实时评分；\n2. 知识库一键出题：飞书同步的知识文档可自动生成题目，审核后进入题库；\n3. 学习路径：完成 3 步诊断，系统为你生成个性化成长路线。\n使用问题请在「求助问答」话题下反馈。',
    comments: ['实战训练的退款场景太真实了，练完感觉自己能上岗了。', '一键出题很省事，知识库文档秒变随堂测。'],
  },
  {
    topic: '新人报到', title: '新人报到，目标三个月内通过转正认证！', pinned: false,
    body: '入职第一周，背完产品手册了（头好大）。目标：三个月内通过转正认证，半年能独立处理投诉工单。前辈们求带！',
    comments: ['欢迎！建议先学《服务沟通基础话术》，配合每日 15 分钟练习。'],
  },
  {
    topic: '话术分享', title: '沉淀了一套「投诉降温四步话术」，亲测有效', pinned: false,
    body: '带新人时总结的四个步骤，照着说情绪基本都能接住：\n1. 复述事实：「我确认一下，您遇到的是……对吗？」\n2. 命名感受：「换了谁遇到这个都会着急」\n3. 给出路径：「我现在可以做的是……预计……」\n4. 主动兜底：「如果到时间没解决，您不用再打，我们主动联系您」\n关键是第 4 步，把跟进成本从客户身上拿走。',
    comments: ['第 4 步确实是分水岭，我们组重复来电率降了 30%。', '收藏了，今晚夜班就用上。'],
  },
  {
    topic: '案例复盘', title: '一次差点升级到监管的投诉，我是怎么救回来的', pinned: false,
    body: '客户因计费错误扣了 800 多元，第一通电话已经在说"打 12315"。\n我做了三件事：\n1. 第一时间认领：「这是我们系统的问题，责任在我们」——不辩解；\n2. 24 小时内给出书面赔付方案，而不是"等审批"；\n3. 第 3 天主动回访，额外申请了一个月的权益补偿。\n复盘教训：客户要的不是你道歉多真诚，是"确定感"。',
    comments: ['"确定感"这三个字值得写进培训教材。', '主动回访这步很多人会漏，其实它才是把差评变好评的关键。'],
  },
  {
    topic: '求助问答', title: '遇到客户直接要领导电话怎么办？', pinned: false,
    body: '今天遇到一个客户，不听解释，上来就要领导电话，说不给就投诉我态度问题。我给了算违规吗？有没有标准的处理姿势？',
    comments: ['直接给电话是违规的。正确做法：告知升级通道（48 小时内主管回电），并把「主管回电」登记为工单承诺事项。', '补充：承诺回电后一定要给客户一个时间点，"48 小时内"比"尽快"管用十倍。'],
  },
];
