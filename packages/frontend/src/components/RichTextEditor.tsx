import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Divider,
  Input,
  Modal,
  Popover,
  Select,
  Space,
  Tooltip,
  Upload,
  message,
} from 'antd';
import type { UploadProps } from 'antd';
import {
  AlignCenterOutlined,
  AlignLeftOutlined,
  AlignRightOutlined,
  BoldOutlined,
  ClearOutlined,
  CodeOutlined,
  FontColorsOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  HighlightOutlined,
  ItalicOutlined,
  LinkOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MinusOutlined,
  OrderedListOutlined,
  PictureOutlined,
  RedoOutlined,
  StrikethroughOutlined,
  TableOutlined,
  UnderlineOutlined,
  UndoOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { knowledgeApi } from '../api';
import { prefixHtmlInternalUrls, stripHtmlInternalBase, withBase } from '../utils/basePath';
import './rich-text.css';

/**
 * 上传前在浏览器侧压图：长边 ≤1600px、转 webp。
 * 不压的话原图直接进正文（旧实现是 base64 内嵌），会把文档和列表查询一起拖慢。
 */
async function compressImage(file: File, maxEdge = 1600, quality = 0.85): Promise<File> {
  if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 400 * 1024) {
      bitmap.close?.();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality),
    );
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.webp', {
      type: 'image/webp',
    });
  } catch {
    return file;
  }
}

export interface RichTextEditorProps {
  value?: string;
  onChange?: (html: string) => void;
  /** Ctrl/⌘ + S 时回调（父级可用来立即保存） */
  onSave?: () => void;
  placeholder?: string;
  minHeight?: number;
  readOnly?: boolean;
  /** 关闭外边框（嵌入已有卡片时用） */
  borderless?: boolean;
  /** 工具栏右侧自定义内容 */
  extraToolbar?: React.ReactNode;
  className?: string;
}

const BLOCK_OPTIONS = [
  { value: 'p', label: '正文' },
  { value: 'h1', label: '标题 1' },
  { value: 'h2', label: '标题 2' },
  { value: 'h3', label: '标题 3' },
  { value: 'blockquote', label: '引用' },
  { value: 'pre', label: '代码块' },
];

const TEXT_COLORS = [
  '#0e1115', '#5f6368', '#9aa0a6', '#ffffff',
  '#d93f3f', '#ffd000', '#5e9a22', '#0085d0', '#a142f4',
];

const HIGHLIGHT_COLORS = [
  '#fff2b3', '#ffe0e0', '#e2f4e4', '#dbeafe', '#efe3ff',
  '#fff7e6', '#e6fffb', '#f0f0f0', 'transparent',
];

const ALLOWED_STYLE_PROPS = new Set([
  'text-align',
  'color',
  'background-color',
  'font-weight',
  'font-style',
]);

/** 清理粘贴进来的 HTML：去掉脚本/事件/无关属性，保留基本结构与排版 */
export function sanitizePastedHtml(html: string): string {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,meta,link,iframe,object,embed,form,input,button,svg').forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'class' || name === 'id' || name.startsWith('data-')) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === 'style') {
          const kept = attr.value
            .split(';')
            .map((item) => item.trim())
            .filter(Boolean)
            .filter((item) => ALLOWED_STYLE_PROPS.has(item.split(':')[0]?.trim().toLowerCase() ?? ''));
          if (kept.length) el.setAttribute('style', kept.join('; '));
          else el.removeAttribute('style');
        }
      }
      // Google Docs / Word 常用 <b style="font-weight:normal"> 包裹，统一成纯标签结构
      if (el.tagName === 'DIV') {
        const p = doc.createElement('p');
        p.innerHTML = el.innerHTML;
        el.replaceWith(p);
      }
    });
    return doc.body.innerHTML;
  } catch {
    return '';
  }
}

function countChars(text: string): number {
  return text.replace(/\s/g, '').length;
}

/**
 * 富文本编辑器（contentEditable + Range 增强）
 * - 分组工具栏、激活态跟随光标
 * - 标题/引用/代码块/颜色/高亮/表格/分割线/链接/图片
 * - 粘贴自动清洗、Ctrl+S 保存、全屏专注模式、字数统计
 */
