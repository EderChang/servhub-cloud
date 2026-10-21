import { useCallback, useEffect, useRef } from 'react';
import { Button, Space, Tooltip, Divider } from 'antd';
import {
  BoldOutlined,
  ItalicOutlined,
  UnderlineOutlined,
  UnorderedListOutlined,
  OrderedListOutlined,
  StrikethroughOutlined,
  AlignLeftOutlined,
  AlignCenterOutlined,
  AlignRightOutlined,
  LinkOutlined,
  PictureOutlined,
} from '@ant-design/icons';

interface RichTextEditorProps {
  value?: string;
  onChange?: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
  readOnly?: boolean;
}

/**
 * 轻量级富文本编辑器（基于 contentEditable + document.execCommand）
 * 支持加粗、斜体、下划线、删除线、有序/无序列表、对齐、链接、图片
 */
export default function RichTextEditor({
  value = '',
  onChange,
  placeholder = '在此输入内容...',
  minHeight = 300,
  readOnly = false,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const isInternalChange = useRef(false);

  // 初始化和外部 value 同步
  useEffect(() => {
    if (!editorRef.current) return;
    if (isInternalChange.current) {
      isInternalChange.current = false;
      return;
    }
    if (value !== editorRef.current.innerHTML) {
      editorRef.current.innerHTML = value || '';
    }
  }, [value]);

  const exec = useCallback((command: string, val?: string) => {
    if (readOnly) return;
    editorRef.current?.focus();
    document.execCommand(command, false, val);
    handleInput();
  }, [readOnly]);

  const handleInput = useCallback(() => {
    if (!editorRef.current || !onChange) return;
    isInternalChange.current = true;
    onChange(editorRef.current.innerHTML);
  }, [onChange]);

  const handleLink = useCallback(() => {
    if (readOnly) return;
    const url = window.prompt('请输入链接地址:');
    if (url) exec('createLink', url);
  }, [exec, readOnly]);

  const handleImage = useCallback(() => {
    if (readOnly) return;
    const url = window.prompt('请输入图片地址:');
    if (url) exec('insertImage', url);
  }, [exec, readOnly]);

  const toolbarItems = [
    { icon: <BoldOutlined />, title: '加粗', cmd: 'bold' },
    { icon: <ItalicOutlined />, title: '斜体', cmd: 'italic' },
    { icon: <UnderlineOutlined />, title: '下划线', cmd: 'underline' },
    { icon: <StrikethroughOutlined />, title: '删除线', cmd: 'strikeThrough' },
    { icon: <UnorderedListOutlined />, title: '无序列表', cmd: 'insertUnorderedList' },
    { icon: <OrderedListOutlined />, title: '有序列表', cmd: 'insertOrderedList' },
    { icon: <AlignLeftOutlined />, title: '左对齐', cmd: 'justifyLeft' },
    { icon: <AlignCenterOutlined />, title: '居中', cmd: 'justifyCenter' },
    { icon: <AlignRightOutlined />, title: '右对齐', cmd: 'justifyRight' },
  ];

  if (readOnly) {
    return (
      <div
        className="rich-text-readonly"
        style={{
          minHeight,
          padding: '12px 16px',
          lineHeight: 1.8,
          overflow: 'auto',
        }}
        dangerouslySetInnerHTML={{ __html: value || '<span style="color:#999">暂无内容</span>' }}
      />
    );
  }

  return (
    <div
      style={{
        border: '1px solid #d9d9d9',
        borderRadius: 6,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <style>{`
        .rich-text-editor:focus { outline: none; }
        .rich-text-editor p { margin: 0 0 8px 0; }
        .rich-text-editor ul, .rich-text-editor ol { padding-left: 24px; margin: 8px 0; }
        .rich-text-editor img { max-width: 100%; border-radius: 4px; }
        .rich-text-editor a { color: #1677ff; }
        .rich-text-editor:empty:before { content: attr(data-placeholder); color: #bfbfbf; pointer-events: none; }
      `}</style>
      <div
        style={{
          borderBottom: '1px solid var(--servhub-divider)',
          padding: '4px 8px',
          background: 'var(--servhub-fill-soft)',
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          flexWrap: 'wrap',
        }}
      >
        {toolbarItems.map((item) => (
          <Tooltip key={item.cmd} title={item.title}>
            <Button
              type="text"
              size="small"
              icon={item.icon}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => exec(item.cmd)}
            />
          </Tooltip>
        ))}
        <Divider type="vertical" style={{ margin: '0 4px' }} />
        <Tooltip title="插入链接">
          <Button type="text" size="small" icon={<LinkOutlined />} onMouseDown={(e) => e.preventDefault()} onClick={handleLink} />
        </Tooltip>
        <Tooltip title="插入图片">
          <Button type="text" size="small" icon={<PictureOutlined />} onMouseDown={(e) => e.preventDefault()} onClick={handleImage} />
        </Tooltip>
      </div>
      <div
        ref={editorRef}
        className="rich-text-editor"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={handleInput}
        onBlur={handleInput}
        style={{
          flex: 1,
          minHeight,
          padding: '12px 16px',
          overflow: 'auto',
          lineHeight: 1.8,
          fontSize: 14,
        }}
      />
    </div>
  );
}
