import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Form,
  Input,
  Modal,
  Result,
  Select,
  Space,
  Spin,
  Steps,
  Switch,
  Tag,
  Tree,
  TreeSelect,
  Typography,
  message,
} from 'antd';
import type { DataNode } from 'antd/es/tree';
import {
  CloudSyncOutlined,
  FileTextOutlined,
  TableOutlined,
} from '@ant-design/icons';
import {
  knowledgeApi,
  type FeishuImportResult,
  type FeishuKnowledgeConfig,
  type FeishuSpace,
  type KnowledgeProjectStat,
  type KnowledgeTreeNode,
} from '../../api';
import { buildParentOptions } from './treeUtils';
import HelpTip from '../../components/HelpTip';

const { Text } = Typography;

interface FeishuSyncModalProps {
  open: boolean;
  projects: KnowledgeProjectStat[];
  tree: KnowledgeTreeNode[];
  defaultProjectId?: string | null;
  onClose: () => void;
  onImported: () => void;
}

const OBJ_ICON: Record<string, React.ReactNode> = {
  docx: <FileTextOutlined style={{ color: 'var(--servhub-primary)' }} />,
  doc: <FileTextOutlined style={{ color: 'var(--servhub-primary)' }} />,
  sheet: <TableOutlined style={{ color: '#5e9a22' }} />,
  bitable: <TableOutlined style={{ color: '#2f80ed' }} />,
};

function toTreeData(nodes: Awaited<ReturnType<typeof knowledgeApi.feishu.nodes>>): DataNode[] {
  return nodes.map((node) => ({
    key: node.token,
    title: (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        {OBJ_ICON[node.objType] ?? <FileTextOutlined />}
        <span>{node.title}</span>
        {node.hasChild && <Tag bordered={false} style={{ margin: 0, fontSize: 10 }}>含子级</Tag>}
      </span>
    ),
    isLeaf: !node.hasChild,
  }));
}

/** 只保留没有被「已选祖先」覆盖的节点，避免重复导入 */
function topLevelChecked(checkedKeys: React.Key[], treeData: DataNode[]): string[] {
  const checked = new Set(checkedKeys.map(String));
  const result: string[] = [];
  const walk = (nodes: DataNode[], parentChecked: boolean) => {
    nodes.forEach((node) => {
      const isChecked = checked.has(String(node.key));
      if (isChecked && !parentChecked) result.push(String(node.key));
      if (node.children) walk(node.children, isChecked || parentChecked);
    });
  };
  walk(treeData, false);
  return result;
}

