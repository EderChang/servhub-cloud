import { create } from 'zustand';
import { entitiesApi, type EntityDef } from '../api';

interface EntityState {
  entities: EntityDef[];
  loading: boolean;
  loaded: boolean;
  loadEntities: (force?: boolean) => Promise<void>;
  updateEntity: (entity: EntityDef) => void;
  getEntityByName: (name: string) => EntityDef | undefined;
}

export const useEntityStore = create<EntityState>((set, get) => ({
  entities: [],
  loading: false,
  loaded: false,

  loadEntities: async (force = false) => {
    const { loaded, loading } = get();
    if (loaded && !force && !loading) return;
    if (loading) return;
    set({ loading: true });
    try {
      const res = await entitiesApi.accessible({ pageSize: 200 });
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

  getEntityByName: (name: string) => {
    return get().entities.find((e) => e.name === name);
  },
}));

// 暴露到 window 供 PageTabs 等非 React 组件读取实体标签
if (typeof window !== 'undefined') {
  (window as any).__entityStore__ = useEntityStore;
}
