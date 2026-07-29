import { useCallback, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Input,
  Row,
  Select,
  Space,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  CameraOutlined,
  FileTextOutlined,
  ScanOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import type { UploadFile, UploadProps } from 'antd';
import { ticketsApi, type TicketsExtractResult } from '../api';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

export const EXPRESS_OPTIONS = [
  { value: 'sf', label: '顺丰速运' },
  { value: 'yt', label: '圆通速递' },
  { value: 'zt', label: '中通快递' },
  { value: 'yd', label: '韵达速递' },
  { value: 'st', label: '申通快递' },
  { value: 'ems', label: 'EMS' },
  { value: 'jd', label: '京东物流' },
  { value: 'db', label: '德邦快递' },
  { value: 'jt', label: '极兔速递' },
  { value: 'other', label: '其他' },
];

// 订单来源平台枚举（与后端 tickets.service.ts PLATFORM_KEYWORDS 保持一致）
export const PLATFORM_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'jd', label: '京东' },
  { value: 'douyin', label: '抖音' },
  { value: 'pdd', label: '拼多多' },
  { value: 'tb', label: '淘宝' },
  { value: 'tmall', label: '天猫' },
  { value: 'wechat', label: '微信视频号' },
  { value: 'meituan', label: '美团' },
  { value: 'eleme', label: '饿了么' },
  { value: 'kuaishou', label: '快手' },
  { value: 'other', label: '其他' },
];

export const PLATFORM_VALUE_LABEL: Record<string, string> = PLATFORM_OPTIONS.reduce(
  (acc, o) => ({ ...acc, [o.value]: o.label }),
  {},
);


function isImageFile(file: File) {
  return /^image\/(png|jpe?g|webp|bmp|gif)$/i.test(file.type);
}

export interface FieldPatch {
  orderNumber?: string;
  trackingNumber?: string;
  expressCompany?: string;
  sku?: string;
  productName?: string;
  platform?: string;
}

interface Props {
  /** 当识别出结果后，把 patch 应用到表单 */
  onApply: (patch: FieldPatch) => void;
  /** 当前已填入的字段，用于识别前展示/合并 */
  currentValues?: FieldPatch;
  maxImageSizeMb?: number;
}

/**
 * 工单辅助识别面板：
 *  - 方式 1：粘贴/拖拽图片 -> 调用 OCR
 *  - 方式 2：粘贴大段文本 -> 正则提取
 * 识别完成后预览结果，客服确认后点"应用到表单"
 */
