import { useEffect, useState } from 'react';
import { Alert, Button, Image, Modal, Space, Typography, Upload, message } from 'antd';
import { CameraOutlined, LoginOutlined, LogoutOutlined } from '@ant-design/icons';
import { workbenchApi, type WorkbenchHr } from '../../api';
import { compressImage, pickClipboardImage } from './images';
import { formatClock, formatMinutes } from './format';

interface ClockModalProps {
  open: boolean;
  hr: WorkbenchHr | null;
  onClose: () => void;
  onDone: () => void;
}

/**
 * 打卡弹窗：原员工门户的打卡能力搬进工作台。
 * 保留「截图 + 定位」的取证要求（截图存数据库，定位按后台设置决定是否必填）。
 */
export default function ClockModal({ open, hr, onClose, onDone }: ClockModalProps) {
  const [image, setImage] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // 考勤设置「打卡必须上传截图」关闭时，可不带截图直接打卡
  const requireImage = hr?.settings?.requireClockImage !== false;

  useEffect(() => {
    if (!open) {
      setImage(undefined);
      return;
    }
    const paste = (event: ClipboardEvent) => {
      const file = pickClipboardImage(event);
      if (!file) return;
      event.preventDefault();
      void receive(file);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [open]);

  const receive = async (file: File) => {
    try {
      setImage(await compressImage(file, { maxSize: 1000, maxLength: 480_000 }));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '图片处理失败');
    }
  };

  const locate = async (): Promise<GeolocationCoordinates | null> => {
    if (!navigator.geolocation) {
      if (hr?.settings.requireLocation) throw new Error('当前浏览器不支持定位');
      return null;
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve(position.coords),
        (error) =>
          hr?.settings.requireLocation ? reject(new Error(error.message)) : resolve(null),
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
      );
    });
  };

  const submit = async (action: 'in' | 'out') => {
    if (requireImage && !image) {
      message.error('请先上传或粘贴打卡截图');
      return;
    }
    setBusy(true);
    try {
      const coords = await locate();
      await workbenchApi.clock({
        action,
        ...(image ? { image } : {}),
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        accuracy: coords?.accuracy,
      });
      setImage(undefined);
      message.success(action === 'in' ? '上班打卡成功' : '下班打卡成功');
      onDone();
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '打卡失败');
    } finally {
      setBusy(false);
    }
  };

  /** 补传截图：系统签到不采集照片，这里把照片补到今天已有的考勤会话上 */
  const retake = async (action: 'in' | 'out') => {
    if (!image) {
      message.error('请先上传或粘贴打卡截图');
      return;
    }
    setBusy(true);
    try {
      await workbenchApi.retakeImage({ action, image });
      setImage(undefined);
      message.success(action === 'in' ? '上班截图已补传' : '下班截图已补传');
      onDone();
      onClose();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '补传失败');
    } finally {
      setBusy(false);
    }
  };

  const today = hr?.today;
  const schedule = today?.schedule;
  const canCheckIn = !today?.checkedIn;
  const canCheckOut = Boolean(today?.checkedIn) && !today?.online;

  return (
    <Modal
      title="打卡"
      open={open}
      onCancel={onClose}
      footer={null}
      width={520}
      destroyOnClose
    >
      {!hr?.hasEmployee ? (
        <Alert
          type="warning"
          showIcon
          message="尚未绑定员工档案"
          description="当前账号还没有在职员工档案，无法打卡。请联系管理员在「人事管理 → 员工档案」中把账号与员工绑定。"
        />
      ) : (
        <>
          <div className="wb-clock__head">
            <div>
              <div className="wb-clock__shift">
                {schedule ? (
                  <>
                    <span className="wb-clock__shift-dot" style={{ background: schedule.color }} />
                    {schedule.shiftName}
                    {schedule.startTime && schedule.endTime && (
                      <span className="wb-clock__shift-time">
                        {schedule.startTime} - {schedule.endTime}
                      </span>
                    )}
                  </>
                ) : (
                  '今日未排班'
                )}
              </div>
              <div className="wb-clock__meta">
                上班 {today?.checkInAt ? formatClock(today.checkInAt) : '未打卡'} · 下班{' '}
                {today?.checkOutAt ? formatClock(today.checkOutAt) : '未打卡'} · 今日已计{' '}
                {formatMinutes(today?.minutes ?? 0)}
              </div>
            </div>
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              {requireImage && today?.checkedIn && !today.hasCheckInImage && (
                <span className="wb-clock__late" style={{ background: 'var(--servhub-warning, #ffd000)' }}>
                  缺上班截图
                </span>
              )}
              {requireImage && today?.checkedIn && !today.online && !today.hasCheckOutImage && (
                <span className="wb-clock__late" style={{ background: 'var(--servhub-warning, #ffd000)' }}>
                  缺下班截图
                </span>
              )}
              {today?.late && <span className="wb-clock__late">迟到</span>}
            </span>
          </div>

          <div className="wb-clock__uploader">
            {image ? (
              <div className="wb-clock__preview">
                <Image src={image} width={220} />
                <Button type="link" size="small" onClick={() => setImage(undefined)}>
                  重新上传
                </Button>
              </div>
            ) : (
              <Upload
                accept="image/png,image/jpeg,image/webp"
                showUploadList={false}
                beforeUpload={(file) => {
                  void receive(file);
                  return false;
                }}
              >
                <button type="button" className="wb-clock__dropzone">
                  <CameraOutlined />
                  <span>上传打卡截图{requireImage ? '（必填）' : '（选填）'}</span>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {requireImage
                      ? '也可以直接 Ctrl/⌘ + V 粘贴；当前考勤设置要求打卡必须上传截图'
                      : '也可以直接 Ctrl/⌘ + V 粘贴；当前考勤设置未要求必须上传截图，可直接打卡'}
                  </Typography.Text>
                </button>
              </Upload>
            )}
          </div>

          {hr.settings.requireLocation && (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 12 }}
              message={`打卡需要授权定位（考勤半径 ${hr.settings.radius} 米）`}
            />
          )}

          <Space style={{ marginTop: 16, width: '100%', justifyContent: 'flex-end' }}>
            <Button icon={<LoginOutlined />} loading={busy} disabled={!canCheckIn} onClick={() => void submit('in')}>
              上班打卡
            </Button>
            <Button
              icon={<LogoutOutlined />}
              loading={busy}
              disabled={!canCheckOut}
              onClick={() => void submit('out')}
            >
              下班打卡
            </Button>
            {today?.checkedIn && !today.hasCheckInImage && (
              <Button loading={busy} onClick={() => void retake('in')}>
                补传上班截图
              </Button>
            )}
            {today?.checkedIn && !today.online && !today.hasCheckOutImage && (
              <Button loading={busy} onClick={() => void retake('out')}>
                补传下班截图
              </Button>
            )}
          </Space>
        </>
      )}
    </Modal>
  );
}
