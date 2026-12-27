import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Divider,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import { ApiOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import {
  trainingAdminApi,
  type AiPromptItem,
  type AiPromptKey,
  type LlmConfigInput,
  type LlmConfigView,
  type LlmProvider,
  type LlmTestResult,
} from '../../api';
import { LLM_PROVIDERS, headerLinesToRecord, headerRecordToLines } from './ai-llm-presets';
import HelpTip from '../../components/HelpTip';

const { Text, Title } = Typography;
const PROMPT_MAX_LENGTH = 4000;

/**
 * AI 模型接入设置（系统设置 → AI 设置）。
 * 读写 Setting「training.llm」，与培训学院 AI 出题、AI 演练场景、知识库 AI 建议回复、
 * BI 中心智能体共用同一份配置，改一次全部生效。
 * 下方「提示词模板」可自定义各场景的系统提示词（覆盖项存 Setting「ai.prompts」），支持单个或全部恢复默认。
 */
export default function AiSettingsPanel() {
  const [form] = Form.useForm();
  const [config, setConfig] = useState<LlmConfigView | null>(null);
  const [provider, setProvider] = useState<LlmProvider>('deepseek');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<LlmTestResult | null>(null);

  // 提示词模板
  const [prompts, setPrompts] = useState<AiPromptItem[]>([]);
  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>({});
  const [promptLoading, setPromptLoading] = useState(true);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [savingPromptKey, setSavingPromptKey] = useState<AiPromptKey | null>(null);
  const [resettingPromptKey, setResettingPromptKey] = useState<AiPromptKey | 'all' | null>(null);

  const preset = LLM_PROVIDERS.find((item) => item.value === provider);

  // 任意切换入口（重新进入本页）都可能拿到新配置，load 需可重复调用
  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    trainingAdminApi
      .llmConfig()
      .then((c) => {
        // 从未配置过时后端会把空地址归为 custom，这里回落到 DeepSeek 预设，避免下拉显示「其他」却没有可对照的地址
        const initialProvider: LlmProvider = !c.configured && !c.baseUrl && !c.model ? 'deepseek' : c.provider;
        setConfig(c);
        setProvider(initialProvider);
        setTestResult(null);
        form.setFieldsValue({
          provider: initialProvider,
          baseUrl: c.baseUrl,
          apiKey: c.apiKeyMasked,
          model: c.model,
          trackingId: c.trackingId,
          temperature: c.temperature,
          timeoutMs: Math.round(c.timeoutMs / 1000),
          jsonMode: c.jsonMode,
          disableThinking: c.disableThinking,
          maxTokensField: c.maxTokensField,
          extraHeaders: headerRecordToLines(c.extraHeaders || {}),
        });
      })
      .catch((error: unknown) => {
        const err = error as { message?: string };
        setLoadError(err.message ?? '读取 AI 配置失败');
      })
      .finally(() => setLoading(false));
  }, [form]);

  const applyPrompts = (items: AiPromptItem[]) => {
    setPrompts(items);
    setPromptDrafts(Object.fromEntries(items.map((item) => [item.key, item.prompt])));
  };

  const loadPrompts = useCallback(() => {
    setPromptLoading(true);
    setPromptError(null);
    trainingAdminApi
      .llmPrompts()
      .then((res) => applyPrompts(res.items ?? []))
      .catch((error: unknown) => {
        const err = error as { message?: string };
        setPromptError(err.message ?? '读取提示词模板失败');
      })
      .finally(() => setPromptLoading(false));
  }, []);

  useEffect(() => {
    load();
    loadPrompts();
  }, [load, loadPrompts]);

  // 切换厂商时，只在字段为空或仍是上一家的预设值时替换，避免覆盖管理员手填的内容
  const changeProvider = (next: LlmProvider) => {
    const previous = LLM_PROVIDERS.find((item) => item.value === provider);
    const target = LLM_PROVIDERS.find((item) => item.value === next);
    const baseUrl = String(form.getFieldValue('baseUrl') ?? '').trim();
    const model = String(form.getFieldValue('model') ?? '').trim();
    setProvider(next);
    setTestResult(null);
    if (target && (!baseUrl || baseUrl === previous?.baseUrl)) form.setFieldValue('baseUrl', target.baseUrl);
    if (target && (!model || model === previous?.model)) form.setFieldValue('model', target.model);
    const max = next === 'zhipu' ? 1 : 2;
    const temperature = Number(form.getFieldValue('temperature'));
    if (Number.isFinite(temperature) && temperature > max) form.setFieldValue('temperature', max);
  };

  const collect = (values: Record<string, unknown>): LlmConfigInput => ({
    provider,
    baseUrl: String(values.baseUrl ?? '').trim(),
    apiKey: String(values.apiKey ?? ''),
    model: String(values.model ?? '').trim(),
    trackingId: String(values.trackingId ?? '').trim(),
    temperature: values.temperature as number | undefined,
    timeoutMs: Number(values.timeoutMs ?? 120) * 1000,
    jsonMode: Boolean(values.jsonMode),
    disableThinking: Boolean(values.disableThinking),
    maxTokensField: values.maxTokensField as LlmConfigInput['maxTokensField'],
    extraHeaders: headerLinesToRecord(String(values.extraHeaders ?? '')),
  });

  const doSave = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const c = await trainingAdminApi.saveLlmConfig(collect(v));
      setConfig(c);
      setProvider(c.provider);
      message.success('AI 配置已保存，培训学院、知识库与 BI 智能体现已生效');
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  // 用当前表单里未保存的参数直接测，方便“先测通再保存”
  const doTest = async () => {
    const v = await form.validateFields(['provider', 'baseUrl', 'model', 'apiKey']);
    setTesting(true);
    setTestResult(null);
    try {
      const r = await trainingAdminApi.testLlm(collect({ ...form.getFieldsValue(true), ...v }));
      setTestResult(r);
      message.success(`连接成功：${r.model}，耗时 ${r.latencyMs} ms`);
    } catch (error) {
      setTestResult(null);
      message.error(error instanceof Error && error.message ? error.message : '连接失败，请检查接口地址、密钥与模型名称');
    } finally {
      setTesting(false);
    }
  };

  const savePrompt = async (key: AiPromptKey) => {
    const text = String(promptDrafts[key] ?? '').trim();
    if (text.length < 20) {
      message.warning('提示词至少 20 个字；如果不想自定义，可直接恢复默认');
      return;
    }
    if (text.length > PROMPT_MAX_LENGTH) {
      message.warning(`提示词最多 ${PROMPT_MAX_LENGTH} 字，请精简后再保存`);
      return;
    }
    setSavingPromptKey(key);
    try {
      const res = await trainingAdminApi.saveLlmPrompt(key, text);
      applyPrompts(res.items ?? []);
      message.success('提示词已保存并立即生效');
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : '保存提示词失败');
    } finally {
      setSavingPromptKey(null);
    }
  };

  const resetPrompt = async (key?: AiPromptKey) => {
    setResettingPromptKey(key ?? 'all');
    try {
      const res = key
        ? await trainingAdminApi.resetLlmPrompt(key)
        : await trainingAdminApi.resetAllLlmPrompts();
      applyPrompts(res.items ?? []);
      message.success(key ? '已恢复默认提示词' : '全部提示词已恢复默认');
    } catch (error) {
      message.error(error instanceof Error && error.message ? error.message : '恢复默认失败');
    } finally {
      setResettingPromptKey(null);
    }
  };

  if (loadError) {
    return (
      <Card style={{ maxWidth: 860 }}>
        <Alert
          type="error"
          showIcon
          message="读取 AI 配置失败"
          description={loadError}
          action={<Button size="small" onClick={load}>重试</Button>}
        />
      </Card>
    );
  }

  const hasCustomPrompt = prompts.some((item) => item.customized);
  const anyPromptBusy = savingPromptKey !== null || resettingPromptKey !== null;

  return (
    <Card loading={loading} style={{ maxWidth: 860 }}>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div>
          <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
            AI 模型接入
            <HelpTip title="所有 AI 功能共用这一份配置：培训学院（AI 智能出题、AI 生成演练场景）、知识库 AI 建议回复、BI 中心智能体等。页面配置优先于环境变量（LLM_PROVIDER / LLM_BASE_URL / LLM_API_KEY / LLM_MODEL / LLM_TRACKING_ID / LLM_JSON_MODE / LLM_DISABLE_THINKING / LLM_EXTRA_HEADERS）。" />
          </Title>
        </div>

        {config && (
          <Alert
            type={config.configured ? 'success' : 'warning'}
            showIcon
            message={config.configured ? `当前已配置：${preset?.label ?? config.provider} · ${config.model}` : '当前尚未配置大模型'}
          />
        )}

        <Form
          form={form}
          layout="vertical"
          initialValues={{ provider: 'deepseek', jsonMode: true, disableThinking: true, maxTokensField: 'auto', timeoutMs: 120 }}
        >
          <div style={{ display: 'flex', gap: 16 }}>
            <Form.Item
              label={(
                <Space size={4}>
                  服务厂商
                  {preset?.note ? <HelpTip title={preset.note} /> : null}
                </Space>
              )}
              name="provider"
              style={{ flex: 1 }}
            >
              <Select
                options={LLM_PROVIDERS.map((item) => ({ value: item.value, label: item.label }))}
                onChange={(value) => changeProvider(value as LlmProvider)}
              />
            </Form.Item>
            <Form.Item
              label="模型名称"
              name="model"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请填写模型名称' }]}
            >
              <Input placeholder={preset?.model || 'gpt-4o-mini'} />
            </Form.Item>
          </div>

          <Form.Item
            label={(
              <Space size={4}>
                接口地址（Base URL）
                <HelpTip title="只填到版本前缀即可，例如 https://api.deepseek.com/v1，系统会自动拼接 /chat/completions。" />
              </Space>
            )}
            name="baseUrl"
            rules={[{ required: true, message: '请填写接口地址' }]}
          >
            <Input placeholder="https://api.deepseek.com/v1" />
          </Form.Item>

          <Form.Item
            label={(
              <Space size={4}>
                API Key
                <HelpTip
                  title={config?.keyOptional
                    ? '本地 Ollama 可留空；其他厂商必填。已保存的密钥仅显示掩码，不改动即保留原密钥。'
                    : '已保存的密钥仅显示掩码；不改动直接保存即可保留原密钥。'}
                />
              </Space>
            )}
            name="apiKey"
            rules={[{
              validator: (_, value) => {
                const text = String(value ?? '').trim();
                if (!text && !config?.keyOptional) return Promise.reject(new Error('请填写 API Key'));
                return Promise.resolve();
              },
            }]}
          >
            <Input.Password placeholder="sk-..." autoComplete="new-password" />
          </Form.Item>

          <Form.Item
            label={(
              <Space size={4}>
                Tracking ID
                <HelpTip title="DeepSeek 等开放平台在 API Key 列表里展示的 Key 标识，填了会写进服务端调用日志便于核对用量；官方接口本身只校验 API Key，不参与鉴权。" />
              </Space>
            )}
            name="trackingId"
          >
            <Input placeholder="选填，例如 ak-xxxxxxxx 对应的 Tracking ID" />
          </Form.Item>

          <div style={{ display: 'flex', gap: 16 }}>
            <Form.Item label="生成温度" name="temperature" style={{ flex: 1 }}>
              <InputNumber min={0} max={provider === 'zhipu' ? 1 : 2} step={0.1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label="超时（秒）" name="timeoutMs" style={{ flex: 1 }}>
              <InputNumber min={10} max={300} step={10} style={{ width: '100%' }} />
            </Form.Item>
          </div>

          <Collapse
            ghost
            items={[{
              key: 'advanced',
              label: '高级参数（厂商差异项，默认已按官方文档适配）',
              children: (
                <Space direction="vertical" size={4} style={{ display: 'flex' }}>
                  <Form.Item
                    label={(
                      <Space size={4}>
                        JSON 输出模式
                        <HelpTip title="下发 response_format=json_object，让模型稳定返回 JSON；厂商不支持时会自动降级重试一次。" />
                      </Space>
                    )}
                    name="jsonMode"
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>
                  <Form.Item
                    label={(
                      <Space size={4}>
                        关闭思考模式
                        <HelpTip
                          title={config?.supportsThinking
                            ? 'DeepSeek / 火山方舟下发 thinking.type=disabled，通义千问下发 enable_thinking=false。'
                            : '当前厂商不走思考开关，此项不生效。'}
                        />
                      </Space>
                    )}
                    name="disableThinking"
                    valuePropName="checked"
                  >
                    <Switch disabled={Boolean(config) && !config?.supportsThinking} />
                  </Form.Item>
                  <Form.Item
                    label={(
                      <Space size={4}>
                        max_tokens 字段
                        <HelpTip title="auto 会按模型自动选择：OpenAI 推理模型用 max_completion_tokens，其余用 max_tokens。" />
                      </Space>
                    )}
                    name="maxTokensField"
                  >
                    <Select
                      options={[
                        { value: 'auto', label: 'auto（推荐）' },
                        { value: 'max_tokens', label: 'max_tokens' },
                        { value: 'max_completion_tokens', label: 'max_completion_tokens' },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item
                    label={(
                      <Space size={4}>
                        自定义请求头
                        <HelpTip title="每行一条 Key: Value，用于网关鉴权、租户标识等；Authorization / Content-Type 由系统管理，填写会被忽略。" />
                      </Space>
                    )}
                    name="extraHeaders"
                  >
                    <Input.TextArea rows={2} placeholder={'X-Tenant-Id: 1001'} />
                  </Form.Item>
                </Space>
              ),
            }]}
          />

          <Space style={{ marginTop: 8 }}>
            <Button icon={<ApiOutlined />} loading={testing} onClick={() => void doTest()}>测试连接</Button>
            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void doSave()}>保存</Button>
          </Space>
        </Form>

        {testResult && (
          <Alert
            type="success"
            showIcon
            message={`连接成功：${testResult.model} · ${testResult.latencyMs} ms · 回复「${testResult.reply}」`}
            description={`厂商 ${testResult.provider}${testResult.trackingId ? ` · Tracking ID ${testResult.trackingId}` : ''}${testResult.thinking ? ` · 思考模式 ${testResult.thinking === 'disabled' ? '已关闭' : '已开启'}` : ''}`}
          />
        )}
        {config?.fromEnv && <Alert type="success" showIcon message="当前密钥来自部署环境变量" />}
        <Divider style={{ margin: '8px 0 0' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
          <div>
            <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
              提示词模板
              <HelpTip title="按场景自定义系统提示词：保存后立即对所有用户生效，未自定义的场景继续使用内置默认值；不想用时随时可恢复默认。" />
            </Title>
          </div>
          <Popconfirm
            title="确定将全部提示词恢复为默认？"
            description="所有已自定义的提示词都会被覆盖为内置默认内容"
            okText="全部恢复"
            cancelText="取消"
            disabled={!hasCustomPrompt || anyPromptBusy}
            onConfirm={() => void resetPrompt()}
          >
            <Button
              icon={<ReloadOutlined />}
              loading={resettingPromptKey === 'all'}
              disabled={!hasCustomPrompt || anyPromptBusy}
            >
              全部恢复默认
            </Button>
          </Popconfirm>
        </div>

        {promptError && (
          <Alert
            type="error"
            showIcon
            message="读取提示词模板失败"
            description={promptError}
            action={<Button size="small" onClick={loadPrompts}>重试</Button>}
          />
        )}

        <Spin spinning={promptLoading}>
          <Collapse
            items={prompts.map((item) => {
              const draft = promptDrafts[item.key] ?? item.prompt;
              const dirty = draft.trim() !== item.prompt.trim();
              return {
                key: item.key,
                label: (
                  <Space size={8} wrap>
                    <span style={{ fontWeight: 500 }}>{item.label}</span>
                    <Tag color={item.customized ? 'blue' : 'default'}>{item.customized ? '已自定义' : '默认提示词'}</Tag>
                    {dirty && <Tag color="orange">有未保存修改</Tag>}
                  </Space>
                ),
                children: (
                  <Space direction="vertical" size={8} style={{ display: 'flex' }}>
                    <Input.TextArea
                      aria-label={`${item.label} 提示词`}
                      value={draft}
                      onChange={(event) => setPromptDrafts((prev) => ({ ...prev, [item.key]: event.target.value }))}
                      autoSize={{ minRows: 10, maxRows: 20 }}
                      maxLength={PROMPT_MAX_LENGTH}
                      showCount
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>使用入口：{item.scene}</Text>
                      <Space>
                        <Popconfirm
                          title={`确定将「${item.label}」恢复为默认提示词？`}
                          description="当前自定义内容会被覆盖"
                          okText="恢复默认"
                          cancelText="取消"
                          disabled={!item.customized || anyPromptBusy}
                          onConfirm={() => void resetPrompt(item.key)}
                        >
                          <Button
                            size="small"
                            icon={<ReloadOutlined />}
                            loading={resettingPromptKey === item.key}
                            disabled={!item.customized || anyPromptBusy}
                          >
                            恢复默认
                          </Button>
                        </Popconfirm>
                        <Button
                          size="small"
                          type="primary"
                          icon={<SaveOutlined />}
                          loading={savingPromptKey === item.key}
                          disabled={!dirty || anyPromptBusy}
                          onClick={() => void savePrompt(item.key)}
                        >
                          保存提示词
                        </Button>
                      </Space>
                    </div>
                  </Space>
                ),
              };
            })}
          />
        </Spin>
      </Space>
    </Card>
  );
}
