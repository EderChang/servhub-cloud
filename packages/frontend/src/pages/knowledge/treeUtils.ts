import type { KnowledgeProjectStat, KnowledgeTreeNode } from '../../api';

export interface HeadingItem {
  id: string;
  level: number;
  text: string;
}

/** 扁平化知识树（先序） */
export function flattenTree(nodes: KnowledgeTreeNode[]): KnowledgeTreeNode[] {
  const result: KnowledgeTreeNode[] = [];
  const walk = (list: KnowledgeTreeNode[]) => {
    list.forEach((node) => {
      result.push(node);
      if (node.children?.length) walk(node.children);
    });
  };
  walk(nodes);
  return result;
}

/** 从根到目标节点的路径（含目标） */
export function findPath(nodes: KnowledgeTreeNode[], id: string): KnowledgeTreeNode[] {
  const walk = (list: KnowledgeTreeNode[], trail: KnowledgeTreeNode[]): KnowledgeTreeNode[] | null => {
    for (const node of list) {
      const next = [...trail, node];
      if (node.id === id) return next;
      if (node.children?.length) {
        const found = walk(node.children, next);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(nodes, []) ?? [];
}

export function findNode(nodes: KnowledgeTreeNode[], id: string): KnowledgeTreeNode | null {
  return flattenTree(nodes).find((node) => node.id === id) ?? null;
}

/** 收集某节点及其所有后代 ID（移动时禁止选自己与后代） */
export function collectSelfAndDescendantIds(node: KnowledgeTreeNode): string[] {
  const ids = [node.id];
  const walk = (item: KnowledgeTreeNode) => {
    item.children?.forEach((child) => {
      ids.push(child.id);
      walk(child);
    });
  };
  walk(node);
  return ids;
}

export function countDocuments(nodes: KnowledgeTreeNode[]): number {
  return flattenTree(nodes).filter((node) => node.type === 'document').length;
}

export interface ParentOption {
  value: string;
  title: string;
  children?: ParentOption[];
}

/** 生成「移动到 / 新建于」的父级树（排除自身与后代） */
export function buildParentOptions(
  nodes: KnowledgeTreeNode[],
  excludeIds: string[] = [],
): ParentOption[] {
  const excluded = new Set(excludeIds);
  const walk = (list: KnowledgeTreeNode[]): ParentOption[] =>
    list
      .filter((node) => !excluded.has(node.id))
      .map((node) => {
        const option: ParentOption = { value: node.id, title: node.title };
        if (node.children?.length) {
          const children = walk(node.children);
          if (children.length) option.children = children;
        }
        return option;
      })
      .filter((option) => option.value);
  return walk(nodes);
}

/**
 * 为 HTML 标题补上锚点 id，并返回大纲。
 * 只取 h1~h3，用于右侧目录。
 */
export function withHeadingIds(html: string): { html: string; headings: HeadingItem[] } {
  if (!html || !/<h[1-6][\s>]/i.test(html)) return { html, headings: [] };
  try {
    const doc = new DOMParser().parseFromString(`<div id="__kb_root">${html}</div>`, 'text/html');
    const root = doc.getElementById('__kb_root');
    if (!root) return { html, headings: [] };
    const headings: HeadingItem[] = [];
    root.querySelectorAll('h1,h2,h3').forEach((element, index) => {
      const text = (element.textContent ?? '').trim();
      if (!text) return;
      const id = `kb-h-${index}`;
      element.setAttribute('id', id);
      headings.push({
        id,
        level: Number(element.tagName.slice(1)),
        text,
      });
    });
    return { html: root.innerHTML, headings };
  } catch {
    return { html, headings: [] };
  }
}

export interface ProjectGroup {
  key: string;
  projectId: string | null;
  name: string;
  color?: string;
  nodes: KnowledgeTreeNode[];
}

/**
 * 「全部项目」视图下按项目分组。
 * 节点自身的 projectId 可能为 null（公共知识），统一归到「公共知识」组。
 */
export function groupRootsByProject(
  roots: KnowledgeTreeNode[],
  projects: KnowledgeProjectStat[],
  sharedName = '公共知识',
): ProjectGroup[] {
  const projectMap = new Map(projects.map((project) => [project.id, project]));
  const groups = new Map<string, ProjectGroup>();

  roots.forEach((node) => {
    const key = node.projectId ?? 'shared';
    let group = groups.get(key);
    if (!group) {
      const project = node.projectId ? projectMap.get(node.projectId) : undefined;
      group = {
        key,
        projectId: node.projectId,
        name: node.projectId ? project?.name ?? '未知项目' : sharedName,
        color: project?.color,
        nodes: [],
      };
      groups.set(key, group);
    }
    group.nodes.push(node);
  });

  // 顺序：公共知识优先，其余按项目名称
  return Array.from(groups.values()).sort((a, b) => {
    if (a.projectId === null) return -1;
    if (b.projectId === null) return 1;
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
}

/** 提取纯文本用于卡片摘要 */
export function htmlToText(html: string, maxLength = 140): string {
  const text = String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}
