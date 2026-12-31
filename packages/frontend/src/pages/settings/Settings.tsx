import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tabs,
  Typography,
  message,
} from 'antd';
import {
  CloudSyncOutlined,
  DeleteOutlined,
  MenuOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SettingOutlined,
  BellOutlined,
  FileProtectOutlined,
  SoundOutlined,
  PaperClipOutlined,
  MailOutlined,
  ClearOutlined,
  SafetyCertificateOutlined,
  SafetyOutlined,
  BgColorsOutlined,
  FolderOpenOutlined,
  ClockCircleOutlined,
  RobotOutlined,
  ScanOutlined,
  EyeInvisibleOutlined,
  GlobalOutlined,
  ApartmentOutlined,
} from '@ant-design/icons';

import { settingsApi } from '../../api';
import { useI18n } from '../../i18n';
import NavigationSettingsPanel from './NavigationSettingsPanel';
import TicketReminderSettings from './TicketReminderSettings';
import AttachmentSettingsPanel from './AttachmentSettingsPanel';
import CleanupSettingsPanel from './CleanupSettingsPanel';
import LicenseSettingsPanel from './LicenseSettingsPanel';
import StorageSettingsPanel from './StorageSettingsPanel';
import LegalSettingsPanel from './LegalSettingsPanel';
import NotificationSoundSettingsPanel from './NotificationSoundSettingsPanel';
import MailSettingsPanel from './MailSettingsPanel';
import SessionSecuritySettingsPanel from './SessionSecuritySettingsPanel';
import TwoFactorPolicyPanel from './TwoFactorPolicyPanel';
import DomainLoginSettingsPanel from './DomainLoginSettingsPanel';
import ThemeSettingsPanel from './ThemeSettingsPanel';
import AttendanceSettingsPanel from './AttendanceSettingsPanel';
import AiSettingsPanel from './AiSettingsPanel';
import OcrSettingsPanel from './OcrSettingsPanel';
import WatermarkSettingsPanel from './WatermarkSettingsPanel';
import LanguageSettingsPanel from './LanguageSettingsPanel';
import HelpTip from '../../components/HelpTip';
import './settings.css';

const { Title, Text } = Typography;

interface SettingItem {
  key: string;
  value: unknown;
  type: string;
}

const TYPE_OPTIONS = [
  { value: 'string', sourceLabel: '文字' },
  { value: 'number', sourceLabel: '数字' },
  { value: 'boolean', sourceLabel: '开关值' },
  { value: 'json', sourceLabel: '结构化数据' },
];

function buildTypeLabels(t: (text: string) => string): Record<string, string> {
  return Object.fromEntries(
    TYPE_OPTIONS.map((item) => [item.value, t(item.sourceLabel)]),
  );
}

function formatValue(value: unknown, type: string): string {
  if (type === 'json' && value != null) return JSON.stringify(value, null, 2);
  return value == null ? '' : String(value);
}

import SupportContact from '../../components/SupportContact';

