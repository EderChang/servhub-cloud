import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, DatePicker, Form, Image, Input, message, Modal, Select, Space, Statistic, Table, Tabs, Tag, Typography, Upload } from 'antd';
import { LogoutOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useAuthStore } from '../../stores/auth';
import { portalRequest, type Portal } from './management-api';
import './management.css';

async function compressImage(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 20000000) throw new Error('请选择 20MB 以内的 PNG/JPEG/WebP 图片');
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * ratio); canvas.height = Math.round(bitmap.height * ratio);
    const context = canvas.getContext('2d'); if (!context) throw new Error('无法处理图片');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let quality = 0.75; let image = canvas.toDataURL('image/jpeg', quality);
    while (image.length > 480000 && quality > 0.15) { quality -= 0.1; image = canvas.toDataURL('image/jpeg', quality); }
    if (image.length > 480000) throw new Error('图片仍过大，请选择较小截图');
    return image;
  } finally { bitmap.close(); }
}
export default function HrmsPortal() {
  const [month, setMonth] = useState(dayjs().format('YYYY-MM'));
  const [data, setData] = useState<Portal>();
  const [error, setError] = useState('');
  const [tab, setTab] = useState('home');
  const [image, setImage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [form] = Form.useForm();
  const logout = useAuthStore(state => state.logout);
  const load = useCallback(async () => { try { const result = await portalRequest<Portal>('', 'GET', undefined, { month }); setData(result); setError(''); } catch (err) { setError((err as Error).message); } }, [month]);
  useEffect(() => { void load(); }, [load]);
  const receive = useCallback(async (file: File) => { try { setImage(await compressImage(file)); } catch (err) { message.error((err as Error).message); } }, []);
  useEffect(() => {
    if (tab !== 'clock') return;
    const paste = (event: ClipboardEvent) => { const file = Array.from(event.clipboardData?.files ?? []).find(item => item.type.startsWith('image/')); if (file) { event.preventDefault(); void receive(file); } };
    window.addEventListener('paste', paste); return () => window.removeEventListener('paste', paste);
  }, [receive, tab]);
  const clock = async (action: string) => {
    if (!image) { message.error('必须上传打卡截图'); return; }
    setBusy(true);
    try {
      const coords = await new Promise<GeolocationCoordinates | null>((resolve, reject) => {
        if (!navigator.geolocation) { if (data?.settings.requireLocation) reject(new Error('浏览器不支持定位')); else resolve(null); return; }
        navigator.geolocation.getCurrentPosition(position => resolve(position.coords), err => data?.settings.requireLocation ? reject(new Error(err.message)) : resolve(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
      });
      await portalRequest('clock', 'POST', { action, image, latitude: coords?.latitude, longitude: coords?.longitude, accuracy: coords?.accuracy });
      setImage(undefined); await load(); Modal.success({ title: action === 'in' ? '上班打卡成功' : '下班打卡成功' });
    } catch (err) { message.error((err as Error).message); } finally { setBusy(false); }
  };
  const leave = async () => {
    let values; try { values = await form.validateFields(); } catch { return; }
    setBusy(true);
    try { await portalRequest('leaves', 'POST', { employeeId: data!.employee.id, type: values.type, reason: values.reason, startDate: values.startDate.format('YYYY-MM-DD'), endDate: values.endDate.format('YYYY-MM-DD') }); setLeaveOpen(false); await load(); }
    catch { /* HTTP client displays errors. */ } finally { setBusy(false); }
  };
  if (!data) return <div className="hrms-portal"><Alert type={error ? 'error' : 'info'} message={error || '正在加载员工门户'} action={<Button onClick={() => void load()}>重试</Button>} /></div>;
  const today = dayjs().format('YYYY-MM-DD');
  const todayAttendance = data.attendance.find(item => item.date === today);
  const todaySchedule = data.schedules.find(item => item.workDate.startsWith(today));
  const home = <><Typography.Title level={4}>{data.employee.name}</Typography.Title><div className="hrms-metrics"><Statistic title="正常出勤" value={data.attendance.filter(item => item.status === 'normal').length} /><Statistic title="迟到" value={data.attendance.filter(item => item.status === 'late').length} /><Statistic title="请假待审批" value={data.leaves.filter(item => item.status === 'pending').length} /></div><Typography.Paragraph>今日班次：{todaySchedule?.shiftTemplate?.name ?? '未排班'} · 宽限 {data.settings.graceMinutes} 分钟</Typography.Paragraph><Typography.Paragraph>上班：{todayAttendance?.checkInAt ? dayjs(todayAttendance.checkInAt).format('HH:mm:ss') : '未打卡'}　下班：{todayAttendance?.checkOutAt ? dayjs(todayAttendance.checkOutAt).format('HH:mm:ss') : '未打卡'}</Typography.Paragraph></>;
  return <main className="hrms-portal"><header className="hrms-toolbar"><Typography.Title level={4}>{data.settings.companyName} · 员工门户</Typography.Title><Space><DatePicker picker="month" value={dayjs(`${month}-01`)} allowClear={false} onChange={value => value && setMonth(value.format('YYYY-MM'))} /><Button icon={<LogoutOutlined />} onClick={() => void logout()}>退出</Button></Space></header>{error && <Alert type="error" message={error} />}<Tabs activeKey={tab} onChange={setTab} items={[
    { key: 'home', label: '首页', children: home },
    { key: 'schedule', label: '我的排班', children: <Table rowKey="id" size="small" scroll={{ x: 'max-content' }} dataSource={data.schedules} columns={[{ title: '日期', dataIndex: 'workDate', render: value => value.slice(0, 10) }, { title: '班次', render: (_, item) => <Tag color={item.shiftTemplate?.color}>{item.shiftTemplate?.name}</Tag> }, { title: '开始', render: (_, item) => item.shiftTemplate?.startTime }, { title: '结束', render: (_, item) => item.shiftTemplate?.endTime }]} /> },
    { key: 'clock', label: '打卡', children: <div className="hrms-clock">{home}<Upload accept="image/png,image/jpeg,image/webp" showUploadList={false} beforeUpload={file => { void receive(file); return false; }}><Button icon={<UploadOutlined />}>选择截图</Button></Upload>{image && <Image src={image} width={260} />}<Space><Button type="primary" loading={busy} disabled={Boolean(todayAttendance?.checkInAt)} onClick={() => void clock('in')}>上班打卡</Button><Button loading={busy} disabled={!todayAttendance?.checkInAt || Boolean(todayAttendance?.checkOutAt)} onClick={() => void clock('out')}>下班打卡</Button></Space></div> },
    { key: 'performance', label: '我的绩效', children: <Table rowKey="id" scroll={{ x: 'max-content' }} dataSource={data.performances} columns={[{ title: '周期', dataIndex: 'month' }, { title: '评分', dataIndex: 'totalScore' }, { title: '评级', dataIndex: 'rating' }, { title: '指标明细', render: (_, item) => Object.entries(item.scores).map(([key, value]) => `${key} ${value}`).join(' / ') }]} /> },
    { key: 'salary', label: '我的工资', children: <Table rowKey="id" dataSource={data.payrolls} scroll={{ x: 'max-content' }} columns={[{ title: '月份', dataIndex: 'month' }, ...Object.entries({ baseSalary: '基本工资', overtime: '加班费', bonus: '奖金', deduction: '扣款', insurance: '社保', tax: '个税', netSalary: '实发工资' }).map(([key, title]) => ({ title, dataIndex: key, render: (value: number) => value.toFixed(2) }))]} /> },
    { key: 'leave', label: '我的请假', children: <><Button type="primary" onClick={() => { form.resetFields(); setLeaveOpen(true); }}>申请请假</Button><Table rowKey="id" scroll={{ x: 'max-content' }} dataSource={data.leaves} columns={[{ title: '类型', dataIndex: 'type', render: value => ({ annual: '年假', sick: '病假', personal: '事假' })[value as 'annual'] }, { title: '开始', dataIndex: 'startDate', render: value => value.slice(0, 10) }, { title: '结束', dataIndex: 'endDate', render: value => value.slice(0, 10) }, { title: '原因', dataIndex: 'reason' }, { title: '状态', dataIndex: 'status', render: value => ({ pending: '待审批', approved: '通过', rejected: '拒绝' })[value as 'pending'] }]} /></> },
  ]} /><Modal title="请假申请" open={leaveOpen} onCancel={() => setLeaveOpen(false)} onOk={() => void leave()} confirmLoading={busy}><Form form={form} layout="vertical"><Form.Item name="type" label="类型" rules={[{ required: true }]}><Select options={[{ value: 'annual', label: '年假' }, { value: 'sick', label: '病假' }, { value: 'personal', label: '事假' }]} /></Form.Item><Form.Item name="startDate" label="开始日期" rules={[{ required: true }]}><DatePicker /></Form.Item><Form.Item name="endDate" label="结束日期" rules={[{ required: true }]}><DatePicker /></Form.Item><Form.Item name="reason" label="原因" rules={[{ required: true }]}><Input.TextArea /></Form.Item></Form></Modal></main>;
}
