const test = require('node:test');
const assert = require('node:assert/strict');
const { BiDataService } = require('../dist/modules/bi/bi-data.service');
const { BiShopService } = require('../dist/modules/bi/bi-shop.service');
const { BiExportService } = require('../dist/modules/bi/bi-export.service');
const { BiLayoutService } = require('../dist/modules/bi/bi-layout.service');
const { matchesBiFilter, isDimensionField, isDateValue } = require('../dist/modules/bi/bi-semantics');

const shops = [
  { id: 's1', name: 'Shop One', platform: 'taobao', config: JSON.stringify({ projectId: 'p1' }) },
  { id: 's2', name: 'Shop Two', platform: 'jd', config: JSON.stringify({ projectId: 'p2' }) },
];
const datasets = [{ id: 'd1', shopId: 's1' }, { id: 'd2', shopId: 's2' }, { id: 'd3', shopId: 's1' }];
function row(id, datasetId, data, extra = {}) {
  return { id, datasetId, shopId: datasets.find((item) => item.id === datasetId).shopId,
    recordDate: new Date('2026-10-01T00:00:00Z'), subjectKey: '001', subjectName: 'Same Name', groupKey: null,
    createdAt: new Date('2026-10-02T00:00:00Z'), data: JSON.stringify(data), ...extra };
}
function fixture(records) {
  const calls = [];
  const prisma = {
    biShop: { findUnique: async ({ where }) => shops.find((item) => item.id === where.id),
      findMany: async ({ where }) => shops.filter((item) => !where.id || item.id === where.id) },
    hrmsProject: {
      findMany: async () => [{ id: 'p1', name: 'Project One' }, { id: 'p2', name: 'Project Two' }],
      findUnique: async ({ where }) => ['p1', 'p2'].includes(where.id) ? { id: where.id } : null,
    },
    biDataset: { findMany: async ({ where }) => datasets.filter((item) => (!where.shopId || item.shopId === where.shopId) && (!where.id || item.id === where.id)) },
    biDataRecord: { findMany: async ({ where }) => {
      calls.push(where);
      return records.filter((item) => where.datasetId.in.includes(item.datasetId)
        && (!where.recordDate?.gte || item.recordDate >= where.recordDate.gte)
        && (!where.recordDate?.lte || item.recordDate <= where.recordDate.lte));
    } },
    biFieldMapping: { findMany: async () => [] },
    // 维度映射表由「看板维度取数配置」引入，默认无自定义映射时回到字段名默认值
    biDimensionMapping: { findMany: async () => [] },
  };
  return { service: new BiDataService(prisma), prisma, calls };
}

test('filter semantics preserve categorical identifiers, numeric zero and dates', () => {
  assert.equal(matchesBiFilter('001', 'eq', '1'), false);
  assert.equal(matchesBiFilter('001', 'in', ['001', '002']), true);
  assert.equal(matchesBiFilter('1,000', 'eq', 1000), true);
  assert.equal(matchesBiFilter(0, 'eq', 0), true);
  assert.equal(matchesBiFilter('2026-10-01', 'gte', '2026-09-30'), true);
  assert.equal(matchesBiFilter(null, 'gte', 0), false);
  assert.equal(matchesBiFilter(1, 'unknown', 0), false);
  assert.equal(isDateValue('001'), false);
  assert.equal(isDimensionField('客服接待人数'), false);
  assert.equal(isDimensionField('项目销售额'), false);
  assert.equal(isDimensionField('客服工号'), true);
});

test('schema identifies select, numeric, date, boolean and free-text controls', async () => {
  const { service } = fixture([row('r1', 'd1', { amount: '1,000', status: 'active', enabled: true, agentId: '001', notes: 'note', businessDate: '2026-10-01', conversionRate: 20 })]);
  const schema = await service.getAnalysisSchema('__all__', 'service');
  const fields = Object.fromEntries(schema.fields.map((field) => [field.field, field]));
  assert.equal(fields.amount.filterControl, 'number');
  assert.equal(fields.agentId.filterControl, 'select');
  assert.equal(fields.agentId.options[0].value, '001');
  assert.equal(fields.status.filterControl, 'select');
  assert.equal(fields.enabled.filterControl, 'select');
  assert.equal(fields.notes.filterControl, 'input');
  assert.equal(fields.businessDate.filterControl, 'date');
  assert.equal(fields.recordDate.filterControl, 'date');
  assert.equal(fields.conversionRate.recommendedAggregation, 'avg');
  // 项目内部键不进入字段列表（改用顶部项目筛选器），选项由 getFilterOptions 提供
  assert.equal(fields.__bi_project, undefined);
  const projectOptions = await service.getFilterOptions('__all__', 'service', '__bi_project', 'Project One');
  assert.equal(projectOptions.options[0].label, 'Project One');
});

