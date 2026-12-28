import { useEffect, useState } from 'react';
import { Button, Card, Radio, Segmented, Space, Spin, Switch, Typography, message } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import { settingsApi, type ThemeScheme } from '../../api';
import {
  useThemeStore,
  normalizeScheme,
  SIDER_FONT_SIZES,
  type SiderFontSize,
} from '../../stores/theme';
import { useAuthStore } from '../../stores/auth';
import { useI18n } from '../../i18n';

const { Title, Text } = Typography;

const SCHEME_OPTIONS: { value: ThemeScheme; label: string; swatch: string }[] = [
  { value: 'classic', label: '经典蓝绿（默认）', swatch: '#0085d0' },
  { value: 'original', label: '原主题', swatch: '#1677ff' },
  { value: 'meta', label: 'Meta', swatch: '#0064e0' },
];

const SIDER_FONT_SIZE_OPTIONS: { value: SiderFontSize; sourceLabel: string }[] = [
  { value: 12, sourceLabel: '小' },
  { value: 13, sourceLabel: '标准' },
  { value: 14, sourceLabel: '大' },
  { value: 15, sourceLabel: '特大' },
];

export default function ThemeSettingsPanel() {
  const { t } = useI18n();
  const scheme = useThemeStore((state) => state.scheme);
  const setScheme = useThemeStore((state) => state.setScheme);
  const svgIconsEnabled = useThemeStore((state) => state.svgIconsEnabled);
  const setSvgIconsEnabled = useThemeStore((state) => state.setSvgIconsEnabled);
  const siderFontSize = useThemeStore((state) => state.siderFontSize);
  const setSiderFontSize = useThemeStore((state) => state.setSiderFontSize);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canUpdate = hasPermission('Setting', 'update');

  // current = 正在预览的方案（点选即生效），saved = 服务端已保存的方案。
  // 两者必须分开：否则「选择即预览」会把 current 和 scheme 同步成同一个值，
  // 保存按钮的 current === scheme 判断会永远成立，按钮一直是禁用态。
  const [current, setCurrent] = useState<ThemeScheme>(scheme);
  const [saved, setSaved] = useState<ThemeScheme>(scheme);
  // 图标开关同样区分「预览值」与「服务端已保存值」
  const [iconsEnabled, setIconsEnabled] = useState<boolean>(svgIconsEnabled);
  const [savedIconsEnabled, setSavedIconsEnabled] = useState<boolean>(svgIconsEnabled);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    settingsApi
      .getTheme()
      .then((res) => {
        if (!active) return;
        const serverScheme = normalizeScheme(res?.scheme);
        const serverIconsEnabled = res?.svgIconsEnabled !== false;
        setCurrent(serverScheme);
        setSaved(serverScheme);
        setScheme(serverScheme);
        setIconsEnabled(serverIconsEnabled);
        setSavedIconsEnabled(serverIconsEnabled);
        setSvgIconsEnabled(serverIconsEnabled);
      })
      .catch(() => {
        message.error(t('加载主题设置失败'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setScheme, setSvgIconsEnabled]);

  const hasChanges = current !== saved || iconsEnabled !== savedIconsEnabled;

  const handleSave = async () => {
    setSaving(true);
    try {
      await settingsApi.updateTheme({ scheme: current, svgIconsEnabled: iconsEnabled });
      setScheme(current);
      setSaved(current);
      setSvgIconsEnabled(iconsEnabled);
      setSavedIconsEnabled(iconsEnabled);
      message.success(t('主题设置已保存，已对所有用户生效'));
    } catch (err) {
      const error = err as { message?: string };
      message.error(error.message ?? t('保存失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <Title level={5} style={{ margin: 0 }}>{t('外观设置')}</Title>
      </div>

      <Spin spinning={loading}>
        <Card>
          <Radio.Group
            value={current}
            onChange={(e) => {
              const next = e.target.value as ThemeScheme;
              setCurrent(next);
              // 选择即预览：先在本地生效，点「保存」才写服务端对全员生效
              setScheme(next);
            }}
            style={{ width: '100%' }}
          >
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              {SCHEME_OPTIONS.map((option) => (
                <Radio
                  key={option.value}
                  value={option.value}
                  className="theme-scheme-option"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '10px 16px',
                    border: '1px solid var(--servhub-border)',
                    borderRadius: 'var(--servhub-radius)',
                    width: '100%',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%' }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: option.swatch,
                        flex: '0 0 10px',
                      }}
                    />
                    <Text strong>{t(option.label)}</Text>
                  </div>
                </Radio>
              ))}
            </Space>
          </Radio.Group>

          <div
            style={{
              marginTop: 20,
              padding: '12px 16px',
              border: '1px solid var(--servhub-border)',
              borderRadius: 'var(--servhub-radius)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <div>
              <Text strong>{t('显示导航栏 SVG 图标')}</Text>
              <br />
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t('仅控制左侧导航菜单的图标；页面内其它 SVG 图标始终显示')}
              </Text>
            </div>
            <Switch
              checked={iconsEnabled}
              disabled={!canUpdate}
              onChange={(checked) => {
                setIconsEnabled(checked);
                // 切换即预览：本地立刻生效，点保存才对全员生效
                setSvgIconsEnabled(checked);
              }}
            />
          </div>

          <div
            style={{
              marginTop: 20,
              padding: '12px 16px',
              border: '1px solid var(--servhub-border)',
              borderRadius: 'var(--servhub-radius)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <div>
              <Text strong>{t('侧栏字体大小')}</Text>
              <br />
              <Text type="secondary" style={{ fontSize: 12 }}>
                {t('仅调整左侧导航菜单的文字大小，不影响顶栏与内容区；改动即时生效并仅保存在本机')}
              </Text>
            </div>
            <Segmented
              value={siderFontSize}
              options={SIDER_FONT_SIZE_OPTIONS.map((item) => ({ value: item.value, label: t(item.sourceLabel) }))}
              onChange={(value) => setSiderFontSize(value as SiderFontSize)}
            />
          </div>

          <div
            style={{
              marginTop: 24,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 12,
            }}
          >
            <Text type="secondary" style={{ fontSize: 12 }}>
              {!canUpdate
                ? t('当前账号没有修改主题的权限')
                : !hasChanges
                  ? t('当前设置已保存')
                  : t('已切换预览，保存后对所有用户生效')}
            </Text>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!canUpdate || !hasChanges}
              onClick={handleSave}
            >
              {t('保存主题设置')}
            </Button>
          </div>
        </Card>
      </Spin>
    </div>
  );
}
