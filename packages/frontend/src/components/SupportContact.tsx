import { GlobalOutlined, PhoneOutlined, WechatOutlined } from '@ant-design/icons';
import type { CSSProperties } from 'react';
import { SUPPORT_CONTACT } from '../constants/contact';
import { useI18n } from '../i18n';

interface SupportContactProps {
  compact?: boolean;
  style?: CSSProperties;
  className?: string;
}

/** 授权与技术支持联系方式条：微信 / 电话 / 网站 */
export default function SupportContact({ compact = false, style, className }: SupportContactProps) {
  const { t } = useI18n();
  return (
    <div
      className={`support-contact${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <span className="support-contact__title">{t('授权与技术支持')}</span>
      <span className="support-contact__item">
        <WechatOutlined />
        <span>{t('微信：')}{SUPPORT_CONTACT.wechat}</span>
      </span>
      <span className="support-contact__item">
        <PhoneOutlined />
        <a href={`tel:${SUPPORT_CONTACT.phone}`}>{SUPPORT_CONTACT.phone}</a>
      </span>
      <span className="support-contact__item">
        <GlobalOutlined />
        <a href={SUPPORT_CONTACT.website} target="_blank" rel="noopener noreferrer">
          {SUPPORT_CONTACT.website}
        </a>
      </span>
    </div>
  );
}
