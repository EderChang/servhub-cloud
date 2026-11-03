// 题库工具：批量导入、LLM 智能出题、LLM 接入配置
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ApiOutlined,
  BulbOutlined,
  DownloadOutlined,
  InboxOutlined,
  SettingOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  knowledgeApi,
  trainingAdminApi,
  type AiPreviewResult,
  type KnowledgeTreeNode,
  type LlmConfigView,
  type QuestionImportResult,
  type QuestionTransferItem,
} from '../../api';
import { downloadQuestions, parseTransferText } from './question-io';

const TYPE_LABELS: Record<string, string> = { single: '单选题', judge: '判断题', fill: '填空题' };

const CSV_TEMPLATE_ITEM: QuestionTransferItem = {
  type: 'single',
  stem: '示例题：客户情绪激动时，首要动作是？',
  options: [
    { key: 'A', text: '先安抚情绪并确认诉求' },
    { key: 'B', text: '立即解释公司规则' },
    { key: 'C', text: '直接转交上级' },
    { key: 'D', text: '结束本次对话' },
  ],
  answer: 'A',
  explanation: '先处理心情，再处理事情。导入前请删除本示例行。',
  difficulty: 1,
  skillTag: '情绪管理',
  status: 'draft',
};

function flattenDocs(nodes: KnowledgeTreeNode[]): Array<{ id: string; title: string; source: string }> {
  const out: Array<{ id: string; title: string; source: string }> = [];
  const walk = (list: KnowledgeTreeNode[]) => {
    for (const n of list) {
      if (n.type === 'document') out.push({ id: n.id, title: n.title, source: n.source });
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

// ════════════════════ 导入 ════════════════════

export function ImportQuestionsModal({ open, onCancel, onDone }: {
  open: boolean; onCancel: () => void; onDone: () => void;
}) {
  const [mode, setMode] = useState<'skip' | 'overwrite' | 'append'>('skip');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [items, setItems] = useState<QuestionTransferItem[] | null>(null);
  const [parseError, setParseError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<QuestionImportResult | null>(null);

  const parse = (raw: string, name: string) => {
    try {
      const parsed = parseTransferText(raw, name);
      setItems(parsed);
      setParseError('');
      setResult(null);
      if (parsed.length === 0) setParseError('文件里没有解析到题目');
    } catch (e) {
      setItems(null);
      setParseError((e as Error).message || '解析失败');
    }
  };

  const reset = () => {
    setText(''); setFileName(''); setItems(null); setParseError(''); setResult(null);
  };

  const doImport = async () => {
    if (!items?.length) return;
    setSubmitting(true);
    try {
      const res = await trainingAdminApi.importQuestions({ items, mode, sourceType: 'import' });
      setResult(res);
      message.success(`导入完成：新增 ${res.created}，更新 ${res.updated}，跳过 ${res.skipped}`);
      if (res.created + res.updated > 0) onDone();
    } catch {
      message.error('导入失败，请检查数据格式');
    } finally {
      setSubmitting(false);
    }
  };

  const previewColumns: ColumnsType<QuestionTransferItem> = [
    { title: '题型', dataIndex: 'type', width: 90, render: (t: string) => <Tag bordered={false}>{TYPE_LABELS[t] ?? t}</Tag> },
    { title: '题干', dataIndex: 'stem', ellipsis: true },
    { title: '答案', dataIndex: 'answer', width: 120, ellipsis: true },
    { title: '难度', dataIndex: 'difficulty', width: 70 },
  ];

  return (
    <Modal
      open={open}
      title={<Space><DownloadOutlined />导入题库</Space>}
      width={760}
      onCancel={() => { reset(); onCancel(); }}
      footer={[
        <Button key="cancel" onClick={() => { reset(); onCancel(); }}>关闭</Button>,
        <Button key="ok" type="primary" loading={submitting} disabled={!items?.length} onClick={doImport}>
          确认导入
        </Button>,
      ]}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="支持系统导出的 JSON / CSV，也可粘贴内容"
        description="CSV 需包含 type、stem、answer 三列（options 为 JSON 数组字符串）；导入的题目默认按「题干 + 题型」判重。"
      />
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <Space wrap>
          <Upload accept=".json,.csv,.txt" showUploadList={false} beforeUpload={(file) => {
            file.text().then((t) => { setFileName(file.name); setText(t); parse(t, file.name); }).catch(() => message.error('文件读取失败'));
            return false;
          }}>
            <Button icon={<UploadOutlined />}>选择文件</Button>
          </Upload>
          <Typography.Text type="secondary">{fileName || '尚未选择文件'}</Typography.Text>
          <Button icon={<DownloadOutlined />} onClick={() => downloadQuestions([CSV_TEMPLATE_ITEM], 'csv')}>下载 CSV 模板</Button>
        </Space>
        <Input.TextArea
          rows={4}
          value={text}
          placeholder="或在此粘贴 JSON / CSV 内容"
          onChange={(e) => { setText(e.target.value); parse(e.target.value, fileName); }}
        />
        <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)}>
          <Radio.Button value="skip">跳过重复题（推荐）</Radio.Button>
          <Radio.Button value="overwrite">覆盖重复题</Radio.Button>
          <Radio.Button value="append">全部追加</Radio.Button>
        </Radio.Group>
        {parseError && <Alert type="error" showIcon message={parseError} />}
        {items && (
          <Alert
            type={items.length ? 'success' : 'warning'}
            showIcon
            message={`已解析 ${items.length} 道题${items.length > 5 ? '（预览前 5 条）' : ''}`}
          />
        )}
        {items && items.length > 0 && (
          <Table
            rowKey={(_, i) => String(i)}
            size="small"
            dataSource={items.slice(0, 5)}
            columns={previewColumns}
            pagination={false}
          />
        )}
        {result && result.errors.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`${result.errors.length} 道题未通过校验`}
            description={
              <div style={{ maxHeight: 140, overflow: 'auto' }}>
                {result.errors.slice(0, 20).map((e) => <div key={e.row}>第 {e.row} 行：{e.reason}</div>)}
              </div>
            }
          />
        )}
      </Space>
    </Modal>
  );
}

