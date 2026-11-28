import { useMemo, useState } from 'react';
import { format, parseISO, subDays } from 'date-fns';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GrowthChartCard } from '../components/GrowthChartCard';
import { PatternChart24h } from '../components/PatternChart24h';
import type { BabyProfile, BabyRecord } from '../types/baby';
import { activeRecords, computeDailySummaries, formatDurationKorean } from '../utils/stats';

interface Props {
  profile: BabyProfile;
  records: BabyRecord[];
  onAddGrowth: () => void;
  onEditRecord: (rec: BabyRecord) => void;
}

export function StatsTab({ profile, records, onAddGrowth, onEditRecord }: Props) {
  const [subTab, setSubTab] = useState<'pattern' | 'growth'>('pattern');
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(14);

  const active = useMemo(
    () => activeRecords(records).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [records]
  );

  // Anchor to today if there are recent records, or latest imported date so historical data shows immediately
  const anchorDate = useMemo(() => {
    if (active.length === 0) return new Date();
    const latest = parseISO(active[active.length - 1].startTime);
    const diffDays = Math.abs(Date.now() - latest.getTime()) / 86400_000;
    return diffDays > 14 ? latest : new Date();
  }, [active]);

  const dailyMap = useMemo(() => computeDailySummaries(active), [active]);

  const chartData = useMemo(() => {
    const arr = [];
    for (let i = rangeDays - 1; i >= 0; i--) {
      const d = subDays(anchorDate, i);
      const dk = format(d, 'yyyy-MM-dd');
      const s = dailyMap.get(dk);
      arr.push({
        label: format(d, 'M/d'),
        분유: s?.formulaMl ?? 0,
        유축수유: s?.pumpedFeedingMl ?? 0,
        모유분: s?.breastMin ?? 0,
        낮잠시간: Number(((s?.napMin ?? 0) / 60).toFixed(1)),
        밤잠시간: Number(((s?.nightSleepMin ?? 0) / 60).toFixed(1)),
        소변: s?.peeCount ?? 0,
        대변: s?.poopCount ?? 0,
      });
    }
    return arr;
  }, [dailyMap, rangeDays, anchorDate]);

  const periodAverages = useMemo(() => {
    const valid = chartData.filter(
      (d) => d.분유 + d.유축수유 + d.모유분 + d.낮잠시간 + d.밤잠시간 > 0
    );
    const n = valid.length || 1;
    const avgBottle = Math.round(valid.reduce((a, b) => a + b.분유 + b.유축수유, 0) / n);
    const avgSleepMin = Math.round(
      (valid.reduce((a, b) => a + b.낮잠시간 + b.밤잠시간, 0) / n) * 60
    );
    const avgBreastMin = Math.round(valid.reduce((a, b) => a + b.모유분, 0) / n);
    const avgDiapers = (valid.reduce((a, b) => a + b.소변 + b.대변, 0) / n).toFixed(1);
    return { avgBottle, avgSleepMin, avgBreastMin, avgDiapers };
  }, [chartData]);

  return (
    <div className="space-y-4 pb-4">
      {/* Sub-tab switch */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl app-card">
        <button
          type="button"
          onClick={() => setSubTab('pattern')}
          className={`py-2 rounded-xl text-xs font-bold transition ${
            subTab === 'pattern' ? 'text-white shadow-sm' : 'text-[var(--text-secondary)]'
          }`}
          style={subTab === 'pattern' ? { backgroundColor: 'var(--accent-primary)' } : undefined}
        >
          수유 · 수면 패턴
        </button>
        <button
          type="button"
          onClick={() => setSubTab('growth')}
          className={`py-2 rounded-xl text-xs font-bold transition ${
            subTab === 'growth' ? 'text-white shadow-sm' : 'text-[var(--text-secondary)]'
          }`}
          style={subTab === 'growth' ? { backgroundColor: 'var(--accent-primary)' } : undefined}
        >
          성장곡선 (WHO 표준)
        </button>
      </div>

      {subTab === 'growth' ? (
        <GrowthChartCard
          profile={profile}
          records={records}
          onAddGrowth={onAddGrowth}
          onEditRecord={onEditRecord}
        />
      ) : (
        <>
      {/* Range selector */}
      <div className="flex items-center justify-between">
        <div className="text-xs text-[var(--text-secondary)]">
          기준일: <b>{format(anchorDate, 'yyyy-MM-dd')}</b>
        </div>
        <div className="flex rounded-xl overflow-hidden border border-[var(--border-subtle)] app-card">
          {([7, 14, 30] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setRangeDays(n)}
              className={`px-3 py-1.5 text-xs font-bold ${
                rangeDays === n ? 'text-white' : 'text-[var(--text-secondary)]'
              }`}
              style={rangeDays === n ? { backgroundColor: 'var(--accent-primary)' } : undefined}
            >
              {n}일
            </button>
          ))}
        </div>
      </div>

      {/* Period averages */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="app-card rounded-2xl p-3">
          <div className="text-[11px] text-[var(--text-secondary)]">일평균 젖병</div>
          <div className="text-base font-extrabold text-amber-600 dark:text-amber-300">
            {periodAverages.avgBottle} ml
          </div>
        </div>
        <div className="app-card rounded-2xl p-3">
          <div className="text-[11px] text-[var(--text-secondary)]">일평균 모유</div>
          <div className="text-base font-extrabold text-pink-600 dark:text-pink-300">
            {periodAverages.avgBreastMin} 분
          </div>
        </div>
        <div className="app-card rounded-2xl p-3">
          <div className="text-[11px] text-[var(--text-secondary)]">일평균 수면</div>
          <div className="text-base font-extrabold text-indigo-600 dark:text-indigo-300">
            {formatDurationKorean(periodAverages.avgSleepMin) || '0분'}
          </div>
        </div>
        <div className="app-card rounded-2xl p-3">
          <div className="text-[11px] text-[var(--text-secondary)]">일평균 기저귀</div>
          <div className="text-base font-extrabold text-teal-600 dark:text-teal-300">
            {periodAverages.avgDiapers} 회
          </div>
        </div>
      </div>

      {/* 24h Pattern Chart */}
      <PatternChart24h
        records={active}
        anchorDate={anchorDate}
        days={Math.min(rangeDays, 14)}
        customSlotLabel={profile.customSlotLabel}
        onSelectRecord={onEditRecord}
      />

      {/* Feeding Volume Chart */}
      <div className="app-card rounded-2xl p-4 space-y-2">
        <h3 className="font-bold text-sm">일별 수유량 추이 (ml)</h3>
        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(124,114,184,0.15)" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} width={35} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="분유" stackId="a" fill="#D8A338" radius={[0, 0, 0, 0]} />
              <Bar dataKey="유축수유" stackId="a" fill="#E08E55" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Sleep Duration Chart */}
      <div className="app-card rounded-2xl p-4 space-y-2">
        <h3 className="font-bold text-sm">일별 수면 시간 (시간)</h3>
        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(124,114,184,0.15)" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} width={30} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="밤잠시간" stackId="s" fill="#6A61B3" />
              <Bar dataKey="낮잠시간" stackId="s" fill="#5B9BD5" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Diaper Chart */}
      <div className="app-card rounded-2xl p-4 space-y-2">
        <h3 className="font-bold text-sm">일별 기저귀 횟수</h3>
        <div className="h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(124,114,184,0.15)" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} width={28} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="소변" stackId="d" fill="#4AA89E" />
              <Bar dataKey="대변" stackId="d" fill="#B57D3B" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
