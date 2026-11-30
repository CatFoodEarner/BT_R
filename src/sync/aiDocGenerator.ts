import { format, parseISO, subDays } from 'date-fns';
import { ko } from 'date-fns/locale';
import { calculateAgeMonths, estimatePercentile } from '../data/growthStandards';
import {
  type BabyProfile,
  type BabyRecord,
  RECORD_META,
  type ScheduleItem,
  stoolColorLabel,
} from '../types/baby';
import type { ParentingPrediction } from '../utils/predictions';
import {
  activeRecords,
  babyDaysOld,
  calcDurationMin,
  computeDailySummaries,
  dateKey,
  describeRecordShort,
  formatCompactDaySummaryLine,
  formatCompactDayTimelineLines,
  formatDaySleepSessions,
  formatDurationKorean,
  formatElapsedKorean,
  getLatestByCategory,
} from '../utils/stats';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtFullKorean(iso: string): string {
  const d = parseISO(iso);
  return format(d, 'yyyy년 M월 d일 (EEE) a h:mm', { locale: ko });
}

function fmtShortTime(iso: string): string {
  return format(parseISO(iso), 'a h:mm', { locale: ko });
}

/**
 * Generates clean structured HTML uploaded as a native Google Doc:
 * "[<아기이름>] 육아 현황 및 최근 기록 (AI용)"
 * Optimized so Gemini App (@Google Drive) answers questions like
 * "마지막으로 목욕한 게 언제지?" immediately and accurately.
 */
