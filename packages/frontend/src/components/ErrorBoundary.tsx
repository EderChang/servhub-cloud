import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, Result, Button, Typography } from 'antd';
import { translate } from '../i18n';

const { Text, Paragraph } = Typography;

/** React 生产构建的压缩错误码 → 人话解释（遇到新的码再补） */
const REACT_ERROR_HINTS: Record<string, string> = {
  '300': '组件渲染返回了 undefined / null 以外的非法值（常见于条件渲染漏写 return 或返回了非 JSX 值）',
  '301': '组件类型非法（渲染了一个未定义的组件）',
  '307': 'Hooks 的执行顺序在两次渲染之间发生了变化',
  '310': '本次渲染比上一次渲染执行了更多 Hooks —— 通常是 Hook 被放在了提前 return 之后、条件分支或循环里',
  '321': '在组件外或回调（非渲染环境）中调用了 Hook',
  '185': 'JSX 最大嵌套深度超限（常见于组件自引用或数据成环）',
  '418': '服务端与客户端渲染内容不一致（hydration）',
  '423': 'hydration 时出错',
  '425': 'hydration 尚未完成就有交互',
};

function decodeReactError(message: string): string | null {
  const m = message.match(/Minified React error #(\d+)/);
  if (!m) return null;
  return REACT_ERROR_HINTS[m[1]] ?? null;
}

interface Props {
  children: ReactNode;
}
interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      const message = this.state.error?.message ?? translate('未知错误');
      const hint = decodeReactError(message);
      return (
        <Result
          status="error"
          title={translate('页面渲染出错')}
          subTitle={message}
          extra={[
            <Button key="reload" type="primary" onClick={() => window.location.reload()}>
              {translate('刷新页面')}
            </Button>,
            <Button key="reset" onClick={() => this.setState({ hasError: false, error: null })}>
              {translate('重试')}
            </Button>,
          ]}
        >
          {hint && (
            <Alert
              type="warning"
              showIcon
              style={{ textAlign: 'left', marginTop: 8 }}
              message={translate('可能的原因')}
              description={hint}
            />
          )}
          <Paragraph type="secondary" style={{ marginTop: 12, fontSize: 12, textAlign: 'left' }}>
            {translate('请把上面的完整错误信息截图发给管理员/助手，可直接定位问题。')}
          </Paragraph>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {new Date().toLocaleString('zh-CN')}
          </Text>
        </Result>
      );
    }
    return this.props.children;
  }
}
