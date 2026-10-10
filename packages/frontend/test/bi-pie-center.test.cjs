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
    throw new Error(`Unexpected dependency: ${id}`);
  },
});

function chart(radius = ['40%', '70%']) {
  const card = exportsObject.default({ data: [{ name: 'A', value: 8 }, { name: 'B', value: 2 }], radius });
  return card.props.children.props.option;
}

test('donut total is vertically and horizontally anchored at chart center', () => {
  const option = chart();
  assert.equal(option.graphic.left, 'center');
  assert.equal(option.graphic.top, 'middle');
  assert.equal(option.graphic.style.align, 'center');
  assert.equal(option.graphic.style.verticalAlign, 'middle');
  assert.equal(option.graphic.style.text, '{value|10}\n{label|总计}');
});

test('pie charts do not render center labels', () => {
  assert.equal(chart(['0%', '70%']).graphic, undefined);
});

test('rendered center text bounds share the pie center at different sizes', () => {
  const echarts = require('echarts');
  for (const [width, height] of [[960, 400], [360, 280], [600, 600]]) {
    const instance = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height });
    try {
      instance.setOption({ ...chart(), animation: false });
      instance.renderToSVGString();
      const text = instance.getZr().storage.getDisplayList().filter((item) =>
        item.type === 'tspan' && ['10', '总计'].includes(item.style.text));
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
      assert.ok(Math.abs((left + right) / 2 - width / 2) < 1);
      assert.ok(Math.abs((top + bottom) / 2 - height / 2) < 1);
    } finally {
      instance.dispose();
    }
  }
});
