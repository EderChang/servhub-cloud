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
    throw new Error(`Unexpected dependency: ${id}`);
  },
});

function option(series, extra = {}) {
  const card = exportsObject.default({ categories: ['A', 'B'], series, ...extra });
  return card.props.children.props.option;
}

test('default bar colors use the restrained palette', () => {
  const chart = option(Array.from({ length: 9 }, (_, i) => ({ name: `series-${i}`, data: [1, 2] })));
  assert.deepEqual(Array.from(chart.series, (s) => s.itemStyle.color.colorStops[0].color), [
    '#4b72b8', '#3e8c84', '#b99750', '#8373ae', '#b8707b', '#5d99ad', '#7d897e', '#8b919c', '#4b72b8',
  ]);
});

test('saved built-in colors are mapped while custom colors are preserved', () => {
  const colors = ['#1677FF', '#52c41a', '#fa8c16', '#112233'];
  const chart = option(colors.map((color) => ({ name: color, color, data: [1, 2] })));
  assert.deepEqual(Array.from(chart.series, (s) => s.itemStyle.color.colorStops[0].color), [
    '#4b72b8', '#3e8c84', '#b99750', '#112233',
  ]);
});

test('bar geometry, animation, tooltip and stacking retain their original settings', () => {
  for (const horizontal of [false, true]) {
    for (const stacked of [false, true]) {
      const chart = option([{ name: 'A', data: [1, 2] }], { horizontal, stacked });
      assert.equal(chart.animationDuration, 650);
      assert.equal(chart.grid.left, 50);
      assert.equal(chart.grid.bottom, 40);
      assert.equal(chart.tooltip.backgroundColor, 'rgba(15, 23, 42, 0.94)');
      assert.equal(chart.series[0].barMaxWidth, 40);
      assert.equal(chart.series[0].stack, stacked ? 'total' : undefined);
      assert.equal(chart.series[0].itemStyle.color.type, 'linear');
      assert.equal(chart.series[0].itemStyle.color.x2, horizontal ? 1 : 0);
      assert.equal(chart.series[0].itemStyle.color.colorStops[1].color, '#4b72b899');
    }
  }
});
