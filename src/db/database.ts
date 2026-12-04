import Dexie, { type Table } from 'dexie';
import type {
  AppMeta,
  BabyProfile,
  BabyRecord,
  LiveTimer,
  PhotoAsset,
  ScheduleItem,
  SyncConfig,
} from '../types/baby';

export class AgisiganDB extends Dexie {
  records!: Table<BabyRecord, string>;
  liveTimers!: Table<LiveTimer, string>;
  schedules!: Table<ScheduleItem, string>;
  profiles!: Table<BabyProfile, string>;
  photos!: Table<PhotoAsset, string>;
  meta!: Table<AppMeta, string>;

  constructor(name = 'agisigan_db') {
    super(name);
    this.version(1).stores({
      records: 'id, type, startTime, updatedAt, importHash, [startTime+type]',
      liveTimers: 'id, updatedAt',
      schedules: 'id, updatedAt',
      profiles: 'id',
      photos: 'id',
      meta: 'key',
    });
  }
}

export const db = new AgisiganDB();

// Simple event bus so UI mutations trigger background Google Drive sync without blocking UI
type SyncListener = (reason: string) => void;
const listeners = new Set<SyncListener>();

export const syncBus = {
  emit(reason: string) {
    listeners.forEach((fn) => {
      try {
        fn(reason);
      } catch {
        // ignore listener errors
      }
    });
  },
  subscribe(fn: SyncListener): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function monthKeyFromIso(iso: string): string {
  // iso like 2026-11-28T13:38:00... or 2026-11-28 13:38
  const m = iso.match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[1]}${m[2]}`;
  const d = new Date(iso);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}${mo}`;
}

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  await db.meta.put({ key, value });
}

export type DirtyFlagKind = 'timer' | 'profile' | 'schedules';

const LEGACY_FLAG_KEY: Record<DirtyFlagKind, string> = {
  timer: 'dirtyTimer',
  profile: 'dirtyProfile',
  schedules: 'dirtySchedules',
};

export function isRevDirty(dirtyRev: number, syncedRev: number, legacyDirty = false): boolean {
  return dirtyRev > syncedRev || legacyDirty;
}

export function computePendingMonthRevs(
  dirtyRevs: Record<string, number>,
  syncedRevs: Record<string, number>,
  legacyDirtyMonths: string[] = []
): Record<string, number> {
  const pending: Record<string, number> = {};
  for (const [mk, rev] of Object.entries(dirtyRevs)) {
    if (rev > (syncedRevs[mk] ?? 0)) {
      pending[mk] = rev;
    }
  }
  for (const mk of legacyDirtyMonths) {
    if (pending[mk] === undefined) {
      pending[mk] = Math.max(dirtyRevs[mk] ?? 0, (syncedRevs[mk] ?? 0) + 1);
    }
  }
  return pending;
}

export function advanceSyncedRevs(
  prevSyncedRevs: Record<string, number>,
  pushedRevs: Record<string, number>
): Record<string, number> {
  const next = { ...prevSyncedRevs };
  for (const [mk, rev] of Object.entries(pushedRevs)) {
    next[mk] = Math.max(next[mk] ?? 0, rev);
  }
  return next;
}

export async function markMonthsDirty(months: string[]): Promise<void> {
  if (months.length === 0) return;
  const unique = Array.from(new Set(months));
  await db.transaction('rw', db.meta, async () => {
    const revRow = await db.meta.get('dirtyMonthRevs');
    const revs: Record<string, number> = {
      ...((revRow?.value as Record<string, number> | undefined) ?? {}),
    };
    const legacyRow = await db.meta.get('dirtyMonths');
    const legacy = (legacyRow?.value as string[] | undefined) ?? [];
    for (const mk of legacy) {
      if (!revs[mk]) revs[mk] = 1;
    }
    for (const mk of unique) {
      revs[mk] = (revs[mk] ?? 0) + 1;
    }
    await db.meta.put({ key: 'dirtyMonthRevs', value: revs });
    if (legacyRow) {
      await db.meta.delete('dirtyMonths');
    }
  });
}

