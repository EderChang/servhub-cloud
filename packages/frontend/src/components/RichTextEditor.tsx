import { useCallback, useEffect, useRef } from 'react';
import type { ClipboardEvent as ReactClipboardEvent } from 'react';
import { Button, Tooltip, Divider, message } from 'antd';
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
import { attachmentsApi } from '../api';

interface ImageAttachmentContext {
  relatedEntityType: string;
  relatedEntityId: string;
}

interface RichTextEditorProps {
  value?: string;
  onChange?: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
  readOnly?: boolean;
  imageAttachmentContext?: ImageAttachmentContext;
  imagePasteDisabledMessage?: string;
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
  imageAttachmentContext,
  imagePasteDisabledMessage,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const isInternalChange = useRef(false);
  const blobUrlsRef = useRef<Set<string>>(new Set());

  const rememberBlobUrl = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob);
    blobUrlsRef.current.add(url);
    return url;
  }, []);

  const hydrateAttachmentImages = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const images = Array.from(
      editor.querySelectorAll<HTMLImageElement>('img[data-attachment-id]'),
    );
    await Promise.all(images.map(async (image) => {
      const attachmentId = image.dataset.attachmentId;
      const currentSrc = image.getAttribute('src') ?? '';
      if (!attachmentId || currentSrc.startsWith('blob:') || image.dataset.attachmentLoading === 'true') {
        return;
      }
      image.dataset.attachmentLoading = 'true';
      try {
        const blob = await attachmentsApi.previewBlob(attachmentId);
        if (!image.isConnected) return;
        image.src = rememberBlobUrl(blob);
        image.removeAttribute('data-attachment-loading');
      } catch {
        image.alt = image.alt || '图片加载失败';
        image.dataset.attachmentLoading = 'failed';
      }
    }));
  }, [rememberBlobUrl]);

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
    void hydrateAttachmentImages();
  }, [hydrateAttachmentImages, value]);

  useEffect(() => () => {
    for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
    blobUrlsRef.current.clear();
  }, []);

  const exec = useCallback((command: string, val?: string) => {
    if (readOnly) return;
    editorRef.current?.focus();
    document.execCommand(command, false, val);
    handleInput();
  }, [readOnly]);

  const handleInput = useCallback(() => {
    if (!editorRef.current || !onChange) return;
    isInternalChange.current = true;
    const clone = editorRef.current.cloneNode(true) as HTMLDivElement;
    clone.querySelectorAll<HTMLImageElement>('img[data-attachment-id]').forEach((image) => {
      image.removeAttribute('src');
      image.removeAttribute('data-attachment-loading');
    });
    clone.querySelectorAll('[data-image-upload-marker]').forEach((marker) => marker.remove());
    onChange(clone.innerHTML);
  }, [onChange]);

  const placeNodeAtSelection = useCallback((node: Node) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    const activeRange =
      selection?.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)
        ? selection.getRangeAt(0)
        : null;
    const range = activeRange ?? document.createRange();
    if (!activeRange) {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, []);

  const uploadPastedImage = useCallback(async (file: File) => {
    if (!imageAttachmentContext) return;
    const marker = document.createElement('span');
    marker.dataset.imageUploadMarker = 'true';
    marker.textContent = '图片上传中…';
    marker.style.color = '#8c8c8c';
    marker.style.fontSize = '12px';
    marker.style.padding = '2px 6px';
    marker.style.background = '#f5f5f5';
    marker.style.borderRadius = '4px';
    placeNodeAtSelection(marker);
    handleInput();

    try {
      const attachment = await attachmentsApi.upload(
        file,
        imageAttachmentContext.relatedEntityType,
        imageAttachmentContext.relatedEntityId,
      );
      const image = document.createElement('img');
      image.dataset.attachmentId = attachment.id;
      image.alt = file.name || '粘贴图片';
      image.src = rememberBlobUrl(file);
      image.style.maxWidth = '100%';
      image.style.height = 'auto';
      image.style.display = 'block';
      image.style.margin = '8px 0';
      marker.replaceWith(image);
      placeNodeAtSelection(document.createTextNode('\u00a0'));
      handleInput();
    } catch (error) {
      marker.remove();
      handleInput();
      message.error(error instanceof Error ? error.message : '粘贴图片上传失败');
    }
  }, [handleInput, imageAttachmentContext, placeNodeAtSelection, rememberBlobUrl]);

  const handlePaste = useCallback((event: ReactClipboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const imageFiles = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (imageFiles.length === 0) return;

    if (!imageAttachmentContext) {
      if (imagePasteDisabledMessage) {
        event.preventDefault();
        message.warning(imagePasteDisabledMessage);
      }
      return;
    }

    event.preventDefault();
    void (async () => {
      for (const file of imageFiles) {
        await uploadPastedImage(file);
      }
    })();
  }, [
    imageAttachmentContext,
    imagePasteDisabledMessage,
    readOnly,
    uploadPastedImage,
  ]);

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
        ref={editorRef}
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
          borderBottom: '1px solid #f0f0f0',
          padding: '4px 8px',
          background: '#fafafa',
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
        onPaste={handlePaste}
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
