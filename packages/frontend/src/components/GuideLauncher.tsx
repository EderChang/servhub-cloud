import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Popover, Space, Tooltip, Typography } from 'antd';
import { CompassOutlined, PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import GuideTourRunner, { type GuideTour } from './GuideTour';
import {
  GUIDE_TOURS,
  isTourSeen,
  markTourSeen,
  resetTourSeen,
  toursForPath,
} from './guided-tours';

const { Text } = Typography;

/**
 * 流程指引入口：右下角常驻「指引」按钮。
 *
 * - 首次进入某个页面：自动弹出该页第一条没看过的指引
 * - 随时可重播；也可以从这里跳到别的页面看对应流程
 * - 关闭即记为已看过，不会每次进来都打扰
 */
export default function GuideLauncher() {
  const location = useLocation();
  const navigate = useNavigate();
  const [active, setActive] = useState<GuideTour | null>(null);
  const [popOpen, setPopOpen] = useState(false);

  const currentTours = useMemo(() => toursForPath(location.pathname), [location.pathname]);

  // 首次进入自动播放（延迟一点，等页面数据和抽屉渲染完）
  useEffect(() => {
    if (currentTours.length === 0) return undefined;
    const unseen = currentTours.find((tour) => !isTourSeen(tour.key));
    if (!unseen) return undefined;
    const timer = window.setTimeout(() => {
      const firstTarget = unseen.steps[0]?.target;
      // 列表页没有详情页的控件，先别弹，免得指引卡住
      if (firstTarget && !document.querySelector(`[data-tour="${firstTarget}"]`)) return;
      setActive(unseen);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [currentTours]);

  const start = useCallback(
    (tour: GuideTour) => {
      setPopOpen(false);
      const onRoute =
        location.pathname === tour.route || location.pathname.startsWith(`${tour.route}/`);
      if (!onRoute) {
        navigate(tour.route);
        window.setTimeout(() => setActive(tour), 700);
        return;
      }
      setActive(tour);
    },
    [location.pathname, navigate],
  );

  const handleClose = useCallback(
    (finished: boolean) => {
      if (active) markTourSeen(active.key);
      setActive(null);
      void finished;
    },
    [active],
  );

  const unseenCount = GUIDE_TOURS.filter((tour) => !isTourSeen(tour.key)).length;

  const content = (
    <div style={{ width: 300 }}>
      <Text type="secondary" style={{ fontSize: 12 }}>
        跟着高亮走，点对了再继续。新同事先看「工单首次回复」。
      </Text>
      <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {GUIDE_TOURS.map((tour) => {
          const seen = isTourSeen(tour.key);
          const isCurrent = currentTours.some((item) => item.key === tour.key);
          return (
            <div
              key={tour.key}
              style={{
                border: '1px solid var(--servhub-border, #f0f0f0)',
                borderRadius: 8,
                padding: '8px 10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 500, flex: 1 }}>{tour.name}</span>
                {!seen && <Badge status="processing" />}
                {!isCurrent && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    其他页面
                  </Text>
                )}
              </div>
              {tour.description && (
                <div style={{ fontSize: 12, color: 'var(--servhub-muted-foreground)', marginTop: 2 }}>
                  {tour.description}
                </div>
              )}
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<PlayCircleOutlined />}
                  onClick={() => start(tour)}
                >
                  {seen ? '重播' : '开始'}
                </Button>
                <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
                  {tour.steps.length} 步
                </span>
                {seen && (
                  <Text
                    style={{ marginLeft: 'auto', fontSize: 11, cursor: 'pointer' }}
                    type="secondary"
                    onClick={() => {
                      resetTourSeen(tour.key);
                      setPopOpen(false);
                      window.setTimeout(() => setActive(tour), 200);
                    }}
                  >
                    重置进度
                  </Text>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 10, textAlign: 'right' }}>
        <Text
          type="secondary"
          style={{ fontSize: 11, cursor: 'pointer' }}
          onClick={() => {
            resetTourSeen();
            setPopOpen(false);
          }}
        >
          <ReloadOutlined /> 全部重置（下次进页面重新自动提示）
        </Text>
      </div>
    </div>
  );

  return (
    <>
      <Popover
        open={popOpen}
        onOpenChange={setPopOpen}
        trigger="click"
        placement="topRight"
        title="流程指引"
        content={content}
      >
        <Tooltip title={popOpen ? undefined : '流程指引（不知道下一步点哪儿时看这里）'} placement="left">
          <Button
            type="primary"
            shape="circle"
            size="large"
            aria-label="流程指引"
            icon={<CompassOutlined />}
            style={{
              position: 'fixed',
              right: 24,
              // 放在「在线求助」面板（bottom:84）下方，避免展开时被压住
              bottom: 24,
              zIndex: 2000,
              boxShadow: '0 6px 16px rgba(22,119,255,0.35)',
            }}
          />
        </Tooltip>
      </Popover>

      <GuideTourRunner tour={active} onClose={handleClose} />
    </>
  );
}
