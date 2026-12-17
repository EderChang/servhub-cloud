import { useState, useCallback, useEffect } from 'react';
import { Modal,
  Form,
  Upload,
  Progress,
  Table,
  Tag,
  Space,
  Button,
  Alert,
  Typography,
  message, } from 'antd';
import {
  InboxOutlined,
  FileExcelOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import type { UploadFile, UploadProps } from 'antd/es/upload/interface';
import { biApi, type BiUploadPreviewResult } from '../../../api';
import ServhubSelect from '../../../components/ServhubSelect';

const { Title, Text } = Typography;
const { Dragger } = Upload;

interface UploadModalProps {
  open: boolean;
  onCancel: () => void;
  onSuccess?: () => void;
  /**
   * 项目模式：店铺名称是上传表格里的字段，不在系统里维护，
   * 上传时只需选择项目，系统自动识别表格里的店铺列。
   */
  projects?: Array<{ value: string; label: string }>;
  defaultProjectId?: string;
  dashboardOptions?: Array<{ value: string; label: string }>;
  lockContext?: boolean;
  /** 兼容旧调用：系统店铺列表已不再作为上传入口 */
  shops?: Array<{ value: string; label: string; projectId?: string | null }>;
  defaultShopId?: string;
}

// 表格里店铺列的候选名称（与后端 SHOP_FIELD_KEYS 保持一致）
const SHOP_FIELD_CANDIDATES = [
  '店铺名称', '店铺名', '店铺', '门店名称', '门店名', '门店', '网点',
  'shopName', 'shop_name', 'storeName', 'store_name', 'store', 'shop',
  '店铺ID', '店铺id', 'shopId', 'shop_id',
];

interface PreviewData {
  fileName: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  skippedRows: number;
}

interface PreviewFieldInfo {
  sourceField: string;
  targetField: string;
  fieldType: string;
  isDateField?: boolean;
  isSubjectKey?: boolean;
  isSubjectName?: boolean;
  isGroupKey?: boolean;
}

function formatPreviewValue(value: unknown): string | number {
  if (value == null || value === '') return '-';
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value instanceof Date) return value.toISOString();

  if (typeof value === 'object') {
    const cellObject = value as Record<string, unknown>;
    if (Array.isArray(cellObject.richText)) {
      return cellObject.richText
        .map((part) => (
          part && typeof part === 'object' && 'text' in part
            ? String((part as Record<string, unknown>).text ?? '')
            : String(part ?? '')
        ))
        .join('');
    }
    if ('result' in cellObject) return formatPreviewValue(cellObject.result);
    if (typeof cellObject.text === 'string') return cellObject.text;
    try {
      return JSON.stringify(cellObject);
    } catch {
      return String(cellObject);
    }
  }

  return String(value);
}

function normalizePreviewData(response: BiUploadPreviewResult): PreviewData {
  const filePreviews = response.files ?? [];
  if (filePreviews.length === 0) {
    throw new Error('预览数据格式异常');
  }

  // Merge all files' fields and preview rows
  const allFields = new Set<string>();
  let totalRowCount = 0;
  let totalSkipped = 0;
  const allPreviewRows: Record<string, unknown>[] = [];
  const fileNames: string[] = [];

  for (const fp of filePreviews) {
    if (!Array.isArray(fp.fields)) continue;
    fp.fields.forEach((f) => {
      if (typeof f.sourceField === 'string' && f.sourceField.length > 0) {
        allFields.add(f.sourceField);
      }
    });
    totalRowCount += Number.isFinite(fp.totalRows) ? fp.totalRows : 0;
    totalSkipped += Number.isFinite(fp.skippedRows) ? fp.skippedRows : 0;
    if (Array.isArray(fp.previewRows)) {
      allPreviewRows.push(...fp.previewRows);
    }
    fileNames.push(fp.fileName);
  }

  const columns = Array.from(allFields);
  if (columns.length === 0) {
    throw new Error('Excel 中未识别到有效字段');
  }

  return {
    fileName: fileNames.length === 1 ? fileNames[0] : `${fileNames.length} 个文件`,
    columns,
    rows: allPreviewRows.slice(0, 20),
    rowCount: totalRowCount,
    skippedRows: totalSkipped,
  };
}

