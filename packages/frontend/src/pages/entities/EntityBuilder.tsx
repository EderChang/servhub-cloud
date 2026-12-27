import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert,
  Button,
  Card,
  Checkbox,
  Col,
  ColorPicker,
  Divider,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message, } from 'antd';
import type { TableColumnsType } from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  DragOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  UndoOutlined,
  SaveOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import {
  entitiesApi,
  type EntityDef,
  type FieldDef,
  type LayoutDef,
  type ListColumn,
  type OcrFieldMappingConfig,
} from '../../api';
import { FIELD_TYPE_LABELS, createUuid, formatDateTime } from '../../utils';
import { useEntityStore } from '../../stores/entity';
import { pinyin } from 'pinyin-pro';
import {
  isTicketDetailBlock,
  TICKET_DETAIL_BLOCK_LABELS,
  TICKET_DETAIL_BLOCKS,
} from '../../utils/ticketLayoutBlocks';
import ServhubSelect from '../../components/ServhubSelect';
import HelpTip from '../../components/HelpTip';
import {
  OCR_PRESET_KEYS,
  OCR_PRESET_META,
  OCR_RAW_TEXT_KEY,
} from '../../constants/ocr';

const { Text, Paragraph } = Typography;

type LayoutType = 'detail' | 'edit' | 'list' | 'massUpdate';

const LAYOUT_TYPE_OPTIONS: Array<{ label: string; value: LayoutType }> = [
  { label: '详情布局', value: 'detail' },
  { label: '编辑布局', value: 'edit' },
  { label: '列表布局', value: 'list' },
];

const FIELD_TYPE_OPTIONS = Object.entries(FIELD_TYPE_LABELS).map(
  ([value, label]) => ({ value, label }),
);

interface OcrMappingItem {
  key: string;
  label: string;
  description: string;
  allowEnum?: boolean;
}

const OCR_FIELD_MAPPING_SECTIONS: Array<{
  key: 'common' | 'business';
  title: string;
  items: OcrMappingItem[];
}> = [
  {
    key: 'common',
    title: '通用信息',
    items: OCR_PRESET_META.filter((item) => item.group === 'common').map((item) => ({
      key: item.key,
      label: item.label,
      description: item.description,
      allowEnum: Boolean(item.enumType),
    })),
  },
  {
    key: 'business',
    title: '业务单据（按需映射）',
    items: [
      ...OCR_PRESET_META.filter((item) => item.group === 'business').map((item) => ({
        key: item.key,
        label: item.label,
        description: item.description,
        allowEnum: Boolean(item.enumType),
      })),
      {
        key: OCR_RAW_TEXT_KEY,
        label: '原始识别文本',
        description: 'OCR 返回的完整原始文本',
      },
    ],
  },
];

/** 未显式配置映射时：只为工单中已存在的同名字段自动建立映射，其余留空不回填 */
const buildDefaultOcrFieldMapping = (fields: FieldDef[]): OcrFieldMappingConfig => {
  const names = new Set(fields.map((field) => field.name));
  const mapping: OcrFieldMappingConfig = {};
  for (const key of OCR_PRESET_KEYS) {
    mapping[key] = names.has(key) ? key : null;
  }
  mapping[OCR_RAW_TEXT_KEY] = null;
  return mapping;
};

const normalizeOcrFieldMapping = (
  mapping?: OcrFieldMappingConfig | null,
): OcrFieldMappingConfig => {
  const result: OcrFieldMappingConfig = {};
  for (const key of [...OCR_PRESET_KEYS, OCR_RAW_TEXT_KEY]) {
    const value = mapping?.[key];
    result[key] = typeof value === 'string' ? value.trim() || null : null;
  }
  // 保留历史或扩展键，避免保存时丢弃
  for (const [key, value] of Object.entries(mapping ?? {})) {
    if (!(key in result) && typeof value === 'string' && value.trim()) {
      result[key] = value.trim();
    }
  }
  return result;
};

interface EnumOption {
  value: string;
  label: string;
  color?: string;
}

const generatePinyinValue = (label: string): string => {
  if (!label) return '';
  // 转换为拼音，无空格，全小写
  return pinyin(label, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('').toLowerCase();
};

interface FieldFormValues {
  name: string;
  label: string;
  type: string;
  isRequired?: boolean;
  isUnique?: boolean;
  isSearchable?: boolean;
  isAudited?: boolean;
  defaultValue?: string;
  maxLength?: number;
  minLength?: number;
  validationPattern?: string;
  description?: string;
  enumOptions?: EnumOption[];
  linkEntity?: string;
  enableVisibilityRule?: boolean;
  visibilityMode?: 'all' | 'any';
  visibilityConditions?: Array<{
    field: string;
    operator:
      | 'equals'
      | 'notEquals'
      | 'includes'
      | 'notIncludes'
      | 'isEmpty'
      | 'isNotEmpty';
    value?: string | number | boolean | string[];
  }>;
  enableOptionFilter?: boolean;
  optionFilterField?: string;
  optionFilterMappings?: Array<{
    whenValue: string;
    showOptions: string[];
  }>;
  optionFilterFallback?: 'showAll' | 'showNone';
}

interface EntityFormValues {
  name: string;
  label: string;
  labelSingular?: string;
  labelPlural?: string;
  description?: string;
  icon?: string;
  color?: string;
  copyEnabled?: boolean;
  copyTemplate?: string;
  copyFields?: string[];
  emailTemplates?: Array<{
    id: string;
    name: string;
    toField?: string;
    cc?: string;
    bcc?: string;
    subject: string;
    body: string;
  }>;
  ocrFieldMapping?: OcrFieldMappingConfig;
  createStatusField?: boolean;
}

export default function EntityBuilder() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingEntity, setSavingEntity] = useState(false);
  const [entity, setEntity] = useState<EntityDef | null>(null);

  // 字段
  const [fields, setFields] = useState<FieldDef[]>([]);
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [fieldDrawerOpen, setFieldDrawerOpen] = useState(false);
  const [editingField, setEditingField] = useState<FieldDef | null>(null);
  const [fieldSaving, setFieldSaving] = useState(false);
  const [fieldForm] = Form.useForm<FieldFormValues>();
  const [watchedType, setWatchedType] = useState<string>('varchar');

  // 布局
  const [layouts, setLayouts] = useState<LayoutDef[]>([]);
  const [layoutsLoading, setLayoutsLoading] = useState(false);
  const [layoutType, setLayoutType] = useState<LayoutType>('detail');
  const [layoutModalOpen, setLayoutModalOpen] = useState(false);
  const [layoutSaving, setLayoutSaving] = useState(false);
  const [layoutForm] = Form.useForm<{ name: string; columns: number }>();
  const [listLayoutModalOpen, setListLayoutModalOpen] = useState(false);
  const [editingListLayout, setEditingListLayout] =
    useState<LayoutDef | null>(null);
  const [listColumns, setListColumns] = useState<ListColumn[]>([]);
  const [listFieldToAdd, setListFieldToAdd] = useState<string>();
  const [draggedListIndex, setDraggedListIndex] = useState<number | null>(null);
  const [entityForm] = Form.useForm();
  const updateEntityStore = useEntityStore((state) => state.updateEntity);
  const reloadEntityStore = useEntityStore((state) => state.loadEntities);

  // Watched form values for conditional rendering (avoids deeply nested shouldUpdate)
  const watchedFormType = Form.useWatch('type', fieldForm) as string | undefined;
  const watchedEnumOptions = Form.useWatch('enumOptions', fieldForm) as
    | EnumOption[]
    | undefined;
  const watchedEnableOptionFilter = Form.useWatch(
    'enableOptionFilter',
    fieldForm,
  ) as boolean | undefined;
  const watchedOptionFilterField = Form.useWatch(
    'optionFilterField',
    fieldForm,
  ) as string | undefined;
  const watchedEntityName = Form.useWatch('name', entityForm) as
    | string
    | undefined;

  // 详情/编辑布局编辑器
  const [detailLayoutModalOpen, setDetailLayoutModalOpen] = useState(false);
  const [editingDetailLayout, setEditingDetailLayout] =
    useState<LayoutDef | null>(null);
  const [detailPanels, setDetailPanels] = useState<
    Array<{
      label: string;
      columns: number;
      rows: Array<{
        cells: Array<{
          field: string;
          labelOverride?: string;
          colspan?: number;
          isReadOnly?: boolean;
          isHidden?: boolean;
        }>;
      }>;
    }>
  >([]);
  const [detailFieldToAdd, setDetailFieldToAdd] = useState<string>();
  const [draggedDetailField, setDraggedDetailField] = useState<{
    panelIndex: number;
    rowIndex: number;
    cellIndex: number;
  } | null>(null);
  const [draggedPanelIndex, setDraggedPanelIndex] = useState<number | null>(null);
  const [sidebarConfig, setSidebarConfig] = useState<{
    enabled: boolean;
    width: number;
    panelLabels: string[];
    showSystemFields: boolean;
    systemFieldGroups: Array<{ label: string; fields: string[] }>;
  }>({
    enabled: false,
    width: 8,
    panelLabels: [],
    showSystemFields: true,
    systemFieldGroups: [
      { label: '分配信息', fields: ['assignedTeam', 'assignedTo'] },
      { label: '系统信息', fields: ['createdBy', 'createdAt', 'updatedAt'] },
    ],
  });
  const [batchPasteModalOpen, setBatchPasteModalOpen] = useState(false);
  const [batchPasteText, setBatchPasteText] = useState('');

  const parsePastedContent = (text: string): EnumOption[] => {
    const lines = text.split(/[\n,]/).map((l) => l.trim()).filter(Boolean);
    return lines.map((line) => {
      const parts = line.split(/[,，]/).map((p) => p.trim()).filter(Boolean);
      const [label, value, color] = parts;
      const finalValue = value || generatePinyinValue(label);
      return { label, value: finalValue, color };
    }).filter((o) => o.label && o.value);
  };

  const ocrMappingInitializedRef = useRef(false);

  const loadEntity = useCallback(async () => {
    ocrMappingInitializedRef.current = false;
    if (!id) {
      setLoading(false);
      setEntity(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const ent = await entitiesApi.get(id);
      setEntity(ent);
      entityForm.setFieldsValue({
        name: ent.name,
        label: ent.label,
        labelSingular: ent.labelSingular,
        labelPlural: ent.labelPlural,
        description: ent.description ?? '',
        icon: ent.icon ?? '',
        color: ent.color ?? '',
        copyEnabled: ent.options?.copyTemplate?.enabled ?? false,
        copyTemplate: ent.options?.copyTemplate?.template ?? '',
        copyFields: ent.options?.copyTemplate?.fields ?? [],
        emailTemplates: ent.options?.emailTemplates ?? [],
        ocrFieldMapping: normalizeOcrFieldMapping(ent.options?.ocrFieldMapping),
      });
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载实体失败');
    } finally {
      setLoading(false);
    }
  }, [id, entityForm]);

  const loadFields = useCallback(async () => {
    if (!id) return;
    setFieldsLoading(true);
    try {
      const list = await entitiesApi.listFields(id);
      setFields(list);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '加载字段失败');
    } finally {
      setFieldsLoading(false);
    }
  }, [id]);

  const loadLayouts = useCallback(async () => {
    if (!id) return;
    setLayoutsLoading(true);
    try {
      const list = await entitiesApi.listLayouts(id);
      setLayouts(list);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '加载布局失败');
    } finally {
      setLayoutsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadEntity();
  }, [loadEntity]);

  useEffect(() => {
    if (isEdit && id) {
      void loadFields();
      void loadLayouts();
    }
  }, [isEdit, id, loadFields, loadLayouts]);

  // 工单实体历史上没有 ocrFieldMapping 配置时：字段加载完成后按同名字段生成默认映射
  useEffect(() => {
    if (ocrMappingInitializedRef.current) return;
    if (!isEdit || !entity || entity.name !== 'Ticket' || fieldsLoading) return;
    ocrMappingInitializedRef.current = true;
    if (entity.options && entity.options.ocrFieldMapping) return;
    if (fields.length === 0) return;
    entityForm.setFieldsValue({ ocrFieldMapping: buildDefaultOcrFieldMapping(fields) });
  }, [isEdit, entity, fields, fieldsLoading, entityForm]);

  // 枚举选项变化时重新校验 value 唯一性
  useEffect(() => {
    if (fieldDrawerOpen && watchedEnumOptions) {
      // 延迟一帧避免与表单更新冲突
      requestAnimationFrame(() => {
        fieldForm
          .validateFields(['enumOptions'])
          .catch(() => {});
      });
    }
  }, [watchedEnumOptions, fieldDrawerOpen, fieldForm]);

  const handleSaveEntity = async () => {
    let values: EntityFormValues;
    try {
      values = await entityForm.validateFields();
    } catch {
      return;
    }
    if (values.name === 'Ticket') {
      const selectedTargets = Object.values(
        normalizeOcrFieldMapping(values.ocrFieldMapping),
      ).filter((value): value is string => !!value);
      if (new Set(selectedTargets).size !== selectedTargets.length) {
        message.error('OCR识别结果不能重复映射到同一个目标字段');
        return;
      }
    }
    setSavingEntity(true);
    try {
      const options = {
        ...(entity?.options ?? {}),
        copyTemplate: {
          enabled: values.copyEnabled ?? false,
          template: values.copyTemplate ?? '',
          fields: values.copyFields ?? [],
        },
        emailTemplates: (values.emailTemplates ?? []).map((template) => ({
          ...template,
          id: template.id || createUuid(),
        })),
        ...(values.name === 'Ticket'
          ? {
              ocrFieldMapping: normalizeOcrFieldMapping(
                values.ocrFieldMapping,
              ),
            }
          : {}),
      };
      const payload = {
        name: values.name,
        label: values.label,
        labelSingular: values.labelSingular,
        labelPlural: values.labelPlural,
        description: values.description || undefined,
        icon: values.icon || undefined,
        color: values.color || null,
        options,
      };
      if (isEdit && id) {
        const updated = await entitiesApi.update(id, payload);
        setEntity(updated);
        entityForm.setFieldsValue({
          name: updated.name,
          label: updated.label,
          labelSingular: updated.labelSingular,
          labelPlural: updated.labelPlural,
          description: updated.description ?? '',
          icon: updated.icon ?? '',
          color: updated.color ?? '',
          copyEnabled: updated.options?.copyTemplate?.enabled ?? false,
          copyTemplate: updated.options?.copyTemplate?.template ?? '',
          copyFields: updated.options?.copyTemplate?.fields ?? [],
          emailTemplates: updated.options?.emailTemplates ?? [],
          ocrFieldMapping: normalizeOcrFieldMapping(updated.options?.ocrFieldMapping),
        });
        await reloadEntityStore(true);
        message.success('实体已保存');
      } else {
        const created = await entitiesApi.create({
          name: payload.name,
          label: payload.label,
          labelSingular: payload.labelSingular,
          labelPlural: payload.labelPlural,
          description: payload.description,
          icon: payload.icon,
          color: payload.color as string | undefined,
          options: payload.options,
        });
        // 如果选择了创建状态字段
        if (values.createStatusField) {
          await entitiesApi.createField(created.id, {
            name: 'status',
            label: '状态',
            type: 'enum',
            isRequired: true,
            isSearchable: true,
            isAudited: true,
            defaultValue: 'open',
            options: {
              enumOptions: [
                { value: 'open', label: '待处理', color: 'default' },
                { value: 'inProgress', label: '处理中', color: 'processing' },
                { value: 'pending', label: '挂起', color: 'warning' },
                { value: 'resolved', label: '已解决', color: 'success' },
                { value: 'closed', label: '已关闭', color: 'default' },
                { value: 'reopened', label: '已重开', color: 'error' },
              ],
            },
          });
        }
        await reloadEntityStore(true);
        message.success('实体已创建');
        navigate(`/entities/${created.id}`);
      }
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存失败');
    } finally {
      setSavingEntity(false);
    }
  };