export function buildAiSummaryHtml(
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): string {
  const active = activeRecords(records).sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
  const latest = getLatestByCategory(active);
  const daysOld = babyDaysOld(profile.birthDate, now);
  const dailyMap = computeDailySummaries(active);

  const anchorDate =
    active.length > 0 && now.getTime() - parseISO(active[0].startTime).getTime() > 30 * 86400_000
      ? parseISO(active[0].startTime)
      : now;
  const todayKey = format(now, 'yyyy-MM-dd');
  const todayStats = dailyMap.get(todayKey);

  const latestRows: { label: string; rec?: BabyRecord; extra?: string }[] = [
    { label: '마지막 목욕', rec: latest.latestBath },
    {
      label: '마지막 전체 수유 (모유/분유/유축수유)',
      rec: latest.latestFeeding,
      extra: latest.latestFeeding ? describeRecordShort(latest.latestFeeding) : undefined,
    },
    {
      label: '마지막 모유 수유',
      rec: latest.latestBreast,
      extra: latest.latestBreast
        ? `${describeRecordShort(latest.latestBreast)}${
            predictions.recommendedBreastSide
              ? ` · 다음 추천 방향: ${predictions.recommendedBreastSide === 'left' ? '왼쪽' : '오른쪽'}`
              : ''
          }`
        : undefined,
    },
    {
      label: '마지막 분유 수유',
      rec: latest.latestFormula,
      extra: latest.latestFormula ? describeRecordShort(latest.latestFormula) : undefined,
    },
    {
      label: '마지막 유축수유',
      rec: latest.latestPumpedFeeding,
      extra: latest.latestPumpedFeeding ? describeRecordShort(latest.latestPumpedFeeding) : undefined,
    },
    {
      label: '마지막 유축',
      rec: latest.latestPumping,
      extra: latest.latestPumping ? describeRecordShort(latest.latestPumping) : undefined,
    },
    {
      label: '마지막 이유식',
      rec: latest.latestSolid,
      extra: latest.latestSolid ? describeRecordShort(latest.latestSolid) : undefined,
    },
    {
      label: '마지막 물',
      rec: latest.latestWater,
      extra: latest.latestWater ? describeRecordShort(latest.latestWater) : undefined,
    },
    {
      label: '마지막 낮잠',
      rec: latest.latestNap,
      extra: latest.latestNap ? describeRecordShort(latest.latestNap) : undefined,
    },
    {
      label: '마지막 밤잠',
      rec: latest.latestNightSleep,
      extra: latest.latestNightSleep ? describeRecordShort(latest.latestNightSleep) : undefined,
    },
    {
      label: '마지막 기저귀 (전체)',
      rec: latest.latestDiaper,
      extra: latest.latestDiaper
        ? `${describeRecordShort(latest.latestDiaper)}${
            latest.latestDiaper.stoolColor
              ? ` · 배변색: ${stoolColorLabel(latest.latestDiaper.stoolColor)}`
              : ''
          }`
        : undefined,
    },
    {
      label: '마지막 대변 (응가)',
      rec: latest.latestPoop,
      extra: latest.latestPoop
        ? `${describeRecordShort(latest.latestPoop)}${
            latest.latestPoop.stoolColor
              ? ` · 배변색: ${stoolColorLabel(latest.latestPoop.stoolColor)}`
              : ''
          }`
        : undefined,
    },
    {
      label: '마지막 체온/열 측정',
      rec: latest.latestTemperature,
      extra: latest.latestTemperature ? describeRecordShort(latest.latestTemperature) : undefined,
    },
    { label: '마지막 터미타임', rec: latest.latestTummyTime },
    {
      label: '마지막 놀이',
      rec: latest.latestPlay,
      extra: latest.latestPlay ? describeRecordShort(latest.latestPlay) : undefined,
    },
    {
      label: `마지막 ${profile.customSlotLabel || '안약/루틴'}`,
      rec: latest.latestCustomA,
      extra: latest.latestCustomA ? describeRecordShort(latest.latestCustomA) : undefined,
    },
    {
      label: '마지막 투약',
      rec: latest.latestMedication,
      extra: latest.latestMedication ? describeRecordShort(latest.latestMedication) : undefined,
    },
    {
      label: '마지막 성장 기록',
      rec: latest.latestGrowth,
      extra: latest.latestGrowth
        ? (() => {
            const g = latest.latestGrowth;
            const ageM = calculateAgeMonths(profile.birthDate, g.startTime);
            const gender = profile.gender ?? 'boy';
            const parts: string[] = [];
            if (g.weightKg) {
              const p = ageM !== null ? estimatePercentile('weight', gender, ageM, g.weightKg)?.percentile : undefined;
              parts.push(`몸무게 ${g.weightKg}kg${p ? `(WHO ${p}백분위)` : ''}`);
            }
            if (g.heightCm) {
              const p = ageM !== null ? estimatePercentile('height', gender, ageM, g.heightCm)?.percentile : undefined;
              parts.push(`키 ${g.heightCm}cm${p ? `(WHO ${p}백분위)` : ''}`);
            }
            if (g.headCm) {
              const p = ageM !== null ? estimatePercentile('head', gender, ageM, g.headCm)?.percentile : undefined;
              parts.push(`머리둘레 ${g.headCm}cm${p ? `(WHO ${p}백분위)` : ''}`);
            }
            return parts.join(' / ') || describeRecordShort(g);
          })()
        : undefined,
    },
    {
      label: '마지막 기타 기록',
      rec: latest.latestOther,
      extra: latest.latestOther ? describeRecordShort(latest.latestOther) : undefined,
    },
  ];

  const latestTableRows = latestRows
    .map((row) => {
      if (!row.rec) {
        return `<tr><td><b>${escapeHtml(row.label)}</b></td><td>기록 없음</td><td>-</td><td>-</td></tr>`;
      }
      const elapsed = formatElapsedKorean(row.rec.startTime, now);
      const detail = row.extra || describeRecordShort(row.rec);
      const memo = row.rec.memo ? ` (메모: ${row.rec.memo})` : '';
      return `<tr><td><b>${escapeHtml(row.label)}</b></td><td>${escapeHtml(
        fmtFullKorean(row.rec.startTime)
      )}</td><td>${escapeHtml(elapsed)}</td><td>${escapeHtml(detail + memo)}</td></tr>`;
    })
    .join('\n');

  // Recent 14 days summary
  const recent14Dates: string[] = [];
  for (let i = 0; i < 14; i++) {
    recent14Dates.push(format(subDays(anchorDate, i), 'yyyy-MM-dd'));
  }

  const dailySummaryRows = recent14Dates
    .map((d) => {
      const s = dailyMap.get(d);
      if (!s) {
        return `<tr><td>${d}</td><td>0 ml</td><td>0회</td><td>0분</td><td>0 / 0</td><td>0회</td><td>0회</td></tr>`;
      }
      const solidText =
        s.solidCount > 0
          ? `${s.solidCount}회 (${[s.solidMl ? `${s.solidMl}ml` : '', s.solidG ? `${s.solidG}g` : '']
              .filter(Boolean)
              .join(' + ')})`
          : '0회';
      return `<tr><td>${d}</td><td>${s.bottleTotalMl} ml (분유 ${s.formulaMl} / 유축 ${s.pumpedFeedingMl})</td><td>${s.breastCount}회 (${s.breastMin}분)</td><td>${formatDurationKorean(
        s.totalSleepMin
      )} (낮 ${formatDurationKorean(s.napMin)} / 밤 ${formatDurationKorean(s.nightSleepMin)})</td><td>소변 ${s.peeCount} / 대변 ${s.poopCount}</td><td>${solidText}</td><td>${s.bathCount}회</td></tr>`;
    })
    .join('\n');

  // Active schedules
  const activeSchedules = schedules.filter((s) => !s.deletedAt && s.enabled);
  const scheduleBullets =
    activeSchedules.length > 0
      ? activeSchedules
          .map((s) => {
            const parts = [s.title];
            if (s.timeOfDay) parts.push(`예정 시각: ${s.timeOfDay}`);
            if (s.intervalHours) parts.push(`주기: ${s.intervalHours}시간마다`);
            if (s.lastCompletedAt) parts.push(`최근 완료: ${fmtFullKorean(s.lastCompletedAt)}`);
            if (s.notes) parts.push(`메모: ${s.notes}`);
            return `<li>${escapeHtml(parts.join(' | '))}</li>`;
          })
          .join('\n')
      : '<li>등록된 반복 육아 일정이 없습니다.</li>';

  // Recent 14 days detailed timeline grouped by day
  const minTimelineDate = recent14Dates[recent14Dates.length - 1];
  const recentRecords = active.filter((r) => dateKey(r.startTime) >= minTimelineDate);
  const byDay = new Map<string, BabyRecord[]>();
  for (const r of recentRecords) {
    const dk = dateKey(r.startTime);
    const list = byDay.get(dk) ?? [];
    list.push(r);
    byDay.set(dk, list);
  }

  const timelineSections = Array.from(byDay.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, list]) => {
      const items = [...list]
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
        .map((r) => {
          const timeRange = r.endTime
            ? `${fmtShortTime(r.startTime)} ~ ${fmtShortTime(r.endTime)}`
            : fmtShortTime(r.startTime);
          const meta = RECORD_META[r.type];
          const desc = describeRecordShort(r);
          const extra: string[] = [];
          if (r.stoolColor) extra.push(`배변색: ${stoolColorLabel(r.stoolColor)}`);
          if (r.memo) extra.push(`메모: ${r.memo}`);
          if (r.createdBy && r.createdBy !== 'babytime_import') {
            extra.push(`기록자: ${r.createdBy}`);
          }
          const suffix = extra.length ? ` (${extra.join(', ')})` : '';
          return `<li>[${escapeHtml(timeRange)}] <b>${escapeHtml(meta.label)}</b>: ${escapeHtml(
            desc + suffix
          )}</li>`;
        })
        .join('\n');
      return `<h3>${escapeHtml(format(parseISO(`${day}T00:00:00`), 'yyyy-MM-dd (EEE)', { locale: ko }))}</h3><ul>${items}</ul>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8"><title>${escapeHtml(profile.name)} 육아 현황 및 최근 기록</title></head>
<body>
<h1>[${escapeHtml(profile.name)}] 육아 현황 및 최근 기록 (아기시간 AI 요약)</h1>
<p>
  <b>아기 이름:</b> ${escapeHtml(profile.name)}
  ${profile.birthDate ? ` · <b>생년월일:</b> ${escapeHtml(profile.birthDate)}` : ''}
  ${daysOld ? ` · <b>생후:</b> ${daysOld}일차` : ''}<br/>
  <b>문서 최종 업데이트:</b> ${escapeHtml(format(now, 'yyyy년 M월 d일 (EEE) a h:mm:ss', { locale: ko }))}<br/>
  <b>전체 누적 기록 수:</b> ${active.length.toLocaleString()}건
</p>

<h2>1. 항목별 마지막 기록 현황 (빠른 확인용)</h2>
<p>※ "마지막으로 목욕한 게 언제지?", "마지막 기저귀/수유가 언제지?" 같은 질문에 바로 답할 수 있도록 정리한 최신 기록입니다.</p>
<table border="1" cellpadding="6" cellspacing="0">
  <thead>
    <tr><th>항목</th><th>마지막 일시</th><th>경과 시간</th><th>상세 내용</th></tr>
  </thead>
  <tbody>
    ${latestTableRows}
  </tbody>
</table>

<h2>2. 오늘(${todayKey}) 누적 요약 및 예정 육아 일정</h2>
<ul>
  <li><b>오늘 젖병 수유량:</b> ${todayStats?.bottleTotalMl ?? 0} ml (분유 ${todayStats?.formulaMl ?? 0}ml + 유축수유 ${todayStats?.pumpedFeedingMl ?? 0}ml)</li>
  <li><b>오늘 물 섭취량:</b> ${todayStats?.waterMl ?? 0} ml (${todayStats?.waterCount ?? 0}회)</li>
  <li><b>오늘 모유 수유:</b> ${todayStats?.breastCount ?? 0}회 (총 ${todayStats?.breastMin ?? 0}분)</li>
  <li><b>오늘 수면:</b> 총 ${formatDurationKorean(todayStats?.totalSleepMin ?? 0) || '0분'} (낮잠 ${formatDurationKorean(todayStats?.napMin ?? 0) || '0분'}, 밤잠 ${formatDurationKorean(todayStats?.nightSleepMin ?? 0) || '0분'})</li>
  <li><b>오늘 기저귀:</b> 소변 ${todayStats?.peeCount ?? 0}회, 대변 ${todayStats?.poopCount ?? 0}회</li>
  <li><b>오늘 목욕:</b> ${todayStats?.bathCount ?? 0}회</li>
  <li><b>다음 수유 예상:</b> ${predictions.nextFeedDisplay ? `${escapeHtml(predictions.nextFeedDisplay)} (최근 7일 평균 간격 ${predictions.avgFeedIntervalMin}분)` : '데이터 부족'}</li>
  <li><b>다음 낮잠 예상:</b> ${predictions.nextNapDisplay ? `${escapeHtml(predictions.nextNapDisplay)} (최근 7일 평균 깨시 ${predictions.avgWakeWindowMin}분)` : '데이터 부족'}</li>
</ul>

<h3>등록된 육아 수행 일정 및 루틴</h3>
<ul>
  ${scheduleBullets}
</ul>

<h2>3. 최근 14일 일자별 요약</h2>
<table border="1" cellpadding="6" cellspacing="0">
  <thead>
    <tr><th>날짜</th><th>젖병 수유</th><th>모유</th><th>수면</th><th>기저귀</th><th>이유식</th><th>목욕</th></tr>
  </thead>
  <tbody>
    ${dailySummaryRows}
  </tbody>
</table>

<h2>4. 최근 14일 상세 타임라인</h2>
${timelineSections || '<p>최근 14일 내 기록이 없습니다.</p>'}
</body>
</html>`;
}

