// 背景图上传 + 裁剪
//
// 设计要点（修的就是「裁剪框和实际尺寸不相符、长条图一导入就被放大」）：
// 1. 裁剪框本身按目标宽高比（横幅 6:1、课程卡 3:1）绘制，框内所见 = 页面上所得；
// 2. 图片基准尺寸有两种：铺满裁切（cover）/ 完整显示（width）。长条图默认走「完整显示」，
//    按宽度铺开、不会被 cover 放大好几倍；
// 3. 偏移量按容器百分比存储，同一组参数在 1280 和 1920 宽的屏幕上观感一致。
import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Segmented, Slider, Space, Tooltip, Typography, Upload, message } from 'antd';
import { InboxOutlined, ScissorOutlined, UndoOutlined } from '@ant-design/icons';
import CoverImage from './CoverImage';
import {
  COURSE_COVER_ASPECT,
  COVER_FIT_HINTS,
  COVER_FIT_LABELS,
  coverImgStyle,
  normalizeCrop,
  suggestFit,
  type CoverCropParams,
  type CoverFit,
} from './cover-crop';

export type { CoverCropParams };

export interface CoverCropValue extends CoverCropParams {
  /** 背景图附件 ID */
  attachmentId: string;
}

interface Props {
  /** 当前附件 ID */
  value?: string | null;
  /** 裁剪参数 */
  crop?: CoverCropParams | null;
  /** 目标显示比例（宽/高）。必须与真实渲染处一致，否则裁剪框会和实际尺寸错位 */
  aspectRatio?: number;
  /** 上传回调：返回附件 ID */
  onUpload: (file: File) => Promise<string>;
  onChange?: (value: CoverCropValue | null) => void;
  /** 预览用取图地址 */
  srcUrl?: (attachmentId: string) => string;
  /** 缩略图宽度 */
  thumbWidth?: number;
  label?: string;
}

const OFFSET_LIMIT = 120; // 偏移百分比上限，避免把图拖到完全看不见

function clampPct(v: number) {
  return Math.min(Math.max(v, -OFFSET_LIMIT), OFFSET_LIMIT);
}

