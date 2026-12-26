import {
  bumpDirtyFlag,
  db,
  getDefaultProfile,
  getDirtyFlagState,
  getMeta,
  getPendingDirtyMonthRevs,
  getSyncConfig,
  hasPendingLocalDirty,
  markDirtyFlagSynced,
  markMonthRevsSynced,
  markMonthsDirty,
  monthKeyFromIso,
  saveSyncConfig,
  setMeta,
} from '../db/database';
import type { BabyProfile, BabyRecord, LiveTimer, ScheduleItem, SyncConfig } from '../types/baby';
import { computePredictions } from '../utils/predictions';
import {
  buildAiQuickSnapshotHtml,
  buildAiSummaryHtml,
  buildDailyStatsCsv,
} from './aiDocGenerator';
import {
  cleanupDuplicateAgisiganCalendars,
  deleteCalendarInboxEvents,
  fetchCalendarInboxSnapshot,
  ingestCalendarInboxEvents,
  syncAgisiganCalendar,
  type CalendarInboxSnapshot,
  type CalendarInboxTarget,
} from './calendarSync';
import {
  downloadFileBlob,
  downloadFileText,
  findOrCreateFolder,
  listFilesInFolder,
  trashDriveFile,
  upsertBinaryFile,
  upsertGoogleDocFromHtml,
  upsertGoogleSheetFromCsv,
  upsertJsonFile,
  type DriveFileMeta,
} from './driveApi';
import {
  fetchGoogleUserInfo,
  hasGrantedCalendarScope,
  hasGrantedTasksScope,
  requestGoogleAccessToken,
} from './googleAuth';
import {
  deleteInboxTasks,
  fetchTasksSnapshot,
  ingestTasksInboxFromSnapshot,
  syncAgisiganTasks,
  type TasksCleanupTarget,
  type TasksSnapshot,
} from './tasksSync';

export function mergeRecordsLWW(local: BabyRecord[], incoming: BabyRecord[]): BabyRecord[] {
  const map = new Map<string, BabyRecord>();
  for (const r of local) {
    map.set(r.id, r);
  }
  for (const r of incoming) {
    const prev = map.get(r.id);
    if (!prev) {
      map.set(r.id, r);
      continue;
    }
    if (r.updatedAt > prev.updatedAt) {
      map.set(r.id, r);
    } else if (r.updatedAt === prev.updatedAt && (r.deletedAt || !prev.deletedAt)) {
      if (r.deletedAt && !prev.deletedAt) map.set(r.id, r);
    }
  }
  return Array.from(map.values());
}

export function mergeSchedulesLWW(
  local: ScheduleItem[],
  incoming: ScheduleItem[]
): ScheduleItem[] {
  const map = new Map<string, ScheduleItem>();
  for (const s of local) map.set(s.id, s);
  for (const s of incoming) {
    const prev = map.get(s.id);
    if (!prev || s.updatedAt > prev.updatedAt) {
      map.set(s.id, s);
    }
  }
  return Array.from(map.values());
}

export interface ShareCodePayload {
  v: 1;
  clientId: string;
  folderId: string;
  folderName: string;
  calendarId?: string;
  tasksListId?: string;
}

export function encodeShareCode(payload: ShareCodePayload): string {
  const json = JSON.stringify(payload);
  return btoa(unescape(encodeURIComponent(json)));
}

