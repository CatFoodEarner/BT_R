import { addDays, format, parseISO, subDays } from 'date-fns';
import { ko } from 'date-fns/locale';
import { calculateAgeMonths, estimatePercentile } from '../data/growthStandards';
import {
  type BabyProfile,
  type BabyRecord,
  type LiveTimer,
  type RecordType,
  type ScheduleItem,
  STOOL_COLORS,
  stoolColorLabel,
  type SyncConfig,
} from '../types/baby';
import type { ParentingPrediction } from '../utils/predictions';
import {
  activeRecords,
  babyDaysOld,
  computeDailySummaries,
  describeRecordShort,
  formatCompactDaySummaryLine,
  formatCompactDayTimelineLines,
  formatElapsedKorean,
  getLatestByCategory,
} from '../utils/stats';
import { resolveSleepInboxRecord } from './sleepInbox';

const TASKS_API = 'https://tasks.googleapis.com/tasks/v1';
const MAX_TASK_NOTES_LEN = 7500; // Google Tasks notes limit is 8192 chars

export interface TasksSyncPayload {
  statusTitle: string;
  statusNotes: string;
  statsTitle: string;
  statsNotes: string;
}

function truncateNotes(text: string, limit = MAX_TASK_NOTES_LEN): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 25) + '\n...(길이 제한으로 일부 생략됨)';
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

export function buildTasksPayload(
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): TasksSyncPayload {
  const active = activeRecords(records).sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
  const latest = getLatestByCategory(active);
  const dailyMap = computeDailySummaries(active);
  const daysOld = babyDaysOld(profile.birthDate, now);

  const todayStr = format(now, 'yyyy-MM-dd');
  const yesterdayStr = format(subDays(now, 1), 'yyyy-MM-dd');

  const fmtWhen = (rec?: BabyRecord, extra?: string) => {
    if (!rec) return '기록 없음';
    const when = `${format(parseISO(rec.startTime), 'M/d(EEE) a h:mm', { locale: ko })}${
      rec.endTime ? `~${format(parseISO(rec.endTime), 'a h:mm', { locale: ko })}` : ''
    } (${formatElapsedKorean(rec.startTime, now)})`;
    const detail = extra || describeRecordShort(rec);
    return `${when} — ${detail}${rec.memo ? ` [${rec.memo}]` : ''}`;
  };

  const todaySummary = formatCompactDaySummaryLine(todayStr, dailyMap.get(todayStr));
  const yesterdaySummary = formatCompactDaySummaryLine(yesterdayStr, dailyMap.get(yesterdayStr));

  const todayTimeline = formatCompactDayTimelineLines(active, todayStr, profile.customSlotLabel);
  const yesterdayTimeline = formatCompactDayTimelineLines(
    active,
    yesterdayStr,
    profile.customSlotLabel
  );

  const activeSchedules = schedules.filter((s) => !s.deletedAt && s.enabled);

  const statusLines: string[] = [
    `[${profile.name} 지금현황] 업데이트: ${format(now, 'yyyy-MM-dd(EEE) a h:mm', {
      locale: ko,
    })}${daysOld ? ` · 생후 ${daysOld}일` : ''}`,
    '',
    '[항목별 마지막 기록]',
    `• 목욕: ${fmtWhen(latest.latestBath)}`,
    `• 전체수유: ${fmtWhen(
      latest.latestFeeding,
      latest.latestFeeding
        ? `${describeRecordShort(latest.latestFeeding)}${
            predictions.recommendedBreastSide
              ? ` (다음모유: ${predictions.recommendedBreastSide === 'left' ? '왼쪽' : '오른쪽'})`
              : ''
          }`
        : undefined
    )}`,
    `• 낮잠: ${fmtWhen(latest.latestNap)}`,
    `• 밤잠: ${fmtWhen(latest.latestNightSleep)}`,
    `• 기저귀: ${fmtWhen(
      latest.latestDiaper,
      latest.latestDiaper
        ? `${describeRecordShort(latest.latestDiaper)}${
            latest.latestDiaper.stoolColor ? ` ${stoolColorLabel(latest.latestDiaper.stoolColor)}` : ''
          }`
        : undefined
    )}`,
    `• 대변: ${fmtWhen(
      latest.latestPoop,
      latest.latestPoop
        ? `${describeRecordShort(latest.latestPoop)}${
            latest.latestPoop.stoolColor ? ` ${stoolColorLabel(latest.latestPoop.stoolColor)}` : ''
          }`
        : undefined
    )}`,
    `• 이유식: ${fmtWhen(latest.latestSolid)}`,
    `• 물: ${fmtWhen(latest.latestWater)}`,
    `• 체온: ${fmtWhen(latest.latestTemperature)}`,
    `• ${profile.customSlotLabel || '안약'}: ${fmtWhen(latest.latestCustomA)}`,
    `• 성장: ${fmtWhen(latest.latestGrowth, formatGrowthDetail(profile, latest.latestGrowth))}`,
    '',
    '[일별 누적 합계]',
    `• 오늘(${todayStr}): ${todaySummary}`,
    `• 어제(${yesterdayStr}): ${yesterdaySummary}`,
    `• 다음 예상: 수유 ${predictions.nextFeedDisplay ?? '-'} / 낮잠 ${predictions.nextNapDisplay ?? '-'}`,
  ];

  if (activeSchedules.length > 0) {
    statusLines.push(
      `• 루틴: ${activeSchedules
        .map((s) => `${s.title}${s.timeOfDay ? `(${s.timeOfDay})` : ''}`)
        .join(', ')}`
    );
  }

  statusLines.push('', `[오늘(${todayStr}) 타임라인]`);
  if (todayTimeline.length === 0) statusLines.push('• 기록 없음');
  else todayTimeline.forEach((l) => statusLines.push(`• ${l}`));

  statusLines.push('', `[어제(${yesterdayStr}) 타임라인]`);
  if (yesterdayTimeline.length === 0) statusLines.push('• 기록 없음');
  else yesterdayTimeline.forEach((l) => statusLines.push(`• ${l}`));

  // Task 2: 14-day daily summary + growth history
  const statsLines: string[] = [
    `[${profile.name} 최근 14일 일별 요약 & 성장 기록]`,
    '',
    '[최근 14일 일별 통계]',
  ];

  const anchorDate =
    active.length > 0 && now.getTime() - parseISO(active[0].startTime).getTime() > 30 * 86400_000
      ? parseISO(active[0].startTime)
      : now;

  for (let i = 0; i < 14; i++) {
    const dStr = format(subDays(anchorDate, i), 'yyyy-MM-dd');
    statsLines.push(`• ${formatCompactDaySummaryLine(dStr, dailyMap.get(dStr))}`);
  }

  const growthRecs = active.filter((r) => r.type === 'growth').slice(0, 15);
  statsLines.push('', '[최근 성장 측정 이력 (WHO 백분위)]');
  if (growthRecs.length === 0) {
    statsLines.push('• 성장 기록 없음');
  } else {
    for (const g of growthRecs) {
      const ageM = calculateAgeMonths(profile.birthDate, g.startTime);
      statsLines.push(
        `• ${g.startTime.slice(0, 10)}${ageM !== null ? ` (${ageM}개월)` : ''}: ${formatGrowthDetail(
          profile,
          g
        )}${g.memo ? ` [${g.memo}]` : ''}`
      );
    }
  }

  return {
    statusTitle: `[아기시간] ${profile.name} 지금현황 · 오늘·어제 요약`,
    statusNotes: truncateNotes(statusLines.join('\n')),
    statsTitle: `[아기시간] ${profile.name} 최근 14일 일별 요약 · 성장`,
    statsNotes: truncateNotes(statsLines.join('\n')),
  };
}

