import { type BabyRecord, RECORD_META, stoolColorLabel } from '../types/baby';
import { describeRecordShort, formatTimeAmPm } from '../utils/stats';
import { ActivityIcon } from './ActivityIcon';

interface Props {
  record: BabyRecord;
  customSlotLabel: string;
  onSelect: (rec: BabyRecord) => void;
}

export function RecordRow({ record, customSlotLabel, onSelect }: Props) {
  const meta = RECORD_META[record.type];
  const label = record.type === 'custom_a' ? customSlotLabel || meta.label : meta.label;
  const desc = describeRecordShort(record);

  return (
    <button
      type="button"
      onClick={() => onSelect(record)}
      className="w-full text-left flex items-center gap-3 px-3.5 py-2.5 rounded-2xl app-card hover:border-[var(--accent-lavender)] transition active:scale-[0.99]"
    >
      <div
        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ backgroundColor: `${meta.color}1C` }}
      >
        <ActivityIcon type={record.type} size={18} />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-sm">{label}</span>
          <span className="text-xs text-[var(--text-secondary)] truncate">{desc}</span>
          {record.stoolColor && (
            <span
              className="w-3 h-3 rounded-full shrink-0 border border-black/15"
              style={{ backgroundColor: record.stoolColor }}
              title={stoolColorLabel(record.stoolColor)}
            />
          )}
          {record.photoIds && record.photoIds.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-200">
              사진
            </span>
          )}
        </div>
        {record.memo && (
          <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">{record.memo}</p>
        )}
      </div>

      <div className="text-right shrink-0">
        <div className="text-xs font-semibold tabular-nums">{formatTimeAmPm(record.startTime)}</div>
        {record.endTime && (
          <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
            ~ {formatTimeAmPm(record.endTime)}
          </div>
        )}
      </div>
    </button>
  );
}
