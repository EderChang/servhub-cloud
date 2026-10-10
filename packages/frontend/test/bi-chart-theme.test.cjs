const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/pages/bi/components/chartTheme.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const moduleExports = {};
new Function('exports', compiled.outputText)(moduleExports);
const { BI_CHART_COLORS, chartColor, chartNumber, chartTheme } = moduleExports;

test('legacy palette migrates while custom configured colors remain unchanged', () => {
  assert.equal(chartColor('#1677ff'), BI_CHART_COLORS[0]);
  assert.equal(chartColor('#52C41A'), BI_CHART_COLORS[1]);
  assert.equal(chartColor('#fa8c16'), BI_CHART_COLORS[2]);
  assert.equal(chartColor('#123456'), '#123456');
  assert.equal(chartColor('rgb(20, 40, 60)'), 'rgb(20, 40, 60)');
  assert.equal(chartColor(undefined, 8), BI_CHART_COLORS[0]);
  assert.equal(new Set(BI_CHART_COLORS).size, 8);
});

test('axis numbers cover zero, negatives, decimals and large amounts', () => {
  assert.equal(chartNumber(0), '0');
  assert.equal(chartNumber(-25000), '-2.5万');
  assert.equal(chartNumber(350000000), '3.5亿');
  assert.equal(chartNumber(1234.567), '1,234.57');
});

test('shared theme uses supplied surface tokens and confines tooltip and labels', () => {
  const visual = chartTheme({ colorBgElevated: '#202020', colorBorderSecondary: '#444', colorText: '#fff', colorTextSecondary: '#ccc', colorSplit: '#333', fontFamily: 'Arial' });
  assert.equal(visual.tooltip.backgroundColor, '#202020');
  assert.equal(visual.tooltip.textStyle.color, '#fff');
  assert.equal(visual.tooltip.confine, true);
  assert.equal(visual.grid.containLabel, true);
  assert.equal(visual.axisLabel.hideOverlap, true);
  assert.equal(visual.legend.textStyle.overflow, 'truncate');
});