export default function CoverUploader({
  value,
  crop,
  aspectRatio = COURSE_COVER_ASPECT,
  onUpload,
  onChange,
  srcUrl,
  thumbWidth = 240,
  label = '背景图',
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(100);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [fit, setFit] = useState<CoverFit>('cover');
  const [naturalRatio, setNaturalRatio] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [open, setOpen] = useState(false);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number; w: number; h: number } | null>(null);
  /** 附件 ID 用 ref 同步：上传成功的瞬间 value 还没回流，拖拽/滑块要用最新值 */
  const idRef = useRef<string | null>(value ?? null);
  /** 首次载入原图时按图片比例自动选适配方式，用户手动改过就不再覆盖 */
  const autoFitRef = useRef(true);

  useEffect(() => {
    idRef.current = value ?? null;
  }, [value]);

  // 已有附件：直接用附件地址预览
  useEffect(() => {
    if (value && srcUrl && !previewUrl) setPreviewUrl(srcUrl(value));
  }, [value, srcUrl, previewUrl]);

  // 弹窗关闭时把上层传来的裁剪参数同步到本地，保证缩略图与已保存配置一致
  useEffect(() => {
    if (open) return;
    const c = normalizeCrop(crop);
    setScale(c.scale);
    setOffset({ x: c.offsetX, y: c.offsetY });
    setFit(c.fit);
    autoFitRef.current = !crop?.fit;
  }, [crop?.scale, crop?.offsetX, crop?.offsetY, crop?.fit, open]);

  /** 统一出口：状态与上层表单一起更新 */
  const apply = (patch: Partial<{ scale: number; x: number; y: number; fit: CoverFit }>) => {
    const next = {
      scale: patch.scale ?? scale,
      x: patch.x ?? offset.x,
      y: patch.y ?? offset.y,
      fit: patch.fit ?? fit,
    };
    if (patch.scale !== undefined) setScale(next.scale);
    if (patch.x !== undefined || patch.y !== undefined) setOffset({ x: next.x, y: next.y });
    if (patch.fit !== undefined) setFit(next.fit);
    const id = idRef.current;
    if (id) {
      onChange?.({
        attachmentId: id,
        scale: next.scale,
        offsetX: next.x,
        offsetY: next.y,
        fit: next.fit,
      });
    }
  };

  /** 打开裁剪弹窗时把已保存的裁剪参数灌进本地状态 */
  const openEditor = () => {
    const c = normalizeCrop(crop);
    setScale(c.scale);
    setOffset({ x: c.offsetX, y: c.offsetY });
    setFit(c.fit);
    autoFitRef.current = !crop?.fit;
    setOpen(true);
  };

  const handlePick = (f: File) => {
    if (!f.type.startsWith('image/')) {
      message.error('请选择图片文件');
    } else {
      if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
      setFile(f);
      setPreviewUrl(URL.createObjectURL(f));
      setScale(100);
      setOffset({ x: 0, y: 0 });
      setFit('cover');
      setNaturalRatio(null);
      autoFitRef.current = true;
      setOpen(true);
    }
  };

  const handleUpload = async () => {
    if (!file) {
      setOpen(false);
      return;
    }
    setUploading(true);
    try {
      const id = await onUpload(file);
      idRef.current = id;
      onChange?.({ attachmentId: id, scale, offsetX: offset.x, offsetY: offset.y, fit });
      message.success('背景图已上传');
      setOpen(false);
      setFile(null);
    } catch {
      message.error('上传失败');
    } finally {
      setUploading(false);
    }
  };

  /** 原图加载完：按真实比例决定默认适配方式（长条图 = 完整显示，不会一进来就放大） */
  const handleImgLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const el = e.currentTarget;
    const ratio = el.naturalWidth / el.naturalHeight;
    setNaturalRatio(ratio);
    if (!autoFitRef.current) return;
    autoFitRef.current = false;
    const suggested = suggestFit(ratio, aspectRatio);
    if (suggested !== fit) apply({ fit: suggested });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const box = frameRef.current?.getBoundingClientRect();
    if (!box) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y, w: box.width, h: box.height };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const nx = clampPct(d.ox + ((e.clientX - d.x) / d.w) * 100);
    const ny = clampPct(d.oy + ((e.clientY - d.y) / d.h) * 100);
    apply({ x: nx, y: ny });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  const currentSrc = previewUrl;
  const previewCrop = { scale, offsetX: offset.x, offsetY: offset.y, fit };

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <div
          style={{
            width: thumbWidth,
            aspectRatio: `${aspectRatio} / 1`,
            borderRadius: 8,
            overflow: 'hidden',
            background: currentSrc ? '#f5f5f5' : 'linear-gradient(135deg, #0085d0 0%, #67e8f9 100%)',
            border: '1px solid #f0f0f0',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(255,255,255,0.9)',
            fontSize: 12,
            position: 'relative',
          }}
        >
          {currentSrc ? (
            // 与实际横幅/卡片同一套渲染样式，缩略图所见即最终效果
            <CoverImage src={currentSrc} crop={previewCrop} aspectRatio={aspectRatio} />
          ) : (
            '未设置'
          )}
        </div>
        <div style={{ flex: 1 }}>
          <Space direction="vertical" size={6} style={{ width: '100%' }}>
            <Upload
            accept="image/*"
            showUploadList={false}
            beforeUpload={(f) => {
              handlePick(f);
              return false;
            }}
            maxCount={1}>
              <Button icon={<InboxOutlined />}>上传{label}</Button>
            </Upload>
            {currentSrc && (
              <>
                <Button icon={<ScissorOutlined />} onClick={openEditor} size="small">
                  调整裁剪
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    // 复位：铺满裁切、居中、不缩放
                    apply({ scale: 100, x: 0, y: 0, fit: 'cover' });
                    message.success('已复位为铺满裁切、居中显示');
                  }}
                >
                  复位
                </Button>
              </>
            )}
            {value && (
              <Button
                danger
                size="small"
                onClick={() => {
                  if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
                  idRef.current = null;
                  setPreviewUrl(null);
                  setFile(null);
                  onChange?.(null);
                }}
              >
                移除背景图
              </Button>
            )}
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              显示比例 {aspectRatio}:1，上传后可拖动画面调整取景
            </Typography.Text>
          </Space>
        </div>
      </div>

      <Modal
        title={`裁剪${label}（显示区域 ${aspectRatio}:1）`}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={handleUpload}
        okText={file ? '上传并保存' : '确定'}
        confirmLoading={uploading}
        width={aspectRatio >= 5 ? 900 : 720}
        destroyOnClose
      >
        {/* 裁剪框 = 最终显示区域：宽度占满，高度由目标比例决定 */}
        <div
          ref={frameRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: `${aspectRatio} / 1`,
            overflow: 'hidden',
            borderRadius: 8,
            background:
              'repeating-conic-gradient(#f0f0f0 0% 25%, #fafafa 0% 50%) 50% / 16px 16px',
            cursor: 'grab',
            touchAction: 'none',
            userSelect: 'none',
            outline: '1px dashed #0085d0',
            outlineOffset: -1,
          }}
        >
          {currentSrc && (
            <>
              {/* 与页面一致：完整显示时长条图上下空出的部分用模糊铺底补上 */}
              {fit === 'width' && (
                <img
                  src={currentSrc}
                  alt=""
                  aria-hidden
                  draggable={false}
                  style={{
                    ...coverImgStyle({ fit: 'cover' }),
                    transform: 'translate(-50%, -50%) scale(1.15)',
                    filter: 'blur(28px) saturate(1.15)',
                    opacity: 0.9,
                  }}
                />
              )}
              <img
                src={currentSrc}
                alt="背景图预览"
                draggable={false}
                onLoad={handleImgLoad}
                style={coverImgStyle(previewCrop)}
              />
            </>
          )}
        </div>

        <div style={{ marginTop: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            适配方式
          </Typography.Text>
          <Segmented
            size="small"
            value={fit}
            onChange={(v) => apply({ fit: v as CoverFit })}
            options={(['cover', 'width'] as CoverFit[]).map((k) => ({
              value: k,
              label: (
                <Tooltip title={COVER_FIT_HINTS[k]}>
                  <span>{COVER_FIT_LABELS[k]}</span>
                </Tooltip>
              ),
            }))}
          />
          <Button
            size="small"
            icon={<UndoOutlined />}
            onClick={() => apply({ scale: 100, x: 0, y: 0 })}
          >
            居中复位
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 12, marginLeft: 'auto' }}>
            {naturalRatio ? `原图 ${naturalRatio.toFixed(2)}:1` : ''}
          </Typography.Text>
        </div>

        <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
          <Typography.Text type="secondary">缩放</Typography.Text>
          <Slider
            min={100}
            max={300}
            value={scale}
            onChange={(v) => apply({ scale: v })}
            style={{ flex: 1 }}
            tooltip={{ formatter: (v) => `${v}%` }}
          />
        </div>

        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          虚线框内就是学员实际看到的区域；拖动画面可微调位置。
          {fit === 'width' ? '当前为完整显示：整张图按宽度铺开，上下用同图模糊铺底。' : '当前为铺满裁切：图片等比填满整个区域。'}
        </Typography.Text>
      </Modal>
    </div>
  );
}
