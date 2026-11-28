import { useMemo, useState } from 'react';
import { Plus, Ruler, Upload } from 'lucide-react';
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildGrowthChartSeries,
  calculateAgeMonths,
  estimatePercentile,
  type GrowthMetric,
} from '../data/growthStandards';
import { bulkUpsertImportedRecords, db, saveProfile } from '../db/database';
import { parseBabytimeInputs } from '../importers/babytimeParser';
import type { BabyGender, BabyProfile, BabyRecord } from '../types/baby';
import { activeRecords } from '../utils/stats';

interface Props {
  profile: BabyProfile;
  records: BabyRecord[];
  onAddGrowth: () => void;
  onEditRecord: (rec: BabyRecord) => void;
}

const METRIC_INFO: Record<
  GrowthMetric,
  { label: string; unit: string; color: string }
> = {
  weight: { label: '몸무게', unit: 'kg', color: '#7C72B8' },
  height: { label: '키', unit: 'cm', color: '#3CA38B' },
  head: { label: '머리둘레', unit: 'cm', color: '#E08E55' },
};

export function GrowthChartCard({
  profile,
  records,
  onAddGrowth,
  onEditRecord,
}: Props) {
  const [metric, setMetric] = useState<GrowthMetric>('weight');
  const [maxMonth, setMaxMonth] = useState<12 | 24>(12);
  const [importMsg, setImportMsg] = useState('');

  const gender: BabyGender = profile.gender ?? 'boy';

  const growthRecords = useMemo(
    () =>
      activeRecords(records)
        .filter((r) => r.type === 'growth')
        .sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [records]
  );

  const latestMetrics = useMemo(() => {
    const rev = [...growthRecords].reverse();
    const findLatest = (m: GrowthMetric) => {
      const rec = rev.find((r) =>
        m === 'weight'
          ? r.weightKg !== undefined
          : m === 'height'
            ? r.heightCm !== undefined
            : r.headCm !== undefined
      );
      if (!rec) return null;
      const val =
        m === 'weight' ? rec.weightKg! : m === 'height' ? rec.heightCm! : rec.headCm!;
      const ageM = calculateAgeMonths(profile.birthDate, rec.startTime);
      const est = ageM !== null ? estimatePercentile(m, gender, ageM, val) : null;
      return { val, ageM, percentile: est?.percentile, date: rec.startTime.slice(0, 10) };
    };

    return {
      weight: findLatest('weight'),
      height: findLatest('height'),
      head: findLatest('head'),
    };
  }, [growthRecords, profile.birthDate, gender]);

  const series = useMemo(
    () => buildGrowthChartSeries(metric, gender, maxMonth, growthRecords, profile.birthDate),
    [metric, gender, maxMonth, growthRecords, profile.birthDate]
  );

  const handleGenderChange = async (next: BabyGender) => {
    await saveProfile({ ...profile, gender: next });
  };

  const handleImportGrowthFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImportMsg('성장 기록 불러오는 중...');
    try {
      const parsed = await parseBabytimeInputs(Array.from(fileList));
      if (parsed.photos.length > 0) await db.photos.bulkPut(parsed.photos);
      if (parsed.inferredBirthDate && !profile.birthDate) {
        await saveProfile({ ...profile, birthDate: parsed.inferredBirthDate });
      }
      const { inserted, skipped } = await bulkUpsertImportedRecords(parsed.records);
      setImportMsg(
        `불러오기 완료: 신규 ${inserted}건 (중복 ${skipped}건 제외${
          parsed.inferredBirthDate && !profile.birthDate
            ? `, 생일 ${parsed.inferredBirthDate} 자동 반영`
            : ''
        })`
      );
    } catch (err) {
      setImportMsg(`불러오기 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const info = METRIC_INFO[metric];

  return (
    <div className="space-y-3.5">
      {/* Header + Gender + Add button */}
      <div className="app-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="font-bold text-sm flex items-center gap-1.5">
              <Ruler size={16} className="text-[var(--accent-primary)]" /> WHO · 질병관리청 표준 성장곡선
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)]">
              P3 · P50(평균) · P97 표준 백분위와 우리 아기 기록 비교
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <label className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl app-subtle text-xs font-bold cursor-pointer hover:brightness-95">
              <Upload size={13} /> 파일 불러오기
              <input
                type="file"
                multiple
                accept=".zip,.txt"
                onChange={(e) => handleImportGrowthFiles(e.target.files)}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={onAddGrowth}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-white text-xs font-bold shadow-sm"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              <Plus size={14} /> 성장 기록
            </button>
          </div>
        </div>
        {importMsg && (
          <div className="text-xs px-3 py-2 rounded-xl app-subtle font-medium text-[var(--accent-primary)]">
            {importMsg}
          </div>
        )}

        {/* Gender + Range controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex rounded-xl overflow-hidden border border-[var(--border-subtle)]">
            {(
              [
                ['boy', '남아 기준'],
                ['girl', '여아 기준'],
              ] as [BabyGender, string][]
            ).map(([g, label]) => (
              <button
                key={g}
                type="button"
                onClick={() => handleGenderChange(g)}
                className={`px-3 py-1.5 text-xs font-bold transition ${
                  gender === g ? 'text-white' : 'app-subtle text-[var(--text-secondary)]'
                }`}
                style={gender === g ? { backgroundColor: 'var(--accent-primary)' } : undefined}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex rounded-xl overflow-hidden border border-[var(--border-subtle)]">
            {([12, 24] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMaxMonth(m)}
                className={`px-3 py-1.5 text-xs font-bold transition ${
                  maxMonth === m ? 'text-white' : 'app-subtle text-[var(--text-secondary)]'
                }`}
                style={maxMonth === m ? { backgroundColor: 'var(--accent-primary)' } : undefined}
              >
                0~{m}개월
              </button>
            ))}
          </div>
        </div>

        {!profile.birthDate && (
          <div className="text-xs px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
            설정 탭에서 <b>생년월일</b>을 입력하면 아기의 성장 기록이 월령별 표준 곡선 위에 정확히 찍힙니다.
          </div>
        )}

        {/* Latest 3 metric summary cards */}
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ['weight', '몸무게', 'kg'],
              ['height', '키', 'cm'],
              ['head', '머리둘레', 'cm'],
            ] as [GrowthMetric, string, string][]
          ).map(([m, label, unit]) => {
            const item = latestMetrics[m];
            const selected = metric === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`text-left rounded-2xl p-2.5 border transition ${
                  selected
                    ? 'border-[var(--accent-primary)] bg-[#F5F3FC] dark:bg-[#27233F]'
                    : 'border-[var(--border-subtle)] app-subtle'
                }`}
              >
                <div className="text-[11px] text-[var(--text-secondary)] font-semibold">{label}</div>
                <div className="font-extrabold text-sm mt-0.5">
                  {item ? `${item.val} ${unit}` : '-'}
                </div>
                <div className="text-[10px] font-bold text-[var(--accent-primary)] mt-0.5">
                  {item?.percentile ? `상위 ${100 - item.percentile}% (${item.percentile}백분위)` : item ? '생일 미입력' : '기록 없음'}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Standard Curve Chart */}
      <div className="app-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="font-bold text-sm">
            {info.label} 성장곡선 ({info.unit})
          </h3>
          <div className="flex items-center gap-2.5 text-[10px] font-medium text-[var(--text-secondary)]">
            <span className="flex items-center gap-1">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-slate-400" /> P3 / P97
            </span>
            <span className="flex items-center gap-1">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-emerald-500" /> P50 (평균)
            </span>
            <span className="flex items-center gap-1 font-bold" style={{ color: info.color }}>
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: info.color }} /> 우리 아기
            </span>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={series} margin={{ top: 8, right: 10, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(124,114,184,0.15)" />
              <XAxis
                dataKey="month"
                type="number"
                domain={[0, maxMonth]}
                tick={{ fontSize: 10 }}
                tickFormatter={(v) => `${v}m`}
              />
              <YAxis
                tick={{ fontSize: 10 }}
                width={34}
                domain={['auto', 'auto']}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0]?.payload as (typeof series)[number] | undefined;
                  if (!pt) return null;
                  return (
                    <div className="app-card rounded-xl p-2.5 shadow-lg text-xs space-y-1">
                      <div className="font-bold">
                        {pt.recordDate ? `${pt.recordDate} (${pt.month}개월)` : `${pt.month}개월 기준`}
                      </div>
                      {pt.babyValue !== undefined && (
                        <div className="font-extrabold" style={{ color: info.color }}>
                          우리 아기: {pt.babyValue} {info.unit}
                          {pt.percentile ? ` (${pt.percentile}백분위)` : ''}
                        </div>
                      )}
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        P97: {pt.p97} · 평균(P50): {pt.p50} · P3: {pt.p3} {info.unit}
                      </div>
                    </div>
                  );
                }}
              />
              <Line
                type="monotone"
                dataKey="p97"
                stroke="#94A3B8"
                strokeDasharray="4 4"
                strokeWidth={1.3}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p85"
                stroke="#CBD5E1"
                strokeDasharray="2 3"
                strokeWidth={1}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p50"
                stroke="#10B981"
                strokeDasharray="5 3"
                strokeWidth={1.8}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p15"
                stroke="#CBD5E1"
                strokeDasharray="2 3"
                strokeWidth={1}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="p3"
                stroke="#94A3B8"
                strokeDasharray="4 4"
                strokeWidth={1.3}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="babyValue"
                stroke={info.color}
                strokeWidth={2.8}
                connectNulls
                dot={{ r: 5, fill: info.color, stroke: '#ffffff', strokeWidth: 1.5 }}
                activeDot={{ r: 7 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Growth Record History */}
      <div className="app-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm">성장 측정 이력 ({growthRecords.length}건)</h3>
          <button
            type="button"
            onClick={onAddGrowth}
            className="text-xs font-bold text-[var(--accent-primary)] hover:underline"
          >
            + 새 측정 추가
          </button>
        </div>

        {growthRecords.length === 0 ? (
          <div className="text-xs text-[var(--text-secondary)] text-center py-4">
            아직 성장 기록이 없습니다. 상단 <b>「+ 성장 기록」</b> 또는 홈 탭의 <b>「성장」</b> 버튼으로 몸무게·키·머리둘레를 입력해 보세요.
          </div>
        ) : (
          <div className="space-y-1.5">
            {[...growthRecords].reverse().map((r) => {
              const ageM = calculateAgeMonths(profile.birthDate, r.startTime);
              const wPct =
                ageM !== null && r.weightKg
                  ? estimatePercentile('weight', gender, ageM, r.weightKg)?.percentile
                  : undefined;
              const hPct =
                ageM !== null && r.heightCm
                  ? estimatePercentile('height', gender, ageM, r.heightCm)?.percentile
                  : undefined;
              const hdPct =
                ageM !== null && r.headCm
                  ? estimatePercentile('head', gender, ageM, r.headCm)?.percentile
                  : undefined;

              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onEditRecord(r)}
                  className="w-full text-left px-3 py-2.5 rounded-xl app-subtle hover:brightness-95 transition flex items-center justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-bold">
                      {r.startTime.slice(0, 10)}
                      {ageM !== null && (
                        <span className="ml-1.5 text-[11px] text-[var(--accent-primary)]">
                          ({ageM}개월)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap gap-x-2.5 gap-y-0.5">
                      {r.weightKg !== undefined && (
                        <span>
                          몸무게 <b>{r.weightKg}kg</b>
                          {wPct ? ` (${wPct}%)` : ''}
                        </span>
                      )}
                      {r.heightCm !== undefined && (
                        <span>
                          키 <b>{r.heightCm}cm</b>
                          {hPct ? ` (${hPct}%)` : ''}
                        </span>
                      )}
                      {r.headCm !== undefined && (
                        <span>
                          머리 <b>{r.headCm}cm</b>
                          {hdPct ? ` (${hdPct}%)` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] text-[var(--text-secondary)] shrink-0">수정</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
