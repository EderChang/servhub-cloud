import { create } from 'zustand';
import { entitiesApi, type EntityDef } from '../api';
import { tenantKey } from '../utils/tenantStorage';

interface EntityState {
  entities: EntityDef[];
  loading: boolean;
  loaded: boolean;
  loadEntities: (force?: boolean) => Promise<void>;
  updateEntity: (entity: EntityDef) => void;
}

// 实体可见性按租户隔离：同浏览器切租户或多标签不能复用上一租户的实体列表
const entityCacheKey = () => tenantKey('servhub:accessible-entities');

function readEntityCache(): EntityDef[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(sessionStorage.getItem(entityCacheKey()) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const cachedEntities = readEntityCache();

export const useEntityStore = create<EntityState>((set, get) => ({
  entities: cachedEntities,
  loading: false,
  loaded: cachedEntities.length > 0,

  loadEntities: async (force = false) => {
    const { loaded, loading } = get();
    if (loaded && !force && !loading) return;
    if (loading) return;
    set({ loading: true });
    try {
      const res = await entitiesApi.accessible({ pageSize: 200 });
      sessionStorage.setItem(entityCacheKey(), JSON.stringify(res.items));
      set({ entities: res.items, loaded: true, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  updateEntity: (entity) => {
    set((state) => {
      const index = state.entities.findIndex((item) => item.id === entity.id);
      if (index < 0) return { entities: [...state.entities, entity] };
      const entities = [...state.entities];
      entities[index] = { ...entities[index], ...entity };
      return { entities };
    });
  },

}));

// 暴露到 window 供 PageTabs 等非 React 组件读取实体标签
if (typeof window !== 'undefined') {
  (window as any).__entityStore__ = useEntityStore;
}