export default function Settings() {
  const { t } = useI18n();
  // 支持 /settings?tab=ai 这类深链，其他页面（培训学院、知识库、BI 中心）的「AI 设置」入口统一跳到这里
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'navigation');
  const typeLabels = buildTypeLabels(t);
  const typeOptions = TYPE_OPTIONS.map((item) => ({ value: item.value, label: t(item.sourceLabel) }));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingItem[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await settingsApi.list();
      const items = (list as SettingItem[]).filter(
        (item) =>
          item.key !== 'navigation.layout' &&
          item.key !== 'attachment.maxSizeMb' &&
          item.key !== 'security.session' &&
          item.key !== 'site.theme' &&
          item.key !== 'hrms.nameSplit' &&
          // AI 模型接入由上方「AI 设置」标签页专门维护（含 API Key，不应以原始 JSON 暴露在高级参数里）
          item.key !== 'training.llm' &&
          // AI 提示词自定义覆盖项同样由「AI 设置 → 提示词模板」维护
          item.key !== 'ai.prompts' &&
          item.key !== 'ocr.rules' &&
          item.key !== 'ui.watermark',
      );
      setSettings(items);
      setValues(
        Object.fromEntries(
          items.map((item) => [item.key, formatValue(item.value, item.type)]),
        ),
      );
    } catch (loadError) {
      const err = loadError as { message?: string };
      setError(err.message ?? t('加载设置失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (key: string) => {
    const setting = settings.find((item) => item.key === key);
    setSavingKey(key);
    try {
      await settingsApi.set(key, values[key] ?? '', setting?.type);
      message.success(t('设置已保存'));
      await load();
    } catch (saveError) {
      const err = saveError as { message?: string };
      message.error(err.message ?? t('保存失败'));
    } finally {
      setSavingKey(null);
    }
  };

  const handleDelete = async (key: string) => {
    setRemovingKey(key);
    try {
      await settingsApi.remove(key);
      message.success(t('设置已删除'));
      await load();
    } catch (deleteError) {
      const err = deleteError as { message?: string };
      message.error(err.message ?? t('删除失败'));
    } finally {
      setRemovingKey(null);
    }
  };

  const handleAdd = async () => {
    let formValue: { key: string; type: string; value?: string };
    try {
      formValue = await addForm.validateFields();
    } catch {
      return;
    }

    setAdding(true);
    try {
      await settingsApi.set(
        formValue.key,
        formValue.value ?? '',
        formValue.type,
      );
      message.success(t('高级参数已添加'));
      setAddOpen(false);
      addForm.resetFields();
      await load();
    } catch (addError) {
      const err = addError as { message?: string };
      message.error(err.message ?? t('添加失败'));
    } finally {
      setAdding(false);
    }
  };

  const advancedSettings = (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <div>
          <Title level={5} style={{ margin: 0, display: 'inline-flex', alignItems: 'center' }}>
            {t('高级参数')}
            <HelpTip title={t('仅在明确知道参数用途时修改。以 public.、site. 或 app. 开头的参数可在用户登录前读取，用于系统名称、Logo 等基础展示，并不是另一套设置。')} />
          </Title>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>
            {t('刷新')}
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              addForm.resetFields();
              setAddOpen(true);
            }}
          >
            {t('新增参数')}
          </Button>
        </Space>
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          message={t('高级参数加载失败')}
          description={error}
          action={<Button size="small" onClick={load}>{t('重试')}</Button>}
        />
      ) : (
        <Spin spinning={loading}>
          <Collapse
            bordered
            items={[
              {
                key: 'parameters',
                label: `${t('其他系统参数')} (${settings.length})`,
                children: settings.length === 0 ? (
                  <Empty
                    description={t('暂无其他系统参数')}
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  />
                ) : (
                  <div>
                    {settings.map((setting, index) => (
                      <div
                        key={setting.key}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 12,
                          alignItems: 'start',
                          padding: '12px 0',
                          borderBottom:
                            index === settings.length - 1
                              ? undefined
                              : '1px solid #f0f0f0',
                        }}
                      >
                        <div style={{ width: 220, maxWidth: '100%' }}>
                          <Text strong>{setting.key}</Text>
                          <div>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              {typeLabels[setting.type] ?? setting.type}
                            </Text>
                          </div>
                        </div>
                        <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                          {setting.type === 'json' ? (
                            <Input.TextArea
                              value={values[setting.key] ?? ''}
                              rows={3}
                              onChange={(event) =>
                                setValues((current) => ({
                                  ...current,
                                  [setting.key]: event.target.value,
                                }))
                              }
                            />
                          ) : (
                            <Input
                              value={values[setting.key] ?? ''}
                              onChange={(event) =>
                                setValues((current) => ({
                                  ...current,
                                  [setting.key]: event.target.value,
                                }))
                              }
                            />
                          )}
                        </div>
                        <Space>
                          <Button
                            type="primary"
                            icon={<SaveOutlined />}
                            loading={savingKey === setting.key}
                            onClick={() => handleSave(setting.key)}
                          >
                            {t('保存')}
                          </Button>
                          <Popconfirm
                            title={t('删除参数')}
                            description={t('确定删除“{key}”吗？', { key: setting.key })}
                            okText={t('删除')}
                            okType="danger"
                            cancelText={t('取消')}
                            onConfirm={() => handleDelete(setting.key)}
                            getPopupContainer={() => document.body}
                          >
                            <Button
                              danger
                              icon={<DeleteOutlined />}
                              loading={removingKey === setting.key}
                              aria-label={`${t('删除')}${setting.key}`}
                            />
                          </Popconfirm>
                        </Space>
                      </div>
                    ))}
                  </div>
                ),
              },
            ]}
          />
        </Spin>
      )}
    </div>
  );

  return (
    <div>
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'navigation',
            label: (
              <Space size={6}>
                <MenuOutlined />
                {t('导航与页面')}
              </Space>
            ),
            children: <NavigationSettingsPanel />,
          },
          {
            key: 'domain-login',
            label: (
              <Space size={6}>
                <ApartmentOutlined />
                {t('域登录')}
              </Space>
            ),
            children: <DomainLoginSettingsPanel />,
          },
          {
            key: 'language',
            label: (
              <Space size={6}>
                <GlobalOutlined />
                {t('语言设置')}
              </Space>
            ),
            children: <LanguageSettingsPanel />,
          },
          {
            key: 'ticket-reminders',
            label: (
              <Space size={6}>
                <BellOutlined />
                {t('工单提醒')}
              </Space>
            ),
            children: <TicketReminderSettings />,
          },
          {
            key: 'notification-sounds',
            label: (
              <Space size={6}>
                <SoundOutlined />
                {t('通知铃声')}
              </Space>
            ),
            children: <NotificationSoundSettingsPanel />,
          },
          {
            key: 'legal',
            label: (
              <Space size={6}>
                <FileProtectOutlined />
                {t('协议管理')}
              </Space>
            ),
            children: <LegalSettingsPanel />,
          },
          {
            key: 'mail',
            label: (
              <Space size={6}>
                <MailOutlined />
                {t('邮件服务')}
              </Space>
            ),
            children: <MailSettingsPanel />,
          },
          {
            key: 'ai',
            label: (
              <Space size={6}>
                <RobotOutlined />
                {t('AI 设置')}
              </Space>
            ),
            children: <AiSettingsPanel />,
          },
          {
            key: 'ocr',
            label: (
              <Space size={6}>
                <ScanOutlined />
                {t('OCR 识别')}
              </Space>
            ),
            children: <OcrSettingsPanel />,
          },
          {
            key: 'attachments',
            label: (
              <Space size={6}>
                <PaperClipOutlined />
                {t('附件设置')}
              </Space>
            ),
            children: <AttachmentSettingsPanel />,
          },
          {
            key: 'cleanup',
            label: (
              <Space size={6}>
                <ClearOutlined />
                {t('数据清理')}
              </Space>
            ),
            children: <CleanupSettingsPanel />,
          },
          {
            key: 'attendance',
            label: (
              <Space size={6}>
                <ClockCircleOutlined />
                {t('考勤设置')}
              </Space>
            ),
            children: <AttendanceSettingsPanel />,
          },
          {
            key: 'session-security',
            label: (
              <Space size={6}>
                <SafetyCertificateOutlined />
                {t('账号安全')}
              </Space>
            ),
            children: <SessionSecuritySettingsPanel />,
          },
          {
            key: 'two-factor',
            label: (
              <Space size={6}>
                <SafetyOutlined />
                {t('两步验证')}
              </Space>
            ),
            children: <TwoFactorPolicyPanel />,
          },
          {
            key: 'watermark',
            label: (
              <Space size={6}>
                <EyeInvisibleOutlined />
                {t('页面水印')}
              </Space>
            ),
            children: <WatermarkSettingsPanel />,
          },
          {
            key: 'theme',
            label: (
              <Space size={6}>
                <BgColorsOutlined />
                {t('主题外观')}
              </Space>
            ),
            children: <ThemeSettingsPanel />,
          },
          {
            key: 'license',
            label: (
              <Space size={6}>
                <CloudSyncOutlined />
                {t('授权管理')}
              </Space>
            ),
            children: <LicenseSettingsPanel />,
          },
          {
            key: 'storage',
            label: (
              <Space size={6}>
                <FolderOpenOutlined />
                {t('存储设置')}
              </Space>
            ),
            children: <StorageSettingsPanel />,
          },
          {
            key: 'advanced',
            label: (
              <Space size={6}>
                <SettingOutlined />
                {t('高级参数')}
              </Space>
            ),
            children: advancedSettings,
          },
        ]}
      />

      <SupportContact style={{ marginTop: 16 }} />

      <Modal
        title={t('新增高级参数')}
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={handleAdd}
        confirmLoading={adding}
        okText={t('添加')}
        cancelText={t('取消')}
        destroyOnHidden
        forceRender
      >
        <Form form={addForm} layout="vertical" initialValues={{ type: 'string' }}>
          <Form.Item
            name="key"
            label={t('参数名称')}
            rules={[{ required: true, message: t('请输入参数名称') }]}
          >
            <Input placeholder={t('如 site.title')} />
          </Form.Item>
          <Form.Item name="type" label={t('参数类型')} rules={[{ required: true }]}>
            <Select options={typeOptions} />
          </Form.Item>
          <Form.Item name="value" label={t('参数值')}>
            <Input.TextArea rows={3} placeholder={t('输入参数值')} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
