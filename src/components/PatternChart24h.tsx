import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ko } from 'date-fns/locale';
import { type BabyRecord, RECORD_META, type RecordType } from '../types/baby';
import { build24hDaySegments } from '../utils/stats';

interface Props {
  records: BabyRecord[];
  anchorDate: Date;
  days?: number;
  customSlotLabel?: string;
  onSelectRecord?: (rec: BabyRecord) => void;
}

const STORAGE_KEY = 'agisigan_pattern_types';

const TIMELINE_TYPES: RecordType[] = [
  'night_sleep',
  'nap',
  'breast',
  'formula',
  'pumped_feeding',
  'pumping',
  'solid',
  'water',
  'diaper',
  'bath',
  'tummy_time',
  'play',
  'temperature',
  'custom_a',
  'medication',
  'other',
];

const DEFAULT_ENABLED: RecordType[] = [
  'night_sleep',
  'nap',
  'breast',
  'formula',
  'pumped_feeding',
  'solid',
  'water',
  'diaper',
  'bath',
  'tummy_time',
  'play',
  'temperature',
  'custom_a',
  'medication',
];

const SLEEP_FEED_PRESET: RecordType[] = [
  'night_sleep',
  'nap',
  'breast',
  'formula',
  'pumped_feeding',
  'diaper',
];

const FEEDING_TYPES = new Set<RecordType>([
  'breast',
  'formula',
  'pumped_feeding',
  'pumping',
  'solid',
  'water',
]);

const CARE_TYPES = new Set<RecordType>([
  'bath',
  'tummy_time',
  'play',
  'temperature',
  'custom_a',
  'medication',
  'other',
]);

function loadInitialEnabled(): Set<RecordType> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as RecordType[];
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((t) => TIMELINE_TYPES.includes(t)));
      }
    }
  } catch {
    // ignore storage errors
  }
  return new Set(DEFAULT_ENABLED);
}

