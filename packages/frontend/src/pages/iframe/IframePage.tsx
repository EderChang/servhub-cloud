import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Result,
  Space,
  Spin,
  Tooltip,
  Typography,
} from 'antd';
import {
  ExportOutlined,
  FullscreenOutlined,
  GlobalOutlined,
  LoginOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  settingsApi,
  type IframePageSetting,
} from '../../api';
import { normalizeNavigationSettings } from '../../navigation/config';
import { useAuthStore } from '../../stores/auth';
import { iframePermissionKey } from '../../permissions/catalog';

const { Text, Title } = Typography;

const SANDBOX_PERMISSIONS = [
  'allow-downloads',
  'allow-forms',
  'allow-modals',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-same-origin',
  'allow-scripts',
].join(' ');

function getHostname(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export default function IframePage() {
  const { pageKey } = useParams<{ pageKey: string }>();
  const [page, setPage] = useState<IframePageSetting | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [loadingFrame, setLoadingFrame] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [frameVersion, setFrameVersion] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const hasRole = useAuthStore((state) => state.hasRole);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const user = useAuthStore((state) => state.user);
  const isAdmin = hasRole('admin');

  useEffect(() => {
    let active = true;
    setLoadingConfig(true);
    settingsApi
      .getNavigation()
      .then((value) => {
        if (!active) return;
        const config = normalizeNavigationSettings(value);
        setPage(
          config.iframePages.find(
            (item) => item.key === pageKey && item.enabled,
          ) ?? null,
        );
      })
      .catch(() => {
        if (active) setPage(null);
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, [pageKey]);

  const hostname = useMemo(() => (page ? getHostname(page.url) : ''), [page]);

  const canAccess = useMemo(() => {
    if (!page || isAdmin) return true;
    if (!hasPermission(iframePermissionKey(page.key), 'read')) return false;
    if (page.accessMode === 'admin' || page.adminOnly) return false;
    if (page.accessMode === 'roles') {
      return page.allowedRoles.some((role) => user?.roles?.includes(role));
    }
    return true;
  }, [hasPermission, isAdmin, page, user?.roles]);

  useEffect(() => {
    if (!page || !loadingFrame) return;
    const timeout = window.setTimeout(() => {
      setLoadingFrame(false);
      setLoadFailed(true);
    }, 15000);
    return () => window.clearTimeout(timeout);
  }, [frameVersion, loadingFrame, page]);

  const reloadFrame = () => {
    setLoadingFrame(true);
    setLoadFailed(false);
    setFrameVersion((version) => version + 1);
  };

  const requestFullscreen = async () => {
    if (containerRef.current?.requestFullscreen) {
      await containerRef.current.requestFullscreen();
    }
  };

  if (loadingConfig) {
    return (
      <div
        style={{
          minHeight: 'calc(100vh - 96px)',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <Spin size="large" />
      </div>
    );
  }

  if (!page) {
    return <Result status="404" title="页面不存在或已停用" />;
  }

  if (!canAccess) {
    return <Result status="403" title="无权访问该页面" />;
  }

  return (
    <div
      ref={containerRef}
      style={{
        height: 'calc(100vh - 96px)',
        minHeight: 480,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        border: '1px solid #e5e7eb',
        borderRadius: 6,
        background: '#fff',
      }}
    >
      <div
        style={{
          minHeight: 56,
          padding: '8px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          borderBottom: '1px solid #f0f0f0',
          flexShrink: 0,
        }}
      >
        <Space size={10}>
          <GlobalOutlined style={{ color: '#1677ff', fontSize: 18 }} />
          <div>
            <Title level={5} style={{ margin: 0 }}>
              {page.name}
            </Title>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {hostname}
            </Text>
          </div>
        </Space>
        <Space>
          <Badge
            status={loadingFrame ? 'processing' : loadFailed ? 'error' : 'success'}
            text={loadingFrame ? '正在加载' : loadFailed ? '加载异常' : '已加载'}
          />
          <Tooltip title="将键盘焦点移入嵌入页面">
            <Button
              aria-label="进入嵌入页面"
              icon={<LoginOutlined />}
              onClick={() => frameRef.current?.focus()}
            />
          </Tooltip>
          <Tooltip title="刷新嵌入页面">
            <Button icon={<ReloadOutlined />} onClick={reloadFrame} />
          </Tooltip>
          {page.allowFullscreen && (
            <Tooltip title="全屏">
              <Button icon={<FullscreenOutlined />} onClick={requestFullscreen} />
            </Tooltip>
          )}
          <Button
            icon={<ExportOutlined />}
            href={page.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            新窗口打开
          </Button>
        </Space>
      </div>

      {loadFailed && (
        <Alert
          type="warning"
          showIcon
          message="嵌入页面响应较慢或拒绝嵌入"
          description="可以重新加载，或在新窗口中直接访问原页面。"
          action={(
            <Button
              size="small"
              icon={<ExportOutlined />}
              href={page.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              新窗口打开
            </Button>
          )}
          closable
          onClose={() => setLoadFailed(false)}
        />
      )}

      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        {loadingFrame && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              display: 'grid',
              placeItems: 'center',
              background: '#fff',
            }}
          >
            <Spin size="large" />
          </div>
        )}
        <iframe
          ref={frameRef}
          key={`${page.key}-${frameVersion}`}
          title={page.name}
          src={page.url}
          sandbox={page.sandbox ? SANDBOX_PERMISSIONS : undefined}
          allowFullScreen={page.allowFullscreen}
          allow="clipboard-read; clipboard-write; fullscreen"
          tabIndex={0}
          aria-label={`${page.name}嵌入页面`}
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setLoadingFrame(false)}
          onError={() => {
            setLoadingFrame(false);
            setLoadFailed(true);
          }}
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            border: 0,
            background: '#fff',
          }}
        />
      </div>
    </div>
  );
}