test('all-shop scope preserves same-name agents and project boundaries', async () => {
  const { service } = fixture([row('r1', 'd1', { sales: 100 }), row('r2', 'd2', { sales: 200 })]);
  const rows = await service.getExportRecords('__all__', 'service');
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].__bi_agent, rows[1].__bi_agent);
  const scoped = await service.getExportRecords('__all__', 'service', undefined, undefined, [{ field: '__bi_project', operator: 'eq', value: 'p2' }]);
  assert.deepEqual(scoped.map((item) => item.sales), [200]);
  assert.equal((await service.getExportRecords('s1', 'service', undefined, undefined, undefined, 'd2')).length, 0);
  const analyzed = await service.analyze({ shopId: '__all__', dashboardType: 'service', dimensions: ['__bi_project', '__bi_shop', '__bi_agent'], metrics: [{ field: 'sales', aggregation: 'sum', alias: 'sales' }] });
  assert.equal(analyzed.rows.length, 2);
  assert.equal(analyzed.totals.sales, 300);
  assert.equal(analyzed.rows.find((item) => item.__bi_shop === 's1').__dimensionLabels.__bi_project, 'Project One');
});

test('compatible datasets merge only inside shop, project and agent boundaries', async () => {
  const { service } = fixture([row('r1', 'd1', { sales: 100 }), row('r2', 'd3', { orders: 5 }), row('r3', 'd2', { sales: 200 })]);
  const rows = await service.getExportRecords('__all__', 'service');
  assert.equal(rows.length, 2);
  assert.equal(rows.find((item) => item.__bi_shop === 's1').orders, 5);
  const separate = fixture([row('r1', 'd1', { agentId: '001', projectId: 'p1', sales: 100 }), row('r2', 'd3', { agentId: '002', projectId: 'p1', orders: 5 }), row('r3', 'd3', { agentId: '001', projectId: 'p2', orders: 3 })]);
  assert.equal((await separate.service.getExportRecords('s1', 'service')).length, 3);
});

test('weighted rate averages agree across KPI, trends, ranking and analysis', async () => {
  const { service } = fixture([row('r1', 'd1', { conversionRate: 10, consultations: 10, sales: 100 }), row('r2', 'd1', { conversionRate: 30, consultations: 30, sales: 300 })]);
  const kpi = await service.getKpiSummary('s1', 'service', ['conversionRate', 'sales']);
  assert.equal(kpi.metrics.conversionRate.avg, 25);
  assert.equal(kpi.metrics.sales.sum, 400);
  const trend = await service.getTrendData('s1', 'service', 'conversionRate', '__bi_project');
  assert.equal(trend.series[0].name, 'Project One');
  assert.equal(trend.series[0].data[0], 25);
  // 排名接口默认取「近 30 天」，夹具数据固定为 2026-10-01，必须显式传日期区间，
  // 否则用例会随系统时间推移而失效。
  const rank = await service.getSubjectList('s1', 'service', 'conversionRate', 'desc', 20, 0, '2026-10-01', '2026-10-01');
  assert.equal(rank.items[0].metrics.conversionRate, 25);
  const analysis = await service.analyze({ shopId: 's1', dashboardType: 'service', dimensions: [], metrics: [{ field: 'conversionRate', aggregation: 'avg', alias: 'rate' }] });
  assert.equal(analysis.totals.rate, 25);
  const incomplete = fixture([row('r1', 'd1', { conversionRate: 10, consultations: 10 }), row('r2', 'd1', { conversionRate: 30 })]);
  assert.equal((await incomplete.service.getKpiSummary('s1', 'service', ['conversionRate'])).metrics.conversionRate.avg, 20);
});

test('export shares dashboard filtering including dataset and date bounds', async () => {
  const { service, prisma } = fixture([row('r1', 'd1', { sales: 100, status: 'active' }), row('r2', 'd1', { sales: 200, status: 'disabled' }), row('r3', 'd2', { sales: 300, status: 'active' })]);
  const exporter = new BiExportService(prisma, service);
  const result = await exporter.exportData('__all__', 'service', 'json', undefined, '2026-10-01', '2026-10-01', [{ field: 'status', operator: 'in', value: ['active'] }], 'd1');
  assert.deepEqual(JSON.parse(result.content).map((item) => item.sales), [100]);
  assert.equal((await service.getExportRecords('__all__', 'service', '2026-10-02')).length, 0);
});