async function tasksFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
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
    if (
      res.status === 403 &&
      (body.includes('Tasks API has not been used') || body.includes('insufficient'))
    ) {
      throw new Error(
        'Google Cloud Console에서 "Google Tasks API"를 사용 설정하고, 범위(.../auth/tasks)를 추가한 뒤 재연결해 주세요.'
      );
    }
    throw new Error(`Google Tasks API 오류 (${res.status}): ${body.slice(0, 180)}`);
  }
  return res;
}

interface TaskListResource {
  id: string;
  title?: string;
}

export interface TaskResource {
  id: string;
  title?: string;
  notes?: string;
  status?: string;
  updated?: string;
}

export interface TasksCleanupTarget {
  listId: string;
  taskId: string;
}

export interface TasksSnapshot {
  tasksListId: string;
  existingTasks: TaskResource[];
  defaultTasks?: TaskResource[];
}

export interface TasksInboxIngestResult {
  newRecords: BabyRecord[];
  updatedRecords: BabyRecord[];
  clearedTimerIds: string[];
  cleanupTaskIds: string[];
  skippedTasks: string[];
}

export interface TasksSnapshotIngestResult {
  newRecords: BabyRecord[];
  updatedRecords: BabyRecord[];
  clearedTimerIds: string[];
  cleanupTargets: TasksCleanupTarget[];
  skippedTasks: string[];
}

export function recordContentKey(r: BabyRecord): string {
  return [
    r.type,
    r.startTime.slice(0, 16),
    r.endTime?.slice(0, 16) ?? '',
    r.durationMin ?? '',
    r.amountMl ?? '',
    r.amountUnit ?? '',
    r.diaperType ?? '',
    r.temperatureC ?? '',
    r.weightKg ?? '',
    r.heightCm ?? '',
    r.headCm ?? '',
    (r.foodItems ?? []).join(','),
    (r.memo ?? '').trim(),
  ].join('|');
}

function toLocalIsoMinute(d: Date): string {
  return format(d, "yyyy-MM-dd'T'HH:mm:00");
}

