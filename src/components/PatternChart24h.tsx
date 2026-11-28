import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ko } from 'date-fns/locale';
import { type BabyRecord, RECORD_META } from '../types/baby';
import { build24hDaySegments } from '../utils/stats';

interface Props {
  records: BabyRecord[];
  anchorDate: Date;
  days?: number;
}

export function PatternChart24h({ records, anchorDate, days = 10 }: Props) {
  const [selectedInfo, setSelectedInfo] = useState<string | null>(null);

  const rows = useMemo(
    () => build24hDaySegments(records, days, anchorDate),
    [records, days, anchorDate]
  );

  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24];

  return (
    <div className="app-card rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h3 className="font-bold text-sm">24시간 수면 · 수유 패턴</h3>
          <p className="text-[11px] text-[var(--text-secondary)]">
            막대/점을 터치하면 상세 시간을 볼 수 있어요
          </p>
        </div>
        <div className="flex items-center gap-2.5 text-[10px] font-medium">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#6A61B3]" /> 밤잠
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#5B9BD5]" /> 낮잠
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D8A338]" /> 분유/유축
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D972A8]" /> 모유
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-[#4AA89E]" /> 기저귀
          </span>
        </div>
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
          return (
            <div key={row.date} className="flex items-center gap-2">
              <span className="w-12 text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                {dLabel}
              </span>
              <div className="relative flex-1 h-6 rounded-lg app-subtle overflow-hidden">
                {/* 6h grid lines */}
                {[25, 50, 75].map((pct) => (
                  <div
                    key={pct}
                    className="absolute top-0 bottom-0 w-px bg-[var(--border-subtle)]"
                    style={{ left: `${pct}%` }}
                  />
                ))}

                {/* Sleep blocks first */}
                {row.segments
                  .filter((s) => s.type === 'nap' || s.type === 'night_sleep')
                  .map((seg, i) => {
                    const leftPct = (seg.startMinOfDay / 1440) * 100;
                    const widthPct = Math.max(1.2, ((seg.endMinOfDay - seg.startMinOfDay) / 1440) * 100);
                    return (
                      <button
                        key={`${seg.recordId}_${i}`}
                        type="button"
                        onClick={() =>
                          setSelectedInfo(
                            `${row.date} ${format(parseISO(seg.record.startTime), 'HH:mm')} · ${seg.label}`
                          )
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

                {/* Feeding / Diaper / Solid / Bath markers */}
                {row.segments
                  .filter((s) =>
                    ['breast', 'formula', 'pumped_feeding', 'solid', 'diaper', 'bath'].includes(
                      s.type
                    )
                  )
                  .map((seg, i) => {
                    const leftPct = (seg.startMinOfDay / 1440) * 100;
                    const isDiaper = seg.type === 'diaper';
                    return (
                      <button
                        key={`${seg.recordId}_m_${i}`}
                        type="button"
                        onClick={() =>
                          setSelectedInfo(
                            `${row.date} ${format(parseISO(seg.record.startTime), 'HH:mm')} · ${seg.label}`
                          )
                        }
                        className="absolute rounded-full border border-white/80 dark:border-black/40"
                        style={{
                          left: `calc(${leftPct}% - 4px)`,
                          top: isDiaper ? '13px' : '3px',
                          width: isDiaper ? '6px' : '8px',
                          height: isDiaper ? '6px' : '8px',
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

      {selectedInfo && (
        <div className="text-xs px-3 py-2 rounded-xl app-subtle font-medium text-[var(--accent-primary)]">
          선택됨: {selectedInfo}
        </div>
      )}
    </div>
  );
}
