import { createContext, useContext, useState, type ReactNode } from 'react';
import dayjs from 'dayjs';

const Context = createContext<{ projectId?: string; setProjectId: (id?: string) => void; month: string; setMonth: (month: string) => void } | null>(null);
export function ProjectProvider({ children }: { children: ReactNode }) {
  const [projectId, setProjectId] = useState<string>();
  const [month, setMonth] = useState(dayjs().format('YYYY-MM'));
  return <Context.Provider value={{ projectId, setProjectId, month, setMonth }}>{children}</Context.Provider>;
}
export function useProject() {
  const context = useContext(Context);
  if (!context) throw new Error('ProjectProvider is required');
  return context;
}
