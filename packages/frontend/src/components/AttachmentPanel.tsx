import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
} from 'react';
import {
  Button,
  Empty,
  Image,
  List,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Typography,
  message,
  theme,
} from 'antd';
import {
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileOutlined,
  PaperClipOutlined,
  PictureOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { attachmentsApi, type Attachment } from '../api';
import { UploadTaskList, useUploadTasks } from './UploadProgress';
import { extractClipboardImageFiles } from '../utils/clipboardFiles';
import { createUuid } from '../utils';

const { Text } = Typography;

type AttachmentItem = Attachment | File;

function isExistingAttachment(item: AttachmentItem): item is Attachment {
  return 'id' in item;
}

function isImageAttachment(item: AttachmentItem) {
  const mimeType = isExistingAttachment(item) ? item.mimeType : item.type;
  return mimeType.startsWith('image/')
    || /\.(?:avif|bmp|gif|heic|heif|jpe?g|png|svg|webp)$/i.test(item.name);
}

export function AttachmentThumbnail({ item }: { item: AttachmentItem }) {
  const { token } = theme.useToken();
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  const isImage = isImageAttachment(item);

  useEffect(() => {
    if (!isImage) {
      setSrc(undefined);
      setFailed(false);
      return undefined;
    }

    let active = true;
    let objectUrl: string | undefined;
    setSrc(undefined);
    setFailed(false);

    const loadPreview = async () => {
      try {
        const blob = isExistingAttachment(item)
          ? await attachmentsApi.previewBlob(item.id)
          : item;
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (active) setFailed(true);
      }
    };

    void loadPreview();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isImage, item]);

  const fallback = (
    <div
      style={{
        width: 52,
        height: 52,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        color: token.colorPrimary,
        background: token.colorFillAlter,
      }}
    >
      <FileOutlined style={{ fontSize: 22 }} />
    </div>
  );

  if (!isImage || failed) return fallback;
  if (!src) {
    return (
      <div
        style={{
          width: 52,
          height: 52,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 6,
          background: token.colorFillAlter,
        }}
      >
        <Spin size="small" />
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={item.name}
      width={52}
      height={52}
      style={{ objectFit: 'cover', borderRadius: 6 }}
      preview={{ mask: <EyeOutlined /> }}
      onError={() => setFailed(true)}
    />
  );
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export interface AttachmentPanelHandle {
  addFiles: (files: File[]) => Promise<void>;
}

interface AttachmentPanelProps {
  entityType: string;
  entityId?: string;
  pendingFiles?: File[];
  onPendingFilesChange?: (files: File[]) => void;
  showTitle?: boolean;
}

const AttachmentPanel = forwardRef<AttachmentPanelHandle, AttachmentPanelProps>(function AttachmentPanel({
  entityType,
  entityId,
  pendingFiles = [],
  onPendingFilesChange,
  showTitle = true,
}, ref) {
  const { token } = theme.useToken();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Attachment[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  // 每个文件独立进度/取消/失败原因；某个文件失败不影响其余文件继续上传
  const uploads = useUploadTasks();
  const uploadScope = useRef(`attachments-${createUuid().slice(0, 8)}`);
  const [maxSizeMb, setMaxSizeMb] = useState(10);
  const [maxFilesPerUpload, setMaxFilesPerUpload] = useState(10);

  const load = useCallback(async () => {
    if (!entityId) return;
    setLoading(true);
    try {
      const result = await attachmentsApi.list({
        page: 1,
        pageSize: 100,
        relatedEntityType: entityType,
        relatedEntityId: entityId,
      });
      setItems(result.items);
    } finally {
      setLoading(false);
    }
  }, [entityId, entityType]);

  useEffect(() => {
    void attachmentsApi.getConfig().then((config) => {
      setMaxSizeMb(config.maxSizeMb);
      setMaxFilesPerUpload(config.maxFilesPerUpload);
    });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const chooseFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    const limited = files.slice(0, maxFilesPerUpload);
    if (files.length > maxFilesPerUpload) {
      message.warning(`单次最多选择 ${maxFilesPerUpload} 个附件`);
    }
    const maxBytes = maxSizeMb * 1024 * 1024;
    const oversized = limited.find((file) => file.size > maxBytes);
    if (oversized) {
      message.error(`文件“${oversized.name}”超过 ${maxSizeMb}MB 的上传限制`);
      return;
    }

    if (!entityId) {
      const next = [...pendingFiles];
      const beforeCount = next.length;
      limited.forEach((file) => {
        if (!next.some((item) => item.name === file.name && item.size === file.size)) {
          next.push(file);
        }
      });
      const limitedNext = next.slice(0, maxFilesPerUpload);
      onPendingFilesChange?.(limitedNext);
      const addedCount = Math.max(0, limitedNext.length - beforeCount);
      if (addedCount > 0) {
        message.success(`已添加 ${addedCount} 个待上传附件，保存记录后自动上传`);
      }
      return;
    }

    setUploading(true);
    let uploadedCount = 0;
    let failedCount = 0;
    try {
      // 逐个上传：每个文件都有自己的进度条，可单独取消；单个失败不中断整批
      for (const file of limited) {
        const result = await uploads.start(
          { name: file.name, size: file.size, scope: uploadScope.current },
          ({ signal, onProgress }) =>
            attachmentsApi.upload(file, entityType, entityId, { signal, onProgress }),
        );
        if (result) uploadedCount += 1;
        else failedCount += 1;
      }
      if (uploadedCount > 0) {
        const suffix = failedCount > 0 ? `，${failedCount} 个未完成（可在下方重试）` : '';
        message.success(`已上传 ${uploadedCount} 个附件${suffix}`);
        await load();
      }
    } finally {
      setUploading(false);
    }
  }, [
    entityId,
    entityType,
    load,
    maxFilesPerUpload,
    maxSizeMb,
    onPendingFilesChange,
    pendingFiles,
  ]);

  useImperativeHandle(ref, () => ({
    addFiles: chooseFiles,
  }), [chooseFiles]);

  const handlePaste = useCallback((event: ReactClipboardEvent<HTMLElement>) => {
    const imageFiles = extractClipboardImageFiles(event.clipboardData);
    if (imageFiles.length === 0) return;
    event.preventDefault();
    void chooseFiles(imageFiles);
  }, [chooseFiles]);

  const download = async (item: Attachment) => {
    const blob = await attachmentsApi.download(item.id);
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = item.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  const remove = async (item: Attachment) => {
    await attachmentsApi.remove(item.id);
    message.success('附件已删除');
    await load();
  };

  const dataSource: AttachmentItem[] = entityId ? items : pendingFiles;

  return (
    <div onPaste={handlePaste}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: showTitle ? 'space-between' : 'flex-end',
          gap: 12,
          marginBottom: 10,
        }}
      >
        {showTitle && <Space size={6}>
          <PaperClipOutlined />
          <Text strong>附件</Text>
          <Tag>{dataSource.length}</Tag>
          <Text type="secondary" style={{ fontSize: 12 }}>
            单个文件不超过 {maxSizeMb}MB
          </Text>
        </Space>}
        <Button
          icon={<UploadOutlined />}
          loading={uploading}
          onClick={() => inputRef.current?.click()}
        >
          选择文件
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void chooseFiles(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
      </div>

      <UploadTaskList
        tasks={uploads.tasksFor(uploadScope.current)}
        onCancel={uploads.cancel}
        onRetry={uploads.retry}
        onKeepWaiting={uploads.keepWaiting}
        onDismiss={uploads.dismiss}
        compact
        style={{ marginBottom: 10 }}
      />

      <div
        tabIndex={0}
        role="button"
        aria-label="粘贴图片上传到附件"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          minHeight: 44,
          marginBottom: 10,
          padding: '8px 12px',
          border: `1px dashed ${token.colorBorder}`,
          borderRadius: 6,
          color: token.colorTextSecondary,
          background: token.colorFillAlter,
          cursor: 'text',
          outline: 'none',
        }}
      >
        <PictureOutlined />
        <span>点击此区域后按 Ctrl+V / ⌘V，可直接粘贴截图或图片</span>
      </div>

      {dataSource.length === 0 ? (
        <div
          style={{
            padding: '18px 0',
            border: `1px dashed ${token.colorBorder}`,
            borderRadius: 6,
          }}
        >
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无附件" />
        </div>
      ) : (
        <List
          size="small"
          loading={loading}
          bordered
          dataSource={dataSource}
          renderItem={(item) => {
            const existing = 'id' in item;
            return (
              <List.Item
                actions={
                  existing
                    ? [
                        <Button
                          key="download"
                          type="text"
                          size="small"
                          icon={<DownloadOutlined />}
                          onClick={() => void download(item)}
                        >
                          下载
                        </Button>,
                        <Popconfirm
                          key="delete"
                          title="删除该附件？"
                          onConfirm={() => void remove(item)}
                        >
                          <Button type="text" size="small" danger icon={<DeleteOutlined />}>
                            删除
                          </Button>
                        </Popconfirm>,
                      ]
                    : [
                        <Button
                          key="remove-pending"
                          type="text"
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() =>
                            onPendingFilesChange?.(
                              pendingFiles.filter((file) => file !== item),
                            )
                          }
                        >
                          移除
                        </Button>,
                      ]
                }
              >
                <List.Item.Meta
                  avatar={<AttachmentThumbnail item={item} />}
                  title={item.name}
                  description={formatFileSize(item.size)}
                />
              </List.Item>
            );
          }}
        />
      )}
    </div>
  );
});

export default AttachmentPanel;