export default function RichTextEditor({
  value = '',
  onChange,
  onSave,
  placeholder = '开始输入内容，支持标题、列表、表格、图片…',
  minHeight = 300,
  readOnly = false,
  borderless = false,
  extraToolbar,
  className,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  // null = 首次挂载，必须把 value 写进 DOM；之后用于判断是否为自身输入回写
  const lastEmitted = useRef<string | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [blockType, setBlockType] = useState('p');
  const [charCount, setCharCount] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [imageOpen, setImageOpen] = useState(false);
  const [imageUrl, setImageUrl] = useState('');

  // 外部 value 变化时才覆盖 DOM，避免输入过程光标跳动
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const next = value ?? '';
    if (next === lastEmitted.current) return;
    if (next === stripHtmlInternalBase(el.innerHTML)) {
      lastEmitted.current = next;
      return;
    }
    el.innerHTML = prefixHtmlInternalUrls(next);
    lastEmitted.current = next;
    setCharCount(countChars(el.innerText ?? ''));
  }, [value]);

  useEffect(() => {
    if (editorRef.current) {
      setCharCount(countChars(editorRef.current.innerText ?? ''));
    }
  }, []);

  const emit = useCallback(() => {
    const el = editorRef.current;
    if (!el || !onChange) return;
    const html = stripHtmlInternalBase(el.innerHTML);
    lastEmitted.current = html;
    setCharCount(countChars(el.innerText ?? ''));
    onChange(html);
  }, [onChange]);

  const saveSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (editorRef.current?.contains(range.commonAncestorContainer)) {
      savedRange.current = range.cloneRange();
    }
  }, []);

  const restoreSelection = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const sel = window.getSelection();
    const range = savedRange.current;
    if (sel && range) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    el.focus();
  }, []);

  const refreshState = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const sel = window.getSelection();
    const inEditor = sel?.anchorNode ? el.contains(sel.anchorNode) : false;
    if (!inEditor) return;
    const query = (cmd: string) => {
      try {
        return document.queryCommandState(cmd);
      } catch {
        return false;
      }
    };
    setActive({
      bold: query('bold'),
      italic: query('italic'),
      underline: query('underline'),
      strike: query('strikeThrough'),
      ul: query('insertUnorderedList'),
      ol: query('insertOrderedList'),
      left: query('justifyLeft'),
      center: query('justifyCenter'),
      right: query('justifyRight'),
    });
    try {
      const raw = String(document.queryCommandValue('formatBlock') || '').toLowerCase();
      setBlockType(raw === 'div' || raw === '' ? 'p' : raw);
    } catch {
      setBlockType('p');
    }
    saveSelection();
  }, [saveSelection]);

  useEffect(() => {
    if (readOnly) return;
    const handler = () => refreshState();
    document.addEventListener('selectionchange', handler);
    return () => document.removeEventListener('selectionchange', handler);
  }, [readOnly, refreshState]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const exec = useCallback(
    (command: string, arg?: string) => {
      if (readOnly) return;
      restoreSelection();
      try {
        document.execCommand(command, false, arg);
      } catch {
        message.warning('当前浏览器不支持该操作');
      }
      emit();
      refreshState();
    },
    [emit, readOnly, refreshState, restoreSelection],
  );

  const setBlock = useCallback(
    (tag: string) => {
      if (readOnly) return;
      restoreSelection();
      document.execCommand('formatBlock', false, tag === 'p' ? 'p' : tag);
      emit();
      refreshState();
    },
    [emit, readOnly, refreshState, restoreSelection],
  );

  const wrapInline = useCallback(
    (tag: 'code' | 'mark') => {
      if (readOnly) return;
      const el = editorRef.current;
      if (!el) return;
      restoreSelection();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.commonAncestorContainer)) return;
      const wrapper = document.createElement(tag);
      if (range.collapsed) {
        wrapper.textContent = tag === 'code' ? '代码' : '标记';
        range.insertNode(wrapper);
      } else {
        try {
          wrapper.appendChild(range.extractContents());
          range.insertNode(wrapper);
        } catch {
          return;
        }
      }
      const newRange = document.createRange();
      newRange.selectNodeContents(wrapper);
      newRange.collapse(false);
      sel.removeAllRanges();
      sel.addRange(newRange);
      saveSelection();
      emit();
    },
    [emit, readOnly, restoreSelection, saveSelection],
  );

  const insertHtml = useCallback(
    (html: string) => {
      if (readOnly) return;
      restoreSelection();
      document.execCommand('insertHTML', false, html);
      emit();
    },
    [emit, readOnly, restoreSelection],
  );

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      if (readOnly) return;
      const plain = event.clipboardData.getData('text/plain');
      const html = event.clipboardData.getData('text/html');
      const withShift = Boolean((event.nativeEvent as unknown as { shiftKey?: boolean }).shiftKey);
      if (!html || withShift) {
        // 纯文本粘贴：保留换行，避免整段塞进一个 div
        event.preventDefault();
        const safe = plain
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .split(/\r?\n/)
          .map((line) => (line ? `<p>${line}</p>` : '<p><br></p>'))
          .join('');
        document.execCommand('insertHTML', false, safe);
        emit();
        return;
      }
      const clean = sanitizePastedHtml(html);
      if (!clean) return;
      event.preventDefault();
      document.execCommand('insertHTML', false, clean);
      emit();
    },
    [emit, readOnly],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const meta = event.metaKey || event.ctrlKey;
      if (meta && event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSave?.();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        document.execCommand('insertText', false, '  ');
        emit();
      }
    },
    [emit, onSave],
  );

  const openLink = useCallback(() => {
    saveSelection();
    const sel = window.getSelection();
    setLinkText(sel?.toString() ?? '');
    setLinkUrl('');
    setLinkOpen(true);
  }, [saveSelection]);

  const confirmLink = useCallback(() => {
    let url = linkUrl.trim();
    if (!url) {
      message.warning('请输入链接地址');
      return;
    }
    if (!/^(https?:|mailto:|tel:|\/|#)/i.test(url)) url = `https://${url}`;
    setLinkOpen(false);
    const text = (linkText || url)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    insertHtml(`<a href="${url.replace(/"/g, '&quot;')}" target="_blank" rel="noreferrer">${text}</a>`);
  }, [insertHtml, linkText, linkUrl]);

  const insertImage = useCallback(
    (src: string, alt = '') => {
      if (!src) return;
      // 编辑区展示时补上子路径前缀；emit 时再还原为站内根相对地址入库
      const displaySrc = withBase(src);
      insertHtml(`<p><img src="${displaySrc.replace(/"/g, '&quot;')}" alt="${alt.replace(/"/g, '')}" /></p>`);
    },
    [insertHtml],
  );

  const [uploading, setUploading] = useState(false);
  const beforeUpload: UploadProps['beforeUpload'] = async (file) => {
    if (!file.type.startsWith('image/')) {
      message.warning('请选择图片文件');
      return Upload.LIST_IGNORE;
    }
    if (file.size > 10 * 1024 * 1024) {
      message.warning('图片不能超过 10MB，请压缩后再上传');
      return Upload.LIST_IGNORE;
    }
    setUploading(true);
    try {
      const compressed = await compressImage(file);
      const result = await knowledgeApi.uploadImage(compressed);
      insertImage(result.url, file.name);
      setImageOpen(false);
    } catch (error) {
      message.error(
        '图片上传失败：' + (error instanceof Error ? error.message : '请稍后重试'),
      );
    } finally {
      setUploading(false);
    }
    return false;
  };

  const insertTable = useCallback(() => {
    const rows = Array.from({ length: 3 })
      .map(
        (_, rowIndex) =>
          `<tr>${Array.from({ length: 3 })
            .map((__, colIndex) =>
              rowIndex === 0 ? `<th>列 ${colIndex + 1}</th>` : '<td><br></td>',
            )
            .join('')}</tr>`,
      )
      .join('');
    insertHtml(`<table><tbody>${rows}</tbody></table><p><br></p>`);
  }, [insertHtml]);

  const formatButtons = useMemo(
    () => [
      { key: 'bold', icon: <BoldOutlined />, title: '加粗 (⌘B)', run: () => exec('bold') },
      { key: 'italic', icon: <ItalicOutlined />, title: '斜体 (⌘I)', run: () => exec('italic') },
      { key: 'underline', icon: <UnderlineOutlined />, title: '下划线 (⌘U)', run: () => exec('underline') },
      { key: 'strike', icon: <StrikethroughOutlined />, title: '删除线', run: () => exec('strikeThrough') },
    ],
    [exec],
  );

  if (readOnly) {
    return (
      <div
        className={`kb-rich-text ${className ?? ''}`}
        style={{ minHeight }}
        dangerouslySetInnerHTML={{
          __html: prefixHtmlInternalUrls(value || '<p style="color:var(--servhub-muted-foreground)">暂无内容</p>'),
        }}
      />
    );
  }

  const toolbar = (
    <div className="kb-editor__toolbar">
      <div className="kb-editor__group">
        <Tooltip title="撤销">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<UndoOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('undo')}
          />
        </Tooltip>
        <Tooltip title="重做">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<RedoOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('redo')}
          />
        </Tooltip>
      </div>
      <div className="kb-editor__sep" />
      <Select
        className="kb-editor__block-select"
        size="small"
        value={BLOCK_OPTIONS.some((item) => item.value === blockType) ? blockType : 'p'}
        options={BLOCK_OPTIONS}
        onChange={setBlock}
        onOpenChange={(open) => {
          if (open) saveSelection();
        }}
        popupMatchSelectWidth={false}
      />
      <div className="kb-editor__sep" />
      <div className="kb-editor__group">
        {formatButtons.map((item) => (
          <Tooltip key={item.key} title={item.title}>
            <Button
              className={`kb-editor__btn ${active[item.key] ? 'is-active' : ''}`}
              type="text"
              icon={item.icon}
              onMouseDown={(e) => e.preventDefault()}
              onClick={item.run}
            />
          </Tooltip>
        ))}
        <Tooltip title="行内代码">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<CodeOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => wrapInline('code')}
          />
        </Tooltip>
        <Popover
          trigger="click"
          placement="bottom"
          content={
            <div className="kb-editor__swatches">
              {TEXT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="kb-editor__swatch"
                  style={{ background: color }}
                  onClick={() => exec('foreColor', color)}
                />
              ))}
            </div>
          }
        >
          <Tooltip title="文字颜色">
            <Button
              className="kb-editor__btn"
              type="text"
              icon={<FontColorsOutlined />}
              onMouseDown={(e) => e.preventDefault()}
            />
          </Tooltip>
        </Popover>
        <Popover
          trigger="click"
          placement="bottom"
          content={
            <div className="kb-editor__swatches">
              {HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="kb-editor__swatch"
                  style={{ background: color === 'transparent' ? 'repeating-linear-gradient(45deg,#fff,#fff 4px,#eee 4px,#eee 8px)' : color }}
                  onClick={() => exec('hiliteColor', color === 'transparent' ? 'transparent' : color)}
                />
              ))}
            </div>
          }
        >
          <Tooltip title="背景高亮">
            <Button
              className="kb-editor__btn"
              type="text"
              icon={<HighlightOutlined />}
              onMouseDown={(e) => e.preventDefault()}
            />
          </Tooltip>
        </Popover>
      </div>
      <div className="kb-editor__sep" />
      <div className="kb-editor__group">
        <Tooltip title="无序列表">
          <Button
            className={`kb-editor__btn ${active.ul ? 'is-active' : ''}`}
            type="text"
            icon={<UnorderedListOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('insertUnorderedList')}
          />
        </Tooltip>
        <Tooltip title="有序列表">
          <Button
            className={`kb-editor__btn ${active.ol ? 'is-active' : ''}`}
            type="text"
            icon={<OrderedListOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('insertOrderedList')}
          />
        </Tooltip>
        <Tooltip title="减少缩进">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<MenuFoldOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('outdent')}
          />
        </Tooltip>
        <Tooltip title="增加缩进">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<MenuUnfoldOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('indent')}
          />
        </Tooltip>
      </div>
      <div className="kb-editor__sep" />
      <div className="kb-editor__group">
        <Tooltip title="左对齐">
          <Button
            className={`kb-editor__btn ${active.left ? 'is-active' : ''}`}
            type="text"
            icon={<AlignLeftOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('justifyLeft')}
          />
        </Tooltip>
        <Tooltip title="居中">
          <Button
            className={`kb-editor__btn ${active.center ? 'is-active' : ''}`}
            type="text"
            icon={<AlignCenterOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('justifyCenter')}
          />
        </Tooltip>
        <Tooltip title="右对齐">
          <Button
            className={`kb-editor__btn ${active.right ? 'is-active' : ''}`}
            type="text"
            icon={<AlignRightOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => exec('justifyRight')}
          />
        </Tooltip>
      </div>
      <div className="kb-editor__sep" />
      <div className="kb-editor__group">
        <Tooltip title="插入链接">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<LinkOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={openLink}
          />
        </Tooltip>
        <Tooltip title="插入图片">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<PictureOutlined />}
            loading={uploading}
            disabled={uploading}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              saveSelection();
              setImageUrl('');
              setImageOpen(true);
            }}
          />
        </Tooltip>
        <Tooltip title="插入表格">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<TableOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={insertTable}
          />
        </Tooltip>
        <Tooltip title="分割线">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<MinusOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertHtml('<hr><p><br></p>')}
          />
        </Tooltip>
        <Tooltip title="清除格式">
          <Button
            className="kb-editor__btn"
            type="text"
            icon={<ClearOutlined />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              exec('removeFormat');
              setBlock('p');
            }}
          />
        </Tooltip>
      </div>
      <div style={{ flex: 1 }} />
      {extraToolbar}
      <Tooltip title={fullscreen ? '退出全屏' : '全屏专注'}>
        <Button
          className="kb-editor__btn"
          type="text"
          icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setFullscreen((prev) => !prev)}
        />
      </Tooltip>
    </div>
  );

  return (
    <>
      <div
        className={`kb-editor ${fullscreen ? 'kb-editor--fullscreen' : ''} ${className ?? ''}`}
        style={{
          ...(borderless ? { border: 'none', borderRadius: 0 } : {}),
          ...(fullscreen ? { background: 'var(--servhub-surface)' } : {}),
        }}
      >
        {toolbar}
        <div
          ref={editorRef}
          className="kb-editor__body"
          contentEditable
          suppressContentEditableWarning
          data-placeholder={placeholder}
          style={{ ['--kb-editor-min-height' as string]: `${minHeight}px` }}
          onInput={emit}
          onBlur={emit}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          onKeyUp={refreshState}
          onMouseUp={refreshState}
        />
        <div className="kb-editor__footer">
          <span>
            {charCount} 字
            {charCount > 0 && <span style={{ marginLeft: 8, opacity: 0.7 }}>自动保存</span>}
          </span>
          <span style={{ opacity: 0.75 }}>⌘/Ctrl + S 保存 · ⌘/Ctrl + B 加粗</span>
        </div>
      </div>

      <Modal
        open={linkOpen}
        title="插入链接"
        okText="插入"
        cancelText="取消"
        onCancel={() => setLinkOpen(false)}
        onOk={confirmLink}
        destroyOnHidden
        width={420}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={10}>
          <Input
            placeholder="链接地址，如 https://example.com"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            autoFocus
          />
          <Input
            placeholder="显示文字（留空则显示地址）"
            value={linkText}
            onChange={(e) => setLinkText(e.target.value)}
          />
        </Space>
      </Modal>

      <Modal
        open={imageOpen}
        title="插入图片"
        okText="插入"
        cancelText="取消"
        onCancel={() => setImageOpen(false)}
        onOk={() => {
          if (!imageUrl.trim()) {
            message.warning('请输入图片地址或选择本地图片');
            return;
          }
          insertImage(imageUrl.trim());
          setImageOpen(false);
        }}
        destroyOnHidden
        width={480}
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Input
            placeholder="图片地址 https://..."
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
          />
          <Divider style={{ margin: '4px 0' }}>或上传本地图片（自动压缩为 webp，≤10MB）</Divider>
          <Upload beforeUpload={beforeUpload} showUploadList={false} accept="image/*">
            <Button icon={<PictureOutlined />} loading={uploading} disabled={uploading}>
              选择图片
            </Button>
          </Upload>
        </Space>
      </Modal>
    </>
  );
}
