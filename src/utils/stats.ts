import {
  addDays,
  differenceInCalendarDays,
  differenceInMinutes,
  format,
  parseISO,
  startOfDay,
  subDays,
} from 'date-fns';
import { ko } from 'date-fns/locale';
import { RECORD_META, type BabyRecord, type RecordType } from '../types/baby';

export function activeRecords(records: BabyRecord[]): BabyRecord[] {
  return records.filter((r) => !r.deletedAt);
}

export function dateKey(iso: string): string {
  return iso.slice(0, 10);
}

export function formatTimeAmPm(iso: string): string {
  const d = parseISO(iso);
  return format(d, 'a h:mm', { locale: ko });
}

export function formatDateKorean(dateStr: string): string {
  const d = parseISO(`${dateStr}T00:00:00`);
  return format(d, 'M월 d일 (EEE)', { locale: ko });
}

export function formatElapsedKorean(iso: string, now: Date = new Date()): string {
  const diffMin = Math.max(0, differenceInMinutes(now, parseISO(iso)));
  if (diffMin < 1) return '방금 전';
  if (diffMin < 60) return `${diffMin}분 전`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h < 24) return m > 0 ? `${h}시간 ${m}분 전` : `${h}시간 전`;
  const days = Math.floor(h / 24);
  const remH = h % 24;
  return remH > 0 ? `${days}일 ${remH}시간 전` : `${days}일 전`;
}

export function formatDurationKorean(min?: number): string {
  if (min === undefined || min === null) return '';
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
}

export function calcDurationMin(rec: BabyRecord): number {
  if (rec.durationMin !== undefined && rec.durationMin >= 0) return rec.durationMin;
  if (rec.endTime) {
    return Math.max(0, differenceInMinutes(parseISO(rec.endTime), parseISO(rec.startTime)));
  }
  return 0;
}

export function babyDaysOld(birthDate: string | undefined, now: Date = new Date()): number | null {
  if (!birthDate) return null;
  const b = parseISO(`${birthDate}T00:00:00`);
  const diff = differenceInCalendarDays(startOfDay(now), b);
  return diff >= 0 ? diff + 1 : null;
}

export interface LatestCategorySummary {
  latestFeeding?: BabyRecord;
  latestBreast?: BabyRecord;
  latestFormula?: BabyRecord;
  latestPumpedFeeding?: BabyRecord;
  latestPumping?: BabyRecord;
  latestSolid?: BabyRecord;
  latestWater?: BabyRecord;
  latestSleep?: BabyRecord;
  latestNap?: BabyRecord;
  latestNightSleep?: BabyRecord;
  latestDiaper?: BabyRecord;
  latestPoop?: BabyRecord;
  latestBath?: BabyRecord;
  latestTummyTime?: BabyRecord;
  latestPlay?: BabyRecord;
  latestTemperature?: BabyRecord;
  latestCustomA?: BabyRecord;
  latestMedication?: BabyRecord;
  latestGrowth?: BabyRecord;
  latestOther?: BabyRecord;
}

export function getLatestByCategory(records: BabyRecord[]): LatestCategorySummary {
  const sorted = activeRecords(records).sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
  const find = (pred: (r: BabyRecord) => boolean) => sorted.find(pred);

  return {
    latestFeeding: find(
      (r) => r.type === 'breast' || r.type === 'formula' || r.type === 'pumped_feeding'
    ),
    latestBreast: find((r) => r.type === 'breast'),
    latestFormula: find((r) => r.type === 'formula'),
    latestPumpedFeeding: find((r) => r.type === 'pumped_feeding'),
    latestPumping: find((r) => r.type === 'pumping'),
    latestSolid: find((r) => r.type === 'solid'),
    latestWater: find((r) => r.type === 'water'),
    latestSleep: find((r) => r.type === 'nap' || r.type === 'night_sleep'),
    latestNap: find((r) => r.type === 'nap'),
    latestNightSleep: find((r) => r.type === 'night_sleep'),
    latestDiaper: find((r) => r.type === 'diaper'),
    latestPoop: find(
      (r) => r.type === 'diaper' && (r.diaperType === 'poop' || r.diaperType === 'both')
    ),
    latestBath: find((r) => r.type === 'bath'),
    latestTummyTime: find((r) => r.type === 'tummy_time'),
    latestPlay: find((r) => r.type === 'play'),
    latestTemperature: find((r) => r.type === 'temperature'),
    latestCustomA: find((r) => r.type === 'custom_a'),
    latestMedication: find((r) => r.type === 'medication'),
    latestGrowth: find((r) => r.type === 'growth'),
    latestOther: find((r) => r.type === 'other'),
  };
}

