import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { Pause, Play, Square, ArrowLeftRight } from 'lucide-react';
import { clearLiveTimer, saveRecord, upsertLiveTimer } from '../db/database';
import { type BabyRecord, type BreastSide, type LiveTimer, RECORD_META } from '../types/baby';
import { ActivityIcon } from './ActivityIcon';

interface Props {
  timers: LiveTimer[];
  caregiverId: string;
  onSavedRecord?: (rec: BabyRecord) => void;
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function computeElapsed(t: LiveTimer, nowMs: number): {
  totalMs: number;
  leftMs: number;
  rightMs: number;
} {
  const startMs = new Date(t.startedAt).getTime();
  const effectiveNow = t.pausedAt ? new Date(t.pausedAt).getTime() : nowMs;
  const totalMs = Math.max(0, effectiveNow - startMs - t.accumulatedPausedMs);

  let leftMs = t.leftMs;
  let rightMs = t.rightMs;
  if (t.type === 'breast' && t.activeSide && t.sideStartedAt && !t.pausedAt) {
    const delta = Math.max(0, nowMs - new Date(t.sideStartedAt).getTime());
    if (t.activeSide === 'left') leftMs += delta;
    else rightMs += delta;
  }
  return { totalMs, leftMs, rightMs };
}

export function LiveTimerBanner({ timers, caregiverId, onSavedRecord }: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (timers.length === 0) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timers.length]);

  if (timers.length === 0) return null;

  const handleTogglePause = async (t: LiveTimer) => {
    const now = new Date();
    if (t.pausedAt) {
      const pauseDuration = Math.max(0, now.getTime() - new Date(t.pausedAt).getTime());
      await upsertLiveTimer({
        ...t,
        pausedAt: undefined,
        accumulatedPausedMs: t.accumulatedPausedMs + pauseDuration,
        sideStartedAt: t.activeSide ? now.toISOString() : undefined,
      });
    } else {
      // Freeze active side ms into leftMs/rightMs
      let leftMs = t.leftMs;
      let rightMs = t.rightMs;
      if (t.type === 'breast' && t.activeSide && t.sideStartedAt) {
        const delta = Math.max(0, now.getTime() - new Date(t.sideStartedAt).getTime());
        if (t.activeSide === 'left') leftMs += delta;
        else rightMs += delta;
      }
      await upsertLiveTimer({
        ...t,
        pausedAt: now.toISOString(),
        leftMs,
        rightMs,
        sideStartedAt: undefined,
      });
    }
  };

  const handleSwitchSide = async (t: LiveTimer, nextSide: 'left' | 'right') => {
    if (t.type !== 'breast' || t.activeSide === nextSide) return;
    const now = new Date();
    let leftMs = t.leftMs;
    let rightMs = t.rightMs;
    if (!t.pausedAt && t.activeSide && t.sideStartedAt) {
      const delta = Math.max(0, now.getTime() - new Date(t.sideStartedAt).getTime());
      if (t.activeSide === 'left') leftMs += delta;
      else rightMs += delta;
    }
    const order = [...(t.sideOrder ?? [])];
    if (!order.includes(nextSide)) order.push(nextSide);
    await upsertLiveTimer({
      ...t,
      activeSide: nextSide,
      sideOrder: order,
      leftMs,
      rightMs,
      pausedAt: undefined,
      sideStartedAt: now.toISOString(),
    });
  };

  const handleStopAndSave = async (t: LiveTimer) => {
    const now = new Date();
    const { totalMs, leftMs, rightMs } = computeElapsed(t, now.getTime());
    const startLocal = format(new Date(t.startedAt), "yyyy-MM-dd'T'HH:mm:00");
    const endLocal = format(now, "yyyy-MM-dd'T'HH:mm:00");
    const durationMin = Math.max(1, Math.round(totalMs / 60000));

    let breastSide: BreastSide | undefined;
    let leftMin: number | undefined;
    let rightMin: number | undefined;
    if (t.type === 'breast') {
      leftMin = Math.round(leftMs / 60000);
      rightMin = Math.round(rightMs / 60000);
      const ord = t.sideOrder ?? [];
      if (ord.length >= 2) {
        breastSide = ord[0] === 'left' ? 'left_then_right' : 'right_then_left';
      } else if (ord[0] === 'left' || (leftMin > 0 && rightMin === 0)) {
        breastSide = 'left';
      } else if (ord[0] === 'right' || (rightMin > 0 && leftMin === 0)) {
        breastSide = 'right';
      } else {
        breastSide = 'both';
      }
    }

    const rec: BabyRecord = {
      id: crypto.randomUUID(),
      type: t.type,
      startTime: startLocal,
      endTime: endLocal,
      durationMin,
      breastSide,
      leftMin,
      rightMin,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      createdBy: t.caregiverName || caregiverId,
    };
    await saveRecord(rec);
    await clearLiveTimer(t.id);
    onSavedRecord?.(rec);
  };

  return (
    <div className="space-y-2">
      {timers.map((t) => {
        const meta = RECORD_META[t.type];
        const { totalMs, leftMs, rightMs } = computeElapsed(t, nowMs);
        const isPartner = t.caregiverId !== caregiverId;

        return (
          <div
            key={t.id}
            className="rounded-2xl p-3.5 shadow-sm border transition-all"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: meta.color,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 animate-pulse"
                  style={{ backgroundColor: `${meta.color}22` }}
                >
                  <ActivityIcon type={t.type} size={20} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm">{meta.label} 진행 중</span>
                    {isPartner && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-200 font-medium">
                        {t.caregiverName}
                      </span>
                    )}
                    {t.pausedAt && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-200">
                        일시정지
                      </span>
                    )}
                  </div>
                  <div className="text-xl font-extrabold tracking-tight tabular-nums" style={{ color: meta.color }}>
                    {formatClock(totalMs)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleTogglePause(t)}
                  className="p-2.5 rounded-xl app-subtle hover:opacity-80 transition"
                  title={t.pausedAt ? '재개' : '일시정지'}
                >
                  {t.pausedAt ? <Play size={16} /> : <Pause size={16} />}
                </button>
                <button
                  type="button"
                  onClick={() => handleStopAndSave(t)}
                  className="flex items-center gap-1 px-3 py-2 rounded-xl text-white text-xs font-bold shadow-sm hover:opacity-90 transition"
                  style={{ backgroundColor: meta.color }}
                >
                  <Square size={13} fill="currentColor" />
                  종료·저장
                </button>
              </div>
            </div>

            {t.type === 'breast' && (
              <div className="mt-2.5 pt-2.5 border-t border-[var(--border-subtle)] grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSwitchSide(t, 'left')}
                  className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                    t.activeSide === 'left'
                      ? 'border-pink-400 bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-200'
                      : 'border-[var(--border-subtle)] app-subtle'
                  }`}
                >
                  <span>왼쪽 {t.activeSide === 'left' ? '●' : ''}</span>
                  <span className="tabular-nums font-bold">{formatClock(leftMs)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchSide(t, 'right')}
                  className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                    t.activeSide === 'right'
                      ? 'border-pink-400 bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-200'
                      : 'border-[var(--border-subtle)] app-subtle'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    <ArrowLeftRight size={11} /> 오른쪽 {t.activeSide === 'right' ? '●' : ''}
                  </span>
                  <span className="tabular-nums font-bold">{formatClock(rightMs)}</span>
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
