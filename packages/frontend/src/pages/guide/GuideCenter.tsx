import { useEffect, useState } from 'react';
import { Tabs } from 'antd';
import { CompassOutlined, SettingOutlined } from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import MyFlows from './MyFlows';
import GuideAdmin from './GuideAdmin';
import { useAuthStore } from '../../stores/auth';

/**
 * 流程中心：与右下角悬浮窗并列的「专门页面」。
 *
 * - 我的流程：成员看下发给自己的流程、进度，点开始进入引导
 * - 流程编排：管理员配置流程、下发范围、执行情况（仅授权角色可见）
 *
 * 悬浮窗负责「边做边看」，这个页面负责「通览与配置」，两者共用同一份数据。
 */
export default function GuideCenter() {
  const location = useLocation();
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canManage = hasPermission('GuideFlow', 'update');

  const tabFromPath = location.pathname.startsWith('/guide/admin') ? 'admin' : 'mine';
  const [tab, setTab] = useState(tabFromPath);

  useEffect(() => {
    setTab(tabFromPath);
  }, [tabFromPath]);

  // 没有编排权限的人只能看我的流程
  useEffect(() => {
    if (location.pathname.startsWith('/guide/admin') && !canManage) {
      navigate('/guide', { replace: true });
    }
  }, [canManage, location.pathname, navigate]);

  if (!canManage) return <MyFlows />;

  return (
    <Tabs
      activeKey={tab}
      onChange={(key) => {
        setTab(key);
        navigate(key === 'admin' ? '/guide/admin' : '/guide');
      }}
      style={{ padding: '10px 20px 0' }}
      items={[
        {
          key: 'mine',
          label: (
            <span>
              <CompassOutlined /> 我的流程
            </span>
          ),
          children: <MyFlows embedded />,
        },
        {
          key: 'admin',
          label: (
            <span>
              <SettingOutlined /> 流程编排
            </span>
          ),
          children: <GuideAdmin embedded />,
        },
      ]}
    />
  );
}