export interface DailySummary {
  date: string;
  formulaMl: number;
  pumpedFeedingMl: number;
  bottleTotalMl: number;
  breastCount: number;
  breastMin: number;
  pumpingMl: number;
  solidCount: number;
  solidMl: number;
  solidG: number;
  waterCount: number;
  waterMl: number;
  napMin: number;
  nightSleepMin: number;
  totalSleepMin: number;
  peeCount: number;
  poopCount: number;
  bathCount: number;
  tummyMin: number;
  recordCount: number;
}

export function computeDailySummaries(records: BabyRecord[]): Map<string, DailySummary> {
  const map = new Map<string, DailySummary>();
  const ensure = (d: string): DailySummary => {
    let s = map.get(d);
    if (!s) {
      s = {
        date: d,
        formulaMl: 0,
        pumpedFeedingMl: 0,
        bottleTotalMl: 0,
        breastCount: 0,
        breastMin: 0,
        pumpingMl: 0,
        solidCount: 0,
        solidMl: 0,
        solidG: 0,
        waterCount: 0,
        waterMl: 0,
        napMin: 0,
        nightSleepMin: 0,
        totalSleepMin: 0,
        peeCount: 0,
        poopCount: 0,
        bathCount: 0,
        tummyMin: 0,
        recordCount: 0,
      };
      map.set(d, s);
    }
    return s;
  };

  for (const r of activeRecords(records)) {
    const d = dateKey(r.startTime);
    const s = ensure(d);
    s.recordCount += 1;

    switch (r.type) {
      case 'formula':
        s.formulaMl += r.amountMl ?? 0;
        s.bottleTotalMl += r.amountMl ?? 0;
        break;
      case 'pumped_feeding':
        s.pumpedFeedingMl += r.amountMl ?? 0;
        s.bottleTotalMl += r.amountMl ?? 0;
        break;
      case 'breast':
        s.breastCount += 1;
        s.breastMin += calcDurationMin(r);
        break;
      case 'pumping':
        s.pumpingMl += r.amountMl ?? 0;
        break;
      case 'solid':
        s.solidCount += 1;
        if (r.amountUnit === 'g') s.solidG += r.amountMl ?? 0;
        else s.solidMl += r.amountMl ?? 0;
        break;
      case 'water':
        s.waterCount += 1;
        s.waterMl += r.amountMl ?? 0;
        break;
      case 'nap':
      case 'night_sleep': {
        const dur = calcDurationMin(r);
        if (dur > 0) {
          // Split across midnight if endTime crosses date boundary
          const start = parseISO(r.startTime);
          const end = r.endTime ? parseISO(r.endTime) : new Date(start.getTime() + dur * 60000);
          const startDayStr = format(start, 'yyyy-MM-dd');
          const endDayStr = format(end, 'yyyy-MM-dd');
          if (startDayStr === endDayStr) {
            if (r.type === 'nap') s.napMin += dur;
            else s.nightSleepMin += dur;
            s.totalSleepMin += dur;
          } else {
            const nextMidnight = startOfDay(addDays(start, 1));
            const firstPart = Math.max(0, differenceInMinutes(nextMidnight, start));
            const secondPart = Math.max(0, dur - firstPart);
            if (r.type === 'nap') s.napMin += firstPart;
            else s.nightSleepMin += firstPart;
            s.totalSleepMin += firstPart;

            const s2 = ensure(endDayStr);
            if (r.type === 'nap') s2.napMin += secondPart;
            else s2.nightSleepMin += secondPart;
            s2.totalSleepMin += secondPart;
          }
        }
        break;
      }
      case 'diaper':
        if (r.diaperType === 'pee' || r.diaperType === 'both') s.peeCount += 1;
        if (r.diaperType === 'poop' || r.diaperType === 'both') s.poopCount += 1;
        break;
      case 'bath':
        s.bathCount += 1;
        break;
      case 'tummy_time':
        s.tummyMin += calcDurationMin(r);
        break;
      default:
        break;
    }
  }

  return map;
}

