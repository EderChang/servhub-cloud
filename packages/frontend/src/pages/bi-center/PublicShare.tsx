import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, Input, Spin, Switch } from 'antd';
import {
  FullscreenOutlined,
  LockOutlined,
  ReloadOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { biCenterApi, errorText } from '../../api/biCenter';
import type { PublicSharePayload } from './types';
import { formatTime } from './format';
import BoardRenderer from './BoardRenderer';

type Phase = 'loading' | 'password' | 'error' | 'ready';

export default function PublicShare() {
  const { token } = useParams<{ token: string }>();
  const [phase, setPhase] = useState<Phase>('loading');
  const [payload, setPayload] = useState<PublicSharePayload | null>(null);
  const [password, setPassword] = useState('');
  const [input, setInput] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const requestSeq = useRef(0);

  const load = useCallback(async (pwd?: string) => {
    if (!token) {
      setPhase('error');
      setErrorMsg('分享链接不完整');
      return;
    }
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    try {
      const res = await biCenterApi.publicAccess(token, pwd);
      if (seq !== requestSeq.current) return;
      if (res.shared && res.content) {
        setPayload(res);
        setPassword(pwd ?? '');
        setPasswordError('');
        setPhase('ready');
        setAutoRefresh(res.kind === 'screen');
      } else {
        setPayload(null);
        setPasswordError(res.passwordError ? '访问密码不正确，请重新输入' : '');
        setPhase('password');
      }
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setErrorMsg(errorText(e, '分享链接无法访问'));
      setPhase('error');
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (phase !== 'ready' || !autoRefresh) return undefined;
    const timer = window.setInterval(() => setRefreshKey((key) => key + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [phase, autoRefresh]);

  const submitPassword = async () => {
    const value = input.trim();
    if (!value) {
      setPasswordError('请输入访问密码');
      return;
    }
    setSubmitting(true);
    setPasswordError('');
    await load(value);
    setSubmitting(false);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => undefined);
    } else {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  };

  if (phase === 'loading') {
    return (
      <div className="bic-public">
        <div className="bic-public-gate">
          <Spin size="large" tip="正在加载分享内容..." />
        </div>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="bic-public">
        <div className="bic-public-bar">
          <div className="bic-public-brand">
            <span className="bic-public-brand-mark" />
            <span className="bic-public-title">BI 数据分享</span>
          </div>
          <span className="bic-public-meta">客策 ServHub</span>
        </div>
        <div className="bic-public-gate">
          <div className="bic-public-gate-card">
            <div className="bic-public-gate-title">
              <WarningOutlined style={{ color: 'var(--bic-danger)' }} />
              分享链接无法访问
            </div>
            <p className="bic-public-gate-desc">
              {errorMsg || '该分享链接可能已停用、已过期或不存在。'}
              <br />
              请联系分享者确认链接状态，或获取新的分享链接。
            </p>
            <Button type="primary" onClick={() => load(password || undefined)}>重新加载</Button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'password') {
    return (
      <div className="bic-public">
        <div className="bic-public-bar">
          <div className="bic-public-brand">
            <span className="bic-public-brand-mark" />
            <span className="bic-public-title">BI 数据分享</span>
          </div>
          <span className="bic-public-meta">客策 ServHub</span>
        </div>
        <div className="bic-public-gate">
          <div className="bic-public-gate-card">
            <div className="bic-public-gate-title">
              <LockOutlined style={{ color: 'var(--bic-primary)' }} />
              此分享已加密
            </div>
            <p className="bic-public-gate-desc">请输入分享者提供的访问密码后查看看板内容。</p>
            <Input.Password
              size="large"
              value={input}
              onChange={(e) => { setInput(e.target.value); if (passwordError) setPasswordError(''); }}
              onPressEnter={submitPassword}
              placeholder="请输入访问密码"
              autoFocus
              maxLength={32}
            />
            {passwordError && <div className="bic-public-gate-error">{passwordError}</div>}
            <Button type="primary" size="large" block loading={submitting} onClick={submitPassword}>
              查看分享内容
            </Button>
            <div className="bic-public-gate-foot">
              <span>密码由分享者设置</span>
              <span>客策 ServHub · BI 数据分享</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!payload || !payload.content) {
    return null;
  }

  return (
    <div className="bic-public">
      <div className="bic-public-bar">
        <div className="bic-public-brand">
          <span className="bic-public-brand-mark" />
          <span className="bic-public-title">{payload.name || 'BI 数据分享'}</span>
          <span className={`bic-tag${payload.kind === 'screen' ? ' is-green' : ' is-primary'}`}>
            {payload.kind === 'screen' ? '数据大屏' : '仪表板'}
          </span>
        </div>
        <div className="bic-public-meta">
          {payload.publishedAt ? `发布于 ${formatTime(payload.publishedAt)}` : ''}
          {payload.version ? ` · v${payload.version}` : ''}
        </div>
        <div className="bic-public-actions">
          <span className="bic-public-meta" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            60 秒自动刷新
            <Switch size="small" checked={autoRefresh} onChange={setAutoRefresh} />
          </span>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => setRefreshKey((key) => key + 1)}>刷新数据</Button>
          {'fullscreenEnabled' in document && (
            <Button size="small" icon={<FullscreenOutlined />} onClick={toggleFullscreen}>全屏</Button>
          )}
        </div>
      </div>
      <div className={`bic-public-body${payload.kind === 'screen' ? ' is-flush' : ''}`}>
        <BoardRenderer
          content={payload.content}
          width={payload.width || 1440}
          height={payload.height || 900}
          themeKey={payload.theme}
          background={payload.background || undefined}
          shareToken={token}
          sharePassword={password}
          refreshKey={refreshKey}
        />
      </div>
      <div className="bic-public-meta" style={{ textAlign: 'center', padding: '0 16px 16px' }}>
        本页面为只读分享，数据来源于看板发布时的查询配置 · 客策 ServHub BI 中心
      </div>
    </div>
  );
}
