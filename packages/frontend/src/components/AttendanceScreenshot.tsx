import { useState } from 'react';
import { Button, Image, Typography, message } from 'antd';

interface AttendanceScreenshotProps {
  /** 该记录是否上传过截图（后端只返回标记，图片按需单独拉取） */
  has?: boolean;
  /** 拉取图片：返回 data URL，没有图片时返回 null */
  load: () => Promise<{ image: string | null }>;
  width?: number;
  emptyText?: string;
}

/**
 * 打卡截图单元：有图时显示缩略图（点击可放大），没有图时给出明确文案，
 * 避免点了「查看截图」没反应，让人误以为是权限或功能坏了。
 */
export default function AttendanceScreenshot({
  has,
  load,
  width = 52,
  emptyText = '无截图',
}: AttendanceScreenshotProps) {
  const [image, setImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);

  if (!has) {
    return (
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {emptyText}
      </Typography.Text>
    );
  }
  if (image) {
    return (
      <Image
        src={image}
        width={width}
        height={Math.round(width * 0.72)}
        style={{ objectFit: 'cover', borderRadius: 6 }}
      />
    );
  }
  return (
    <Button
      size="small"
      loading={loading}
      onClick={async () => {
        setLoading(true);
        try {
          const result = await load();
          if (result.image) {
            setImage(result.image);
            setEmpty(false);
          } else {
            setEmpty(true);
            message.info('这条记录没有上传截图（系统签到不采集照片）');
          }
        } catch (error) {
          message.error(error instanceof Error ? error.message : '截图加载失败');
        } finally {
          setLoading(false);
        }
      }}
    >
      {empty ? '重新加载' : '查看截图'}
    </Button>
  );
}
