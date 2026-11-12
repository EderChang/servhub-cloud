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
  | 'todoNotificationSoundAttachmentId'
  | 'callRingtoneSoundAttachmentId'
  | 'callHoldSoundAttachmentId';

interface SoundItem {
  key: SoundKey;
  title: string;
  description: string;
}

interface SoundGroup {
  title: string;
  hint?: string;
  items: SoundItem[];
}

const SOUND_GROUPS: SoundGroup[] = [
  {
    title: '通知铃声',
    items: [
      {
        key: 'announcementNotificationSoundAttachmentId',
        title: '统一通知铃声',
        description:
          '公告、工单提醒、工单催办、待办下发。未上传时使用系统内置提示音。',
      },
    ],
  },
  {
    title: '电话铃声',
    hint: '用于内部语音通话与在线求助',
    items: [
      {
        key: 'callRingtoneSoundAttachmentId',
        title: '呼入等待铃声',
        description:
          '来电与呼出等待接听时循环播放，未上传时使用系统默认铃声。',
      },
      {
        key: 'callHoldSoundAttachmentId',
        title: '呼叫保持提示音',
        description: '通话被保持/恢复时播放的提示音。',
      },
      {
        key: 'helpNotificationSoundAttachmentId',
        title: '在线求助提示音',
        description:
          '收到同事在线求助时播放，未上传时使用统一通知铃声。',
      },
    ],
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

        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {SOUND_GROUPS.map((group) => (
            <div key={group.title}>
              <div style={{ marginBottom: 8 }}>
                <Text strong style={{ fontSize: 14 }}>{group.title}</Text>
                {group.hint ? (
                  <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>{group.hint}</Text>
                ) : null}
              </div>
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {group.items.map((item) => {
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
          ))}
        </Space>
      </div>
    </Spin>
  );
}
