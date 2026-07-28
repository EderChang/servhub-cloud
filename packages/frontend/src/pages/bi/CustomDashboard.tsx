import { useEffect, useState } from 'react';
import { Alert, Empty, Spin } from 'antd';
import { useParams } from 'react-router-dom';

import { biApi, type BiDashboardDefinition } from '../../api';
import DashboardView from './components/DashboardView';

export default function CustomDashboard() {
  const { dashboardType = '' } = useParams();
  const [definition, setDefinition] = useState<BiDashboardDefinition | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    biApi
      .getDashboardDefinition(dashboardType)
      .then((item) => {
        if (!item.isActive) {
          setError('该看板已停用');
          setDefinition(null);
          return;
        }
        setDefinition(item);
      })
      .catch(() => {
        setError('看板实体不存在或无权访问');
        setDefinition(null);
      })
      .finally(() => setLoading(false));
  }, [dashboardType]);

  if (loading) {
    return (
      <div style={{ minHeight: 360, display: 'grid', placeItems: 'center' }}>
        <Spin size="large" />
      </div>
    );
  }

  if (!definition) {
    return (
      <div style={{ padding: 24 }}>
        {error ? <Alert type="error" showIcon message={error} /> : <Empty />}
      </div>
    );
  }

  return <DashboardView dashboardType={definition.key} definition={definition} />;
}
