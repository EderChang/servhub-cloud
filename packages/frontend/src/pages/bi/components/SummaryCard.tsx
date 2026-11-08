import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Space, Spin, Switch, Tag, Tooltip, message } from 'antd';
import {
  BulbOutlined,
  CheckCircleOutlined,
  CopyOutlined,
  DownOutlined,
  ReloadOutlined,
  RobotOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { biApi } from '../../../api';
import {
  buildSummary,
  type SummaryInput,
  type SummaryMode,
  type SummarySection,
} from '../summaryAnalysis';
import './summary-card.css';

interface SummaryCardProps {
  title: string;
  input: SummaryInput;
  mode: SummaryMode;
  loading?: boolean;
  onModeChange?: (mode: SummaryMode) => void;
}

const AI_NOTICE: Record<string, string> = {
  not_configured: '尚未在「AI 设置」中配置模型，已自动使用内置规则分析。',
  llm_error: '模型调用未成功，已自动回退到内置规则分析。',
  disabled: '服务端未启用 AI 解读，已自动使用内置规则分析。',
  endpoint: 'AI 接口暂不可用（可能尚未部署后端更新），已自动使用内置规则分析。',
};

function sectionPlainText(section: SummarySection): string {
  return [`【${section.title}】`, ...section.points.map((point) => `· ${point}`)].join('\n');
}

export default function SummaryCard({
  title,
  input,
  mode,
  loading = false,
  onModeChange,
}: SummaryCardProps) {
  const summary = useMemo(() => buildSummary(input), [input]);
  const [expanded, setExpanded] = useState(true);
  const [aiText, setAiText] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const factsRef = useRef(summary.facts);
  factsRef.current = summary.facts;

  // 只在「筛选后的事实」变化或用户手动重算时调用模型，避免每次渲染都发请求。
  useEffect(() => {
    if (mode !== 'ai') {
      setAiText('');
      setAiModel('');
      setAiNotice('');
      setAiLoading(false);
      return undefined;
    }
    if (!summary.hasData) {
      setAiText('');
      setAiLoading(false);
      setAiNotice('当前没有可分析的数据。');
      return undefined;
    }
    let cancelled = false;
    setAiLoading(true);
    setAiNotice('');
    const timer = window.setTimeout(async () => {
      try {
        const result = await biApi.generateSummary({
          facts: factsRef.current,
          focus: input.focus,
        });
        if (cancelled) return;
        if (result?.available && result.text) {
          setAiText(result.text);
          setAiModel(result.model ?? '');
          setAiNotice('');
        } else {
          setAiText('');
          setAiModel('');
          setAiNotice(AI_NOTICE[result?.reason ?? ''] ?? '模型暂不可用，已自动使用内置规则分析。');
        }
      } catch {
        if (!cancelled) {
          setAiText('');
          setAiModel('');
          setAiNotice(AI_NOTICE.endpoint);
        }
      } finally {
        if (!cancelled) setAiLoading(false);
      }
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, summary.signature, summary.hasData, input.focus, reloadToken]);

  const plainText = useMemo(() => {
    const lines = [
      title,
      summary.headline,
      '',
      ...summary.sections.map(sectionPlainText),
    ];
    if (aiText) lines.splice(2, 0, '', '【AI 解读】', aiText);
    return lines.join('\n');
  }, [title, summary, aiText]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(plainText);
      message.success('已复制数据总结');
    } catch {
      message.warning('复制失败，请手动选择文本');
    }
  }, [plainText]);

  const engineLabel = mode === 'ai' ? 'AI 增强' : '内置规则';

  return (
    <Card
      className="bi-summary-card bi-visual-card"
      size="small"
      styles={{ body: { height: '100%', padding: 0, minHeight: 0 } }}
    >
      <div className="bi-summary-inner">
        <header className="bi-summary-header">
          <div className="bi-summary-title-wrap">
            <span className="bi-summary-title-icon" aria-hidden>
              <BulbOutlined />
            </span>
            <span className="bi-summary-title">{title}</span>
            <Tag
              className={`bi-summary-engine-tag ${mode === 'ai' ? 'is-ai' : ''}`}
              icon={mode === 'ai' ? <RobotOutlined /> : <CheckCircleOutlined />}
            >
              {engineLabel}
            </Tag>
            <span className="bi-summary-auto">跟随筛选自动更新</span>
          </div>
          <Space size={4} wrap>
            <Tooltip title="开启后调用系统已配置的模型生成解读；未配置或调用失败会自动回退到内置分析">
              <span className="bi-summary-switch">
                <span className="bi-summary-switch-label">AI</span>
                <Switch
                  size="small"
                  checked={mode === 'ai'}
                  disabled={!onModeChange}
                  onChange={(checked) => onModeChange?.(checked ? 'ai' : 'local')}
                  aria-label="切换 AI 增强解读"
                />
              </span>
            </Tooltip>
            {mode === 'ai' && (
              <Tooltip title="重新生成 AI 解读">
                <Button
                  type="text"
                  size="small"
                  icon={<ReloadOutlined />}
                  onClick={() => setReloadToken((value) => value + 1)}
                  disabled={aiLoading}
                  aria-label="重新生成 AI 解读"
                />
              </Tooltip>
            )}
            <Tooltip title="复制总结文本">
              <Button
                type="text"
                size="small"
                icon={<CopyOutlined />}
                onClick={handleCopy}
                aria-label="复制总结文本"
              />
            </Tooltip>
            <Tooltip title={expanded ? '收起要点' : '展开全部要点'}>
              <Button
                type="text"
                size="small"
                icon={expanded ? <UpOutlined /> : <DownOutlined />}
                onClick={() => setExpanded((value) => !value)}
                aria-label={expanded ? '收起要点' : '展开全部要点'}
              />
            </Tooltip>
          </Space>
        </header>

        <div className="bi-summary-scroll">
          <Spin spinning={loading} size="small">
            <div className="bi-summary-highlights">
              {summary.highlights.map((item) => (
                <div className="bi-summary-highlight" key={item.label}>
                  <span className="bi-summary-highlight-label">{item.label}</span>
                  <span className={`bi-summary-highlight-value tone-${item.tone}`}>{item.value}</span>
                </div>
              ))}
            </div>

            <p className={`bi-summary-headline ${summary.hasData ? '' : 'is-empty'}`}>
              {summary.headline}
            </p>

            {mode === 'ai' && (
              <div className="bi-summary-ai-block">
                <div className="bi-summary-ai-head">
                  <RobotOutlined /> <span>AI 解读</span>
                  {aiModel && <span className="bi-summary-ai-model">{aiModel}</span>}
                  {aiLoading && <span className="bi-summary-ai-loading">生成中…</span>}
                </div>
                {aiText ? (
                  <div className="bi-summary-ai-text">{aiText}</div>
                ) : aiNotice ? (
                  <div className="bi-summary-ai-notice">{aiNotice}</div>
                ) : (
                  <div className="bi-summary-ai-notice">正在准备解读…</div>
                )}
              </div>
            )}

            {expanded && (
              <div className="bi-summary-sections">
                {summary.sections.map((section) => (
                  <section className={`bi-summary-section tone-${section.tone}`} key={section.key}>
                    <h4 className="bi-summary-section-title">
                      <span className="bi-summary-tone-dot" aria-hidden />
                      {section.title}
                    </h4>
                    <ul className="bi-summary-points">
                      {section.points.map((point, index) => (
                        <li key={`${section.key}-${index}`}>{point}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}

            <footer className="bi-summary-footer">
              分析口径：当前筛选后显示的 KPI、趋势、主体分布与异常数据 · 内置规则分析无需任何外部服务
            </footer>
          </Spin>
        </div>
      </div>
    </Card>
  );
}
