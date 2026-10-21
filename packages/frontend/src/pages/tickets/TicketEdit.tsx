import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button,
  Card,
  Checkbox,
  Col,
  Divider,
  Empty,
  Form,
  Modal,
  Result,
  Row,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message, } from 'antd';
import {
  ArrowLeftOutlined,
  CloseOutlined,
  SaveOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { DynamicField } from '../../components/DynamicField';
import { getServhubPopupContainer } from '../../utils/popupContainer';
import { LayoutFormRenderer, getDefaultLayout, getLayoutPanels } from '../../components/LayoutFormRenderer';
import AttachmentPanel, {
  type AttachmentPanelHandle,
} from '../../components/AttachmentPanel';
import OcrRecognitionPanel, {
  type FieldPatch,
  EXPRESS_OPTIONS,
  PLATFORM_OPTIONS,
} from '../../components/OcrRecognitionPanel';
import {
  attachmentsApi,
  entitiesApi,
  recordsApi,
  ticketsApi,
  type DynamicRecord,
  type EntityDef,
  type FieldDef,
  type OcrFieldMappingConfig,
  type Team,
} from '../../api';
import { useAuthStore } from '../../stores/auth';
import { fullName } from '../../utils';
import { isFieldVisible } from '../../utils/fieldVisibility';
import ServhubSelect from '../../components/ServhubSelect';

interface Assignee {
  id: string;
  username: string;
  firstName?: string | null;
  lastName?: string | null;
}

function getTeamMembers(teams: Team[], teamId?: string): Assignee[] {
  if (!teamId) return [];
  const team = teams.find((item) => item.id === teamId);
  return (team?.members ?? [])
    .map((membership) => membership.user)
    .filter(Boolean) as Assignee[];
}

const { Text, Title } = Typography;

type OcrResultKey = keyof FieldPatch;

const OCR_RESULT_KEYS: OcrResultKey[] = [
  'orderNumber',
  'trackingNumber',
  'expressCompany',
  'sku',
  'platform',
  'rawText',
];

const OCR_RESULT_LABELS: Record<OcrResultKey, string> = {
  orderNumber: '订单号',
  trackingNumber: '运单号',
  expressCompany: '快递公司',
  sku: '商品 SKU',
  platform: '订单平台',
  rawText: '原始识别文本',
};

const DEFAULT_OCR_FIELD_MAPPING: OcrFieldMappingConfig = {
  orderNumber: 'orderNumber',
  trackingNumber: 'trackingNumber',
  expressCompany: 'expressCompany',
  sku: 'sku',
  platform: 'platform',
  rawText: null,
};

export default function TicketEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [form] = Form.useForm();
  const selectedTeamId = Form.useWatch('assignedTeamId', form);
  const watchedValues =
    (Form.useWatch([], form) as Record<string, unknown> | undefined) ?? {};
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canAssign = hasPermission('Ticket', 'assign');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [allEntities, setAllEntities] = useState<EntityDef[]>([]);
  const [users, setUsers] = useState<Assignee[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembers, setTeamMembers] = useState<Assignee[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const attachmentPanelRef = useRef<AttachmentPanelHandle>(null);
  const handlePastedFiles = useCallback((files: File[]) => {
    void attachmentPanelRef.current?.addFiles(files);
  }, []);
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [syncEntityNames, setSyncEntityNames] = useState<string[]>([]);
  const [syncFieldSelections, setSyncFieldSelections] = useState<
    Record<string, string[]>
  >({});
  const [linkOptionsByEntity, setLinkOptionsByEntity] = useState<
    Record<string, Array<{ label: string; value: string }>>
  >({});
  const [existingSyncedEntities, setExistingSyncedEntities] = useState<
    { entityName: string; entityLabel: string; count: number }[]
  >([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ent, assignmentOptions, entitiesRes] = await Promise.all([
        entitiesApi.getByName('Ticket'),
        canAssign
          ? recordsApi.assignmentOptions('Ticket')
          : Promise.resolve(null),
        entitiesApi.accessible({ pageSize: 200 }),
      ]);
      setEntity(ent);
      setAllEntities(entitiesRes.items);
      setUsers(assignmentOptions?.users ?? []);
      setTeams(assignmentOptions?.teams ?? []);
      if (id) {
        const [rec, synced] = await Promise.all([
          recordsApi.get('Ticket', id),
          recordsApi.syncedRecords('Ticket', id).catch(() => []),
        ]);
        form.setFieldsValue({
          ...rec.data,
          assignedTeamId: rec.assignedTeamId ?? undefined,
          assignedToId: rec.assignedToId ?? undefined,
        });
        setExistingSyncedEntities(synced);
        setTeamMembers(
          getTeamMembers(assignmentOptions?.teams ?? [], rec.assignedTeamId ?? undefined),
        );
      } else {
        const defaults = ent.fields.reduce<Record<string, unknown>>(
          (result, field) => {
            if (field.defaultValue !== undefined && field.defaultValue !== null) {
              result[field.name] = field.defaultValue;
            }
            return result;
          },
          {},
        );
        form.setFieldsValue(defaults);
      }
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  }, [id, form, canAssign]);

  useEffect(() => {
    load();
  }, [load]);

  const availableSyncEntities = useMemo(
    () =>
      allEntities.filter(
        (item) =>
          item.isActive &&
          item.name !== 'Ticket' &&
          hasPermission(item.name, 'create'),
      ),
    [allEntities, hasPermission],
  );
  const selectedSyncEntities = useMemo(
    () =>
      syncEntityNames
        .map((name) => availableSyncEntities.find((item) => item.name === name))
        .filter(Boolean) as EntityDef[],
    [availableSyncEntities, syncEntityNames],
  );
  const sourceFieldMap = useMemo(
    () =>
      new Map<string, FieldDef>(
        (entity?.fields ?? []).map((field) => [field.name, field]),
      ),
    [entity],
  );

  const ocrFieldMapping = useMemo<
    Record<OcrResultKey, string | undefined>
  >(() => {
    const configured = entity?.options?.ocrFieldMapping;
    const mapping = configured ?? DEFAULT_OCR_FIELD_MAPPING;
    return OCR_RESULT_KEYS.reduce(
      (result, key) => {
        const target = mapping?.[key];
        result[key] =
          typeof target === 'string' && target.trim()
            ? target.trim()
            : undefined;
        return result;
      },
      {} as Record<OcrResultKey, string | undefined>,
    );
  }, [entity]);

  const handleApplyOcr = useCallback(
    (patch: FieldPatch): boolean => {
      const mappedPatch: Record<string, string> = {};
      const skipped: string[] = [];

      for (const key of OCR_RESULT_KEYS) {
        const value = patch[key];
        if (value === undefined || value === '') continue;

        const targetName = ocrFieldMapping[key];
        if (!targetName) continue;

        const targetField = entity?.fields.find(
          (field) => field.name === targetName,
        );
        if (!targetField) {
          skipped.push(`${OCR_RESULT_LABELS[key]}（目标字段不存在）`);
          continue;
        }

        const sourceOptions =
          key === 'expressCompany'
            ? EXPRESS_OPTIONS
            : key === 'platform'
              ? PLATFORM_OPTIONS
              : [];
        const sourceLabel = sourceOptions.find(
          (option) => option.value === value,
        )?.label;

        if (targetField.type === 'enum') {
          const enumOptions = targetField.options?.enumOptions ?? [];
          const matched = enumOptions.find(
            (option) =>
              option.value === value ||
              option.label === value ||
              (!!sourceLabel &&
                (option.value === sourceLabel || option.label === sourceLabel)),
          );
          if (!matched) {
            skipped.push(`${OCR_RESULT_LABELS[key]}（枚举选项不匹配）`);
            continue;
          }
          mappedPatch[targetName] = matched.value;
          continue;
        }

        mappedPatch[targetName] = sourceLabel || value;
      }

      if (Object.keys(mappedPatch).length === 0) {
        message.warning('OCR识别结果未配置可用的目标字段映射');
        return false;
      }

      form.setFieldsValue(mappedPatch);
      if (skipped.length > 0) {
        message.warning(`部分识别结果未回填：${skipped.join('、')}`);
      }
      return true;
    },
    [entity, form, ocrFieldMapping],
  );

  const getOcrCurrentValue = useCallback(
    (key: OcrResultKey): string | undefined => {
      const targetName = ocrFieldMapping[key];
      if (!targetName) return undefined;
      const value = watchedValues[targetName];
      if (value === undefined || value === null) return undefined;
      return typeof value === 'string' ? value : String(value);
    },
    [ocrFieldMapping, watchedValues],
  );

  useEffect(() => {
    let cancelled = false;
    const linkEntityNames = new Set<string>();
    for (const field of [
      ...(entity?.fields ?? []),
      ...selectedSyncEntities.flatMap((item) => item.fields ?? []),
    ]) {
      if (field.type === 'link' && field.options?.linkEntity) {
        linkEntityNames.add(field.options.linkEntity);
      }
    }
    Promise.all(
      Array.from(linkEntityNames).map(async (linkEntityName) => {
        try {
          const response = await recordsApi.list(linkEntityName, {
            page: 1,
            pageSize: 100,
          });
          return [
            linkEntityName,
            response.items.map((record) => ({
              value: record.id,
              label: record.name || '(未命名)',
            })),
          ] as const;
        } catch {
          return [linkEntityName, []] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) {
        setLinkOptionsByEntity(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [entity, selectedSyncEntities]);

  const isSelectableSyncField = (field: FieldDef) =>
    field.type !== 'autoNumber' && field.type !== 'formula';

  const handleSyncEntitiesChange = (entityNames: string[]) => {
    setSyncEntityNames(entityNames);
    setSyncFieldSelections((current) => {
      const next: Record<string, string[]> = {};
      for (const entityName of entityNames) {
        const target = availableSyncEntities.find(
          (item) => item.name === entityName,
        );
        next[entityName] =
          current[entityName] ??
          (target?.fields ?? [])
            .filter(
              (field) => field.isRequired && isSelectableSyncField(field),
            )
            .map((field) => field.name);
      }
      return next;
    });
  };

  const handleSyncFieldChange = (
    entityName: string,
    fieldName: string,
    checked: boolean,
  ) => {
    setSyncFieldSelections((current) => {
      const selected = new Set(current[entityName] ?? []);
      if (checked) selected.add(fieldName);
      else selected.delete(fieldName);
      return { ...current, [entityName]: Array.from(selected) };
    });
    if (!checked) {
      form.setFieldValue(['syncData', entityName, fieldName], undefined);
    }
  };

  const handleSave = async () => {
    let values: Record<string, unknown>;
    try {
      values = (await form.validateFields()) as Record<string, unknown>;
    } catch {
      // 校验错误由 Form 内联展示
      return;
    }
    setSaving(true);
    try {
      const {
        assignedTeamId,
        assignedToId,
        syncData,
        ...fieldValues
      } = values as {
        assignedTeamId?: string;
        assignedToId?: string;
        syncData?: Record<string, Record<string, unknown>>;
      } & Record<string, unknown>;
      const syncTargets = syncEnabled
        ? selectedSyncEntities.map((targetEntity) => {
            const selectedFields = new Set(
              syncFieldSelections[targetEntity.name] ?? [],
            );
            const data = Object.fromEntries(
              (targetEntity.fields ?? [])
                .filter((field) => selectedFields.has(field.name))
                .map((field) => {
                  let value: unknown;
                  if (sourceFieldMap.has(field.name)) {
                    value = fieldValues[field.name];
                    // 源字段是enum/multiEnum时，将value映射为label
                    const sourceField = sourceFieldMap.get(field.name);
                    if (
                      sourceField &&
                      (sourceField.type === 'enum' ||
                        sourceField.type === 'multiEnum') &&
                      sourceField.options?.enumOptions
                    ) {
                      const mapToLabel = (v: string) =>
                        sourceField.options!.enumOptions!.find(
                          (o) => o.value === v,
                        )?.label ?? v;
                      value = Array.isArray(value)
                        ? value.map(mapToLabel)
                        : mapToLabel(String(value));
                    }
                    // 目标字段也是enum时，尝试用label匹配目标的enumOptions获取对应value
                    if (
                      field.type === 'enum' &&
                      field.options?.enumOptions &&
                      value != null
                    ) {
                      const mapToValue = (v: string) =>
                        field.options!.enumOptions!.find(
                          (o) => o.label === v || o.value === v,
                        )?.value ?? v;
                      value = Array.isArray(value)
                        ? value.map(mapToValue)
                        : mapToValue(String(value));
                    }
                  } else {
                    value = syncData?.[targetEntity.name]?.[field.name];
                  }
                  return [field.name, value];
                }),
            );
            return { entityName: targetEntity.name, data };
          })
        : [];
      const payload: Record<string, unknown> = {
        data: fieldValues,
        ...(canAssign
          ? {
              assignedTeamId: assignedTeamId ?? null,
              assignedToId: assignedToId ?? null,
            }
          : {}),
        syncTargets,
      };
      const saved: DynamicRecord = id
        ? await recordsApi.update('Ticket', id, payload)
        : await recordsApi.create('Ticket', payload);
      let attachmentFailed = false;
      if (!isEdit && pendingFiles.length > 0) {
        try {
          await attachmentsApi.uploadMultiple(pendingFiles, 'Ticket', saved.id);
        } catch {
          attachmentFailed = true;
        }
      }
      const syncCount = saved.syncedRecords?.length ?? 0;
      if (attachmentFailed) {
        message.warning('工单已创建，但部分附件上传失败，可在详情页重新上传');
      } else {
        message.success(
          syncCount > 0
            ? `${isEdit ? '更新' : '创建'}成功，已同步创建 ${syncCount} 条记录`
            : isEdit
              ? '更新成功'
              : '创建成功',
        );
      }
      navigate(`/tickets/${saved.id}`);
    } catch (e) {
      const err = e as { message?: string; fieldErrors?: Array<{ field?: string; message: string }> };
      // 回填字段级错误到 AntD Form
      if (Array.isArray(err.fieldErrors) && err.fieldErrors.length > 0) {
        try {
          form.setFields(
            err.fieldErrors
              .filter((fe) => !!fe.field)
              .map((fe) => ({
                name: fe.field!,
                errors: [fe.message],
              })),
          );
        } catch {
          // ignore
        }
      }
      // message.error 由 client.ts 统一弹出，此处避免重复提示
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    navigate(-1);
  };

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '80px 0' }}>
        <Spin size="large" tip={isEdit ? '加载工单...' : '加载表单...'}><span /></Spin>
      </div>
    );
  }

  if (error) {
    return (
      <Result
        status="error"
        title="加载失败"
        subTitle={error}
        extra={
          <Button type="primary" onClick={load}>
            重试
          </Button>
        }
      />
    );
  }

  const fields: FieldDef[] = [...(entity?.fields ?? [])]
    .filter((f) => f.name !== 'name' && f.name !== 'resolution')
    .sort((a, b) => a.order - b.order);

  // Check for default edit layout
  const editLayout = entity ? getDefaultLayout(entity.layouts, 'edit') : undefined;
  const editPanels = getLayoutPanels(editLayout)
    .map((panel) => ({
      ...panel,
      rows: panel.rows
        .map((row) => ({
          ...row,
          cells: row.cells.filter((cell) => cell.field !== 'resolution'),
        }))
        .filter((row) => row.cells.length > 0),
    }))
    .filter((panel) => panel.rows.length > 0);
  const hasLayout = editPanels.length > 0;
  
  // 侧边栏配置
  const sidebar = (editLayout as any)?.sidebar;
  const showSidebar = sidebar?.enabled ?? true;
  const sidebarWidth = sidebar?.width ?? 8;
  const showSystemFields = sidebar?.showSystemFields ?? true;
  const basicFieldNames = new Set(['subject', 'status', 'priority', 'type']);
  const contentFieldNames = new Set(['description']);
  const basicFields = fields.filter((field) => basicFieldNames.has(field.name));
  const contentFields = fields.filter((field) =>
    contentFieldNames.has(field.name),
  );
  const additionalFields = fields.filter(
    (field) =>
      !basicFieldNames.has(field.name) &&
      !contentFieldNames.has(field.name),
  );

  const renderField = (field: FieldDef, singleColumn = false) => {
    const fullWidth =
      field.name === 'subject' ||
      field.type === 'text' ||
      field.type === 'json';
    return (
      <Form.Item noStyle shouldUpdate key={field.id}>
        {({ getFieldsValue }) => {
          const currentValues = getFieldsValue(true) as Record<string, unknown>;
          return isFieldVisible(field, currentValues) ? (
            <Col
              xs={24}
              md={singleColumn || fullWidth ? 24 : 12}
            >
              <Form.Item
                name={field.name}
                label={field.label}
                preserve={false}
                rules={
                  field.isRequired && field.type !== 'bool'
                    ? [
                        {
                          required: true,
                          message: `请填写${field.label}`,
                        },
                      ]
                    : []
                }
                tooltip={field.description ?? undefined}
              >
                <DynamicField
                  field={field}
                  formValues={currentValues}
                  onPasteFiles={handlePastedFiles}
                  linkOptions={
                    field.options?.linkEntity
                      ? linkOptionsByEntity[field.options.linkEntity]
                      : undefined
                  }
                />
              </Form.Item>
            </Col>
          ) : null;
        }}
      </Form.Item>
    );
  };

  return (
    <div style={{ maxWidth: 1280, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Tooltip title="返回工单列表">
          <Button
            aria-label="返回工单列表"
            icon={<ArrowLeftOutlined />}
            onClick={handleCancel}
          />
        </Tooltip>
        <div>
          <Title level={3} style={{ margin: 0, fontSize: 24 }}>
            {isEdit ? '编辑工单' : '创建工单'}
          </Title>
          <Text type="secondary">
            {isEdit ? '更新问题信息与处理进度' : '记录问题信息并安排后续处理'}
          </Text>
        </div>
      </div>

      <Form form={form} layout="vertical" onFinish={handleSave}>
        <div style={{ marginBottom: 16 }}>
          <OcrRecognitionPanel
            onApply={handleApplyOcr}
            currentValues={{
              orderNumber: getOcrCurrentValue('orderNumber'),
              trackingNumber: getOcrCurrentValue('trackingNumber'),
              expressCompany: getOcrCurrentValue('expressCompany'),
              sku: getOcrCurrentValue('sku'),
              platform: getOcrCurrentValue('platform'),
            }}
          />
        </div>
        <Row gutter={[16, 16]} align="top">
          <Col xs={24} md={showSidebar ? 24 - sidebarWidth : 24}>
            {hasLayout ? (
              <LayoutFormRenderer
                panels={editPanels}
                fields={fields}
                linkOptionsByEntity={linkOptionsByEntity}
                onPasteFiles={handlePastedFiles}
              />
            ) : (
              <Card styles={{ body: { padding: '22px 24px 6px' } }}>
                {basicFields.length > 0 && (
                  <>
                    <div style={{ marginBottom: 16 }}>
                      <Text strong style={{ fontSize: 16 }}>
                        基本信息
                      </Text>
                      <br />
                      <Text type="secondary">
                        工单主题、状态与处理优先级
                      </Text>
                    </div>
                    <Row gutter={[24, 0]}>
                      {basicFields.map((field) => renderField(field))}
                    </Row>
                  </>
                )}

                {contentFields.length > 0 && (
                  <>
                    <Divider style={{ margin: '4px 0 20px' }} />
                    <div style={{ marginBottom: 16 }}>
                      <Text strong style={{ fontSize: 16 }}>
                        问题与处理
                      </Text>
                      <br />
                      <Text type="secondary">
                        问题描述与处理所需信息
                      </Text>
                    </div>
                    <Row gutter={[24, 0]}>
                      {contentFields.map((field) =>
                        renderField(field, true),
                      )}
                    </Row>
                  </>
                )}
              </Card>
            )}
            {(!showSidebar || !showSystemFields) && (
              <Card
                title="分配与关联"
                size="small"
                style={{ marginTop: 16 }}
                styles={{ body: { padding: '18px 18px 2px' } }}
              >
                <Row gutter={[16, 0]}>
                  <Col xs={24} md={12}>
                    {canAssign && <Form.Item
                      name="assignedTeamId"
                      label="负责团队"
                      rules={[{ required: true, message: '请选择负责团队' }]}
                    >
                      <ServhubSelect
                        showSearch
                        optionFilterProp="label"
                        placeholder="选择负责团队"
                        getPopupContainer={getServhubPopupContainer}
                        dropdownClassName="servhub-dropdown"
                        virtual={false}
                        options={teams.map((team) => ({
                          value: team.id,
                          label: team.name,
                        }))}
                        onChange={(teamId) => {
                          form.setFieldValue('assignedToId', undefined);
                          setTeamMembers(getTeamMembers(teams, teamId));
                        }}
                      />
                    </Form.Item>}
                  </Col>
                  <Col xs={24} md={12}>
                    {canAssign && <Form.Item name="assignedToId" label="指派人员（可选）">
                      <ServhubSelect
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        placeholder={selectedTeamId ? '选择团队成员' : '请先选择负责团队'}
                        disabled={!selectedTeamId}
                        getPopupContainer={getServhubPopupContainer}
                        dropdownClassName="servhub-dropdown"
                        virtual={false}
                        options={(selectedTeamId ? teamMembers : users).map((u) => ({
                          value: u.id,
                          label: fullName(u),
                        }))}
                      />
                    </Form.Item>}
                  </Col>
                </Row>
                {!hasLayout && !showSidebar && additionalFields.length > 0 && (
                  <>
                    <Divider style={{ margin: '4px 0 18px' }} />
                    <Row gutter={[16, 0]}>
                      {additionalFields.map((field) => renderField(field))}
                    </Row>
                  </>
                )}
              </Card>
            )}
            <Card size="small" style={{ marginTop: 16 }}>
              <AttachmentPanel
                ref={attachmentPanelRef}
                entityType="Ticket"
                entityId={isEdit ? id : undefined}
                pendingFiles={pendingFiles}
                onPendingFilesChange={setPendingFiles}
              />
            </Card>
          </Col>

          {showSidebar && (
          <Col xs={24} md={sidebarWidth}>
            <Card
              title="分配与关联"
              size="small"
              style={{ position: 'sticky', top: 16 }}
              styles={{ body: { padding: '18px 18px 2px' } }}
            >
              {showSystemFields && canAssign && (
              <>
              <Form.Item
                name="assignedTeamId"
                label="负责团队"
                rules={[
                  {
                    required: true,
                    message: '请选择负责团队',
                  },
                ]}
              >
                <ServhubSelect
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择负责团队"
                  getPopupContainer={getServhubPopupContainer}
                  dropdownClassName="servhub-dropdown"
                  virtual={false}
                  options={teams.map((team) => ({
                    value: team.id,
                    label: team.name,
                  }))}
                  onChange={(teamId) => {
                    form.setFieldValue('assignedToId', undefined);
                    setTeamMembers(getTeamMembers(teams, teamId));
                  }}
                />
              </Form.Item>
              <Form.Item name="assignedToId" label="指派人员（可选）">
                <ServhubSelect
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder={
                    selectedTeamId
                      ? '选择团队成员'
                      : '请先选择负责团队'
                  }
                  disabled={!selectedTeamId}
                  getPopupContainer={getServhubPopupContainer}
                  dropdownClassName="servhub-dropdown"
                  virtual={false}
                  options={(selectedTeamId ? teamMembers : users).map((u) => ({
                    value: u.id,
                    label: fullName(u),
                  }))}
                />
              </Form.Item>
              </>
              )}
              {!hasLayout && additionalFields.length > 0 && (
                <>
                  <Divider style={{ margin: '4px 0 18px' }} />
                  <Row gutter={[16, 0]}>
                    {additionalFields.map((field) =>
                      renderField(field, true),
                    )}
                  </Row>
                </>
              )}
            </Card>
          </Col>
          )}
        </Row>

        <Card
          size="small"
          title={
            <Space size={8}>
              <SyncOutlined />
              <span>同步其他实体</span>
            </Space>
          }
          extra={
            <Switch
              checked={syncEnabled}
              onChange={(checked) => {
                if (checked && existingSyncedEntities.length > 0) {
                  Modal.confirm({
                    title: '已同步过其他实体记录',
                    content: (
                      <div>
                        <p>该工单已同步创建过以下实体记录：</p>
                        <ul>
                          {existingSyncedEntities.map((s) => (
                            <li key={s.entityName}>
                              {s.entityLabel} ({s.count}条)
                            </li>
                          ))}
                        </ul>
                        <p>再次同步将创建新的记录，是否继续？</p>
                      </div>
                    ),
                    okText: '继续同步',
                    cancelText: '取消',
                    onOk: () => setSyncEnabled(true),
                  });
                } else {
                  setSyncEnabled(checked);
                }
              }}
              aria-label="同步其他实体"
            />
          }
          style={{ marginTop: 16 }}
          styles={{ body: { padding: syncEnabled ? '18px 20px' : 0 } }}
        >
          {syncEnabled && (
            <>
              {availableSyncEntities.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="暂无可同步实体"
                />
              ) : (
                <>
                  <div style={{ marginBottom: 18 }}>
                    <Text strong>目标实体</Text>
                    <ServhubSelect
                      mode="multiple"
                      value={syncEntityNames}
                      onChange={handleSyncEntitiesChange}
                      placeholder="选择要同步创建记录的实体"
                      style={{ width: '100%', marginTop: 8 }}
                      getPopupContainer={getServhubPopupContainer}
                      dropdownClassName="servhub-dropdown"
                      virtual={false}
                      options={availableSyncEntities.map((item) => ({
                        value: item.name,
                        label: item.labelSingular || item.label,
                      }))}
                    />
                  </div>

                  {selectedSyncEntities.map((targetEntity, entityIndex) => {
                    const selectedFields = new Set(
                      syncFieldSelections[targetEntity.name] ?? [],
                    );
                    const selectableFields = (targetEntity.fields ?? []).filter(
                      isSelectableSyncField,
                    );
                    return (
                      <section
                        key={targetEntity.name}
                        style={{
                          paddingTop: entityIndex === 0 ? 0 : 18,
                          marginTop: entityIndex === 0 ? 0 : 18,
                          borderTop:
                            entityIndex === 0
                              ? undefined
                              : '1px solid #f0f0f0',
                        }}
                      >
                        <Text strong style={{ fontSize: 15 }}>
                          {targetEntity.labelSingular || targetEntity.label}
                        </Text>
                        <Row gutter={[20, 8]} style={{ marginTop: 12 }}>
                          {selectableFields.map((field) => {
                            const checked = selectedFields.has(field.name);
                            const sourceField = sourceFieldMap.get(field.name);
                            return (
                              <Col xs={24} md={12} key={field.id}>
                                <div
                                  style={{
                                    minHeight: checked ? 92 : 32,
                                    paddingBottom: 10,
                                  }}
                                >
                                  <Space size={8} wrap>
                                    <Checkbox
                                      checked={checked}
                                      disabled={field.isRequired}
                                      onChange={(event) =>
                                        handleSyncFieldChange(
                                          targetEntity.name,
                                          field.name,
                                          event.target.checked,
                                        )
                                      }
                                    >
                                      {field.label}
                                      {field.isRequired && (
                                        <Text type="danger"> *</Text>
                                      )}
                                    </Checkbox>
                                    {sourceField && (
                                      <Tag color="blue">同名自动带入</Tag>
                                    )}
                                  </Space>
                                  {checked && (
                                    <div
                                      style={{
                                        marginTop: 8,
                                        marginLeft: 24,
                                      }}
                                    >
                                      {sourceField ? (
                                        <DynamicField
                                          field={field}
                                          value={watchedValues[field.name]}
                                          disabled
                                          linkOptions={
                                            field.options?.linkEntity
                                              ? linkOptionsByEntity[
                                                  field.options.linkEntity
                                                ]
                                              : undefined
                                          }
                                        />
                                      ) : (
                                        <Form.Item
                                          name={[
                                            'syncData',
                                            targetEntity.name,
                                            field.name,
                                          ]}
                                          preserve={false}
                                          rules={
                                            field.isRequired &&
                                            field.type !== 'bool'
                                              ? [
                                                  {
                                                    required: true,
                                                    message: `请填写${field.label}`,
                                                  },
                                                ]
                                              : []
                                          }
                                          style={{ marginBottom: 0 }}
                                        >
                                          <DynamicField
                                            field={field}
                                            linkOptions={
                                              field.options?.linkEntity
                                                ? linkOptionsByEntity[
                                                    field.options.linkEntity
                                                  ]
                                                : undefined
                                            }
                                          />
                                        </Form.Item>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </Col>
                            );
                          })}
                        </Row>
                      </section>
                    );
                  })}
                </>
              )}
            </>
          )}
        </Card>

        <div
          style={{
            position: 'sticky',
            bottom: 0,
            zIndex: 9,
            display: 'flex',
            justifyContent: 'flex-end',
            padding: '12px 0',
            marginTop: 4,
            background: 'var(--servhub-fill)',
            borderTop: '1px solid var(--servhub-divider)',
          }}
        >
          <Space>
            <Button icon={<CloseOutlined />} onClick={handleCancel}>
              取消
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              icon={<SaveOutlined />}
              loading={saving}
            >
              保存
            </Button>
          </Space>
        </div>
      </Form>
    </div>
  );
}
