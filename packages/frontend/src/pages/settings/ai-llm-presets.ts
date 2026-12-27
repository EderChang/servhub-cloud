import type { LlmProvider } from '../../api';

/**
 * 厂商预设。各家的 Base URL、模型名和参数口径都不一样，选厂商后一键带出，
 * 具体差异（思考开关 / max_tokens 字段）由后端 buildBody 处理。
 * 配置入口统一放在「系统设置 → AI 设置」，与培训学院、知识库、BI 智能体共用同一份配置。
 */
export const LLM_PROVIDERS: Array<{
  value: LlmProvider;
  label: string;
  baseUrl: string;
  model: string;
  note: string;
}> = [
  {
    value: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
    note: '模型可选 deepseek-chat / deepseek-reasoner；V4 默认开思考，建议保持「关闭思考」',
  },
  {
    value: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    note: 'o 系列与 gpt-5 以上推理模型只接受 max_completion_tokens，后端会自动切换',
  },
  {
    value: 'qwen', label: '通义千问（百炼）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus',
    note: '思考开关走 enable_thinking，仅 qwen3 及以上系列支持',
  },
  {
    value: 'zhipu', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash',
    note: 'temperature 上限为 1，超过会被平台判为非法参数',
  },
  {
    value: 'moonshot', label: 'Moonshot Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k',
    note: '长文资料建议选 32k 及以上模型，否则会被截断',
  },
  {
    value: 'volcengine', label: '火山方舟', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: '',
    note: '模型名称填接入点 ID（ep-xxxxxxxx）或模型 ID，思考开关走 thinking.type',
  },
  {
    value: 'ollama', label: 'Ollama（本地部署）', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b',
    note: '本地服务可留空 API Key，需保证后端容器能访问该地址',
  },
  { value: 'custom', label: '其他 OpenAI 兼容接口', baseUrl: '', model: '', note: '任何兼容 /chat/completions 的服务均可接入' },
];

export const headerLinesToRecord = (text: string): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf(':');
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim();
    if (key && value) result[key] = value;
  }
  return result;
};

export const headerRecordToLines = (record: Record<string, string>): string =>
  Object.entries(record).map(([key, value]) => `${key}: ${value}`).join('\n');