/**
 * Ultra-lightweight (<2KB) Google Doc "[이름] 아기시간 지금현황" so Gemini App
 * answers quick status questions in 1-2 seconds without reading 14-day history.
 */
export function buildAiQuickSnapshotHtml(
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): string {
  const active = activeRecords(records).sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
  const latest = getLatestByCategory(active);
  const daysOld = babyDaysOld(profile.birthDate, now);
  const dailyMap = computeDailySummaries(active);
  const todayKey = format(now, 'yyyy-MM-dd');
  const yesterdayKey = format(subDays(now, 1), 'yyyy-MM-dd');

  const fmtLine = (label: string, rec?: BabyRecord, extra?: string) => {
    if (!rec) return `<li><b>${escapeHtml(label)}:</b> 기록 없음</li>`;
    const when = rec.endTime
      ? `${fmtFullKorean(rec.startTime)} ~ ${fmtShortTime(rec.endTime)}`
      : fmtFullKorean(rec.startTime);
    const elapsed = formatElapsedKorean(rec.startTime, now);
    const detail = extra || describeRecordShort(rec);
    return `<li><b>${escapeHtml(label)}:</b> ${escapeHtml(when)} (${escapeHtml(
      elapsed
    )}) — ${escapeHtml(detail)}${rec.memo ? ` (메모: ${escapeHtml(rec.memo)})` : ''}</li>`;
  };

  const growthDetail = latest.latestGrowth
    ? (() => {
        const g = latest.latestGrowth;
        const ageM = calculateAgeMonths(profile.birthDate, g.startTime);
        const gender = profile.gender ?? 'boy';
        const parts: string[] = [];
        if (g.weightKg) {
          const p =
            ageM !== null ? estimatePercentile('weight', gender, ageM, g.weightKg)?.percentile : undefined;
          parts.push(`몸무게 ${g.weightKg}kg${p ? `(WHO ${p}백분위)` : ''}`);
        }
        if (g.heightCm) {
          const p =
            ageM !== null ? estimatePercentile('height', gender, ageM, g.heightCm)?.percentile : undefined;
          parts.push(`키 ${g.heightCm}cm${p ? `(WHO ${p}백분위)` : ''}`);
        }
        if (g.headCm) {
          const p =
            ageM !== null ? estimatePercentile('head', gender, ageM, g.headCm)?.percentile : undefined;
          parts.push(`머리둘레 ${g.headCm}cm${p ? `(WHO ${p}백분위)` : ''}`);
        }
        return parts.join(' / ') || describeRecordShort(g);
      })()
    : undefined;

  const activeSchedules = schedules.filter((s) => !s.deletedAt && s.enabled);

  const todayCompact = formatCompactDaySummaryLine(todayKey, dailyMap.get(todayKey));
  const yesterdayCompact = formatCompactDaySummaryLine(yesterdayKey, dailyMap.get(yesterdayKey));
  const todayTimeline = formatCompactDayTimelineLines(active, todayKey, profile.customSlotLabel);
  const yesterdayTimeline = formatCompactDayTimelineLines(
    active,
    yesterdayKey,
    profile.customSlotLabel
  );
  const last7Lines: string[] = [];
  for (let i = 0; i < 7; i++) {
    const dStr = format(subDays(now, i), 'yyyy-MM-dd');
    last7Lines.push(`<li>${escapeHtml(formatCompactDaySummaryLine(dStr, dailyMap.get(dStr)))}</li>`);
  }

  return `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8"><title>${escapeHtml(profile.name)} 아기시간 지금현황</title></head>
<body>
<h1>[${escapeHtml(profile.name)}] 아기시간 지금현황 (빠른 조회용)</h1>
<p><b>기준 시각:</b> ${escapeHtml(fmtFullKorean(now.toISOString().slice(0, 19)))}${
    daysOld ? ` · <b>생후:</b> ${daysOld}일차` : ''
  }</p>
<ul>
  ${fmtLine('마지막 목욕', latest.latestBath)}
  ${fmtLine(
    '마지막 전체 수유',
    latest.latestFeeding,
    latest.latestFeeding
      ? `${describeRecordShort(latest.latestFeeding)}${
          predictions.recommendedBreastSide
            ? ` · 다음 추천 모유 방향: ${predictions.recommendedBreastSide === 'left' ? '왼쪽' : '오른쪽'}`
            : ''
        }`
      : undefined
  )}
  ${fmtLine('마지막 낮잠', latest.latestNap)}
  ${fmtLine('마지막 밤잠', latest.latestNightSleep)}
  ${fmtLine(
    '마지막 기저귀',
    latest.latestDiaper,
    latest.latestDiaper
      ? `${describeRecordShort(latest.latestDiaper)}${
          latest.latestDiaper.stoolColor
            ? ` · 배변색 ${stoolColorLabel(latest.latestDiaper.stoolColor)}`
            : ''
        }`
      : undefined
  )}
  ${fmtLine(
    '마지막 대변',
    latest.latestPoop,
    latest.latestPoop
      ? `${describeRecordShort(latest.latestPoop)}${
          latest.latestPoop.stoolColor
            ? ` · 배변색 ${stoolColorLabel(latest.latestPoop.stoolColor)}`
            : ''
        }`
      : undefined
  )}
  ${fmtLine('마지막 이유식', latest.latestSolid)}
  ${fmtLine('마지막 물', latest.latestWater)}
  ${fmtLine('마지막 체온', latest.latestTemperature)}
  ${fmtLine(`마지막 ${profile.customSlotLabel || '안약'}`, latest.latestCustomA)}
  ${fmtLine('마지막 성장', latest.latestGrowth, growthDetail)}
</ul>
<p>
  <b>오늘(${todayKey}) 누적:</b> ${escapeHtml(todayCompact)}<br/>
  <b>어제(${yesterdayKey}) 누적:</b> ${escapeHtml(yesterdayCompact)}<br/>
  <b>다음 수유 예상:</b> ${escapeHtml(predictions.nextFeedDisplay ?? '데이터 부족')} · <b>다음 낮잠 예상:</b> ${escapeHtml(
    predictions.nextNapDisplay ?? '데이터 부족'
  )}
</p>
<p>
  <b>어제(${yesterdayKey}) 수면:</b> ${escapeHtml(formatDaySleepSessions(active, yesterdayKey))}<br/>
  <b>오늘(${todayKey}) 수면:</b> ${escapeHtml(formatDaySleepSessions(active, todayKey))}
</p>
${
  activeSchedules.length > 0
    ? `<p><b>진행 중인 루틴:</b> ${escapeHtml(
        activeSchedules.map((s) => `${s.title}${s.timeOfDay ? `(${s.timeOfDay})` : ''}`).join(', ')
      )}</p>`
    : ''
}
<h3>오늘(${todayKey}) 타임라인</h3>
<ul>${
    todayTimeline.length
      ? todayTimeline.map((l) => `<li>${escapeHtml(l)}</li>`).join('')
      : '<li>기록 없음</li>'
  }</ul>
<h3>어제(${yesterdayKey}) 타임라인</h3>
<ul>${
    yesterdayTimeline.length
      ? yesterdayTimeline.map((l) => `<li>${escapeHtml(l)}</li>`).join('')
      : '<li>기록 없음</li>'
  }</ul>
<h3>최근 7일 일별 요약</h3>
<ul>${last7Lines.join('')}</ul>
</body>
</html>`;
}