export default function OcrRecognitionPanel({
  onApply,
  currentValues,
  maxImageSizeMb = 20,
}: Props) {
  const [tabKey, setTabKey] = useState<'image' | 'text'>('image');
  const [loading, setLoading] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [result, setResult] = useState<TicketsExtractResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const pasteAreaRef = useRef<HTMLTextAreaElement>(null);
  const dropZoneRef = useRef<HTMLDivElement | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const applyNow = useCallback(
    (res: TicketsExtractResult, fromPreviewButton = false) => {
      const patch: FieldPatch = {};
      if (res.orderNumber) patch.orderNumber = res.orderNumber;
      if (res.trackingNumber) patch.trackingNumber = res.trackingNumber;
      if (res.expressCompany) patch.expressCompany = res.expressCompany;
      if (res.sku) patch.sku = res.sku;
      if (res.productName) patch.productName = res.productName;
      if (res.platform) patch.platform = res.platform;
      const hasAny =
        patch.orderNumber !== undefined ||
        patch.trackingNumber !== undefined ||
        patch.expressCompany !== undefined ||
        patch.sku !== undefined ||
        patch.productName !== undefined ||
        patch.platform !== undefined;
      if (!hasAny) {
        message.warning('识别结果为空，未应用任何字段');
        return;
      }
      onApply(patch);
      if (fromPreviewButton) {
        message.success('已把识别结果应用到工单字段');
      }
    },
    [onApply],
  );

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
      setResult(null);
      // 显示预览（用完立刻 revoke，不留存）
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      try {
        const res = await ticketsApi.ocrImage(file);
        setResult(res);
        // 识别有命中字段时自动应用（不强制，用户仍可以在预览区修改）
        if (res.rawText && res.rawText !== 'OCR_PENDING') {
          applyNow(res, false);
        }
        return true;
      } catch (e: any) {
        message.error(
          e?.response?.data?.error?.message || e?.message || '识别失败',
        );
        return false;
      } finally {
        setLoading(false);
        // 图片不留存：撤销 blob URL，GC 会清理 File 对象内存
        setTimeout(() => {
          if (previewUrl) URL.revokeObjectURL(previewUrl);
        }, 60_000);
      }
    },
    [applyNow, maxImageSizeMb, previewUrl],
  );

  const runTextExtract = useCallback(async () => {
    const text = pasteText.trim();
    if (!text) {
      message.warning('请先粘贴或输入待识别的文本');
      return;
    }
    setLoading(true);
    setResult(null);
    try {
      const res = await ticketsApi.extractText(text);
      setResult(res);
      applyNow(res, false);
    } catch (e: any) {
      message.error(
        e?.response?.data?.error?.message || e?.message || '提取失败',
      );
    } finally {
      setLoading(false);
    }
  }, [pasteText, applyNow]);

  // 图片上传/拖拽适配 antd Upload
  const customRequest: UploadProps['customRequest'] = async (options) => {
    const f = options.file as UploadFile as unknown as File;
    const ok = await runImageOcr(f);
    options.onSuccess?.(ok ? { ok: true } : new Error('fail'));
  };

  // 粘贴事件：只在非 text tab 时拦截文本（切到 text tab 并填入）
  // 在 text tab 时让 TextArea 默认行为处理，避免重复插入
  const handlePaste = useCallback(
    async (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      // 只处理图片粘贴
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
      // 文本粘贴：仅在 image tab 时拦截并切到 text tab
      // 在 text tab 时让 TextArea 默认行为处理，不干预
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

  const merged = {
    orderNumber: result?.orderNumber ?? currentValues?.orderNumber ?? '',
    trackingNumber: result?.trackingNumber ?? currentValues?.trackingNumber ?? '',
    expressCompany: result?.expressCompany ?? currentValues?.expressCompany ?? '',
    sku: result?.sku ?? currentValues?.sku ?? '',
    productName: result?.productName ?? currentValues?.productName ?? '',
    platform: result?.platform ?? currentValues?.platform ?? '',
  };

  const trackingCandidates = result?.candidates?.trackingNumbers ?? [];
  const orderCandidates = result?.candidates?.orderNumbers ?? [];
  const skuCandidates = result?.candidates?.skuNumbers ?? [];
  const productNameCandidates = result?.candidates?.productNames ?? [];
  const platformCandidates = result?.candidates?.platforms ?? [];

  return (
    <Card
      size="small"
      title={
        <Space>
          <ScanOutlined style={{ color: '#1677ff' }} />
          <Text strong>快速识别 · 订单号/运单号/快递公司</Text>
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
            文本提取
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
            border: `2px dashed ${isDragOver ? '#1677ff' : '#d9d9d9'}`,
            borderRadius: 8,
            padding: 16,
            textAlign: 'center',
            background: isDragOver ? '#f0f7ff' : '#fafafa',
            transition: 'all 0.2s',
          }}
        >
          <Space direction="vertical" style={{ width: '100%' }}>
            {previewUrl ? (
              <div style={{ marginTop: 4 }}>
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
              <CameraOutlined style={{ fontSize: 24, color: '#1677ff' }} />
              <Paragraph
                style={{ marginTop: 8, marginBottom: 4, color: '#555' }}
              >
                把包含<strong>快递面单</strong>或<strong>订单信息</strong>的截图
                <Text mark style={{ margin: '0 4px' }}>Ctrl/⌘ + V</Text>
                粘贴到这里，或拖拽图片到此区域
              </Paragraph>
              <Text type="secondary" style={{ fontSize: 12 }}>
                图片仅在浏览器和服务器内存中处理，识别完成后不保存
              </Text>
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
                <Button
                  type="primary"
                  icon={<CameraOutlined />}
                  loading={loading}
                >
                  选择图片识别
                </Button>
              </Upload>
            </div>
          </Space>
        </div>
      ) : (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Paragraph style={{ marginBottom: 8, color: '#555' }}>
            从聊天记录/客户系统中<Text mark>复制整段信息</Text>，粘贴到下方。
            自动识别订单号、运单号、快递公司。
          </Paragraph>
          <TextArea
            ref={pasteAreaRef}
            rows={6}
            placeholder={'示例：\n客户：张三\n订单号：JD2025080123456789\n运单号：SF1234567890123\n快递公司：顺丰速运\n问题：少发了一件商品'}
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
              立即提取
            </Button>
          </div>
        </Space>
      )}

      {/* 识别结果预览 + 二次确认应用区 */}
      {result && (
        <div style={{ marginTop: 16 }}>
          {result.rawText === 'OCR_PENDING' ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message="OCR识别失败，请尝试文本提取或检查网络连接"
              description={
                <span>
                  请切换到<Text strong>「文本提取」</Text>
                  标签粘贴文字来识别，或可在后端 .env 配置 OCR_PROVIDER=baidu 使用外部OCR。
                  文件名中若包含单号，已尝试提取：
                  {orderCandidates.length === 0 && trackingCandidates.length === 0
                    ? '（未匹配到）'
                    : ''}
                </span>
              }
            />
          ) : null}

          <Row gutter={[8, 8]} style={{ marginTop: 4 }}>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>
                订单号
              </div>
              <Input
                value={merged.orderNumber}
                onChange={(e) =>
                  setResult({ ...result, orderNumber: e.target.value })
                }
                placeholder="未识别到"
              />
              {orderCandidates.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  {orderCandidates.map((c) => (
                    <Tag
                      key={c}
                      color="blue"
                      style={{ cursor: 'pointer' }}
                      onClick={() =>
                        setResult({ ...result, orderNumber: c })
                      }
                    >
                      候选: {c}
                    </Tag>
                  ))}
                </div>
              )}
            </Col>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>
                运单号
              </div>
              <Input
                value={merged.trackingNumber}
                onChange={(e) =>
                  setResult({ ...result, trackingNumber: e.target.value })
                }
                placeholder="未识别到"
              />
              {trackingCandidates.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  {trackingCandidates.map((c) => (
                    <Tag
                      key={c}
                      color="green"
                      style={{ cursor: 'pointer' }}
                      onClick={() =>
                        setResult({ ...result, trackingNumber: c })
                      }
                    >
                      候选: {c}
                    </Tag>
                  ))}
                </div>
              )}
            </Col>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>
                快递公司
              </div>
              <Select
                value={merged.expressCompany || undefined}
                onChange={(v) => setResult({ ...result, expressCompany: v })}
                options={EXPRESS_OPTIONS}
                placeholder="未识别到"
                allowClear
                style={{ width: '100%' }}
              />
            </Col>
            <Col xs={24} md={6}>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>
                商品 SKU / 编号
              </div>
              <Input
                value={merged.sku}
                onChange={(e) =>
                  setResult({ ...result, sku: e.target.value })
                }
                placeholder="未识别到"
              />
              {skuCandidates.length > 0 && (
                <div style={{ marginTop: 6 }}>
                  {skuCandidates.map((c) => (
                    <Tag
                      key={c}
                      color="orange"
                      style={{ cursor: 'pointer' }}
                      onClick={() => setResult({ ...result, sku: c })}
                    >
                      候选: {c}
                    </Tag>
                  ))}
                </div>
              )}
            </Col>
          </Row>
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>
              订单来源平台
            </div>
            <Select
              value={merged.platform || undefined}
              onChange={(v) => setResult({ ...result, platform: v })}
              options={PLATFORM_OPTIONS}
              placeholder="未识别到"
              allowClear
              style={{ width: 260 }}
            />
            {platformCandidates.length > 0 && (
              <div style={{ marginTop: 6 }}>
                {platformCandidates.map((c) => (
                  <Tag
                    key={c}
                    color="purple"
                    style={{ cursor: 'pointer' }}
                    onClick={() => setResult({ ...result, platform: c })}
                  >
                    候选: {PLATFORM_OPTIONS.find((o: { value: string; label: string }) => o.value === c)?.label || c}
                  </Tag>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>
              商品名称
            </div>
            <Input.TextArea
              value={merged.productName}
              onChange={(e) => setResult({ ...result, productName: e.target.value })}
              placeholder="未识别到（一般为宝贝标题/商品标题）"
              rows={2}
            />
            {productNameCandidates.length > 0 && (
              <div style={{ marginTop: 6 }}>
                {productNameCandidates.map((c) => (
                  <Tag
                    key={c}
                    color="geekblue"
                    style={{ cursor: 'pointer', maxWidth: '100%' }}
                    onClick={() => setResult({ ...result, productName: c })}
                  >
                    候选: {c.length > 60 ? c.slice(0, 60) + '…' : c}
                  </Tag>
                ))}
              </div>
            )}
          </div>

          <div style={{ marginTop: 12, textAlign: 'right' }}>
            <Button
              type="primary"
              icon={<ScanOutlined />}
              onClick={() => applyNow(result, true)}
            >
              应用到工单字段
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
