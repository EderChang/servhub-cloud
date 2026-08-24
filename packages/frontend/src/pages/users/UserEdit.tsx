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
import { rolesApi, teamsApi, usersApi, type UserWithRelations } from '../../api';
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

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rolesRes, teamsRes] = await Promise.all([
        rolesApi.list({ pageSize: 100 }),
        teamsApi.list({ pageSize: 100 }),
      ]);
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
    load();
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
      if (id) {
        const payload: Partial<UserWithRelations> & { password?: string } = {
          email: values.email as string,
          firstName: values.firstName as string,
          lastName: values.lastName as string,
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
          firstName: values.firstName as string,
          lastName: values.lastName as string,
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
                rules={isEdit ? [] : [{ required: true, message: '请输入用户名' }]}
              >
                <Input placeholder="登录用户名" disabled={isEdit} />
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
            <Col xs={24} md={12}>
              <Form.Item name="firstName" label="名">
                <Input placeholder="名" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item name="lastName" label="姓">
                <Input placeholder="姓" />
              </Form.Item>
            </Col>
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
