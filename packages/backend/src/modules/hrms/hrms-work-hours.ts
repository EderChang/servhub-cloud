import dayjs from 'dayjs';

export interface WorkHoursSessionLike {
  checkInAt: Date;
  checkOutAt: Date | null;
  status?: string | null;
  statusStartedAt?: Date | null;
  excludedSeconds?: number | null;
}

/**
 * 首末次签入签出模式：按自然日聚合，计算「当天首次签入 → 当天末次签出（未签退则截止到 reference）」的间隔时长，
 * 并扣除该日累计的排除时长（小休、饭点等）。
 * 注意：与「会话累计模式」不同，本模式会包含当天多次会话之间的间隔时间。
 */
export function calculateFirstLastCheckSeconds(
  sessions: WorkHoursSessionLike[],
  rangeStartMs: number,
  rangeEndMs: number,
  referenceMs: number,
): number {
  if (sessions.length === 0) return 0;

  const dayMap = new Map<
    string,
    { firstCheckIn: Date; lastCheckOut: Date; excludedSeconds: number }
  >();

  for (const session of sessions) {
    const checkOutTime = session.checkOutAt ?? new Date(referenceMs);
    const checkInDay = dayjs(session.checkInAt).format('YYYY-MM-DD');

    let currentDay = dayjs(session.checkInAt).startOf('day');
    const sessionEnd = dayjs(checkOutTime);

    while (currentDay.isBefore(sessionEnd.startOf('day').add(1, 'day'))) {
      const dayKey = currentDay.format('YYYY-MM-DD');
      const dayStart = currentDay;
      const dayEnd = currentDay.add(1, 'day');

      const sessionStartInDay = dayjs(session.checkInAt).isAfter(dayStart)
        ? dayjs(session.checkInAt)
        : dayStart;
      const sessionEndInDay = dayjs(checkOutTime).isBefore(dayEnd)
        ? dayjs(checkOutTime)
        : dayEnd;

      if (sessionStartInDay.isBefore(sessionEndInDay)) {
        const existing = dayMap.get(dayKey);
        if (!existing) {
          dayMap.set(dayKey, {
            firstCheckIn: sessionStartInDay.toDate(),
            lastCheckOut: sessionEndInDay.toDate(),
            excludedSeconds: 0,
          });
        } else {
          if (sessionStartInDay.toDate().getTime() < existing.firstCheckIn.getTime()) {
            existing.firstCheckIn = sessionStartInDay.toDate();
          }
          if (sessionEndInDay.toDate().getTime() > existing.lastCheckOut.getTime()) {
            existing.lastCheckOut = sessionEndInDay.toDate();
          }
        }
      }

      currentDay = currentDay.add(1, 'day');
    }

    // 排除时长归属到签入当天（与既有口径保持一致）
    const dayData = dayMap.get(checkInDay);
    if (dayData) {
      let excluded = session.excludedSeconds ?? 0;
      if (
        ['break', 'lunch'].includes(session.status ?? '') &&
        session.statusStartedAt
      ) {
        const statusStart = dayjs(session.statusStartedAt);
        const ref = dayjs(referenceMs);
        if (statusStart.isBefore(ref)) {
          excluded += Math.max(
            0,
            Math.floor((referenceMs - statusStart.valueOf()) / 1000),
          );
        }
      }
      dayData.excludedSeconds += excluded;
    }
  }

  let totalSeconds = 0;
  for (const dayData of dayMap.values()) {
    const effectiveStart = Math.max(dayData.firstCheckIn.getTime(), rangeStartMs);
    const effectiveEnd = Math.min(dayData.lastCheckOut.getTime(), rangeEndMs);
    if (effectiveEnd > effectiveStart) {
      let daySeconds = Math.floor((effectiveEnd - effectiveStart) / 1000);
      daySeconds -= Math.min(daySeconds, dayData.excludedSeconds);
      totalSeconds += Math.max(0, daySeconds);
    }
  }
  return totalSeconds;
}