export function buildDailyStatsCsv(records: BabyRecord[]): string {
  const dailyMap = computeDailySummaries(records);
  const dates = Array.from(dailyMap.keys()).sort();
  const header = [
    '날짜',
    '분유(ml)',
    '유축수유(ml)',
    '젖병총량(ml)',
    '모유횟수',
    '모유시간(분)',
    '유축량(ml)',
    '이유식횟수',
    '이유식(ml)',
    '이유식(g)',
    '물횟수',
    '물(ml)',
    '낮잠(분)',
    '밤잠(분)',
    '총수면(분)',
    '소변횟수',
    '대변횟수',
    '목욕횟수',
    '터미타임(분)',
    '기록수',
  ].join(',');

  const rows = dates.map((d) => {
    const s = dailyMap.get(d)!;
    return [
      s.date,
      s.formulaMl,
      s.pumpedFeedingMl,
      s.bottleTotalMl,
      s.breastCount,
      s.breastMin,
      s.pumpingMl,
      s.solidCount,
      s.solidMl,
      s.solidG,
      s.waterCount,
      s.waterMl,
      s.napMin,
      s.nightSleepMin,
      s.totalSleepMin,
      s.peeCount,
      s.poopCount,
      s.bathCount,
      s.tummyMin,
      s.recordCount,
    ].join(',');
  });

  return '\uFEFF' + [header, ...rows].join('\n');
}

