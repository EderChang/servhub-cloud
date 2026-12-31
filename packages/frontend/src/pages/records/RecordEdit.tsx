import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button,
  Card,
  Col,
  Form,
  Result,
  Row,
  Space,
  Spin,
  message, } from 'antd';
import { CloseOutlined, SaveOutlined } from '@ant-design/icons';
import { DynamicField } from '../../components/DynamicField';
import { LayoutFormRenderer, getDefaultLayout, getLayoutPanels } from '../../components/LayoutFormRenderer';
import AttachmentPanel, {
  type AttachmentPanelHandle,
} from '../../components/AttachmentPanel';
import {
  attachmentsApi,
  entitiesApi,
  recordsApi,
  type DynamicRecord,
  type EntityDef,
  type FieldDef,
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
  return (teams.find((team) => team.id === teamId)?.members ?? [])
    .map((membership) => membership.user)
    .filter(Boolean) as Assignee[];
}

export default function RecordEdit() {
  const { entityName, id } = useParams<{ entityName: string; id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id && id !== 'new';
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canAssign = !!entityName && hasPermission(entityName, 'assign');

  const [form] = Form.useForm();
  const selectedTeamId = Form.useWatch('assignedTeamId', form);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [entity, setEntity] = useState<EntityDef | null>(null);
  const [users, setUsers] = useState<Assignee[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembers, setTeamMembers] = useState<Assignee[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [initialValues, setInitialValues] = useState<Record<string, unknown> | null>(null);
  const attachmentPanelRef = useRef<AttachmentPanelHandle>(null);
  const handlePastedFiles = useCallback((files: File[]) => {
    attachmentPanelRef.current?.addFiles(files).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    if (!entityName) return;
    setLoading(true);
    setError(null);
    setInitialValues(null);
    try {
      const [ent, usersRes] = await Promise.all([
        entitiesApi.getByName(entityName),
        canAssign
          ? recordsApi.assignmentOptions(entityName)
          : Promise.resolve(null),
      ]);
      setEntity(ent);
      setUsers(usersRes?.users ?? []);
      setTeams(usersRes?.teams ?? []);
      if (isEdit && id) {
        const rec = await recordsApi.get(entityName, id);
        const values: Record<string, unknown> = { ...rec.data };
        if (
          ent.fields.some((field) => field.name === 'name') &&
          (values.name === undefined || values.name === null || values.name === '')
        ) {
          values.name = rec.name;
        }
        setInitialValues({
          ...values,
          ...(canAssign
            ? {
                assignedTeamId: rec.assignedTeamId ?? undefined,
                assignedToId: rec.assignedToId ?? undefined,
              }
            : {}),
        });
        setTeamMembers(
          getTeamMembers(usersRes?.teams ?? [], rec.assignedTeamId ?? undefined),
        );
      } else {
        setInitialValues(
          ent.fields.reduce<Record<string, unknown>>((values, field) => {
            if (field.defaultValue !== undefined && field.defaultValue !== null) {
              values[field.name] = field.defaultValue;
            }
            return values;
          }, {}),
        );
      }
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  }, [entityName, id, isEdit, form, canAssign]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (loading || !entity || initialValues === null) return;
    form.resetFields();
    form.setFieldsValue(initialValues);
  }, [loading, entity, initialValues, form]);

  const handleSave = async () => {
    if (!entityName) return;
    let values: Record<string, unknown>;
    try {
      values = (await form.validateFields()) as Record<string, unknown>;
    } catch {
      return;
    }
    setSaving(true);
    try {
      const { assignedTeamId, assignedToId, ...fieldValues } = values as {
        assignedTeamId?: string;
        assignedToId?: string;
      } & Record<string, unknown>;
      const payload: Record<string, unknown> = {
        data: fieldValues,
        ...(canAssign
          ? {
              assignedTeamId: assignedTeamId ?? null,
              assignedToId: assignedToId ?? null,
            }
          : {}),
      };
      const saved: DynamicRecord = isEdit && id
        ? await recordsApi.update(entityName, id, payload)
        : await recordsApi.create(entityName, payload);
      let attachmentFailed = false;
      if (!isEdit && pendingFiles.length > 0) {
        try {
          await attachmentsApi.uploadMultiple(pendingFiles, entityName, saved.id);
        } catch {
          attachmentFailed = true;
        }
      }
      if (attachmentFailed) {
        message.warning('记录已创建，但部分附件上传失败，可在详情页重新上传');
      } else {
        message.success(isEdit ? '更新成功' : '创建成功');
      }
      navigate(`/record/${entityName}/${saved.id}`);
    } catch (e) {
      const err = e as { message?: string; fieldErrors?: Array<{ field?: string; message: string }> };
      // 回填字段级错误到 AntD Form
      if (Array.isArray(err.fieldErrors) && err.fieldErrors.length > 0) {
        const fieldList: FieldDef[] = entity?.fields ?? [];
        const labelMap: Record<string, string> = {};
        fieldList.forEach((f) => { labelMap[f.name] = f.label ?? f.name; });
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
        <Spin size="large" tip="加载中..."><span /></Spin>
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

  const fields: FieldDef[] = entity?.fields ?? [];
  const entityLabel = entity?.labelSingular || entity?.label || '记录';

  // Check for default edit layout
  const editLayout = entity ? getDefaultLayout(entity.layouts, 'edit') : undefined;
  const editPanels = getLayoutPanels(editLayout);
  const hasLayout = editPanels.length > 0;
  const sidebar = editLayout?.sidebar;
  const showSidebar = sidebar?.enabled ?? false;
  const sidebarWidth = sidebar?.width ?? 8;
  const showSystemFields = sidebar?.showSystemFields ?? true;

  const assignmentField = canAssign ? (
    <>
      <Form.Item name="assignedTeamId" label="负责团队">
        <ServhubSelect
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="选择负责团队"
          options={teams.map((team) => ({ value: team.id, label: team.name }))}
          onChange={(teamId) => {
            form.setFieldValue('assignedToId', undefined);
            setTeamMembers(getTeamMembers(teams, teamId));
          }}
        />
      </Form.Item>
      <Form.Item name="assignedToId" label="指派人员">
        <ServhubSelect
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder={selectedTeamId ? '选择团队成员' : '选择分配人'}
          options={(selectedTeamId ? teamMembers : users).map((u) => ({
            value: u.id,
            label: fullName(u),
          }))}
        />
      </Form.Item>
    </>
  ) : null;

  const attachmentPanel = (
    <AttachmentPanel
      ref={attachmentPanelRef}
      entityType={entityName ?? ''}
      entityId={isEdit ? id : undefined}
      pendingFiles={pendingFiles}
      onPendingFilesChange={setPendingFiles}
    />
  );

  return (
    <div>
      <Card title={isEdit ? `编辑${entityLabel}` : `新建${entityLabel}`}>
        <Form form={form} layout="vertical">
          <Row gutter={[16, 16]} align="top">
            <Col xs={24} md={showSidebar ? 24 - sidebarWidth : 24}>
              {hasLayout ? (
                <LayoutFormRenderer
                  panels={editPanels}
                  fields={fields}
                  onPasteFiles={handlePastedFiles}
                />
              ) : (
                <Row gutter={16}>
                  {fields.map((field) => (
                    <Form.Item noStyle shouldUpdate key={field.id}>
                      {({ getFieldsValue }) => {
                        const currentValues = getFieldsValue(true) as Record<string, unknown>;
                        if (!isFieldVisible(field, currentValues)) {
                          return null;
                        }
                        const fullWidth =
                          field.type === 'text' || field.type === 'json';
                        return (
                          <Col xs={24} md={fullWidth ? 24 : 12}>
                            <Form.Item
                              name={field.name}
                              label={field.label}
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
                              />
                            </Form.Item>
                          </Col>
                        );
                      }}
                    </Form.Item>
                  ))}
                </Row>
              )}
              {(!showSidebar || !showSystemFields) && (
                <Row gutter={16}>
                  <Col xs={24} md={12}>{assignmentField}</Col>
                </Row>
              )}
              {!showSidebar && (
                <div style={{ marginTop: 8 }}>{attachmentPanel}</div>
              )}
            </Col>

            {showSidebar && (
              <Col xs={24} md={sidebarWidth}>
                <Card title="分配与附件" size="small" style={{ position: 'sticky', top: 16 }}>
                  {showSystemFields && assignmentField}
                  {attachmentPanel}
                </Card>
              </Col>
            )}
          </Row>
        </Form>
      </Card>

      <div style={{ textAlign: 'right', marginTop: 16 }}>
        <Space>
          <Button icon={<CloseOutlined />} onClick={handleCancel}>
            取消
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={handleSave}
          >
            保存
          </Button>
        </Space>
      </div>
    </div>
  );
}
