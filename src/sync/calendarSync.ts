import { addDays, addMinutes, format, parseISO, subDays } from 'date-fns';
import { ko } from 'date-fns/locale';
import { calculateAgeMonths, estimatePercentile } from '../data/growthStandards';
import {
  type BabyProfile,
  type BabyRecord,
  RECORD_META,
  type ScheduleItem,
  stoolColorLabel,
  type SyncConfig,
} from '../types/baby';
import type { ParentingPrediction } from '../utils/predictions';
import {
  activeRecords,
  computeDailySummaries,
  describeRecordShort,
  formatCompactDaySummaryLine,
  formatCompactDayTimelineLines,
  formatDaySleepSessions,
  formatDurationKorean,
  formatElapsedKorean,
  getLatestByCategory,
} from '../utils/stats';

export interface PlannedCalendarEvent {
  agisiganKey: string;
  summary: string;
  description: string;
  allDayDate?: string; // yyyy-MM-dd
  startDateTime?: string; // RFC3339 with offset
  endDateTime?: string; // RFC3339 with offset
}

const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';

function toRfc3339Local(date: Date): string {
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${format(date, "yyyy-MM-dd'T'HH:mm:ss")}${sign}${hh}:${mm}`;
}

function formatGrowthDetail(profile: BabyProfile, rec?: BabyRecord): string {
  if (!rec) return '기록 없음';
  const ageM = calculateAgeMonths(profile.birthDate, rec.startTime);
  const gender = profile.gender ?? 'boy';
  const parts: string[] = [];
  if (rec.weightKg !== undefined) {
    const p =
      ageM !== null ? estimatePercentile('weight', gender, ageM, rec.weightKg)?.percentile : undefined;
    parts.push(`${rec.weightKg}kg${p ? `(${p}%)` : ''}`);
  }
  if (rec.heightCm !== undefined) {
    const p =
      ageM !== null ? estimatePercentile('height', gender, ageM, rec.heightCm)?.percentile : undefined;
    parts.push(`${rec.heightCm}cm${p ? `(${p}%)` : ''}`);
  }
  if (rec.headCm !== undefined) {
    const p =
      ageM !== null ? estimatePercentile('head', gender, ageM, rec.headCm)?.percentile : undefined;
    parts.push(`머리${rec.headCm}cm${p ? `(${p}%)` : ''}`);
  }
  return parts.join(' / ') || describeRecordShort(rec);
}

export function buildCalendarPlan(
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): PlannedCalendarEvent[] {
  const active = activeRecords(records).sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
  const latest = getLatestByCategory(active);
  const dailyMap = computeDailySummaries(active);
  const todayStr = format(now, 'yyyy-MM-dd');
  const yesterdayStr = format(subDays(now, 1), 'yyyy-MM-dd');
  const twoDaysAgoStr = format(subDays(now, 2), 'yyyy-MM-dd');
  const todayStats = dailyMap.get(todayStr);

  const events: PlannedCalendarEvent[] = [];

  // 1. Today's all-day compact snapshot for OK Google / Gemini Live / Calendar widgets
  const bathShort = latest.latestBath
    ? formatElapsedKorean(latest.latestBath.startTime, now)
    : '없음';
  const sleepText = formatDurationKorean(todayStats?.totalSleepMin ?? 0) || '0분';
  const bottleMl = todayStats?.bottleTotalMl ?? 0;

  const fmtWhen = (rec?: BabyRecord) =>
    rec
      ? `${format(parseISO(rec.startTime), 'M/d(EEE) a h:mm', { locale: ko })}${
          rec.endTime ? ` ~ ${format(parseISO(rec.endTime), 'a h:mm', { locale: ko })}` : ''
        } (${formatElapsedKorean(rec.startTime, now)})`
      : '기록 없음';

  const yesterdaySleeps = formatDaySleepSessions(active, yesterdayStr);
  const todaySleeps = formatDaySleepSessions(active, todayStr);
  const todayCompactSummary = formatCompactDaySummaryLine(todayStr, todayStats);
  const yesterdayCompactSummary = formatCompactDaySummaryLine(
    yesterdayStr,
    dailyMap.get(yesterdayStr)
  );
  const todayTimelineLines = formatCompactDayTimelineLines(
    active,
    todayStr,
    profile.customSlotLabel
  );
  const yesterdayTimelineLines = formatCompactDayTimelineLines(
    active,
    yesterdayStr,
    profile.customSlotLabel
  );

  const descLines = [
    `[${profile.name} 아기시간 지금현황] (${format(now, 'M/d a h:mm', { locale: ko })} 기준)`,
    `• 마지막 목욕: ${fmtWhen(latest.latestBath)}`,
    `• 마지막 수유: ${fmtWhen(latest.latestFeeding)}${
      latest.latestFeeding ? ` · ${describeRecordShort(latest.latestFeeding)}` : ''
    }${
      predictions.recommendedBreastSide
        ? ` (다음 모유: ${predictions.recommendedBreastSide === 'left' ? '왼쪽' : '오른쪽'})`
        : ''
    }`,
    `• 마지막 밤잠: ${fmtWhen(latest.latestNightSleep)}${
      latest.latestNightSleep ? ` · ${describeRecordShort(latest.latestNightSleep)}` : ''
    }`,
    `• 마지막 낮잠: ${fmtWhen(latest.latestNap)}${
      latest.latestNap ? ` · ${describeRecordShort(latest.latestNap)}` : ''
    }`,
    `• 어제(${yesterdayStr}) 수면: ${yesterdaySleeps}`,
    `• 오늘(${todayStr}) 수면: ${todaySleeps}`,
    `• 마지막 기저귀: ${fmtWhen(latest.latestDiaper)}${
      latest.latestDiaper ? ` · ${describeRecordShort(latest.latestDiaper)}` : ''
    }${
      latest.latestPoop
        ? ` / 마지막 응가: ${fmtWhen(latest.latestPoop)}${
            latest.latestPoop.stoolColor ? ` (${stoolColorLabel(latest.latestPoop.stoolColor)})` : ''
          }`
        : ''
    }`,
    `• 마지막 이유식: ${fmtWhen(latest.latestSolid)}${
      latest.latestSolid ? ` · ${describeRecordShort(latest.latestSolid)}` : ''
    }`,
    `• 마지막 물: ${fmtWhen(latest.latestWater)}${
      latest.latestWater ? ` · ${describeRecordShort(latest.latestWater)}` : ''
    }`,
    `• 마지막 체온: ${fmtWhen(latest.latestTemperature)}${
      latest.latestTemperature ? ` · ${describeRecordShort(latest.latestTemperature)}` : ''
    }`,
    `• 마지막 성장: ${fmtWhen(latest.latestGrowth)} · ${formatGrowthDetail(profile, latest.latestGrowth)}`,
    `• 오늘 요약: ${todayCompactSummary}`,
    `• 어제 요약: ${yesterdayCompactSummary}`,
    `• 다음 예상: 수유 ${predictions.nextFeedDisplay ?? '-'} / 낮잠 ${predictions.nextNapDisplay ?? '-'}`,
    '',
    `[오늘(${todayStr}) 타임라인]`,
    ...(todayTimelineLines.length ? todayTimelineLines.map((l) => `• ${l}`) : ['• 기록 없음']),
  ];

  events.push({
    agisiganKey: 'today_snapshot',
    summary: `[아기시간] ${profile.name} 현황 · 젖병 ${bottleMl}ml · 수면 ${sleepText} · 목욕 ${bathShort}`,
    description: descLines.join('\n'),
    allDayDate: todayStr,
  });

  // Complete all-day summaries for yesterday and 2 days ago so Calendar answers past-day queries in 1 hop
  for (const pastDate of [yesterdayStr, twoDaysAgoStr]) {
    const pastStats = dailyMap.get(pastDate);
    if (!pastStats || pastStats.recordCount === 0) continue;
    const pastSummaryLine = formatCompactDaySummaryLine(pastDate, pastStats);
    const pastTimeline =
      pastDate === yesterdayStr
        ? yesterdayTimelineLines
        : formatCompactDayTimelineLines(active, pastDate, profile.customSlotLabel);

    events.push({
      agisiganKey: `day_summary_${pastDate}`,
      summary: `[요약] ${pastSummaryLine}`,
      description: [
        `[${profile.name} ${pastDate} 일별 요약]`,
        pastSummaryLine,
        '',
        `[${pastDate} 상세 타임라인]`,
        ...(pastTimeline.length ? pastTimeline.map((l) => `• ${l}`) : ['• 기록 없음']),
      ].join('\n'),
      allDayDate: pastDate,
    });
  }

  // 2. Next predicted feeding & nap (when within -30m .. +18h of now)
  const minWindow = now.getTime() - 30 * 60_000;
  const maxWindow = now.getTime() + 18 * 3600_000;

  if (predictions.nextFeedAt) {
    const start = parseISO(predictions.nextFeedAt);
    if (start.getTime() >= minWindow && start.getTime() <= maxWindow) {
      events.push({
        agisiganKey: 'pred_next_feed',
        summary: `[아기시간] ${profile.name} 다음 수유 예상`,
        description: `최근 7일 평균 수유 간격(${predictions.avgFeedIntervalMin ?? '-'}분) 기준 예측${
          predictions.recommendedBreastSide
            ? ` · 모유 추천 방향: ${predictions.recommendedBreastSide === 'left' ? '왼쪽' : '오른쪽'}`
            : ''
        }`,
        startDateTime: toRfc3339Local(start),
        endDateTime: toRfc3339Local(addMinutes(start, 20)),
      });
    }
  }

  if (predictions.nextNapAt) {
    const start = parseISO(predictions.nextNapAt);
    if (start.getTime() >= minWindow && start.getTime() <= maxWindow) {
      events.push({
        agisiganKey: 'pred_next_nap',
        summary: `[아기시간] ${profile.name} 다음 낮잠 예상`,
        description: `최근 7일 평균 깨시(${predictions.avgWakeWindowMin ?? '-'}분) 기준 예측`,
        startDateTime: toRfc3339Local(start),
        endDateTime: toRfc3339Local(addMinutes(start, 45)),
      });
    }
  }

  // 3. Recent milestone/care events (last 30 days, max 20) + recent 7 days of night_sleep (max 14)
  const cutoffStr = format(subDays(now, 30), "yyyy-MM-dd'T'00:00:00");
  const sleepCutoffStr = format(subDays(now, 7), "yyyy-MM-dd'T'00:00:00");
  const milestoneTypes = new Set(['bath', 'temperature', 'growth', 'medication', 'custom_a']);
  const careMilestones = active
    .filter((r) => milestoneTypes.has(r.type) && r.startTime >= cutoffStr)
    .slice(0, 20);
  const recentNightSleeps = active
    .filter((r) => r.type === 'night_sleep' && r.startTime >= sleepCutoffStr)
    .slice(0, 14);
  const milestones = [...careMilestones, ...recentNightSleeps];

  for (const r of milestones) {
    const start = parseISO(r.startTime);
    const end = r.endTime ? parseISO(r.endTime) : addMinutes(start, 15);
    const meta = RECORD_META[r.type];
    const label =
      r.type === 'custom_a' ? r.customLabel || profile.customSlotLabel || meta.label : meta.label;
    const detail =
      r.type === 'growth' ? formatGrowthDetail(profile, r) : describeRecordShort(r);

    events.push({
      agisiganKey: `rec_${r.id}`,
      summary: `[아기시간] ${label}${detail && detail !== label ? `: ${detail}` : ''}`,
      description: [
        `아기: ${profile.name}`,
        `항목: ${label}`,
        detail ? `내용: ${detail}` : '',
        r.memo ? `메모: ${r.memo}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      startDateTime: toRfc3339Local(start),
      endDateTime: toRfc3339Local(end.getTime() > start.getTime() ? end : addMinutes(start, 15)),
    });
  }

  // 4. Active recurring schedules with timeOfDay -> today or tomorrow upcoming reminder
  for (const s of schedules.filter((x) => !x.deletedAt && x.enabled && x.timeOfDay)) {
    const [hh, mm] = s.timeOfDay!.split(':').map((n) => parseInt(n, 10));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
    let occ = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0);
    if (occ.getTime() < now.getTime() - 2 * 3600_000) {
      occ = addDays(occ, 1);
    }
    events.push({
      agisiganKey: `sched_${s.id}`,
      summary: `[아기시간 일정] ${s.title}`,
      description: [
        `주기: ${s.intervalHours ? `${s.intervalHours}시간마다` : '매일'}`,
        s.notes ? `메모: ${s.notes}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      startDateTime: toRfc3339Local(occ),
      endDateTime: toRfc3339Local(addMinutes(occ, 15)),
    });
  }

  return events;
}

async function calFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (res.status === 403 && body.includes('Calendar API has not been used')) {
      throw new Error(
        'Google Cloud Console에서 "Google Calendar API"를 사용 설정한 뒤 다시 동기화해 주세요.'
      );
    }
    throw new Error(`Google Calendar API 오류 (${res.status}): ${body.slice(0, 180)}`);
  }
  return res;
}

export const AGISIGAN_CALENDAR_DESC =
  '아기시간 앱 자동 동기화 전용 육아 캘린더 (OK Google · Gemini Live 빠른 조회용)';

interface CalendarListEntry {
  id: string;
  summary?: string;
  description?: string;
  primary?: boolean;
}

interface CalendarEventResource {
  id: string;
  summary?: string;
  description?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  extendedProperties?: { private?: Record<string, string> };
}

export async function findOrCreateAgisiganCalendar(
  token: string,
  existingCalendarId?: string,
  calendarName = '아기시간'
): Promise<string> {
  if (existingCalendarId) {
    try {
      await calFetch(`${CALENDAR_API}/calendars/${encodeURIComponent(existingCalendarId)}`, token);
      return existingCalendarId;
    } catch {
      // Fall through to list/create if deleted or inaccessible
    }
  }

  const listRes = await calFetch(`${CALENDAR_API}/users/me/calendarList?minAccessRole=writer`, token);
  const listData = (await listRes.json()) as { items?: CalendarListEntry[] };
  const found = listData.items?.find((c) => c.summary === calendarName);
  if (found) return found.id;

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul';
  const createRes = await calFetch(`${CALENDAR_API}/calendars`, token, {
    method: 'POST',
    body: JSON.stringify({
      summary: calendarName,
      description: AGISIGAN_CALENDAR_DESC,
      timeZone: tz,
    }),
  });
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function cleanupDuplicateAgisiganCalendars(
  token: string,
  keepCalendarId?: string,
  calendarName = '아기시간'
): Promise<{ keepId?: string; deletedCount: number }> {
  const listRes = await calFetch(`${CALENDAR_API}/users/me/calendarList?minAccessRole=owner`, token);
  const listData = (await listRes.json()) as { items?: CalendarListEntry[] };
  const matches = (listData.items ?? []).filter(
    (c) =>
      !c.primary &&
      c.summary === calendarName &&
      (!c.description || c.description.startsWith('아기시간 앱 자동 동기화'))
  );
  if (matches.length <= 1) {
    return { keepId: keepCalendarId || matches[0]?.id, deletedCount: 0 };
  }

  const keepId =
    keepCalendarId && matches.some((m) => m.id === keepCalendarId)
      ? keepCalendarId
      : matches[0].id;

  let deletedCount = 0;
  for (const m of matches) {
    if (m.id === keepId) continue;
    try {
      await calFetch(`${CALENDAR_API}/calendars/${encodeURIComponent(m.id)}`, token, {
        method: 'DELETE',
      });
      deletedCount += 1;
    } catch {
      // ignore if already removed
    }
  }
  return { keepId, deletedCount };
}

function eventBodyFromPlan(ev: PlannedCalendarEvent) {
  const start = ev.allDayDate
    ? { date: ev.allDayDate }
    : { dateTime: ev.startDateTime! };
  const end = ev.allDayDate
    ? { date: format(addDays(parseISO(`${ev.allDayDate}T00:00:00`), 1), 'yyyy-MM-dd') }
    : { dateTime: ev.endDateTime! };

  return {
    summary: ev.summary,
    description: ev.description,
    start,
    end,
    extendedProperties: {
      private: {
        agisiganKey: ev.agisiganKey,
      },
    },
  };
}

function eventNeedsUpdate(existing: CalendarEventResource, planned: PlannedCalendarEvent): boolean {
  if ((existing.summary ?? '') !== planned.summary) return true;
  if ((existing.description ?? '') !== planned.description) return true;
  if (planned.allDayDate) {
    return existing.start?.date !== planned.allDayDate;
  }
  const exMs = existing.start?.dateTime ? Date.parse(existing.start.dateTime) : NaN;
  const plMs = planned.startDateTime ? Date.parse(planned.startDateTime) : NaN;
  return Number.isNaN(exMs) || Math.abs(exMs - plMs) > 60_000;
}

export async function syncAgisiganCalendar(
  token: string,
  config: SyncConfig,
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): Promise<{ calendarId: string; updatedCount: number; deletedDuplicates: number }> {
  let calendarId = 'primary';
  let deletedDuplicates = 0;

  if (config.calendarTarget !== 'primary') {
    calendarId = await findOrCreateAgisiganCalendar(
      token,
      config.calendarId,
      config.calendarName || '아기시간'
    );
    const cleanup = await cleanupDuplicateAgisiganCalendars(
      token,
      calendarId,
      config.calendarName || '아기시간'
    );
    if (cleanup.keepId) calendarId = cleanup.keepId;
    deletedDuplicates = cleanup.deletedCount;
  }

  const timeMin = toRfc3339Local(subDays(now, 35));
  const timeMax = toRfc3339Local(addDays(now, 7));
  const listUrl = `${CALENDAR_API}/calendars/${encodeURIComponent(
    calendarId
  )}/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(
    timeMax
  )}&singleEvents=true&maxResults=250`;

  const existingRes = await calFetch(listUrl, token);
  const existingData = (await existingRes.json()) as { items?: CalendarEventResource[] };
  const existingByKey = new Map<string, CalendarEventResource>();
  for (const item of existingData.items ?? []) {
    const k = item.extendedProperties?.private?.agisiganKey;
    if (k) existingByKey.set(k, item);
  }

  const planned = buildCalendarPlan(profile, records, schedules, predictions, now);
  let updatedCount = 0;

  for (const ev of planned) {
    const match = existingByKey.get(ev.agisiganKey);
    const payload = eventBodyFromPlan(ev);
    if (!match) {
      await calFetch(`${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`, token, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      updatedCount += 1;
    } else if (eventNeedsUpdate(match, ev)) {
      await calFetch(
        `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(
          match.id
        )}`,
        token,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      updatedCount += 1;
    }
  }

  return { calendarId, updatedCount, deletedDuplicates };
}
