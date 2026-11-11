import { useEffect, useState } from 'react';
import { Dropdown, Upload, message } from 'antd';
import { CameraOutlined, DeleteOutlined, UserOutlined } from '@ant-design/icons';
import { workbenchApi } from '../../api';
import { useAuthStore } from '../../stores/auth';
import { resolveAvatar } from '../../utils/defaultAvatar';
import { compressImage } from './images';

interface AvatarUploaderProps {
  avatar?: string | null;
  /** 用户性别（来自 /auth/me）；仅在无自定义头像时用于选择默认图 */
  gender?: string | null;
  name: string;
  size?: number;
  editable?: boolean;
  onUpdated?: (avatar: string | null) => void;
}

/**
 * 头像：没有自定义头像时按性别显示内置默认图；性别未知则显示通用人形图标
 * （不用姓名首字，避免不礼貌的观感，也不靠姓名猜性别）。
 * 点击可直接上传新头像，右键菜单可查看/清除。
 */
export default function AvatarUploader({
  avatar,
  gender,
  name,
  size = 64,
  editable = true,
  onUpdated,
}: AvatarUploaderProps) {
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState<string | null>(avatar ?? null);
  const setSessionAvatar = useAuthStore((state) => state.setAvatar);

  // 头像数据常常是异步到达的（首屏先渲染组件、之后才拿到 /auth/me 或 profile）。
  // 只在挂载时读一次 props 会让组件永远停在占位图，表现为「上传后刷新就没了」。
  useEffect(() => {
    setCurrent(avatar ?? null);
  }, [avatar]);

  // current 仅代表「用户已上传的自定义头像」，不把内置默认图混进来，
  // 以免清除菜单、上传回写等逻辑误把默认图当成用户上传内容。
  const displaySrc = resolveAvatar({ avatar: current, gender });

  const save = async (next: string | null) => {
    setSaving(true);
    try {
      const result = await workbenchApi.updateAvatar(next);
      setCurrent(result.avatar);
      // 服务端已落库，同步写回会话缓存与 store：刷新首帧、顶栏、个人资料页一致
      setSessionAvatar(result.avatar);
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
      className={`wb-avatar${editable ? ' wb-avatar--editable' : ''}${displaySrc ? '' : ' wb-avatar--empty'}`}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {displaySrc ? <img src={displaySrc} alt={name} /> : <UserOutlined />}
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
