interface Props {
  type: string;
  size?: number;
}

/** 图表类型小图标：统一 32×32 视窗，随文字颜色着色（currentColor） */
export default function ChartTypeIcon({ type, size = 26 }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="bic-chart-type-icon"
    >
      {renderGlyph(type)}
    </svg>
  );
}

function renderGlyph(type: string) {
  switch (type) {
    case 'indicator':
      return (
        <>
          <rect x="4" y="5" width="11" height="3" rx="1" fill="currentColor" opacity="0.4" />
          <rect x="4" y="11" width="21" height="8" rx="1.5" fill="currentColor" />
          <rect x="4" y="22" width="15" height="3" rx="1" fill="currentColor" opacity="0.3" />
          <rect x="22" y="22" width="6" height="3" rx="1" fill="currentColor" opacity="0.55" />
        </>
      );
    case 'table':
      return (
        <>
          <rect x="4" y="5" width="24" height="22" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
          <rect x="4" y="5" width="24" height="6" rx="1.5" fill="currentColor" opacity="0.75" />
          <path d="M4 17h24M12 11v16M21 11v16" stroke="currentColor" strokeWidth="1.2" opacity="0.5" />
        </>
      );
    case 'pivot':
      return (
        <>
          <rect x="4" y="5" width="24" height="22" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
          <rect x="4" y="5" width="24" height="6" fill="currentColor" opacity="0.7" />
          <rect x="4" y="11" width="7" height="16" fill="currentColor" opacity="0.35" />
          <path d="M11 11v16M19 11v16M4 19h24" stroke="currentColor" strokeWidth="1.1" opacity="0.5" />
          <rect x="21" y="12.5" width="5" height="4.5" fill="currentColor" opacity="0.75" />
          <rect x="13" y="20.5" width="4.5" height="4.5" fill="currentColor" opacity="0.45" />
        </>
      );
    case 'bar':
      return (
        <>
          <path d="M5 27h22" stroke="currentColor" strokeWidth="1.6" opacity="0.45" strokeLinecap="round" />
          <rect x="7" y="15" width="4.6" height="12" rx="1" fill="currentColor" opacity="0.55" />
          <rect x="14" y="9" width="4.6" height="18" rx="1" fill="currentColor" />
          <rect x="21" y="12" width="4.6" height="15" rx="1" fill="currentColor" opacity="0.75" />
        </>
      );
    case 'bar-horizontal':
      return (
        <>
          <path d="M5 5v22" stroke="currentColor" strokeWidth="1.6" opacity="0.45" strokeLinecap="round" />
          <rect x="7" y="7" width="12" height="4.6" rx="1" fill="currentColor" opacity="0.55" />
          <rect x="7" y="13.7" width="19" height="4.6" rx="1" fill="currentColor" />
          <rect x="7" y="20.4" width="15" height="4.6" rx="1" fill="currentColor" opacity="0.75" />
        </>
      );
    case 'bar-stack':
      return (
        <>
          <path d="M5 27h22" stroke="currentColor" strokeWidth="1.6" opacity="0.45" strokeLinecap="round" />
          <rect x="7" y="17" width="5" height="10" fill="currentColor" opacity="0.4" />
          <rect x="7" y="11" width="5" height="6" fill="currentColor" opacity="0.8" />
          <rect x="14" y="19" width="5" height="8" fill="currentColor" opacity="0.4" />
          <rect x="14" y="8" width="5" height="11" fill="currentColor" opacity="0.8" />
          <rect x="21" y="15" width="5" height="12" fill="currentColor" opacity="0.4" />
          <rect x="21" y="10" width="5" height="5" fill="currentColor" opacity="0.8" />
        </>
      );
    case 'line':
      return (
        <>
          <path d="M5 5v22h22" stroke="currentColor" strokeWidth="1.5" opacity="0.35" strokeLinecap="round" />
          <path d="M7 21l5-6 5 3 5-9 4 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="12" cy="15" r="1.8" fill="currentColor" />
          <circle cx="22" cy="9" r="1.8" fill="currentColor" />
        </>
      );
    case 'area':
      return (
        <>
          <path d="M5 5v22h22" stroke="currentColor" strokeWidth="1.5" opacity="0.35" strokeLinecap="round" />
          <path d="M7 24l5-9 5 4 5-7 4 3v9H7z" fill="currentColor" opacity="0.25" />
          <path d="M7 24l5-9 5 4 5-7 4 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'pie':
      return (
        <>
          <path d="M15 5a11 11 0 1 0 12 12H15V5z" fill="currentColor" opacity="0.35" />
          <path d="M18 4a11 11 0 0 1 10 10H18V4z" fill="currentColor" />
          <path d="M15 5v12h12A11 11 0 0 0 15 5z" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.6" />
        </>
      );
    case 'ring':
      return (
        <>
          <circle cx="16" cy="16" r="9.5" stroke="currentColor" strokeWidth="5" opacity="0.22" />
          <path d="M16 6.5a9.5 9.5 0 0 1 9.2 7.2" stroke="currentColor" strokeWidth="5" strokeLinecap="butt" />
          <path d="M16 25.5a9.5 9.5 0 0 1-9.2-7.2" stroke="currentColor" strokeWidth="5" opacity="0.65" />
        </>
      );
    case 'rose':
      return (
        <>
          <path d="M16 16V5a11 11 0 0 1 9 4.2L16 16z" fill="currentColor" />
          <path d="M16 16l9-6.8A11 11 0 0 1 27 16h-11z" fill="currentColor" opacity="0.3" />
          <path d="M16 16h11a11 11 0 0 1-6.5 10L16 16z" fill="currentColor" opacity="0.7" />
          <path d="M16 16l4.5 10A11 11 0 0 1 5 16h11z" fill="currentColor" opacity="0.45" />
          <path d="M16 16L5 16a11 11 0 0 1 4-8.2L16 16z" fill="currentColor" opacity="0.6" />
        </>
      );
    case 'scatter':
      return (
        <>
          <path d="M5 5v22h22" stroke="currentColor" strokeWidth="1.5" opacity="0.35" strokeLinecap="round" />
          <circle cx="10" cy="21" r="2.4" fill="currentColor" opacity="0.55" />
          <circle cx="14" cy="13" r="3" fill="currentColor" />
          <circle cx="20" cy="18" r="2.3" fill="currentColor" opacity="0.75" />
          <circle cx="23" cy="9" r="2.6" fill="currentColor" opacity="0.45" />
          <circle cx="25" cy="21" r="1.8" fill="currentColor" opacity="0.6" />
        </>
      );
    case 'radar':
      return (
        <>
          <path d="M16 4l11 8-4.2 13h-13.6L5 12l11-8z" stroke="currentColor" strokeWidth="1.4" opacity="0.4" fill="none" />
          <path d="M16 16V4M16 16l11-4M16 16l6.8 9M16 16l-6.8 9M16 16L5 12" stroke="currentColor" strokeWidth="1" opacity="0.35" />
          <path d="M16 8l6 4.4-2.3 7.1h-7.4L10 12.4 16 8z" fill="currentColor" opacity="0.3" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        </>
      );
    case 'funnel':
      return (
        <>
          <path d="M5 5h22l-5.5 6H10.5L5 5z" fill="currentColor" />
          <path d="M10.5 11h11l-3.5 6h-4l-3.5-6z" fill="currentColor" opacity="0.72" />
          <path d="M14 17h4l-1.2 9h-1.6L14 17z" fill="currentColor" opacity="0.45" />
        </>
      );
    case 'gauge':
      return (
        <>
          <path d="M5 19a11 11 0 0 1 22 0" stroke="currentColor" strokeWidth="4" opacity="0.22" strokeLinecap="round" />
          <path d="M5 19a11 11 0 0 1 14-10.2" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
          <path d="M16 19l6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="16" cy="19" r="2.2" fill="currentColor" />
          <path d="M8 24h16" stroke="currentColor" strokeWidth="1.6" opacity="0.4" strokeLinecap="round" />
        </>
      );
    case 'combination':
      return (
        <>
          <path d="M5 27h22" stroke="currentColor" strokeWidth="1.6" opacity="0.45" strokeLinecap="round" />
          <rect x="7" y="17" width="4.4" height="10" rx="1" fill="currentColor" opacity="0.45" />
          <rect x="14" y="13" width="4.4" height="14" rx="1" fill="currentColor" opacity="0.45" />
          <rect x="21" y="19" width="4.4" height="8" rx="1" fill="currentColor" opacity="0.45" />
          <path d="M7 13l5-4 5 6 5-8 4-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'wordCloud':
      return (
        <>
          <rect x="6" y="6" width="12" height="5" rx="1.6" fill="currentColor" />
          <rect x="20" y="7" width="6" height="3.4" rx="1.4" fill="currentColor" opacity="0.55" />
          <rect x="4" y="14" width="6" height="3.6" rx="1.4" fill="currentColor" opacity="0.5" />
          <rect x="12" y="13" width="10" height="5" rx="1.6" fill="currentColor" opacity="0.8" />
          <rect x="24" y="14" width="4" height="3.4" rx="1.4" fill="currentColor" opacity="0.4" />
          <rect x="7" y="21" width="9" height="4.4" rx="1.6" fill="currentColor" opacity="0.65" />
          <rect x="18" y="21.5" width="8" height="3.6" rx="1.4" fill="currentColor" opacity="0.45" />
        </>
      );
    case 'ranking':
      return (
        <>
          <rect x="4" y="6" width="5" height="5" rx="1.2" fill="currentColor" />
          <rect x="11" y="6.6" width="15" height="3.8" rx="1" fill="currentColor" opacity="0.75" />
          <rect x="4" y="14" width="5" height="5" rx="1.2" fill="currentColor" opacity="0.65" />
          <rect x="11" y="14.6" width="11" height="3.8" rx="1" fill="currentColor" opacity="0.55" />
          <rect x="4" y="22" width="5" height="5" rx="1.2" fill="currentColor" opacity="0.4" />
          <rect x="11" y="22.6" width="8" height="3.8" rx="1" fill="currentColor" opacity="0.35" />
        </>
      );
    case 'progress':
      return (
        <>
          <rect x="4" y="8" width="24" height="6" rx="3" fill="currentColor" opacity="0.2" />
          <rect x="4" y="8" width="15" height="6" rx="3" fill="currentColor" />
          <circle cx="19" cy="11" r="3.2" fill="currentColor" stroke="none" />
          <rect x="4" y="19" width="24" height="6" rx="3" fill="currentColor" opacity="0.2" />
          <rect x="4" y="19" width="10" height="6" rx="3" fill="currentColor" opacity="0.7" />
        </>
      );
    case 'nps':
      return (
        <>
          <path d="M6 21a10 10 0 0 1 20 0" fill="none" stroke="currentColor" strokeWidth="3.6" opacity="0.2" strokeLinecap="round" />
          <path d="M6 21a10 10 0 0 1 5-8.6" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
          <path d="M14 11a10 10 0 0 1 4 0" fill="none" stroke="currentColor" strokeWidth="3.6" opacity="0.55" />
          <path d="M21 12.4a10 10 0 0 1 5 8.6" fill="none" stroke="currentColor" strokeWidth="3.6" opacity="0.8" strokeLinecap="round" />
          <path d="M16 21l5-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="16" cy="21" r="2" fill="currentColor" />
        </>
      );
    case 'calendar':
      return (
        <>
          <rect x="5" y="7" width="22" height="20" rx="2.4" stroke="currentColor" strokeWidth="1.6" />
          <rect x="5" y="7" width="22" height="5.6" rx="2" fill="currentColor" opacity="0.75" />
          <path d="M10 4.5v4M22 4.5v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="9" y="15.5" width="3.6" height="3.2" rx="0.8" fill="currentColor" opacity="0.45" />
          <rect x="14.2" y="15.5" width="3.6" height="3.2" rx="0.8" fill="currentColor" />
          <rect x="19.4" y="15.5" width="3.6" height="3.2" rx="0.8" fill="currentColor" opacity="0.45" />
          <rect x="9" y="20.6" width="3.6" height="3.2" rx="0.8" fill="currentColor" opacity="0.3" />
          <rect x="14.2" y="20.6" width="3.6" height="3.2" rx="0.8" fill="currentColor" opacity="0.6" />
        </>
      );
    case 'gantt':
      return (
        <>
          <path d="M10 5v22" stroke="currentColor" strokeWidth="1.4" opacity="0.3" />
          <rect x="12" y="7" width="12" height="3.8" rx="1.4" fill="currentColor" opacity="0.85" />
          <rect x="7" y="14" width="13" height="3.8" rx="1.4" fill="currentColor" opacity="0.6" />
          <rect x="15" y="21" width="11" height="3.8" rx="1.4" fill="currentColor" opacity="0.45" />
        </>
      );
    case 'kanban':
      return (
        <>
          <rect x="4" y="5" width="7" height="22" rx="1.6" fill="currentColor" opacity="0.28" />
          <rect x="12.5" y="5" width="7" height="22" rx="1.6" fill="currentColor" opacity="0.28" />
          <rect x="21" y="5" width="7" height="22" rx="1.6" fill="currentColor" opacity="0.28" />
          <rect x="5.6" y="7" width="3.8" height="6" rx="0.9" fill="currentColor" opacity="0.85" />
          <rect x="14.1" y="7" width="3.8" height="9" rx="0.9" fill="currentColor" />
          <rect x="22.6" y="7" width="3.8" height="4.6" rx="0.9" fill="currentColor" opacity="0.65" />
        </>
      );
    case 'gallery':
      return (
        <>
          <rect x="4" y="6" width="11" height="9" rx="1.8" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.6 13.4l2.6-2.8 2 2 1.3-1.4 1.9 2.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="11.6" cy="8.8" r="1.1" fill="currentColor" />
          <rect x="17" y="6" width="11" height="9" rx="1.8" fill="currentColor" opacity="0.3" />
          <rect x="4" y="18" width="11" height="8" rx="1.8" fill="currentColor" opacity="0.3" />
          <rect x="17" y="18" width="11" height="8" rx="1.8" stroke="currentColor" strokeWidth="1.5" />
          <path d="M18.6 24.4l2.4-2.6 2 1.8 1.4-1.2 1.8 2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'text':
      return (
        <>
          <path d="M6 8h20M16 8v18M11 26h10" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          <rect x="4" y="4" width="24" height="24" rx="3" stroke="currentColor" strokeWidth="1.2" opacity="0.25" />
        </>
      );
    case 'image':
      return (
        <>
          <rect x="4" y="6" width="24" height="20" rx="2.4" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="11" cy="12.4" r="2.2" fill="currentColor" />
          <path d="M6.4 23.4l6-6.4 4 3.8 3.4-3.2 5.6 5.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case 'button':
      return (
        <>
          <rect x="4" y="8" width="24" height="16" rx="4" stroke="currentColor" strokeWidth="1.8" opacity="0.5" />
          <path d="M16 12v8M12 16h8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </>
      );
    case 'countdown':
      return (
        <>
          <rect x="4" y="7" width="10.5" height="18" rx="2.4" stroke="currentColor" strokeWidth="1.7" />
          <rect x="17.5" y="7" width="10.5" height="18" rx="2.4" stroke="currentColor" strokeWidth="1.7" opacity="0.65" />
          <path d="M15.4 12v3M15.4 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="7.4" y="11" width="3.6" height="2" rx="0.8" fill="currentColor" />
          <rect x="7.4" y="16" width="3.6" height="4.6" rx="0.8" fill="currentColor" opacity="0.7" />
          <rect x="21" y="11" width="3.6" height="2" rx="0.8" fill="currentColor" opacity="0.8" />
          <rect x="21" y="16" width="3.6" height="4.6" rx="0.8" fill="currentColor" opacity="0.5" />
        </>
      );
    case 'slicer':
      return (
        <>
          <path d="M5 6h22l-8 10.5V25l-6-3.2v-5.3L5 6z" fill="currentColor" opacity="0.28" />
          <path d="M5 6h22l-8 10.5V25l-6-3.2v-5.3L5 6z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" fill="none" />
        </>
      );
    case 'ai':
      return (
        <>
          <rect x="6" y="10" width="20" height="15" rx="4" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="1.6" />
          <path d="M16 5v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="16" cy="4.6" r="1.8" fill="currentColor" />
          <circle cx="12" cy="17" r="1.9" fill="currentColor" />
          <circle cx="20" cy="17" r="1.9" fill="currentColor" />
          <path d="M12.6 21.6c1.8 1.2 4.6 1.2 6.8 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <path d="M25 4l1 2.6L28.6 8 26 9l-1 2.6L24 9l-2.6-1L24 6.6 25 4z" fill="currentColor" opacity="0.85" transform="translate(0.6 1.6) scale(0.86)" />
        </>
      );
    case 'composite':
      return (
        <>
          <rect x="4" y="5" width="24" height="22" rx="3" stroke="currentColor" strokeWidth="1.5" opacity="0.45" strokeDasharray="3 2.4" />
          <rect x="7.4" y="8.4" width="10.2" height="7.2" rx="1.4" fill="currentColor" opacity="0.85" />
          <rect x="19.4" y="8.4" width="5.2" height="15.2" rx="1.4" fill="currentColor" opacity="0.45" />
          <rect x="7.4" y="17.4" width="10.2" height="6.2" rx="1.4" fill="currentColor" opacity="0.6" />
        </>
      );
    default:
      return <rect x="5" y="5" width="22" height="22" rx="2" stroke="currentColor" strokeWidth="1.6" />;
  }
}