export interface TimelineSegment24h {
  recordId: string;
  type: RecordType;
  startMinOfDay: number; // 0..1440
  endMinOfDay: number; // 0..1440
  label: string;
  record: BabyRecord;
}

export function build24hDaySegments(
  records: BabyRecord[],
  daysCount: number,
  anchorDate: Date = new Date()
): { date: string; segments: TimelineSegment24h[] }[] {
  const result: { date: string; segments: TimelineSegment24h[] }[] = [];
  const dayMap = new Map<string, TimelineSegment24h[]>();

  for (let i = daysCount - 1; i >= 0; i--) {
    const dk = format(subDays(anchorDate, i), 'yyyy-MM-dd');
    dayMap.set(dk, []);
  }

  for (const r of activeRecords(records)) {
    const start = parseISO(r.startTime);
    const dur = calcDurationMin(r);
    const end = r.endTime
      ? parseISO(r.endTime)
      : dur > 0
        ? new Date(start.getTime() + dur * 60000)
        : new Date(start.getTime() + 10 * 60000);

    const sDay = format(start, 'yyyy-MM-dd');
    const eDay = format(end, 'yyyy-MM-dd');
    const startMin = start.getHours() * 60 + start.getMinutes();

    if (sDay === eDay) {
      const list = dayMap.get(sDay);
      if (list) {
        const endMin = Math.min(1440, Math.max(startMin + 12, end.getHours() * 60 + end.getMinutes()));
        list.push({
          recordId: r.id,
          type: r.type,
          startMinOfDay: startMin,
          endMinOfDay: endMin,
          label: describeRecordShort(r),
          record: r,
        });
      }
    } else {
      const l1 = dayMap.get(sDay);
      if (l1) {
        l1.push({
          recordId: r.id,
          type: r.type,
          startMinOfDay: startMin,
          endMinOfDay: 1440,
          label: describeRecordShort(r),
          record: r,
        });
      }
      const l2 = dayMap.get(eDay);
      if (l2) {
        const endMin = Math.min(1440, Math.max(12, end.getHours() * 60 + end.getMinutes()));
        l2.push({
          recordId: r.id,
          type: r.type,
          startMinOfDay: 0,
          endMinOfDay: endMin,
          label: describeRecordShort(r),
          record: r,
        });
      }
    }
  }

  for (const [date, segments] of dayMap.entries()) {
    result.push({ date, segments });
  }
  return result;
}

export function describeRecordShort(r: BabyRecord): string {
  switch (r.type) {
    case 'breast': {
      const side =
        r.breastSide === 'left'
          ? '왼쪽'
          : r.breastSide === 'right'
            ? '오른쪽'
            : r.breastSide === 'left_then_right'
              ? '좌→우'
              : r.breastSide === 'right_then_left'
                ? '우→좌'
                : r.breastSide === 'both'
                  ? '양쪽'
                  : '';
      const dur = calcDurationMin(r);
      return [side, dur ? `${dur}분` : ''].filter(Boolean).join(' ') || '모유';
    }
    case 'formula':
      return `분유 ${r.amountMl ?? 0}ml`;
    case 'pumped_feeding':
      return `유축수유 ${r.amountMl ?? 0}ml`;
    case 'pumping':
      return `유축 ${r.amountMl ?? 0}ml`;
    case 'solid': {
      const amt = r.amountMl ? `${r.amountMl}${r.amountUnit ?? 'ml'}` : '';
      const food = r.foodItems?.join(', ') ?? '';
      return [amt, food].filter(Boolean).join(' · ') || '이유식';
    }
    case 'water':
      return `물 ${r.amountMl ?? 0}ml`;
    case 'nap':
      return `낮잠 ${formatDurationKorean(calcDurationMin(r))}`.trim();
    case 'night_sleep':
      return `밤잠 ${formatDurationKorean(calcDurationMin(r))}`.trim();
    case 'diaper':
      return r.diaperType === 'pee' ? '소변' : r.diaperType === 'poop' ? '대변' : '소변+대변';
    case 'bath':
      return '목욕';
    case 'tummy_time':
      return calcDurationMin(r) ? `터미타임 ${calcDurationMin(r)}분` : '터미타임';
    case 'play':
      return r.customLabel || '놀이';
    case 'temperature':
      return r.temperatureC ? `${r.temperatureC}°C` : '체온';
    case 'medication':
      return r.customLabel || '투약';
    case 'custom_a':
      return r.customLabel || '루틴';
    case 'growth': {
      const parts: string[] = [];
      if (r.weightKg) parts.push(`${r.weightKg}kg`);
      if (r.heightCm) parts.push(`${r.heightCm}cm`);
      if (r.headCm) parts.push(`머리 ${r.headCm}cm`);
      return parts.join(' / ') || '성장';
    }
    case 'other':
      return r.customLabel || '기타';
  }
}