function parseClockTime(raw: string): { hour: number; minute: number } | null {
  const s = raw.trim();
  const ampmColon = s.match(/^(오전|오후)\s*(\d{1,2}):(\d{2})$/);
  if (ampmColon) {
    let h = parseInt(ampmColon[2], 10);
    const m = parseInt(ampmColon[3], 10);
    if (ampmColon[1] === '오후' && h < 12) h += 12;
    if (ampmColon[1] === '오전' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return { hour: h, minute: m };
    return null;
  }

  const ampmKo = s.match(/^(?:(오전|오후)\s*)?(\d{1,2})시(?:\s*(\d{1,2})분?)?$/);
  if (ampmKo) {
    let h = parseInt(ampmKo[2], 10);
    const m = ampmKo[3] ? parseInt(ampmKo[3], 10) : 0;
    if (ampmKo[1] === '오후' && h < 12) h += 12;
    if (ampmKo[1] === '오전' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return { hour: h, minute: m };
    return null;
  }

  const colon = s.match(/^(\d{1,2}):(\d{2})$/);
  if (colon) {
    const h = parseInt(colon[1], 10);
    const m = parseInt(colon[2], 10);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return { hour: h, minute: m };
  }
  return null;
}

function makeDateAt(base: Date, hour: number, minute: number, year?: number, month?: number, day?: number): Date {
  return new Date(
    year ?? base.getFullYear(),
    month !== undefined ? month - 1 : base.getMonth(),
    day ?? base.getDate(),
    hour,
    minute,
    0,
    0
  );
}

function parseInboxTimeRange(
  raw: string,
  baseNow: Date
): { startTime: string; endTime?: string } | null {
  const s = raw.trim().replace(/T/g, ' ');
  if (!s) return null;

  // Full range with two explicit dates: YYYY-MM-DD HH:mm ~ YYYY-MM-DD HH:mm
  const fullRange = s.match(
    /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\s+(\d{1,2}):(\d{2})\s*[~-]\s*(\d{4})[-./](\d{1,2})[-./](\d{1,2})\s+(\d{1,2}):(\d{2})$/
  );
  if (fullRange) {
    const start = makeDateAt(
      baseNow,
      parseInt(fullRange[4], 10),
      parseInt(fullRange[5], 10),
      parseInt(fullRange[1], 10),
      parseInt(fullRange[2], 10),
      parseInt(fullRange[3], 10)
    );
    const end = makeDateAt(
      baseNow,
      parseInt(fullRange[9], 10),
      parseInt(fullRange[10], 10),
      parseInt(fullRange[6], 10),
      parseInt(fullRange[7], 10),
      parseInt(fullRange[8], 10)
    );
    return { startTime: toLocalIsoMinute(start), endTime: toLocalIsoMinute(end) };
  }

  // Date + time range: YYYY-MM-DD HH:mm~HH:mm (roll end +1 day if end < start)
  const dateRange = s.match(
    /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\s+(\d{1,2}):(\d{2})\s*[~-]\s*(\d{1,2}):(\d{2})$/
  );
  if (dateRange) {
    const y = parseInt(dateRange[1], 10);
    const mo = parseInt(dateRange[2], 10);
    const d = parseInt(dateRange[3], 10);
    const sh = parseInt(dateRange[4], 10);
    const sm = parseInt(dateRange[5], 10);
    const eh = parseInt(dateRange[6], 10);
    const em = parseInt(dateRange[7], 10);
    const start = makeDateAt(baseNow, sh, sm, y, mo, d);
    let end = makeDateAt(baseNow, eh, em, y, mo, d);
    if (eh * 60 + em < sh * 60 + sm) {
      end = addDays(end, 1);
    }
    return { startTime: toLocalIsoMinute(start), endTime: toLocalIsoMinute(end) };
  }

  // Single YYYY-MM-DD + clock time (24h or 오전/오후/시분)
  const fullSingle = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\s+(.+)$/);
  if (fullSingle) {
    const clk = parseClockTime(fullSingle[4]);
    if (clk) {
      const start = makeDateAt(
        baseNow,
        clk.hour,
        clk.minute,
        parseInt(fullSingle[1], 10),
        parseInt(fullSingle[2], 10),
        parseInt(fullSingle[3], 10)
      );
      return { startTime: toLocalIsoMinute(start) };
    }
  }

  // Month/Day + optional range or clock time: M/D HH:mm(~HH:mm) or M월 D일 HH:mm
  const mdMatch = s.match(/^(\d{1,2})\s*(?:\/|\.|월)\s*(\d{1,2})일?\s+(.+)$/);
  if (mdMatch) {
    const mo = parseInt(mdMatch[1], 10);
    const d = parseInt(mdMatch[2], 10);
    const rest = mdMatch[3].trim();
    const mdRange = rest.match(/^(.+?)\s*[~-]\s*(.+)$/);
    if (mdRange) {
      const c1 = parseClockTime(mdRange[1]);
      const c2 = parseClockTime(mdRange[2]);
      if (c1 && c2) {
        const start = makeDateAt(baseNow, c1.hour, c1.minute, baseNow.getFullYear(), mo, d);
        let end = makeDateAt(baseNow, c2.hour, c2.minute, baseNow.getFullYear(), mo, d);
        if (c2.hour * 60 + c2.minute < c1.hour * 60 + c1.minute) {
          end = addDays(end, 1);
        }
        return { startTime: toLocalIsoMinute(start), endTime: toLocalIsoMinute(end) };
      }
    }
    const clk = parseClockTime(rest);
    if (clk) {
      const start = makeDateAt(baseNow, clk.hour, clk.minute, baseNow.getFullYear(), mo, d);
      return { startTime: toLocalIsoMinute(start) };
    }
  }

  // Optional 어제/오늘 prefix
  let dayBase = baseNow;
  let clockPart = s;
  if (s.startsWith('어제 ')) {
    dayBase = subDays(baseNow, 1);
    clockPart = s.slice(3).trim();
  } else if (s.startsWith('오늘 ')) {
    clockPart = s.slice(3).trim();
  }

  // Time-only range: HH:mm~HH:mm
  const timeRange = clockPart.match(/^(.+?)\s*[~-]\s*(.+)$/);
  if (timeRange) {
    const c1 = parseClockTime(timeRange[1]);
    const c2 = parseClockTime(timeRange[2]);
    if (c1 && c2) {
      const start = makeDateAt(dayBase, c1.hour, c1.minute);
      let end = makeDateAt(dayBase, c2.hour, c2.minute);
      if (c2.hour * 60 + c2.minute < c1.hour * 60 + c1.minute) {
        end = addDays(end, 1);
      }
      return { startTime: toLocalIsoMinute(start), endTime: toLocalIsoMinute(end) };
    }
  }

  const singleClk = parseClockTime(clockPart);
  if (singleClk) {
    return { startTime: toLocalIsoMinute(makeDateAt(dayBase, singleClk.hour, singleClk.minute)) };
  }

  return null;
}

function detectRecordType(
  categoryRaw: string,
  detailRaw: string,
  profile: BabyProfile,
  startHour: number
): { type: RecordType; customLabel?: string } {
  const cat = categoryRaw.trim();
  const combined = `${cat} ${detailRaw}`.trim();
  const customLabel = profile.customSlotLabel?.trim();

  if (customLabel && (cat.includes(customLabel) || combined.includes(customLabel))) {
    return { type: 'custom_a', customLabel };
  }

  const matchTarget = cat || combined;
  if (/유축\s*수유|젖병\s*모유|모유\s*젖병/.test(matchTarget)) return { type: 'pumped_feeding' };
  if (/유축/.test(matchTarget)) return { type: 'pumping' };
  if (/분유/.test(matchTarget)) return { type: 'formula' };
  if (/모유|직수/.test(matchTarget)) return { type: 'breast' };
  if (/이유식|미음|죽|간식|식사/.test(matchTarget)) {
    if (/이유식|미음|죽|간식/.test(combined)) return { type: 'solid' };
    if (/분유/.test(combined)) return { type: 'formula' };
    if (/모유|직수/.test(combined)) return { type: 'breast' };
    if (/물|보리차|음수/.test(combined)) return { type: 'water' };
    return { type: 'solid' };
  }
  if (/^(물|음수|보리차)$/.test(cat) || /물|음수|보리차/.test(matchTarget)) {
    return { type: 'water' };
  }
  if (/밤잠|야간\s*수면|취침/.test(matchTarget)) return { type: 'night_sleep' };
  if (/낮잠/.test(matchTarget)) return { type: 'nap' };
  if (/수면|잠/.test(matchTarget)) {
    return { type: startHour >= 19 || startHour < 6 ? 'night_sleep' : 'nap' };
  }
  if (/기상|일어남|일어났|잠\s*깸|잠\s*깼|^깸$|^깼/.test(matchTarget)) {
    return { type: startHour >= 4 && startHour < 11 ? 'night_sleep' : 'nap' };
  }
  if (/기저귀|소변|대변|배변|쉬야|응가/.test(matchTarget)) return { type: 'diaper' };
  if (/위생/.test(cat)) {
    if (/목욕|샤워|씻기/.test(detailRaw)) return { type: 'bath' };
    if (/소변|대변|배변|기저귀|쉬|응가/.test(detailRaw)) return { type: 'diaper' };
  }
  if (/목욕|샤워|씻기/.test(matchTarget)) return { type: 'bath' };
  if (/터미타임|배밀이/.test(matchTarget)) return { type: 'tummy_time' };
  if (/놀이|산책|외출/.test(matchTarget)) return { type: 'play' };
  if (/체온|발열/.test(matchTarget)) return { type: 'temperature' };
  if (/투약|해열제|비타민|유산균|약/.test(matchTarget)) return { type: 'medication' };
  if (/성장|몸무게|체중|키|신장|머리둘레/.test(matchTarget)) return { type: 'growth' };

  return { type: 'other', customLabel: cat || undefined };
}

function mapStoolColorHex(text: string): string | undefined {
  const hexByKeyword: [RegExp, string][] = [
    [/황금/, STOOL_COLORS[0].hex],
    [/연노랑|노랑|노란/, STOOL_COLORS[1].hex],
    [/갈색/, STOOL_COLORS[2].hex],
    [/녹변|초록/, STOOL_COLORS[3].hex],
    [/흑변|검은|진녹/, STOOL_COLORS[4].hex],
    [/붉은|빨간|혈변/, STOOL_COLORS[5].hex],
  ];
  for (const [re, hex] of hexByKeyword) {
    if (re.test(text)) return hex;
  }
  return undefined;
}

function parseDurationFromText(text: string): { durationMin?: number; stripped: string } {
  let working = text;
  const hm = working.match(/(\d+(?:\.\d+)?)\s*시간(?:\s*(\d+)\s*분)?/);
  if (hm) {
    const mins = Math.round(parseFloat(hm[1]) * 60) + (hm[2] ? parseInt(hm[2], 10) : 0);
    working = working.replace(hm[0], ' ');
    return { durationMin: mins, stripped: working };
  }
  const mOnly = working.match(/(\d+)\s*분/);
  if (mOnly) {
    const mins = parseInt(mOnly[1], 10);
    working = working.replace(mOnly[0], ' ');
    return { durationMin: mins, stripped: working };
  }
  return { stripped: working };
}

export function parseTaskInboxItem(
  task: TaskResource,
  profile: BabyProfile,
  caregiverAuthor: string,
  now: Date = new Date()
): BabyRecord | null {
  if (task.status === 'completed') return null;
  const rawTitle = (task.title ?? '').trim();
  const prefixMatch = rawTitle.match(/^\[(기록|입력)\]\s*(.+)$/);
  if (!prefixMatch) return null;

  const body = prefixMatch[2].trim();
  if (!body) return null;

  let baseNow = now;
  if (task.updated) {
    const parsedUpdated = new Date(task.updated);
    if (!Number.isNaN(parsedUpdated.getTime())) {
      baseNow = parsedUpdated;
    }
  }

  const pipeParts = body
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  let parsedTime: { startTime: string; endTime?: string } | null = null;
  let categoryRaw = '';
  let detailRaw = '';

  if (pipeParts.length >= 3) {
    parsedTime = parseInboxTimeRange(pipeParts[0], baseNow);
    if (parsedTime) {
      categoryRaw = pipeParts[1];
      detailRaw = pipeParts.slice(2).join(' | ');
    } else {
      categoryRaw = pipeParts[0];
      detailRaw = pipeParts.slice(1).join(' | ');
    }
  } else if (pipeParts.length === 2) {
    parsedTime = parseInboxTimeRange(pipeParts[0], baseNow);
    if (parsedTime) {
      const tokens = pipeParts[1].split(/\s+/);
      categoryRaw = tokens[0] ?? '';
      detailRaw = tokens.slice(1).join(' ');
    } else {
      categoryRaw = pipeParts[0];
      detailRaw = pipeParts[1];
    }
  } else {
    // Space-separated fallback (optional leading YYYY-MM-DD HH:mm / HH:mm)
    const leadDateTime = body.match(/^(\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:\d{2}(?:\s*[~-]\s*(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+)?\d{1,2}:\d{2})?)\s+(.+)$/);
    const leadTime = leadDateTime
      ? null
      : body.match(/^(\d{1,2}:\d{2}(?:\s*[~-]\s*\d{1,2}:\d{2})?)\s+(.+)$/);
    if (leadDateTime) {
      parsedTime = parseInboxTimeRange(leadDateTime[1], baseNow);
      const tokens = leadDateTime[2].trim().split(/\s+/);
      categoryRaw = tokens[0] ?? '';
      detailRaw = tokens.slice(1).join(' ');
    } else if (leadTime) {
      parsedTime = parseInboxTimeRange(leadTime[1], baseNow);
      const tokens = leadTime[2].trim().split(/\s+/);
      categoryRaw = tokens[0] ?? '';
      detailRaw = tokens.slice(1).join(' ');
    } else {
      const tokens = body.split(/\s+/);
      categoryRaw = tokens[0] ?? '';
      detailRaw = tokens.slice(1).join(' ');
    }
  }

  if (!categoryRaw && !detailRaw) return null;

  const startTime = parsedTime?.startTime ?? toLocalIsoMinute(baseNow);
  const endTime = parsedTime?.endTime;
  const startHour = parseInt(startTime.slice(11, 13), 10) || 0;

  const { type, customLabel } = detectRecordType(categoryRaw, detailRaw, profile, startHour);
  if (type === 'other' && !customLabel) return null;

  // Deterministic timestamp across devices so concurrent ingestion converges identically
  const deterministicUpdated =
    task.updated && !Number.isNaN(new Date(task.updated).getTime())
      ? new Date(task.updated).toISOString()
      : new Date(startTime).toISOString();

  const record: BabyRecord = {
    id: `gtask_${task.id}`,
    type,
    startTime,
    endTime,
    customLabel: type === 'other' || type === 'custom_a' ? customLabel : undefined,
    createdAt: deterministicUpdated,
    updatedAt: deterministicUpdated,
    createdBy: caregiverAuthor,
    importHash: `gtask:${task.id}`,
  };

  let leftover = detailRaw.trim();

  // Compute duration from explicit range first
  if (endTime) {
    const diffMin = Math.round(
      (new Date(endTime).getTime() - new Date(startTime).getTime()) / 60000
    );
    if (diffMin >= 0) record.durationMin = diffMin;
  }

  // Extract category-specific metrics
  if (type === 'breast') {
    const leftM = leftover.match(/(?:왼쪽|좌)\s*(\d+)\s*분?/);
    const rightM = leftover.match(/(?:오른쪽|우)\s*(\d+)\s*분?/);
    if (leftM) {
      record.leftMin = parseInt(leftM[1], 10);
      leftover = leftover.replace(leftM[0], ' ');
    }
    if (rightM) {
      record.rightMin = parseInt(rightM[1], 10);
      leftover = leftover.replace(rightM[0], ' ');
    }
    if (/좌\s*[->→]\s*우/.test(leftover)) record.breastSide = 'left_then_right';
    else if (/우\s*[->→]\s*좌/.test(leftover)) record.breastSide = 'right_then_left';
    else if (record.leftMin && record.rightMin) record.breastSide = 'both';
    else if (record.leftMin || /왼쪽|좌/.test(leftover)) record.breastSide = 'left';
    else if (record.rightMin || /오른쪽|우/.test(leftover)) record.breastSide = 'right';

    const durParsed = parseDurationFromText(leftover);
    leftover = durParsed.stripped;
    if (record.durationMin === undefined) {
      if (record.leftMin || record.rightMin) {
        record.durationMin = (record.leftMin ?? 0) + (record.rightMin ?? 0);
      } else if (durParsed.durationMin !== undefined) {
        record.durationMin = durParsed.durationMin;
      }
    }
  } else if (type === 'pumping') {
    const lVol = leftover.match(/(?:왼쪽|좌)\s*(\d+(?:\.\d+)?)\s*(?:ml|cc)?/i);
    const rVol = leftover.match(/(?:오른쪽|우)\s*(\d+(?:\.\d+)?)\s*(?:ml|cc)?/i);
    if (lVol) {
      record.leftAmountMl = parseFloat(lVol[1]);
      leftover = leftover.replace(lVol[0], ' ');
    }
    if (rVol) {
      record.rightAmountMl = parseFloat(rVol[1]);
      leftover = leftover.replace(rVol[0], ' ');
    }
    const totVol = leftover.match(/(\d+(?:\.\d+)?)\s*(ml|cc)/i);
    if (totVol) {
      record.amountMl = parseFloat(totVol[1]);
      record.amountUnit = 'ml';
      leftover = leftover.replace(totVol[0], ' ');
    } else if (record.leftAmountMl !== undefined || record.rightAmountMl !== undefined) {
      record.amountMl = (record.leftAmountMl ?? 0) + (record.rightAmountMl ?? 0);
      record.amountUnit = 'ml';
    }
    const durParsed = parseDurationFromText(leftover);
    leftover = durParsed.stripped;
    if (record.durationMin === undefined && durParsed.durationMin !== undefined) {
      record.durationMin = durParsed.durationMin;
    }
  } else if (type === 'formula' || type === 'pumped_feeding' || type === 'water') {
    const volMatch = leftover.match(/(\d+(?:\.\d+)?)\s*(ml|cc)\b/i);
    if (volMatch) {
      record.amountMl = parseFloat(volMatch[1]);
      record.amountUnit = 'ml';
      leftover = leftover.replace(volMatch[0], ' ');
    } else {
      const bareNum = leftover.match(/^(\d+(?:\.\d+)?)(?:\s|$)/);
      if (bareNum) {
        record.amountMl = parseFloat(bareNum[1]);
        record.amountUnit = 'ml';
        leftover = leftover.replace(bareNum[0], ' ');
      }
    }
  } else if (type === 'solid') {
    const amtMatch = leftover.match(/(\d+(?:\.\d+)?)\s*(g|ml|cc)\b/i);
    if (amtMatch) {
      record.amountMl = parseFloat(amtMatch[1]);
      record.amountUnit = amtMatch[2].toLowerCase() === 'g' ? 'g' : 'ml';
      leftover = leftover.replace(amtMatch[0], ' ');
    }
    // Extract explicit bracket/paren memo first if present, treat remaining food phrases as foodItems
    const extraMemoParts: string[] = [];
    const bracketRe = /\[([^\]]+)\]/g;
    leftover = leftover.replace(bracketRe, (_, inner: string) => {
      if (inner.trim()) extraMemoParts.push(inner.trim());
      return ' ';
    });
    const foods = leftover
      .split(/[,/+]/)
      .map((s) => s.trim())
      .filter((s) => s && !/^\d+(?:\.\d+)?$/.test(s));
    if (foods.length > 0) {
      record.foodItems = foods;
    }
    leftover = extraMemoParts.join(' / ');
  } else if (type === 'diaper') {
    const diaperText = `${categoryRaw} ${leftover}`;
    const hasPee = /소변|쉬야|쉬\b|오줌/.test(diaperText);
    const hasPoop = /대변|응가|똥|황금변|연노랑|갈색변|녹변|흑변|혈변/.test(diaperText);
    if ((hasPee && hasPoop) || /소변\s*\+\s*대변|대소변|둘\s*다/.test(diaperText)) {
      record.diaperType = 'both';
    } else if (hasPoop) {
      record.diaperType = 'poop';
    } else {
      record.diaperType = 'pee';
    }
    const colorHex = mapStoolColorHex(diaperText);
    if (colorHex) {
      record.stoolColor = colorHex;
      if (record.diaperType === 'pee') record.diaperType = 'poop';
    }
    leftover = leftover
      .replace(/소변\s*\+\s*대변|대소변|둘\s*다|소변|대변|기저귀|쉬야|응가/g, ' ')
      .replace(/황금변|연노랑변?|갈색변?|녹변|흑변|혈변/g, ' ')
      .replace(/[+·/]+/g, ' ');
  } else if (type === 'temperature') {
    const tempMatch = leftover.match(/(3[4-9]|4[0-2])(?:\.(\d+))?\s*(?:도|°C|℃|C)?/i);
    if (tempMatch) {
      const val = parseFloat(tempMatch[2] ? `${tempMatch[1]}.${tempMatch[2]}` : tempMatch[1]);
      if (val >= 34 && val <= 42.5) {
        record.temperatureC = val;
        leftover = leftover.replace(tempMatch[0], ' ');
      }
    }
  } else if (type === 'growth') {
    const wMatch = leftover.match(/(?:몸무게|체중)?\s*(\d+(?:\.\d+)?)\s*kg/i);
    if (wMatch) {
      record.weightKg = parseFloat(wMatch[1]);
      leftover = leftover.replace(wMatch[0], ' ');
    }
    const headMatch = leftover.match(/(?:머리둘레|머리|두위)\s*(\d+(?:\.\d+)?)\s*cm/i);
    if (headMatch) {
      record.headCm = parseFloat(headMatch[1]);
      leftover = leftover.replace(headMatch[0], ' ');
    }
    const hMatch = leftover.match(/(?:키|신장)?\s*(\d+(?:\.\d+)?)\s*cm/i);
    if (hMatch) {
      record.heightCm = parseFloat(hMatch[1]);
      leftover = leftover.replace(hMatch[0], ' ');
    }
  } else {
    // nap, night_sleep, bath, tummy_time, play, medication, custom_a, other
    const durParsed = parseDurationFromText(leftover);
    leftover = durParsed.stripped;
    if (record.durationMin === undefined && durParsed.durationMin !== undefined) {
      record.durationMin = durParsed.durationMin;
    }
  }

  const cleanedLeftover = leftover.replace(/\s+/g, ' ').trim();
  const noteText = (task.notes ?? '').trim();
  const memoParts = [cleanedLeftover, noteText].filter(Boolean);
  if (memoParts.length > 0) {
    record.memo = memoParts.join(' · ');
  }

  return record;
}

