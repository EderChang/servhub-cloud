// 背景图上传 + 裁剪：上传后可用鼠标拖动调整裁剪位置，输出适配目标比例的裁剪结果
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal, Slider, Space, Typography, Upload, message } from 'antd';
import { InboxOutlined, ScissorOutlined } from '@ant-design/icons';

export interface CoverCropValue {
  /** 背景图附件 ID */
  attachmentId: string;
  /** 裁剪参数：相对于原图的偏移与缩放（百分比） */
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface Props {
  /** 当前附件 ID */
  value?: string | null;
  /** 裁剪参数 */
  crop?: { scale?: number; offsetX?: number; offsetY?: number } | null;
  /** 目标显示比例（宽/高），默认卡片 96 高、宽度自适应 */
  aspectRatio?: number;
  /** 上传回调：返回附件 ID */
  onUpload: (file: File) => Promise<string>;
  onChange?: (value: CoverCropValue | null) => void;
  /** 预览用取图地址 */
  srcUrl?: (attachmentId: string) => string;
  height?: number;
  label?: string;
}

/**
 * 背景图裁剪器。
 *
 * 上传原图后，用一个与目标比例一致的裁剪框预览，
 * 用户可拖动画面调整裁剪区域、拖动滑块缩放，
 * 最终把裁剪参数（scale/offsetX/offsetY）交给上层保存。
 */
export default function CoverUploader({
  value,
  crop,
  onUpload,
  onChange,
  srcUrl,
  height = 96,
  label = '背景图',
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(100);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [open, setOpen] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // 已有附件：直接用附件地址预览
  useEffect(() => {
    if (value && srcUrl && !previewUrl) {
      setPreviewUrl(srcUrl(value));
    }
  }, [value, srcUrl, previewUrl]);

  useEffect(() => {
    if (crop) {
      setScale(crop.scale ?? 100);
      setOffset({ x: crop.offsetX ?? 0, y: crop.offsetY ?? 0 });
    }
  }, [crop?.scale, crop?.offsetX, crop?.offsetY]);

  const emit = useCallback((s: number, o: { x: number; y: number }) => {
    if (!value) return;
    onChange?.({ attachmentId: value, scale: s, offsetX: o.x, offsetY: o.y });
  }, [value, onChange]);

  /** 选择文件：本地预览，尚未上传 */
  const handlePick = (f: File) => {
    if (!f.type.startsWith('image/')) {
      message.error('请选择图片文件');
      return false;
    }
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
    setScale(100);
    setOffset({ x: 0, y: 0 });
    setOpen(true);
    return false;
  };

  /** 上传并保存裁剪参数 */
  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const id = await onUpload(file);
      onChange?.({ attachmentId: id, scale, offsetX: offset.x, offsetY: offset.y });
      message.success('背景图已上传');
      setOpen(false);
      setFile(null);
    } catch {
      message.error('上传失败');
    } finally {
      setUploading(false);
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    const next = { x: drag.ox + dx, y: drag.oy + dy };
    setOffset(next);
    emit(scale, next);
  };
  const onPointerUp = () => {
    if (drag) setDrag(null);
  };

  const currentSrc = previewUrl;

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <div
          style={{
            width: 180,
            height,
            borderRadius: 8,
            overflow: 'hidden',
            background: currentSrc ? 'transparent' : 'linear-gradient(135deg, #1677ff 0%, #69b1ff 100%)',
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
            // 与横幅/课程卡实际渲染完全一致：object-fit cover 铺满 + 缩放/偏移
            <img
              src={currentSrc}
              alt="背景图缩略图"
              draggable={false}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale / 100})`,
                pointerEvents: 'none',
                userSelect: 'none',
              }}
            />
          ) : (
            '未设置'
          )}
        </div>
        <div style={{ flex: 1 }}>
          <Space direction="vertical" size={6} style={{ width: '100%' }}>
            <Upload
              accept="image/*"
              showUploadList={false}
              beforeUpload={handlePick}
              maxCount={1}
            >
              <Button icon={<InboxOutlined />}>上传背景图</Button>
            </Upload>
            {currentSrc && (
              <>
                <Button
                  icon={<ScissorOutlined />}
                  onClick={() => setOpen(true)}
                  size="small"
                >
                  调整裁剪
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    // 自适应：等比铺满容器、居中显示，不做手动裁剪
                    setScale(100);
                    setOffset({ x: 0, y: 0 });
                    emit(100, { x: 0, y: 0 });
                    message.success('已切换为自适应（等比铺满、居中显示）');
                  }}
                >
                  自适应
                </Button>
              </>
            )}
            {value && (
              <Button
                danger
                size="small"
                onClick={() => {
                  setPreviewUrl(null);
                  onChange?.(null);
                }}
              >
                移除背景图
              </Button>
            )}
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              上传后可拖动画面调整裁剪位置，缩放滑块调整取景范围
            </Typography.Text>
          </Space>
        </div>
      </div>

      <Modal
        title="裁剪背景图"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={handleUpload}
        okText={file ? '上传并保存' : '确定'}
        confirmLoading={uploading}
        destroyOnClose
      >
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          style={{
            position: 'relative',
            width: '100%',
            height: 260,
            overflow: 'hidden',
            borderRadius: 8,
            background: '#f5f5f5',
            cursor: 'move',
            touchAction: 'none',
            userSelect: 'none',
          }}
        >
          {currentSrc && (
            <img
              ref={imgRef}
              src={currentSrc}
              alt="背景图预览"
              draggable={false}
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                // 与横幅/课程卡实际渲染一致：等比 cover 铺满，缩放/偏移叠加
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) scale(${scale / 100})`,
                transformOrigin: 'center',
                maxWidth: 'none',
                pointerEvents: 'none',
                userSelect: 'none',
              }}
            />
          )}
          {/* 裁剪框 */}
          <div
            style={{
              position: 'absolute',
              inset: 16,
              border: '2px dashed #1677ff',
              borderRadius: 6,
              pointerEvents: 'none',
              boxShadow: '0 0 0 9999px rgba(0,0,0,0.25)',
            }}
          />
        </div>
        <div style={{ marginTop: 14, display: 'flex', gap: 8, alignItems: 'center' }}>
          <Typography.Text type="secondary">缩放</Typography.Text>
          <Slider
            min={100}
            max={300}
            value={scale}
            onChange={(v) => {
              setScale(v);
              emit(v, offset);
            }}
            onChangeComplete={(v) => emit(v, offset)}
            style={{ flex: 1 }}
          />
          <Button
            size="small"
            onClick={() => {
              setScale(100);
              setOffset({ x: 0, y: 0 });
              emit(100, { x: 0, y: 0 });
            }}
          >
            自适应
          </Button>
        </div>
      </Modal>
    </div>
  );
}
