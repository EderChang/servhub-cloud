import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider, Switch, theme } from 'antd';
import LineChart from '../src/pages/bi/components/LineChart';
import BarChart from '../src/pages/bi/components/BarChart';
import PieChart from '../src/pages/bi/components/PieChart';
import KpiCard from '../src/pages/bi/components/KpiCard';
import '../src/index.css';

const categories = ['06/01', '06/02', '06/03', '06/04', '06/05', '06/06', '06/07'];
const series = [
  { name: '旗舰店', data: [120, 170, 145, 210, 190, 240, 225] },
  { name: '专营店', data: [90, 115, 100, 140, 130, 155, 180] },
  { name: '品牌店', data: [65, 80, 75, 100, 95, 120, 110] },
];

function Preview() {
  const [dark, setDark] = useState(false);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  return <ConfigProvider theme={{ algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm }}>
    <main className="bi-dashboard-page" style={{ minHeight: '100vh', width: new URLSearchParams(location.search).has('compact') ? 390 : undefined, maxWidth: '100%' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <h2 style={{ margin: 0, fontSize: 20 }}>电商 BI 中心</h2>
        <Switch aria-label="深色模式" checked={dark} onChange={setDark} />
      </header>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,240px),1fr))', gap: 16, marginBottom: 16 }}>
        <div style={{ height: 156 }}><KpiCard title="成交金额" value={368520} prefix="¥" changePercent={12.4} changeStatus="up" /></div>
        <div style={{ height: 156 }}><KpiCard title="成交订单" value={2840} color="#52c41a" changePercent={-3.2} changeStatus="down" /></div>
        <div style={{ height: 156 }}><KpiCard title="平均响应时间" value={18.6} suffix="秒" color="#722ed1" /></div>
      </section>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,440px),1fr))', gap: 16 }}>
        <div style={{ height: 320 }}><LineChart title="项目成交趋势" categories={categories} series={series} /></div>
        <div style={{ height: 320 }}><BarChart title="店铺订单对比" categories={categories} series={series} /></div>
        <div style={{ height: 320 }}><PieChart title="项目成交占比" data={[{ name: '直营项目', value: 185600 }, { name: '品牌代运营', value: 122400 }, { name: '售后服务项目', value: 60520 }]} /></div>
        <div style={{ height: 320 }}><BarChart title="客服接待量" horizontal categories={['王小明（旗舰店）', '客服团队名称较长的专营店客服', '李小华（品牌店）']} series={[{ name: '接待人数', data: [180, 145, 120] }]} /></div>
        <div style={{ height: 240 }}><LineChart title="单日数据" categories={['06/01']} series={[{ name: '订单', data: [125] }]} /></div>
        <div style={{ height: 240 }}><PieChart title="暂无数据" data={[]} /></div>
      </section>
    </main>
  </ConfigProvider>;
}

createRoot(document.getElementById('root')!).render(<Preview />);