test('large categorical fields fall back to remote options with name search', async () => {
  const { service } = fixture(Array.from({ length: 250 }, (_, i) => row(`r${i}`, 'd1', { agentId: String(i), agentName: `Agent ${i}` }, { subjectKey: String(i), subjectName: `Agent ${i}` })));
  const schema = await service.getAnalysisSchema('s1', 'service');
  // 客服内部标识（店铺::工号 复合键）不再对外暴露为字段，筛选统一走顶部客服筛选器
  assert.equal(schema.fields.some((field) => field.field === '__bi_agent'), false);
  // 取值超过 200 的类别字段只内联前 200 个选项并置 optionsTruncated，其余交给 getFilterOptions 远程搜索
  const agentId = schema.fields.find((field) => field.field === 'agentId');
  assert.equal(agentId.filterControl, 'select');
  assert.equal(agentId.options.length, 200);
  assert.equal(agentId.optionsTruncated, true);
  const result = await service.getFilterOptions('s1', 'service', '__bi_agent', 'Agent 249');
  assert.equal(result.total, 1);
  assert.equal(result.options[0].label, 'Agent 249');
});

test('unassigned project stays explicit and invalid project configuration is rejected', async () => {
  const { service, prisma } = fixture([row('r1', 'd1', { sales: 100 })]);
  prisma.biShop.findMany = async () => [{ ...shops[0], config: '{}' }];
  const records = await service.getExportRecords('s1', 'service');
  assert.equal(records[0].__bi_project, '__unassigned__');
  const shopService = new BiShopService(prisma);
  await assert.rejects(shopService.update('s1', { config: { projectId: 'missing' } }), /所属项目不存在/);
});

test('cross-shop layout does not replace or fall back into single-shop layout', async () => {
  const layouts = [
    { id: 'single', userId: 'u1', isDefault: true, createdAt: new Date('2026-10-01'), widgets: '[]', layout: '{}' },
    { id: 'all', userId: 'u1', isDefault: false, createdAt: new Date('2026-10-02'), widgets: '[]', layout: '{"scope":"all"}' },
  ];
  const carriers = [];
  const service = new BiLayoutService({
    biShop: {
      findFirst: async ({ where }) => carriers.find((shop) => shop.shopKey === where.shopKey) ?? null,
      findUnique: async ({ where }) => carriers.find((shop) => shop.id === where.id) ?? null,
      create: async ({ data }) => {
        const shop = { id: `anchor${carriers.length + 1}`, createdAt: new Date(), ...data };
        carriers.push(shop);
        return shop;
      },
    },
    biDashboardLayout: {
      findMany: async () => layouts,
      updateMany: async () => ({ count: 0 }),
    },
    // 管理员模板开关读取 BI 看板设置，未写入时按默认（关闭）处理
    biSetting: { findUnique: async () => null },
  });
  assert.equal((await service.getDefaultLayout('s1', 'service', 'u1')).id, 'single');
  assert.equal((await service.getDefaultLayout('s1', 'service', 'u1', 'all')).id, 'all');
  layouts.shift();
  assert.equal(await service.getDefaultLayout('s1', 'service', 'u1'), null);
});

