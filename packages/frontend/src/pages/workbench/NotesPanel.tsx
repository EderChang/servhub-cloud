import { NotesPanelIcon } from '../../components/ui/StatIcons';
import { useEffect, useState } from 'react';
import { Button, Dropdown, Empty, Input, Popconfirm, Tooltip, message } from 'antd';
import { BgColorsOutlined, CheckOutlined, DeleteOutlined, PlusOutlined, PushpinFilled, PushpinOutlined } from '@ant-design/icons';
import type { WorkbenchNote } from '../../api';
import { relativeTime } from './format';

interface NotesPanelProps {
  items: WorkbenchNote[];
  loading: boolean;
  onCreate: (content: string, color: string) => Promise<void>;
  onUpdate: (id: string, data: { content?: string; color?: string; pinned?: boolean }) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onRefresh: () => void;
}

const COLORS = [
  { key: 'yellow', label: '黄色' },
  { key: 'blue', label: '蓝色' },
  { key: 'green', label: '绿色' },
  { key: 'pink', label: '粉色' },
];

const COLOR_HEX: Record<string, string> = {
  yellow: '#ffe58f',
  blue: '#91caff',
  green: '#b7eb8f',
  pink: '#ffadd2',
};

const MAX_NOTES = 50;

export default function NotesPanel({
  items,
  loading,
  onCreate,
  onUpdate,
  onRemove,
  onRefresh,
}: NotesPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const [adding, setAdding] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newColor, setNewColor] = useState('yellow');

  useEffect(() => {
    if (items.length >= MAX_NOTES && adding) setAdding(false);
  }, [items.length, adding]);

  const startEdit = (note: WorkbenchNote) => {
    setEditingId(note.id);
    setDraft(note.content);
  };

  const saveEdit = async () => {
    if (!editingId) return;
    const content = draft.trim();
    if (!content) {
      message.warning('便签内容不能为空');
      return;
    }
    setSaving(true);
    try {
      await onUpdate(editingId, { content });
      setEditingId(null);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    const content = newContent.trim();
    if (!content) {
      message.warning('请输入便签内容');
      return;
    }
    setSaving(true);
    try {
      await onCreate(content, newColor);
      setNewContent('');
      setAdding(false);
      onRefresh();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '创建失败');
    } finally {
      setSaving(false);
    }
  };

  const togglePin = async (note: WorkbenchNote) => {
    try {
      await onUpdate(note.id, { pinned: !note.pinned });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    }
  };

  const changeColor = async (note: WorkbenchNote, color: string) => {
    try {
      await onUpdate(note.id, { color });
    } catch (error) {
      message.error(error instanceof Error ? error.message : '操作失败');
    }
  };

  const remove = async (note: WorkbenchNote) => {
    try {
      await onRemove(note.id);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  return (
    <section className="wb-card">
      <div className="wb-card__head">
        <span className="wb-card__head-icon"><NotesPanelIcon /></span>
        <span className="wb-card__title">便签</span>
        <span style={{ fontSize: 11, color: 'var(--servhub-muted-foreground)' }}>
          {items.length > 0 ? `${items.length} / ${MAX_NOTES}` : ''}
        </span>
        <div className="wb-card__extra">
          <Button
            size="small"
            type="text"
            icon={<PlusOutlined />}
            disabled={items.length >= MAX_NOTES}
            onClick={() => setAdding(true)}
          >
            新建
          </Button>
        </div>
      </div>

      <div className="wb-card__body">
        {items.length === 0 && !adding ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={loading ? '加载中…' : '还没有便签，随手记一条吧'}
            style={{ padding: '18px 0' }}
          >
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
              新建便签
            </Button>
          </Empty>
        ) : (
          <div className="wb-note-grid">
            {adding && (
              <div className={`wb-note wb-note--${newColor} wb-note__add`} style={{ minHeight: 120 }}>
                <Input.TextArea
                  autoFocus
                  value={newContent}
                  onChange={(event) => setNewContent(event.target.value)}
                  placeholder="记点什么…"
                  autoSize={{ minRows: 3, maxRows: 6 }}
                  variant="borderless"
                  style={{ padding: 0, background: 'transparent' }}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void create();
                  }}
                />
                <div className="wb-note__meta">
                  {COLORS.map((color) => (
                    <Tooltip key={color.key} title={color.label}>
                      <span
                        onClick={() => setNewColor(color.key)}
                        style={{
                          width: 14,
                          height: 14,
                          borderRadius: '50%',
                          cursor: 'pointer',
                          display: 'inline-block',
                          border: newColor === color.key ? '2px solid var(--servhub-primary)' : '1px solid rgba(0,0,0,0.12)',
                          background: COLOR_HEX[color.key],
                        }} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                      />
                    </Tooltip>
                  ))}
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                    <Button size="small" type="text" onClick={() => { setAdding(false); setNewContent(''); }}>
                      取消
                    </Button>
                    <Button size="small" type="primary" loading={saving} onClick={() => void create()}>
                      保存
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {items.map((note) => (
              <div key={note.id} className={`wb-note wb-note--${note.color}`}>
                {editingId === note.id ? (
                  <>
                    <Input.TextArea
                      autoFocus
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      autoSize={{ minRows: 3, maxRows: 8 }}
                      variant="borderless"
                      style={{ padding: 0, background: 'transparent' }}
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void saveEdit();
                        if (event.key === 'Escape') setEditingId(null);
                      }}
                    />
                    <div className="wb-note__meta">
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                        <Button size="small" type="text" onClick={() => setEditingId(null)}>
                          取消
                        </Button>
                        <Button
                          size="small"
                          type="primary"
                          loading={saving}
                          icon={<CheckOutlined />}
                          onClick={() => void saveEdit()}
                        >
                          保存
                        </Button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="wb-note__content" onClick={() => startEdit(note)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                      {note.content}
                    </div>
                    <div className="wb-note__meta">
                      {note.pinned && <PushpinFilled style={{ color: 'var(--servhub-primary)' }} />}
                      <span>{relativeTime(note.updatedAt)}</span>
                      <div className="wb-note__actions">
                        <Tooltip title={note.pinned ? '取消置顶' : '置顶'}>
                          <Button
                            size="small"
                            type="text"
                            icon={note.pinned ? <PushpinFilled /> : <PushpinOutlined />}
                            onClick={() => void togglePin(note)}
                          />
                        </Tooltip>
                        <Dropdown
                          trigger={['click']}
                          menu={{
                            items: COLORS.map((color) => ({ key: color.key, label: color.label })),
                            selectedKeys: [note.color],
                            onClick: ({ key }) => void changeColor(note, key),
                          }}
                        >
                          <Button size="small" type="text" icon={<BgColorsOutlined />} />
                        </Dropdown>
                        <Popconfirm
                          title="删除这条便签？"
                          okText="删除"
                          okButtonProps={{ danger: true }}
                          cancelText="取消"
                          onConfirm={() => void remove(note)}
                        >
                          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                        </Popconfirm>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ))}

            {!adding && items.length > 0 && items.length < MAX_NOTES && (
              <div className="wb-note wb-note__add">
                <div className="wb-note__add-trigger" onClick={() => setAdding(true)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                  <PlusOutlined /> 新建便签
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