export function formatDaySleepSessions(records: BabyRecord[], dateStr: string): string {
  const sessions = activeRecords(records)
    .filter((r) => (r.type === 'night_sleep' || r.type === 'nap') && dateKey(r.startTime) === dateStr)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  if (sessions.length === 0) return '기록 없음';

  return sessions
    .map((r) => {
      const kind = r.type === 'night_sleep' ? '밤잠' : '낮잠';
      const start = format(parseISO(r.startTime), 'a h:mm', { locale: ko });
      const end = r.endTime ? ` ~ ${format(parseISO(r.endTime), 'M/d a h:mm', { locale: ko })}` : '';
      const dur = calcDurationMin(r);
      const durStr = dur > 0 ? `(${formatDurationKorean(dur)})` : '';
      return `${kind} ${start}${end}${durStr ? ` ${durStr}` : ''}`;
    })
    .join(', ');
}

export function formatCompactDaySummaryLine(dateStr: string, s?: DailySummary): string {
  const shortDate = `${parseInt(dateStr.slice(5, 7), 10)}/${parseInt(dateStr.slice(8, 10), 10)}`;
  if (!s || s.recordCount === 0) return `${shortDate} 기록 없음`;
  const parts: string[] = [];
  if (s.bottleTotalMl > 0) {
    parts.push(`젖병${s.bottleTotalMl}ml(분${s.formulaMl}/유${s.pumpedFeedingMl})`);
  } else {
    parts.push('젖병0');
  }
  if (s.breastCount > 0) parts.push(`모유${s.breastCount}회${s.breastMin}m`);
  if (s.solidCount > 0) {
    const amt = [s.solidMl ? `${s.solidMl}ml` : '', s.solidG ? `${s.solidG}g` : '']
      .filter(Boolean)
      .join('+');
    parts.push(`이유식${s.solidCount}회${amt}`);
  }
  if (s.waterCount > 0) parts.push(`물${s.waterMl}ml`);
  parts.push(`수면${formatDurationKorean(s.totalSleepMin) || '0분'}`);
  parts.push(`소${s.peeCount}·대${s.poopCount}`);
  if (s.bathCount > 0) parts.push(`목욕${s.bathCount}`);
  return `${shortDate} ${parts.join(' ')}`;
}

export function formatCompactDayTimelineLines(
  records: BabyRecord[],
  dateStr: string,
  customSlotLabel?: string
): string[] {
  const dayRecs = activeRecords(records)
    .filter((r) => dateKey(r.startTime) === dateStr)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  return dayRecs.map((r) => {
    const start = format(parseISO(r.startTime), 'a h:mm', { locale: ko });
    const end = r.endTime ? `~${format(parseISO(r.endTime), 'a h:mm', { locale: ko })}` : '';
    const label =
      r.type === 'custom_a' && customSlotLabel ? customSlotLabel : RECORD_META[r.type].label;
    const desc = describeRecordShort(r);
    const body = desc === label ? '' : desc.startsWith(label) ? desc : `${label} ${desc}`;
    const memo = r.memo ? ` (${r.memo})` : '';
    return `${start}${end} ${body || label}${memo}`;
  });
}

export function extractRecentSolidTags(records: BabyRecord[], limit = 16): string[] {
  const counts = new Map<string, number>();
  for (const r of activeRecords(records)) {
    if (r.type === 'solid' && r.foodItems) {
      for (const item of r.foodItems) {
        const t = item.trim();
        if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name]) => name);
}
