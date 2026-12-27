import { LeavePanelIcon } from '../../components/ui/StatIcons';
import { useState } from 'react';
import {
  Button,
  DatePicker,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Skeleton,
  Tag,
  Tooltip,
  message,
} from 'antd';
import { PlusOutlined, SettingOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import { leaveApi, type WorkbenchHr, type WorkbenchLeaveItem } from '../../api';
import { formatDayLabel } from './format';

interface LeavePanelProps {
  hr: WorkbenchHr | null;
  loading?: boolean;
  canManageTypes: boolean;
  onManageTypes: () => void;
  onRefresh: () => void | Promise<void>;
  onOpenApprovals: () => void;
}

export const LEAVE_STATUS: Record<
  string,
  { label: string; color: string; hint?: string }
> = {
  pending: { label: '审批中', color: 'gold', hint: '已提交审批中心，等待审批人处理' },
  approved: { label: '已通过', color: 'green', hint: '已同步到班表' },
  rejected: { label: '已驳回', color: 'red' },
  cancelled: { label: '已撤回', color: 'default' },
};

const DEDUCT_LABEL: Record<string, string> = {
  none: '不扣工资',
  ratio: '按比例计薪',
  full: '全额扣减',
};

function ruleText(type: WorkbenchHr['leaveTypes'][number]): string {
  if (type.deductMethod === 'none') return '带薪，不扣工资';
  if (type.deductMethod === 'full') {
    return type.deductDays && type.deductDays !== 1
      ? `无薪，每天扣 ${type.deductDays} 倍日薪`
      : '无薪，按天全额扣减';
  }
  return `按 ${Math.round(type.payRatio * 100)}% 计薪`;
}

/** 我的请假：申请即进入工作台审批流程，审批通过后自动同步班表与工资扣减 */
export default function LeavePanel({
  hr,
  loading,
  canManageTypes,
  onManageTypes,
  onRefresh,
  onOpenApprovals,
}: LeavePanelProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();

  const leaves = hr?.leaves ?? [];
  const types = (hr?.leaveTypes ?? []).filter((type) => type.isActive !== false);
  const pending = leaves.filter((item) => item.status === 'pending');
  const approvedDays = leaves
    .filter((item) => item.status === 'approved')
    .reduce((sum, item) => sum + item.days, 0);

  const submit = async () => {
    let values: { typeId: string; range: [Dayjs, Dayjs]; period?: 'full' | 'am' | 'pm'; reason: string; handover?: string };
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    try {
      await leaveApi.apply({
        typeId: values.typeId,
        startDate: values.range[0].format('YYYY-MM-DD'),
        endDate: values.range[1].format('YYYY-MM-DD'),
        period: values.period ?? 'full',
        reason: values.reason,
        handover: values.handover,
      });
      message.success('请假已提交审批，审批通过后会自动同步班表');
      setOpen(false);
      form.resetFields();
      await onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '提交失败');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (item: WorkbenchLeaveItem) => {
    try {
      await leaveApi.cancel(item.id);
      message.success('已撤回申请');
      await onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '撤回失败');
    }
  };

  return (
    <section className="wb-card">
      <header className="wb-card__head">
        <span className="wb-card__head-icon"><LeavePanelIcon /></span>
        <span className="wb-card__title">我的请假</span>
        <div className="wb-card__extra">
          {canManageTypes && (
            <Tooltip title="配置请假类型与工资计算方式">
              <Button type="text" size="small" icon={<SettingOutlined />} onClick={onManageTypes} />
            </Tooltip>
          )}
          <Button
            type="text"
            size="small"
            icon={<PlusOutlined />}
            onClick={() => {
              form.resetFields();
              setOpen(true);
            }}
            disabled={!hr?.hasEmployee}
          >
            申请
          </Button>
        </div>
      </header>

      <div className="wb-card__body">
        {loading ? (
          <Skeleton active paragraph={{ rows: 4 }} title={false} />
        ) : !hr?.hasEmployee ? (
          <div className="wb-empty">未绑定员工档案，暂不能申请请假</div>
        ) : (
          <>
            <div className="wb-leave__types">
              {types.slice(0, 4).map((type) => (
                <Tooltip key={type.id} title={`${type.name}：${ruleText(type)}`}>
                  <span className="wb-leave__chip">
                    {type.name}
                    <b>
                      {type.remainingDays == null ? type.usedDays : type.remainingDays}
                      {type.remainingDays == null ? ' 天已用' : ' 天可用'}
                    </b>
                  </span>
                </Tooltip>
              ))}
            </div>

            {leaves.length === 0 ? (
              <div className="wb-empty">还没有请假记录</div>
            ) : (
              <div className="wb-list">
                {leaves.slice(0, 4).map((item) => {
                  const meta = LEAVE_STATUS[item.status] ?? LEAVE_STATUS.pending;
                  return (
                    <div key={item.id} className="wb-leave__item">
                      <div className="wb-leave__main">
                        <div className="wb-leave__title">
                          {item.typeName}
                          <Tag bordered={false} color={meta.color}>
                            {meta.label}
                          </Tag>
                        </div>
                        <div className="wb-leave__sub">
                          {formatDayLabel(item.startDate)} ~ {formatDayLabel(item.endDate)}
                          <i>·</i>
                          {item.days} 天
                          <i>·</i>
                          {item.reason}
                          {item.status === 'pending' && item.approvalId && (
                            <>
                              <i>·</i>
                              <span>审批中，可在审批中心查看进度</span>
                            </>
                          )}
                          {item.status === 'approved' && (
                            <>
                              <i>·</i>
                              <span>已同步班表与工资扣减</span>
                            </>
                          )}
                        </div>
                      </div>
                      {item.status === 'pending' && (
                        <Popconfirm
                          title="撤回这条请假申请？"
                          okText="撤回"
                          cancelText="取消"
                          onConfirm={() => void cancel(item)}
                        >
                          <Button type="link" size="small">
                            撤回
                          </Button>
                        </Popconfirm>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <footer className="wb-card__foot">
        <span>
          待审批 {pending.length} · 今年已休 {approvedDays} 天
        </span>
        <button type="button" className="wb-link" onClick={onOpenApprovals}>
          去审批中心
        </button>
      </footer>

      <Modal
        title="申请请假"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        okText="提交审批"
        confirmLoading={busy}
        width={520}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item name="typeId" label="请假类型" rules={[{ required: true, message: '请选择请假类型' }]}>
            <Select
              placeholder="选择类型"
              options={types.map((type) => ({
                value: type.id,
                label: `${type.name} · ${ruleText(type)}${
                  type.remainingDays != null ? `（剩余 ${type.remainingDays} 天）` : ''
                }`,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="range"
            label="请假时间"
            rules={[{ required: true, message: '请选择起止日期' }]}
          >
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="period" label="请假时段（仅单日可选半天）" initialValue="full">
            <Select options={[{ value: 'full', label: '全天' }, { value: 'am', label: '上午半天' }, { value: 'pm', label: '下午半天' }]} />
          </Form.Item>
          <Form.Item name="reason" label="请假原因" rules={[{ required: true, min: 2, message: '请填写请假原因' }]}>
            <Input.TextArea rows={3} maxLength={500} showCount placeholder="简要说明请假原因" />
          </Form.Item>
          <Form.Item name="handover" label="工作交接（选填）">
            <Input placeholder="交接人 / 待跟进事项" maxLength={120} />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}
