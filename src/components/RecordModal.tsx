import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Camera, Play, Sun, Trash2, X } from 'lucide-react';
import { db, deleteRecord, saveRecord, upsertLiveTimer } from '../db/database';
import {
  type AmountUnit,
  type BabyRecord,
  type BreastSide,
  type DiaperKind,
  RECORD_META,
  type RecordType,
  STOOL_COLORS,
} from '../types/baby';
import { ActivityIcon } from './ActivityIcon';

interface Props {
  open: boolean;
  initialType: RecordType;
  editingRecord?: BabyRecord | null;
  caregiverId: string;
  caregiverName: string;
  customSlotLabel: string;
  recentSolidTags: string[];
  recommendedBreastSide?: 'left' | 'right' | null;
  lastFormulaMl?: number;
  onClose: () => void;
}

function toDatetimeLocal(iso?: string): string {
  if (!iso) return format(new Date(), "yyyy-MM-dd'T'HH:mm");
  return iso.slice(0, 16);
}

function formatDurationKo(totalMin: number): string {
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0 && mins > 0) return `${hours}시간 ${mins}분`;
  if (hours > 0) return `${hours}시간`;
  return `${mins}분`;
}

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const maxDim = 1024;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export function RecordModal({
  open,
  initialType,
  editingRecord,
  caregiverId,
  caregiverName,
  customSlotLabel,
  recentSolidTags,
  recommendedBreastSide,
  lastFormulaMl,
  onClose,
}: Props) {
  const type = editingRecord?.type ?? initialType;
  const meta = RECORD_META[type];

  const [startLocal, setStartLocal] = useState(toDatetimeLocal(editingRecord?.startTime));
  const [hasEnd, setHasEnd] = useState(Boolean(editingRecord?.endTime || editingRecord?.durationMin));
  const [endLocal, setEndLocal] = useState(toDatetimeLocal(editingRecord?.endTime));
  const [durationMin, setDurationMin] = useState<string>(
    editingRecord?.durationMin !== undefined ? String(editingRecord.durationMin) : ''
  );

  // Feeding / Pumping
  const [breastSide, setBreastSide] = useState<BreastSide>(
    editingRecord?.breastSide ?? recommendedBreastSide ?? 'left'
  );
  const [leftMin, setLeftMin] = useState<string>(
    editingRecord?.leftMin !== undefined ? String(editingRecord.leftMin) : ''
  );
  const [rightMin, setRightMin] = useState<string>(
    editingRecord?.rightMin !== undefined ? String(editingRecord.rightMin) : ''
  );
  const [amountMl, setAmountMl] = useState<string>(
    editingRecord?.amountMl !== undefined
      ? String(editingRecord.amountMl)
      : type === 'formula'
        ? String(lastFormulaMl || 120)
        : type === 'pumped_feeding'
          ? '100'
          : type === 'solid'
            ? '60'
            : type === 'water'
              ? '30'
              : ''
  );
  const [amountUnit, setAmountUnit] = useState<AmountUnit>(editingRecord?.amountUnit ?? 'ml');
  const [leftAmountMl, setLeftAmountMl] = useState<string>(
    editingRecord?.leftAmountMl !== undefined ? String(editingRecord.leftAmountMl) : ''
  );
  const [rightAmountMl, setRightAmountMl] = useState<string>(
    editingRecord?.rightAmountMl !== undefined ? String(editingRecord.rightAmountMl) : ''
  );
  const [foodText, setFoodText] = useState<string>(editingRecord?.foodItems?.join(', ') ?? '');

  // Diaper
  const [diaperType, setDiaperType] = useState<DiaperKind>(editingRecord?.diaperType ?? 'pee');
  const [stoolColor, setStoolColor] = useState<string>(editingRecord?.stoolColor ?? '');

  // Temperature / Growth / Custom
  const [temperatureC, setTemperatureC] = useState<string>(
    editingRecord?.temperatureC !== undefined ? String(editingRecord.temperatureC) : '36.8'
  );
  const [weightKg, setWeightKg] = useState<string>(
    editingRecord?.weightKg !== undefined ? String(editingRecord.weightKg) : ''
  );
  const [heightCm, setHeightCm] = useState<string>(
    editingRecord?.heightCm !== undefined ? String(editingRecord.heightCm) : ''
  );
  const [headCm, setHeadCm] = useState<string>(
    editingRecord?.headCm !== undefined ? String(editingRecord.headCm) : ''
  );
  const [customLabel, setCustomLabel] = useState<string>(
    editingRecord?.customLabel ?? (type === 'custom_a' ? customSlotLabel : '')
  );

  const [memo, setMemo] = useState<string>(editingRecord?.memo ?? '');
  const [photoIds, setPhotoIds] = useState<string[]>(editingRecord?.photoIds ?? []);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const t = editingRecord?.type ?? initialType;
    setStartLocal(toDatetimeLocal(editingRecord?.startTime));
    setHasEnd(Boolean(editingRecord?.endTime || editingRecord?.durationMin));
    setEndLocal(toDatetimeLocal(editingRecord?.endTime));
    setDurationMin(editingRecord?.durationMin !== undefined ? String(editingRecord.durationMin) : '');
    setBreastSide(editingRecord?.breastSide ?? recommendedBreastSide ?? 'left');
    setLeftMin(editingRecord?.leftMin !== undefined ? String(editingRecord.leftMin) : '');
    setRightMin(editingRecord?.rightMin !== undefined ? String(editingRecord.rightMin) : '');
    setAmountMl(
      editingRecord?.amountMl !== undefined
        ? String(editingRecord.amountMl)
        : t === 'formula'
          ? String(lastFormulaMl || 120)
          : t === 'pumped_feeding'
            ? '100'
            : t === 'solid'
              ? '60'
              : t === 'water'
                ? '30'
                : ''
    );
    setAmountUnit(editingRecord?.amountUnit ?? 'ml');
    setLeftAmountMl(editingRecord?.leftAmountMl !== undefined ? String(editingRecord.leftAmountMl) : '');
    setRightAmountMl(
      editingRecord?.rightAmountMl !== undefined ? String(editingRecord.rightAmountMl) : ''
    );
    setFoodText(editingRecord?.foodItems?.join(', ') ?? '');
    setDiaperType(editingRecord?.diaperType ?? 'pee');
    setStoolColor(editingRecord?.stoolColor ?? '');
    setTemperatureC(editingRecord?.temperatureC !== undefined ? String(editingRecord.temperatureC) : '36.8');
    setWeightKg(editingRecord?.weightKg !== undefined ? String(editingRecord.weightKg) : '');
    setHeightCm(editingRecord?.heightCm !== undefined ? String(editingRecord.heightCm) : '');
    setHeadCm(editingRecord?.headCm !== undefined ? String(editingRecord.headCm) : '');
    setCustomLabel(editingRecord?.customLabel ?? (t === 'custom_a' ? customSlotLabel : ''));
    setMemo(editingRecord?.memo ?? '');
    const pids = editingRecord?.photoIds ?? [];
    setPhotoIds(pids);
    if (pids.length > 0) {
      db.photos.get(pids[0]).then((p) => setPhotoPreviewUrl(p?.dataUrl ?? null));
    } else {
      setPhotoPreviewUrl(null);
    }
  }, [open, editingRecord, initialType, customSlotLabel, recommendedBreastSide, lastFormulaMl]);

  if (!open) return null;

  const isSleep = type === 'nap' || type === 'night_sleep';

  const computedEndDiffMin =
    hasEnd && startLocal && endLocal
      ? Math.round(
          (new Date(`${endLocal}:00`).getTime() - new Date(`${startLocal}:00`).getTime()) / 60000
        )
      : null;

  const handleSetEndNow = () => {
    setHasEnd(true);
    setEndLocal(toDatetimeLocal());
    setDurationMin('');
  };

  const supportsTimer =
    !editingRecord &&
    (type === 'breast' ||
      type === 'nap' ||
      type === 'night_sleep' ||
      type === 'pumping' ||
      type === 'tummy_time');

  const handleStartTimer = async (side?: 'left' | 'right') => {
    const nowIso = new Date().toISOString();
    const timerType = type as 'breast' | 'nap' | 'night_sleep' | 'pumping' | 'tummy_time';
    const activeSide = timerType === 'breast' ? side ?? recommendedBreastSide ?? 'left' : undefined;
    await upsertLiveTimer({
      id: `timer_${caregiverId}_${timerType}`,
      type: timerType,
      startedAt: nowIso,
      accumulatedPausedMs: 0,
      activeSide,
      sideOrder: activeSide ? [activeSide] : undefined,
      leftMs: 0,
      rightMs: 0,
      sideStartedAt: activeSide ? nowIso : undefined,
      caregiverId,
      caregiverName,
      updatedAt: nowIso,
    });
    onClose();
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await compressImageToDataUrl(file);
    const id = `photo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`;
    await db.photos.put({
      id,
      dataUrl,
      mimeType: 'image/jpeg',
      updatedAt: new Date().toISOString(),
    });
    setPhotoIds([id]);
    setPhotoPreviewUrl(dataUrl);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const startIso = `${startLocal}:00`;
    let endIso: string | undefined;
    let durNum = durationMin ? parseInt(durationMin, 10) : undefined;

    if (hasEnd && endLocal) {
      endIso = `${endLocal}:00`;
      const diff = Math.round(
        (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000
      );
      if (diff >= 0) durNum = diff;
    }

    // Auto sum pumping left+right amounts if total omitted
    let totalAmt = amountMl ? parseFloat(amountMl) : undefined;
    const lAmt = leftAmountMl ? parseFloat(leftAmountMl) : undefined;
    const rAmt = rightAmountMl ? parseFloat(rightAmountMl) : undefined;
    if (type === 'pumping' && totalAmt === undefined && (lAmt || rAmt)) {
      totalAmt = (lAmt ?? 0) + (rAmt ?? 0);
    }

    // Auto sum breast left+right min if total omitted
    const lMin = leftMin ? parseInt(leftMin, 10) : undefined;
    const rMin = rightMin ? parseInt(rightMin, 10) : undefined;
    if (type === 'breast' && durNum === undefined && (lMin || rMin)) {
      durNum = (lMin ?? 0) + (rMin ?? 0);
    }

    const foodItems =
      type === 'solid' && foodText.trim()
        ? foodText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

    const record: BabyRecord = {
      id: editingRecord?.id ?? crypto.randomUUID(),
      type,
      startTime: startIso,
      endTime: endIso,
      durationMin: durNum,
      breastSide: type === 'breast' ? breastSide : undefined,
      leftMin: lMin,
      rightMin: rMin,
      amountMl: totalAmt,
      amountUnit: type === 'solid' ? amountUnit : totalAmt !== undefined ? 'ml' : undefined,
      leftAmountMl: lAmt,
      rightAmountMl: rAmt,
      foodItems,
      diaperType: type === 'diaper' ? diaperType : undefined,
      stoolColor:
        type === 'diaper' && (diaperType === 'poop' || diaperType === 'both') && stoolColor
          ? stoolColor
          : undefined,
      temperatureC: type === 'temperature' && temperatureC ? parseFloat(temperatureC) : undefined,
      weightKg: type === 'growth' && weightKg ? parseFloat(weightKg) : undefined,
      heightCm: type === 'growth' && heightCm ? parseFloat(heightCm) : undefined,
      headCm: type === 'growth' && headCm ? parseFloat(headCm) : undefined,
      customLabel: customLabel.trim() || undefined,
      memo: memo.trim() || undefined,
      photoIds: photoIds.length > 0 ? photoIds : undefined,
      createdAt: editingRecord?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: editingRecord?.createdBy ?? caregiverName,
      importHash: editingRecord?.importHash,
    };

    await saveRecord(record);
    onClose();
  };

  const handleDelete = async () => {
    if (!editingRecord) return;
    await deleteRecord(editingRecord.id);
    onClose();
  };

  const toggleFoodTag = (tag: string) => {
    const cur = foodText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (cur.includes(tag)) {
      setFoodText(cur.filter((t) => t !== tag).join(', '));
    } else {
      setFoodText([...cur, tag].join(', '));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[2px]">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl app-card shadow-2xl p-5 space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className="w-10 h-10 rounded-2xl flex items-center justify-center"
              style={{ backgroundColor: `${meta.color}20` }}
            >
              <ActivityIcon type={type} size={22} />
            </div>
            <div>
              <h2 className="text-lg font-bold">
                {type === 'custom_a' ? customSlotLabel || meta.label : meta.label}{' '}
                {editingRecord ? '수정' : '기록'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                저장 즉시 로컬에 0ms 반영되며 드라이브로 동기화됩니다
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full app-subtle hover:opacity-80"
          >
            <X size={18} />
          </button>
        </div>

        {/* Live timer launcher */}
        {supportsTimer && (
          <div className="p-3 rounded-2xl app-subtle flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              지금 바로 시작하시나요?
            </span>
            {type === 'breast' ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleStartTimer('left')}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white shadow-sm"
                  style={{ backgroundColor: meta.color }}
                >
                  <Play size={12} fill="currentColor" /> 왼쪽 타이머
                </button>
                <button
                  type="button"
                  onClick={() => handleStartTimer('right')}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white shadow-sm"
                  style={{ backgroundColor: meta.color }}
                >
                  <Play size={12} fill="currentColor" /> 오른쪽 타이머
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleStartTimer()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white shadow-sm"
                style={{ backgroundColor: meta.color }}
              >
                <Play size={12} fill="currentColor" /> 라이브 타이머 시작
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          {isSleep && (
            <div className="p-3 rounded-2xl app-subtle flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-secondary)]">
                  수면 종료 입력
                </p>
                {hasEnd && endLocal ? (
                  <p className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                    기상 시각: {endLocal.slice(11, 16)}
                    {computedEndDiffMin !== null && computedEndDiffMin >= 0
                      ? ` · 총 ${formatDurationKo(computedEndDiffMin)}`
                      : ''}
                  </p>
                ) : (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    누르면 종료 시각을 현재로 채웁니다
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleSetEndNow}
                className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white shadow-sm active:scale-[0.98] transition"
                style={{ backgroundColor: meta.color }}
              >
                <Sun size={14} /> 지금 일어났어요
              </button>
            </div>
          )}

          {/* Time selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">시작 시각</span>
                <button
                  type="button"
                  onClick={() => setStartLocal(toDatetimeLocal())}
                  className="px-2 py-0.5 rounded-md text-[11px] font-semibold app-subtle border border-[var(--border-subtle)] hover:opacity-80"
                >
                  지금
                </button>
              </div>
              <input
                type="datetime-local"
                value={startLocal}
                onChange={(e) => setStartLocal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                required
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  종료 / 소요시간
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSetEndNow}
                    className="px-2 py-0.5 rounded-md text-[11px] font-semibold text-white hover:opacity-90"
                    style={{ backgroundColor: meta.color }}
                  >
                    지금
                  </button>
                  <label className="flex items-center gap-1 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasEnd}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setHasEnd(checked);
                        if (checked && !editingRecord?.endTime && !hasEnd) {
                          setEndLocal(toDatetimeLocal());
                        }
                      }}
                      className="accent-[var(--accent-primary)]"
                    />
                    종료 시각
                  </label>
                </div>
              </div>
              {hasEnd ? (
                <>
                  <input
                    type="datetime-local"
                    value={endLocal}
                    onChange={(e) => setEndLocal(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                  {computedEndDiffMin !== null && !Number.isNaN(computedEndDiffMin) && (
                    <p
                      className={`text-[11px] font-medium ${
                        computedEndDiffMin < 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {computedEndDiffMin >= 0
                        ? `총 ${formatDurationKo(computedEndDiffMin)}`
                        : '종료 시각이 시작 시각보다 빠릅니다'}
                    </p>
                  )}
                </>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    placeholder="소요시간 (선택)"
                    value={durationMin}
                    onChange={(e) => setDurationMin(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                  <span className="text-xs text-[var(--text-secondary)] shrink-0">분</span>
                </div>
              )}
            </div>
          </div>

          {/* Breastfeeding fields */}
          {type === 'breast' && (
            <div className="space-y-3">
              <div>
                <span className="text-xs font-semibold text-[var(--text-secondary)] block mb-1.5">
                  수유 방향
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['left', '왼쪽'],
                      ['right', '오른쪽'],
                      ['both', '양쪽'],
                      ['left_then_right', '좌 → 우'],
                      ['right_then_left', '우 → 좌'],
                    ] as [BreastSide, string][]
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setBreastSide(val)}
                      className={`py-2 px-2 rounded-xl text-xs font-semibold border transition ${
                        breastSide === val
                          ? 'text-white border-transparent'
                          : 'app-subtle border-[var(--border-subtle)]'
                      }`}
                      style={breastSide === val ? { backgroundColor: meta.color } : undefined}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">왼쪽 시간(분)</span>
                  <input
                    type="number"
                    min={0}
                    value={leftMin}
                    onChange={(e) => setLeftMin(e.target.value)}
                    placeholder="예: 12"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">오른쪽 시간(분)</span>
                  <input
                    type="number"
                    min={0}
                    value={rightMin}
                    onChange={(e) => setRightMin(e.target.value)}
                    placeholder="예: 14"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Formula, Pumped Feeding & Water */}
          {(type === 'formula' || type === 'pumped_feeding' || type === 'water') && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {type === 'water' ? '음수량 (ml)' : '수유량 (ml)'}
                </span>
                <span className="text-lg font-extrabold" style={{ color: meta.color }}>
                  {amountMl || 0} ml
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAmountMl(String(Math.max(0, (parseInt(amountMl || '0', 10) || 0) - 10)))}
                  className="px-3 py-2 rounded-xl app-subtle text-sm font-bold"
                >
                  -10
                </button>
                <input
                  type="number"
                  min={0}
                  step={5}
                  value={amountMl}
                  onChange={(e) => setAmountMl(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-center font-bold text-base"
                />
                <button
                  type="button"
                  onClick={() => setAmountMl(String((parseInt(amountMl || '0', 10) || 0) + 10))}
                  className="px-3 py-2 rounded-xl app-subtle text-sm font-bold"
                >
                  +10
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(type === 'water'
                  ? [10, 20, 30, 40, 50, 60, 80, 100, 120]
                  : [60, 80, 100, 120, 140, 150, 160, 180, 200]
                ).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setAmountMl(String(v))}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                      amountMl === String(v)
                        ? 'text-white border-transparent'
                        : 'app-subtle border-[var(--border-subtle)]'
                    }`}
                    style={amountMl === String(v) ? { backgroundColor: meta.color } : undefined}
                  >
                    {v}ml
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Pumping */}
          {type === 'pumping' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">왼쪽(ml)</span>
                  <input
                    type="number"
                    min={0}
                    value={leftAmountMl}
                    onChange={(e) => setLeftAmountMl(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">오른쪽(ml)</span>
                  <input
                    type="number"
                    min={0}
                    value={rightAmountMl}
                    onChange={(e) => setRightAmountMl(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">총 양(ml)</span>
                  <input
                    type="number"
                    min={0}
                    value={amountMl}
                    onChange={(e) => setAmountMl(e.target.value)}
                    placeholder="자동합산"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">왼쪽 시간(분)</span>
                  <input
                    type="number"
                    min={0}
                    value={leftMin}
                    onChange={(e) => setLeftMin(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-secondary)]">오른쪽 시간(분)</span>
                  <input
                    type="number"
                    min={0}
                    value={rightMin}
                    onChange={(e) => setRightMin(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Solid food */}
          {type === 'solid' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={amountMl}
                  onChange={(e) => setAmountMl(e.target.value)}
                  placeholder="섭취량"
                  className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm font-bold"
                />
                <div className="flex rounded-xl overflow-hidden border border-[var(--border-subtle)]">
                  {(['ml', 'g'] as AmountUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setAmountUnit(u)}
                      className={`px-3.5 py-2 text-xs font-bold ${
                        amountUnit === u ? 'text-white' : 'app-subtle'
                      }`}
                      style={amountUnit === u ? { backgroundColor: meta.color } : undefined}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  이유식 재료/메뉴 (쉼표 구분)
                </span>
                <input
                  type="text"
                  value={foodText}
                  onChange={(e) => setFoodText(e.target.value)}
                  placeholder="예: 소고기, 미음, 단호박"
                  className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                />
              </label>
              {recentSolidTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {recentSolidTags.map((tag) => {
                    const active = foodText
                      .split(',')
                      .map((s) => s.trim())
                      .includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleFoodTag(tag)}
                        className={`px-2.5 py-1 rounded-full text-xs border transition ${
                          active
                            ? 'text-white border-transparent font-semibold'
                            : 'app-subtle border-[var(--border-subtle)]'
                        }`}
                        style={active ? { backgroundColor: meta.color } : undefined}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Diaper */}
          {type === 'diaper' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['pee', '💧 소변'],
                    ['poop', '💩 대변'],
                    ['both', '💧💩 둘다'],
                  ] as [DiaperKind, string][]
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setDiaperType(val)}
                    className={`py-2.5 rounded-xl text-sm font-bold border transition ${
                      diaperType === val
                        ? 'text-white border-transparent'
                        : 'app-subtle border-[var(--border-subtle)]'
                    }`}
                    style={diaperType === val ? { backgroundColor: meta.color } : undefined}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {(diaperType === 'poop' || diaperType === 'both') && (
                <div>
                  <span className="text-xs font-semibold text-[var(--text-secondary)] block mb-1.5">
                    배변색 선택
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {STOOL_COLORS.map((c) => {
                      const selected = stoolColor === c.hex;
                      return (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => setStoolColor(selected ? '' : c.hex)}
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-xl border text-xs font-medium transition ${
                            selected
                              ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/30'
                              : 'border-[var(--border-subtle)] app-subtle'
                          }`}
                        >
                          <span
                            className="w-4 h-4 rounded-full shrink-0 border border-black/15"
                            style={{ backgroundColor: c.hex }}
                          />
                          <span className="truncate">{c.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Temperature */}
          {type === 'temperature' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">체온 (°C)</span>
                <span
                  className={`text-xl font-extrabold ${
                    parseFloat(temperatureC || '0') >= 37.5 ? 'text-rose-500' : ''
                  }`}
                >
                  {temperatureC || '36.8'} °C{' '}
                  {parseFloat(temperatureC || '0') >= 37.5 && (
                    <span className="text-xs font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full">
                      발열 주의
                    </span>
                  )}
                </span>
              </div>
              <input
                type="range"
                min={35.5}
                max={40.5}
                step={0.1}
                value={temperatureC || '36.8'}
                onChange={(e) => setTemperatureC(e.target.value)}
                className="w-full accent-rose-500"
              />
              <input
                type="number"
                step={0.1}
                min={34}
                max={42}
                value={temperatureC}
                onChange={(e) => setTemperatureC(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
              />
            </div>
          )}

          {/* Growth */}
          {type === 'growth' && (
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">몸무게(kg)</span>
                <input
                  type="number"
                  step={0.01}
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">키(cm)</span>
                <input
                  type="number"
                  step={0.1}
                  value={heightCm}
                  onChange={(e) => setHeightCm(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-[var(--text-secondary)]">머리둘레(cm)</span>
                <input
                  type="number"
                  step={0.1}
                  value={headCm}
                  onChange={(e) => setHeadCm(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
                />
              </label>
            </div>
          )}

          {/* Custom / Play / Medication / Other label */}
          {(type === 'custom_a' || type === 'play' || type === 'medication' || type === 'other') && (
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                항목 이름
              </span>
              <input
                type="text"
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder={
                  type === 'custom_a'
                    ? '예: 안약, 비타민D'
                    : type === 'play'
                      ? '예: 모빌, 책읽기'
                      : '예: 눈 마사지, 되집기 성공'
                }
                className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm"
              />
            </label>
          )}

          {/* Memo & Photo */}
          <div className="space-y-2">
            <textarea
              rows={2}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="메모 (특이사항, 컨디션 등)"
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-sm resize-none"
            />
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl app-subtle text-xs font-semibold cursor-pointer hover:opacity-80">
                <Camera size={14} /> 사진 첨부
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </label>
              {photoPreviewUrl && (
                <div className="relative">
                  <img
                    src={photoPreviewUrl}
                    alt="첨부"
                    className="w-12 h-12 rounded-xl object-cover border border-[var(--border-subtle)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoIds([]);
                      setPhotoPreviewUrl(null);
                    }}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center text-[10px]"
                  >
                    ✕
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 pt-2">
            {editingRecord && (
              <button
                type="button"
                onClick={handleDelete}
                className="px-3.5 py-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 font-bold text-sm flex items-center gap-1"
              >
                <Trash2 size={16} /> 삭제
              </button>
            )}
            <button
              type="submit"
              className="flex-1 py-3 rounded-2xl text-white font-bold text-sm shadow-md hover:opacity-95 transition"
              style={{ backgroundColor: meta.color }}
            >
              {editingRecord ? '수정 완료' : '저장하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
