import { useCallback, useRef, useState } from 'react';
import { Alert, Button, Card, Col, Input, Row, Space, Tag, Typography, Upload, message } from 'antd';
import {
  CameraOutlined,
  CopyOutlined,
  FileTextOutlined,
  ScanOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { UploadFile, UploadProps } from 'antd';
import { ticketsApi, type OcrExtractedField, type TicketsExtractResult } from '../api';
import { preprocessImageForOcr } from '../utils/ocrImage';
import ServhubSelect from './ServhubSelect';
import HelpTip from './HelpTip';
import {
  EXPRESS_OPTIONS,
  OCR_ENUM_OPTIONS,
  PLATFORM_OPTIONS,
} from '../constants/ocr';

export { EXPRESS_OPTIONS, PLATFORM_OPTIONS };

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

function isImageFile(file: File) {
  return /^image\/(png|jpe?g|webp|bmp|gif)$/i.test(file.type);
}

/** OCR 识别结果补丁：键为预置字段 key（或 rawText），customFields 为规则 fieldKey 直接回填的字段 */
export interface FieldPatch {
  [key: string]: string | Record<string, string> | undefined;
  rawText?: string;
  customFields?: Record<string, string>;
}

interface Props {
  onApply: (patch: FieldPatch) => boolean | void;
  maxImageSizeMb?: number;
}

/** 将接口返回的识别结果转换为字段补丁（所有预置字段 key 通用处理） */
export function fieldValuePatch(res: TicketsExtractResult): FieldPatch {
  const patch: FieldPatch = {};
  for (const field of res.fields ?? []) {
    if (!field.value) continue;
    if (field.mode === 'preset' && field.preset) {
      patch[field.preset] = field.value;
    } else if (field.fieldKey) {
      patch.customFields = { ...(patch.customFields ?? {}), [field.fieldKey]: field.value };
    }
  }
  // 兼容旧版接口：没有 fields 列表时回退读取顶层字段
  if (!Array.isArray(res.fields)) {
    const legacyKeys = ['name', 'phone', 'email', 'company', 'address', 'idCard', 'date', 'amount', 'number', 'url', 'productName', 'orderNumber', 'trackingNumber', 'expressCompany', 'sku', 'platform'];
    for (const key of legacyKeys) {
      const value = (res as unknown as Record<string, unknown>)[key];
      if (typeof value === 'string' && value && patch[key] === undefined) patch[key] = value;
    }
  }
  const raw = res.text || res.rawText;
  if (raw && raw !== 'OCR_PENDING') patch.rawText = raw.slice(0, 20000);
  return patch;
}

export default function OcrRecognitionPanel({ onApply, maxImageSizeMb = 20 }: Props) {
  const [tabKey, setTabKey] = useState<'image' | 'text'>('image');
  const [loading, setLoading] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [result, setResult] = useState<TicketsExtractResult | null>(null);
  const [showEmptyFields, setShowEmptyFields] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const pasteAreaRef = useRef<HTMLTextAreaElement>(null);
  const dropZoneRef = useRef<HTMLDivElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const applyNow = useCallback(
    (res: TicketsExtractResult, fromButton = false) => {
      const patch = fieldValuePatch(res);
      let applied = false;
      try {
        applied = onApply(patch) !== false;
      } catch {
        applied = false;
      }
      if (fromButton && applied) {
        message.success('已把识别结果应用到映射字段');
      }
      return applied;
    },
    [onApply],
  );

  const updateResult = useCallback((res: TicketsExtractResult | null) => {
    setResult(res);
    setShowEmptyFields(false);
  }, []);

  const runImageOcr = useCallback(
    async (file: File) => {
      if (!isImageFile(file)) {
        message.error('仅支持 PNG/JPG/WebP/BMP/GIF 图片');
        return false;
      }
      if (file.size > maxImageSizeMb * 1024 * 1024) {
        message.error(`图片超过 ${maxImageSizeMb}MB 限制`);
        return false;
      }
      setLoading(true);
      updateResult(null);
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      try {
        // 上传前做灰度 / 深色反色 / 自动对比度预处理，提升截图文字识别率
        const prepared = await preprocessImageForOcr(file);
        const res = await ticketsApi.ocrImage(prepared, file.name);
        updateResult(res);
        if (res.text && res.text !== 'OCR_PENDING' && !res.needsReview) {
          const patch = fieldValuePatch(res);
          if (Object.keys(patch).some((key) => key !== 'rawText')) {
            applyNow(res, false);
          }
        }
        return true;
      } catch (e: any) {
        message.error(e?.response?.data?.error?.message || e?.message || '识别失败');
        return false;
      } finally {
        setLoading(false);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    },
    [applyNow, maxImageSizeMb, updateResult],
  );

  const runTextExtract = useCallback(async () => {
    const text = pasteText.trim();
    if (!text) {
      message.warning('请先粘贴或输入待识别的文本');
      return;
    }
    setLoading(true);
    updateResult(null);
    try {
      const res = await ticketsApi.extractText(text);
      updateResult(res);
      const patch = fieldValuePatch(res);
      if (Object.keys(patch).some((key) => key !== 'rawText')) {
        applyNow(res, false);
      }
    } catch (e: any) {
      message.error(e?.response?.data?.error?.message || e?.message || '提取失败');
    } finally {
      setLoading(false);
    }
  }, [pasteText, applyNow, updateResult]);

  const customRequest: UploadProps['customRequest'] = (options) => {
    void (async () => {
      const f = options.file as unknown as File;
      const ok = await runImageOcr(f);
      options.onSuccess?.(ok ? { ok: true } : new Error('fail'));
    })();
  };

  const handlePaste = useCallback(
    async (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'file' && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) {
            setTabKey('image');
            e.preventDefault();
            await runImageOcr(f);
            return;
          }
        }
      }
      const text = e.clipboardData?.getData('text');
      if (text && tabKey !== 'text') {
        e.preventDefault();
        setTabKey('text');
        setPasteText(text);
      }
    },
    [runImageOcr, tabKey],
  );

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const img = files.find((f) => isImageFile(f));
      if (img) {
        setTabKey('image');
        await runImageOcr(img);
      }
    },
    [runImageOcr],
  );

  const updateFieldValue = (ruleId: string, value: string) => {
    if (!result) return;
    const fields = (result.fields ?? []).map((field) =>
      field.ruleId === ruleId ? { ...field, value } : field,
    );
    setResult({ ...result, fields });
  };

  const fullText = result?.text || (result?.rawText && result.rawText !== 'OCR_PENDING' ? result.rawText : '');
  const allFields = result?.fields ?? [];
  const matchedFields = allFields.filter((field) => Boolean(field.value) || (field.candidates?.length ?? 0) > 0);
  const emptyFields = allFields.filter((field) => !field.value && !(field.candidates?.length ?? 0));
  const patchForCount = result ? fieldValuePatch(result) : {};
  const mappedCount = result
    ? Object.entries(patchForCount).filter(([key, value]) => key !== 'rawText' && key !== 'customFields' && typeof value === 'string' && value).length +
      Object.keys((patchForCount.customFields as Record<string, string> | undefined) ?? {}).length
    : 0;

  const renderField = (field: OcrExtractedField) => {
    const sourceOptions = field.preset ? OCR_ENUM_OPTIONS[field.preset] ?? [] : [];
    const displayValue =
      (field.value && sourceOptions.find((option) => option.value === field.value)?.label) ||
      field.value;
    return (
      <Col xs={24} md={12} key={field.ruleId}>
        <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>{field.name}</div>
        <ServhubSelect
          style={{ width: '100%' }}
          value={field.value}
          options={[
            { value: '', label: field.value ? '不应用' : '未匹配' },
            ...(sourceOptions.length > 0
              ? [
                  ...sourceOptions.map((option) => ({ value: option.value, label: option.label })),
                  ...(field.value && !sourceOptions.some((option) => option.value === field.value)
                    ? [{ value: field.value, label: displayValue }]
                    : []),
                ]
              : field.value
                ? [{ value: field.value, label: field.value }]
                : []),
          ]}
          onChange={(value) => updateFieldValue(field.ruleId, String(value ?? ''))}
        />
        {(field.candidates?.length ?? 0) > 0 ? (
          <div style={{ marginTop: 6 }}>
            {field.candidates.map((candidate) => (
              <Tag
                key={candidate}
                color="blue"
                style={{ cursor: 'pointer' }}
                onClick={() => updateFieldValue(field.ruleId, candidate)}
              >
                候选: {candidate}
              </Tag>
            ))}
          </div>
        ) : null}
      </Col>
    );
  };

  return (
    <Card
      size="small"
      title={
        <Space>
          <ScanOutlined style={{ color: '#0085d0' }} />
          <Text strong>OCR 文字识别 · 通用识别</Text>
        </Space>
      }
      extra={
        <Space size={4}>
          <Button
            size="small"
            icon={<CameraOutlined />}
            type={tabKey === 'image' ? 'primary' : 'default'}
            onClick={() => setTabKey('image')}
          >
            图片识别
          </Button>
          <Button
            size="small"
            icon={<FileTextOutlined />}
            type={tabKey === 'text' ? 'primary' : 'default'}
            onClick={() => setTabKey('text')}
          >
            文本识别
          </Button>
        </Space>
      }
      onPaste={handlePaste}
    >
      {tabKey === 'image' ? (
        <div
          ref={dropZoneRef}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          style={{
            border: `2px dashed ${isDragOver ? '#0085d0' : '#d9d9d9'}`,
            borderRadius: 8,
            padding: 16,
            textAlign: 'center',
            background: isDragOver ? '#f0f7ff' : '#fafafa',
            transition: 'all 0.2s',
          }}
        >
          <Space direction="vertical" style={{ width: '100%' }}>
            {previewUrl ? (
              <div style={{ marginTop: 4, maxHeight: 180, overflow: 'hidden' }}>
                <img
                  src={previewUrl}
                  alt="preview"
                  style={{
                    maxWidth: '100%',
                    maxHeight: 180,
                    borderRadius: 6,
                    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  }}
                />
              </div>
            ) : null}
            <div>
              <CameraOutlined style={{ fontSize: 24, color: '#0085d0' }} />
              <div style={{ marginTop: 8, marginBottom: 4, color: '#555' }}>
                <Space size={4}>
                  <span>粘贴或拖拽图片，识别全文并提取字段</span>
                  <HelpTip title="上传前会自动做灰度与对比度优化以提升识别率；图片仅在浏览器和服务器内存中处理，识别完成后不保存。" />
                </Space>
              </div>
            </div>
            <div>
              <Upload
                name="image"
                listType="text"
                multiple={false}
                maxCount={1}
                showUploadList={false}
                accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
                customRequest={customRequest}
                disabled={loading}
              >
                <Button type="primary" icon={<CameraOutlined />} loading={loading}>
                  选择图片识别
                </Button>
              </Upload>
            </div>
          </Space>
        </div>
      ) : (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Paragraph style={{ marginBottom: 8, color: '#555' }}>
            粘贴聊天记录、邮件、系统截图文字或任何需要识别的文本，系统返回全文并按规则提取字段。
          </Paragraph>
          <TextArea
            ref={pasteAreaRef}
            rows={6}
            placeholder={'示例：\n客户：张三\n手机号：13800138000\n邮箱：zhangsan@example.com\n合同编号：HT-2026-001\n金额：¥12,800.00\n截止日期：2026-12-31\n问题：……'}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div>
            <Button
              type="primary"
              icon={<SearchOutlined />}
              onClick={runTextExtract}
              loading={loading}
              disabled={!pasteText.trim()}
            >
              立即识别
            </Button>
          </div>
        </Space>
      )}

      {result && (
        <div style={{ marginTop: 16 }}>
          {result.rawText === 'OCR_PENDING' ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="OCR 未返回可用文字"
              description="请重新上传更清晰的图片，或切换到「文本识别」直接粘贴文字；管理员可在「系统设置 → OCR 识别」调整识别规则。"
            />
          ) : null}

          {result.needsReview && result.rawText !== 'OCR_PENDING' ? (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="识别结果需要人工确认"
              description={
                <div>
                  {(result.warnings?.length ? result.warnings : ['检测到多个候选值']).map((warning) => (
                    <div key={warning}>• {warning}</div>
                  ))}
                </div>
              }
            />
          ) : null}

          {fullText ? (
            <>
              <Row justify="space-between" align="middle" style={{ marginBottom: 6 }}>
                <Text strong>识别全文</Text>
                <Button
                  size="small"
                  type="text"
                  icon={<CopyOutlined />}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(fullText);
                      message.success('已复制识别全文');
                    } catch {
                      message.warning('复制失败，请手动选择文本复制');
                    }
                  }}
                >
                  复制全文
                </Button>
              </Row>
              <TextArea value={fullText} autoSize={{ minRows: 3, maxRows: 8 }} readOnly style={{ marginBottom: 12 }} />
            </>
          ) : null}

          {allFields.length > 0 ? (
            <>
              <Row justify="space-between" align="middle" style={{ marginBottom: 6 }}>
                <Space size={4}>
                  <Text strong>按规则识别字段</Text>
                  <HelpTip title="规则可在「系统设置 → OCR 识别」中配置；只展示有命中结果的字段。" />
                </Space>
                {emptyFields.length > 0 ? (
                  <Button type="link" size="small" onClick={() => setShowEmptyFields((v) => !v)}>
                    {showEmptyFields ? `收起未匹配字段（${emptyFields.length}）` : `显示未匹配字段（${emptyFields.length}）`}
                  </Button>
                ) : null}
              </Row>
              {matchedFields.length > 0 ? (
                <Row gutter={[8, 12]}>{matchedFields.map((field) => renderField(field))}</Row>
              ) : (
                <Space size={4}>
                  <Text type="secondary">未匹配到预置字段，已保留识别全文</Text>
                  <HelpTip title="可在「系统设置 → OCR 识别」中调整预置规则或添加自定义正则规则。" />
                </Space>
              )}
              {showEmptyFields && emptyFields.length > 0 ? (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px dashed #e5e7eb' }}>
                  <Text type="secondary" style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
                    以下已启用规则未在本次内容中匹配到结果
                  </Text>
                  <Row gutter={[8, 12]}>{emptyFields.map((field) => renderField(field))}</Row>
                </div>
              ) : null}
            </>
          ) : fullText ? (
            <Space size={4}>
              <Text type="secondary">未启用字段提取规则，仅展示识别全文</Text>
              <HelpTip title="可在「系统设置 → OCR 识别」中启用预置规则或添加自定义正则规则。" />
            </Space>
          ) : null}

          {fullText ? (
            <div style={{ marginTop: 12 }}>
              <Button type="primary" onClick={() => applyNow(result, true)} disabled={mappedCount === 0}>
                应用到表单字段
              </Button>
              {mappedCount === 0 ? (
                <span style={{ marginLeft: 10, verticalAlign: 'middle' }}>
                  <HelpTip title="没有可回填的字段，请先在「实体设计 → 工单 → OCR 识别字段映射」配置目标字段，或在 OCR 规则里填写回填字段名。" />
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