export function decodeShareCode(code: string): ShareCodePayload | null {
  try {
    const json = decodeURIComponent(escape(atob(code.trim())));
    const parsed = JSON.parse(json) as Partial<ShareCodePayload>;
    if (parsed.v === 1 && parsed.clientId && parsed.folderId) {
      return {
        v: 1,
        clientId: parsed.clientId,
        folderId: parsed.folderId,
        folderName: parsed.folderName || 'Agisigan',
        calendarId: parsed.calendarId,
        tasksListId: parsed.tasksListId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface SyncProgressResult {
  syncedAt: string;
  pulledRecords: number;
  pushedMonths: string[];
  aiDocUpdated: boolean;
  aiDocLink?: string;
  ingestedFromTasks?: number;
  ingestedFromCalendar?: number;
}

function currentMonthKey(now = new Date()): string {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function connectAndEnsureFolder(
  interactive = true,
  forceConsent = false
): Promise<{ token: string; config: SyncConfig }> {
  const cfg = await getSyncConfig();
  const token = await requestGoogleAccessToken(cfg.clientId, {
    interactive,
    forceConsent,
    loginHint: cfg.userEmail,
    appsScriptUrl: cfg.appsScriptUrl,
    appsScriptSecret: cfg.appsScriptSecret,
  });

  let userEmail = cfg.userEmail;
  let userDisplayName = cfg.caregiverName;
  if (!userEmail || forceConsent) {
    const user = await fetchGoogleUserInfo(token);
    userEmail = user.email;
    userDisplayName = cfg.caregiverName || user.name || '양육자';
  }

  let folderId = cfg.folderId;
  let folderName = cfg.folderName || 'Agisigan';
  if (!folderId) {
    const folder = await findOrCreateFolder(token, folderName);
    folderId = folder.id;
    folderName = folder.name;
  }

  const nextCfg: SyncConfig = {
    ...cfg,
    folderId,
    folderName,
    userEmail,
    caregiverName: userDisplayName || '양육자',
  };
  await saveSyncConfig(nextCfg);
  return { token, config: nextCfg };
}

export function selectDeltaRecordsForCaregiver(
  monthRecs: BabyRecord[],
  caregiverId: string,
  caregiverName: string
): BabyRecord[] {
  return monthRecs.filter(
    (r) =>
      r.createdBy === caregiverId ||
      r.createdBy === caregiverName ||
      r.createdBy === 'babytime_import' ||
      r.updatedBy === caregiverId
  );
}

export function findZombieTimerIdsFromRecords(
  timers: LiveTimer[],
  records: BabyRecord[]
): string[] {
  if (timers.length === 0 || records.length === 0) return [];
  const completedByType = new Map<LiveTimer['type'], number[]>();
  for (const r of records) {
    if (r.deletedAt) continue;
    if (
      r.type !== 'breast' &&
      r.type !== 'nap' &&
      r.type !== 'night_sleep' &&
      r.type !== 'pumping' &&
      r.type !== 'tummy_time'
    ) {
      continue;
    }
    if (r.endTime === undefined && r.durationMin === undefined) continue;
    const ms = new Date(r.startTime).getTime();
    if (Number.isNaN(ms)) continue;
    const arr = completedByType.get(r.type) ?? [];
    arr.push(ms);
    completedByType.set(r.type, arr);
  }

  const zombieIds: string[] = [];
  for (const t of timers) {
    const tMs = new Date(t.startedAt).getTime();
    if (Number.isNaN(tMs)) continue;
    const candidates = completedByType.get(t.type);
    if (!candidates) continue;
    if (candidates.some((rMs) => Math.abs(rMs - tMs) <= 2 * 60_000)) {
      zombieIds.push(t.id);
    }
  }
  return zombieIds;
}

export interface SyncOptions {
  interactive?: boolean;
  forceAiDoc?: boolean;
  forceConsent?: boolean;
}

let inFlightSync: Promise<SyncProgressResult> | null = null;
let hasPendingFollowUp = false;
let pendingFollowUpOpts: SyncOptions | null = null;

async function trashDuplicateRootFiles(
  token: string,
  rootFiles: DriveFileMeta[],
  keepId: string | undefined,
  names: string[],
  mimeType: string
): Promise<number> {
  if (!keepId) return 0;
  let trashed = 0;
  for (const f of rootFiles) {
    if (f.id !== keepId && f.mimeType === mimeType && names.includes(f.name)) {
      await trashDriveFile(token, f.id).catch(() => {});
      trashed += 1;
    }
  }
  return trashed;
}

export async function cleanupDuplicateResources(): Promise<{
  trashedDocs: number;
  deletedCalendars: number;
}> {
  const { token, config } = await connectAndEnsureFolder(true, false);
  const profile = await getDefaultProfile();
  const rootFiles = await listFilesInFolder(token, config.folderId);

  const quickDocName = `[${profile.name}] 아기시간 지금현황`;
  const docName = `[${profile.name}] 육아 상세기록 (최근14일)`;
  const legacyDocName = `[${profile.name}] 육아 현황 및 최근 기록 (AI용)`;
  const sheetName = `[${profile.name}] 일별 육아 통계 (AI용)`;

  let trashedDocs = 0;
  trashedDocs += await trashDuplicateRootFiles(
    token,
    rootFiles,
    config.aiQuickDocId || rootFiles.find((f) => f.name === quickDocName)?.id,
    [quickDocName],
    'application/vnd.google-apps.document'
  );
  trashedDocs += await trashDuplicateRootFiles(
    token,
    rootFiles,
    config.aiDocId || rootFiles.find((f) => f.name === docName || f.name === legacyDocName)?.id,
    [docName, legacyDocName],
    'application/vnd.google-apps.document'
  );
  trashedDocs += await trashDuplicateRootFiles(
    token,
    rootFiles,
    config.aiSheetId || rootFiles.find((f) => f.name === sheetName)?.id,
    [sheetName],
    'application/vnd.google-apps.spreadsheet'
  );

  let deletedCalendars = 0;
  if (hasGrantedCalendarScope() && config.calendarTarget !== 'primary') {
    const calClean = await cleanupDuplicateAgisiganCalendars(
      token,
      config.calendarId,
      config.calendarName || '아기시간'
    );
    deletedCalendars = calClean.deletedCount;
    if (calClean.keepId && calClean.keepId !== config.calendarId) {
      await saveSyncConfig({ ...config, calendarId: calClean.keepId });
    }
  }

  return { trashedDocs, deletedCalendars };
}

export async function syncWithDrive(opts?: SyncOptions): Promise<SyncProgressResult> {
  if (inFlightSync) {
    hasPendingFollowUp = true;
    pendingFollowUpOpts = {
      interactive: Boolean(pendingFollowUpOpts?.interactive || opts?.interactive),
      forceAiDoc: Boolean(pendingFollowUpOpts?.forceAiDoc || opts?.forceAiDoc),
      forceConsent: Boolean(pendingFollowUpOpts?.forceConsent || opts?.forceConsent),
    };
    return inFlightSync;
  }

  const runLoop = async (): Promise<SyncProgressResult> => {
    let currentOpts = opts;
    let lastResult!: SyncProgressResult;
    for (let pass = 0; pass < 3; pass += 1) {
      hasPendingFollowUp = false;
      pendingFollowUpOpts = null;
      lastResult = await runSyncWithDriveInternal(currentOpts);

      const dirtyAfterPass = await hasPendingLocalDirty().catch(() => false);
      if (!hasPendingFollowUp && !dirtyAfterPass) {
        break;
      }
      currentOpts = pendingFollowUpOpts ?? {
        interactive: false,
        forceAiDoc: false,
        forceConsent: false,
      };
    }
    return lastResult;
  };

  inFlightSync = runLoop().finally(() => {
    inFlightSync = null;
    hasPendingFollowUp = false;
    pendingFollowUpOpts = null;
  });
  return inFlightSync;
}

async function runSyncWithDriveInternal(opts?: {
  interactive?: boolean;
  forceAiDoc?: boolean;
  forceConsent?: boolean;
}): Promise<SyncProgressResult> {
  const { token, config } = await connectAndEnsureFolder(
    opts?.interactive ?? false,
    opts?.forceConsent ?? false
  );

  // Deduplicated root folder listing (only called when subfolder/AI doc IDs are not yet cached)
  let rootFilesCache: DriveFileMeta[] | null = null;
  let rootFilesPromise: Promise<DriveFileMeta[]> | null = null;
  const getRootFiles = () => {
    if (rootFilesCache) return Promise.resolve(rootFilesCache);
    if (!rootFilesPromise) {
      rootFilesPromise = listFilesInFolder(token, config.folderId).then((files) => {
        rootFilesCache = files;
        return files;
      });
    }
    return rootFilesPromise;
  };

  const resolveAndListSubfolder = async (
    cachedId: string | undefined,
    name: string
  ): Promise<{ folderId: string; files: DriveFileMeta[] }> => {
    if (cachedId) {
      try {
        const files = await listFilesInFolder(token, cachedId);
        return { folderId: cachedId, files };
      } catch {
        // Cached subfolder ID may no longer exist; fall back to root discovery
      }
    }
    const rootFiles = await getRootFiles();
    let folder = rootFiles.find(
      (f) => f.name === name && f.mimeType === 'application/vnd.google-apps.folder'
    );
    if (!folder) {
      folder = await findOrCreateFolder(token, name, config.folderId);
    }
    const files = await listFilesInFolder(token, folder.id);
    return { folderId: folder.id, files };
  };

  // Wave 1: Parallel folder listing + remote Calendar/Tasks inbox discovery + local DB reads
  let calendarId = config.calendarId;
  let lastCalendarSyncAt = config.lastCalendarSyncAt;
  let calendarSyncError: string | undefined;
  let tasksListId = config.tasksListId;
  let lastTasksSyncAt = config.lastTasksSyncAt;
  let tasksSyncError: string | undefined;

  const calFetchPromise: Promise<CalendarInboxSnapshot | undefined> =
    config.calendarSyncEnabled !== false && hasGrantedCalendarScope()
      ? fetchCalendarInboxSnapshot(token, config).catch((err) => {
          calendarSyncError = err instanceof Error ? err.message : String(err);
          return undefined;
        })
      : Promise.resolve(undefined);

  const tasksFetchPromise: Promise<TasksSnapshot | undefined> =
    config.tasksSyncEnabled !== false && hasGrantedTasksScope()
      ? fetchTasksSnapshot(token, config).catch((err) => {
          tasksSyncError = err instanceof Error ? err.message : String(err);
          return undefined;
        })
      : Promise.resolve(undefined);

  const [
    syncDirRes,
    photosDirRes,
    prefetchedCal,
    prefetchedTasks,
    lastRemoteTimes,
    initialProfile,
    wave1LocalTimers,
  ] = await Promise.all([
    resolveAndListSubfolder(config.syncFolderId, 'sync'),
    resolveAndListSubfolder(config.photosFolderId, 'photos'),
    calFetchPromise,
    tasksFetchPromise,
    getMeta<Record<string, string>>('remoteFileModifiedTimes', {}),
    getDefaultProfile(),
    db.liveTimers.toArray(),
  ]);

  const syncFolderId = syncDirRes.folderId;
  const syncFiles = syncDirRes.files;
  const photosFolderId = photosDirRes.folderId;
  const photoFiles = photosDirRes.files;
  let profile = initialProfile;

  // Deduplicate syncFiles by name, keeping the newest modifiedTime copy
  const fileMap = new Map<string, DriveFileMeta>();
  const duplicateSyncFilesByName = new Map<string, DriveFileMeta[]>();
  for (const f of syncFiles) {
    const prev = fileMap.get(f.name);
    if (!prev) {
      fileMap.set(f.name, f);
    } else {
      const list = duplicateSyncFilesByName.get(f.name) ?? [prev];
      list.push(f);
      list.sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''));
      fileMap.set(f.name, list[0]);
      duplicateSyncFilesByName.set(f.name, list);
    }
  }

  // 1. Parallel pull of changed remote records (archives + all caregivers' deltas)
  const nextRemoteTimes: Record<string, string> = { ...lastRemoteTimes };
  const incomingRecords: BabyRecord[] = [];
  const ourDeltaPrefix = `delta_${config.caregiverId}_`;

  const recordFilesToDownload = Array.from(fileMap.values()).filter((f) => {
    const isArchive = f.name.startsWith('archive_') && f.name.endsWith('.json');
    const isDelta = f.name.startsWith('delta_') && f.name.endsWith('.json');
    if (!isArchive && !isDelta) return false;
    return !(f.modifiedTime && lastRemoteTimes[f.name] === f.modifiedTime);
  });

  const myTimerFileName = `live_timer_${config.caregiverId}.json`;
  const partnerTimerFilesToDownload = Array.from(fileMap.values()).filter(
    (f) => f.name.startsWith('live_timer_') && f.name !== myTimerFileName && f.name.endsWith('.json')
  );
  const incomingPartnerTimers: LiveTimer[] = [];

  if (recordFilesToDownload.length > 0 || partnerTimerFilesToDownload.length > 0) {
    await Promise.all([
      ...recordFilesToDownload.map(async (f) => {
        try {
          const text = await downloadFileText(token, f.id);
          const parsed = JSON.parse(text) as BabyRecord[];
          if (Array.isArray(parsed)) {
            incomingRecords.push(...parsed);
          }
          if (f.modifiedTime) nextRemoteTimes[f.name] = f.modifiedTime;
        } catch {
          // Ignore malformed individual remote file so rest of sync proceeds
        }
      }),
      ...partnerTimerFilesToDownload.map(async (f) => {
        try {
          const text = await downloadFileText(token, f.id);
          const parsed = JSON.parse(text) as LiveTimer[];
          if (Array.isArray(parsed)) {
            incomingPartnerTimers.push(...parsed);
          }
        } catch {
          // Ignore malformed partner live timer file so rest of sync proceeds
        }
      }),
    ]);
  }

  const candidateTimerMap = new Map<string, LiveTimer>();
  for (const t of wave1LocalTimers) {
    candidateTimerMap.set(t.id, t);
  }
  for (const t of incomingPartnerTimers) {
    const prev = candidateTimerMap.get(t.id);
    if (!prev || t.updatedAt > prev.updatedAt) {
      candidateTimerMap.set(t.id, t);
    }
  }
  let candidateTimers = Array.from(candidateTimerMap.values());

  // Re-read fresh local records right after network downloads so mid-sync local writes are never overwritten!
  let mergedAll = await db.records.toArray();
  if (incomingRecords.length > 0) {
    const freshById = new Map(mergedAll.map((r) => [r.id, r]));
    mergedAll = mergeRecordsLWW(mergedAll, incomingRecords);
    const changedFromRemote = mergedAll.filter((r) => {
      const prev = freshById.get(r.id);
      return (
        !prev ||
        r.updatedAt > prev.updatedAt ||
        (r.updatedAt === prev.updatedAt && Boolean(r.deletedAt) && !prev.deletedAt)
      );
    });
    if (changedFromRemote.length > 0) {
      await db.records.bulkPut(changedFromRemote);
    }
  }

  // 1.5. Ingest Gemini inbox records from Calendar & Tasks snapshots before pushing to Drive
  const clearMatchedTimers = async (timerIds: string[]) => {
    if (timerIds.length === 0) return;
    const uniqueIds = Array.from(new Set(timerIds));
    const clearedOwn = uniqueIds.some(
      (id) => candidateTimers.find((t) => t.id === id)?.caregiverId === config.caregiverId
    );
    await Promise.all(uniqueIds.map((id) => db.liveTimers.delete(id)));
    const idSet = new Set(uniqueIds);
    candidateTimers = candidateTimers.filter((t) => !idSet.has(t.id));
    if (clearedOwn) {
      await bumpDirtyFlag('timer');
    }
  };

  let calendarCleanupTargets: CalendarInboxTarget[] = [];
  let ingestedFromCalendar = 0;
  if (prefetchedCal) {
    if (config.calendarTarget !== 'primary') {
      calendarId = prefetchedCal.primaryCalendarId;
    }
    const calIngest = ingestCalendarInboxEvents(
      prefetchedCal,
      mergedAll,
      profile,
      config.caregiverName || config.caregiverId,
      new Date(),
      config.caregiverId,
      candidateTimers
    );
    calendarCleanupTargets = calIngest.cleanupTargets;
    const calToPersist = [...calIngest.newRecords, ...calIngest.updatedRecords];
    if (calToPersist.length > 0) {
      mergedAll = mergeRecordsLWW(mergedAll, calToPersist);
      await db.records.bulkPut(calToPersist);
      await markMonthsDirty(
        Array.from(new Set(calToPersist.map((r) => monthKeyFromIso(r.startTime))))
      );
      ingestedFromCalendar = calToPersist.length;
    }
    if (calIngest.clearedTimerIds.length > 0) {
      await clearMatchedTimers(calIngest.clearedTimerIds);
    }
  }

  let tasksCleanupTargets: TasksCleanupTarget[] = [];
  let ingestedFromTasks = 0;
  if (prefetchedTasks) {
    tasksListId = prefetchedTasks.tasksListId;
    const ingestRes = ingestTasksInboxFromSnapshot(
      prefetchedTasks,
      mergedAll,
      profile,
      config.caregiverName || config.caregiverId,
      new Date(),
      config.caregiverId,
      candidateTimers
    );
    tasksCleanupTargets = ingestRes.cleanupTargets;
    const tasksToPersist = [...ingestRes.newRecords, ...ingestRes.updatedRecords];
    if (tasksToPersist.length > 0) {
      mergedAll = mergeRecordsLWW(mergedAll, tasksToPersist);
      await db.records.bulkPut(tasksToPersist);
      await markMonthsDirty(
        Array.from(new Set(tasksToPersist.map((r) => monthKeyFromIso(r.startTime))))
      );
      ingestedFromTasks = tasksToPersist.length;
    }
    if (ingestRes.clearedTimerIds.length > 0) {
      await clearMatchedTimers(ingestRes.clearedTimerIds);
    }
  }

  // Wave 2: Capture fresh local snapshots + monotonic dirty revisions immediately before uploading
  const [
    freshWave2Records,
    pendingDirtyMonthRevs,
    profileDirtyState,
    localScheds,
    schedulesDirtyState,
    allLocalTimers,
    timerDirtyState,
    localPhotos,
    freshProfile,
  ] = await Promise.all([
    db.records.toArray(),
    getPendingDirtyMonthRevs(),
    getDirtyFlagState('profile'),
    db.schedules.toArray(),
    getDirtyFlagState('schedules'),
    db.liveTimers.toArray(),
    getDirtyFlagState('timer'),
    db.photos.toArray(),
    getDefaultProfile(),
  ]);

  mergedAll = mergeRecordsLWW(freshWave2Records, mergedAll);
  profile = freshProfile;

  const dirtyMonths = Object.keys(pendingDirtyMonthRevs);
  const curMonth = currentMonthKey();
  const pushedMonths: string[] = [];
  const pushedRevs: Record<string, number> = {};
  let mergedScheds = localScheds;

  const dirtyMonthsTrack = async () => {
    if (dirtyMonths.length === 0) return;
    const byMonth = new Map<string, BabyRecord[]>();
    for (const r of mergedAll) {
      const mk = monthKeyFromIso(r.startTime);
      const arr = byMonth.get(mk) ?? [];
      arr.push(r);
      byMonth.set(mk, arr);
    }

    await Promise.all(
      dirtyMonths.map(async (mk) => {
        const monthRecs = byMonth.get(mk) ?? [];
        if (mk === curMonth) {
          // Only write our own caregiver delta file (plus edits/deletes made by us on partner records)
          const myRecs = selectDeltaRecordsForCaregiver(
            monthRecs,
            config.caregiverId,
            config.caregiverName
          );
          const fileName = `${ourDeltaPrefix}${mk}.json`;
          const upserted = await upsertJsonFile(
            token,
            syncFolderId,
            fileName,
            myRecs,
            fileMap.get(fileName)?.id
          );
          if (upserted.modifiedTime) nextRemoteTimes[fileName] = upserted.modifiedTime;
        } else {
          // Historical month: upload consolidated archive
          const fileName = `archive_${mk}.json`;
          const upserted = await upsertJsonFile(
            token,
            syncFolderId,
            fileName,
            monthRecs,
            fileMap.get(fileName)?.id
          );
          if (upserted.modifiedTime) nextRemoteTimes[fileName] = upserted.modifiedTime;
        }
        pushedMonths.push(mk);
        pushedRevs[mk] = pendingDirtyMonthRevs[mk];
      })
    );
    await markMonthRevsSynced(pushedRevs);
  };

  const profileTrack = async () => {
    const remoteProfileFile = fileMap.get('profile.json');
    if (remoteProfileFile && remoteProfileFile.modifiedTime !== lastRemoteTimes['profile.json']) {
      try {
        const rp = JSON.parse(await downloadFileText(token, remoteProfileFile.id)) as BabyProfile;
        const latestLocalProfile = await getDefaultProfile();
        if (rp.updatedAt > latestLocalProfile.updatedAt) {
          profile = { ...rp, id: 'default' };
          await db.profiles.put(profile);
        } else {
          profile = latestLocalProfile;
        }
        if (remoteProfileFile.modifiedTime) {
          nextRemoteTimes['profile.json'] = remoteProfileFile.modifiedTime;
        }
      } catch {
        // ignore
      }
    }
    if (profileDirtyState.isDirty || !remoteProfileFile) {
      const up = await upsertJsonFile(
        token,
        syncFolderId,
        'profile.json',
        profile,
        remoteProfileFile?.id
      );
      if (up.modifiedTime) nextRemoteTimes['profile.json'] = up.modifiedTime;
      await markDirtyFlagSynced('profile', profileDirtyState.rev);
    }
  };

  const schedulesTrack = async () => {
    const remoteSchedFile = fileMap.get('schedules.json');
    if (remoteSchedFile && remoteSchedFile.modifiedTime !== lastRemoteTimes['schedules.json']) {
      try {
        const rs = JSON.parse(await downloadFileText(token, remoteSchedFile.id)) as ScheduleItem[];
        const latestLocalScheds = await db.schedules.toArray();
        mergedScheds = mergeSchedulesLWW(latestLocalScheds, rs);
        await db.schedules.bulkPut(mergedScheds);
        if (remoteSchedFile.modifiedTime) {
          nextRemoteTimes['schedules.json'] = remoteSchedFile.modifiedTime;
        }
      } catch {
        // ignore
      }
    }
    if (schedulesDirtyState.isDirty || !remoteSchedFile) {
      const up = await upsertJsonFile(
        token,
        syncFolderId,
        'schedules.json',
        mergedScheds,
        remoteSchedFile?.id
      );
      if (up.modifiedTime) nextRemoteTimes['schedules.json'] = up.modifiedTime;
      await markDirtyFlagSynced('schedules', schedulesDirtyState.rev);
    }
  };

  const liveTimersTrack = async () => {
    const myTimerName = `live_timer_${config.caregiverId}.json`;
    const zombieIdsInMine = new Set(findZombieTimerIdsFromRecords(allLocalTimers, mergedAll));
    const myTimers = allLocalTimers.filter(
      (t) => t.caregiverId === config.caregiverId && !zombieIdsInMine.has(t.id)
    );

    // Trash any accidental duplicate live_timer files for this caregiver on Drive
    const myDupes = duplicateSyncFilesByName.get(myTimerName);
    if (myDupes && myDupes.length > 1) {
      const keepId = fileMap.get(myTimerName)?.id;
      await Promise.all(
        myDupes
          .filter((d) => d.id !== keepId)
          .map((d) => trashDriveFile(token, d.id).catch(() => {}))
      );
    }

    const pushTimerOp =
      timerDirtyState.isDirty ||
      (myTimers.length === 0 && !fileMap.has(myTimerName)) ||
      zombieIdsInMine.size > 0
        ? upsertJsonFile(
            token,
            syncFolderId,
            myTimerName,
            myTimers,
            fileMap.get(myTimerName)?.id
          ).then(async (up) => {
            if (up.modifiedTime) nextRemoteTimes[myTimerName] = up.modifiedTime;
            await markDirtyFlagSynced('timer', timerDirtyState.rev);
          })
        : Promise.resolve();

    const partnerFiles = Array.from(fileMap.values()).filter((f) => {
      if (!f.name.startsWith('live_timer_') || f.name === myTimerName || !f.name.endsWith('.json')) {
        return false;
      }
      const cgId = f.name.replace('live_timer_', '').replace('.json', '');
      const hasActiveLocalForPartner = allLocalTimers.some((t) => t.caregiverId === cgId);
      // Always re-verify when we currently display a timer from that partner so stopping never lingers!
      return (
        hasActiveLocalForPartner || !(f.modifiedTime && lastRemoteTimes[f.name] === f.modifiedTime)
      );
    });

    const pullTimersOp = Promise.all(
      partnerFiles.map(async (f) => {
        try {
          const partnerTimersRaw = JSON.parse(await downloadFileText(token, f.id)) as LiveTimer[];
          const zombieIds = new Set(findZombieTimerIdsFromRecords(partnerTimersRaw, mergedAll));
          const partnerTimers = partnerTimersRaw.filter((t) => !zombieIds.has(t.id));
          const cgId = f.name.replace('live_timer_', '').replace('.json', '');
          const currentLocal = await db.liveTimers.toArray();
          const existingPartner = currentLocal.filter((t) => t.caregiverId === cgId);
          for (const old of existingPartner) {
            if (!partnerTimers.some((p) => p.id === old.id)) {
              await db.liveTimers.delete(old.id);
            }
          }
          if (partnerTimers.length > 0) await db.liveTimers.bulkPut(partnerTimers);
          if (f.modifiedTime) nextRemoteTimes[f.name] = f.modifiedTime;
        } catch {
          // ignore
        }
      })
    );

    await Promise.all([pushTimerOp, pullTimersOp]);

    // Final safety sweep: clear any zombie local timer whose completed record already exists in mergedAll
    const remainingTimers = await db.liveTimers.toArray();
    const zombieLocalIds = findZombieTimerIdsFromRecords(remainingTimers, mergedAll);
    if (zombieLocalIds.length > 0) {
      await Promise.all(zombieLocalIds.map((id) => db.liveTimers.delete(id)));
      if (
        zombieLocalIds.some(
          (id) =>
            !zombieIdsInMine.has(id) &&
            remainingTimers.find((t) => t.id === id)?.caregiverId === config.caregiverId
        )
      ) {
        await bumpDirtyFlag('timer');
      }
    }
  };

  const photosTrack = async () => {
    const remotePhotoMap = new Map<string, DriveFileMeta>();
    for (const pf of photoFiles) remotePhotoMap.set(pf.name, pf);
    const localPhotoIds = new Set(localPhotos.map((p) => p.id));

    const uploadOps = localPhotos
      .filter((lp) => {
        const remoteName = lp.id.includes('.') ? lp.id : `${lp.id}.jpg`;
        return !remotePhotoMap.has(remoteName);
      })
      .map(async (lp) => {
        const remoteName = lp.id.includes('.') ? lp.id : `${lp.id}.jpg`;
        const blob = await dataUrlToBlob(lp.dataUrl);
        await upsertBinaryFile(token, photosFolderId, remoteName, blob, lp.mimeType);
      });

    const downloadOps = photoFiles
      .filter((pf) => !localPhotoIds.has(pf.name))
      .map(async (pf) => {
        try {
          const blob = await downloadFileBlob(token, pf.id);
          const dataUrl = await blobToDataUrl(blob);
          await db.photos.put({
            id: pf.name,
            dataUrl,
            mimeType: pf.mimeType || 'image/jpeg',
            updatedAt: pf.modifiedTime || new Date().toISOString(),
          });
        } catch {
          // ignore individual photo download error
        }
      });

    if (uploadOps.length > 0 || downloadOps.length > 0) {
      await Promise.all([...uploadOps, ...downloadOps]);
    }
  };

  await Promise.all([
    dirtyMonthsTrack(),
    profileTrack(),
    schedulesTrack(),
    liveTimersTrack(),
    photosTrack(),
  ]);

  // Wave 3: Parallel AI Docs/Sheet + Google Calendar + Google Tasks (runs AFTER Wave 2 Drive push succeeds!)
  let aiDocUpdated = false;
  let aiDocLink: string | undefined;
  let aiDocId = config.aiDocId;
  let aiQuickDocId = config.aiQuickDocId;
  let aiSheetId = config.aiSheetId;

  const shouldUpdateAi =
    opts?.forceAiDoc ||
    pushedMonths.length > 0 ||
    incomingRecords.length > 0 ||
    ingestedFromTasks > 0 ||
    ingestedFromCalendar > 0 ||
    schedulesDirtyState.isDirty ||
    !aiDocId ||
    !aiQuickDocId ||
    !aiSheetId;

  const predictions = computePredictions(mergedAll);

  const upsertWithSelfHeal = async (
    existingId: string | undefined,
    uploader: (id?: string) => Promise<DriveFileMeta>
  ): Promise<DriveFileMeta> => {
    try {
      return await uploader(existingId);
    } catch (err) {
      if (existingId) {
        return uploader(undefined);
      }
      throw err;
    }
  };

  const aiDocsTrack = async () => {
    if (!shouldUpdateAi) return;
    const quickDocName = `[${profile.name}] 아기시간 지금현황`;
    const docName = `[${profile.name}] 육아 상세기록 (최근14일)`;
    const legacyDocName = `[${profile.name}] 육아 현황 및 최근 기록 (AI용)`;
    const sheetName = `[${profile.name}] 일별 육아 통계 (AI용)`;

    let fetchedRootForDocs: DriveFileMeta[] | null = rootFilesCache;
    if (!aiQuickDocId || !aiDocId || !aiSheetId) {
      fetchedRootForDocs = await getRootFiles();
    }

    const existingQuickId =
      aiQuickDocId ||
      fetchedRootForDocs?.find(
        (f) => f.name === quickDocName && f.mimeType === 'application/vnd.google-apps.document'
      )?.id;
    const existingDocId =
      aiDocId ||
      fetchedRootForDocs?.find(
        (f) =>
          (f.name === docName || f.name === legacyDocName) &&
          f.mimeType === 'application/vnd.google-apps.document'
      )?.id;
    const existingSheetId =
      aiSheetId ||
      fetchedRootForDocs?.find(
        (f) => f.name === sheetName && f.mimeType === 'application/vnd.google-apps.spreadsheet'
      )?.id;

    const quickHtml = buildAiQuickSnapshotHtml(profile, mergedAll, mergedScheds, predictions);
    const html = buildAiSummaryHtml(profile, mergedAll, mergedScheds, predictions);
    const csv = buildDailyStatsCsv(mergedAll);

    const [quickRes, docRes, sheetRes] = await Promise.all([
      upsertWithSelfHeal(existingQuickId, (id) =>
        upsertGoogleDocFromHtml(token, config.folderId, quickDocName, quickHtml, id)
      ),
      upsertWithSelfHeal(existingDocId, (id) =>
        upsertGoogleDocFromHtml(token, config.folderId, docName, html, id)
      ),
      upsertWithSelfHeal(existingSheetId, (id) =>
        upsertGoogleSheetFromCsv(token, config.folderId, sheetName, csv, id)
      ),
    ]);

    aiQuickDocId = quickRes.id;
    aiDocId = docRes.id;
    aiDocLink = docRes.webViewLink;
    aiSheetId = sheetRes.id;

    if (fetchedRootForDocs) {
      await Promise.all([
        trashDuplicateRootFiles(
          token,
          fetchedRootForDocs,
          aiQuickDocId,
          [quickDocName],
          'application/vnd.google-apps.document'
        ),
        trashDuplicateRootFiles(
          token,
          fetchedRootForDocs,
          aiDocId,
          [docName, legacyDocName],
          'application/vnd.google-apps.document'
        ),
        trashDuplicateRootFiles(
          token,
          fetchedRootForDocs,
          aiSheetId,
          [sheetName],
          'application/vnd.google-apps.spreadsheet'
        ),
      ]);
    }

    aiDocUpdated = true;
  };

  const calendarTrack = async () => {
    if (
      config.calendarSyncEnabled === false ||
      (!shouldUpdateAi && lastCalendarSyncAt && calendarCleanupTargets.length === 0)
    ) {
      return;
    }
    if (!hasGrantedCalendarScope()) {
      calendarSyncError =
        'Google 로그인 동의 화면에서 Google Calendar 권한 체크박스를 선택해 주시면 OK Google/제미나이 라이브 연동이 활성화됩니다.';
      return;
    }
    try {
      if (shouldUpdateAi || !lastCalendarSyncAt) {
        const calRes = await syncAgisiganCalendar(
          token,
          config,
          profile,
          mergedAll,
          mergedScheds,
          predictions,
          new Date(),
          prefetchedCal
        );
        calendarId = calRes.calendarId;
      }
      // Only delete inbox events after Wave 2 Drive push and Calendar summary upsert succeeded
      if (calendarCleanupTargets.length > 0) {
        await deleteCalendarInboxEvents(token, calendarCleanupTargets);
      }
      lastCalendarSyncAt = new Date().toISOString();
      calendarSyncError = undefined;
    } catch (err) {
      calendarSyncError = err instanceof Error ? err.message : String(err);
    }
  };

  const tasksTrack = async () => {
    if (
      config.tasksSyncEnabled === false ||
      (!shouldUpdateAi && lastTasksSyncAt && tasksCleanupTargets.length === 0)
    ) {
      return;
    }
    if (!hasGrantedTasksScope()) {
      tasksSyncError =
        'Google 로그인 동의 화면에서 Google Tasks 권한 체크박스를 선택해 주시면 1홉 초고속 조회가 활성화됩니다.';
      return;
    }
    try {
      if (shouldUpdateAi || !lastTasksSyncAt) {
        const tasksRes = await syncAgisiganTasks(
          token,
          config,
          profile,
          mergedAll,
          mergedScheds,
          predictions,
          new Date(),
          prefetchedTasks
        );
        tasksListId = tasksRes.tasksListId;
      }
      // Only delete inbox tasks after Wave 2 Drive push and summary task upsert succeeded
      if (tasksCleanupTargets.length > 0) {
        await deleteInboxTasks(token, tasksCleanupTargets);
      }
      lastTasksSyncAt = new Date().toISOString();
      tasksSyncError = undefined;
    } catch (err) {
      tasksSyncError = err instanceof Error ? err.message : String(err);
    }
  };

  await Promise.all([aiDocsTrack(), calendarTrack(), tasksTrack()]);

  const syncedAt = new Date().toISOString();
  await setMeta('remoteFileModifiedTimes', nextRemoteTimes);
  await saveSyncConfig({
    ...config,
    syncFolderId,
    photosFolderId,
    aiDocId,
    aiQuickDocId,
    aiSheetId,
    calendarId,
    lastCalendarSyncAt,
    calendarSyncError,
    tasksListId,
    lastTasksSyncAt,
    tasksSyncError,
    lastSyncAt: syncedAt,
    ...(aiDocUpdated ? { lastAiDocSyncAt: syncedAt } : {}),
  });

  return {
    syncedAt,
    pulledRecords: incomingRecords.length,
    pushedMonths,
    aiDocUpdated,
    aiDocLink,
    ingestedFromTasks,
    ingestedFromCalendar,
  };
}