const openAddField = () => {
    setEditingField(null);
    setWatchedType('varchar');
    fieldForm.resetFields();
    fieldForm.setFieldsValue({
      type: 'varchar',
      isRequired: false,
      isUnique: false,
      isSearchable: false,
      isAudited: false,
      enumOptions: [{ value: '', label: '' }],
      enableVisibilityRule: false,
      visibilityMode: 'all',
      visibilityConditions: [
        { field: '', operator: 'equals', value: undefined },
      ],
      enableOptionFilter: false,
      optionFilterField: '',
      optionFilterMappings: [],
      optionFilterFallback: 'showAll',
    });
    setFieldDrawerOpen(true);
  };

  const openEditField = (field: FieldDef) => {
    setEditingField(field);
    setWatchedType(field.type);
    fieldForm.setFieldsValue({
      name: field.name,
      label: field.label,
      type: field.type,
      isRequired: field.isRequired,
      isUnique: field.isUnique,
      isSearchable: field.isSearchable,
      isAudited: field.isAudited,
      defaultValue:
        field.defaultValue == null ? '' : String(field.defaultValue),
      maxLength: field.maxLength ?? undefined,
      minLength: field.minLength ?? undefined,
      validationPattern: field.validationPattern ?? '',
      description: field.description ?? '',
      enumOptions: field.options?.enumOptions ?? [
        { value: '', label: '' },
      ],
      linkEntity: field.options?.linkEntity ?? '',
      enableVisibilityRule: !!field.options?.visibilityRule,
      visibilityMode: field.options?.visibilityRule?.mode ?? 'all',
      visibilityConditions: (
        field.options?.visibilityRule?.conditions ?? [
          { field: '', operator: 'equals', value: undefined },
        ]
      ).map((condition) => ({
        ...condition,
        value: condition.value as
          | string
          | number
          | boolean
          | string[]
          | undefined,
      })),
      enableOptionFilter: !!field.options?.optionFilterRule,
      optionFilterField: field.options?.optionFilterRule?.field ?? '',
      optionFilterMappings: field.options?.optionFilterRule?.mappings ?? [],
      optionFilterFallback: field.options?.optionFilterRule?.fallback ?? 'showAll',
    });
    setFieldDrawerOpen(true);
  };

  const handleSaveField = async () => {
    if (!id) {
      message.warning('请先保存实体基本信息');
      return;
    }
    let values: FieldFormValues;
    try {
      values = await fieldForm.validateFields();
    } catch {
      return;
    }
    setFieldSaving(true);
    try {
      const isEnumType = values.type === 'enum' || values.type === 'multiEnum';
      // 枚举选项 value 唯一性校验
      if (isEnumType && values.enumOptions) {
        const enumValues = values.enumOptions
          .map((o) => o.value)
          .filter(Boolean);
        const uniqueValues = new Set(enumValues);
        if (enumValues.length !== uniqueValues.size) {
          const duplicates = enumValues.filter(
            (v, i) => enumValues.indexOf(v) !== i,
          );
          message.error(`枚举选项 value 不能重复，重复值: ${duplicates.join(', ')}`);
          setFieldSaving(false);
          return;
        }
      }
      const payload: Partial<FieldDef> = {
        name: values.name,
        label: values.label,
        type: values.type as FieldDef['type'],
        isRequired: !!values.isRequired,
        isUnique: !!values.isUnique,
        isSearchable: !!values.isSearchable,
        isAudited: !!values.isAudited,
        defaultValue: values.defaultValue || undefined,
        maxLength: values.maxLength ?? null,
        minLength: values.minLength ?? null,
        validationPattern: values.validationPattern || undefined,
        description: values.description || undefined,
        options: {
          ...(editingField?.options ?? {}),
          enumOptions: isEnumType
            ? (values.enumOptions ?? []).filter((o) => o.value && o.label)
            : undefined,
          linkEntity: values.type === 'link' ? values.linkEntity : undefined,
          visibilityRule: values.enableVisibilityRule
            ? {
                mode: values.visibilityMode ?? 'all',
                conditions: (values.visibilityConditions ?? []).filter(
                  (condition) => condition.field && condition.operator,
                ),
              }
            : undefined,
          optionFilterRule:
            isEnumType && values.enableOptionFilter && values.optionFilterField
              ? {
                  field: values.optionFilterField,
                  mappings: (values.optionFilterMappings ?? []).filter(
                    (m) => m.whenValue && m.showOptions.length > 0,
                  ),
                  fallback: values.optionFilterFallback ?? 'showAll',
                }
              : undefined,
        },
      };
      if (editingField) {
        const updated = await entitiesApi.updateField(id, editingField.id, payload);
        setFields((prev) =>
          prev.map((f) => (f.id === editingField.id ? updated : f)),
        );
        message.success('字段已更新');
      } else {
        const created = await entitiesApi.createField(id, payload as FieldDef);
        setFields((prev) => [...prev, created]);
        message.success('字段已添加');
      }
      setFieldDrawerOpen(false);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存字段失败');
    } finally {
      setFieldSaving(false);
    }
  };

  const handleDeleteField = async (field: FieldDef) => {
    if (!id) return;
    try {
      await entitiesApi.removeField(id, field.id);
      setFields((prev) => prev.filter((f) => f.id !== field.id));
      message.success('字段已删除');
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除字段失败');
    }
  };

  const moveField = async (index: number, direction: 'up' | 'down') => {
    if (!id) return;
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= fields.length) return;
    const next = [...fields];
    [next[index], next[newIndex]] = [next[newIndex], next[index]];
    setFields(next);
    try {
      await entitiesApi.reorderFields(id, next.map((f) => f.id));
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '排序失败');
      void loadFields();
    }
  };

  const fieldColumns: TableColumnsType<FieldDef> = [
    {
      title: '排序',
      key: 'order',
      width: 80,
      align: 'center',
      render: (_v, _r, index) => (
        <Space size={0}>
          <Button
            type="text"
            size="small"
            icon={<ArrowUpOutlined />}
            disabled={index === 0}
            onClick={() => moveField(index, 'up')}
          />
          <Button
            type="text"
            size="small"
            icon={<ArrowDownOutlined />}
            disabled={index === fields.length - 1}
            onClick={() => moveField(index, 'down')}
          />
        </Space>
      ),
    },
    {
      title: '字段名',
      dataIndex: 'name',
      key: 'name',
      ellipsis: true,
      render: (val: string) => <Text code>{val}</Text>,
    },
    {
      title: '标签',
      dataIndex: 'label',
      key: 'label',
      ellipsis: true,
    },
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 120,
      render: (val: string) => (
        <Tag>{FIELD_TYPE_LABELS[val] ?? val}</Tag>
      ),
    },
    {
      title: '必填',
      dataIndex: 'isRequired',
      key: 'isRequired',
      width: 70,
      align: 'center',
      render: (val: boolean) => (val ? <Tag color="red">必填</Tag> : '-'),
    },
    {
      title: '唯一',
      dataIndex: 'isUnique',
      key: 'isUnique',
      width: 70,
      align: 'center',
      render: (val: boolean) => (val ? <Tag color="blue">唯一</Tag> : '-'),
    },
    {
      title: '可搜索',
      dataIndex: 'isSearchable',
      key: 'isSearchable',
      width: 80,
      align: 'center',
      render: (val: boolean) => (val ? <Tag color="green">可搜索</Tag> : '-'),
    },
    {
      title: '操作',
      key: 'actions',
      width: 100,
      fixed: 'right',
      render: (_v, record) => (
        <Space size={2}>
          <Tooltip title="编辑">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openEditField(record)}
            />
          </Tooltip>
          <Popconfirm
            title="删除字段"
            description="确定要删除此字段吗？关联的数据也会受影响。"
            okText="删除"
            okType="danger"
            cancelText="取消"
            onConfirm={() => handleDeleteField(record)}
          >
            <Tooltip title="删除">
              <Button type="text" size="small" danger icon={<DeleteOutlined />} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];