// ── 看板布局锚点：不能被上传/回传顺手建出来的承载店铺顶掉 ──────────────────
function layoutFixture(initialLayouts) {
  const carrierShops = [];
  const rows = initialLayouts.slice();
  const prisma = {
    biShop: {
      findFirst: async ({ where }) => carrierShops.find((shop) => shop.shopKey === where.shopKey) ?? null,
      create: async ({ data }) => {
        const shop = { id: `carrier${carrierShops.length + 1}`, createdAt: new Date(), ...data };
        carrierShops.push(shop);
        return shop;
      },
    },
    // 项目既可能挂在真实项目上，也可能不存在
    hrmsProject: {
      findUnique: async ({ where }) => (['p1', 'p2'].includes(where.id) ? { id: where.id, name: `Project ${where.id}` } : null),
    },
    biSetting: { findUnique: async () => null },
    biDashboardLayout: {
      findMany: async ({ where, orderBy }) => {
        let items = rows.filter((row) => {
          if (where.dashboardType && row.dashboardType !== where.dashboardType) return false;
          if (typeof where.shopId === 'string' && row.shopId !== where.shopId) return false;
          if (where.shopId && typeof where.shopId.not === 'string' && row.shopId === where.shopId.not) return false;
          if (where.shopId && Array.isArray(where.shopId.notIn) && where.shopId.notIn.indexOf(row.shopId) >= 0) return false;
          if (where.userId === null && row.userId !== null) return false;
          if (Array.isArray(where.OR)) {
            const hit = where.OR.some((clause) => ('userId' in clause ? row.userId === clause.userId : false));
            if (!hit) return false;
          }
          return true;
        });
        if (orderBy && orderBy.updatedAt === 'desc') {
          items = items.slice().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        }
        if (Array.isArray(orderBy) && orderBy[0] && orderBy[0].isDefault === 'desc') {
          items = items.slice().sort((a, b) => Number(b.isDefault) - Number(a.isDefault)
            || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        }
        return items;
      },
      update: async ({ where, data }) => {
        const row = rows.find((item) => item.id === where.id);
        Object.assign(row, data);
        return row;
      },
      updateMany: async ({ where, data }) => {
        const ids = where.id && Array.isArray(where.id.in) ? where.id.in : [];
        let count = 0;
        for (const row of rows) {
          if (ids.indexOf(row.id) < 0) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
      create: async ({ data }) => {
        const row = { id: `layout${rows.length + 1}`, createdAt: new Date(), updatedAt: new Date(), ...data };
        rows.push(row);
        return row;
      },
    },
  };
  return { service: new BiLayoutService(prisma), rows, carrierShops };
}

function legacyLayout(overrides) {
  return {
    id: 'legacy', shopId: 'group-carrier', userId: 'u1', dashboardType: 'operation',
    name: '旧看板', isDefault: true, isTemplate: false,
    layout: JSON.stringify({ scope: 'all' }), widgets: JSON.stringify([{ id: 'w1', title: 'GMV' }]),
    createdAt: new Date('2026-10-01T00:00:00Z'), updatedAt: new Date('2026-10-02T00:00:00Z'),
    ...overrides,
  };
}

test('layout anchor is a dedicated carrier shop and stays put', async () => {
  const { service } = layoutFixture([]);
  const globalAnchor = await service.resolveAnchorShopId();
  // 重复解析必须拿到同一家，否则每次进页面都换一份布局
  assert.equal(await service.resolveAnchorShopId(), globalAnchor);
  // 项目看板各有各的锚点，且不会串到全局
  const projectAnchor = await service.resolveAnchorShopId('p1');
  assert.notEqual(projectAnchor, globalAnchor);
  assert.equal(await service.resolveAnchorShopId('p1'), projectAnchor);
  // 不存在的项目直接报错，不静默建一家野店铺
  await assert.rejects(service.resolveAnchorShopId('missing'), /所属项目不存在/);
});

test('layout saved while回传 created a new carrier shop is adopted by the anchor', async () => {
  const { service, rows } = layoutFixture([legacyLayout()]);
  const layout = await service.getDefaultLayout('', 'operation', 'u1', 'all', null);
  assert.equal(layout.id, 'legacy');
  assert.equal(layout.widgets.length, 1);
  assert.equal(layout.widgets[0].id, 'w1');
  // 收编是改挂，不是复制：原行已经指向锚点
  assert.equal(rows[0].shopId, layout.shopId);
  assert.notEqual(rows[0].shopId, 'group-carrier');
  // 再读一次仍稳定命中同一份
  assert.equal((await service.getDefaultLayout('', 'operation', 'u1', 'all', null)).id, 'legacy');
});

test('project layout adoption only takes layouts of the same project', async () => {
  const other = legacyLayout({ id: 'p2-layout', layout: JSON.stringify({ scope: 'shop', projectId: 'p2' }) });
  const { service, rows } = layoutFixture([other]);
  assert.equal(await service.getDefaultLayout('', 'operation', 'u1', 'shop', 'p1'), null);

  const same = legacyLayout({ id: 'p1-layout', layout: JSON.stringify({ scope: 'shop', projectId: 'p1' }) });
  rows.push(same);
  const restored = await service.getDefaultLayout('', 'operation', 'u1', 'shop', 'p1');
  assert.equal(restored.id, 'p1-layout');
  assert.equal(rows.find((item) => item.id === 'p2-layout').shopId, 'group-carrier');
});

// ── 线上真实形态：老版本保存的布局没有 scope，还混着一条 0 组件的空布局 ──────
function prodLayout(overrides) {
  return {
    id: 'row', shopId: 'group-carrier', userId: 'u1', dashboardType: 'operation',
    name: '看板', isDefault: true, isTemplate: false,
    layout: null, widgets: JSON.stringify([{ id: 'w', title: 'GMV' }]),
    createdAt: new Date('2026-11-08T00:00:00Z'), updatedAt: new Date('2026-11-09T00:00:00Z'),
    ...overrides,
  };
}
const nineWidgets = JSON.stringify(Array.from({ length: 9 }, (_, i) => ({ id: `w${i}`, title: `指标${i}` })));

test('legacy rows without scope stay visible on the global dashboard', async () => {
  const { service, rows } = layoutFixture([
    prodLayout({
      id: 'old', createdAt: new Date('2026-11-08T09:40:00Z'), updatedAt: new Date('2026-11-09T00:58:00Z'),
      widgets: nineWidgets,
    }),
    prodLayout({
      id: 'new', createdAt: new Date('2026-11-09T07:03:00Z'), updatedAt: new Date('2026-11-09T07:19:00Z'),
      widgets: nineWidgets,
    }),
    prodLayout({
      id: 'blank', layout: JSON.stringify({ scope: 'all' }), widgets: '[]',
      createdAt: new Date('2026-11-05T07:49:00Z'), updatedAt: new Date('2026-11-05T07:49:00Z'),
    }),
  ]);
  const layout = await service.getDefaultLayout('', 'operation', 'u1', 'all', null);
  // 老行（没有 scope）不能被过滤掉，也不能被 0 组件的空布局顶掉
  assert.equal(layout.id, 'new');
  assert.equal(layout.widgets.length, 9);
  // 三行都搬到锚点上：一份布局只有一个家，之后不会再被"认领"来认领去
  assert.deepEqual(rows.map((row) => row.id).sort(), ['blank', 'new', 'old']);
  assert.ok(rows.every((row) => row.shopId.startsWith('carrier')), rows.map((row) => row.shopId).join(','));
});

test('adoption is idempotent and keeps the same layout across visits', async () => {
  const { service, rows } = layoutFixture([prodLayout({ id: 'only' })]);
  const first = await service.getDefaultLayout('', 'operation', 'u1', 'all', null);
  const anchor = first.shopId;
  const second = await service.getDefaultLayout('', 'operation', 'u1', 'all', null);
  assert.equal(second.id, 'only');
  assert.equal(second.shopId, anchor);
  assert.equal(rows.length, 1);
});

test('project dashboard reuses the legacy global layout until it has its own', async () => {
  const { service, rows } = layoutFixture([prodLayout({ id: 'legacy', widgets: nineWidgets })]);
  const global = await service.getDefaultLayout('', 'operation', 'u1', 'all', null);
  assert.equal(global.id, 'legacy');

  // 项目看板还没有自己的布局：沿用同一份，而不是回落成默认卡片
  const inherited = await service.getDefaultLayout('', 'operation', 'u1', 'shop', 'p1');
  assert.equal(inherited.id, 'legacy');
  // 后备读取不能把这份布局从全局锚点搬走
  assert.equal(rows.find((row) => row.id === 'legacy').shopId, global.shopId);

  // 项目自己保存一份之后，优先用自己的
  rows.push(prodLayout({
    id: 'p1-own', shopId: global.shopId,
    layout: JSON.stringify({ scope: 'shop', projectId: 'p1' }),
    createdAt: new Date('2026-11-10T00:00:00Z'), updatedAt: new Date('2026-11-10T00:00:00Z'),
  }));
  assert.equal((await service.getDefaultLayout('', 'operation', 'u1', 'shop', 'p1')).id, 'p1-own');
});

test('another account never adopts layouts it does not own', async () => {
  const { service, rows } = layoutFixture([
    prodLayout({ id: 'mine', userId: 'u1' }),
    prodLayout({ id: 'theirs', userId: 'u2', widgets: nineWidgets, updatedAt: new Date('2026-11-10T00:00:00Z') }),
  ]);
  const layout = await service.getDefaultLayout('', 'operation', 'u1', 'all', null);
  assert.equal(layout.id, 'mine');
  assert.equal(rows.find((row) => row.id === 'theirs').shopId, 'group-carrier');
});

test('old clients that still send a shop id are redirected to the anchor', async () => {
  // 升级前的前端会把「店铺列表第一家店」当归属传上来，那种店铺上不会有看板布局
  const { service, rows } = layoutFixture([prodLayout({ id: 'legacy', widgets: nineWidgets })]);
  const layout = await service.getDefaultLayout('a-random-shop', 'operation', 'u1', 'all', null);
  assert.equal(layout.id, 'legacy');
  assert.equal(layout.widgets.length, 9);
  assert.ok(rows[0].shopId.startsWith('carrier'), rows[0].shopId);
});
