import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'antd/dist/reset.css';
import FieldFilter, { type FilterCondition, type FilterField } from '../src/pages/bi/components/FieldFilter';

const fields: FilterField[] = [
  { value: '__bi_project', label: '项目', type: 'string', filterControl: 'select', options: [{ value: 'p1', label: '测试项目甲' }, { value: 'p2', label: '测试项目乙' }] },
  { value: '__bi_shop', label: '店铺', type: 'string', filterControl: 'select', options: [{ value: 's1', label: '测试店铺甲' }, { value: 's2', label: '测试店铺乙' }] },
  { value: '__bi_agent', label: '客服', type: 'string', filterControl: 'select', options: [{ value: '001', label: '测试客服甲' }], optionsTruncated: true },
  { value: 'amount', label: '销售额', type: 'number', filterControl: 'number' },
  { value: 'recordDate', label: '记录日期', type: 'date', filterControl: 'date' },
  { value: 'notes', label: '备注', type: 'string', filterControl: 'input' },
];

function TestView() {
  const [filters, setFilters] = useState<FilterCondition[]>([
    { field: '__bi_project', operator: 'eq', value: '' },
    { field: 'amount', operator: 'gte', value: 0 },
    { field: 'recordDate', operator: 'gte', value: '2026-10-01' },
    { field: 'notes', operator: 'contains', value: '' },
  ]);
  const loadOptions = async (_field: string, search: string) => [{ value: '249', label: '测试客服249' }].filter((option) => option.label.includes(search));
  return <main style={{ maxWidth: 900, padding: 24 }}>
    <section aria-label="Card filters"><FieldFilter fields={fields} value={filters} onChange={setFilters} loadOptions={loadOptions} /></section>
    <section aria-label="Global filters" style={{ marginTop: 24 }}><FieldFilter compact fields={fields} value={filters} onChange={setFilters} loadOptions={loadOptions} /></section>
    <pre aria-label="Selected filters" style={{ whiteSpace: 'pre-wrap', marginTop: 24 }}>{JSON.stringify(filters)}</pre>
  </main>;
}

createRoot(document.getElementById('root')!).render(<TestView />);
