import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Space, Spin, Typography, Upload, message, type UploadProps } from 'antd';
import { DeleteOutlined, PlayCircleOutlined, SaveOutlined, UploadOutlined } from '@ant-design/icons';
import { attachmentsApi, settingsApi, type NavigationSettings } from '../../api';
import { normalizeNavigationSettings } from '../../navigation/config';
import { UploadTaskList, useUploadTasks } from '../../components/UploadProgress';

const { Text, Title } = Typography;

type SoundKey =
  | 'helpNotificationSoundAttachmentId'
  | 'ticketNotificationSoundAttachmentId'
  | 'ticketReminderSoundAttachmentId'
  | 'announcementNotificationSoundAttachmentId'
  | 'todoNotificationSoundAttachmentId';

const SOUND_ITEMS: Array<{ key: SoundKey; title: string; description: string }> = [
  {
    key: 'helpNotificationSoundAttachmentId',
    title: '在线求助铃声',
    description: '同事发起在线求助时播放。',
  },
  {
    key: 'ticketNotificationSoundAttachmentId',
    title: '新工单默认铃声',
    description: '工单提醒规则没有单独指定铃声时播放。',
  },
  {
    key: 'ticketReminderSoundAttachmentId',
    title: '工单催办铃声',
    description: '有人点击工单“催办”后，接收人收到提醒时播放。',
  },
  {
    key: 'announcementNotificationSoundAttachmentId',
    title: '通知公告铃声',
    description: '收到新的通知/公告时播放。',
  },
  {
    key: 'todoNotificationSoundAttachmentId',
    title: '待办下发铃声',
    description: '收到新下发的待办任务时播放（单次与每日循环都生效）。',
  },
];

export default function NotificationSoundSettingsPanel() {
  const [config, setConfig] = useState<NavigationSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<SoundKey | null>(null);
  const [maxSizeMb, setMaxSizeMb] = useState(10);
  // 上传进度：支持取消、失败原因与「继续等待」
  const uploads = useUploadTasks();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [navigation, attachmentConfig] = await Promise.all([
        settingsApi.getNavigation(),
        attachmentsApi.getConfig(),
      ]);
      setConfig(normalizeNavigationSettings(navigation));
      setMaxSizeMb(attachmentConfig.maxSizeMb);
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message || '通知铃声配置加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const uploadSound = (key: SoundKey): UploadProps['customRequest'] => async ({
    file,
    onSuccess,
    onError,
  }) => {
    const selected = file as File;
    if (!selected.type.startsWith('audio/')) {
      message.error('请选择音频文件');
      onError?.(new Error('请选择音频文件'));
      return;
    }
    if (selected.size > maxSizeMb * 1024 * 1024) {
      const errorMessage = `铃声音频不能超过附件设置中的 ${maxSizeMb}MB 限制`;
      message.error(errorMessage);
      onError?.(new Error(errorMessage));
      return;
    }
    setUploadingKey(key);
    const attachment = await uploads.start(
      { name: selected.name, size: selected.size, scope: `sound:${key}` },
      ({ signal, onProgress }) =>
        attachmentsApi.upload(selected, 'NotificationSound', 'global', { signal, onProgress }),
    );
    setUploadingKey(null);
    if (!attachment) {
      // 失败原因已显示在进度卡片里，这里只复位 Upload 自身的状态
      onError?.(new Error('铃声上传未完成'));
      return;
    }
    setConfig((current) => current ? { ...current, [key]: attachment.id } : current);
    message.success('铃声已上传，请点击保存配置');
    onSuccess?.(attachment);
  };

  const preview = async (attachmentId?: string) => {
    if (!attachmentId) return;
    try {
      const blob = await attachmentsApi.previewBlob(attachmentId);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true });
      await audio.play();
    } catch {
      message.error('铃声播放失败');
    }
  };

  const save = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const saved = await settingsApi.updateNavigation(config);
      setConfig(normalizeNavigationSettings(saved));
      message.success('通知铃声配置已保存');
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message || '通知铃声配置保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Spin spinning={loading}>
      <div style={{ maxWidth: 860 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
          <div>
            <Title level={5} style={{ margin: 0 }}>通知铃声</Title>
            <Text type="secondary">
              支持 MP3、WAV、OGG 等浏览器可播放的音频格式，当前单文件上限为 {maxSizeMb}MB。
            </Text>
          </div>
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()}>
            保存配置
          </Button>
        </div>

        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {SOUND_ITEMS.map((item) => {
            const attachmentId = config?.[item.key];
            return (
              <Card key={item.key} size="small">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
                  <div>
                    <Text strong>{item.title}</Text>
                    <div><Text type="secondary">{item.description}</Text></div>
                    <div style={{ marginTop: 4 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {attachmentId ? '已选择自定义铃声' : '当前使用系统默认提示音'}
                      </Text>
                    </div>
                  </div>
                  <Space wrap>
                    <Upload
                      accept="audio/*"
                      showUploadList={false}
                      customRequest={uploadSound(item.key)}
                    >
                      <Button icon={<UploadOutlined />} loading={uploadingKey === item.key}>
                        上传铃声
                      </Button>
                    </Upload>
                    <Button
                      icon={<PlayCircleOutlined />}
                      disabled={!attachmentId}
                      onClick={() => void preview(attachmentId)}
                    >
                      试听
                    </Button>
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      disabled={!attachmentId}
                      onClick={() => setConfig((current) => current ? { ...current, [item.key]: '' } : current)}
                    >
                      恢复默认
                    </Button>
                  </Space>
                </div>
                <UploadTaskList
                  tasks={uploads.tasksFor(`sound:${item.key}`)}
                  onCancel={uploads.cancel}
                  onRetry={uploads.retry}
                  onKeepWaiting={uploads.keepWaiting}
                  onDismiss={uploads.dismiss}
                  compact
                  style={{ marginTop: 10 }}
                />
              </Card>
            );
          })}
        </Space>
      </div>
    </Spin>
  );
}
