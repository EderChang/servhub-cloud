import { useState } from 'react';
import { Dropdown, Upload, message } from 'antd';
import { CameraOutlined, DeleteOutlined, UserOutlined } from '@ant-design/icons';
import { workbenchApi } from '../../api';
import { compressImage } from './images';

interface AvatarUploaderProps {
  avatar?: string | null;
  name: string;
  size?: number;
  editable?: boolean;
  onUpdated?: (avatar: string | null) => void;
}

/**
 * 头像：没有头像时显示通用人形图标（不用姓名首字，避免不礼貌的观感）；
 * 点击可直接上传新头像，右键菜单可查看/清除。
 */
export default function AvatarUploader({
  avatar,
  name,
  size = 64,
  editable = true,
  onUpdated,
}: AvatarUploaderProps) {
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState<string | null>(avatar ?? null);

  const save = async (next: string | null) => {
    setSaving(true);
    try {
      const result = await workbenchApi.updateAvatar(next);
      setCurrent(result.avatar);
      onUpdated?.(result.avatar);
      message.success(next ? '头像已更新' : '头像已清除');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '头像保存失败');
    } finally {
      setSaving(false);
    }
  };

  const beforeUpload = async (file: File) => {
    try {
      const image = await compressImage(file, { maxSize: 320, maxLength: 300_000 });
      await save(image);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '图片处理失败');
    }
    return false;
  };

  const body = (
    <div
      className={`wb-avatar${editable ? ' wb-avatar--editable' : ''}${current ? '' : ' wb-avatar--empty'}`}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {current ? <img src={current} alt={name} /> : <UserOutlined />}
      {editable && (
        <span className="wb-avatar__mask" aria-hidden>
          <CameraOutlined />
        </span>
      )}
      {saving && <span className="wb-avatar__loading" aria-hidden />}
    </div>
  );

  if (!editable) return body;

  return (
    <Dropdown
      trigger={['contextMenu']}
      menu={{
        items: current
          ? [
              {
                key: 'remove',
                icon: <DeleteOutlined />,
                label: '清除头像',
                onClick: () => void save(null),
              },
            ]
          : [],
      }}
    >
      <Upload accept="image/png,image/jpeg,image/webp" showUploadList={false} beforeUpload={beforeUpload}>
        {body}
      </Upload>
    </Dropdown>
  );
}