export async function getPendingDirtyMonthRevs(): Promise<Record<string, number>> {
  const [dirtyRow, syncedRow, legacyRow] = await Promise.all([
    db.meta.get('dirtyMonthRevs'),
    db.meta.get('syncedMonthRevs'),
    db.meta.get('dirtyMonths'),
  ]);
  const dirtyRevs = (dirtyRow?.value as Record<string, number> | undefined) ?? {};
  const syncedRevs = (syncedRow?.value as Record<string, number> | undefined) ?? {};
  const legacy = (legacyRow?.value as string[] | undefined) ?? [];
  return computePendingMonthRevs(dirtyRevs, syncedRevs, legacy);
}

export async function markMonthRevsSynced(pushedRevs: Record<string, number>): Promise<void> {
  const keys = Object.keys(pushedRevs);
  if (keys.length === 0) return;
  await db.transaction('rw', db.meta, async () => {
    const syncedRow = await db.meta.get('syncedMonthRevs');
    const prevSynced = (syncedRow?.value as Record<string, number> | undefined) ?? {};
    const nextSynced = advanceSyncedRevs(prevSynced, pushedRevs);
    await db.meta.put({ key: 'syncedMonthRevs', value: nextSynced });

    const legacyRow = await db.meta.get('dirtyMonths');
    if (legacyRow) {
      const remainingLegacy = ((legacyRow.value as string[] | undefined) ?? []).filter(
        (m) => pushedRevs[m] === undefined
      );
      if (remainingLegacy.length === 0) {
        await db.meta.delete('dirtyMonths');
      } else {
        await db.meta.put({ key: 'dirtyMonths', value: remainingLegacy });
      }
    }
  });
}

export async function clearDirtyMonths(syncedMonths: string[]): Promise<void> {
  if (syncedMonths.length === 0) return;
  const pending = await getPendingDirtyMonthRevs();
  const acked: Record<string, number> = {};
  for (const mk of syncedMonths) {
    if (pending[mk] !== undefined) acked[mk] = pending[mk];
  }
  await markMonthRevsSynced(acked);
}

export async function bumpDirtyFlag(kind: DirtyFlagKind): Promise<number> {
  let nextRev = 1;
  await db.transaction('rw', db.meta, async () => {
    const row = await db.meta.get(`dirty_${kind}_rev`);
    nextRev = ((row?.value as number | undefined) ?? 0) + 1;
    await db.meta.put({ key: `dirty_${kind}_rev`, value: nextRev });
    await db.meta.delete(LEGACY_FLAG_KEY[kind]);
  });
  return nextRev;
}

export async function getDirtyFlagState(
  kind: DirtyFlagKind
): Promise<{ isDirty: boolean; rev: number }> {
  const [dirtyRow, syncedRow, legacyRow] = await Promise.all([
    db.meta.get(`dirty_${kind}_rev`),
    db.meta.get(`synced_${kind}_rev`),
    db.meta.get(LEGACY_FLAG_KEY[kind]),
  ]);
  const dirtyRev = (dirtyRow?.value as number | undefined) ?? 0;
  const syncedRev = (syncedRow?.value as number | undefined) ?? 0;
  const legacyDirty = Boolean(legacyRow?.value);
  const effectiveRev = legacyDirty ? Math.max(dirtyRev, syncedRev + 1) : dirtyRev;
  return {
    isDirty: isRevDirty(effectiveRev, syncedRev, legacyDirty),
    rev: effectiveRev,
  };
}

export async function markDirtyFlagSynced(kind: DirtyFlagKind, syncedRev: number): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const syncedRow = await db.meta.get(`synced_${kind}_rev`);
    const prev = (syncedRow?.value as number | undefined) ?? 0;
    const next = Math.max(prev, syncedRev);
    await db.meta.put({ key: `synced_${kind}_rev`, value: next });
    await db.meta.delete(LEGACY_FLAG_KEY[kind]);
  });
}

export async function hasPendingLocalDirty(): Promise<boolean> {
  const [pendingMonths, timerState, profileState, schedState] = await Promise.all([
    getPendingDirtyMonthRevs(),
    getDirtyFlagState('timer'),
    getDirtyFlagState('profile'),
    getDirtyFlagState('schedules'),
  ]);
  return (
    Object.keys(pendingMonths).length > 0 ||
    timerState.isDirty ||
    profileState.isDirty ||
    schedState.isDirty
  );
}

