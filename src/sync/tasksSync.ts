import { format, parseISO, subDays } from 'date-fns';
import { ko } from 'date-fns/locale';
import { calculateAgeMonths, estimatePercentile } from '../data/growthStandards';
import {
  type BabyProfile,
  type BabyRecord,
  type ScheduleItem,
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

interface TaskResource {
  id: string;
  title?: string;
  notes?: string;
  status?: string;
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
  // Remove any accidental duplicates
  for (let i = 1; i < matches.length; i++) {
    await tasksFetch(
      `${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(matches[i].id)}`,
      token,
      { method: 'DELETE' }
    ).catch(() => {});
  }

  if (!primary) {
    await tasksFetch(`${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks`, token, {
      method: 'POST',
      body: JSON.stringify({ title, notes, status: 'needsAction' }),
    });
    return;
  }

  if (primary.title !== title || (primary.notes ?? '') !== notes) {
    await tasksFetch(
      `${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(primary.id)}`,
      token,
      {
        method: 'PATCH',
        body: JSON.stringify({ title, notes, status: 'needsAction' }),
      }
    );
  }
}

export async function syncAgisiganTasks(
  token: string,
  config: SyncConfig,
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): Promise<{ tasksListId: string }> {
  const listId = await findOrCreateTaskList(token, config);
  const tasksRes = await tasksFetch(
    `${TASKS_API}/lists/${encodeURIComponent(listId)}/tasks?showCompleted=true&showHidden=true&maxResults=100`,
    token
  );
  const tasksData = (await tasksRes.json()) as { items?: TaskResource[] };
  const existing = tasksData.items ?? [];

  const payload = buildTasksPayload(profile, records, schedules, predictions, now);
  await upsertFixedTask(
    token,
    listId,
    existing,
    '지금현황',
    payload.statusTitle,
    payload.statusNotes
  );
  await upsertFixedTask(
    token,
    listId,
    existing,
    '최근 14일',
    payload.statsTitle,
    payload.statsNotes
  );

  return { tasksListId: listId };
}
