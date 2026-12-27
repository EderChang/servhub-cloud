import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button,
  Card,
  Col,
  Form,
  Input,
  Result,
  Row,
  Space,
  Spin,
  message, } from 'antd';
import { CloseOutlined, SaveOutlined } from '@ant-design/icons';
import { rolesApi, settingsApi, teamsApi, usersApi, type UserWithRelations } from '../../api';
import { fullName as formatFullName, splitFullName } from '../../utils';
import { useAuthStore } from '../../stores/auth';
import ServhubSelect from '../../components/ServhubSelect';

const USER_STATUS_OPTIONS = [
  { value: 'active', label: '正常' },
  { value: 'inactive', label: '停用' },
  { value: 'suspended', label: '已封禁' },
];

interface RoleOption {
  id: string;
  name: string;
  label: string;
}
interface TeamOption {
  id: string;
  name: string;
}

export default function UserEdit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  // 系统设置 → 人员姓名填写：开启后「姓 / 名」分开填写，关闭时使用单个「姓名」输入框
  const [nameSplitEnabled, setNameSplitEnabled] = useState(false);
  const [usernameHint, setUsernameHint] = useState<{
    checking: boolean;
    available?: boolean;
    suggestion?: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rolesRes, teamsRes, personnel] = await Promise.all([
        rolesApi.list({ pageSize: 100 }),
        teamsApi.list({ pageSize: 100 }),
        settingsApi.getPersonnel().catch(() => ({ nameSplitEnabled: false })),
      ]);
      const split = Boolean(personnel.nameSplitEnabled);
      setNameSplitEnabled(split);
      setRoles(
        rolesRes.items.map((r) => ({ id: r.id, name: r.name, label: r.label || r.name })),
      );
      setTeams(teamsRes.items.map((t) => ({ id: t.id, name: t.name })));
      if (id) {
        const user: UserWithRelations = await usersApi.get(id);
        form.setFieldsValue({
          username: user.username,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          fullName: formatFullName(user),
          status: user.status,
          roleIds: (user.roles ?? []).map((r) => r.id),
          teamIds: (user.teams ?? []).map((t) => t.id),
        });
      }
    } catch (e) {
      const err = e as { message?: string };
      setError(err?.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  }, [id, form]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    let values: Record<string, unknown>;
    try {
      values = (await form.validateFields()) as Record<string, unknown>;
    } catch {
      message.warning('请检查表单填写');
      return;
    }
    setSaving(true);
    try {
      const roleIds = (values.roleIds as string[] | undefined) ?? [];
      const teamIds = (values.teamIds as string[] | undefined) ?? [];
      // 合并填写时按「姓 / 名」拆分后落库，后端仍以 lastName（姓）+ firstName（名）存储
      let firstName = String(values.firstName ?? '').trim();
      let lastName = String(values.lastName ?? '').trim();
      if (!nameSplitEnabled) {
        const parsed = splitFullName(String(values.fullName ?? ''));
        lastName = parsed.surname;
        firstName = parsed.givenName;
      }
      if (id) {
        const payload: Partial<UserWithRelations> & { password?: string } = {
          email: values.email as string,
          firstName,
          lastName,
          status: (values.status as 'active' | 'inactive' | 'suspended') ?? 'active',
        };
        if (values.password) {
          payload.password = values.password as string;
        }
        await usersApi.update(id, payload);
        await usersApi.updateRoles(id, roleIds);
        await usersApi.updateTeams(id, teamIds);
        await useAuthStore.getState().refreshPermissions();
        message.success('更新成功');
      } else {
        const created = await usersApi.create({
          username: values.username as string,
          email: values.email as string,
          firstName,
          lastName,
          password: values.password as string,
          status: (values.status as 'active' | 'inactive' | 'suspended') ?? 'active',
        });
        await usersApi.updateRoles(created.id, roleIds);
        await usersApi.updateTeams(created.id, teamIds);
        message.success('创建成功');
      }
      navigate('/users');
    } catch (e) {
      const err = e as { message?: string };
      message.error(err?.message ?? '保存失败');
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
        <Spin size="large" tip={isEdit ? '加载用户...' : '加载表单...'}><span /></Spin>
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

  return (
    <div>
      <Card title={isEdit ? '编辑用户' : '新建用户'} size="small">
        <Form form={form} layout="vertical" initialValues={{ status: 'active' }}>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <Form.Item
                name="username"
                label="用户名"
                validateDebounce={400}
                rules={
                  isEdit
                    ? []
                    : [
                        { required: true, message: '请输入用户名' },
                        { pattern: /^[a-zA-Z0-9_.-]{2,50}$/, message: '2-50 位，仅支持字母、数字、下划线、点和短横线' },
                        {
                          validator: async (_rule, value: string) => {
                            const name = String(value ?? '').trim();
                            if (!name) return Promise.resolve();
                            setUsernameHint({ checking: true });
                            try {
                              const res = await usersApi.checkUsername(name);
                              setUsernameHint({
                                checking: false,
                                available: res.available,
                                suggestion: res.suggestion,
                              });
                              if (!res.available) {
                                return Promise.reject(
                                  new Error(`用户名「${name}」已被使用（跨租户全局唯一），建议使用「${res.suggestion}」`),
                                );
                              }
                              return Promise.resolve();
                            } catch {
                              setUsernameHint(null);
                              return Promise.resolve();
                            }
                          },
                        },
                      ]
                }
                extra={
                  !isEdit && usernameHint && !usernameHint.checking && usernameHint.available === false && usernameHint.suggestion ? (
                    <span>
                      用户名已被占用，推荐使用：
                      <Button
                        type="link"
                        size="small"
                        style={{ padding: '0 2px' }}
                        onClick={() => {
                          form.setFieldsValue({ username: usernameHint.suggestion });
                          form.validateFields(['username']).catch(() => undefined);
                        }}
                      >
                        {usernameHint.suggestion}
                      </Button>
                    </span>
                  ) : !isEdit && usernameHint?.checking ? (
                    '正在检查用户名是否可用…'
                  ) : null
                }
              >
                <Input placeholder="登录用户名（全系统唯一，多租户下也不可重复）" disabled={isEdit} />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="email"
                label="邮箱"
                rules={[
                  { required: true, message: '请输入邮箱' },
                  { type: 'email', message: '邮箱格式不正确' },
                ]}
              >
                <Input placeholder="user@example.com" />
              </Form.Item>
            </Col>
            {nameSplitEnabled ? (
              <>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="lastName"
                    label="姓"
                    rules={isEdit ? [] : [{ required: true, whitespace: true, message: '请输入姓' }]}
                  >
                    <Input placeholder="姓" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="firstName"
                    label="名"
                    rules={isEdit ? [] : [{ required: true, whitespace: true, message: '请输入名' }]}
                  >
                    <Input placeholder="名" />
                  </Form.Item>
                </Col>
              </>
            ) : (
              <Col xs={24} md={12}>
                <Form.Item
                  name="fullName"
                  label="姓名"
                  rules={[
                    { required: true, whitespace: true, message: '请输入姓名' },
                    { min: 2, message: '姓名至少 2 个字' },
                  ]}
                >
                  <Input placeholder="请输入完整姓名，如：张文超" />
                </Form.Item>
              </Col>
            )}
            <Col xs={24} md={12}>
              <Form.Item
                name="password"
                label="密码"
                rules={[
                  ...(isEdit ? [] : [{ required: true, message: '请输入密码' }]),
                  { min: 8, message: '密码至少 8 位' },
                ]}
                extra={isEdit ? '留空表示不修改密码' : undefined}
              >
                <Input.Password
                  placeholder={isEdit ? '••••••（留空不修改）' : '请输入密码'}
                  autoComplete="new-password"
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="status" label="状态" rules={[{ required: true }]}>
                <ServhubSelect options={USER_STATUS_OPTIONS} placeholder="选择状态" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="roleIds" label="角色">
                <ServhubSelect
                  mode="multiple"
                  showSearch
                  optionFilterProp="label"
                  placeholder="分配角色"
                  allowClear
                  options={roles.map((r) => ({ value: r.id, label: r.label }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="teamIds" label="团队">
                <ServhubSelect
                  mode="multiple"
                  showSearch
                  optionFilterProp="label"
                  placeholder="分配团队"
                  allowClear
                  options={teams.map((t) => ({ value: t.id, label: t.name }))}
                />
              </Form.Item>
            </Col>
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
