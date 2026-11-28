import { useMemo, useState } from 'react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  format,
  getDay,
  parseISO,
  startOfMonth,
  subMonths,
} from 'date-fns';
import { ko } from 'date-fns/locale';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import {
  type BabyProfile,
  type BabyRecord,
  QUICK_GRID_ORDER,
  RECORD_META,
  type RecordType,
} from '../types/baby';
import { activeRecords, dateKey, formatDateKorean } from '../utils/stats';
import { RecordRow } from '../components/RecordRow';

interface Props {
  profile: BabyProfile;
  records: BabyRecord[];
  onEditRecord: (rec: BabyRecord) => void;
}

export function TimelineTab({ profile, records, onEditRecord }: Props) {
  const active = useMemo(
    () => activeRecords(records).sort((a, b) => b.startTime.localeCompare(a.startTime)),
    [records]
  );

  const defaultMonth = useMemo(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    if (active.some((r) => dateKey(r.startTime) === todayStr)) return new Date();
    if (active.length > 0) return parseISO(active[0].startTime);
    return new Date();
  }, [active]);

  const [viewMonth, setViewMonth] = useState<Date>(defaultMonth);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [filterType, setFilterType] = useState<RecordType | 'all'>('all');
  const [query, setQuery] = useState('');

  const datesWithRecords = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of active) {
      const dk = dateKey(r.startTime);
      map.set(dk, (map.get(dk) ?? 0) + 1);
    }
    return map;
  }, [active]);

  const monthDays = useMemo(() => {
    const start = startOfMonth(viewMonth);
    const end = endOfMonth(viewMonth);
    return {
      leadingBlanks: getDay(start),
      days: eachDayOfInterval({ start, end }),
    };
  }, [viewMonth]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return active.filter((r) => {
      if (selectedDate && dateKey(r.startTime) !== selectedDate) return false;
      if (filterType !== 'all' && r.type !== filterType) return false;
      if (q) {
        const haystack = [
          RECORD_META[r.type].label,
          r.memo,
          r.customLabel,
          ...(r.foodItems ?? []),
          r.createdBy,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [active, selectedDate, filterType, query]);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, BabyRecord[]>();
    for (const r of filtered.slice(0, 300)) {
      const dk = dateKey(r.startTime);
      const arr = map.get(dk) ?? [];
      arr.push(r);
      map.set(dk, arr);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="space-y-3.5 pb-4">
      {/* Search Bar */}
      <div className="flex items-center gap-2 app-card rounded-2xl px-3.5 py-2.5">
        <Search size={16} className="text-[var(--text-secondary)] shrink-0" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="메모, 이유식 재료(단호박, 소고기), 항목 검색..."
          className="flex-1 bg-transparent text-sm outline-none"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} className="p-1">
            <X size={14} />
          </button>
        )}
      </div>

      {/* Compact Month Calendar */}
      <div className="app-card rounded-2xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setViewMonth((d) => subMonths(d, 1))}
            className="p-1.5 rounded-xl app-subtle"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm">
              {format(viewMonth, 'yyyy년 M월', { locale: ko })}
            </span>
            {selectedDate && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="text-[11px] px-2 py-0.5 rounded-full app-subtle text-[var(--accent-primary)] font-semibold"
              >
                전체 날짜 보기
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setViewMonth((d) => addMonths(d, 1))}
            className="p-1.5 rounded-xl app-subtle"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="grid grid-cols-7 text-center text-[10px] font-semibold text-[var(--text-secondary)]">
          {['일', '월', '화', '수', '목', '금', '토'].map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {Array.from({ length: monthDays.leadingBlanks }).map((_, i) => (
            <div key={`blank_${i}`} />
          ))}
          {monthDays.days.map((d) => {
            const dk = format(d, 'yyyy-MM-dd');
            const count = datesWithRecords.get(dk) ?? 0;
            const isSel = selectedDate === dk;
            return (
              <button
                key={dk}
                type="button"
                onClick={() => setSelectedDate(isSel ? '' : dk)}
                className={`relative py-1.5 rounded-xl text-xs font-semibold transition ${
                  isSel
                    ? 'text-white font-bold'
                    : count > 0
                      ? 'hover:bg-[var(--bg-subtle)]'
                      : 'text-[var(--text-secondary)] opacity-50'
                }`}
                style={isSel ? { backgroundColor: 'var(--accent-primary)' } : undefined}
              >
                {d.getDate()}
                {count > 0 && !isSel && (
                  <span className="block w-1 h-1 rounded-full mx-auto mt-0.5 bg-[var(--accent-primary)]" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Category Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        <button
          type="button"
          onClick={() => setFilterType('all')}
          className={`px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 border ${
            filterType === 'all'
              ? 'text-white border-transparent'
              : 'app-card border-[var(--border-subtle)]'
          }`}
          style={filterType === 'all' ? { backgroundColor: 'var(--accent-primary)' } : undefined}
        >
          전체 ({active.length.toLocaleString()})
        </button>
        {QUICK_GRID_ORDER.map((t) => {
          const meta = RECORD_META[t];
          const label = t === 'custom_a' ? profile.customSlotLabel || meta.shortLabel : meta.shortLabel;
          const activeChip = filterType === t;
          return (
            <button
              key={t}
              type="button"
              onClick={() => setFilterType(activeChip ? 'all' : t)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 border ${
                activeChip ? 'text-white border-transparent' : 'app-card border-[var(--border-subtle)]'
              }`}
              style={activeChip ? { backgroundColor: meta.color } : undefined}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Results list */}
      <div className="space-y-4">
        {groupedByDay.length === 0 ? (
          <div className="app-card rounded-2xl p-6 text-center text-xs text-[var(--text-secondary)]">
            조건에 맞는 기록이 없습니다.
          </div>
        ) : (
          groupedByDay.map(([day, list]) => (
            <div key={day} className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-[var(--text-secondary)]">
                  {formatDateKorean(day)}
                </span>
                <span className="text-[11px] text-[var(--text-secondary)]">{list.length}건</span>
              </div>
              <div className="space-y-1.5">
                {list.map((rec) => (
                  <RecordRow
                    key={rec.id}
                    record={rec}
                    customSlotLabel={profile.customSlotLabel}
                    onSelect={onEditRecord}
                  />
                ))}
              </div>
            </div>
          ))
        )}
        {filtered.length > 300 && (
          <p className="text-center text-[11px] text-[var(--text-secondary)]">
            상위 300건만 표시 중입니다 (총 {filtered.length.toLocaleString()}건). 날짜나 검색어로 좁혀보세요.
          </p>
        )}
      </div>
    </div>
  );
}
