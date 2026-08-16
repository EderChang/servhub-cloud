import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
} from '@ant-design/icons';
import {
  Button,
  Collapse,
  ColorPicker,
  Form,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Typography,
  message,
} from 'antd';
import type { Color } from 'antd/es/color-picker';
import {
  analysisApi,
  type KpiSettingsResult,
  type KpiThreshold,
} from '../../../api/analysis';
import {
  KPI_CATALOG,
  VIEW_LABELS,
  getDefaultKpisForView,
  type ViewKey,
  type KpiCatalogItem,
} from '../kpiCatalog';

interface KpiSettingsModalProps {
  open: boolean;
  viewKey: ViewKey;
  onClose: () => void;
  onSaved?: () => void;
}

interface FormThresholdValues {
  good?: number;
  warn?: number;
  goodColor?: string;
  warnColor?: string;
  badColor?: string;
}

type ThresholdsFormState = Record<string, FormThresholdValues>;

const COLOR_PRESET = [
  '#f5222d', '#fa541c', '#fa8c16', '#faad14', '#a0d911',
  '#52c41a', '#13c2c2', '#1677ff', '#2f54eb', '#722ed1',
  '#eb2f96', '#8c8c8c',
];

function colorToHex(c: Color | string | undefined): string {
  if (!c) return '';
  if (typeof c === 'string') return c;
  return c.toHexString();
}

