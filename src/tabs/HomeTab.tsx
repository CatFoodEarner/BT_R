import { useMemo } from 'react';
import { format } from 'date-fns';
import { Baby, Sparkles, Upload } from 'lucide-react';
import {
  type BabyProfile,
  type BabyRecord,
  type LiveTimer,
  QUICK_GRID_ORDER,
  RECORD_META,
  type RecordType,
  stoolColorLabel,
} from '../types/baby';
import type { ParentingPrediction } from '../utils/predictions';
import {
  activeRecords,
  computeDailySummaries,
  dateKey,
  describeRecordShort,
  formatDurationKorean,
  formatElapsedKorean,
  getLatestByCategory,
} from '../utils/stats';
import { ActivityIcon } from '../components/ActivityIcon';
import { LiveTimerBanner } from '../components/LiveTimerBanner';
import { RecordRow } from '../components/RecordRow';

interface Props {
  profile: BabyProfile;
  records: BabyRecord[];
  timers: LiveTimer[];
  predictions: ParentingPrediction;
  caregiverId: string;
  onQuickAdd: (type: RecordType) => void;
  onEditRecord: (rec: BabyRecord) => void;
  onOpenImport: () => void;
}

export function HomeTab({
  profile,
  records,
  timers,
  predictions,
  caregiverId,
  onQuickAdd,
  onEditRecord,
  onOpenImport,
}: Props) {
  const now = new Date();
  const todayStr = format(now, 'yyyy-MM-dd');

  const active = useMemo(
    () => activeRecords(records).sort((a, b) => b.startTime.localeCompare(a.startTime)),
    [records]
  );

  const latest = useMemo(() => getLatestByCategory(active), [active]);
  const dailySummaries = useMemo(() => computeDailySummaries(active), [active]);

  // If no records exist for real today yet, display latest recorded day below today's empty state
  const todayRecords = useMemo(
    () => active.filter((r) => dateKey(r.startTime) === todayStr),
    [active, todayStr]
  );
  const todayStats = dailySummaries.get(todayStr);

  const displayRecords = todayRecords.length > 0 ? todayRecords : active.slice(0, 12);
  const isShowingRecentFallback = todayRecords.length === 0 && active.length > 0;

  return (
    <div className="space-y-4 pb-4">
      {/* Live timers */}
      <LiveTimerBanner timers={timers} caregiverId={caregiverId} />

      {/* Empty onboarding banner */}
      {active.length === 0 && (
        <div className="app-card rounded-3xl p-5 text-center space-y-3 border-dashed border-2 border-[var(--accent-lavender)]">
          <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-[#F3F1FA] dark:bg-[#27243D]">
            <Baby className="text-[var(--accent-primary)]" size={26} />
          </div>
          <div>
            <h2 className="font-bold text-base">아직 기록이 없어요</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              기존 베이비타임 내보내기 데이터를 불러오거나 아래 버튼으로 바로 기록을 시작해 보세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-white text-xs font-bold shadow-sm"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            <Upload size={14} /> 베이비타임 기존 데이터 불러오기
          </button>
        </div>
      )}

      {/* 4 Status Strip Cards */}
      {active.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          {/* Last Feeding */}
          <div className="app-card rounded-2xl p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] font-semibold">
              <span>마지막 수유</span>
              {predictions.recommendedBreastSide && (
                <span className="px-1.5 py-0.5 rounded-full bg-pink-50 dark:bg-pink-950/40 text-pink-600 dark:text-pink-300 text-[10px]">
                  다음 {predictions.recommendedBreastSide === 'left' ? '왼쪽' : '오른쪽'}
                </span>
              )}
            </div>
            <div className="font-extrabold text-sm">
              {latest.latestFeeding ? formatElapsedKorean(latest.latestFeeding.startTime, now) : '기록 없음'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate">
              {latest.latestFeeding ? describeRecordShort(latest.latestFeeding) : '-'}
            </div>
          </div>

          {/* Sleep / Wake Window */}
          <div className="app-card rounded-2xl p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] font-semibold">
              <span>{predictions.currentlySleeping ? '수면 중' : '현재 깨시'}</span>
              {predictions.nextNapDisplay && (
                <span className="text-[10px] text-indigo-500 dark:text-indigo-300">
                  예상 {predictions.nextNapDisplay.split(' ').slice(1).join(' ')}
                </span>
              )}
            </div>
            <div className="font-extrabold text-sm">
              {predictions.currentlySleeping
                ? '자는 중 💤'
                : predictions.currentWakeMin !== null
                  ? formatDurationKorean(predictions.currentWakeMin)
                  : latest.latestSleep
                    ? formatElapsedKorean(latest.latestSleep.startTime, now)
                    : '기록 없음'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate">
              {latest.latestSleep ? `최근: ${describeRecordShort(latest.latestSleep)}` : '-'}
            </div>
          </div>

          {/* Last Diaper */}
          <div className="app-card rounded-2xl p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] font-semibold">
              <span>마지막 기저귀</span>
              {latest.latestPoop?.stoolColor && (
                <span
                  className="w-3 h-3 rounded-full border border-black/15"
                  style={{ backgroundColor: latest.latestPoop.stoolColor }}
                  title={stoolColorLabel(latest.latestPoop.stoolColor)}
                />
              )}
            </div>
            <div className="font-extrabold text-sm">
              {latest.latestDiaper ? formatElapsedKorean(latest.latestDiaper.startTime, now) : '기록 없음'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate">
              {latest.latestDiaper ? describeRecordShort(latest.latestDiaper) : '-'}
              {latest.latestPoop ? ` · 응가 ${formatElapsedKorean(latest.latestPoop.startTime, now)}` : ''}
            </div>
          </div>

          {/* Last Bath */}
          <div className="app-card rounded-2xl p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] font-semibold">
              <span>마지막 목욕</span>
              <Sparkles size={12} className="text-sky-400" />
            </div>
            <div className="font-extrabold text-sm">
              {latest.latestBath ? formatElapsedKorean(latest.latestBath.startTime, now) : '기록 없음'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] truncate">
              {latest.latestBath ? latest.latestBath.startTime.slice(0, 16).replace('T', ' ') : '-'}
            </div>
          </div>
        </div>
      )}

      {/* Quick Action Grid */}
      <div className="app-card rounded-3xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold text-[var(--text-secondary)]">원터치 빠른 기록</h2>
          <span className="text-[11px] text-[var(--text-secondary)]">총 {active.length.toLocaleString()}건</span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {QUICK_GRID_ORDER.map((type) => {
            const meta = RECORD_META[type];
            const label = type === 'custom_a' ? profile.customSlotLabel || meta.shortLabel : meta.shortLabel;
            return (
              <button
                key={type}
                type="button"
                onClick={() => onQuickAdd(type)}
                className="flex flex-col items-center justify-center gap-1 py-2.5 px-1 rounded-2xl app-subtle hover:brightness-95 dark:hover:brightness-110 active:scale-95 transition"
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: `${meta.color}22` }}
                >
                  <ActivityIcon type={type} size={19} />
                </div>
                <span className="text-[11px] font-semibold truncate max-w-full">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Today's Cumulative Strip */}
      <div className="app-card rounded-2xl p-3.5 space-y-2">
        <div className="text-xs font-bold text-[var(--text-secondary)]">
          오늘 ({todayStr}) 누적
        </div>
        <div className="grid grid-cols-4 gap-2 text-center">
          <div className="app-subtle rounded-xl py-2 px-1">
            <div className="text-[10px] text-[var(--text-secondary)]">젖병</div>
            <div className="text-sm font-extrabold text-amber-600 dark:text-amber-300">
              {todayStats?.bottleTotalMl ?? 0}ml
            </div>
          </div>
          <div className="app-subtle rounded-xl py-2 px-1">
            <div className="text-[10px] text-[var(--text-secondary)]">모유</div>
            <div className="text-sm font-extrabold text-pink-600 dark:text-pink-300">
              {todayStats?.breastCount ?? 0}회·{todayStats?.breastMin ?? 0}m
            </div>
          </div>
          <div className="app-subtle rounded-xl py-2 px-1">
            <div className="text-[10px] text-[var(--text-secondary)]">수면</div>
            <div className="text-sm font-extrabold text-indigo-600 dark:text-indigo-300">
              {formatDurationKorean(todayStats?.totalSleepMin ?? 0) || '0분'}
            </div>
          </div>
          <div className="app-subtle rounded-xl py-2 px-1">
            <div className="text-[10px] text-[var(--text-secondary)]">기저귀</div>
            <div className="text-sm font-extrabold text-teal-600 dark:text-teal-300">
              {(todayStats?.peeCount ?? 0) + (todayStats?.poopCount ?? 0)}회
            </div>
          </div>
        </div>
        {todayStats &&
          (todayStats.waterCount > 0 || todayStats.solidCount > 0 || todayStats.bathCount > 0) && (
            <div className="text-[11px] text-[var(--text-secondary)] px-1 font-medium flex flex-wrap gap-x-2.5">
              {todayStats.waterCount > 0 && (
                <span className="text-sky-600 dark:text-sky-300 font-bold">
                  물 {todayStats.waterMl}ml ({todayStats.waterCount}회)
                </span>
              )}
              {todayStats.solidCount > 0 && (
                <span>
                  이유식 {todayStats.solidCount}회 (
                  {[todayStats.solidMl ? `${todayStats.solidMl}ml` : '', todayStats.solidG ? `${todayStats.solidG}g` : '']
                    .filter(Boolean)
                    .join(' + ')}
                  )
                </span>
              )}
              {todayStats.bathCount > 0 && <span>목욕 {todayStats.bathCount}회</span>}
            </div>
          )}
      </div>

      {/* Today's / Recent Records */}
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold">
            {isShowingRecentFallback ? '최근 기록 (오늘 기록 전)' : `오늘의 타임라인 (${todayRecords.length})`}
          </h2>
        </div>
        {displayRecords.length === 0 ? (
          <div className="app-card rounded-2xl p-6 text-center text-xs text-[var(--text-secondary)]">
            오늘 아직 등록된 기록이 없어요. 위 아이콘을 눌러 기록해 보세요!
          </div>
        ) : (
          <div className="space-y-1.5">
            {displayRecords.map((rec) => (
              <RecordRow
                key={rec.id}
                record={rec}
                customSlotLabel={profile.customSlotLabel}
                onSelect={onEditRecord}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