export async function getOrCreateCaregiverId(): Promise<string> {
  const existing = await getMeta<string>('caregiverId', '');
  if (existing) return existing;
  const id = `cg_${crypto.randomUUID().slice(0, 8)}`;
  await setMeta('caregiverId', id);
  return id;
}

export async function getDefaultProfile(): Promise<BabyProfile> {
  const existing = await db.profiles.get('default');
  if (existing) return existing;
  const created: BabyProfile = {
    id: 'default',
    name: '우리 아기',
    birthDate: '',
    customSlotLabel: '안약',
    updatedAt: new Date().toISOString(),
  };
  await db.profiles.put(created);
  return created;
}

export async function saveProfile(profile: BabyProfile): Promise<void> {
  const updated = { ...profile, id: 'default', updatedAt: new Date().toISOString() };
  await db.profiles.put(updated);
  await bumpDirtyFlag('profile');
  syncBus.emit('profile');
}

export async function saveRecord(record: BabyRecord, emitSync = true): Promise<BabyRecord> {
  const now = new Date().toISOString();
  const caregiverId = await getOrCreateCaregiverId();
  const next: BabyRecord = {
    ...record,
    createdAt: record.createdAt || now,
    updatedAt: now,
    updatedBy: caregiverId,
  };
  await db.records.put(next);
  await markMonthsDirty([monthKeyFromIso(next.startTime)]);
  if (emitSync) syncBus.emit('record');
  return next;
}

export async function deleteRecord(id: string): Promise<void> {
  const existing = await db.records.get(id);
  if (!existing) return;
  const now = new Date().toISOString();
  const caregiverId = await getOrCreateCaregiverId();
  await db.records.put({
    ...existing,
    deletedAt: now,
    updatedAt: now,
    updatedBy: caregiverId,
  });
  await markMonthsDirty([monthKeyFromIso(existing.startTime)]);
  syncBus.emit('record_delete');
}

export async function bulkUpsertImportedRecords(
  incoming: BabyRecord[]
): Promise<{ inserted: number; skipped: number }> {
  const existingHashes = new Set<string>();
  await db.records.each((r) => {
    if (r.importHash && !r.deletedAt) existingHashes.add(r.importHash);
  });

  const toInsert: BabyRecord[] = [];
  const dirtyMonths = new Set<string>();

  for (const r of incoming) {
    if (r.importHash && existingHashes.has(r.importHash)) {
      continue;
    }
    if (r.importHash) existingHashes.add(r.importHash);
    toInsert.push(r);
    dirtyMonths.add(monthKeyFromIso(r.startTime));
  }

  if (toInsert.length > 0) {
    await db.records.bulkPut(toInsert);
    await markMonthsDirty(Array.from(dirtyMonths));
    syncBus.emit('import');
  }

  return {
    inserted: toInsert.length,
    skipped: incoming.length - toInsert.length,
  };
}

export async function upsertLiveTimer(timer: LiveTimer): Promise<void> {
  await db.liveTimers.put({ ...timer, updatedAt: new Date().toISOString() });
  await bumpDirtyFlag('timer');
  syncBus.emit('timer');
}

export async function clearLiveTimer(id: string): Promise<void> {
  await db.liveTimers.delete(id);
  await bumpDirtyFlag('timer');
  syncBus.emit('timer_clear');
}

export async function saveSchedule(item: ScheduleItem): Promise<void> {
  await db.schedules.put({ ...item, updatedAt: new Date().toISOString() });
  await bumpDirtyFlag('schedules');
  syncBus.emit('schedule');
}

export async function deleteSchedule(id: string): Promise<void> {
  const existing = await db.schedules.get(id);
  if (!existing) return;
  const now = new Date().toISOString();
  await db.schedules.put({ ...existing, deletedAt: now, updatedAt: now });
  await bumpDirtyFlag('schedules');
  syncBus.emit('schedule_delete');
}

export async function getSyncConfig(): Promise<SyncConfig> {
  const caregiverId = await getOrCreateCaregiverId();
  return getMeta<SyncConfig>('syncConfig', {
    clientId: '',
    folderId: '',
    folderName: 'Agisigan',
    caregiverId,
    caregiverName: '엄마',
    autoSync: true,
  });
}

export async function saveSyncConfig(cfg: SyncConfig): Promise<void> {
  await setMeta('syncConfig', cfg);
}
