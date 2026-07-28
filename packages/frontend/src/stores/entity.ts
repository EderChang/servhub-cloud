import { create } from 'zustand';
import { entitiesApi, type EntityDef } from '../api';

interface EntityState {
  entities: EntityDef[];
  loading: boolean;
  loaded: boolean;
  loadEntities: (force?: boolean) => Promise<void>;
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
      const res = await entitiesApi.list({ pageSize: 100 });
      set({ entities: res.items, loaded: true, loading: false });
    } catch {
      set({ loading: false });
    }
  },

  getEntityByName: (name: string) => {
    return get().entities.find((e) => e.name === name);
  },
}));
