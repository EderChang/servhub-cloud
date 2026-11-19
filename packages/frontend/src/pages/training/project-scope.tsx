// 培训项目标签与项目筛选：学员端按项目区分内容，管理端按项目筛选
import { useEffect, useState } from 'react';
import { Select, Tag } from 'antd';
import { trainingApi, type TrainingProjectOption } from '../../api';

/** 读取项目列表（管理端接口，学员端也可读——用于显示归属名称） */
export function useTrainingProjects(): TrainingProjectOption[] {
  const [projects, setProjects] = useState<TrainingProjectOption[]>([]);
  useEffect(() => {
    trainingAdminListProjects().then(setProjects).catch(() => undefined);
  }, []);
  return projects;
}

// 单独包一层，学员端调用失败时静默降级为空列表
async function trainingAdminListProjects(): Promise<TrainingProjectOption[]> {
  try {
    const { trainingAdminApi } = await import('../../api');
    return await trainingAdminApi.listProjects();
  } catch {
    return [];
  }
}

/**
 * 项目标签：显示内容归属的项目。
 * projectId 为空 = 全体客服通用。
 */
export function ProjectTag({
  projectId,
  projects,
  fallback = '通用',
}: {
  projectId?: string | null;
  projects: TrainingProjectOption[];
  fallback?: string;
}) {
  // 项目归属只表达信息，不做彩色强调：统一中性标签
  if (!projectId) return <Tag bordered={false}>通用</Tag>;
  const p = projects.find((x) => x.id === projectId);
  return (
    <Tag bordered={false} title={p ? `${p.name}（${p.code}）` : projectId}>
      {p?.name ?? fallback}
    </Tag>
  );
}

/** 项目筛选下拉（管理端用）：shared=仅通用，all/undefined=全部 */
export function ProjectFilter({
  projects,
  value,
  onChange,
  allowShared = true,
}: {
  projects: TrainingProjectOption[];
  value?: string | null;
  onChange?: (v: string | undefined) => void;
  allowShared?: boolean;
}) {
  return (
    <Select
      allowClear
      showSearch
      optionFilterProp="label"
      value={value ?? undefined}
      placeholder="全部项目"
      style={{ width: 180 }}
      onChange={(v) => onChange?.(v ?? undefined)}
      options={[
        ...(allowShared ? [{ value: 'shared', label: '全体客服通用' }] : []),
        ...projects.map((p) => ({ value: p.id, label: `${p.name}（${p.code}）` })),
      ]}
    />
  );
}