function ingestTaskCandidates(
  candidates: { listId: string; task: TaskResource }[],
  existingRecords: BabyRecord[],
  profile: BabyProfile,
  caregiverAuthor: string,
  now: Date = new Date(),
  caregiverId?: string,
  activeTimers?: LiveTimer[]
): TasksSnapshotIngestResult {
  // Gate 1: include tombstones (deletedAt) so previously deleted gtask records are never resurrected
  const existingIdSet = new Set<string>();
  const existingHashSet = new Set<string>();
  // Gate 2: active content signatures to avoid Gemini double-writes or duplicate manual entries
  const activeContentKeys = new Set<string>();
  const workingRecordsMap = new Map<string, BabyRecord>();

  for (const r of existingRecords) {
    existingIdSet.add(r.id);
    if (r.importHash) existingHashSet.add(r.importHash);
    if (!r.deletedAt) activeContentKeys.add(recordContentKey(r));
    workingRecordsMap.set(r.id, r);
  }

  const cleanupTargets: TasksCleanupTarget[] = [];
  const skippedTasks: string[] = [];

  interface ParsedTaskCandidate {
    order: number;
    listId: string;
    task: TaskResource;
    parsed: BabyRecord;
  }

  const parsedCandidates: ParsedTaskCandidate[] = [];

  candidates.forEach(({ listId, task }, order) => {
    if (task.status === 'completed') return;
    const title = (task.title ?? '').trim();
    if (!/^\[(기록|입력)\]/.test(title)) return;

    const gtaskId = `gtask_${task.id}`;
    const gtaskHash = `gtask:${task.id}`;

    if (existingIdSet.has(gtaskId) || existingHashSet.has(gtaskHash)) {
      cleanupTargets.push({ listId, taskId: task.id });
      return;
    }

    const parsed = parseTaskInboxItem(task, profile, caregiverAuthor, now);
    if (!parsed) {
      skippedTasks.push(title);
      return;
    }

    parsedCandidates.push({ order, listId, task, parsed });
  });

  parsedCandidates.sort((a, b) => {
    const cmp = a.parsed.startTime.localeCompare(b.parsed.startTime);
    if (cmp !== 0) return cmp;
    const upCmp = (a.task.updated ?? '').localeCompare(b.task.updated ?? '');
    if (upCmp !== 0) return upCmp;
    return a.order - b.order;
  });

  const newRecords: BabyRecord[] = [];
  const updatedRecords: BabyRecord[] = [];
  const newIndexById = new Map<string, number>();
  const updatedIndexById = new Map<string, number>();
  const clearedTimerIds: string[] = [];
  let timersPool = [...(activeTimers ?? [])];

  for (const item of parsedCandidates) {
    const { listId, task, parsed } = item;
    if (
      existingIdSet.has(parsed.id) ||
      (parsed.importHash && existingHashSet.has(parsed.importHash))
    ) {
      cleanupTargets.push({ listId, taskId: task.id });
      continue;
    }

    const rawText = `${task.title ?? ''} ${task.notes ?? ''}`.trim();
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
      cleanupTargets.push({ listId, taskId: task.id });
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
      cleanupTargets.push({ listId, taskId: task.id });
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
      cleanupTargets.push({ listId, taskId: task.id });
      continue;
    }

    const rec = outcome.record;
    const contentKey = recordContentKey(rec);
    if (activeContentKeys.has(contentKey)) {
      cleanupTargets.push({ listId, taskId: task.id });
      continue;
    }

    existingIdSet.add(rec.id);
    if (rec.importHash) existingHashSet.add(rec.importHash);
    activeContentKeys.add(contentKey);
    workingRecordsMap.set(rec.id, rec);
    newIndexById.set(rec.id, newRecords.length);
    newRecords.push(rec);
    cleanupTargets.push({ listId, taskId: task.id });
  }

  return { newRecords, updatedRecords, clearedTimerIds, cleanupTargets, skippedTasks };
}

