import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert, Card, Form, Input, Button, Avatar, message, Descriptions, Modal } from 'antd';
import { LockOutlined, UserOutlined, MailOutlined } from '@ant-design/icons';
import { useAuthStore } from '../stores/auth';
import { authApi } from '../api';
import { fullName, getAvatarColor, getAvatarText } from '../utils';
import TwoFactorAccountCard from '../components/TwoFactorAccountCard';
import LoginDevicesCard from '../components/LoginDevicesCard';
import AvatarUploader from './workbench/AvatarUploader';
// 头像样式定义在工作台样式表内；个人资料页可能作为首个路由直达，需自行引入
import './workbench/workbench.css';

function validateNewPassword(_: unknown, value: string) {
  if (!value) return Promise.resolve();
  if (value.length < 8) return Promise.reject(new Error('密码至少 8 位'));
  if (/\s/.test(value)) return Promise.reject(new Error('密码不能包含空格'));
  const classes = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    /[^a-zA-Z0-9]/.test(value),
  ].filter(Boolean).length;
  if (classes < 3) return Promise.reject(new Error('需包含大写字母、小写字母、数字、特殊字符中的至少三类'));
  if (/(.)\1{3,}/.test(value)) return Promise.reject(new Error('不能包含连续 4 位及以上相同字符'));
  return Promise.resolve();
}

export default function Profile() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const forceChange = searchParams.get('forceChange') === '1' || sessionStorage.getItem('passwordChangeRequired') === '1';
  const { user } = useAuthStore();
  const [pwdOpen, setPwdOpen] = useState(forceChange);
  const [pwdForm] = Form.useForm();
  const [pwdLoading, setPwdLoading] = useState(false);

  const handleChangePassword = async () => {
    try {
      const values = await pwdForm.validateFields();
      setPwdLoading(true);
      await authApi.changePassword(values.currentPassword, values.newPassword);
      message.success('密码修改成功，请使用新密码重新登录');
      setPwdOpen(false);
      pwdForm.resetFields();
      // 后端已撤销旧刷新会话；同步清理前端缓存，避免旧令牌自动刷新失败。
      sessionStorage.removeItem('accessToken');
      sessionStorage.removeItem('refreshToken');
      sessionStorage.removeItem('user');
      sessionStorage.removeItem('sessionPolicy');
      sessionStorage.removeItem('sessionExpiresAt');
      sessionStorage.removeItem('passwordChangeRequired');
      useAuthStore.setState({ user: null, isAuthenticated: false, sessionPolicy: null });
      navigate('/login', { replace: true });
    } catch {
      // ignore
    } finally {
      setPwdLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }}>
      <Card title="个人资料" extra={<Button onClick={() => setPwdOpen(true)}>修改密码</Button>}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24, marginBottom: 24 }}>
          <AvatarUploader
            avatar={user?.avatar ?? null}
            userId={user?.id ?? null}
            name={fullName(user) || user?.username || ''}
            size={80}
          />
          <div>
            <h2 style={{ margin: 0 }}>{fullName(user)}</h2>
            <p style={{ margin: '4px 0', color: '#888' }}>@{user?.username}</p>
            <p style={{ margin: '4px 0', color: '#888', fontSize: 12 }}>
              点击头像可上传新照片，右键可清除
            </p>
          </div>
        </div>
        <Descriptions column={1} bordered size="small">
          <Descriptions.Item label="用户名">{user?.username}</Descriptions.Item>
          <Descriptions.Item label="邮箱">{user?.email}</Descriptions.Item>
          <Descriptions.Item label="姓名">{fullName(user)}</Descriptions.Item>
          <Descriptions.Item label="角色">
            {(user?.roles ?? []).join(', ') || '-'}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <TwoFactorAccountCard />

      <LoginDevicesCard />

      <Modal
        title="修改密码"
        open={pwdOpen}
        closable={!forceChange}
        maskClosable={!forceChange}
        keyboard={!forceChange}
        onCancel={() => { if (!forceChange) setPwdOpen(false); }}
        onOk={handleChangePassword}
        confirmLoading={pwdLoading}
        okText="确认修改"
        cancelText="取消"
        cancelButtonProps={forceChange ? { style: { display: 'none' } } : undefined}
        destroyOnClose
      >
        {forceChange && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message="请先修改密码"
            description="首次登录、管理员重置口令或口令超过有效期（默认 90 天）后，必须修改密码才能继续使用系统。"
          />
        )}
        <Form form={pwdForm} layout="vertical" preserve={false}>
          <Form.Item
            name="currentPassword"
            label="当前密码"
            rules={[{ required: true, message: '请输入当前密码' }]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="当前密码" />
          </Form.Item>
          <Form.Item
            name="newPassword"
            label="新密码"
            extra="至少 8 位，包含大写、小写、数字、特殊字符中的三类，不能与最近使用的密码相同"
            rules={[
              { required: true, message: '请输入新密码' },
              { validator: validateNewPassword },
            ]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="新密码" />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请确认新密码' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('newPassword') === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error('两次密码输入不一致'));
                },
              }),
            ]}
          >
            <Input.Password prefix={<LockOutlined />} placeholder="确认新密码" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