// ════════════════════ LLM 配置 ════════════════════

export function LlmConfigModal({ open, onCancel, onSaved }: {
  open: boolean; onCancel: () => void; onSaved: (c: LlmConfigView) => void;
}) {
  const [form] = Form.useForm();
  const [config, setConfig] = useState<LlmConfigView | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = () => trainingAdminApi.llmConfig()
    .then((c) => {
      setConfig(c);
      form.setFieldsValue({
        baseUrl: c.baseUrl,
        apiKey: c.apiKeyMasked,
        model: c.model,
        temperature: c.temperature,
        timeoutMs: Math.round(c.timeoutMs / 1000),
      });
    })
    .catch(() => message.error('读取 AI 配置失败'));

  useEffect(() => { if (open) load(); }, [open]);

  const doSave = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const c = await trainingAdminApi.saveLlmConfig({
        baseUrl: String(v.baseUrl ?? '').trim(),
        apiKey: v.apiKey ?? '',
        model: String(v.model ?? '').trim(),
        temperature: v.temperature,
        timeoutMs: Number(v.timeoutMs ?? 120) * 1000,
      });
      setConfig(c);
      message.success('AI 配置已保存');
      onSaved(c);
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const doTest = async () => {
    setTesting(true);
    try {
      const r = await trainingAdminApi.testLlm();
      message.success(`连接成功：${r.model}，耗时 ${r.latencyMs} ms，回复「${r.reply}」`);
    } catch {
      message.error('连接失败，请检查接口地址、密钥与模型名称');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Modal
      open={open}
      title={<Space><SettingOutlined />AI 模型设置</Space>}
      width={640}
      onCancel={onCancel}
      footer={[
        <Button key="test" icon={<ApiOutlined />} loading={testing} disabled={!config?.configured} onClick={doTest}>测试连接</Button>,
        <Button key="cancel" onClick={onCancel}>取消</Button>,
        <Button key="save" type="primary" loading={saving} onClick={doSave}>保存</Button>,
      ]}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="支持所有 OpenAI 兼容接口"
        description={
          <div style={{ fontSize: 12, lineHeight: 1.9 }}>
            <div>DeepSeek：<code>https://api.deepseek.com/v1</code> · <code>deepseek-chat</code></div>
            <div>通义千问：<code>https://dashscope.aliyuncs.com/compatible-mode/v1</code> · <code>qwen-plus</code></div>
            <div>OpenAI：<code>https://api.openai.com/v1</code> · <code>gpt-4o-mini</code></div>
            <div>本地 Ollama：<code>http://127.0.0.1:11434/v1</code> · <code>qwen2.5:7b</code></div>
            <div>也可在部署环境注入 <code>LLM_BASE_URL / LLM_API_KEY / LLM_MODEL</code>，页面配置优先。</div>
          </div>
        }
      />
      <Form form={form} layout="vertical">
        <Form.Item label="接口地址（Base URL）" name="baseUrl" rules={[{ required: true, message: '请填写接口地址' }]}>
          <Input placeholder="https://api.deepseek.com/v1" />
        </Form.Item>
        <Form.Item label="API Key" name="apiKey" extra="已保存的密钥仅显示掩码；不改动直接保存即可保留原密钥">
          <Input.Password placeholder="sk-..." />
        </Form.Item>
        <Form.Item label="模型名称" name="model" rules={[{ required: true, message: '请填写模型名称' }]}>
          <Input placeholder="deepseek-chat" />
        </Form.Item>
        <Space size={16}>
          <Form.Item label="生成温度" name="temperature">
            <InputNumber min={0} max={2} step={0.1} />
          </Form.Item>
          <Form.Item label="超时（秒）" name="timeoutMs">
            <InputNumber min={10} max={300} step={10} />
          </Form.Item>
        </Space>
      </Form>
      {config?.fromEnv && <Alert type="success" showIcon message="当前密钥来自部署环境变量" />}
    </Modal>
  );
}

// ════════════════════ AI 智能出题 ════════════════════

export function AiQuestionModal({ open, onCancel, onDone, onOpenSettings }: {
  open: boolean; onCancel: () => void; onDone: () => void; onOpenSettings: () => void;
}) {
  const [config, setConfig] = useState<LlmConfigView | null>(null);
  const [source, setSource] = useState<'doc' | 'text'>('doc');
  const [docs, setDocs] = useState<Array<{ id: string; title: string; source: string }>>([]);
  const [docIds, setDocIds] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [count, setCount] = useState(10);
  const [types, setTypes] = useState<string[]>(['single', 'judge', 'fill']);
  const [difficulty, setDifficulty] = useState(2);
  const [skillTag, setSkillTag] = useState('通用');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<AiPreviewResult | null>(null);
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    trainingAdminApi.llmConfig().then(setConfig).catch(() => undefined);
    if (docs.length === 0) {
      knowledgeApi.tree().then((t) => setDocs(flattenDocs(t))).catch(() => setDocs([]));
    }
  }, [open]);

  const doGenerate = async () => {
    if (source === 'doc' && docIds.length === 0) { message.warning('请选择知识库文档'); return; }
    if (source === 'text' && !text.trim()) { message.warning('请粘贴资料正文'); return; }
    setGenerating(true);
    try {
      const res = await trainingAdminApi.aiPreview({
        docIds: source === 'doc' ? docIds : undefined,
        text: source === 'text' ? text : undefined,
        count, types, difficulty, skillTag,
      });
      setPreview(res);
      setSelected(res.items.map((_, i) => String(i)));
      message.success(`模型 ${res.model} 生成了 ${res.items.length} 道题，请勾选后入库`);
    } catch {
      message.error('生成失败，请检查 AI 配置与资料内容');
    } finally {
      setGenerating(false);
    }
  };

  const doSave = async () => {
    if (!preview) return;
    const chosen = preview.items.filter((_, i) => selected.includes(String(i)));
    if (chosen.length === 0) { message.warning('请至少勾选一道题'); return; }
    setSaving(true);
    try {
      const res = await trainingAdminApi.importQuestions({ items: chosen, mode: 'skip', sourceType: 'ai' });
      message.success(`已入库 ${res.created} 道题（草稿），跳过重复 ${res.skipped} 道，可在题库中审核后发布`);
      setPreview(null);
      onDone();
      onCancel();
    } catch {
      message.error('入库失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<QuestionTransferItem> = [
    { title: '题型', dataIndex: 'type', width: 90, render: (t: string) => <Tag bordered={false} color="geekblue">{TYPE_LABELS[t] ?? t}</Tag> },
    { title: '题干', dataIndex: 'stem', ellipsis: true },
    { title: '答案', dataIndex: 'answer', width: 110, ellipsis: true },
    { title: '解析', dataIndex: 'explanation', width: 180, ellipsis: true },
  ];

  return (
    <Modal
      open={open}
      title={<Space><BulbOutlined />AI 智能出题</Space>}
      width={900}
      onCancel={onCancel}
      footer={[
        <Button key="cancel" onClick={onCancel}>关闭</Button>,
        <Button key="gen" icon={<BulbOutlined />} loading={generating} disabled={!config?.configured} onClick={doGenerate}>生成预览</Button>,
        <Button key="save" type="primary" icon={<InboxOutlined />} loading={saving} disabled={!preview} onClick={doSave}>
          入库（{selected.length}）
        </Button>,
      ]}
    >
      {config && !config.configured && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="尚未配置 AI 模型"
          description={<Button size="small" type="link" icon={<SettingOutlined />} onClick={onOpenSettings} style={{ padding: 0 }}>前往 AI 设置</Button>}
        />
      )}
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <Space wrap>
          <Radio.Group value={source} onChange={(e) => setSource(e.target.value)}>
            <Radio.Button value="doc">知识库文档</Radio.Button>
            <Radio.Button value="text">粘贴资料</Radio.Button>
          </Radio.Group>
          {source === 'doc' ? (
            <Select
              mode="multiple"
              allowClear
              style={{ minWidth: 380 }}
              placeholder="选择知识库文档（可多选）"
              value={docIds}
              onChange={setDocIds}
              options={docs.map((d) => ({ value: d.id, label: d.title }))}
              maxTagCount="responsive"
            />
          ) : null}
        </Space>
        {source === 'text' && (
          <Input.TextArea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="粘贴培训资料 / SOP / 话术正文，模型会据此出题（过长会自动截断）" />
        )}
        <Space wrap>
          <span>数量 <InputNumber min={1} max={50} value={count} onChange={(v) => setCount(Number(v) || 10)} style={{ width: 90 }} /></span>
          <span>难度 <Select value={difficulty} onChange={setDifficulty} style={{ width: 100 }} options={[
            { value: 1, label: '1 星·基础' }, { value: 2, label: '2 星·进阶' }, { value: 3, label: '3 星·挑战' },
          ]} /></span>
          <span>能力标签 <Input value={skillTag} onChange={(e) => setSkillTag(e.target.value)} style={{ width: 140 }} /></span>
          <Checkbox.Group value={types} onChange={(v) => setTypes(v as string[])} options={[
            { label: '单选题', value: 'single' }, { label: '判断题', value: 'judge' }, { label: '填空题', value: 'fill' },
          ]} />
        </Space>
        {preview && (
          <>
            <Alert type="info" showIcon message={`模型 ${preview.model} 生成 ${preview.items.length} 道题（请求 ${preview.requested} 道）${preview.docs.length ? ` · 资料：${preview.docs.join(' / ')}` : ''}`} />
            <Table
              rowKey={(_, i) => String(i)}
              size="small"
              dataSource={preview.items}
              columns={columns}
              pagination={false}
              scroll={{ y: 320 }}
              rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
            />
          </>
        )}
      </Space>
    </Modal>
  );
}
