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
  assert.equal(option.title.left, 'center');
  assert.equal(option.title.top, 'middle');
  assert.equal(option.title.textAlign, 'center');
  assert.equal(option.title.textVerticalAlign, 'middle');
  assert.equal(option.title.text, '{value|10}\n{label|总计}');
});

test('pie charts do not render center labels', () => {
  assert.equal(chart(['0%', '70%']).title, undefined);
});
