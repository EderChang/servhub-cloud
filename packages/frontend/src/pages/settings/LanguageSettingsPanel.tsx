import { useEffect, useState } from 'react';
import { Alert, Button, Card, Radio, Space, Spin, Tag, Typography, message } from 'antd';
import { GlobalOutlined, SaveOutlined } from '@ant-design/icons';
import { settingsApi } from '../../api';
import { useAuthStore } from '../../stores/auth';
import { LOCALE_OPTIONS, normalizeLocale, useI18n, type Locale } from '../../i18n';

const { Title, Text } = Typography;

/**
 * 语言设置：界面语言切换（当前浏览器立即生效）+ 管理员保存实例默认语言。
 * 当前支持简体中文与 English；新增语言只需扩展 LOCALE_OPTIONS 与词典。
 */
export default function LanguageSettingsPanel() {
  const { locale, setLocale, t } = useI18n();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canUpdate = hasPermission('Setting', 'update');
  const [savedDefault, setSavedDefault] = useState<Locale>('zh-CN');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    settingsApi
      .public()
      .then((settings) => {
        if (!active) return;
        const serverLanguage = normalizeLocale(settings?.['site.language'], 'zh-CN');
        setSavedDefault(serverLanguage);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLocalChange = (next: Locale) => {
    setLocale(next);
    message.success(t('界面语言已切换'));
  };

  const handleSaveDefault = async () => {
    setSaving(true);
    try {
      await settingsApi.updateLanguage(locale);
      setSavedDefault(normalizeLocale(locale, 'zh-CN'));
      message.success(t('系统默认语言已更新'));
    } catch (error) {
      const err = error as { message?: string };
      message.error(err.message ?? t('保存失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0 }}>
          <GlobalOutlined style={{ marginRight: 8 }} />
          {t('语言设置')}
        </Title>
      </div>

      <Spin spinning={loading}>
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card>
            <Text strong>{t('界面语言')}</Text>
            <div style={{ marginTop: 6, marginBottom: 14 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t('仅切换当前浏览器的界面语言，不改变其他用户的显示。')}
              </Text>
            </div>
            <Radio.Group
              value={locale}
              onChange={(event) => handleLocalChange(event.target.value as Locale)}
            >
              <Space direction="vertical" size={12}>
                {LOCALE_OPTIONS.map((option) => (
                  <Radio key={option.value} value={option.value}>
                    <span style={{ fontWeight: 500 }}>{option.label}</span>
                    {option.value === 'zh-CN' ? (
                      <span style={{ marginLeft: 6, color: 'var(--servhub-muted-foreground)' }}>
                        Simplified Chinese
                      </span>
                    ) : null}
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
          </Card>

          <Card>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ flex: '1 1 280px' }}>
                <Text strong>{t('系统默认语言')}</Text>{' '}
                <Tag style={{ marginLeft: 4 }}>
                  {savedDefault === 'en-US' ? 'English' : '简体中文'}
                </Tag>
                <div style={{ marginTop: 6 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t('保存后将作为新访客和未单独设置语言用户的默认界面语言。')}
                  </Text>
                </div>
              </div>
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                disabled={!canUpdate || saving || savedDefault === locale}
                onClick={handleSaveDefault}
              >
                {t('保存为系统默认语言')}
              </Button>
            </div>
            {!canUpdate && (
              <Alert
                style={{ marginTop: 14 }}
                type="info"
                showIcon
                message={t('当前账号没有修改系统默认语言的权限，仅可切换本机界面语言。')}
              />
            )}
            <Alert
              style={{ marginTop: 14 }}
              type="success"
              showIcon
              message={t('当前为开源免费版：语言切换不受授权限制。')}
            />
          </Card>
        </Space>
      </Spin>
    </div>
  );
}
