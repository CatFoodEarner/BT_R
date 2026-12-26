import { addDays, addMinutes, format, parseISO, subDays } from 'date-fns';
import { ko } from 'date-fns/locale';
import { calculateAgeMonths, estimatePercentile } from '../data/growthStandards';
import {
  type BabyProfile,
  type BabyRecord,
  type LiveTimer,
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
import { isSleepEndText, isSleepStartText, resolveSleepInboxRecord } from './sleepInbox';
import { parseTaskInboxItem, recordContentKey } from './tasksSync';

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

export interface CalendarEventResource {
  id: string;
  status?: string;
  updated?: string;
  summary?: string;
  description?: string;
  creator?: { email?: string; self?: boolean };
  organizer?: { email?: string; self?: boolean };
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  extendedProperties?: { private?: Record<string, string> };
}

function isExternalCalendarInvite(ev: CalendarEventResource): boolean {
  if (ev.creator === undefined && ev.organizer === undefined) return false;
  return !ev.creator?.self && !ev.organizer?.self;
}

export interface CalendarInboxTarget {
  calendarId: string;
  eventId: string;
}

export interface CalendarInboxSnapshot {
  primaryCalendarId: string;
  dedicatedEvents: CalendarEventResource[];
  primaryEvents?: CalendarEventResource[];
}

export interface CalendarInboxIngestResult {
  newRecords: BabyRecord[];
  updatedRecords: BabyRecord[];
  clearedTimerIds: string[];
  cleanupTargets: CalendarInboxTarget[];
  skippedEvents: string[];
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
  now: Date = new Date(),
  prefetched?: CalendarInboxSnapshot
): Promise<{ calendarId: string; updatedCount: number; deletedDuplicates: number }> {
  let calendarId = 'primary';
  let deletedDuplicates = 0;
  let existingItems: CalendarEventResource[];

  if (prefetched) {
    calendarId = prefetched.primaryCalendarId;
    existingItems = prefetched.dedicatedEvents;
  } else {
    if (config.calendarTarget !== 'primary') {
      calendarId = await findOrCreateAgisiganCalendar(
        token,
        config.calendarId,
        config.calendarName || '아기시간'
      );
      if (!config.calendarId) {
        const cleanup = await cleanupDuplicateAgisiganCalendars(
          token,
          calendarId,
          config.calendarName || '아기시간'
        );
        if (cleanup.keepId) calendarId = cleanup.keepId;
        deletedDuplicates = cleanup.deletedCount;
      }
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
    existingItems = existingData.items ?? [];
  }

  const existingByKey = new Map<string, CalendarEventResource>();
  for (const item of existingItems) {
    const k = item.extendedProperties?.private?.agisiganKey;
    if (k) existingByKey.set(k, item);
  }

  const planned = buildCalendarPlan(profile, records, schedules, predictions, now);
  const ops: Promise<Response>[] = [];

  for (const ev of planned) {
    const match = existingByKey.get(ev.agisiganKey);
    const payload = eventBodyFromPlan(ev);
    if (!match) {
      ops.push(
        calFetch(`${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events`, token, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      );
    } else if (eventNeedsUpdate(match, ev)) {
      ops.push(
        calFetch(
          `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(
            match.id
          )}`,
          token,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          }
        )
      );
    }
  }

  if (ops.length > 0) {
    await Promise.all(ops);
  }

  return { calendarId, updatedCount: ops.length, deletedDuplicates };
}

const SLEEP_EVENT_TYPES = new Set(['nap', 'night_sleep']);
const DURATION_EVENT_TYPES = new Set(['tummy_time', 'play', 'breast', 'pumping']);

function extractCalendarLocalWallClock(
  dateTimeStr: string
): { dateSpaceTime: string; isoMinute: string } | null {
  const offsetMatch = dateTimeStr
    .trim()
    .match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?[+-]\d{2}:\d{2}$/);
  if (offsetMatch) {
    return {
      dateSpaceTime: `${offsetMatch[1]} ${offsetMatch[2]}`,
      isoMinute: `${offsetMatch[1]}T${offsetMatch[2]}:00`,
    };
  }
  const dt = new Date(dateTimeStr);
  if (Number.isNaN(dt.getTime())) return null;
  return {
    dateSpaceTime: format(dt, 'yyyy-MM-dd HH:mm'),
    isoMinute: format(dt, "yyyy-MM-dd'T'HH:mm:00"),
  };
}

export function parseCalendarInboxEvent(
  ev: CalendarEventResource,
  profile: BabyProfile,
  caregiverAuthor: string,
  now: Date = new Date()
): BabyRecord | null {
  if (ev.status === 'cancelled') return null;
  if (ev.extendedProperties?.private?.agisiganKey) return null;
  if (isExternalCalendarInvite(ev)) return null;

  const rawSummary = (ev.summary ?? '').trim();
  const prefixMatch = rawSummary.match(/^\[(기록|입력)\]\s*(.+)$/);
  if (!prefixMatch) return null;

  const prefix = prefixMatch[1];
  const body = prefixMatch[2].trim();
  if (!body) return null;

  const startsWithExplicitTime =
    /^\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:\d{2}/.test(body) || /^\d{1,2}:\d{2}/.test(body);

  let syntheticTitle = rawSummary;
  if (!startsWithExplicitTime) {
    if (ev.start?.dateTime) {
      const wall = extractCalendarLocalWallClock(ev.start.dateTime);
      if (wall) {
        syntheticTitle = `[${prefix}] ${wall.dateSpaceTime} | ${body}`;
      }
    } else if (ev.start?.date) {
      let fallbackTime = format(now, 'HH:mm');
      if (ev.updated) {
        const upDt = new Date(ev.updated);
        if (!Number.isNaN(upDt.getTime())) {
          fallbackTime = format(upDt, 'HH:mm');
        }
      }
      syntheticTitle = `[${prefix}] ${ev.start.date} ${fallbackTime} | ${body}`;
    }
  }

  const parsed = parseTaskInboxItem(
    {
      id: ev.id,
      title: syntheticTitle,
      notes: ev.description,
      updated: ev.updated,
    },
    profile,
    caregiverAuthor,
    now
  );
  if (!parsed) return null;

  // Deterministic Google Calendar identity
  const deterministicUpdated =
    ev.updated && !Number.isNaN(new Date(ev.updated).getTime())
      ? new Date(ev.updated).toISOString()
      : new Date(parsed.startTime).toISOString();

  parsed.id = `gcal_${ev.id}`;
  parsed.importHash = `gcal:${ev.id}`;
  parsed.createdAt = deterministicUpdated;
  parsed.updatedAt = deterministicUpdated;

  // Map structured Google Calendar end dateTime ONLY for duration activities
  if (ev.start?.dateTime && ev.end?.dateTime) {
    const startMs = Date.parse(ev.start.dateTime);
    const endMs = Date.parse(ev.end.dateTime);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      const diffMin = Math.round((endMs - startMs) / 60000);
      const rawCombined = `${rawSummary} ${ev.description ?? ''}`.trim();
      const isStartOnly = isSleepStartText(rawSummary) || /시작만/.test(rawCombined);
      const isEndOnly = !parsed.endTime && isSleepEndText(rawCombined) && !isStartOnly;

      if (SLEEP_EVENT_TYPES.has(parsed.type)) {
        if (!parsed.endTime && !isStartOnly && !isEndOnly && diffMin >= 5) {
          const endWall = extractCalendarLocalWallClock(ev.end.dateTime);
          if (endWall) {
            parsed.endTime = endWall.isoMinute;
            parsed.durationMin = diffMin;
          }
        }
      } else if (DURATION_EVENT_TYPES.has(parsed.type)) {
        if (
          parsed.durationMin === undefined &&
          diffMin >= 1 &&
          diffMin <= 180 &&
          diffMin !== 60 &&
          diffMin !== 10
        ) {
          parsed.durationMin = diffMin;
        }
      }
    }
  }

  return parsed;
}

