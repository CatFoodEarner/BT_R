import { format } from 'date-fns';
import type { BabyRecord, LiveTimer, RecordType } from '../types/baby';

export const SLEEP_RECORD_TYPES: ReadonlySet<RecordType> = new Set<RecordType>([
  'nap',
  'night_sleep',
]);

const SLEEP_START_RE = /(?:시작|진행중|잠듬|잠듦|재움)(?:\s|$)/;
const SLEEP_END_RE =
  /(?:종료|끝남|끝났|끝(?:\s|$)|기상|일어남|일어났|잠\s*깸|잠\s*깼|깸(?:\s|$)|깼음|깼어|깼다|마침)/;
const BOILERPLATE_MEMO_TOKEN_RE = /^(시작|진행중|잠듬|잠듦|종료|끝|끝남|기상|일어남|완료)$/;

export function isSleepStartText(text: string): boolean {
  return SLEEP_START_RE.test(text) || /시작만/.test(text);
}

export function isSleepEndText(text: string): boolean {
  return SLEEP_END_RE.test(text);
}

export function detectExplicitSleepKind(text: string): 'nap' | 'night_sleep' | null {
  if (/밤잠|야간\s*수면/.test(text)) return 'night_sleep';
  if (/낮잠/.test(text)) return 'nap';
  return null;
}

export function stripSleepStateBoilerplate(memo?: string): string | undefined {
  if (!memo) return undefined;
  const kept = memo
    .split('·')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !BOILERPLATE_MEMO_TOKEN_RE.test(part));
  return kept.length > 0 ? kept.join(' · ') : undefined;
}

function mergeCleanMemos(existingMemo?: string, incomingMemo?: string): string | undefined {
  const a = stripSleepStateBoilerplate(existingMemo);
  const b = stripSleepStateBoilerplate(incomingMemo);
  if (!a) return b;
  if (!b) return a;
  if (a === b || a.includes(b)) return a;
  if (b.includes(a)) return b;
  return `${a} · ${b}`;
}

export function nextDeterministicUpdatedAt(
  existingUpdatedAt: string | undefined,
  incomingUpdatedAt: string
): string {
  const incomingMs = Date.parse(incomingUpdatedAt);
  const safeIncoming = Number.isNaN(incomingMs) ? Date.now() : incomingMs;
  const existingMs = existingUpdatedAt ? Date.parse(existingUpdatedAt) : NaN;
  if (!Number.isNaN(existingMs)) {
    return new Date(Math.max(existingMs + 1000, safeIncoming)).toISOString();
  }
  return new Date(safeIncoming).toISOString();
}

export interface ResolveSleepInboxParams {
  parsed: BabyRecord;
  rawText: string;
  hasExplicitEnd: boolean;
  existingRecords: BabyRecord[];
  activeTimers?: LiveTimer[];
  caregiverId?: string;
  maxOpenHours?: number;
}

export type ResolveSleepInboxOutcome =
  | { kind: 'insert'; record: BabyRecord }
  | { kind: 'update'; record: BabyRecord }
  | { kind: 'insert_and_clear_timer'; record: BabyRecord; clearedTimerId: string }
  | { kind: 'noop_duplicate' };