export default function FeishuSyncModal({
  open,
  projects,
  tree,
  defaultProjectId,
  onClose,
  onImported,
}: FeishuSyncModalProps) {
  const [step, setStep] = useState(0);
  const [config, setConfig] = useState<FeishuKnowledgeConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [spaces, setSpaces] = useState<FeishuSpace[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(false);
  const [spacesLoaded, setSpacesLoaded] = useState(false);
  const [spaceId, setSpaceId] = useState<string | undefined>();
  const [treeData, setTreeData] = useState<DataNode[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);
  const [checkedKeys, setCheckedKeys] = useState<React.Key[]>([]);
  const [projectId, setProjectId] = useState<string>('__shared__');
  const [parentId, setParentId] = useState<string | undefined>();
  const [includeDescendants, setIncludeDescendants] = useState(true);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<FeishuImportResult | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [linkValue, setLinkValue] = useState('');
  const [importingLink, setImportingLink] = useState(false);
  const autoJumped = useRef(false);

  // 表单
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [apiBase, setApiBase] = useState<'feishu' | 'larksuite'>('feishu');
  const [webBase, setWebBase] = useState('');

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const data = await knowledgeApi.feishu.getConfig();
      setConfig(data);
      setAppId(data.appId);
      setApiBase(data.apiBase);
      setWebBase(data.webBase);
      setAppSecret('');
    } catch {
      setConfig(null);
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    autoJumped.current = false;
    setStep(0);
    setResult(null);
    setSpaceId(undefined);
    setTreeData([]);
    setCheckedKeys([]);
    setParentId(undefined);
    setProjectId(defaultProjectId ?? '__shared__');
    void loadConfig();
  }, [open, defaultProjectId, loadConfig]);

  // 已配置过应用时直接进入「选择内容」，不用每次重填密钥
  useEffect(() => {
    if (open && step === 0 && config?.hasSecret && !autoJumped.current) {
      autoJumped.current = true;
      setStep(1);
    }
  }, [open, step, config?.hasSecret]);

  const parentOptions = useMemo(() => buildParentOptions(tree), [tree]);

  const handleSaveAndTest = async () => {
    if (!appId.trim()) {
      message.warning('请填写飞书应用的 App ID');
      return;
    }
    if (!appSecret.trim() && !config?.hasSecret) {
      message.warning('请填写 App Secret');
      return;
    }
    setSaving(true);
    try {
      await knowledgeApi.feishu.saveConfig({
        appId: appId.trim(),
        appSecret: appSecret.trim() || undefined,
        apiBase,
        webBase: webBase.trim(),
      });
      const tested = await knowledgeApi.feishu.test();
      if (tested.spaceCount > 0) message.success(tested.message);
      else message.warning(tested.message);
      await loadConfig();
      setStep(1);
    } catch (error: any) {
      message.error(error?.message ?? '连接失败，请检查应用权限');
    } finally {
      setSaving(false);
    }
  };

  const loadSpaces = useCallback(async () => {
    setLoadingSpaces(true);
    try {
      const data = await knowledgeApi.feishu.spaces();
      setSpaces(data);
      setSpacesLoaded(true);
      if (!data.length) message.warning('该应用暂无可访问的知识空间，请在飞书开放平台添加知识库权限');
    } catch (error: any) {
      setSpacesLoaded(true);
      message.error(error?.message ?? '获取知识空间失败');
    } finally {
      setLoadingSpaces(false);
    }
  }, []);

  useEffect(() => {
    if (step !== 1 || spaces.length) return;
    void loadSpaces();
  }, [step, spaces.length, loadSpaces]);

  const loadSpaceRoot = useCallback(async (targetSpaceId: string) => {
    setLoadingTree(true);
    setCheckedKeys([]);
    try {
      const nodes = await knowledgeApi.feishu.nodes(targetSpaceId);
      setTreeData(toTreeData(nodes));
    } catch (error: any) {
      setTreeData([]);
      message.error(error?.message ?? '加载节点失败');
    } finally {
      setLoadingTree(false);
    }
  }, []);

  const handleSpaceChange = (value: string) => {
    setSpaceId(value);
    void loadSpaceRoot(value);
  };

  const handleLoadData = async (node: DataNode) => {
    if (!spaceId) return;
    try {
      const children = await knowledgeApi.feishu.nodes(spaceId, String(node.key));
      const childData = toTreeData(children);
      const insert = (nodes: DataNode[]): DataNode[] =>
        nodes.map((item) => {
          if (item.key === node.key) return { ...item, children: childData };
          if (item.children) return { ...item, children: insert(item.children) };
          return item;
        });
      setTreeData((prev) => insert(prev));
    } catch (error: any) {
      message.error(error?.message ?? '加载子节点失败');
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await knowledgeApi.feishu.syncAll();
      if (res.synced > 0) message.success(`已重新同步 ${res.synced}/${res.total} 篇文档`);
      else
        message.info(
          res.total === 0
            ? '当前还没有从飞书导入的文档：先在下面选择知识空间节点导入，或用「粘贴文档链接」导入单篇'
            : '没有需要同步的飞书文档',
        );
      if (res.failures.length) {
        message.warning(`${res.failures.length} 篇同步失败：${res.failures[0]?.title ?? ''}`);
      }
      onImported();
    } catch (error: any) {
      message.error(error?.message ?? '批量同步失败');
    } finally {
      setSyncingAll(false);
    }
  };

  const handleImport = async () => {    const tokens = topLevelChecked(checkedKeys, treeData);
    if (!spaceId || !tokens.length) {
      message.warning('请选择要导入的飞书节点');
      return;
    }
    setImporting(true);
    try {
      const res = await knowledgeApi.feishu.import({
        spaceId,
        tokens,
        parentId: parentId ?? null,
        projectId: projectId === '__shared__' ? null : projectId,
        includeDescendants,
      });
      setResult(res);
      setStep(2);
      onImported();
    } catch (error: any) {
      message.error(error?.message ?? '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const handleImportLink = async () => {
    if (!linkValue.trim()) {
      message.warning('请粘贴飞书文档链接');
      return;
    }
    setImportingLink(true);
    try {
      const res = await knowledgeApi.feishu.importLink({
        url: linkValue.trim(),
        parentId: parentId ?? null,
        projectId: projectId === '__shared__' ? null : projectId,
        includeDescendants,
      });
      setResult(res);
      setStep(2);
      onImported();
    } catch (error: any) {
      message.error(error?.message ?? '导入失败');
    } finally {
      setImportingLink(false);
    }
  };

  return (
    <Modal
      open={open}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <CloudSyncOutlined style={{ color: 'var(--servhub-primary)' }} />
          从飞书知识库同步
        </span>
      }
      width={720}
      onCancel={onClose}
      destroyOnHidden
      footer={
        step === 2 ? (
          <Button type="primary" onClick={onClose}>完成</Button>
        ) : (
          <Space>
            <Button onClick={onClose}>取消</Button>
            {step === 0 ? (
              <>
                <Button onClick={() => setStep(1)} disabled={!config?.hasSecret}>跳过配置</Button>
                <Button type="primary" loading={saving} onClick={handleSaveAndTest}>
                  保存并测试连接
                </Button>
              </>
            ) : (
              <>
                <Button onClick={() => setStep(0)}>上一步</Button>
                <Button type="primary" loading={importing} onClick={handleImport}>
                  导入所选（{topLevelChecked(checkedKeys, treeData).length}）
                </Button>
              </>
            )}
          </Space>
        )
      }
    >
      <Steps
        className="kb-feishu__steps"
        size="small"
        current={step}
        items={[{ title: '应用配置' }, { title: '选择内容' }, { title: '导入结果' }]}
      />

      {step === 0 && (
        <Spin spinning={loadingConfig}>
          <Form layout="vertical" size="middle">
            <Form.Item
              label={(
                <Space size={4}>
                  App ID
                  <HelpTip title="在飞书开放平台创建自建应用，开通「知识库」与「云文档」读取权限，并把应用加入目标知识空间（或设置知识空间可见范围）。" />
                </Space>
              )}
              required
            >
              <Input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="cli_xxxxxxxx" />
            </Form.Item>
            <Form.Item label="App Secret" required={!config?.hasSecret}>
              <Input.Password
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder={config?.hasSecret ? '已保存，留空则不修改' : '请输入 App Secret'}
              />
            </Form.Item>
            <Form.Item label="开放平台">
              <Select
                value={apiBase}
                onChange={setApiBase}
                options={[
                  { value: 'feishu', label: '飞书（open.feishu.cn）' },
                  { value: 'larksuite', label: 'Lark 国际版（open.larksuite.com）' },
                ]}
              />
            </Form.Item>
            <Form.Item
              label="组织域名（可选，用于「在飞书中打开」链接）"
              extra="例如 https://yourcompany.feishu.cn"
            >
              <Input value={webBase} onChange={(e) => setWebBase(e.target.value)} placeholder="https://xxx.feishu.cn" />
            </Form.Item>
          </Form>
          {config?.lastError && (
            <Alert type="error" showIcon message="上次连接失败" description={config.lastError} />
          )}
        </Spin>
      )}

      {step === 1 && (
        <div>
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                选择要导入的飞书节点；已导入过的节点会按最新内容更新，不会重复创建。
              </Text>
              <Button size="small" icon={<CloudSyncOutlined />} loading={syncingAll} onClick={handleSyncAll}>
                重新同步已导入
              </Button>
            </div>
            {spacesLoaded && spaces.length === 0 ? (
              <Alert
                type="warning"
                showIcon
                message="应用暂时看不到任何知识空间"
                description={
                  <div style={{ fontSize: 12, lineHeight: 1.9 }}>
                    <div>凭证是有效的，但飞书只会把「应用已加入」的知识空间返回给应用，一个都没加入时列表就是空的（不是接口报错）。任选一种方式授权后点「重新加载」：</div>
                    <div>① 把应用机器人拉进一个群 → 飞书知识空间「设置 → 成员」把该群添加为成员（整库同步推荐）</div>
                    <div>② 打开知识空间 → 右上角「··· → 更多 → 添加应用」选择该应用并授予可阅读权限</div>
                    <div>③ 只同步个别文档：直接在文档页「分享」给应用，然后用下面的「粘贴文档链接导入」</div>
                    <div style={{ marginTop: 8 }}>
                      <Space>
                        <Button size="small" loading={loadingSpaces} onClick={() => {
                          setSpacesLoaded(false);
                          void loadSpaces();
                        }}>
                          重新加载
                        </Button>
                        <Button size="small" type="link" onClick={() => setStep(0)}>
                          检查应用配置
                        </Button>
                      </Space>
                    </div>
                  </div>
                }
              />
            ) : (
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>知识空间</Text>
                <Select
                  style={{ width: '100%', marginTop: 4 }}
                  placeholder={loadingSpaces ? '加载中…' : '选择要同步的知识空间'}
                  loading={loadingSpaces}
                  value={spaceId}
                  onChange={handleSpaceChange}
                  options={spaces.map((space) => ({
                    value: space.spaceId,
                    label: `${space.name}${space.visibility === 'private' ? '（私有）' : ''}`,
                  }))}
                  notFoundContent={loadingSpaces ? <Spin size="small" /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无可用空间" />}
                />
              </div>
            )}

            <div className="kb-feishu__tree">
              {loadingTree ? (
                <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
              ) : treeData.length ? (
                <Tree
                  checkable
                  selectable={false}
                  treeData={treeData}
                  loadData={handleLoadData}
                  checkedKeys={checkedKeys}
                  onCheck={(keys) => setCheckedKeys(keys as React.Key[])}
                  defaultExpandedKeys={[]}
                />
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={spaceId ? '该空间暂无节点' : '先选择知识空间'}
                  style={{ padding: 24 }}
                />
              )}
            </div>

            <div
              style={{
                border: '1px solid var(--servhub-border)',
                borderRadius: 8,
                padding: 12,
                background: 'var(--servhub-fill-soft)',
              }}
            >
              <Text type="secondary" style={{ fontSize: 12 }}>
                或直接粘贴飞书文档链接导入（单篇，不需要整库授权）
              </Text>
              <Space.Compact style={{ width: '100%', marginTop: 6 }}>
                <Input
                  value={linkValue}
                  onChange={(event) => setLinkValue(event.target.value)}
                  onPressEnter={() => void handleImportLink()}
                  placeholder="支持 /wiki/、/docx/、/sheets/、/base/ 链接"
                  allowClear
                />
                <Button type="primary" ghost loading={importingLink} onClick={() => void handleImportLink()}>
                  导入链接
                </Button>
              </Space.Compact>
            </div>

            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>导入到项目</Text>
                <Select
                  style={{ width: '100%', marginTop: 4 }}
                  value={projectId}
                  onChange={setProjectId}
                  options={[
                    { value: '__shared__', label: '公共知识（所有项目可见）' },
                    ...projects.map((project) => ({ value: project.id, label: project.name })),
                  ]}
                />
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <Text type="secondary" style={{ fontSize: 12 }}>导入到目录（可选）</Text>
                <TreeSelect
                  style={{ width: '100%', marginTop: 4 }}
                  value={parentId}
                  onChange={setParentId}
                  treeData={parentOptions}
                  allowClear
                  treeDefaultExpandAll
                  showSearch
                  treeNodeFilterProp="title"
                  placeholder="根目录"
                />
              </div>
            </div>

            <Checkbox checked={includeDescendants} onChange={(e) => setIncludeDescendants(e.target.checked)}>
              同时导入子节点（完整保留飞书目录结构）
            </Checkbox>

            <Alert
              type="warning"
              showIcon
              message="每个飞书节点会创建为一篇知识文档：文档按块转为富文本，电子表格/多维表格转为表格（保留表头、合并单元格与多工作表）。文件、思维笔记、幻灯片仅保留跳转链接。表格类节点需要应用开通「电子表格」「多维表格」读取权限。"
            />
          </Space>
        </div>
      )}

      {step === 2 && result && (
        <Result
          status={result.failed > 0 ? 'warning' : 'success'}
          icon={result.failed > 0 ? undefined : <CloudSyncOutlined style={{ color: 'var(--servhub-success)' }} />}
          title={`导入完成：新增 ${result.created} 篇，更新 ${result.updated} 篇`}
          subTitle={
            <div className="kb-feishu__result">
              <div>共处理节点 {result.total} 个{result.failed ? `，失败 ${result.failed} 个` : ''}</div>
              {result.truncated && <div style={{ color: 'var(--servhub-warning)' }}>已达到单次导入上限，可再次导入剩余节点</div>}
              {result.failures.length > 0 && (
                <div style={{ marginTop: 8, textAlign: 'left' }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>失败明细（最多显示 20 条）</Text>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 12 }}>
                    {result.failures.map((failure, index) => (
                      <li key={`${failure.title}-${index}`}>
                        {failure.title}：{failure.error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          }
        />
      )}
    </Modal>
  );
}