export function ingestCalendarInboxEvents(
  snapshot: CalendarInboxSnapshot,
  existingRecords: BabyRecord[],
  profile: BabyProfile,
  caregiverAuthor: string,
  now: Date = new Date(),
  caregiverId?: string,
  activeTimers?: LiveTimer[]
): CalendarInboxIngestResult {
  // Gate 1: include tombstones (deletedAt) so deleted gcal records never resurrect
  const existingIdSet = new Set<string>();
  const existingHashSet = new Set<string>();
  // Gate 2: active content signatures to deduplicate across primary & dedicated calendars
  const activeContentKeys = new Set<string>();
  const workingRecordsMap = new Map<string, BabyRecord>();

  for (const r of existingRecords) {
    existingIdSet.add(r.id);
    if (r.importHash) existingHashSet.add(r.importHash);
    if (!r.deletedAt) activeContentKeys.add(recordContentKey(r));
    workingRecordsMap.set(r.id, r);
  }

  const cleanupTargets: CalendarInboxTarget[] = [];
  const skippedEvents: string[] = [];

  interface ParsedCalendarCandidate {
    order: number;
    calendarId: string;
    ev: CalendarEventResource;
    parsed: BabyRecord;
    sortKey: string;
    sortMs: number;
  }

  const parsedCandidates: ParsedCalendarCandidate[] = [];
  let nextOrder = 0;

  const collectBucket = (calendarId: string, events: CalendarEventResource[]) => {
    for (const ev of events) {
      if (ev.status === 'cancelled') continue;
      if (ev.extendedProperties?.private?.agisiganKey) continue;
      if (isExternalCalendarInvite(ev)) continue;
      const summary = (ev.summary ?? '').trim();
      if (!/^\[(기록|입력)\]/.test(summary)) continue;

      const gcalId = `gcal_${ev.id}`;
      const gcalHash = `gcal:${ev.id}`;
      if (existingIdSet.has(gcalId) || existingHashSet.has(gcalHash)) {
        cleanupTargets.push({ calendarId, eventId: ev.id });
        continue;
      }

      const parsed = parseCalendarInboxEvent(ev, profile, caregiverAuthor, now);
      if (!parsed) {
        skippedEvents.push(summary);
        continue;
      }

      const sortKey = ev.start?.dateTime || ev.start?.date || ev.updated || '';
      const sortMs = Date.parse(sortKey);
      parsedCandidates.push({
        order: nextOrder++,
        calendarId,
        ev,
        parsed,
        sortKey,
        sortMs,
      });
    }
  };

  collectBucket(snapshot.primaryCalendarId, snapshot.dedicatedEvents);
  if (
    snapshot.primaryCalendarId !== 'primary' &&
    snapshot.primaryEvents &&
    snapshot.primaryEvents.length > 0
  ) {
    collectBucket('primary', snapshot.primaryEvents);
  }

  parsedCandidates.sort((a, b) => {
    if (!Number.isNaN(a.sortMs) && !Number.isNaN(b.sortMs) && a.sortMs !== b.sortMs) {
      return a.sortMs - b.sortMs;
    }
    const cmp = a.sortKey.localeCompare(b.sortKey);
    if (cmp !== 0) return cmp;
    return a.order - b.order;
  });

  const newRecords: BabyRecord[] = [];
  const updatedRecords: BabyRecord[] = [];
  const newIndexById = new Map<string, number>();
  const updatedIndexById = new Map<string, number>();
  const clearedTimerIds: string[] = [];
  let timersPool = [...(activeTimers ?? [])];

  for (const item of parsedCandidates) {
    const { calendarId, ev, parsed } = item;
    if (
      existingIdSet.has(parsed.id) ||
      (parsed.importHash && existingHashSet.has(parsed.importHash))
    ) {
      cleanupTargets.push({ calendarId, eventId: ev.id });
      continue;
    }

    const rawText = `${ev.summary ?? ''} ${ev.description ?? ''}`.trim();
    const outcome = resolveSleepInboxRecord({
      parsed,
      rawText,
      hasExplicitEnd: Boolean(parsed.endTime),
      existingRecords: Array.from(workingRecordsMap.values()),
      activeTimers: timersPool,
      caregiverId,
    });

    if (outcome.kind === 'noop_duplicate') {
      existingIdSet.add(parsed.id);
      if (parsed.importHash) existingHashSet.add(parsed.importHash);
      cleanupTargets.push({ calendarId, eventId: ev.id });
      continue;
    }

    if (outcome.kind === 'update') {
      const updated = outcome.record;
      workingRecordsMap.set(updated.id, updated);
      activeContentKeys.add(recordContentKey(updated));
      if (newIndexById.has(updated.id)) {
        newRecords[newIndexById.get(updated.id)!] = updated;
      } else if (updatedIndexById.has(updated.id)) {
        updatedRecords[updatedIndexById.get(updated.id)!] = updated;
      } else {
        updatedIndexById.set(updated.id, updatedRecords.length);
        updatedRecords.push(updated);
      }
      existingIdSet.add(parsed.id);
      if (parsed.importHash) existingHashSet.add(parsed.importHash);
      cleanupTargets.push({ calendarId, eventId: ev.id });
      continue;
    }

    if (outcome.kind === 'insert_and_clear_timer') {
      const rec = outcome.record;
      workingRecordsMap.set(rec.id, rec);
      activeContentKeys.add(recordContentKey(rec));
      existingIdSet.add(rec.id);
      if (rec.importHash) existingHashSet.add(rec.importHash);
      newIndexById.set(rec.id, newRecords.length);
      newRecords.push(rec);
      timersPool = timersPool.filter((t) => t.id !== outcome.clearedTimerId);
      clearedTimerIds.push(outcome.clearedTimerId);
      cleanupTargets.push({ calendarId, eventId: ev.id });
      continue;
    }

    const rec = outcome.record;
    const contentKey = recordContentKey(rec);
    if (activeContentKeys.has(contentKey)) {
      cleanupTargets.push({ calendarId, eventId: ev.id });
      continue;
    }

    existingIdSet.add(rec.id);
    if (rec.importHash) existingHashSet.add(rec.importHash);
    activeContentKeys.add(contentKey);
    workingRecordsMap.set(rec.id, rec);
    newIndexById.set(rec.id, newRecords.length);
    newRecords.push(rec);
    cleanupTargets.push({ calendarId, eventId: ev.id });
  }

  return { newRecords, updatedRecords, clearedTimerIds, cleanupTargets, skippedEvents };
}