export function ingestTasksInboxRecords(
  existingTasks: TaskResource[],
  existingRecords: BabyRecord[],
  profile: BabyProfile,
  caregiverAuthor: string,
  now: Date = new Date(),
  caregiverId?: string,
  activeTimers?: LiveTimer[]
): TasksInboxIngestResult {
  const res = ingestTaskCandidates(
    existingTasks.map((task) => ({ listId: 'local', task })),
    existingRecords,
    profile,
    caregiverAuthor,
    now,
    caregiverId,
    activeTimers
  );
  return {
    newRecords: res.newRecords,
    updatedRecords: res.updatedRecords,
    clearedTimerIds: res.clearedTimerIds,
    cleanupTaskIds: res.cleanupTargets.map((t) => t.taskId),
    skippedTasks: res.skippedTasks,
  };
}

export function ingestTasksInboxFromSnapshot(
  snapshot: TasksSnapshot,
  existingRecords: BabyRecord[],
  profile: BabyProfile,
  caregiverAuthor: string,
  now: Date = new Date(),
  caregiverId?: string,
  activeTimers?: LiveTimer[]
): TasksSnapshotIngestResult {
  const candidates: { listId: string; task: TaskResource }[] = snapshot.existingTasks.map(
    (task) => ({ listId: snapshot.tasksListId, task })
  );
  if (
    snapshot.tasksListId !== '@default' &&
    snapshot.defaultTasks &&
    snapshot.defaultTasks.length > 0
  ) {
    for (const task of snapshot.defaultTasks) {
      candidates.push({ listId: '@default', task });
    }
  }
  return ingestTaskCandidates(
    candidates,
    existingRecords,
    profile,
    caregiverAuthor,
    now,
    caregiverId,
    activeTimers
  );
}