const currentLayouts = useMemo(
    () => layouts.filter((l) => l.type === layoutType),
    [layouts, layoutType],
  );

  const openAddLayout = () => {
    layoutForm.resetFields();
    layoutForm.setFieldsValue({ name: '', columns: 2 });
    setLayoutModalOpen(true);
  };

  const handleSaveLayout = async () => {
    if (!id) return;
    let values: { name: string; columns?: number };
    try {
      values = await layoutForm.validateFields(
        layoutType === 'list' ? ['name'] : ['name', 'columns'],
      );
    } catch {
      return;
    }
    setLayoutSaving(true);
    try {
      const created = await entitiesApi.createLayout(id, {
        type: layoutType,
        name: values.name,
        panels:
          layoutType === 'list'
            ? ({ columns: [] } as LayoutDef['panels'])
            : [{ label: '基本信息', columns: values.columns ?? 2, rows: [] }],
        isDefault: currentLayouts.length === 0,
      });
      setLayouts((prev) => [...prev, created]);
      message.success('布局已创建');
      setLayoutModalOpen(false);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '创建布局失败');
    } finally {
      setLayoutSaving(false);
    }
  };

  const handleSetDefaultLayout = async (layoutId: string) => {
    if (!id) return;
    try {
      await entitiesApi.setDefaultLayout(id, layoutId);
      setLayouts((prev) =>
        prev.map((l) => ({
          ...l,
          isDefault: l.type === layoutType ? l.id === layoutId : l.isDefault,
        })),
      );
      message.success('已设为默认布局');
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '设置默认布局失败');
    }
  };

  const handleDeleteLayout = async (layoutId: string) => {
    if (!id) return;
    try {
      await entitiesApi.removeLayout(id, layoutId);
      setLayouts((prev) => prev.filter((l) => l.id !== layoutId));
      message.success('布局已删除');
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '删除布局失败');
    }
  };

  const getListColumns = (layout: LayoutDef): ListColumn[] => {
    const panels = layout.panels as unknown;
    if (
      panels &&
      !Array.isArray(panels) &&
      typeof panels === 'object' &&
      Array.isArray((panels as { columns?: unknown }).columns)
    ) {
      return (panels as { columns: ListColumn[] }).columns;
    }
    return [];
  };

  const getListFieldLabel = (fieldName: string) => {
    const systemLabels: Record<string, string> = {
      name: '名称',
      assignedTeam: '负责团队',
      assignedTo: '指派人员',
      createdAt: '创建时间',
      updatedAt: '更新时间',
    };
    return (
      systemLabels[fieldName] ||
      fields.find((field) => field.name === fieldName)?.label ||
      fieldName
    );
  };

  const openListLayoutEditor = (layout: LayoutDef) => {
    setEditingListLayout(layout);
    setListColumns(getListColumns(layout));
    setListFieldToAdd(undefined);
    setDraggedListIndex(null);
    setListLayoutModalOpen(true);
  };

  const addListColumn = (fieldName: string) => {
    if (listColumns.some((column) => column.field === fieldName)) {
      message.warning('该字段已在列表中');
      return;
    }
    setListColumns((current) => [
      ...current,
      {
        field: fieldName,
        label: getListFieldLabel(fieldName),
        width: fieldName === 'name' ? 240 : 140,
        isSortable: ['name', 'createdAt', 'updatedAt'].includes(fieldName),
        isLink: ['name', 'subject', 'ticketNumber'].includes(fieldName),
      },
    ]);
    setListFieldToAdd(undefined);
  };

  const updateListColumn = (
    index: number,
    patch: Partial<ListColumn>,
  ) => {
    setListColumns((current) =>
      current.map((column, columnIndex) =>
        columnIndex === index ? { ...column, ...patch } : column,
      ),
    );
  };

  const moveListColumn = (index: number, direction: 'up' | 'down') => {
    const nextIndex = direction === 'up' ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= listColumns.length) return;
    setListColumns((current) => {
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  };

  const dropListColumn = (targetIndex: number) => {
    if (draggedListIndex == null || draggedListIndex === targetIndex) return;
    setListColumns((current) => {
      const next = [...current];
      const [moved] = next.splice(draggedListIndex, 1);
      next.splice(draggedListIndex < targetIndex ? targetIndex - 1 : targetIndex, 0, moved);
      return next;
    });
    setDraggedListIndex(null);
  };

  const handleSaveListLayout = async () => {
    if (!id || !editingListLayout) return;
    if (listColumns.length === 0) {
      message.warning('请至少添加一个列表字段');
      return;
    }
    setLayoutSaving(true);
    try {
      const normalizedColumns = listColumns.map((column) => ({
        ...column,
        isSortable: ['name', 'createdAt', 'updatedAt'].includes(column.field)
          ? column.isSortable
          : false,
      }));
      const updated = await entitiesApi.updateLayout(
        id,
        editingListLayout.id,
        {
          panels: { columns: normalizedColumns },
        } as Partial<LayoutDef>,
      );
      setLayouts((current) =>
        current.map((layout) =>
          layout.id === updated.id ? updated : layout,
        ),
      );
      message.success('列表配置已保存');
      setListLayoutModalOpen(false);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存列表配置失败');
    } finally {
      setLayoutSaving(false);
    }
  };
const getDetailPanels = (layout: LayoutDef) => {
    const rawPanels = Array.isArray(layout.panels) ? layout.panels : [];
    return rawPanels.map((panel: any) => ({
      label: panel.label ?? '',
      columns: panel.columns ?? 1,
      rows: (panel.rows ?? []).map((row: any) => ({
        cells: row.cells ?? [],
      })),
    })) as Array<{
      label: string;
      columns: number;
      rows: Array<{
        cells: Array<{
          field: string;
          labelOverride?: string;
          colspan?: number;
          isReadOnly?: boolean;
          isHidden?: boolean;
        }>;
      }>;
    }>;
  };

  const openDetailLayoutEditor = (layout: LayoutDef) => {
    setEditingDetailLayout(layout);
    const panels = getDetailPanels(layout);
    setDetailPanels(
      entity?.name === 'Ticket'
        ? panels.map((panel) => ({
            ...panel,
            rows: panel.rows
              .map((row) => ({
                ...row,
                cells: row.cells.filter((cell) => cell.field !== 'resolution'),
              }))
              .filter((row) => row.cells.length > 0),
          }))
        : panels,
    );
    setDetailFieldToAdd(undefined);
    setDraggedDetailField(null);
    setDraggedPanelIndex(null);
    // 加载侧边栏配置
    const sidebar = (layout as any).sidebar;
    if (sidebar) {
      setSidebarConfig({
        enabled: sidebar.enabled ?? false,
        width: sidebar.width ?? 8,
        panelLabels: sidebar.panelLabels ?? [],
        showSystemFields: sidebar.showSystemFields ?? true,
        systemFieldGroups: sidebar.systemFieldGroups ?? [
          { label: '分配信息', fields: ['assignedTeam', 'assignedTo'] },
          { label: '系统信息', fields: ['createdBy', 'createdAt', 'updatedAt'] },
        ],
      });
    } else {
      setSidebarConfig({
        enabled: false,
        width: 8,
        panelLabels: [],
        showSystemFields: true,
        systemFieldGroups: [
          { label: '分配信息', fields: ['assignedTeam', 'assignedTo'] },
          { label: '系统信息', fields: ['createdBy', 'createdAt', 'updatedAt'] },
        ],
      });
    }
    setDetailLayoutModalOpen(true);
  };

  const addDetailField = (fieldName: string, panelIndex: number) => {
    setDetailPanels((current) =>
      current.map((panel, pi) => {
        if (pi !== panelIndex) return panel;
        // 检查字段是否已在面板中
        const exists = panel.rows.some((row) =>
          row.cells.some((cell) => cell.field === fieldName),
        );
        if (exists) return panel;
        return {
          ...panel,
          rows: [
            ...panel.rows,
            {
              cells: [
                {
                  field: fieldName,
                  labelOverride: '',
                  colspan: 1,
                  isReadOnly: false,
                  isHidden: false,
                },
              ],
            },
          ],
        };
      }),
    );
    setDetailFieldToAdd(undefined);
  };

  const removeDetailField = (panelIndex: number, rowIndex: number, cellIndex = 0) => {
    setDetailPanels((current) =>
      current.map((panel, pi) => {
        if (pi !== panelIndex) return panel;
        const targetRow = panel.rows[rowIndex];
        if (!targetRow) return panel;
        if (targetRow.cells.length > 1) {
          return {
            ...panel,
            rows: panel.rows.map((row, ri) =>
              ri === rowIndex
                ? { ...row, cells: row.cells.filter((_cell, ci) => ci !== cellIndex) }
                : row,
            ),
          };
        }
        return {
          ...panel,
          rows: panel.rows.filter((_, ri) => ri !== rowIndex),
        };
      }),
    );
  };

  const moveDetailField = (
    panelIndex: number,
    rowIndex: number,
    direction: 'up' | 'down',
  ) => {
    setDetailPanels((current) =>
      current.map((panel, pi) => {
        if (pi !== panelIndex) return panel;
        const nextIndex =
          direction === 'up' ? rowIndex - 1 : rowIndex + 1;
        if (nextIndex < 0 || nextIndex >= panel.rows.length) return panel;
        const next = [...panel.rows];
        [next[rowIndex], next[nextIndex]] = [next[nextIndex], next[rowIndex]];
        return { ...panel, rows: next };
      }),
    );
  };

  const dropDetailField = (targetPanelIndex: number, targetRowIndex?: number) => {
    if (!draggedDetailField) return;
    const source = draggedDetailField;
    setDetailPanels((current) => {
      if (source.panelIndex < 0 || source.panelIndex >= current.length) return current;
      const panels = current.map((panel) => ({ ...panel, rows: [...panel.rows] }));
      const sourceRow = panels[source.panelIndex].rows[source.rowIndex];
      const [moved] = sourceRow?.cells.splice(source.cellIndex, 1) ?? [];
      if (!moved) return current;
      if (sourceRow?.cells.length === 0) {
        panels[source.panelIndex].rows.splice(source.rowIndex, 1);
      }
      const targetRows = panels[targetPanelIndex].rows;
      let insertIndex = targetRowIndex == null ? targetRows.length : targetRowIndex;
      if (source.panelIndex === targetPanelIndex && source.rowIndex < insertIndex) {
        insertIndex -= 1;
      }
      targetRows.splice(Math.max(0, insertIndex), 0, { cells: [moved] });
      return panels;
    });
    setDraggedDetailField(null);
  };

  const dropDetailPanel = (targetIndex: number) => {
    if (draggedPanelIndex == null || draggedPanelIndex === targetIndex) return;
    setDetailPanels((current) => {
      const next = [...current];
      const [moved] = next.splice(draggedPanelIndex, 1);
      next.splice(draggedPanelIndex < targetIndex ? targetIndex - 1 : targetIndex, 0, moved);
      return next;
    });
    setDraggedPanelIndex(null);
  };

  const updateDetailField = (
    panelIndex: number,
    rowIndex: number,
    cellIndex = 0,
    patch: Partial<{
      labelOverride: string;
      colspan: number;
      isReadOnly: boolean;
      isHidden: boolean;
    }>,
  ) => {
    setDetailPanels((current) =>
      current.map((panel, pi) => {
        if (pi !== panelIndex) return panel;
        return {
          ...panel,
          rows: panel.rows.map((row, ri) =>
            ri === rowIndex
              ? {
                  ...row,
                  cells: row.cells.map((cell, ci) =>
                    ci === cellIndex ? { ...cell, ...patch } : cell,
                  ),
                }
              : row,
          ),
        };
      }),
    );
  };

  const addDetailPanel = () => {
    setDetailPanels((current) => [
      ...current,
      { label: `面板 ${current.length + 1}`, columns: 2, rows: [] },
    ]);
  };

  const updateDetailPanel = (
    panelIndex: number,
    patch: Partial<{ label: string; columns: number }>,
  ) => {
    setDetailPanels((current) =>
      current.map((panel, pi) =>
        pi === panelIndex ? { ...panel, ...patch } : panel,
      ),
    );
  };

  const removeDetailPanel = (panelIndex: number) => {
    setDetailPanels((current) => current.filter((_, pi) => pi !== panelIndex));
  };

  const handleSaveDetailLayout = async () => {
    if (!id || !editingDetailLayout) return;
    setLayoutSaving(true);
    try {
      const updated = await entitiesApi.updateLayout(
        id,
        editingDetailLayout.id,
        {
          panels: detailPanels,
          sidebar: { ...sidebarConfig },
        } as Partial<LayoutDef>,
      );
      setLayouts((current) =>
        current.map((layout) =>
          layout.id === updated.id ? updated : layout,
        ),
      );
      message.success('布局配置已保存');
      setDetailLayoutModalOpen(false);
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存布局配置失败');
    } finally {
      setLayoutSaving(false);
    }
  };

  const renderLayoutPreview = (layout: LayoutDef) => {
    if (layout.type === 'list') {
      const columns = getListColumns(layout);
      if (columns.length === 0) {
        return <Empty description="暂无列表字段" />;
      }
      return (
        <Space wrap size={[8, 8]}>
          {columns.map((column, index) => (
            <Tag key={column.field}>
              {index + 1}. {column.label || getListFieldLabel(column.field)}
            </Tag>
          ))}
        </Space>
      );
    }

    const panels = Array.isArray(layout.panels) ? layout.panels : [];
    if (panels.length === 0) {
      return <Empty description="暂无布局内容" />;
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {panels.map((panel, pi) => (
          <Card
            key={pi}
            size="small"
            title={panel.label || `面板 ${pi + 1}`}
            type="inner"
          >
            {panel.rows.length === 0 ? (
              <Empty description="暂无字段" />
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${panel.columns || 1}, 1fr)`,
                  gap: 8,
                }}
              >
                {panel.rows.flatMap((row, ri) =>
                  row.cells.map((cell, ci) => {
                    const field = fields.find((f) => f.name === cell.field);
                    const colspan = cell.colspan ?? 1;
                    return (
                      <div
                        key={`${ri}-${ci}`}
                        style={{
                          gridColumn: `span ${colspan}`,
                          padding: '6px 10px',
                          background: 'var(--servhub-fill-soft)',
                          border: '1px solid #f0f0f0',
                          borderRadius: 4,
                          opacity: cell.isHidden ? 0.4 : 1,
                        }}
                      >
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {cell.labelOverride || TICKET_DETAIL_BLOCK_LABELS[cell.field] || field?.label || cell.field}
                          {cell.isReadOnly && (
                            <Tag style={{ marginLeft: 4 }}>只读</Tag>
                          )}
                        </Text>
                        <div style={{ marginTop: 4 }}>
                          <Text strong>
                            {isTicketDetailBlock(cell.field) ? (
                              <Text type="secondary" style={{ fontSize: 12 }}>
                                布局区块
                              </Text>
                            ) : field?.name ? (
                              <Text code style={{ fontSize: 12 }}>
                                {field.name}
                              </Text>
                            ) : (
                              <Text type="secondary" style={{ fontSize: 12 }}>
                                (字段未找到)
                              </Text>
                            )}
                          </Text>
                        </div>
                      </div>
                    );
                  }),
                )}
              </div>
            )}
          </Card>
        ))}
      </div>
    );
  };
if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: 300,
        }}
      >
        <Spin size="large" tip="加载中..."><span /></Spin>
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        type="error"
        message="加载失败"
        description={error}
        showIcon
        action={
          <Button size="small" onClick={loadEntity} icon={<ReloadOutlined />}>
            重试
          </Button>
        }
      />
    );
  }

  const isSystem = !!entity?.isSystem;

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          marginBottom: 16,
        }}
      >
        <Space>
          <Button onClick={loadEntity} icon={<ReloadOutlined />}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={savingEntity}
            onClick={handleSaveEntity}
          >
            保存实体
          </Button>
        </Space>
      </div>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Form form={entityForm} layout="vertical">
          <Row gutter={16}>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="name"
                label="实体标识 (name)"
                rules={[
                  { required: true, message: '请输入实体标识' },
                  {
                    pattern: /^[A-Z][a-zA-Z0-9]*$/,
                    message: '以大写字母开头，仅含字母数字',
                  },
                ]}
              >
                <Input
                  placeholder="如 Ticket"
                  disabled={isSystem}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="label"
                label="显示标签"
                rules={[{ required: true, message: '请输入显示标签' }]}
              >
                <Input placeholder="如 工单" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="labelSingular" label="单数标签">
                <Input placeholder="如 工单" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="labelPlural" label="复数标签">
                <Input placeholder="如 工单" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item name="icon" label="图标 (icon)">
                <Input placeholder="如 ticket" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} md={6}>
              <Form.Item
                name="color"
                label="主题色"
                getValueFromEvent={(c: { toHexString: () => string }) =>
                  c?.toHexString?.() ?? ''
                }
                style={{ marginBottom: 0 }}
              >
                <Input.Group compact style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ColorPicker showText format="hex" />
                  <Tooltip title="恢复默认颜色">
                    <Button
                      size="small"
                      icon={<UndoOutlined />}
                      onClick={() => entityForm.setFieldValue('color', '')}
                    />
                  </Tooltip>
                </Input.Group>
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="description" label="描述">
                <Input.TextArea rows={1} placeholder="实体描述" />
              </Form.Item>
            </Col>
          </Row>
          {isEdit && watchedEntityName === 'Ticket' && (
            <>
              <Divider orientation="left" plain>
                <Space size={4}>
                  OCR识别字段映射
                  <HelpTip title="选择每个 OCR 识别结果回填到工单的哪个字段；不选择则不回填。通用字段可映射到文本字段，快递公司与来源平台还可映射到单选枚举字段。" />
                </Space>
              </Divider>
              {OCR_FIELD_MAPPING_SECTIONS.map((section) => (
                <div key={section.key} style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 6 }}>{section.title}</div>
                  <Row gutter={16}>
                    {section.items.map((item) => {
                      const compatibleTypes = item.allowEnum
                        ? ['varchar', 'text', 'enum']
                        : ['varchar', 'text'];
                      const targetOptions = fields
                        .filter((field) => compatibleTypes.includes(field.type))
                        .map((field) => ({
                          value: field.name,
                          label: `${field.label} (${field.name}) · ${FIELD_TYPE_LABELS[field.type]}`,
                        }));
                      return (
                        <Col xs={24} md={12} lg={8} key={item.key}>
                          <Form.Item
                            name={['ocrFieldMapping', item.key]}
                            label={
                              <Space size={4}>
                                {item.label}
                                <HelpTip title={item.description} />
                              </Space>
                            }
                          >
                            <ServhubSelect
                              allowClear
                              showSearch
                              optionFilterProp="label"
                              placeholder="不回填"
                              options={targetOptions}
                            />
                          </Form.Item>
                        </Col>
                      );
                    })}
                  </Row>
                </div>
              ))}
            </>
          )}
          <Row gutter={16} style={{ marginTop: 8 }}>
            <Col xs={24}>
              <Form.Item
                name="copyEnabled"
                valuePropName="checked"
                style={{ marginBottom: 4 }}
              >
                <Checkbox>启用复制内容功能（复制按钮将复制字段内容到剪贴板，而非创建新记录）</Checkbox>
              </Form.Item>
            </Col>
          </Row>
          {!isEdit && (
            <Row gutter={16} style={{ marginTop: 8 }}>
              <Col xs={24}>
                <Form.Item
                  name="createStatusField"
                  valuePropName="checked"
                  style={{ marginBottom: 4 }}
                >
                  <Checkbox>创建状态字段（自动生成status枚举字段，含待处理/处理中/挂起/已解决/已关闭/已重开选项）</Checkbox>
                </Form.Item>
              </Col>
            </Row>
          )}
          <Form.Item noStyle shouldUpdate={(prev, curr) => prev.copyEnabled !== curr.copyEnabled}>
            {({ getFieldValue }) => {
              const enabled = getFieldValue('copyEnabled');
              if (!enabled) return null;
              return (
                <Row gutter={16}>
                  <Col xs={24} md={16}>
                    <Form.Item
                      name="copyTemplate"
                      label="复制模板"
                      extra={<>支持占位符，如 {'{{subject}}'}、{'{{status}}'}。为空时自动拼接所有字段。</>}
                    >
                      <Input.TextArea
                        rows={3}
                        placeholder="例如：工单主题: {{subject}}
状态: {{status}}
描述: {{description}}"
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item
                      name="copyFields"
                      label="要复制的字段"
                      extra="选择要包含在复制内容中的字段"
                    >
                      <ServhubSelect
                        mode="multiple"
                        placeholder="选择字段"
                        options={fields.map((f) => ({ value: f.name, label: f.label }))}
                      />
                    </Form.Item>
                  </Col>
                </Row>
              );
            }}
          </Form.Item>
          <Divider orientation="left" plain>
            <Space size={4}>
              邮件发送模板
              <HelpTip title="邮箱字段在记录列表和详情页可直接点击发送。主题和正文支持字段变量，例如 {{name}}、{{status}}；发送前仍可修改内容。" />
            </Space>
          </Divider>
          <Form.List name="emailTemplates">
            {(templateFields, { add, remove }) => (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {templateFields.map(({ key, name: templateIndex, ...restField }, index) => (
                  <Card
                    key={key}
                    size="small"
                    title={`邮件模板 ${index + 1}`}
                    extra={
                      <Popconfirm title="删除该邮件模板？" onConfirm={() => remove(templateIndex)}>
                        <Button type="text" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    }
                  >
                    <Form.Item {...restField} name={[templateIndex, 'id']} hidden><Input /></Form.Item>
                    <Row gutter={16}>
                      <Col xs={24} md={12}>
                        <Form.Item {...restField} name={[templateIndex, 'name']} label="模板名称" rules={[{ required: true, message: '请输入模板名称' }]}>
                          <Input placeholder="例如：工单受理通知" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item {...restField} name={[templateIndex, 'toField']} label="默认收件人字段">
                          <ServhubSelect allowClear placeholder="选择邮件字段" options={fields.filter((field) => field.type === 'email').map((field) => ({ value: field.name, label: field.label }))} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item {...restField} name={[templateIndex, 'cc']} label="默认抄送"><Input placeholder="多个邮箱用逗号分隔，也支持 {{emailField}}" /></Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item {...restField} name={[templateIndex, 'bcc']} label="默认密送"><Input placeholder="多个邮箱用逗号分隔" /></Form.Item>
                      </Col>
                      <Col xs={24}>
                        <Form.Item {...restField} name={[templateIndex, 'subject']} label="邮件主题" rules={[{ required: true, message: '请输入邮件主题' }]}>
                          <Input placeholder="例如：关于 {{name}} 的处理进度" />
                        </Form.Item>
                      </Col>
                      <Col xs={24}>
                        <Form.Item {...restField} name={[templateIndex, 'body']} label="邮件正文" rules={[{ required: true, message: '请输入邮件正文' }]}>
                          <Input.TextArea rows={6} placeholder={'您好：\n您的单据 {{name}} 当前状态为 {{status}}。'} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Card>
                ))}
                <Button
                  type="dashed"
                  block
                  icon={<PlusOutlined />}
                  onClick={() => add({ id: createUuid(), name: '', toField: fields.find((field) => field.type === 'email')?.name, subject: '', body: '' })}
                >
                  添加邮件模板
                </Button>
              </Space>
            )}
          </Form.List>
          {!isEdit && (
            <Alert
              type="warning"
              showIcon
              message="新建实体后请先保存，保存成功后即可管理字段与布局"
              style={{ marginTop: 8 }}
            />
          )}
          {isEdit && entity && (
            <Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
              创建时间: {formatDateTime(entity.createdAt)} · 更新时间:{' '}
              {formatDateTime(entity.updatedAt)}
            </Paragraph>
          )}
        </Form>
      </Card>

      {!isEdit ? (
        <Card size="small">
          <Empty description="请先保存实体后管理字段与布局" />
        </Card>
      ) : (
        <Card size="small">
          <Tabs
            defaultActiveKey="fields"
            items={[
              {
                key: 'fields',
                label: '字段定义',
                children: (
                  <Spin spinning={fieldsLoading}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 12,
                      }}
                    >
                      <Text strong>字段列表 ({fields.length})</Text>
                      <Button
                        type="primary"
                        icon={<PlusOutlined />}
                        onClick={openAddField}
                      >
                        添加字段
                      </Button>
                    </div>
                    <Table<FieldDef>
                      rowKey="id"
                      columns={fieldColumns}
                      dataSource={fields}
                      pagination={false}
                      scroll={{ x: 900 }}
                      size="middle"
                    />
                  </Spin>
                ),
              },
              {
                key: 'layouts',
                label: '布局设计',
                children: (
                  <Spin spinning={layoutsLoading}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 12,
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <Segmented
                        options={LAYOUT_TYPE_OPTIONS}
                        value={layoutType}
                        onChange={(val) => setLayoutType(val as LayoutType)}
                      />
                      <Button
                        type="primary"
                        icon={<PlusOutlined />}
                        onClick={openAddLayout}
                      >
                        新建布局
                      </Button>
                    </div>

                    {currentLayouts.length === 0 ? (
                      <Empty
                        description={`暂无${LAYOUT_TYPE_OPTIONS.find((o) => o.value === layoutType)?.label}类型布局`}
                      />
                    ) : (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 16,
                        }}
                      >
                        {currentLayouts.map((layout) => (
                          <Card
                            key={layout.id}
                            size="small"
                            title={
                              <Space>
                                <Text strong>{layout.name}</Text>
                                {layout.isDefault && (
                                  <Tag color="green">默认</Tag>
                                )}
                              </Space>
                            }
                            extra={
                              <Space size={4}>
                                {layout.type === 'list' && (
                                  <Tooltip title="配置列表字段">
                                    <Button
                                      type="text"
                                      size="small"
                                      icon={<EditOutlined />}
                                      onClick={() =>
                                        openListLayoutEditor(layout)
                                      }
                                    />
                                  </Tooltip>
                                )}
                                {layout.type !== 'list' && (
                                  <Tooltip title="配置布局字段">
                                    <Button
                                      type="text"
                                      size="small"
                                      icon={<EditOutlined />}
                                      onClick={() =>
                                        openDetailLayoutEditor(layout)
                                      }
                                    />
                                  </Tooltip>
                                )}
                                {!layout.isDefault && (
                                  <Tooltip title="设为默认">
                                    <Button
                                      type="text"
                                      size="small"
                                      icon={<SettingOutlined />}
                                      onClick={() =>
                                        handleSetDefaultLayout(layout.id)
                                      }
                                    />
                                  </Tooltip>
                                )}
                                <Popconfirm
                                  title="删除布局"
                                  description="确定要删除此布局吗？"
                                  okText="删除"
                                  okType="danger"
                                  cancelText="取消"
                                  onConfirm={() => handleDeleteLayout(layout.id)}
                                >
                                  <Tooltip title="删除">
                                    <Button
                                      type="text"
                                      size="small"
                                      danger
                                      icon={<DeleteOutlined />}
                                    />
                                  </Tooltip>
                                </Popconfirm>
                              </Space>
                            }
                          >
                            {renderLayoutPreview(layout)}
                          </Card>
                        ))}
                      </div>
                    )}
                  </Spin>
                ),
              },
              {
                key: 'meta',
                label: '元信息',
                children: entity ? (
                  <div style={{ maxWidth: 600 }}>
                    <Paragraph>
                      <Text strong>实体 ID: </Text>
                      <Text code>{entity.id}</Text>
                    </Paragraph>
                    <Paragraph>
                      <Text strong>name: </Text>
                      <Text code>{entity.name}</Text>
                    </Paragraph>
                    <Paragraph>
                      <Text strong>是否系统预置: </Text>
                      {entity.isSystem ? '是' : '否'}
                    </Paragraph>
                    <Paragraph>
                      <Text strong>是否启用: </Text>
                      {entity.isActive ? '是' : '否'}
                    </Paragraph>
                    <Paragraph>
                      <Text strong>字段数量: </Text>
                      {entity.fields?.length ?? fields.length}
                    </Paragraph>
                    <Paragraph>
                      <Text strong>布局数量: </Text>
                      {entity.layouts?.length ?? layouts.length}
                    </Paragraph>
                    <Paragraph>
                      <Text strong>创建时间: </Text>
                      {formatDateTime(entity.createdAt)}
                    </Paragraph>
                    <Paragraph>
                      <Text strong>更新时间: </Text>
                      {formatDateTime(entity.updatedAt)}
                    </Paragraph>
                  </div>
                ) : (
                  <Empty />
                ),
              },
            ]}
          />
        </Card>
      )}

      <Drawer
        title={editingField ? '编辑字段' : '添加字段'}
        width="min(480px, 100vw)"
        open={fieldDrawerOpen}
        onClose={() => setFieldDrawerOpen(false)}
        destroyOnHidden
        extra={
          <Space>
            <Button onClick={() => setFieldDrawerOpen(false)}>取消</Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={fieldSaving}
              onClick={handleSaveField}
            >
              保存
            </Button>
          </Space>
        }
      >
        <Form form={fieldForm} layout="vertical">
          <Form.Item
            name="name"
            label="字段名 (name)"
            rules={[
              { required: true, message: '请输入字段名' },
              {
                pattern: /^[a-z][a-zA-Z0-9]*$/,
                message: '以小写字母开头，仅含字母数字',
              },
            ]}
          >
            <Input placeholder="如 subject" />
          </Form.Item>
          <Form.Item
            name="label"
            label="显示标签"
            rules={[{ required: true, message: '请输入显示标签' }]}
          >
            <Input placeholder="如 主题" />
          </Form.Item>
          <Form.Item
            name="type"
            label="字段类型"
            rules={[{ required: true, message: '请选择字段类型' }]}
          >
            <ServhubSelect
              options={FIELD_TYPE_OPTIONS}
              placeholder="选择字段类型"
              onChange={(val) => setWatchedType(val)}
            />
          </Form.Item>

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="isRequired" valuePropName="checked">
                <Checkbox>必填</Checkbox>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="isUnique" valuePropName="checked">
                <Checkbox>唯一</Checkbox>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="isSearchable" valuePropName="checked">
                <Checkbox>可搜索</Checkbox>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="isAudited" valuePropName="checked">
                <Checkbox>记录变更历史</Checkbox>
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="defaultValue" label="默认值">
            <Input placeholder="默认值" />
          </Form.Item>

          <Row gutter={16}>
            <Col span={12}>
              <Form.Item name="maxLength" label="最大长度">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="minLength" label="最小长度">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="validationPattern" label="校验正则">
            <Input placeholder="如 ^[A-Z]+$" />
          </Form.Item>

          <Form.Item name="description" label="字段描述">
            <Input.TextArea rows={2} placeholder="字段说明" />
          </Form.Item>

          {(watchedType === 'enum' || watchedType === 'multiEnum') && (
            <Form.List name="enumOptions">
              {(subFields, { add, remove }) => (
                <>
                <Card
                  size="small"
                  title="枚举选项"
                  type="inner"
                  style={{ marginBottom: 16 }}
                  extra={
                    <Space size={4}>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => { setBatchPasteModalOpen(true); setBatchPasteText(''); }}
                      >
                        批量粘贴
                      </Button>
                      <Button
                        type="link"
                        size="small"
                        icon={<PlusOutlined />}
                        onClick={() => add({ value: '', label: '' })}
                      >
                        添加选项
                      </Button>
                    </Space>
                  }
                >
                  {subFields.length === 0 ? (
                    <Empty description="暂无选项" />
                  ) : (
                    subFields.map((subField) => (
                      <Row
                        key={subField.key}
                        gutter={8}
                        style={{ marginBottom: 8 }}
                        align="middle"
                      >
                        <Col span={9}>
                          <Form.Item
                            {...subField}
                            name={[subField.name, 'value']}
                            rules={[
                              { required: true, message: '请输入 label 以自动生成 value' },
                              {
                                validator: (_, val) => {
                                  if (!val) return Promise.resolve();
                                  const allOptions =
                                    fieldForm.getFieldValue('enumOptions') as
                                      | EnumOption[]
                                      | undefined;
                                  const dupCount =
                                    allOptions?.filter(
                                      (o) => o.value === val,
                                    ).length ?? 0;
                                  return dupCount > 1
                                    ? Promise.reject(
                                        new Error('value 不能重复'),
                                      )
                                    : Promise.resolve();
                                },
                              },
                            ]}
                          >
                            <Input placeholder="根据label自动生成" readOnly />
                          </Form.Item>
                        </Col>
                        <Col span={9}>
                          <Form.Item
                            {...subField}
                            name={[subField.name, 'label']}
                            rules={[
                              { required: true, message: '请输入 label' },
                            ]}
                          >
                            <Input
                              placeholder="label"
                              onChange={(e) => {
                                fieldForm.setFieldValue(
                                  ['enumOptions', subField.name, 'value'],
                                  generatePinyinValue(e.target.value),
                                );
                              }}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={4}>
                          <Form.Item
                            {...subField}
                            name={[subField.name, 'color']}
                          >
                            <Input placeholder="颜色" />
                          </Form.Item>
                        </Col>
                        <Col span={2}>
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() => remove(subField.name)}
                          />
                        </Col>
                      </Row>
                    ))
                  )}
                </Card>
                <Modal
                  title="批量添加枚举选项"
                  open={batchPasteModalOpen}
                  onOk={() => {
                    const newOptions = parsePastedContent(batchPasteText);
                    if (newOptions.length === 0) {
                      message.warning('未解析到有效选项');
                      return;
                    }
                    const existingOptions = fieldForm.getFieldValue('enumOptions') as EnumOption[] | undefined || [];
                    const existingValues = new Set(existingOptions.map((o) => o.value));
                    const duplicates: string[] = [];
                    const validOptions: EnumOption[] = [];
                    for (const opt of newOptions) {
                      if (existingValues.has(opt.value)) {
                        duplicates.push(opt.value);
                      } else {
                        existingValues.add(opt.value);
                        validOptions.push(opt);
                      }
                    }
                    if (validOptions.length === 0) {
                      message.warning('所有选项value都已存在，无法添加');
                      return;
                    }
                    for (const opt of validOptions) {
                      add(opt);
                    }
                    if (duplicates.length > 0) {
                      message.warning(`跳过 ${duplicates.length} 个重复value: ${duplicates.join(', ')}`);
                    }
                    message.success(`成功添加 ${validOptions.length} 个选项`);
                    setBatchPasteModalOpen(false);
                    setBatchPasteText('');
                  }}
                  onCancel={() => { setBatchPasteModalOpen(false); setBatchPasteText(''); }}
                  okText="确认添加"
                  cancelText="取消"
                  width={560}
                >
                  <div style={{ marginBottom: 12 }}>
                    <div style={{ marginBottom: 8, color: '#666' }}>格式说明：每行一个，或用英文逗号,分隔，支持以下格式：</div>
                    <div style={{ background: 'var(--servhub-fill)', padding: '8px 12px', borderRadius: 4, fontSize: 13, lineHeight: '20px', fontFamily: 'inherit' }}>
                      待处理<br />
                      处理中,process<br />
                      已解决,resolved,success
                    </div>
                    <div style={{ marginTop: 8, color: '#999', fontSize: 12 }}>格式：label[,value][,color]，value省略时会根据label自动生成拼音</div>
                  </div>
                  <Input.TextArea
                    value={batchPasteText}
                    onChange={(e) => setBatchPasteText(e.target.value)}
                    rows={10}
                    placeholder={'待处理\n处理中,process\n已解决,resolved,success'}
                  />
                </Modal>
                </>
              )}
            </Form.List>
          )}

          {watchedType === 'link' && (
            <Form.Item name="linkEntity" label="关联实体 (name)">
              <Input placeholder="如 Customer" />
            </Form.Item>
          )}

          <Divider />
          <Form.Item name="enableVisibilityRule" valuePropName="checked">
            <Checkbox>按条件显示该字段</Checkbox>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(previous, current) =>
              previous.enableVisibilityRule !==
              current.enableVisibilityRule
            }
          >
            {({ getFieldValue }) =>
              getFieldValue('enableVisibilityRule') ? (
                <>
                  <Form.Item name="visibilityMode" label="条件关系">
                    <Segmented
                      options={[
                        { label: '全部满足', value: 'all' },
                        { label: '任一满足', value: 'any' },
                      ]}
                    />
                  </Form.Item>
                  <Form.List name="visibilityConditions">
                    {(conditionFields, { add, remove }) => (
                      <div>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: 12,
                          }}
                        >
                          <Text strong>显示条件</Text>
                          <Button
                            type="link"
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() =>
                              add({
                                field: '',
                                operator: 'equals',
                                value: undefined,
                              })
                            }
                          >
                            添加条件
                          </Button>
                        </div>
                        {conditionFields.map((conditionField) => (
                          <Row
                            key={conditionField.key}
                            gutter={8}
                            align="top"
                          >
                            <Col span={8}>
                              <Form.Item
                                name={[conditionField.name, 'field']}
                                rules={[
                                  {
                                    required: true,
                                    message: '请选择字段',
                                  },
                                ]}
                              >
                                <ServhubSelect
                                  placeholder="条件字段"
                                  options={fields
                                    .filter(
                                      (field) =>
                                        field.id !== editingField?.id,
                                    )
                                    .map((field) => ({
                                      value: field.name,
                                      label: field.label,
                                    }))}
                                />
                              </Form.Item>
                            </Col>
                            <Col span={7}>
                              <Form.Item
                                name={[conditionField.name, 'operator']}
                                rules={[
                                  {
                                    required: true,
                                    message: '请选择关系',
                                  },
                                ]}
                              >
                                <ServhubSelect
                                  placeholder="关系"
                                  options={[
                                    { value: 'equals', label: '等于' },
                                    {
                                      value: 'notEquals',
                                      label: '不等于',
                                    },
                                    { value: 'includes', label: '包含' },
                                    {
                                      value: 'notIncludes',
                                      label: '不包含',
                                    },
                                    { value: 'isEmpty', label: '为空' },
                                    {
                                      value: 'isNotEmpty',
                                      label: '不为空',
                                    },
                                  ]}
                                />
                              </Form.Item>
                            </Col>
                            <Form.Item
                              noStyle
                              shouldUpdate={(previous, current) => {
                                const previousCondition =
                                  previous.visibilityConditions?.[
                                    conditionField.name
                                  ];
                                const currentCondition =
                                  current.visibilityConditions?.[
                                    conditionField.name
                                  ];
                                return (
                                  previousCondition?.field !==
                                    currentCondition?.field ||
                                  previousCondition?.operator !==
                                    currentCondition?.operator
                                );
                              }}
                            >
                              {({ getFieldValue: readValue }) => {
                                const operator = readValue([
                                  'visibilityConditions',
                                  conditionField.name,
                                  'operator',
                                ]);
                                if (
                                  operator === 'isEmpty' ||
                                  operator === 'isNotEmpty'
                                ) {
                                  return <Col span={7} />;
                                }
                                const sourceName = readValue([
                                  'visibilityConditions',
                                  conditionField.name,
                                  'field',
                                ]);
                                const sourceField = fields.find(
                                  (field) => field.name === sourceName,
                                );
                                const enumOptions =
                                  sourceField?.options?.enumOptions ?? [];
                                return (
                                  <Col span={7}>
                                    <Form.Item
                                      name={[
                                        conditionField.name,
                                        'value',
                                      ]}
                                      rules={[
                                        {
                                          required: true,
                                          message: '请设置值',
                                        },
                                      ]}
                                    >
                                      {enumOptions.length > 0 ? (
                                        <ServhubSelect
                                          placeholder="条件值"
                                          options={enumOptions.map(
                                            (option) => ({
                                              value: option.value,
                                              label: option.label,
                                            }),
                                          )}
                                        />
                                      ) : (
                                        <Input placeholder="条件值" />
                                      )}
                                    </Form.Item>
                                  </Col>
                                );
                              }}
                            </Form.Item>
                            <Col span={2}>
                              <Button
                                type="text"
                                danger
                                icon={<DeleteOutlined />}
                                onClick={() =>
                                  remove(conditionField.name)
                                }
                              />
                            </Col>
                          </Row>
                        ))}
                      </div>
                    )}
                  </Form.List>
                </>
              ) : null
            }
          </Form.Item>

          {(watchedFormType === 'enum' || watchedFormType === 'multiEnum') && (
            <>
              <Divider />
              <Form.Item
                name="enableOptionFilter"
                valuePropName="checked"
              >
                <Space size={4}>
                  <Checkbox>按条件筛选选项</Checkbox>
                  <HelpTip title="当控制字段的值等于某个值时，只显示指定的选项。" />
                </Space>
              </Form.Item>

              {watchedEnableOptionFilter && (
                <>
                  <Form.Item
                    name="optionFilterField"
                    label="控制字段"
                    rules={[
                      {
                        required: true,
                        message: '请选择控制字段',
                      },
                    ]}
                  >
                    <ServhubSelect
                      placeholder="选择控制字段"
                      options={fields
                        .filter(
                          (f) =>
                            f.id !== editingField?.id &&
                            (f.type === 'enum' || f.type === 'multiEnum'),
                        )
                        .map((f) => ({
                          value: f.name,
                          label: f.label,
                        }))}
                    />
                  </Form.Item>

                  {(() => {
                    const controlField = fields.find(
                      (f) => f.name === watchedOptionFilterField,
                    );
                    const controlOptions =
                      controlField?.options?.enumOptions ?? [];
                    const myOptions =
                      (watchedEnumOptions ?? []).filter(
                        (o) => o.value && o.label,
                      ) ?? [];

                    return (
                      <>
                        <Form.List name="optionFilterMappings">
                          {(
                            mapFields,
                            { add, remove },
                          ) => (
                            <div>
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  marginBottom: 12,
                                }}
                              >
                                <Text strong>选项映射</Text>
                                <Button
                                  type="link"
                                  size="small"
                                  icon={<PlusOutlined />}
                                  onClick={() =>
                                    add({
                                      whenValue: '',
                                      showOptions: [],
                                    })
                                  }
                                >
                                  添加映射
                                </Button>
                              </div>
                              {mapFields.map((mapField) => (
                                <Card
                                  key={mapField.key}
                                  size="small"
                                  style={{ marginBottom: 8 }}
                                  extra={
                                    <Button
                                      type="text"
                                      danger
                                      icon={<DeleteOutlined />}
                                      onClick={() => remove(mapField.name)}
                                    />
                                  }
                                >
                                  <Row gutter={8}>
                                    <Col span={10}>
                                      <Form.Item
                                        name={[mapField.name, 'whenValue']}
                                        label="当控制字段值为"
                                        rules={[
                                          {
                                            required: true,
                                            message: '请选择值',
                                          },
                                        ]}
                                      >
                                        <ServhubSelect
                                          placeholder="选择值"
                                          allowClear
                                          options={controlOptions.map(
                                            (o) => ({
                                              value: o.value,
                                              label: o.label,
                                            }),
                                          )}
                                        />
                                      </Form.Item>
                                    </Col>
                                    <Col span={14}>
                                      <Form.Item
                                        name={[mapField.name, 'showOptions']}
                                        label="显示选项"
                                        rules={[
                                          {
                                            required: true,
                                            message: '请选择要显示的选项',
                                          },
                                        ]}
                                      >
                                        <ServhubSelect
                                          mode="multiple"
                                          placeholder="选择要显示的选项"
                                          allowClear
                                          options={myOptions.map((o) => ({
                                            value: o.value,
                                            label: o.label,
                                          }))}
                                        />
                                      </Form.Item>
                                    </Col>
                                  </Row>
                                </Card>
                              ))}
                            </div>
                          )}
                        </Form.List>
                        <Form.Item
                          name="optionFilterFallback"
                          label="无匹配时"
                          style={{ marginTop: 8 }}
                        >
                          <Segmented
                            options={[
                              {
                                label: '显示全部',
                                value: 'showAll',
                              },
                              {
                                label: '不显示任何选项',
                                value: 'showNone',
                              },
                            ]}
                          />
                        </Form.Item>
                      </>
                    );
                  })()}
                </>
              )}
            </>
          )}
        </Form>
      </Drawer>

      <Modal
        title={`新建${LAYOUT_TYPE_OPTIONS.find((o) => o.value === layoutType)?.label ?? '布局'}`}
        open={layoutModalOpen}
        onCancel={() => setLayoutModalOpen(false)}
        confirmLoading={layoutSaving}
        onOk={handleSaveLayout}
        okText="创建"
        cancelText="取消"
      >
        <Form form={layoutForm} layout="vertical">
          <Form.Item
            name="name"
            label="布局名称"
            rules={[{ required: true, message: '请输入布局名称' }]}
          >
            <Input placeholder="如 默认详情布局" />
          </Form.Item>
          {layoutType !== 'list' && (
            <Form.Item
              name="columns"
              label="面板列数"
              rules={[{ required: true, message: '请选择列数' }]}
            >
              <ServhubSelect
                options={[
                  { value: 1, label: '1 列' },
                  { value: 2, label: '2 列' },
                  { value: 3, label: '3 列' },
                ]}
              />
            </Form.Item>
          )}
          {layoutType === 'list' && (
            <Space size={4} style={{ marginTop: 8 }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>列表布局创建后，可通过编辑按钮配置列表字段</Typography.Text>
              <HelpTip title="列表布局创建后，可通过编辑按钮配置列表字段。" />
            </Space>
          )}
        </Form>
      </Modal>

      <Modal
        title={`配置列表字段${editingListLayout ? ` · ${editingListLayout.name}` : ''}`}
        width={860}
        open={listLayoutModalOpen}
        onCancel={() => setListLayoutModalOpen(false)}
        onOk={handleSaveListLayout}
        confirmLoading={layoutSaving}
        okText="保存配置"
        cancelText="取消"
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <ServhubSelect
            value={listFieldToAdd}
            onChange={(fieldName) => {
              setListFieldToAdd(fieldName);
              addListColumn(fieldName);
            }}
            placeholder="添加列表字段"
            style={{ width: 260 }}
            options={[
              { value: 'name', label: '名称' },
              { value: 'assignedTeam', label: '负责团队' },
              { value: 'assignedTo', label: '指派人员' },
              { value: 'createdAt', label: '创建时间' },
              { value: 'updatedAt', label: '更新时间' },
              ...fields.map((field) => ({
                value: field.name,
                label: field.label,
              })),
            ].filter(
              (option) =>
                !listColumns.some(
                  (column) => column.field === option.value,
                ),
            )}
          />
          <Text type="secondary">列顺序即列表中的显示顺序</Text>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {listColumns.length === 0 && (
            <Empty description="暂无列，请从上方添加" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          )}
          {listColumns.map((column, index) => {
            const canSort = ['name', 'createdAt', 'updatedAt'].includes(column.field);
            return (
              <div
                key={column.field}
                draggable
                onDragStart={() => setDraggedListIndex(index)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => dropListColumn(index)}
                onDragEnd={() => setDraggedListIndex(null)}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '28px minmax(130px, 1fr) minmax(160px, 1.4fr) 100px 70px 80px 40px',
                  gap: 8,
                  alignItems: 'center',
                  padding: '8px 10px',
                  border: '1px solid #f0f0f0',
                  borderRadius: 6,
                  background: draggedListIndex === index ? '#e6f4ff' : '#fff',
                }}
              >
                <Tooltip title="拖动调整顺序">
                  <DragOutlined style={{ color: '#8c8c8c', cursor: 'grab' }} />
                </Tooltip>
                <Text>{getListFieldLabel(column.field)}</Text>
                <Input
                  value={column.label}
                  placeholder={getListFieldLabel(column.field)}
                  onChange={(event) => updateListColumn(index, { label: event.target.value })}
                />
                <InputNumber
                  value={column.width}
                  min={80}
                  max={480}
                  onChange={(nextValue) => updateListColumn(index, { width: nextValue ?? 140 })}
                  style={{ width: '100%' }}
                />
                <Tooltip title={canSort ? undefined : '当前仅系统字段支持数据库排序'}>
                  <Checkbox
                    checked={canSort && !!column.isSortable}
                    disabled={!canSort}
                    onChange={(event) => updateListColumn(index, { isSortable: event.target.checked })}
                  />
                </Tooltip>
                <Checkbox
                  checked={!!column.isLink}
                  onChange={(event) => updateListColumn(index, { isLink: event.target.checked })}
                >
                  链接
                </Checkbox>
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={() => setListColumns((current) => current.filter((_item, itemIndex) => itemIndex !== index))}
                />
              </div>
            );
          })}
        </div>
      </Modal>

      <Modal
        title={`配置布局字段${
          editingDetailLayout ? ` · ${editingDetailLayout.name}` : ''
        }`}
        width={860}
        open={detailLayoutModalOpen}
        onCancel={() => setDetailLayoutModalOpen(false)}
        onOk={handleSaveDetailLayout}
        confirmLoading={layoutSaving}
        okText="保存配置"
        cancelText="取消"
      >
        {detailPanels.length === 0 && (
          <Empty description="暂无面板，请先添加面板" style={{ marginBottom: 16 }}>
            <Button type="primary" icon={<PlusOutlined />} onClick={addDetailPanel}>
              添加面板
            </Button>
          </Empty>
        )}

        {detailPanels.map((panel, panelIndex) => (
          <div
            key={panelIndex}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              if (draggedDetailField) {
                event.stopPropagation();
                dropDetailField(panelIndex);
              } else {
                dropDetailPanel(panelIndex);
              }
            }}
            onDragEnd={() => setDraggedPanelIndex(null)}
            style={{
              marginBottom: 16,
              borderRadius: 6,
              outline: draggedPanelIndex === panelIndex ? '2px solid #91caff' : undefined,
            }}
          >
          <Card
            size="small"
            title={
              <Row gutter={8} align="middle" style={{ flexWrap: 'nowrap' }}>
                <Col flex="none">
                  <Tooltip title="拖动调整面板顺序">
                    <span
                      draggable
                      onDragStart={(event) => {
                        event.stopPropagation();
                        setDraggedPanelIndex(panelIndex);
                      }}
                      onDragEnd={() => setDraggedPanelIndex(null)}
                      style={{ cursor: 'grab', color: '#8c8c8c', display: 'inline-flex' }}
                    >
                      <DragOutlined />
                    </span>
                  </Tooltip>
                </Col>
                <Col flex="auto">
                  <Input
                    value={panel.label}
                    placeholder={`面板 ${panelIndex + 1}`}
                    onChange={(e) =>
                      updateDetailPanel(panelIndex, { label: e.target.value })
                    }
                    style={{ width: 200 }}
                  />
                </Col>
                <Col>
                  <Text type="secondary" style={{ fontSize: 12 }}>列数:</Text>
                  <ServhubSelect
                    value={panel.columns}
                    size="small"
                    style={{ width: 70, marginLeft: 4 }}
                    options={[
                      { value: 1, label: '1列' },
                      { value: 2, label: '2列' },
                      { value: 3, label: '3列' },
                    ]}
                    onChange={(v) => updateDetailPanel(panelIndex, { columns: v })}
                  />
                </Col>
              </Row>
            }
            extra={
              <Popconfirm
                title="删除面板"
                description="确定要删除此面板吗？面板内的字段配置将丢失。"
                onConfirm={() => removeDetailPanel(panelIndex)}
                okText="删除"
                okType="danger"
                cancelText="取消"
              >
                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
              </Popconfirm>
            }
          >
            <div style={{ marginBottom: 8 }}>
              <ServhubSelect
                value={detailFieldToAdd}
                onChange={(fieldName) => {
                  if (fieldName) addDetailField(fieldName, panelIndex);
                }}
                placeholder="选择字段添加到面板"
                style={{ width: 240 }}
                allowClear
                options={[
                  { value: 'name', label: '名称' },
                  { value: 'assignedTeam', label: '负责团队' },
                  { value: 'assignedTo', label: '指派人员' },
                  { value: 'createdAt', label: '创建时间' },
                  { value: 'updatedAt', label: '更新时间' },
                  ...(entity?.name === 'Ticket' && editingDetailLayout?.type === 'detail'
                    ? [
                        {
                          value: TICKET_DETAIL_BLOCKS.attachments,
                          label: TICKET_DETAIL_BLOCK_LABELS[TICKET_DETAIL_BLOCKS.attachments],
                        },
                        {
                          value: TICKET_DETAIL_BLOCKS.activityFeed,
                          label: TICKET_DETAIL_BLOCK_LABELS[TICKET_DETAIL_BLOCKS.activityFeed],
                        },
                      ]
                    : []),
                  ...fields
                    .filter((field) => entity?.name !== 'Ticket' || field.name !== 'resolution')
                    .map((field) => ({
                      value: field.name,
                      label: field.label,
                    })),
                ].filter(
                  (option) =>
                    !panel.rows.some(
                      (row) => row.cells.some((cell) => cell.field === option.value),
                    ) &&
                    (!isTicketDetailBlock(option.value) ||
                      !detailPanels.some((detailPanel) =>
                        detailPanel.rows.some((row) =>
                          row.cells.some((cell) => cell.field === option.value),
                        ),
                      )),
                )}
              />
            </div>
            {panel.rows.length === 0 ? (
              <Empty description="暂无字段，可从上方添加或从其他面板拖入" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {panel.rows.flatMap((row, rowIndex) =>
                  row.cells.map((cell, cellIndex) => {
                    const fieldLabel =
                      ({
                        name: '名称',
                        assignedTeam: '负责团队',
                        assignedTo: '指派人员',
                        createdAt: '创建时间',
                        updatedAt: '更新时间',
                        ...TICKET_DETAIL_BLOCK_LABELS,
                      } as Record<string, string>)[cell.field] ||
                      fields.find((f) => f.name === cell.field)?.label ||
                      cell.field;
                    return (
                      <div
                      key={`${panelIndex}-${rowIndex}-${cellIndex}-${cell.field}`}
                      draggable
                      onDragStart={(event) => {
                        event.stopPropagation();
                        setDraggedDetailField({ panelIndex, rowIndex, cellIndex });
                      }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.stopPropagation();
                        dropDetailField(panelIndex, rowIndex);
                      }}
                      onDragEnd={() => setDraggedDetailField(null)}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '28px minmax(120px, 1fr) minmax(140px, 1.3fr) 70px 50px 50px 40px',
                        gap: 8,
                        alignItems: 'center',
                        padding: '8px 10px',
                        border: '1px solid #f0f0f0',
                        borderRadius: 6,
                        background:
                          draggedDetailField?.panelIndex === panelIndex &&
                          draggedDetailField.rowIndex === rowIndex &&
                          draggedDetailField.cellIndex === cellIndex
                            ? '#e6f4ff'
                            : '#fff',
                      }}
                    >
                      <Tooltip title="拖动调整顺序或移到其他面板">
                        <DragOutlined style={{ color: '#8c8c8c', cursor: 'grab' }} />
                      </Tooltip>
                      <Text>{fieldLabel}</Text>
                      <Input
                        value={cell.labelOverride}
                        placeholder={fieldLabel}
                        onChange={(event) =>
                          updateDetailField(panelIndex, rowIndex, cellIndex, {
                            labelOverride: event.target.value,
                          })
                        }
                      />
                      <ServhubSelect
                        value={cell.colspan ?? 1}
                        size="small"
                        options={[1, 2, 3].map((value) => ({ value, label: `${value}列` }))}
                        onChange={(value) => updateDetailField(panelIndex, rowIndex, cellIndex, { colspan: value })}
                      />
                      <Checkbox
                        checked={!!cell.isReadOnly}
                        onChange={(event) =>
                          updateDetailField(panelIndex, rowIndex, cellIndex, { isReadOnly: event.target.checked })
                        }
                      />
                      <Checkbox
                        checked={!!cell.isHidden}
                        onChange={(event) =>
                          updateDetailField(panelIndex, rowIndex, cellIndex, { isHidden: event.target.checked })
                        }
                      />
                      <Button
                        type="text"
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() => removeDetailField(panelIndex, rowIndex, cellIndex)}
                      />
                    </div>
                    );
                  }),
                )}
              </div>
            )}
          </Card>
          </div>
        ))}

        {detailPanels.length > 0 && (
          <Button
            type="dashed"
            block
            icon={<PlusOutlined />}
            onClick={addDetailPanel}
          >
            添加面板
          </Button>
        )}

        <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px dashed #f0f0f0' }}>
          <div style={{ marginBottom: 12 }}>
            <Text strong style={{ fontSize: 14 }}>侧边栏设置</Text>
            <Text type="secondary" style={{ marginLeft: 8 }}>配置编辑/详情页右侧侧边栏显示的内容</Text>
          </div>
          <Row gutter={[16, 12]}>
            <Col span={8}>
              <Form.Item label="启用侧边栏" style={{ marginBottom: 0 }}>
                <Checkbox
                  checked={sidebarConfig.enabled}
                  onChange={(e) => setSidebarConfig((c) => ({ ...c, enabled: e.target.checked }))}
                >
                  显示侧边栏
                </Checkbox>
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="侧边栏宽度" style={{ marginBottom: 0 }}>
                <ServhubSelect
                  value={sidebarConfig.width}
                  size="small"
                  disabled={!sidebarConfig.enabled}
                  style={{ width: '100%' }}
                  options={[
                    { value: 6, label: '窄 (6/24)' },
                    { value: 8, label: '标准 (8/24)' },
                    { value: 10, label: '宽 (10/24)' },
                  ]}
                  onChange={(v) => setSidebarConfig((c) => ({ ...c, width: v }))}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="显示系统字段" style={{ marginBottom: 0 }}>
                <Checkbox
                  checked={sidebarConfig.showSystemFields}
                  disabled={!sidebarConfig.enabled}
                  onChange={(e) => setSidebarConfig((c) => ({ ...c, showSystemFields: e.target.checked }))}
                >
                  分配/系统信息
                </Checkbox>
              </Form.Item>
            </Col>
          </Row>
          {sidebarConfig.enabled && (
            <div style={{ marginTop: 12 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                选择要在侧边栏中显示的面板（可选）：
              </Text>
              <ServhubSelect
                mode="multiple"
                value={sidebarConfig.panelLabels}
                onChange={(labels) => setSidebarConfig((c) => ({ ...c, panelLabels: labels }))}
                placeholder="选择面板"
                style={{ width: '100%', marginTop: 8 }}
                options={detailPanels.map((p, i) => ({
                  value: p.label || `面板 ${i + 1}`,
                  label: p.label || `面板 ${i + 1}`,
                }))}
              />
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