export function PatternChart24h({
  records,
  anchorDate,
  days = 10,
  customSlotLabel,
  onSelectRecord,
}: Props) {
  const [selectedSeg, setSelectedSeg] = useState<{
    date: string;
    label: string;
    record: BabyRecord;
  } | null>(null);
  const [enabledTypes, setEnabledTypes] = useState<Set<RecordType>>(loadInitialEnabled);

  const persistTypes = (next: Set<RecordType>) => {
    setEnabledTypes(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(next)));
    } catch {
      // ignore
    }
  };

  const toggleType = (t: RecordType) => {
    const next = new Set(enabledTypes);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    persistTypes(next);
  };

  const rows = useMemo(
    () => build24hDaySegments(records, days, anchorDate),
    [records, days, anchorDate]
  );

  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24];

  return (
    <div className="app-card rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="font-bold text-sm">24시간 활동 패턴 타임라인</h3>
          <p className="text-[11px] text-[var(--text-secondary)]">
            원하는 항목을 켜고 끄거나 막대·점을 터치해 상세 확인하세요
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => persistTypes(new Set(TIMELINE_TYPES))}
            className="px-2 py-1 rounded-lg app-subtle text-[10px] font-bold hover:brightness-95"
          >
            전체
          </button>
          <button
            type="button"
            onClick={() => persistTypes(new Set(SLEEP_FEED_PRESET))}
            className="px-2 py-1 rounded-lg app-subtle text-[10px] font-bold hover:brightness-95"
          >
            수면·수유
          </button>
          <button
            type="button"
            onClick={() => persistTypes(new Set())}
            className="px-2 py-1 rounded-lg app-subtle text-[10px] font-bold text-[var(--text-secondary)] hover:brightness-95"
          >
            전체 해제
          </button>
        </div>
      </div>

      {/* Toggle Chips */}
      <div className="flex flex-wrap gap-1.5">
        {TIMELINE_TYPES.map((t) => {
          const meta = RECORD_META[t];
          const active = enabledTypes.has(t);
          const isBar = t === 'night_sleep' || t === 'nap';
          const isCare = CARE_TYPES.has(t);
          const label =
            t === 'custom_a' && customSlotLabel ? customSlotLabel : meta.shortLabel;

          return (
            <button
              key={t}
              type="button"
              onClick={() => toggleType(t)}
              aria-pressed={active}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-semibold border transition ${
                active
                  ? 'border-transparent shadow-xs'
                  : 'border-[var(--border-subtle)] opacity-45 app-subtle'
              }`}
              style={
                active
                  ? {
                      backgroundColor: `${meta.color}22`,
                      color: 'var(--text-primary)',
                      borderColor: `${meta.color}66`,
                    }
                  : undefined
              }
            >
              <span
                className={`shrink-0 ${
                  isBar ? 'w-2.5 h-2 rounded-xs' : isCare ? 'w-2 h-2 rounded-[2px]' : 'w-2 h-2 rounded-full'
                }`}
                style={{ backgroundColor: meta.color }}
              />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Hour axis */}
      <div className="flex items-center text-[10px] text-[var(--text-secondary)] pl-14">
        <div className="flex-1 flex justify-between">
          {hours.map((h) => (
            <span key={h} className="tabular-nums">
              {h}
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        {rows.map((row) => {
          const dLabel = format(parseISO(`${row.date}T00:00:00`), 'M/d(EEE)', { locale: ko });
          const visibleSegs = row.segments.filter((s) => enabledTypes.has(s.type));

          return (
            <div key={row.date} className="flex items-center gap-2">
              <span className="w-12 text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                {dLabel}
              </span>
              <div className="relative flex-1 h-7 rounded-lg app-subtle overflow-hidden">
                {/* 6h grid lines */}
                {[25, 50, 75].map((pct) => (
                  <div
                    key={pct}
                    className="absolute top-0 bottom-0 w-px bg-[var(--border-subtle)]"
                    style={{ left: `${pct}%` }}
                  />
                ))}

                {/* Sleep duration bars */}
                {visibleSegs
                  .filter((s) => s.type === 'nap' || s.type === 'night_sleep')
                  .map((seg, i) => {
                    const leftPct = (seg.startMinOfDay / 1440) * 100;
                    const widthPct = Math.max(
                      1.2,
                      ((seg.endMinOfDay - seg.startMinOfDay) / 1440) * 100
                    );
                    return (
                      <button
                        key={`${seg.recordId}_${i}`}
                        type="button"
                        onClick={() =>
                          setSelectedSeg({
                            date: row.date,
                            label: seg.label,
                            record: seg.record,
                          })
                        }
                        className="absolute top-0.5 bottom-0.5 rounded-sm opacity-90 hover:opacity-100"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          backgroundColor: RECORD_META[seg.type].color,
                        }}
                        title={seg.label}
                      />
                    );
                  })}

                {/* Top lane: Feeding markers (circles) */}
                {visibleSegs
                  .filter((s) => FEEDING_TYPES.has(s.type))
                  .map((seg, i) => {
                    const leftPct = (seg.startMinOfDay / 1440) * 100;
                    return (
                      <button
                        key={`${seg.recordId}_f_${i}`}
                        type="button"
                        onClick={() =>
                          setSelectedSeg({
                            date: row.date,
                            label: seg.label,
                            record: seg.record,
                          })
                        }
                        className="absolute rounded-full border border-white/85 dark:border-black/45 hover:scale-125 transition"
                        style={{
                          left: `calc(${leftPct}% - 4px)`,
                          top: '3px',
                          width: '8px',
                          height: '8px',
                          backgroundColor: RECORD_META[seg.type].color,
                        }}
                        title={seg.label}
                      />
                    );
                  })}

                {/* Middle lane: Care & Health markers (rounded squares) */}
                {visibleSegs
                  .filter((s) => CARE_TYPES.has(s.type))
                  .map((seg, i) => {
                    const leftPct = (seg.startMinOfDay / 1440) * 100;
                    return (
                      <button
                        key={`${seg.recordId}_c_${i}`}
                        type="button"
                        onClick={() =>
                          setSelectedSeg({
                            date: row.date,
                            label: seg.label,
                            record: seg.record,
                          })
                        }
                        className="absolute rounded-[2px] border border-white/85 dark:border-black/45 hover:scale-125 transition"
                        style={{
                          left: `calc(${leftPct}% - 3.5px)`,
                          top: '10px',
                          width: '7px',
                          height: '7px',
                          backgroundColor: RECORD_META[seg.type].color,
                        }}
                        title={seg.label}
                      />
                    );
                  })}

                {/* Bottom lane: Diaper markers (circles) */}
                {visibleSegs
                  .filter((s) => s.type === 'diaper')
                  .map((seg, i) => {
                    const leftPct = (seg.startMinOfDay / 1440) * 100;
                    return (
                      <button
                        key={`${seg.recordId}_d_${i}`}
                        type="button"
                        onClick={() =>
                          setSelectedSeg({
                            date: row.date,
                            label: seg.label,
                            record: seg.record,
                          })
                        }
                        className="absolute rounded-full border border-white/85 dark:border-black/45 hover:scale-125 transition"
                        style={{
                          left: `calc(${leftPct}% - 3px)`,
                          top: '19px',
                          width: '6px',
                          height: '6px',
                          backgroundColor: RECORD_META[seg.type].color,
                        }}
                        title={seg.label}
                      />
                    );
                  })}
              </div>
            </div>
          );
        })}
      </div>

      {selectedSeg && (
        <div className="flex items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl app-subtle">
          <div className="min-w-0">
            <div className="font-bold text-[var(--accent-primary)] truncate">
              {selectedSeg.date} {format(parseISO(selectedSeg.record.startTime), 'a h:mm', { locale: ko })} ·{' '}
              [{RECORD_META[selectedSeg.record.type].label}] {selectedSeg.label}
            </div>
            {selectedSeg.record.memo && (
              <div className="text-[11px] text-[var(--text-secondary)] truncate">
                메모: {selectedSeg.record.memo}
              </div>
            )}
          </div>
          {onSelectRecord && (
            <button
              type="button"
              onClick={() => onSelectRecord(selectedSeg.record)}
              className="px-2.5 py-1 rounded-lg font-bold text-white text-[11px] shrink-0"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              상세 수정
            </button>
          )}
        </div>
      )}
    </div>
  );
}
