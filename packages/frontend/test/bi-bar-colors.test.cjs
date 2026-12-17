const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/pages/bi/components/BarChart.tsx'), 'utf8');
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
    if (id === 'antd') return { Card: 'Card', Empty: 'Empty', theme: { useToken: () => ({ token: {} }) } };
    if (id === './VisibleEChart') return { default: 'VisibleEChart' };
    if (id === '../chartFormat') return {
      createAxisFormatter: () => (value) => String(value),
      createValueFormatter: () => (value) => String(value),
      estimateTextWidth: (text) => String(text).length * 7,
      resolveAxisTickLabels: (labels) => labels,
      resolveCategoryLabelWidth: () => 120,
    };
    if (id === '../chartLegend') return {
      LEGEND_ROW_HEIGHT: 18,
      dropEmptySeries: (series) => series,
      estimateLegendRows: () => 1,
      truncateLegendLabel: (name) => name,
      useElementWidth: () => [{ current: null }, 480],
    };
    throw new Error(`Unexpected dependency: ${id}`);
  },
});

function option(series, extra = {}) {
  const card = exportsObject.default({ categories: ['A', 'B'], series, ...extra });
  // 卡片 body 内先包一层图表容器 div，再渲染 VisibleEChart(option)
  return card.props.children.props.children.props.option;
}

test('bar defaults match the pie chart palette', () => {
  const chart = option(Array.from({ length: 9 }, (_, i) => ({ name: `series-${i}`, data: [1, 2] })));
  assert.deepEqual(Array.from(chart.series, (s) => s.itemStyle.color.colorStops[0].color), [
    '#0085d0', '#8fc31e', '#0098ad', '#fdcd00', '#a6165f', '#7f4f21', '#66b6e3', '#bcdb78', '#66c1ce',
  ]);
});

test('saved colors, including custom colors, are preserved', () => {
  const colors = ['#1677FF', '#52c41a', '#fa8c16', '#112233'];
  const chart = option(colors.map((color) => ({ name: color, color, data: [1, 2] })));
  assert.deepEqual(Array.from(chart.series, (s) => s.itemStyle.color.colorStops[0].color), [
    '#1677FF', '#52c41a', '#fa8c16', '#112233',
  ]);
});

test('bar geometry, animation, tooltip and stacking retain their original settings', () => {
  for (const horizontal of [false, true]) {
    for (const stacked of [false, true]) {
      const chart = option([{ name: 'A', data: [1, 2] }], { horizontal, stacked });
      assert.equal(chart.animationDuration, 650);
      assert.equal(chart.grid.left, horizontal ? 8 : 44);
      assert.equal(chart.grid.bottom, horizontal ? 8 : 40);
      assert.equal(chart.tooltip.backgroundColor, 'rgba(15, 23, 42, 0.94)');
      assert.equal(chart.tooltip.trigger, 'axis');
      assert.equal(chart.tooltip.confine, false);
      assert.equal(chart.tooltip.appendToBody, true);
      assert.equal(chart.series[0].barMaxWidth, 40);
      assert.equal(chart.series[0].stack, stacked ? 'total' : undefined);
      assert.equal(chart.series[0].itemStyle.color.type, 'linear');
      assert.equal(chart.series[0].itemStyle.color.x2, horizontal ? 1 : 0);
      assert.equal(chart.series[0].itemStyle.color.colorStops[1].color, '#0085d099');
      if (stacked) {
        assert.equal(chart.series[0].itemStyle.borderRadius, 0);
      } else {
        assert.deepEqual(Array.from(chart.series[0].itemStyle.borderRadius), horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]);
      }
    }
  }
});
