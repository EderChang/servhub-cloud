import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Input,
  Popconfirm,
  Row,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import { DeleteOutlined, PlusOutlined, ReloadOutlined, SaveOutlined, ScanOutlined } from '@ant-design/icons';
import { ticketsApi, type OcrCorrection, type OcrExtractedField, type OcrRule, type OcrRulesConfig } from '../../api';
import ServhubSelect from '../../components/ServhubSelect';
import HelpTip from '../../components/HelpTip';
import { OCR_PRESET_META } from '../../constants/ocr';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

const PRESET_OPTIONS = OCR_PRESET_META.map((item) => ({
  value: item.key,
  label: `${item.label}（内置提取）`,
}));

const MODE_OPTIONS = [
  { value: 'preset', label: '预置规则' },
  { value: 'regex', label: '自定义正则' },
];

const QUICK_RULES: Array<{ name: string; pattern: string; description: string }> = [
  { name: '手机号', pattern: '1[3-9]\\d{9}', description: '匹配 11 位中国大陆手机号' },
  { name: '金额', pattern: '[¥￥]\\s*(\\d+(?:\\.\\d{1,2})?)', description: '匹配 ¥/￥ 后的金额数字' },
  { name: '日期', pattern: '(\\d{4}[-/年]\\d{1,2}[-/月]\\d{1,2}日?)', description: '匹配 2026-12-26 / 2026年12月26日 等日期' },
  { name: '邮箱', pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', description: '匹配电子邮箱地址' },
  { name: '身份证号', pattern: '\\b\\d{17}[\\dXx]\\b', description: '匹配 18 位居民身份证号' },
  { name: '编号/单号', pattern: '(?:编号|编码|单号|号码|序列号|No\\.?)[\\s:：#]*([A-Za-z0-9][A-Za-z0-9\\-_/]{2,31})', description: '匹配「编号 / 单号 / No.」后的字母数字编号' },
  { name: '网址', pattern: 'https?://[^\\s]+', description: '匹配 http/https 链接' },
];

function newRuleId() {
  return `rule-${Math.random().toString(36).slice(2, 10)}`;
}

export default function OcrSettingsPanel() {
  const [config, setConfig] = useState<OcrRulesConfig>({ generic: true, rules: [], corrections: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [testText, setTestText] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ text?: string; fields?: OcrExtractedField[] } | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    ticketsApi
      .getOcrRules()
      .then((res) => setConfig({ generic: res.generic !== false, rules: res.rules ?? [], corrections: res.corrections ?? [] }))
      .catch((err) => setLoadError(err?.message ?? '读取 OCR 设置失败'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const updateRule = (id: string, patch: Partial<OcrRule>) => {
    setConfig((prev) => ({
      ...prev,
      rules: prev.rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    }));
  };

  const addRule = (mode: 'preset' | 'regex') => {
    setConfig((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        mode === 'preset'
          ? { id: newRuleId(), name: '新预置规则', enabled: true, mode: 'preset', preset: 'name', fieldKey: '' }
          : { id: newRuleId(), name: '自定义正则', enabled: true, mode: 'regex', pattern: '', fieldKey: '' },
      ],
    }));
  };

  const addQuickRule = (item: { name: string; pattern: string; description: string }) => {
    setConfig((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        {
          id: newRuleId(),
          name: item.name,
          enabled: true,
          mode: 'regex',
          pattern: item.pattern,
          fieldKey: '',
          description: item.description,
        },
      ],
    }));
  };

  const removeRule = (id: string) => {
    setConfig((prev) => ({ ...prev, rules: prev.rules.filter((rule) => rule.id !== id) }));
  };

  const updateCorrection = (index: number, patch: Partial<OcrCorrection>) => {
    setConfig((prev) => ({
      ...prev,
      corrections: (prev.corrections ?? []).map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  };

  const addCorrection = () => {
    setConfig((prev) => ({
      ...prev,
      corrections: [...(prev.corrections ?? []), { from: '', to: '' }],
    }));
  };

  const removeCorrection = (index: number) => {
    setConfig((prev) => ({
      ...prev,
      corrections: (prev.corrections ?? []).filter((_, i) => i !== index),
    }));
  };

  const save = async () => {
    setSaving(true);
    try {
      const cleaned: OcrRulesConfig = {
        generic: config.generic !== false,
        rules: config.rules.map((rule) => ({
          ...rule,
          name: rule.name.trim(),
          preset: rule.mode === 'preset' ? (rule.preset ?? 'name') : undefined,
          pattern: rule.mode === 'regex' ? (rule.pattern ?? '').trim() : undefined,
          flags: rule.mode === 'regex' ? (rule.flags ?? '').trim() : undefined,
          fieldKey: rule.fieldKey?.trim() || undefined,
          description: rule.description?.trim() || undefined,
        })),
        corrections: (config.corrections ?? [])
          .map((item) => ({ from: item.from.trim(), to: item.to.trim() }))
          .filter((item) => item.from && item.from !== item.to),
      };
      const res = await ticketsApi.saveOcrRules(cleaned);
      setConfig({ generic: res.generic !== false, rules: res.rules ?? [], corrections: res.corrections ?? [] });
      message.success('OCR 识别规则已保存');
    } catch {
      // 请求层已统一提示后端返回的错误信息（如正则语法错误）
    } finally {
      setSaving(false);
    }
  };

  const resetDefaults = async () => {
    setResetting(true);
    try {
      const res = await ticketsApi.resetOcrRules();
      setConfig({ generic: res.generic !== false, rules: res.rules ?? [], corrections: res.corrections ?? [] });
      setTestResult(null);
      message.success('已恢复默认 OCR 规则');
    } catch {
      // 请求层已提示
    } finally {
      setResetting(false);
    }
  };

  const runTest = async () => {
    const text = testText.trim();
    if (!text) {
      message.warning('请先输入测试文本或粘贴示例');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      // 测试使用已保存规则；提示用户先保存修改
      const res = await ticketsApi.extractText(text);
      setTestResult({ text: res.text || res.rawText, fields: res.fields ?? [] });
    } catch {
      // 请求层已提示
    } finally {
      setTesting(false);
    }
  };

  return (
    <Spin spinning={loading}>
      <Space direction="vertical" size={16} style={{ width: '100%', maxWidth: 1040 }}>
        {loadError ? (
          <Alert
            type="error"
            showIcon
            message="读取 OCR 设置失败"
            description={loadError}
            action={<Button size="small" onClick={load}>重试</Button>}
          />
        ) : null}

        <Card
          title={
            <Space>
              <ScanOutlined style={{ color: '#0085d0' }} />
              <Text strong>通用 OCR 与字段提取规则</Text>
              <HelpTip
                title="通用 OCR 读取图片或文本中的全部文字。下方规则决定额外提取并回填工单的字段：预置规则覆盖姓名、手机号、邮箱、公司、地址、身份证、日期、金额、编号、网址、名称等常见信息，也可按需启用订单号、运单号等业务单据字段；自定义正则规则取捕获组 1（无捕获组取整段匹配）。目标字段名填写工单字段 key 后可直接回填。"
              />
            </Space>
          }
          extra={
            <Space>
              <Popconfirm title="恢复默认规则？" description="将丢弃当前所有自定义规则并恢复默认预置规则（通用信息与业务单据）。" onConfirm={() => void resetDefaults()}>
                <Button icon={<ReloadOutlined />} loading={resetting}>恢复默认</Button>
              </Popconfirm>
              <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
                保存规则
              </Button>
            </Space>
          }
        >
          <Space style={{ marginBottom: 12 }} wrap>
            <Button icon={<PlusOutlined />} onClick={() => addRule('preset')}>添加预置规则</Button>
            <Button icon={<PlusOutlined />} onClick={() => addRule('regex')}>添加正则规则</Button>
            <Divider type="vertical" />
            <Text type="secondary" style={{ fontSize: 12 }}>快速添加：</Text>
            {QUICK_RULES.map((item) => (
              <Button key={item.name} size="small" onClick={() => addQuickRule(item)}>
                {item.name}
              </Button>
            ))}
          </Space>

          {config.rules.length === 0 ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="当前没有任何提取规则"
              description="OCR 仍会返回完整识别文本，但不会自动提取字段；可点击上方按钮添加预置规则或自定义正则规则。"
            />
          ) : null}

          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            {config.rules.map((rule, index) => (
              <Card key={rule.id} size="small" bodyStyle={{ padding: 12 }} style={{ background: '#fafbfc' }}>
                <Row gutter={[10, 8]} align="middle">
                  <Col flex="none">
                    <Switch
                      checked={rule.enabled}
                      onChange={(checked) => updateRule(rule.id, { enabled: checked })}
                      checkedChildren="启用"
                      unCheckedChildren="停用"
                    />
                  </Col>
                  <Col flex="220px">
                    <Input
                      value={rule.name}
                      placeholder={`规则 ${index + 1} 名称`}
                      onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                      maxLength={40}
                    />
                  </Col>
                  <Col flex="140px">
                    <ServhubSelect
                      style={{ width: '100%' }}
                      value={rule.mode}
                      options={MODE_OPTIONS}
                      onChange={(value) => {
                        const mode = (value as 'preset' | 'regex') || 'preset';
                        updateRule(rule.id, {
                          mode,
                          ...(mode === 'preset' ? { preset: rule.preset ?? 'name' } : { pattern: rule.pattern ?? '' }),
                        });
                      }}
                    />
                  </Col>
                  {rule.mode === 'preset' ? (
                    <Col flex="220px">
                      <ServhubSelect
                        style={{ width: '100%' }}
                        value={rule.preset ?? 'name'}
                        options={PRESET_OPTIONS}
                        onChange={(value) => updateRule(rule.id, { preset: value as OcrRule['preset'] })}
                      />
                    </Col>
                  ) : (
                    <>
                      <Col flex="auto">
                        <Input
                          value={rule.pattern ?? ''}
                          placeholder="正则表达式，例如：1[3-9]\\d{9}"
                          onChange={(e) => updateRule(rule.id, { pattern: e.target.value })}
                          maxLength={500}
                        />
                      </Col>
                      <Col flex="72px">
                        <Input
                          value={rule.flags ?? ''}
                          placeholder="flags"
                          title="可选：i / m / s / u（自动附加 g）"
                          onChange={(e) => updateRule(rule.id, { flags: e.target.value })}
                          maxLength={5}
                        />
                      </Col>
                    </>
                  )}
                  <Col flex="190px">
                    <Input
                      value={rule.fieldKey ?? ''}
                      placeholder="回填字段名（可选）"
                      onChange={(e) => updateRule(rule.id, { fieldKey: e.target.value })}
                      maxLength={64}
                    />
                  </Col>
                  <Col flex="none">
                    <Popconfirm title="删除这条规则？" onConfirm={() => removeRule(rule.id)}>
                      <Button type="text" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  </Col>
                </Row>
              </Card>
            ))}
          </Space>
        </Card>

        <Card
          title={
            <Space>
              <Text strong>错别字纠正</Text>
              <HelpTip title="按「识别错的词 → 正确写法」维护词库，命中后先替换再做字段提取，识别全文也会显示纠正后的结果；长词优先、单次替换，避免链式误改。修改后需点击右上角「保存规则」生效。" />
            </Space>
          }
          extra={<Button icon={<PlusOutlined />} onClick={addCorrection}>添加纠正词</Button>}
        >
          {(config.corrections ?? []).length === 0 ? (
            <Text type="secondary" style={{ fontSize: 12 }}>暂无纠正词；遇到反复识别错的专有词（如产品名、公司名）可在此补充。</Text>
          ) : (
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              {(config.corrections ?? []).map((item, index) => (
                <Row key={index} gutter={[10, 8]} align="middle" wrap={false}>
                  <Col flex="auto">
                    <Input
                      value={item.from}
                      placeholder="识别错的词，如：智蔬"
                      maxLength={40}
                      onChange={(e) => updateCorrection(index, { from: e.target.value })}
                    />
                  </Col>
                  <Col flex="none"><Text type="secondary">→</Text></Col>
                  <Col flex="auto">
                    <Input
                      value={item.to}
                      placeholder="正确写法，如：智慧"
                      maxLength={40}
                      onChange={(e) => updateCorrection(index, { to: e.target.value })}
                    />
                  </Col>
                  <Col flex="none">
                    <Button type="text" danger icon={<DeleteOutlined />} onClick={() => removeCorrection(index)} />
                  </Col>
                </Row>
              ))}
            </Space>
          )}
        </Card>

        <Card title={<Space><Text strong>规则测试</Text><HelpTip title="使用已保存的规则测试提取效果；修改规则后请先保存再测试。" /></Space>}>
          <TextArea
            rows={5}
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            placeholder="例如：客户：张三 手机号：13800138000 合同编号：HT-2026-001 金额：¥12,800.00 截止日期：2026-12-31"
          />
          <div style={{ marginTop: 10 }}>
            <Button type="primary" loading={testing} onClick={() => void runTest()}>测试提取</Button>
          </div>
          {testResult ? (
            <div style={{ marginTop: 14 }}>
              {(testResult.fields ?? []).length > 0 ? (
                <Row gutter={[10, 10]}>
                  {(testResult.fields ?? []).map((field) => (
                    <Col xs={24} md={12} key={field.ruleId}>
                      <div style={{ fontSize: 12, color: '#888' }}>{field.name}</div>
                      <div style={{ fontWeight: 600 }}>{field.value || '—'}</div>
                      {(field.candidates?.length ?? 0) > 1 ? (
                        <div style={{ marginTop: 4 }}>
                          {field.candidates.map((c) => (
                            <Tag key={c}>{c}</Tag>
                          ))}
                        </div>
                      ) : null}
                    </Col>
                  ))}
                </Row>
              ) : (
                <Text type="secondary">未匹配到任何字段（识别全文仍会在工单 OCR 面板中显示）</Text>
              )}
              {testResult.text ? (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>识别全文</div>
                  <TextArea value={testResult.text} autoSize={{ minRows: 2, maxRows: 6 }} readOnly />
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      </Space>
    </Spin>
  );
}
