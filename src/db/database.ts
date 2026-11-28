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

export async function markMonthsDirty(months: string[]): Promise<void> {
  if (months.length === 0) return;
  const current = await getMeta<string[]>('dirtyMonths', []);
  const merged = Array.from(new Set([...current, ...months]));
  await setMeta('dirtyMonths', merged);
}

export async function clearDirtyMonths(syncedMonths: string[]): Promise<void> {
  if (syncedMonths.length === 0) return;
  const current = await getMeta<string[]>('dirtyMonths', []);
  const set = new Set(syncedMonths);
  await setMeta(
    'dirtyMonths',
    current.filter((m) => !set.has(m))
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
  await setMeta('dirtyProfile', true);
  syncBus.emit('profile');
}

export async function saveRecord(record: BabyRecord, emitSync = true): Promise<BabyRecord> {
  const now = new Date().toISOString();
  const next: BabyRecord = {
    ...record,
    createdAt: record.createdAt || now,
    updatedAt: now,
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
  await db.records.put({
    ...existing,
    deletedAt: now,
    updatedAt: now,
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
  await setMeta('dirtyTimer', true);
  syncBus.emit('timer');
}

export async function clearLiveTimer(id: string): Promise<void> {
  await db.liveTimers.delete(id);
  await setMeta('dirtyTimer', true);
  syncBus.emit('timer_clear');
}

export async function saveSchedule(item: ScheduleItem): Promise<void> {
  await db.schedules.put({ ...item, updatedAt: new Date().toISOString() });
  await setMeta('dirtySchedules', true);
  syncBus.emit('schedule');
}

export async function deleteSchedule(id: string): Promise<void> {
  const existing = await db.schedules.get(id);
  if (!existing) return;
  const now = new Date().toISOString();
  await db.schedules.put({ ...existing, deletedAt: now, updatedAt: now });
  await setMeta('dirtySchedules', true);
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
