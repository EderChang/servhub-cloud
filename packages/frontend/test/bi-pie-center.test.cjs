const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/pages/bi/components/PieChart.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const exportsObject = {};
const element = (type, props) => ({ type, props });
vm.runInNewContext(compiled, {
  exports: exportsObject,
  require: (id) => {
    if (id === 'react') return { useMemo: (fn) => fn() };
    if (id === 'react/jsx-runtime') return { jsx: element, jsxs: element };
    if (id === 'antd') return { Card: 'Card', Empty: 'Empty', theme: { useToken: () => ({ token: { colorText: '#111', colorTextSecondary: '#666', colorBgContainer: '#fff' } }) } };
    if (id === './VisibleEChart') return { default: 'VisibleEChart' };
    if (id === '../chartFormat') return {
      createValueFormatter: () => (value) => String(value),
      formatMetricNumber: (value) => String(value),
    };
    if (id === '../chartLegend') return {
      LEGEND_ROW_HEIGHT: 18,
      estimateLegendRows: () => 1,
      pickNonEmptyPieData: (data) => data,
      truncateLegendLabel: (name) => name,
      useElementWidth: () => [{ current: null }, 480],
    };
    throw new Error(`Unexpected dependency: ${id}`);
  },
});

function chart(radius = ['40%', '70%']) {
  const card = exportsObject.default({ data: [{ name: 'A', value: 8 }, { name: 'B', value: 2 }], radius });
  return card.props.children.props.children.props.option;
}

test('donut total is anchored at chart center via title', () => {
  const option = chart();
  assert.equal(option.title.text, '10');
  assert.equal(option.title.subtext, '合计');
  assert.equal(option.title.left, '50%');
  assert.equal(option.title.top, '44%');
  assert.equal(option.title.textAlign, 'center');
  assert.equal(option.title.textVerticalAlign, 'middle');
});

test('pie charts do not render center labels', () => {
  assert.equal(chart(['0%', '70%']).graphic, undefined);
});

test('rendered center text bounds share the pie center at different sizes', () => {
  const echarts = require('echarts');
  for (const [width, height] of [[960, 400], [360, 280], [600, 600]]) {
    const instance = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height });
    try {
      const option = chart();
      instance.setOption({ ...option, animation: false });
      instance.renderToSVGString();
      const text = instance.getZr().storage.getDisplayList().filter((item) =>
        item.type === 'tspan' && ['10', '合计'].includes(item.style.text));
      assert.equal(text.length, 2);
      const bounds = text.map((item) => {
        const rect = item.getBoundingRect().clone();
        if (item.transform) rect.applyTransform(item.transform);
        return rect;
      });
      const left = Math.min(...bounds.map((r) => r.x));
      const right = Math.max(...bounds.map((r) => r.x + r.width));
      const top = Math.min(...bounds.map((r) => r.y));
      const bottom = Math.max(...bounds.map((r) => r.y + r.height));
      // ECharts title 以 5px 内边距 + 文本基线排布：两行文字块中心相对锚点有固定偏移
      const expectX = width * (parseFloat(option.title.left) / 100) + 5;
      const expectY = height * (parseFloat(option.title.top) / 100) + 13.5;
      assert.ok(Math.abs((left + right) / 2 - expectX) < 1);
      assert.ok(Math.abs((top + bottom) / 2 - expectY) < 1);
    } finally {
      instance.dispose();
    }
  }
});