export async function findOrCreateTaskList(
  token: string,
  config: SyncConfig
): Promise<string> {
  if (config.tasksTarget === 'default') return '@default';
  const targetName = config.tasksListName || '아기시간';

  if (config.tasksListId && config.tasksListId !== '@default') {
    try {
      await tasksFetch(
        `${TASKS_API}/users/@me/lists/${encodeURIComponent(config.tasksListId)}`,
        token
      );
      return config.tasksListId;
    } catch {
      // Fall through to search/create
    }
  }

  const listRes = await tasksFetch(`${TASKS_API}/users/@me/lists?maxResults=100`, token);
  const listData = (await listRes.json()) as { items?: TaskListResource[] };
  const found = listData.items?.find((l) => l.title === targetName);
  if (found) return found.id;

  const createRes = await tasksFetch(`${TASKS_API}/users/@me/lists`, token, {
    method: 'POST',
    body: JSON.stringify({ title: targetName }),
  });
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function fetchTasksSnapshot(
  token: string,
  config: SyncConfig
): Promise<TasksSnapshot> {
  const fetchListTasks = async (listId: string, showCompleted: boolean) => {
    const res = await tasksFetch(
      `${TASKS_API}/lists/${encodeURIComponent(
        listId
      )}/tasks?showCompleted=${showCompleted}&showHidden=${showCompleted}&maxResults=100`,
      token
    );
    const data = (await res.json()) as { items?: TaskResource[] };
    return data.items ?? [];
  };

  // Fast path: cached dedicated tasksListId -> fetch dedicated & @default in parallel without pre-check GET
  if (config.tasksTarget !== 'default' && config.tasksListId && config.tasksListId !== '@default') {
    const cachedId = config.tasksListId;
    try {
      const [existingTasks, defaultTasks] = await Promise.all([
        fetchListTasks(cachedId, true),
        fetchListTasks('@default', false).catch(() => [] as TaskResource[]),
      ]);
      return {
        tasksListId: cachedId,
        existingTasks,
        defaultTasks,
      };
    } catch {
      // Cached list ID may have been deleted; fall through to re-resolve
    }
  }

  const tasksListId = await findOrCreateTaskList(token, {
    ...config,
    tasksListId: config.tasksTarget === 'default' ? '@default' : undefined,
  });

  if (tasksListId !== '@default') {
    const [existingTasks, defaultTasks] = await Promise.all([
      fetchListTasks(tasksListId, true),
      fetchListTasks('@default', false).catch(() => [] as TaskResource[]),
    ]);
    return {
      tasksListId,
      existingTasks,
      defaultTasks,
    };
  }

  return {
    tasksListId,
    existingTasks: await fetchListTasks(tasksListId, true),
  };
}

export async function deleteInboxTasks(
  token: string,
  targets: TasksCleanupTarget[]
): Promise<void> {
  if (targets.length === 0) return;
  await Promise.all(
    targets.map(async ({ listId, taskId }) => {
      const res = await fetch(
        `${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );
      if (!res.ok && res.status !== 404) {
        const body = await res.text().catch(() => '');
        throw new Error(`Google Tasks 삭제 오류 (${res.status}): ${body.slice(0, 180)}`);
      }
    })
  );
}

async function upsertFixedTask(
  token: string,
  listId: string,
  existingTasks: TaskResource[],
  matchKeyword: string,
  title: string,
  notes: string
): Promise<void> {
  const matches = existingTasks.filter(
    (t) => t.title === title || (t.title?.startsWith('[아기시간]') && t.title.includes(matchKeyword))
  );

  const primary = matches[0];
  const dupCleanup =
    matches.length > 1
      ? Promise.all(
          matches.slice(1).map((dup) =>
            tasksFetch(
              `${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(dup.id)}`,
              token,
              { method: 'DELETE' }
            ).catch(() => {})
          )
        )
      : Promise.resolve();

  const upsertOp = !primary
    ? tasksFetch(`${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks`, token, {
        method: 'POST',
        body: JSON.stringify({ title, notes, status: 'needsAction' }),
      })
    : primary.title !== title || (primary.notes ?? '') !== notes
      ? tasksFetch(
          `${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(primary.id)}`,
          token,
          {
            method: 'PATCH',
            body: JSON.stringify({ title, notes, status: 'needsAction' }),
          }
        )
      : Promise.resolve();

  await Promise.all([dupCleanup, upsertOp]);
}

export async function syncAgisiganTasks(
  token: string,
  config: SyncConfig,
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date(),
  prefetched?: TasksSnapshot
): Promise<{ tasksListId: string }> {
  const snapshot = prefetched ?? (await fetchTasksSnapshot(token, config));
  const listId = snapshot.tasksListId;
  const existing = snapshot.existingTasks;

  const payload = buildTasksPayload(profile, records, schedules, predictions, now);
  await Promise.all([
    upsertFixedTask(
      token,
      listId,
      existing,
      '지금현황',
      payload.statusTitle,
      payload.statusNotes
    ),
    upsertFixedTask(
      token,
      listId,
      existing,
      '최근 14일',
      payload.statsTitle,
      payload.statsNotes
    ),
  ]);

  return { tasksListId: listId };
}