export async function fetchCalendarInboxSnapshot(
  token: string,
  config: SyncConfig,
  now: Date = new Date()
): Promise<CalendarInboxSnapshot> {
  const dedQuery = `timeMin=${encodeURIComponent(
    toRfc3339Local(subDays(now, 35))
  )}&timeMax=${encodeURIComponent(
    toRfc3339Local(addDays(now, 7))
  )}&singleEvents=true&maxResults=250`;
  const primQuery = `timeMin=${encodeURIComponent(
    toRfc3339Local(subDays(now, 14))
  )}&timeMax=${encodeURIComponent(
    toRfc3339Local(addDays(now, 2))
  )}&singleEvents=true&maxResults=250`;

  const fetchEvents = async (calId: string, query: string) => {
    const res = await calFetch(
      `${CALENDAR_API}/calendars/${encodeURIComponent(calId)}/events?${query}`,
      token
    );
    const data = (await res.json()) as { items?: CalendarEventResource[] };
    return data.items ?? [];
  };

  // Fast path: cached dedicated calendarId -> fetch dedicated & primary in parallel without GET /calendars/{id}
  if (config.calendarTarget !== 'primary' && config.calendarId) {
    const cachedId = config.calendarId;
    try {
      const [dedicatedEvents, primaryEvents] = await Promise.all([
        fetchEvents(cachedId, dedQuery),
        fetchEvents('primary', primQuery).catch(() => [] as CalendarEventResource[]),
      ]);
      return {
        primaryCalendarId: cachedId,
        dedicatedEvents,
        primaryEvents,
      };
    } catch {
      // Cached calendar ID may have been deleted; fall through to re-resolve
    }
  }

  if (config.calendarTarget === 'primary') {
    return {
      primaryCalendarId: 'primary',
      dedicatedEvents: await fetchEvents('primary', dedQuery),
    };
  }

  const primaryCalendarId = await findOrCreateAgisiganCalendar(
    token,
    undefined,
    config.calendarName || '아기시간'
  );
  const [dedicatedEvents, primaryEvents] = await Promise.all([
    fetchEvents(primaryCalendarId, dedQuery),
    fetchEvents('primary', primQuery).catch(() => [] as CalendarEventResource[]),
  ]);

  return {
    primaryCalendarId,
    dedicatedEvents,
    primaryEvents,
  };
}

export async function deleteCalendarInboxEvents(
  token: string,
  targets: CalendarInboxTarget[]
): Promise<void> {
  if (targets.length === 0) return;
  await Promise.all(
    targets.map(async ({ calendarId, eventId }) => {
      const res = await fetch(
        `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(
          eventId
        )}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );
      if (!res.ok && res.status !== 404 && res.status !== 410) {
        const body = await res.text().catch(() => '');
        throw new Error(`Google Calendar 삭제 오류 (${res.status}): ${body.slice(0, 180)}`);
      }
    })
  );
}
