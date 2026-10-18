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
  shops: Array<{ value: string; label: string; projectId?: string | null }>;
  defaultShopId?: string;
  defaultDashboardType?: string;
  dashboardOptions?: Array<{ value: string; label: string }>;
  lockContext?: boolean;
  // 项目模式：数据仍按店铺维度上传，但先选项目可快速定位项目下的店铺
  projects?: Array<{ value: string; label: string }>;
  defaultProjectId?: string;
}

interface PreviewData {
  fileName: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  skippedRows: number;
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

export default function UploadModal({
  open,
  onCancel,
  onSuccess,
  shops,
  defaultShopId,
  defaultDashboardType = 'operation',
  dashboardOptions,
  lockContext = false,
  projects,
  defaultProjectId,
}: UploadModalProps) {
  const [form] = Form.useForm();
  const [projectFilter, setProjectFilter] = useState<string>(defaultProjectId ?? '');
  const [fileList, setFileList] = useState<UploadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [allFiles, setAllFiles] = useState<File[]>([]);

  const selectedShop = Form.useWatch('shopId', form);

  // 项目模式下可选店铺收敛到所选项目
  const filteredShops = projectFilter
    ? shops.filter((shop) => shop.projectId === projectFilter)
    : shops;

  useEffect(() => {
    if (open) {
      setProjectFilter(defaultProjectId ?? '');
      if (defaultShopId) {
        form.setFieldValue('shopId', defaultShopId);
      }
      form.setFieldValue('dashboardType', defaultDashboardType);
    }
  }, [defaultDashboardType, defaultShopId, defaultProjectId, form, open]);

  // 切换项目后，若当前店铺不属于该项目则清空，避免误传到别的店铺
  useEffect(() => {
    if (!open || !projectFilter) return;
    const currentShopId = form.getFieldValue('shopId');
    if (currentShopId && !filteredShops.some((shop) => shop.value === currentShopId)) {
      form.setFieldValue('shopId', undefined);
    }
  }, [projectFilter, filteredShops, form, open]);

  const handlePreview = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setPreviewLoading(true);
    setPreviewData(null);
    try {
      const values = await form.validateFields(['shopId', 'dashboardType']).catch(() => null);
      if (!values?.shopId) {
        message.warning('请先选择店铺');
        setPreviewLoading(false);
        return;
      }
      const formData = new FormData();
      formData.append('shopId', values.shopId);
      formData.append('dashboardType', values.dashboardType || 'operation');
      files.forEach((f) => formData.append('files', f));
      const res = await biApi.uploadPreview(formData);
      setPreviewData(normalizePreviewData(res));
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
      formData.append('shopId', values.shopId);
      formData.append('dashboardType', values.dashboardType || 'operation');
      formData.append('datasetName', values.datasetName || '新数据集');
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
      <Form form={form} layout="vertical" initialValues={{ shopId: undefined, dashboardType: defaultDashboardType }}>
        {projects && projects.length > 0 && (
          <Form.Item label="所属项目" tooltip="数据按店铺维度上传，先选项目可快速定位项目下的店铺">
            <ServhubSelect
              value={projectFilter || undefined}
              onChange={(value?: string) => setProjectFilter(value || '')}
              placeholder="全部项目"
              options={projects}
              showSearch
              optionFilterProp="label"
              allowClear
            />
          </Form.Item>
        )}

        <Form.Item
          name="shopId"
          label="店铺选择"
          rules={[{ required: true, message: '请选择店铺' }]}
        >
          <ServhubSelect
            placeholder="请选择店铺"
            options={filteredShops}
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
                <FileExcelOutlined style={{ color: '#52c41a' }} /> 解析预览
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
              disabled={!selectedShop || allFiles.length === 0}
            >
              确认上传
            </Button>
          </Space>
        </div>
      </Form>
    </Modal>
  );
}
