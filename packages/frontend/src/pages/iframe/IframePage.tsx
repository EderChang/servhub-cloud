import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Progress,
  Result,
  Space,
  Spin,
  Tooltip,
  Upload,
  message,
} from 'antd';
import {
  CloseCircleOutlined,
  DownloadOutlined,
  ExportOutlined,
  FullscreenOutlined,
  LoginOutlined,
  ReloadOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  embedApi,
  recordsApi,
  settingsApi,
  type IframePageSetting,
} from '../../api';
import { normalizeNavigationSettings } from '../../navigation/config';
import { useAuthStore } from '../../stores/auth';
import { iframePermissionKey } from '../../permissions/catalog';
import { tabStore } from '../../components/PageTabs';

const SANDBOX_PERMISSIONS = [
  'allow-downloads',
  'allow-forms',
  'allow-modals',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-same-origin',
  'allow-scripts',
].join(' ');

// embed-proxy 代理时不给 allow-same-origin：iframe URL 与主站同域，
// 若同时允许 same-origin + scripts，第三方页面可访问主站 localStorage，
// 干扰主站登录态。embed-proxy 在服务端维护 Cookie，不需要浏览器同域。
const SANDBOX_PROXY_PERMISSIONS = [
  'allow-downloads',
  'allow-forms',
  'allow-modals',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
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
  const [frameSrc, setFrameSrc] = useState('');
  const [usingProxy, setUsingProxy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const hasRole = useAuthStore((state) => state.hasRole);
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const user = useAuthStore((state) => state.user);
  const isAdmin = hasRole('admin');

  useEffect(() => {
    let active = true;
    setLoadingConfig(true);
    setLoadingFrame(true);
    setLoadFailed(false);
    setPage(null);
    setFrameSrc('');
    setUsingProxy(false);
    void (async () => {
      try {
        const value = await settingsApi.getNavigation();
        if (!active) return;
        const config = normalizeNavigationSettings(value);
        const matched = config.iframePages.find((item) => item.key === pageKey && item.enabled) ?? null;
        setPage(matched);
        if (!matched) return;
        const configuredTitle = matched.name?.trim() || getHostname(matched.url) || '第三方页面';
        tabStore.setPathLabel(`/iframe/${matched.key}`, configuredTitle);
        try {
          const session = await embedApi.createSession(matched.key);
          if (!active) return;
          setUsingProxy(session.proxied);
          setFrameSrc(session.url);
        } catch {
          // createSession 失败时回退到直接嵌入
          if (!active) return;
          setUsingProxy(false);
          setFrameSrc(matched.url);
        }
      } catch {
        if (!active) return;
        setLoadFailed(true);
        setLoadingFrame(false);
      } finally {
        if (active) setLoadingConfig(false);
      }
    })();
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
    if (!page || !frameSrc || !loadingFrame) return;
    const timeout = window.setTimeout(() => {
      setLoadingFrame(false);
      setLoadFailed(true);
    }, 15000);
    return () => window.clearTimeout(timeout);
  }, [frameSrc, frameVersion, loadingFrame, page]);

  // Excel 导入（模板由系统按目标实体字段生成）
  const [importing, setImporting] = useState(false);
  const [importPercent, setImportPercent] = useState(0);
  const importController = useRef<AbortController | null>(null);

  const downloadTemplate = async (entityName: string) => {
    try {
      const blob = await recordsApi.importTemplate(entityName);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${entityName}_导入模板.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // 请求层已提示
    }
  };

  const importExcel = async (entityName: string, file: File) => {
    setImporting(true);
    setImportPercent(0);
    const controller = new AbortController();
    importController.current = controller;
    try {
      const result = await recordsApi.import(entityName, file, {
        signal: controller.signal,
        onProgress: (loaded, total) => {
          setImportPercent(total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0);
        },
      });
      setImportPercent(100);
      message.success(result.message || `已导入 ${result.count} 条记录`);
      await reloadFrame();
    } catch (error) {
      if (!controller.signal.aborted) {
        message.error((error as { message?: string }).message || '导入失败');
      }
    } finally {
      importController.current = null;
      setImporting(false);
      setImportPercent(0);
    }
  };

  const reloadFrame = async () => {
    if (!page) return;
    setLoadingFrame(true);
    setLoadFailed(false);
    try {
      const session = await embedApi.createSession(page.key);
      setUsingProxy(session.proxied);
      setFrameSrc(session.url);
    } catch {
      setUsingProxy(false);
      setFrameSrc(page.url);
    }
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
        height: '100%',
        minHeight: 360,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        border: 0,
        borderRadius: 0,
        background: '#fff',
      }}
    >
      {loadFailed && (
        <Alert
          type="warning"
          showIcon
          message="嵌入页面响应较慢或拒绝嵌入"
          description={usingProxy
            ? '隔离兼容模式加载失败，请检查目标地址、服务器外网访问能力或目标站点登录要求。'
            : '目标页面加载失败，可在系统设置中强制开启兼容嵌入模式。'}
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
        {frameSrc && (
          <iframe
            ref={frameRef}
            key={`${page.key}-${frameVersion}`}
            title={page.name}
            src={frameSrc}
            sandbox={usingProxy ? SANDBOX_PROXY_PERMISSIONS : page.sandbox ? SANDBOX_PERMISSIONS : undefined}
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
        )}
        <Space
          size={6}
          style={{
            position: 'absolute',
            right: 16,
            bottom: 16,
            zIndex: 3,
            padding: 6,
            borderRadius: 10,
            background: 'var(--servhub-card, #fff)',
            color: 'var(--servhub-foreground, rgba(0,0,0,0.88))',
            border: '1px solid var(--servhub-border, rgba(0,0,0,0.08))',
            boxShadow:
              '0 6px 24px rgba(0,0,0,0.18)',
            backdropFilter: 'blur(6px)',
          }}
        >
          <Badge status={loadingFrame ? 'processing' : loadFailed ? 'error' : 'success'} />
          <Tooltip title={`聚焦 ${page.name}（${hostname}）`}><Button size="small" type="text" icon={<LoginOutlined />} onClick={() => frameRef.current?.focus()} /></Tooltip>
          {page.importEntity && (
            <>
              <Tooltip title={`下载「${page.importEntity}」导入模板`}>
                <Button
                  size="small"
                  type="text"
                  icon={<DownloadOutlined />}
                  onClick={() => void downloadTemplate(page.importEntity as string)}
                />
              </Tooltip>
              <Upload
                accept=".xlsx,.xls"
                showUploadList={false}
                customRequest={({ file, onSuccess, onError }) => {
                  void importExcel(page.importEntity as string, file as File)
                    .then(() => onSuccess?.({}))
                    .catch((error) => onError?.(error as Error));
                }}
              >
                <Tooltip title={`导入 Excel 到「${page.importEntity}」`}>
                  <Button size="small" type="text" icon={<UploadOutlined />} loading={importing} />
                </Tooltip>
              </Upload>
              {importing && (
                <>
                  <Progress
                    percent={importPercent}
                    size="small"
                    style={{ width: 90, marginBottom: 0 }}
                    showInfo
                  />
                  <Tooltip title="取消导入">
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<CloseCircleOutlined />}
                      onClick={() => importController.current?.abort()}
                    />
                  </Tooltip>
                </>
              )}
            </>
          )}
          <Tooltip title="刷新"><Button size="small" type="text" icon={<ReloadOutlined />} onClick={reloadFrame} /></Tooltip>
          {page.allowFullscreen && <Tooltip title="全屏"><Button size="small" type="text" icon={<FullscreenOutlined />} onClick={requestFullscreen} /></Tooltip>}
          <Tooltip title="兼容性备用：在新窗口打开"><Button size="small" type="text" icon={<ExportOutlined />} href={page.url} target="_blank" rel="noopener noreferrer" /></Tooltip>
        </Space>
      </div>
    </div>
  );
}