function detectShopField(columns: string[]): string | undefined {
  const normalized = new Map(columns.map((col) => [col.trim().toLowerCase(), col]));
  for (const candidate of SHOP_FIELD_CANDIDATES) {
    const hit = normalized.get(candidate.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

export default function UploadModal({
  open,
  onCancel,
  onSuccess,
  projects,
  defaultProjectId,
  dashboardOptions,
  lockContext = false,
}: UploadModalProps) {
  const defaultDashboardType = 'operation';
  const [form] = Form.useForm();
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [allFiles, setAllFiles] = useState<File[]>([]);
  const [previewFields, setPreviewFields] = useState<PreviewFieldInfo[]>([]);
  const [shopField, setShopField] = useState<string | undefined>(undefined);

  const selectedProject = Form.useWatch('projectId', form);

  // 预览后自动识别表格里的店铺列（店铺名称是数据字段，不在系统里设置）
  const detectedShopField = previewData ? detectShopField(previewData.columns) : undefined;
  const effectiveShopField = shopField ?? detectedShopField;

  useEffect(() => {
    if (open) {
      setShopField(undefined);
      setPreviewFields([]);
      if (defaultProjectId) {
        form.setFieldValue('projectId', defaultProjectId);
      }
      form.setFieldValue('dashboardType', defaultDashboardType);
    }
  }, [defaultProjectId, form, open]);

  const handlePreview = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setPreviewLoading(true);
    setPreviewData(null);
    try {
      const values = await form.validateFields(['projectId', 'dashboardType']).catch(() => null);
      if (!values?.projectId) {
        message.warning('请先选择所属项目');
        setPreviewLoading(false);
        return;
      }
      const formData = new FormData();
      formData.append('projectId', values.projectId);
      formData.append('dashboardType', values.dashboardType || 'operation');
      files.forEach((f) => formData.append('files', f));
      const res = await biApi.uploadPreview(formData);
      setPreviewData(normalizePreviewData(res));
      setPreviewFields((res.allFields ?? []) as PreviewFieldInfo[]);
      setShopField(undefined);
    } catch (e) {
      console.error('预览失败', e);
      message.error(e instanceof Error ? e.message : '文件预览失败');
    } finally {
      setPreviewLoading(false);
    }
  }, [form]);

  const uploadProps: UploadProps = {
    fileList,
    multiple: true,
    accept: '.xlsx,.xls',
    beforeUpload: (file, allSelectedFiles) => {
      const invalidFile = allSelectedFiles.find(
        (selected) => !/\.(xlsx|xls)$/i.test(selected.name),
      );
      if (invalidFile) {
        message.error(`文件「${invalidFile.name}」不是 .xlsx 或 .xls 格式`);
        return Upload.LIST_IGNORE;
      }
      // Collect all valid File objects from the upload selection
      const validFiles = allSelectedFiles
        .map((f) => (f as UploadFile).originFileObj as File)
        .filter(Boolean);
      setAllFiles(validFiles);
      handlePreview(validFiles);
      return false;
    },
    onChange: ({ fileList: newFileList }) => {
      setFileList(newFileList);
      const validFiles = newFileList
        .map((f) => f.originFileObj as File)
        .filter(Boolean);
      setAllFiles(validFiles);
    },
    onRemove: () => {
      setPreviewData(null);
      setAllFiles([]);
    },
  };

  const handleUpload = async () => {
    try {
      await form.validateFields();
    } catch {
      return;
    }

    if (allFiles.length === 0) {
      message.warning('请先选择文件');
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    let interval: ReturnType<typeof setInterval> | undefined;

    try {
      let progress = 0;
      interval = setInterval(() => {
        progress += Math.random() * 20;
        if (progress > 90) {
          progress = 90;
          clearInterval(interval);
        }
        setUploadProgress(Math.floor(progress));
      }, 200);

      const values = form.getFieldsValue();
      const formData = new FormData();
      formData.append('projectId', values.projectId || '');
      formData.append('dashboardType', values.dashboardType || 'operation');
      formData.append('datasetName', values.datasetName || '新数据集');
      // 把识别到的店铺列映射为统一字段「店铺」，作为店铺维度来源
      if (previewFields.length > 0 && effectiveShopField) {
        const mappings = previewFields.map((field) =>
          field.sourceField === effectiveShopField ? { ...field, targetField: '店铺' } : field,
        );
        formData.append('fieldMappings', JSON.stringify(mappings));
      }
      allFiles.forEach((f) => formData.append('files', f));
      const result = await biApi.uploadConfirm(formData);

      clearInterval(interval);
      interval = undefined;
      setUploadProgress(100);

      message.success(`上传成功，共 ${result.rowCount} 条数据`);
      onSuccess?.();
      handleCancel();
    } catch (e) {
      console.error('上传失败', e);
      message.error(e instanceof Error ? e.message : '上传失败，请检查文件格式');
    } finally {
      if (interval) clearInterval(interval);
      setUploading(false);
    }
  };

  const handleCancel = () => {
    form.resetFields();
    setFileList([]);
    setPreviewData(null);
    setAllFiles([]);
    setUploadProgress(0);
    onCancel();
  };

  const previewColumns = previewData?.columns.map((col) => ({
    title: col,
    dataIndex: col,
    key: col,
    ellipsis: true,
    width: 150,
    render: (value: unknown) => formatPreviewValue(value),
  }));

  return (
    <Modal
      title={
        <Space>
          <UploadOutlined />
          上传数据
        </Space>
      }
      open={open}
      onCancel={handleCancel}
      width={800}
      footer={null}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" initialValues={{ projectId: defaultProjectId, dashboardType: defaultDashboardType }}>
        <Form.Item
          name="projectId"
          label="所属项目"
          rules={[{ required: true, message: '请选择所属项目' }]}
          tooltip="数据按店铺维度上传，表格里的「店铺」列即为该项目下的店铺"
        >
          <ServhubSelect
            placeholder="请选择项目"
            options={projects ?? []}
            showSearch
            optionFilterProp="label"
            disabled={lockContext}
          />
        </Form.Item>

        <Form.Item
          name="dashboardType"
          label="看板类型"
          rules={[{ required: true, message: '请选择看板类型' }]}
        >
          <ServhubSelect
            placeholder="请选择看板类型"
            options={dashboardOptions || [
              { value: 'operation', label: '运营版' },
              { value: 'service', label: '客服版' },
            ]}
            disabled={lockContext}
          />
        </Form.Item>

        <Form.Item name="datasetName" label="数据集名称">
          <ServhubSelect
            placeholder="选择数据集名称（可选，留空自动生成）"
            showSearch
            allowClear
            options={[
              { value: '日常数据', label: '日常数据' },
              { value: '月度汇总', label: '月度汇总' },
              { value: '活动数据', label: '活动数据' },
              { value: '自定义数据', label: '自定义数据' },
            ]}
          />
        </Form.Item>

        <Form.Item label="文件上传">
          <Dragger {...uploadProps}>
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">点击或拖拽文件到此区域上传</p>
            <p className="ant-upload-hint">
              支持 .xlsx、.xls 格式的 Excel 文件，单个文件不超过 50MB
            </p>
          </Dragger>
        </Form.Item>

        {uploading && (
          <Form.Item label="上传进度">
            <Progress percent={uploadProgress} status="active" />
          </Form.Item>
        )}

        {previewData && (
          <div style={{ marginTop: 16 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <Title level={5} style={{ margin: 0 }}>
                <FileExcelOutlined style={{ color: '#5e9a22' }} /> 解析预览
              </Title>
              <Space size="small">
                <Tag>{previewData.fileName}</Tag>
                <Tag color="green">
                  <CheckCircleOutlined /> 字段: {previewData.columns.length} 个
                </Tag>
                <Tag color="blue">
                  数据: {previewData.rowCount} 行
                </Tag>
                {previewData.skippedRows > 0 && (
                  <Tag color="orange">跳过: {previewData.skippedRows} 行</Tag>
                )}
              </Space>
            </div>

            <Alert
              type={effectiveShopField ? 'success' : 'warning'}
              showIcon
              style={{ marginBottom: 12 }}
              message={
                effectiveShopField
                  ? `已识别店铺列：${effectiveShopField}（该列的值即项目下的店铺）`
                  : '未识别到店铺列（如「店铺名称」「门店」），可在下方手动指定'
              }
              description={
                <ServhubSelect
                  placeholder="手动指定店铺列"
                  value={effectiveShopField}
                  onChange={(value?: string) => setShopField(value)}
                  options={previewData.columns.map((col) => ({ value: col, label: col }))}
                  showSearch
                  optionFilterProp="label"
                  allowClear
                  style={{ minWidth: 220, marginTop: 8 }}
                />
              }
            />

            <Alert
              type="info"
              showIcon
              message="字段列表"
              description={
                <Space size={[4, 4]} wrap>
                  {previewData.columns.map((col) => (
                    <Tag key={col}>{col}</Tag>
                  ))}
                </Space>
              }
              style={{ marginBottom: 12 }}
            />

            <div style={{ maxHeight: 240, overflow: 'auto', border: '1px solid #f0f0f0', borderRadius: 6 }}>
              <Table
                dataSource={previewData.rows.slice(0, 5)}
                columns={previewColumns || []}
                pagination={false}
                size="small"
                rowKey={(_, index) => String(index)}
                loading={previewLoading}
              />
            </div>
            {previewData.rowCount > 5 && (
              <Text type="secondary" style={{ fontSize: 12, marginTop: 8, display: 'block' }}>
                仅显示前 5 行，共 {previewData.rowCount} 行数据
              </Text>
            )}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            marginTop: 24,
            borderTop: '1px solid #f0f0f0',
            paddingTop: 16,
          }}
        >
          <Space>
            <Button onClick={handleCancel}>取消</Button>
            <Button
              type="primary"
              icon={<UploadOutlined />}
              onClick={handleUpload}
              loading={uploading}
              disabled={!selectedProject || allFiles.length === 0}
            >
              确认上传
            </Button>
          </Space>
        </div>
      </Form>
    </Modal>
  );
}