export default function KpiSettingsModal({
  open,
  viewKey: initialViewKey,
  onClose,
  onSaved,
}: KpiSettingsModalProps) {
  const [currentViewKey, setCurrentViewKey] = useState<ViewKey>(initialViewKey);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedKpis, setSelectedKpis] = useState<string[]>([]);
  const [kpiOrder, setKpiOrder] = useState<string[]>([]);
  const [thresholds, setThresholds] = useState<ThresholdsFormState>({});
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);

  const catalogItems = KPI_CATALOG[currentViewKey] ?? [];
  const catalogById = useMemo(() => {
    const map: Record<string, KpiCatalogItem> = {};
    catalogItems.forEach((i) => { map[i.id] = i; });
    return map;
  }, [catalogItems]);

  useEffect(() => {
    if (!open) return;
    setCurrentViewKey(initialViewKey);
  }, [open, initialViewKey]);

  const loadSettings = (vKey: ViewKey) => {
    let active = true;
    setLoading(true);
    const defaults = getDefaultKpisForView(vKey);
    analysisApi
      .getKpiSettings(vKey)
      .then((res) => {
        if (!active) return;
        const mergedSelected =
          Array.isArray(res?.selectedKpis) && res.selectedKpis.length > 0
            ? res.selectedKpis
            : defaults.selected;
        const mergedOrder =
          Array.isArray(res?.kpiOrder) && res.kpiOrder.length > 0
            ? res.kpiOrder
            : defaults.order;
        const mergedThresholds: ThresholdsFormState = {};
        Object.keys(defaults.thresholds).forEach((kpiId) => {
          const d = defaults.thresholds[kpiId];
          const r = res?.thresholds?.[kpiId] ?? {};
          mergedThresholds[kpiId] = {
            good: r.good ?? d.good,
            warn: r.warn ?? d.warn,
            goodColor: r.goodColor ?? d.goodColor,
            warnColor: r.warnColor ?? d.warnColor,
            badColor: r.badColor ?? d.badColor,
          };
        });
        if (res?.thresholds) {
          Object.keys(res.thresholds).forEach((kpiId) => {
            if (!mergedThresholds[kpiId]) {
              const r = res.thresholds[kpiId];
              mergedThresholds[kpiId] = {
                good: r.good,
                warn: r.warn,
                goodColor: r.goodColor,
                warnColor: r.warnColor,
                badColor: r.badColor,
              };
            }
          });
        }
        setSelectedKpis(mergedSelected);
        setKpiOrder(mergedOrder);
        setThresholds(mergedThresholds);
        setExpandedKeys([]);
      })
      .catch(() => {
        if (!active) return;
        setSelectedKpis(defaults.selected);
        setKpiOrder(defaults.order);
        const thr: ThresholdsFormState = {};
        Object.entries(defaults.thresholds).forEach(([kpiId, d]) => {
          thr[kpiId] = {
            good: d.good,
            warn: d.warn,
            goodColor: d.goodColor,
            warnColor: d.warnColor,
            badColor: d.badColor,
          };
        });
        setThresholds(thr);
        setExpandedKeys([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  };

  useEffect(() => {
    if (!open) return;
    const cleanup = loadSettings(currentViewKey);
    return cleanup;
  }, [open, currentViewKey]);

  const orderedKpiIds = useMemo(() => {
    const set = new Set([...kpiOrder, ...catalogItems.map((i) => i.id)]);
    return Array.from(set);
  }, [kpiOrder, catalogItems]);

  const handleToggleKpi = (kpiId: string, checked: boolean) => {
    setSelectedKpis((prev) => {
      if (checked) return prev.includes(kpiId) ? prev : [...prev, kpiId];
      return prev.filter((v) => v !== kpiId);
    });
  };

  const handleMoveUp = (kpiId: string) => {
    setKpiOrder((prev) => {
      const idx = prev.indexOf(kpiId);
      if (idx <= 0) return prev;
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      return next;
    });
  };

  const handleMoveDown = (kpiId: string) => {
    setKpiOrder((prev) => {
      const idx = prev.indexOf(kpiId);
      if (idx < 0 || idx >= prev.length - 1) return prev;
      const next = [...prev];
      [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
      return next;
    });
  };

  const updateThreshold = (kpiId: string, patch: Partial<FormThresholdValues>) => {
    setThresholds((prev) => ({
      ...prev,
      [kpiId]: { ...(prev[kpiId] ?? {}), ...patch },
    }));
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      const data: {
        viewKey: ViewKey;
        selectedKpis: string[];
        kpiOrder: string[];
        thresholds: Record<string, KpiThreshold>;
      } = {
        viewKey: currentViewKey,
        selectedKpis,
        kpiOrder,
        thresholds: {},
      };
      Object.entries(thresholds).forEach(([kpiId, t]) => {
        data.thresholds[kpiId] = {
          good: t.good,
          warn: t.warn,
          goodColor: t.goodColor,
          warnColor: t.warnColor,
          badColor: t.badColor,
        };
      });
      await analysisApi.saveKpiSettings(data);
      message.success('指标设置已保存');
      onSaved?.();
      onClose();
    } catch (e: unknown) {
      if (e instanceof Error) message.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const collapseItems = orderedKpiIds.map((kpiId) => {
    const item = catalogById[kpiId];
    if (!item) return null;
    const isSelected = selectedKpis.includes(kpiId);
    const thr = thresholds[kpiId] ?? {};
    const idx = kpiOrder.indexOf(kpiId);
    const directionText =
      item.direction === 'higher-better'
        ? '越高越好'
        : item.direction === 'lower-better'
          ? '越低越好'
          : '';
    const unitText =
      item.unit === 'percent'
        ? '%'
        : item.unit === 'minutes'
          ? '分钟'
          : item.unit === 'count'
            ? '数量'
            : '';
    return {
      key: kpiId,
      label: (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            paddingRight: 8,
            gap: 8,
          }}
        >
          <Space size={8} style={{ minWidth: 0, flex: 1 }}>
            <Switch
              size="small"
              checked={isSelected}
              onChange={(c) => handleToggleKpi(kpiId, c)}
              onClick={(_, e) => {
                (e as unknown as MouseEvent)?.stopPropagation?.();
              }}
            />
            <Typography.Text strong={isSelected} style={{ minWidth: 0 }}>
              {item.title}
            </Typography.Text>
            {directionText && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                ({directionText})
              </Typography.Text>
            )}
            {unitText && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                [{unitText}]
              </Typography.Text>
            )}
          </Space>
          <Space size={4} onClick={(e) => e.stopPropagation()}>
            <Button
              size="small"
              type="text"
              icon={<ArrowUpOutlined />}
              disabled={idx <= 0}
              onClick={() => handleMoveUp(kpiId)}
            />
            <Button
              size="small"
              type="text"
              icon={<ArrowDownOutlined />}
              disabled={idx < 0 || idx >= kpiOrder.length - 1}
              onClick={() => handleMoveDown(kpiId)}
            />
          </Space>
        </div>
      ),
      children: (
        <Form layout="vertical" style={{ padding: '4px 0 8px' }}>
          {item.description && (
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
              {item.description}
            </Typography.Paragraph>
          )}
          <Space wrap size="large">
            <Form.Item label="优秀阈值 (good)" style={{ marginBottom: 0 }}>
              <InputNumber
                value={thr.good}
                onChange={(v) => updateThreshold(kpiId, { good: v ?? undefined })}
                placeholder="高于此值为优秀"
                min={0}
                step={item.unit === 'percent' ? 1 : item.unit === 'count' ? 1 : 5}
              />
            </Form.Item>
            <Form.Item label="预警阈值 (warn)" style={{ marginBottom: 0 }}>
              <InputNumber
                value={thr.warn}
                onChange={(v) => updateThreshold(kpiId, { warn: v ?? undefined })}
                placeholder="低于此值为危险"
                min={0}
                step={item.unit === 'percent' ? 1 : item.unit === 'count' ? 1 : 5}
              />
            </Form.Item>
          </Space>
          <Space wrap size="large" style={{ marginTop: 12 }}>
            <Form.Item label="优秀颜色" style={{ marginBottom: 0 }}>
              <ColorPicker
                value={thr.goodColor}
                presets={[{ label: '推荐', colors: COLOR_PRESET }]}
                onChange={(c) => updateThreshold(kpiId, { goodColor: colorToHex(c) })}
                showText
              />
            </Form.Item>
            <Form.Item label="预警颜色" style={{ marginBottom: 0 }}>
              <ColorPicker
                value={thr.warnColor}
                presets={[{ label: '推荐', colors: COLOR_PRESET }]}
                onChange={(c) => updateThreshold(kpiId, { warnColor: colorToHex(c) })}
                showText
              />
            </Form.Item>
            <Form.Item label="危险颜色" style={{ marginBottom: 0 }}>
              <ColorPicker
                value={thr.badColor}
                presets={[{ label: '推荐', colors: COLOR_PRESET }]}
                onChange={(c) => updateThreshold(kpiId, { badColor: colorToHex(c) })}
                showText
              />
            </Form.Item>
          </Space>
        </Form>
      ),
    };
  }).filter(Boolean);

  const viewOptions = (Object.keys(VIEW_LABELS) as ViewKey[]).map((k) => ({
    label: VIEW_LABELS[k],
    value: k,
  }));

  return (
    <Modal
      title="效能分析 - 关键指标自定义"
      open={open}
      onCancel={onClose}
      onOk={handleSave}
      confirmLoading={saving}
      destroyOnHidden
      width={760}
      maskClosable={false}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Form layout="horizontal" style={{ maxWidth: 480 }}>
          <Form.Item label="视图" style={{ marginBottom: 0 }}>
            <Select
              value={currentViewKey}
              options={viewOptions}
              onChange={(v) => setCurrentViewKey(v)}
              disabled={loading}
              style={{ width: 220 }}
            />
          </Form.Item>
        </Form>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            勾选需展示的指标，拖动上下按钮调整顺序，展开可设置阈值与颜色
          </Typography.Text>
          <Space>
            <Button
              size="small"
              onClick={() => setExpandedKeys(orderedKpiIds)}
            >
              全部展开
            </Button>
            <Button size="small" onClick={() => setExpandedKeys([])}>
              全部收起
            </Button>
          </Space>
        </div>
        <div
          style={{
            maxHeight: 560,
            overflowY: 'auto',
            paddingRight: 4,
            border: '1px solid var(--servhub-border, #ebebeb)',
            borderRadius: 8,
            padding: 8,
          }}
        >
          <Collapse
            items={collapseItems as any}
            activeKey={expandedKeys}
            onChange={(keys) =>
              setExpandedKeys(Array.isArray(keys) ? (keys as string[]) : [keys as string])
            }
            size="small"
            ghost
          />
        </div>
      </Space>
    </Modal>
  );
}
