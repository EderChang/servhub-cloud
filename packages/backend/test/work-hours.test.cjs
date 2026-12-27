const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateFirstLastCheckSeconds } = require('../dist/modules/hrms/hrms-work-hours');

function localDate(parts) {
  return new Date(2026, 11, ...parts);
}

test('首次签入签出模式：同日多次会话按首次签入到末次签出间隔计算', () => {
  const dayStart = localDate([27, 0, 0, 0]);
  const dayEnd = localDate([28, 0, 0, 0]);
  const reference = localDate([27, 11, 7, 30]);
  const sessions = [
    { checkInAt: localDate([27, 0, 47, 39]), checkOutAt: localDate([27, 2, 21, 25]), status: 'offline', excludedSeconds: 0 },
    { checkInAt: localDate([27, 11, 2, 30]), checkOutAt: null, status: 'online', excludedSeconds: 0 },
  ];
  const seconds = calculateFirstLastCheckSeconds(
    sessions,
    dayStart.getTime(),
    dayEnd.getTime(),
    reference.getTime(),
  );
  // 00:47:39 → 11:07:30 共 10 小时 19 分 51 秒；会话累计只有约 1 小时 40 分
  assert.equal(seconds, (10 * 3600 + 19 * 60 + 51));
});

test('首次签入签出模式：同一天多次已签退会话包含中间间隔', () => {
  const dayStart = localDate([27, 0, 0, 0]);
  const dayEnd = localDate([28, 0, 0, 0]);
  const sessions = [
    { checkInAt: localDate([27, 8, 0, 0]), checkOutAt: localDate([27, 9, 0, 0]), status: 'offline', excludedSeconds: 0 },
    { checkInAt: localDate([27, 13, 0, 0]), checkOutAt: localDate([27, 17, 30, 0]), status: 'offline', excludedSeconds: 0 },
  ];
  const seconds = calculateFirstLastCheckSeconds(
    sessions,
    dayStart.getTime(),
    dayEnd.getTime(),
    localDate([28, 0, 0, 0]).getTime(),
  );
  // 08:00 → 17:30 共 9.5 小时（包含 9:00~13:00 间隔），而不是两次会话合计 5.5 小时
  assert.equal(seconds, 9.5 * 3600);
});

test('首次签入签出模式：扣除排除时长与当前小休/饭点时长', () => {
  const dayStart = localDate([27, 0, 0, 0]);
  const dayEnd = localDate([28, 0, 0, 0]);
  const reference = localDate([27, 12, 0, 0]);
  const sessions = [
    { checkInAt: localDate([27, 9, 0, 0]), checkOutAt: localDate([27, 10, 0, 0]), status: 'offline', excludedSeconds: 300 },
    { checkInAt: localDate([27, 11, 0, 0]), checkOutAt: null, status: 'lunch', statusStartedAt: localDate([27, 11, 45, 0]), excludedSeconds: 0 },
  ];
  const seconds = calculateFirstLastCheckSeconds(
    sessions,
    dayStart.getTime(),
    dayEnd.getTime(),
    reference.getTime(),
  );
  // 09:00 → 12:00 = 10800 秒，扣除 5 分钟历史排除 + 15 分钟饭点 = 9600 秒
  assert.equal(seconds, 9600);
});

test('首次签入签出模式：跨天会话按自然日拆分并受查询范围裁剪', () => {
  const sessions = [
    { checkInAt: localDate([26, 23, 0, 0]), checkOutAt: localDate([27, 1, 0, 0]), status: 'offline', excludedSeconds: 0 },
  ];
  const reference = localDate([27, 12, 0, 0]).getTime();
  const twoDays = calculateFirstLastCheckSeconds(
    sessions,
    localDate([26, 0, 0, 0]).getTime(),
    localDate([28, 0, 0, 0]).getTime(),
    reference,
  );
  assert.equal(twoDays, 2 * 3600);
  const secondDayOnly = calculateFirstLastCheckSeconds(
    sessions,
    localDate([27, 0, 0, 0]).getTime(),
    localDate([28, 0, 0, 0]).getTime(),
    reference,
  );
  assert.equal(secondDayOnly, 3600);
});

test('首次签入签出模式：无会话返回 0', () => {
  assert.equal(calculateFirstLastCheckSeconds([], 0, 86_400_000, Date.now()), 0);
});