export function buildAiTextContext(
  profile: BabyProfile,
  records: BabyRecord[],
  schedules: ScheduleItem[],
  predictions: ParentingPrediction,
  now: Date = new Date()
): string {
  const active = activeRecords(records).sort((a, b) =>
    b.startTime.localeCompare(a.startTime)
  );
  const latest = getLatestByCategory(active);
  const lines: string[] = [
    `# ${profile.name} 육아 요약 (${format(now, 'yyyy-MM-dd HH:mm')})`,
    `총 기록: ${active.length}건`,
    '',
    '## 항목별 마지막 기록',
  ];

  const items: [string, BabyRecord | undefined][] = [
    ['목욕', latest.latestBath],
    ['전체수유', latest.latestFeeding],
    ['모유', latest.latestBreast],
    ['분유', latest.latestFormula],
    ['이유식', latest.latestSolid],
    ['물', latest.latestWater],
    ['낮잠', latest.latestNap],
    ['밤잠', latest.latestNightSleep],
    ['기저귀', latest.latestDiaper],
    ['대변', latest.latestPoop],
    ['체온', latest.latestTemperature],
    [profile.customSlotLabel || '안약', latest.latestCustomA],
  ];
  for (const [name, rec] of items) {
    if (!rec) {
      lines.push(`- ${name}: 기록 없음`);
    } else {
      lines.push(
        `- ${name}: ${fmtFullKorean(rec.startTime)} (${formatElapsedKorean(rec.startTime, now)}) — ${describeRecordShort(rec)}${rec.stoolColor ? `, 배변색 ${stoolColorLabel(rec.stoolColor)}` : ''}${rec.memo ? `, 메모: ${rec.memo}` : ''}`
      );
    }
  }

  lines.push('', '## 예상 일정 & 등록 루틴');
  lines.push(
    `- 다음 수유 예상: ${predictions.nextFeedDisplay ?? '데이터 부족'}`,
    `- 다음 낮잠 예상: ${predictions.nextNapDisplay ?? '데이터 부족'}`
  );
  for (const s of schedules.filter((x) => !x.deletedAt && x.enabled)) {
    lines.push(`- 루틴 [${s.title}]: ${s.timeOfDay ?? ''} ${s.intervalHours ? `${s.intervalHours}시간 주기` : ''}`);
  }

  lines.push('', '## 최근 40개 기록');
  for (const r of active.slice(0, 40)) {
    const dur = calcDurationMin(r);
    lines.push(
      `- ${r.startTime.replace('T', ' ').slice(0, 16)} | ${RECORD_META[r.type].label} | ${describeRecordShort(r)}${dur ? ` (${dur}분)` : ''}${r.memo ? ` | ${r.memo}` : ''}`
    );
  }
  return lines.join('\n');
}