export function resolveSleepInboxRecord(
  params: ResolveSleepInboxParams
): ResolveSleepInboxOutcome {
  const {
    parsed,
    rawText,
    hasExplicitEnd,
    existingRecords,
    activeTimers = [],
    caregiverId,
    maxOpenHours = 18,
  } = params;

  if (!SLEEP_RECORD_TYPES.has(parsed.type)) {
    return { kind: 'insert', record: parsed };
  }

  // Branch A: sleep-end intent without an explicit start~end range
  if (!hasExplicitEnd && isSleepEndText(rawText) && !isSleepStartText(rawText)) {
    const endIso = parsed.startTime;
    const endMs = new Date(endIso).getTime();
    if (Number.isNaN(endMs)) {
      return {
        kind: 'insert',
        record: { ...parsed, endTime: undefined, durationMin: undefined },
      };
    }

    const specifiedKind = detectExplicitSleepKind(rawText);
    const maxOpenMs = maxOpenHours * 3600_000;
    const matchesKind = (t: RecordType) =>
      SLEEP_RECORD_TYPES.has(t) && (specifiedKind === null || t === specifiedKind);

    const matchingRecent = existingRecords
      .filter((r) => {
        if (r.deletedAt || !matchesKind(r.type)) return false;
        const startMs = new Date(r.startTime).getTime();
        return !Number.isNaN(startMs) && startMs <= endMs && endMs - startMs <= maxOpenMs;
      })
      .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());

    // A1: Idempotency - latest matching sleep already closed at roughly this end time
    const latestMatch = matchingRecent[0];
    if (latestMatch?.endTime) {
      const prevEndMs = new Date(latestMatch.endTime).getTime();
      if (!Number.isNaN(prevEndMs) && Math.abs(prevEndMs - endMs) <= 2 * 60_000) {
        return { kind: 'noop_duplicate' };
      }
    }

    // A2: Close the latest open sleep record in-place
    const openRec = matchingRecent.find((r) => !r.endTime && r.durationMin === undefined);
    if (openRec) {
      const openStartMs = new Date(openRec.startTime).getTime();
      const updated: BabyRecord = {
        ...openRec,
        endTime: endIso,
        durationMin: Math.max(0, Math.round((endMs - openStartMs) / 60000)),
        memo: mergeCleanMemos(openRec.memo, parsed.memo),
        updatedAt: nextDeterministicUpdatedAt(openRec.updatedAt, parsed.updatedAt),
        updatedBy: caregiverId || openRec.updatedBy,
      };
      return { kind: 'update', record: updated };
    }

    // A3: Close a matching running sleep LiveTimer
    const matchingTimers = activeTimers
      .filter((t) => {
        if (t.type !== 'nap' && t.type !== 'night_sleep') return false;
        if (specifiedKind !== null && t.type !== specifiedKind) return false;
        const tStartMs = new Date(t.startedAt).getTime();
        return !Number.isNaN(tStartMs) && tStartMs <= endMs && endMs - tStartMs <= maxOpenMs;
      })
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

    const activeTimer = matchingTimers[0];
    if (activeTimer) {
      const tStartMs = new Date(activeTimer.startedAt).getTime();
      const durationMin = Math.max(
        0,
        Math.round(Math.max(0, endMs - tStartMs - (activeTimer.accumulatedPausedMs || 0)) / 60000)
      );
      const completed: BabyRecord = {
        ...parsed,
        type: activeTimer.type,
        startTime: format(new Date(tStartMs), "yyyy-MM-dd'T'HH:mm:00"),
        endTime: endIso,
        durationMin,
        memo: stripSleepStateBoilerplate(parsed.memo),
        createdBy: activeTimer.caregiverName || parsed.createdBy,
        updatedBy: caregiverId,
      };
      return {
        kind: 'insert_and_clear_timer',
        record: completed,
        clearedTimerId: activeTimer.id,
      };
    }

    // A4: Duration-annotated end fallback (e.g., "낮잠 종료 45분")
    if (parsed.durationMin !== undefined && parsed.durationMin > 0) {
      const startIso = format(new Date(endMs - parsed.durationMin * 60000), "yyyy-MM-dd'T'HH:mm:00");
      return {
        kind: 'insert',
        record: {
          ...parsed,
          startTime: startIso,
          endTime: endIso,
          memo: stripSleepStateBoilerplate(parsed.memo),
        },
      };
    }

    // A5: Fallback - keep point-in-time record without inventing a fake duration
    return {
      kind: 'insert',
      record: { ...parsed, endTime: undefined, durationMin: undefined },
    };
  }

  // Branch B: full-range sleep event with explicit endTime
  if (hasExplicitEnd && parsed.endTime) {
    const startMs = new Date(parsed.startTime).getTime();
    const endMs = new Date(parsed.endTime).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
      // B1: Exact closed duplicate check (±2 min on start & end)
      const hasClosedDup = existingRecords.some((r) => {
        if (r.deletedAt || r.type !== parsed.type || !r.endTime) return false;
        const rStartMs = new Date(r.startTime).getTime();
        const rEndMs = new Date(r.endTime).getTime();
        return (
          !Number.isNaN(rStartMs) &&
          !Number.isNaN(rEndMs) &&
          Math.abs(rStartMs - startMs) <= 2 * 60_000 &&
          Math.abs(rEndMs - endMs) <= 2 * 60_000
        );
      });
      if (hasClosedDup) {
        return { kind: 'noop_duplicate' };
      }

      // B2: Merge onto an existing open sleep record whose startTime is within ±10 min
      const openCandidates = existingRecords
        .filter((r) => {
          if (r.deletedAt || r.type !== parsed.type || r.endTime || r.durationMin !== undefined) {
            return false;
          }
          const rStartMs = new Date(r.startTime).getTime();
          return !Number.isNaN(rStartMs) && Math.abs(rStartMs - startMs) <= 10 * 60_000;
        })
        .sort(
          (a, b) =>
            Math.abs(new Date(a.startTime).getTime() - startMs) -
            Math.abs(new Date(b.startTime).getTime() - startMs)
        );

      const closestOpen = openCandidates[0];
      if (closestOpen) {
        const openStartMs = new Date(closestOpen.startTime).getTime();
        const updated: BabyRecord = {
          ...closestOpen,
          endTime: parsed.endTime,
          durationMin: Math.max(0, Math.round((endMs - openStartMs) / 60000)),
          memo: mergeCleanMemos(closestOpen.memo, parsed.memo),
          updatedAt: nextDeterministicUpdatedAt(closestOpen.updatedAt, parsed.updatedAt),
          updatedBy: caregiverId || closestOpen.updatedBy,
        };
        return { kind: 'update', record: updated };
      }
    }

    // B3: Insert fresh full-range sleep record
    return { kind: 'insert', record: parsed };
  }

  // Branch C: normal sleep start / non-end sleep event
  return { kind: 'insert', record: parsed };
}
