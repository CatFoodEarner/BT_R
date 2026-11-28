import { addMinutes, differenceInMinutes, format, parseISO, subDays } from 'date-fns';
import { ko } from 'date-fns/locale';
import type { BabyRecord } from '../types/baby';
import { activeRecords, calcDurationMin } from './stats';

export interface ParentingPrediction {
  avgFeedIntervalMin: number | null;
  nextFeedAt: string | null;
  nextFeedDisplay: string | null;
  avgWakeWindowMin: number | null;
  nextNapAt: string | null;
  nextNapDisplay: string | null;
  recommendedBreastSide: 'left' | 'right' | null;
  lastBreastSideLabel: string | null;
  currentlySleeping: boolean;
  currentWakeMin: number | null;
}

export function computePredictions(
  records: BabyRecord[],
  now: Date = new Date()
): ParentingPrediction {
  const active = activeRecords(records).sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );
  if (active.length === 0) {
    return {
      avgFeedIntervalMin: null,
      nextFeedAt: null,
      nextFeedDisplay: null,
      avgWakeWindowMin: null,
      nextNapAt: null,
      nextNapDisplay: null,
      recommendedBreastSide: null,
      lastBreastSideLabel: null,
      currentlySleeping: false,
      currentWakeMin: null,
    };
  }

  // Anchor "recent 7 days" to either now or latest record date (helpful when inspecting historical exports)
  const latestRecTime = parseISO(active[active.length - 1].startTime);
  const refDate =
    Math.abs(differenceInMinutes(now, latestRecTime)) > 14 * 24 * 60 ? latestRecTime : now;
  const cutoffIso = format(subDays(refDate, 7), "yyyy-MM-dd'T'00:00:00");
  const recent = active.filter((r) => r.startTime >= cutoffIso);

  // 1. Feeding interval (breast, formula, pumped_feeding)
  const feedings = recent.filter(
    (r) => r.type === 'breast' || r.type === 'formula' || r.type === 'pumped_feeding'
  );
  const feedIntervals: number[] = [];
  for (let i = 1; i < feedings.length; i++) {
    const gap = differenceInMinutes(
      parseISO(feedings[i].startTime),
      parseISO(feedings[i - 1].startTime)
    );
    // Ignore cluster feeds < 45m and overnight stretches > 8h for daytime feeding rhythm
    if (gap >= 45 && gap <= 480) {
      feedIntervals.push(gap);
    }
  }
  const avgFeedIntervalMin =
    feedIntervals.length >= 3
      ? Math.round(feedIntervals.reduce((a, b) => a + b, 0) / feedIntervals.length)
      : null;

  const lastFeed = feedings[feedings.length - 1];
  let nextFeedAt: string | null = null;
  let nextFeedDisplay: string | null = null;
  if (lastFeed && avgFeedIntervalMin) {
    const nextD = addMinutes(parseISO(lastFeed.startTime), avgFeedIntervalMin);
    nextFeedAt = format(nextD, "yyyy-MM-dd'T'HH:mm:00");
    nextFeedDisplay = format(nextD, 'M/d a h:mm', { locale: ko });
  }

  // 2. Wake windows between sleep end and next nap start
  const sleeps = recent.filter((r) => r.type === 'nap' || r.type === 'night_sleep');
  const wakeWindows: number[] = [];
  for (let i = 1; i < sleeps.length; i++) {
    const prev = sleeps[i - 1];
    const curr = sleeps[i];
    if (curr.type !== 'nap') continue;
    const prevDur = calcDurationMin(prev);
    const prevEnd = prev.endTime
      ? parseISO(prev.endTime)
      : addMinutes(parseISO(prev.startTime), prevDur);
    const gap = differenceInMinutes(parseISO(curr.startTime), prevEnd);
    if (gap >= 45 && gap <= 360) {
      wakeWindows.push(gap);
    }
  }
  const avgWakeWindowMin =
    wakeWindows.length >= 2
      ? Math.round(wakeWindows.reduce((a, b) => a + b, 0) / wakeWindows.length)
      : null;

  const lastSleep = sleeps[sleeps.length - 1];
  let nextNapAt: string | null = null;
  let nextNapDisplay: string | null = null;
  let currentlySleeping = false;
  let currentWakeMin: number | null = null;

  if (lastSleep) {
    const dur = calcDurationMin(lastSleep);
    const sleepEnd = lastSleep.endTime
      ? parseISO(lastSleep.endTime)
      : dur > 0
        ? addMinutes(parseISO(lastSleep.startTime), dur)
        : null;

    if (!sleepEnd) {
      currentlySleeping = true;
    } else {
      const wakeMin = differenceInMinutes(now, sleepEnd);
      currentWakeMin = wakeMin >= 0 ? wakeMin : null;
      if (avgWakeWindowMin) {
        const nextNapD = addMinutes(sleepEnd, avgWakeWindowMin);
        nextNapAt = format(nextNapD, "yyyy-MM-dd'T'HH:mm:00");
        nextNapDisplay = format(nextNapD, 'M/d a h:mm', { locale: ko });
      }
    }
  }

  // 3. Recommended next breastfeeding side
  const lastBreast = [...active].reverse().find((r) => r.type === 'breast');
  let recommendedBreastSide: 'left' | 'right' | null = null;
  let lastBreastSideLabel: string | null = null;

  if (lastBreast) {
    switch (lastBreast.breastSide) {
      case 'left':
      case 'right_then_left':
        recommendedBreastSide = 'right';
        lastBreastSideLabel = lastBreast.breastSide === 'left' ? '왼쪽' : '우→좌';
        break;
      case 'right':
      case 'left_then_right':
        recommendedBreastSide = 'left';
        lastBreastSideLabel = lastBreast.breastSide === 'right' ? '오른쪽' : '좌→우';
        break;
      case 'both':
        if ((lastBreast.leftMin ?? 0) < (lastBreast.rightMin ?? 0)) {
          recommendedBreastSide = 'left';
        } else {
          recommendedBreastSide = 'right';
        }
        lastBreastSideLabel = '양쪽';
        break;
      default:
        break;
    }
  }

  return {
    avgFeedIntervalMin,
    nextFeedAt,
    nextFeedDisplay,
    avgWakeWindowMin,
    nextNapAt,
    nextNapDisplay,
    recommendedBreastSide,
    lastBreastSideLabel,
    currentlySleeping,
    currentWakeMin,
  };
}
