import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Input, Space, Table, Tag, message } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { ticketsApi } from '../../api';

export default function PublicTicketPool() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ticketsApi.getPublicPool({ page, pageSize, search: search.trim() || undefined });
      setItems(res.items || []);
      const r = res as unknown as { items: any[]; total?: number; pagination?: { total: number } };
      setTotal(r.pagination?.total ?? r.total ?? 0);
    } catch (e: any) {
      message.error(e?.message ?? '加载失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search]);

  useEffect(() => { load(); }, [load]);

  const columns = [
    { title: '工单编号', dataIndex: 'name', width: 180, render: (v: string, r: any) => <a onClick={() => navigate(`/tickets/${r.id}`)}>{v || r.id}</a> },
    { title: '标题', dataIndex: 'title', render: () => '-' },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => {
      const colors: Record<string, string> = { open: 'blue', pending: 'orange', processing: 'processing', resolved: 'green', closed: 'default' };
      return v ? <Tag color={colors[v] || 'default'}>{v}</Tag> : '-';
    }},
    { title: '优先级', dataIndex: 'priority', width: 100, render: (v: string) => {
      const colors: Record<string, string> = { urgent: 'red', high: 'orange', medium: 'blue', low: 'default' };
      return v ? <Tag color={colors[v] || 'default'}>{v}</Tag> : '-';
    }},
    { title: '创建时间', dataIndex: 'createdAt', width: 180 },
    { title: '操作', width: 120, render: (_: any, r: any) => (
      <Button size="small" type="link" onClick={() => navigate(`/tickets/${r.id}`)}>查看</Button>
    )},
  ];

  return (
    <Card
      title="公共任务池"
      extra={<Space>
        <Input.Search placeholder="搜索工单" value={search} onChange={(e) => setSearch(e.target.value)} onSearch={() => { setPage(1); load(); }} style={{ width: 200 }} />
        <Button icon={<ReloadOutlined />} onClick={load}>刷新</Button>
      </Space>}
    >
      <Table
        loading={loading}
        dataSource={items}
        columns={columns}
        rowKey="id"
        size="small"
        pagination={{
          current: page, pageSize, total,
          onChange: (p, ps) => { setPage(p); setPageSize(ps); },
          showTotal: (t) => `共 ${t} 条`,
          pageSizeOptions: [10, 20, 50, 100, 200],
          showSizeChanger: true,
        }}
      />
    </Card>
  );
}
