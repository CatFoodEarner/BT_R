import {
  clearDirtyMonths,
  db,
  getDefaultProfile,
  getMeta,
  getSyncConfig,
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

let inFlightSync: Promise<SyncProgressResult> | null = null;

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

export async function syncWithDrive(opts?: {
  interactive?: boolean;
  forceAiDoc?: boolean;
  forceConsent?: boolean;
}): Promise<SyncProgressResult> {
  if (inFlightSync) {
    return inFlightSync;
  }
  inFlightSync = runSyncWithDriveInternal(opts).finally(() => {
    inFlightSync = null;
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
    localAll,
    initialProfile,
  ] = await Promise.all([
    resolveAndListSubfolder(config.syncFolderId, 'sync'),
    resolveAndListSubfolder(config.photosFolderId, 'photos'),
    calFetchPromise,
    tasksFetchPromise,
    getMeta<Record<string, string>>('remoteFileModifiedTimes', {}),
    db.records.toArray(),
    getDefaultProfile(),
  ]);

  const syncFolderId = syncDirRes.folderId;
  const syncFiles = syncDirRes.files;
  const photosFolderId = photosDirRes.folderId;
  const photoFiles = photosDirRes.files;
  let profile = initialProfile;

  const fileMap = new Map<string, DriveFileMeta>();
  for (const f of syncFiles) fileMap.set(f.name, f);

  // 1. Parallel pull of changed remote records (archives + all caregivers' deltas)
  const nextRemoteTimes: Record<string, string> = { ...lastRemoteTimes };
  const incomingRecords: BabyRecord[] = [];
  const ourDeltaPrefix = `delta_${config.caregiverId}_`;

  const recordFilesToDownload = syncFiles.filter((f) => {
    const isArchive = f.name.startsWith('archive_') && f.name.endsWith('.json');
    const isDelta = f.name.startsWith('delta_') && f.name.endsWith('.json');
    if (!isArchive && !isDelta) return false;
    return !(f.modifiedTime && lastRemoteTimes[f.name] === f.modifiedTime);
  });

  if (recordFilesToDownload.length > 0) {
    await Promise.all(
      recordFilesToDownload.map(async (f) => {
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
      })
    );
  }

  let mergedAll = mergeRecordsLWW(localAll, incomingRecords);
  if (incomingRecords.length > 0) {
    await db.records.bulkPut(mergedAll);
  }

  // 1.5. Ingest Gemini inbox records from Calendar & Tasks snapshots before pushing to Drive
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
      config.caregiverName || config.caregiverId
    );
    calendarCleanupTargets = calIngest.cleanupTargets;
    if (calIngest.newRecords.length > 0) {
      mergedAll = mergeRecordsLWW(mergedAll, calIngest.newRecords);
      await db.records.bulkPut(calIngest.newRecords);
      await markMonthsDirty(
        Array.from(new Set(calIngest.newRecords.map((r) => monthKeyFromIso(r.startTime))))
      );
      ingestedFromCalendar = calIngest.newRecords.length;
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
      config.caregiverName || config.caregiverId
    );
    tasksCleanupTargets = ingestRes.cleanupTargets;
    if (ingestRes.newRecords.length > 0) {
      mergedAll = mergeRecordsLWW(mergedAll, ingestRes.newRecords);
      await db.records.bulkPut(ingestRes.newRecords);
      await markMonthsDirty(
        Array.from(new Set(ingestRes.newRecords.map((r) => monthKeyFromIso(r.startTime))))
      );
      ingestedFromTasks = ingestRes.newRecords.length;
    }
  }

  // Wave 2: Parallel push of dirty months, profile, schedules, live timers, and photos
  const [
    dirtyMonths,
    dirtyProfile,
    localScheds,
    dirtySchedules,
    allLocalTimers,
    dirtyTimer,
    localPhotos,
  ] = await Promise.all([
    getMeta<string[]>('dirtyMonths', []),
    getMeta<boolean>('dirtyProfile', false),
    db.schedules.toArray(),
    getMeta<boolean>('dirtySchedules', false),
    db.liveTimers.toArray(),
    getMeta<boolean>('dirtyTimer', false),
    db.photos.toArray(),
  ]);

  const curMonth = currentMonthKey();
  const pushedMonths: string[] = [];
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
          // Only write our own caregiver delta file so spouse files are never overwritten
          const myRecs = monthRecs.filter(
            (r) =>
              r.createdBy === config.caregiverId ||
              r.createdBy === config.caregiverName ||
              r.createdBy === 'babytime_import'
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
      })
    );
    await clearDirtyMonths(pushedMonths);
  };

  const profileTrack = async () => {
    const remoteProfileFile = fileMap.get('profile.json');
    if (remoteProfileFile && remoteProfileFile.modifiedTime !== lastRemoteTimes['profile.json']) {
      try {
        const rp = JSON.parse(await downloadFileText(token, remoteProfileFile.id)) as BabyProfile;
        if (rp.updatedAt > profile.updatedAt) {
          profile = { ...rp, id: 'default' };
          await db.profiles.put(profile);
        }
        if (remoteProfileFile.modifiedTime) {
          nextRemoteTimes['profile.json'] = remoteProfileFile.modifiedTime;
        }
      } catch {
        // ignore
      }
    }
    if (dirtyProfile || !remoteProfileFile) {
      const up = await upsertJsonFile(
        token,
        syncFolderId,
        'profile.json',
        profile,
        remoteProfileFile?.id
      );
      if (up.modifiedTime) nextRemoteTimes['profile.json'] = up.modifiedTime;
      await setMeta('dirtyProfile', false);
    }
  };

  const schedulesTrack = async () => {
    const remoteSchedFile = fileMap.get('schedules.json');
    if (remoteSchedFile && remoteSchedFile.modifiedTime !== lastRemoteTimes['schedules.json']) {
      try {
        const rs = JSON.parse(await downloadFileText(token, remoteSchedFile.id)) as ScheduleItem[];
        mergedScheds = mergeSchedulesLWW(localScheds, rs);
        await db.schedules.bulkPut(mergedScheds);
        if (remoteSchedFile.modifiedTime) {
          nextRemoteTimes['schedules.json'] = remoteSchedFile.modifiedTime;
        }
      } catch {
        // ignore
      }
    }
    if (dirtySchedules || !remoteSchedFile) {
      const up = await upsertJsonFile(
        token,
        syncFolderId,
        'schedules.json',
        mergedScheds,
        remoteSchedFile?.id
      );
      if (up.modifiedTime) nextRemoteTimes['schedules.json'] = up.modifiedTime;
      await setMeta('dirtySchedules', false);
    }
  };

  const liveTimersTrack = async () => {
    const myTimerName = `live_timer_${config.caregiverId}.json`;
    const myTimers = allLocalTimers.filter((t) => t.caregiverId === config.caregiverId);

    const pushTimerOp = dirtyTimer
      ? upsertJsonFile(
          token,
          syncFolderId,
          myTimerName,
          myTimers,
          fileMap.get(myTimerName)?.id
        ).then(async (up) => {
          if (up.modifiedTime) nextRemoteTimes[myTimerName] = up.modifiedTime;
          await setMeta('dirtyTimer', false);
        })
      : Promise.resolve();

    const partnerFiles = syncFiles.filter(
      (f) =>
        f.name.startsWith('live_timer_') &&
        f.name !== myTimerName &&
        f.name.endsWith('.json') &&
        !(f.modifiedTime && lastRemoteTimes[f.name] === f.modifiedTime)
    );

    const pullTimersOp = Promise.all(
      partnerFiles.map(async (f) => {
        try {
          const partnerTimers = JSON.parse(await downloadFileText(token, f.id)) as LiveTimer[];
          const cgId = f.name.replace('live_timer_', '').replace('.json', '');
          const existingPartner = allLocalTimers.filter((t) => t.caregiverId === cgId);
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
    dirtySchedules ||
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
