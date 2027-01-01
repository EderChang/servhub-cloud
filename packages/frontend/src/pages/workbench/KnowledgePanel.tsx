import { KnowledgePanelIcon } from '../../components/ui/StatIcons';
import { Badge, Button, Empty, Tag, Tooltip } from 'antd';
import { FileTextOutlined, RightOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { WorkbenchKnowledgeItem } from '../../api';
import { relativeTime } from './format';

interface KnowledgePanelProps {
  items: WorkbenchKnowledgeItem[];
  loading: boolean;
}

const CATEGORY_LABEL: Record<string, string> = {
  sop: 'SOP',
  faq: 'FAQ',
  policy: '制度',
  training: '培训',
  script: '话术',
  other: '其他',
};

const SOURCE_LABEL: Record<string, string> = {
  manual: '手工创建',
  feishu: '飞书同步',
  upload: '本地上传',
  url: '网页导入',
};

export default function KnowledgePanel({ items, loading }: KnowledgePanelProps) {
  const navigate = useNavigate();
  const freshCount = items.filter((item) => item.isNew).length;

  const open = (item: WorkbenchKnowledgeItem) => {
    const param = item.projectId ? `?project=${item.projectId}&doc=${item.id}` : `?doc=${item.id}`;
    navigate(`/knowledge${param}`);
  };

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><KnowledgePanelIcon /></span>
        <span className="wb-card__title">知识库更新</span>
        {freshCount > 0 && (
          <Badge count={`${freshCount} 新`} size="small" style={{ backgroundColor: 'var(--servhub-success, #5e9a22)' }} />
        )}
        <div className="wb-card__extra">
          <Button size="small" type="text" icon={<RightOutlined />} onClick={() => navigate('/knowledge')} />
        </div>
      </div>

      <div className="wb-card__body wb-card__body--flush">
        {items.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={loading ? '加载中…' : '暂无知识库更新'}
            style={{ padding: '22px 0' }}
          />
        ) : (
          items.slice(0, 6).map((item) => (
            <div key={item.id} className="wb-kb__item" onClick={() => open(item)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
              <span className="wb-kb__icon"><FileTextOutlined /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="wb-kb__title">
                  {item.title}
                  {item.isNew && (
                    <Tag
                      color="green"
                      bordered={false}
                      style={{ marginLeft: 6, transform: 'scale(0.9)' }}
                    >
                      新
                    </Tag>
                  )}
                </div>
                <div className="wb-kb__sub">
                  {CATEGORY_LABEL[item.category] ?? item.category}
                  <span style={{ margin: '0 6px', opacity: 0.5 }}>·</span>
                  <Tooltip title={SOURCE_LABEL[item.source] ?? item.source}>
                    <span>{SOURCE_LABEL[item.source] ?? item.source}</span>
                  </Tooltip>
                  <span style={{ margin: '0 6px', opacity: 0.5 }}>·</span>
                  {item.editor} 更新于 {relativeTime(item.updatedAt)}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="wb-card__foot">
        <span>近 7 天更新 {freshCount} 篇</span>
        <Button type="link" size="small" onClick={() => navigate('/knowledge')}>
          进入知识库
        </Button>
      </div>
    </section>
  );
}
