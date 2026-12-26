import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBabytimeInputs } from '../importers/babytimeParser';
import { advanceSyncedRevs, computePendingMonthRevs, isRevDirty } from '../db/database';
import type { BabyProfile, BabyRecord, LiveTimer, ScheduleItem } from '../types/baby';
import { computePredictions } from '../utils/predictions';
import {
  buildAiQuickSnapshotHtml,
  buildAiSummaryHtml,
  buildDailyStatsCsv,
} from './aiDocGenerator';
import {
  buildCalendarPlan,
  ingestCalendarInboxEvents,
  parseCalendarInboxEvent,
  type CalendarEventResource,
  type CalendarInboxSnapshot,
} from './calendarSync';
import {
  APPSSCRIPT_MANIFEST_JSON,
  buildAppsScriptCode,
  clearCachedAccessToken,
  fetchAppsScriptAccessToken,
  hasAppsScriptBridge,
} from './googleAuth';
import {
  decodeShareCode,
  encodeShareCode,
  findZombieTimerIdsFromRecords,
  mergeRecordsLWW,
  selectDeltaRecordsForCaregiver,
} from './syncEngine';
import {
  buildTasksPayload,
  ingestTasksInboxFromSnapshot,
  ingestTasksInboxRecords,
  parseTaskInboxItem,
  type TaskResource,
  type TasksSnapshot,
} from './tasksSync';

function makeRec(overrides: Partial<BabyRecord>): BabyRecord {
  return {
    id: 'r1',
    type: 'formula',
    startTime: '2026-11-28T10:00:00',
    amountMl: 120,
    createdAt: '2026-11-28T10:00:00.000Z',
    updatedAt: '2026-11-28T10:00:00.000Z',
    createdBy: 'mom',
    ...overrides,
  };
}

describe('mergeRecordsLWW', () => {
  it('merges concurrent caregiver writes without losing either record', () => {
    const momLocal = [makeRec({ id: 'm1', createdBy: 'mom' })];
    const dadIncoming = [makeRec({ id: 'd1', type: 'diaper', createdBy: 'dad' })];

    const merged = mergeRecordsLWW(momLocal, dadIncoming);
    expect(merged).toHaveLength(2);
    expect(merged.map((r) => r.id).sort()).toEqual(['d1', 'm1']);
  });

  it('keeps the newer updatedAt version and honors tombstones', () => {
    const oldLocal = [
      makeRec({ id: 'r1', amountMl: 100, updatedAt: '2026-11-28T10:00:00.000Z' }),
    ];
    const newerIncoming = [
      makeRec({ id: 'r1', amountMl: 150, updatedAt: '2026-11-28T10:05:00.000Z' }),
    ];
    const m1 = mergeRecordsLWW(oldLocal, newerIncoming);
    expect(m1[0].amountMl).toBe(150);

    const deletedIncoming = [
      makeRec({
        id: 'r1',
        amountMl: 150,
        updatedAt: '2026-11-28T10:06:00.000Z',
        deletedAt: '2026-11-28T10:06:00.000Z',
      }),
    ];
    const m2 = mergeRecordsLWW(m1, deletedIncoming);
    expect(m2[0].deletedAt).toBe('2026-11-28T10:06:00.000Z');
  });
});

describe('Share code roundtrip', () => {
  it('encodes and decodes caregiver setup code', () => {
    const code = encodeShareCode({
      v: 1,
      clientId: '12345.apps.googleusercontent.com',
      folderId: 'folder_abc',
      folderName: 'Agisigan',
      calendarId: 'cal_xyz',
    });
    const decoded = decodeShareCode(code);
    expect(decoded?.clientId).toBe('12345.apps.googleusercontent.com');
    expect(decoded?.folderId).toBe('folder_abc');
    expect(decoded?.folderName).toBe('Agisigan');
    expect(decoded?.calendarId).toBe('cal_xyz');
  });
});

describe('AI Doc & CSV generator', () => {
  const profile: BabyProfile = {
    id: 'default',
    name: '아기',
    birthDate: '2026-01-01',
    customSlotLabel: '안약',
    updatedAt: '2026-11-28T18:00:00Z',
  };
  const schedules: ScheduleItem[] = [
    {
      id: 's1',
      title: '목욕하기',
      category: 'bath',
      intervalHours: 48,
      timeOfDay: '19:30',
      enabled: true,
      notifyEnabled: true,
      updatedAt: '2026-11-28T18:00:00Z',
    },
  ];

  it('generates structured Korean Google Doc HTML and CSV from synthetic records', () => {
    const syntheticRecords: BabyRecord[] = [
      makeRec({
        id: 'ns1',
        type: 'night_sleep',
        startTime: '2026-11-27T21:15:00',
        endTime: '2026-11-28T06:30:00',
        durationMin: 555,
        amountMl: undefined,
      }),
      makeRec({ id: 'f1', type: 'formula', startTime: '2026-11-28T09:00:00', amountMl: 150 }),
      makeRec({ id: 'f_yest', type: 'formula', startTime: '2026-11-27T14:00:00', amountMl: 200 }),
      makeRec({ id: 'solid_yest', type: 'solid', startTime: '2026-11-27T12:00:00', amountMl: 70, amountUnit: 'ml', foodItems: ['소고기미음'] }),
      makeRec({ id: 'w1', type: 'water', startTime: '2026-11-28T10:30:00', amountMl: 40 }),
      makeRec({
        id: 'nap1',
        type: 'nap',
        startTime: '2026-11-28T14:00:00',
        endTime: '2026-11-28T15:00:00',
        durationMin: 60,
        amountMl: undefined,
      }),
      makeRec({ id: 'b1', type: 'bath', startTime: '2026-11-27T19:30:00', amountMl: undefined }),
      makeRec({
        id: 'd1',
        type: 'diaper',
        startTime: '2026-11-28T11:00:00',
        amountMl: undefined,
        diaperType: 'both',
        stoolColor: '#D29335',
      }),
    ];
    const now = new Date('2026-11-28T18:10:00+09:00');
    const predictions = computePredictions(syntheticRecords, now);
    const html = buildAiSummaryHtml(profile, syntheticRecords, schedules, predictions, now);

    expect(html).toContain('마지막 목욕');
    expect(html).toContain('황금변(#D29335)');
    expect(html).toContain('목욕하기');
    expect(html).toContain('아기');

    const csv = buildDailyStatsCsv(syntheticRecords);
    expect(csv.startsWith('\uFEFF날짜,분유(ml)')).toBe(true);
    expect(csv).toContain('2026-11-28');

    const quickHtml = buildAiQuickSnapshotHtml(
      profile,
      syntheticRecords,
      schedules,
      predictions,
      now
    );
    expect(quickHtml).toContain('아기시간 지금현황');
    expect(quickHtml).toContain('마지막 목욕');
    expect(quickHtml).toContain('마지막 물');
    expect(quickHtml).toContain('물 40ml');
    expect(quickHtml).toContain('젖병150ml');
    expect(quickHtml).toContain('어제(2026-11-27) 누적');
    expect(quickHtml).toContain('젖병200ml');
    expect(quickHtml).toContain('이유식1회70ml');
    expect(quickHtml).toContain('오후 9:15');
    expect(quickHtml).toContain('오전 6:30');
    expect(quickHtml.length).toBeLessThan(8000);

    const calEvents = buildCalendarPlan(
      profile,
      syntheticRecords,
      schedules,
      predictions,
      now
    );
    const snapshotEv = calEvents.find((e) => e.agisiganKey === 'today_snapshot');
    expect(snapshotEv).toBeDefined();
    expect(snapshotEv!.description).toContain('오후 9:15');
    expect(snapshotEv!.description).toContain('물 40ml');
    const yestSummaryEv = calEvents.find((e) => e.agisiganKey === 'day_summary_2026-11-27');
    expect(yestSummaryEv).toBeDefined();
    expect(yestSummaryEv!.summary).toContain('젖병200ml');
    expect(yestSummaryEv!.summary).toContain('이유식1회70ml');
    expect(calEvents.some((e) => e.agisiganKey === 'rec_ns1' && e.summary.includes('밤잠'))).toBe(
      true
    );
    expect(calEvents.some((e) => e.agisiganKey === 'rec_b1' && e.summary.includes('목욕'))).toBe(
      true
    );
    expect(
      calEvents.some((e) => e.agisiganKey === 'sched_s1' && e.summary.includes('목욕하기'))
    ).toBe(true);

    const tasks = buildTasksPayload(profile, syntheticRecords, schedules, predictions, now);
    expect(tasks.statusTitle).toContain('지금현황');
    expect(tasks.statusNotes.length).toBeLessThanOrEqual(7500);
    expect(tasks.statusNotes).toContain('어제(2026-11-27)');
    expect(tasks.statusNotes).toContain('젖병200ml');
    expect(tasks.statusNotes).toContain('이유식1회70ml');
    expect(tasks.statusNotes).toContain('오후 9:15');
    expect(tasks.statsTitle).toContain('최근 14일');
    expect(tasks.statsNotes.length).toBeLessThanOrEqual(7500);
  });

  const parentDir = path.resolve(__dirname, '..', '..', '..');
  const latestZipName = fs.existsSync(parentDir)
    ? fs
        .readdirSync(parentDir)
        .filter((f) => f.startsWith('Activity_') && f.endsWith('.zip'))
        .sort()
        .pop()
    : undefined;
  const realNovZipPath = latestZipName ? path.join(parentDir, latestZipName) : '';

  it.skipIf(!realNovZipPath || !fs.existsSync(realNovZipPath))(
    'generates structured Korean Google Doc HTML containing latest bath and stats from real BabyTime data',
    async () => {
      const buf = fs.readFileSync(realNovZipPath);
      const parsed = await parseBabytimeInputs([
        {
          name: latestZipName!,
          buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        },
      ]);

      const now = new Date('2026-11-28T18:10:00+09:00');
      const predictions = computePredictions(parsed.records, now);
      const html = buildAiSummaryHtml(profile, parsed.records, schedules, predictions, now);

      expect(html).toContain('마지막 목욕');
      expect(html).toContain('마지막 대변');
      expect(html).toContain('목욕하기');
      expect(html).toContain('아기');

      const csv = buildDailyStatsCsv(parsed.records);
      expect(csv.startsWith('\uFEFF날짜,분유(ml)')).toBe(true);
      expect(csv).toContain('2026-11-28');
    }
  );
});

describe('Google Tasks [기록] inbox parser & deduplication', () => {
  const profile: BabyProfile = {
    id: 'default',
    name: '아기',
    birthDate: '2026-01-01',
    customSlotLabel: '안약',
    updatedAt: '2026-11-29T00:00:00Z',
  };
  const now = new Date('2026-11-29T15:00:00+09:00');

  it('parses all record types including overnight night_sleep and notes', () => {
    const cases: { task: TaskResource; assertFn: (rec: BabyRecord) => void }[] = [
      {
        task: { id: 't_formula', title: '[기록] 2026-11-29 14:30 | 분유 | 140ml', notes: '잘 먹음' },
        assertFn: (r) => {
          expect(r.type).toBe('formula');
          expect(r.startTime).toBe('2026-11-29T14:30:00');
          expect(r.amountMl).toBe(140);
          expect(r.amountUnit).toBe('ml');
          expect(r.memo).toBe('잘 먹음');
        },
      },
      {
        task: { id: 't_water', title: '[기록] 2026-11-29 15:05 | 물 | 30ml' },
        assertFn: (r) => {
          expect(r.type).toBe('water');
          expect(r.amountMl).toBe(30);
          expect(r.amountUnit).toBe('ml');
        },
      },
      {
        task: { id: 't_solid', title: '[기록] 2026-11-29 12:00 | 이유식 | 소고기미음 80g' },
        assertFn: (r) => {
          expect(r.type).toBe('solid');
          expect(r.amountMl).toBe(80);
          expect(r.amountUnit).toBe('g');
          expect(r.foodItems).toEqual(['소고기미음']);
        },
      },
      {
        task: { id: 't_nap', title: '[기록] 2026-11-29 13:00~14:15 | 낮잠 | 75분' },
        assertFn: (r) => {
          expect(r.type).toBe('nap');
          expect(r.startTime).toBe('2026-11-29T13:00:00');
          expect(r.endTime).toBe('2026-11-29T14:15:00');
          expect(r.durationMin).toBe(75);
        },
      },
      {
        task: { id: 't_night', title: '[기록] 2026-11-28 21:30~06:40 | 밤잠 | 통잠' },
        assertFn: (r) => {
          expect(r.type).toBe('night_sleep');
          expect(r.startTime).toBe('2026-11-28T21:30:00');
          expect(r.endTime).toBe('2026-11-29T06:40:00');
          expect(r.durationMin).toBe(550);
          expect(r.memo).toBe('통잠');
        },
      },
      {
        task: { id: 't_breast', title: '[기록] 2026-11-29 10:00 | 모유 | 왼쪽 12분' },
        assertFn: (r) => {
          expect(r.type).toBe('breast');
          expect(r.breastSide).toBe('left');
          expect(r.leftMin).toBe(12);
          expect(r.durationMin).toBe(12);
        },
      },
      {
        task: { id: 't_pee', title: '[입력] 2026-11-29 11:10 | 기저귀 | 소변' },
        assertFn: (r) => {
          expect(r.type).toBe('diaper');
          expect(r.diaperType).toBe('pee');
        },
      },
      {
        task: { id: 't_poop', title: '[기록] 2026-11-29 11:20 | 기저귀 | 대변 황금변' },
        assertFn: (r) => {
          expect(r.type).toBe('diaper');
          expect(r.diaperType).toBe('poop');
          expect(r.stoolColor).toBe('#D29335');
        },
      },
      {
        task: { id: 't_both', title: '[기록] 2026-11-29 11:30 | 위생 | 소변+대변' },
        assertFn: (r) => {
          expect(r.type).toBe('diaper');
          expect(r.diaperType).toBe('both');
        },
      },
      {
        task: { id: 't_bath', title: '[기록] 2026-11-29 19:00 | 목욕 | 저녁 목욕' },
        assertFn: (r) => {
          expect(r.type).toBe('bath');
          expect(r.memo).toBe('저녁 목욕');
        },
      },
      {
        task: { id: 't_temp', title: '[기록] 2026-11-29 16:00 | 체온 | 36.8도' },
        assertFn: (r) => {
          expect(r.type).toBe('temperature');
          expect(r.temperatureC).toBe(36.8);
        },
      },
      {
        task: { id: 't_growth', title: '[기록] 2026-11-29 09:30 | 성장 | 8.5kg 70.2cm 머리 43.5cm' },
        assertFn: (r) => {
          expect(r.type).toBe('growth');
          expect(r.weightKg).toBe(8.5);
          expect(r.heightCm).toBe(70.2);
          expect(r.headCm).toBe(43.5);
        },
      },
      {
        task: { id: 't_custom', title: '[기록] 2026-11-29 09:00 | 안약 | 왼쪽 1방울' },
        assertFn: (r) => {
          expect(r.type).toBe('custom_a');
          expect(r.customLabel).toBe('안약');
        },
      },
      {
        task: {
          id: 't_fallback',
          title: '[기록] 분유 | 120ml',
          updated: '2026-11-29T05:15:00.000Z',
        },
        assertFn: (r) => {
          expect(r.type).toBe('formula');
          expect(r.amountMl).toBe(120);
          expect(r.updatedAt).toBe('2026-11-29T05:15:00.000Z');
        },
      },
    ];

    for (const c of cases) {
      const parsed = parseTaskInboxItem(c.task, profile, 'mom', now);
      expect(parsed, `failed to parse ${c.task.title}`).not.toBeNull();
      expect(parsed!.id).toBe(`gtask_${c.task.id}`);
      expect(parsed!.importHash).toBe(`gtask:${c.task.id}`);
      c.assertFn(parsed!);
    }
  });

  it('prevents duplicates, tombstones resurrection, unparsed deletion, and concurrent device skew', () => {
    const existingRecords: BabyRecord[] = [
      // Active already-ingested task record
      makeRec({
        id: 'gtask_already',
        importHash: 'gtask:already',
        type: 'formula',
        startTime: '2026-11-29T08:00:00',
        amountMl: 120,
      }),
      // Soft-deleted ingested task record (tombstone)
      makeRec({
        id: 'gtask_deleted',
        importHash: 'gtask:deleted',
        type: 'water',
        startTime: '2026-11-29T09:00:00',
        amountMl: 20,
        deletedAt: '2026-11-29T01:00:00.000Z',
      }),
    ];

    const tasks: TaskResource[] = [
      // Summary & normal & completed tasks -> ignored completely
      { id: 'sum1', title: '[아기시간] 아기 지금현황 · 오늘·어제 요약', status: 'needsAction' },
      { id: 'normal1', title: '기저귀 사기', status: 'needsAction' },
      { id: 'done1', title: '[기록] 2026-11-29 10:00 | 분유 | 100ml', status: 'completed' },
      // Already ingested -> skipped insert, scheduled for cleanup
      { id: 'already', title: '[기록] 2026-11-29 08:00 | 분유 | 120ml', status: 'needsAction' },
      // Tombstoned -> NEVER resurrected, still scheduled for cleanup
      { id: 'deleted', title: '[기록] 2026-11-29 09:00 | 물 | 20ml', status: 'needsAction' },
      // Duplicate pair created twice by Gemini -> only 1 inserted, BOTH cleaned up
      {
        id: 'dup_a',
        title: '[기록] 2026-11-29 14:30 | 분유 | 160ml',
        updated: '2026-11-29T05:31:00.000Z',
      },
      {
        id: 'dup_b',
        title: '[기록] 2026-11-29 14:30 | 분유 | 160ml',
        updated: '2026-11-29T05:32:00.000Z',
      },
      // Unparseable empty [기록] -> kept (NOT in cleanupTaskIds), reported in skippedTasks
      { id: 'bad1', title: '[기록]   ', status: 'needsAction' },
    ];

    const res = ingestTasksInboxRecords(tasks, existingRecords, profile, 'mom', now);

    expect(res.newRecords).toHaveLength(1);
    expect(res.newRecords[0].id).toBe('gtask_dup_a');
    expect(res.newRecords[0].amountMl).toBe(160);
    expect(res.cleanupTaskIds).toEqual(['already', 'deleted', 'dup_a', 'dup_b']);
    expect(res.skippedTasks).toEqual(['[기록]']);

    // Concurrent 2-device ingestion produces identical deterministic ID & updatedAt
    const devA = ingestTasksInboxRecords(
      [{ id: 'concurrent1', title: '[기록] 2026-11-29 15:00 | 물 | 40ml', updated: '2026-11-29T06:00:00.000Z' }],
      [],
      profile,
      'mom',
      now
    ).newRecords;
    const devB = ingestTasksInboxRecords(
      [{ id: 'concurrent1', title: '[기록] 2026-11-29 15:00 | 물 | 40ml', updated: '2026-11-29T06:00:00.000Z' }],
      [],
      profile,
      'dad',
      new Date('2026-11-29T15:05:00+09:00')
    ).newRecords;

    expect(devA[0].id).toBe(devB[0].id);
    expect(devA[0].updatedAt).toBe(devB[0].updatedAt);
    expect(mergeRecordsLWW(devA, devB)).toHaveLength(1);
  });

  it('ingests [기록] tasks from @default fallback list and deduplicates across both lists', () => {
    const snapshot: TasksSnapshot = {
      tasksListId: 'list_agisigan',
      existingTasks: [
        { id: 'sum1', title: '[아기시간] 아기 지금현황 · 오늘·어제 요약', status: 'needsAction' },
        {
          id: 'list_dup',
          title: '[기록] 2026-11-29 15:10 | 분유 | 150ml',
          updated: '2026-11-29T06:10:00.000Z',
        },
      ],
      defaultTasks: [
        { id: 'personal1', title: '기저귀 주문하기', status: 'needsAction' },
        {
          id: 'def_only',
          title: '[기록] 2026-11-29 15:15 | 물 | 30ml',
          updated: '2026-11-29T06:15:00.000Z',
        },
        {
          id: 'def_dup',
          title: '[기록] 2026-11-29 15:10 | 분유 | 150ml',
          updated: '2026-11-29T06:11:00.000Z',
        },
      ],
    };

    const res = ingestTasksInboxFromSnapshot(snapshot, [], profile, 'mom', now);

    expect(res.newRecords).toHaveLength(2);
    expect(res.newRecords.map((r) => `${r.type}:${r.amountMl}`).sort()).toEqual([
      'formula:150',
      'water:30',
    ]);
    expect(res.cleanupTargets).toEqual([
      { listId: 'list_agisigan', taskId: 'list_dup' },
      { listId: '@default', taskId: 'def_dup' },
      { listId: '@default', taskId: 'def_only' },
    ]);
  });
});

describe('Google Calendar [기록] inbox parser & deduplication', () => {
  const profile: BabyProfile = {
    id: 'default',
    name: '아기',
    birthDate: '2026-01-01',
    customSlotLabel: '안약',
    updatedAt: '2026-11-29T00:00:00Z',
  };
  const now = new Date('2026-11-29T15:00:00+09:00');

  it('parses point-in-time and duration Calendar events cleanly', () => {
    const cases: { ev: CalendarEventResource; assertFn: (r: BabyRecord) => void }[] = [
      {
        // Point-in-time: default 30m Calendar slot must NOT leak into endTime/durationMin
        ev: {
          id: 'ev_formula',
          summary: '[기록] 분유 140ml',
          start: { dateTime: '2026-11-29T14:30:00+09:00' },
          end: { dateTime: '2026-11-29T15:00:00+09:00' },
          updated: '2026-11-29T05:30:00.000Z',
        },
        assertFn: (r) => {
          expect(r.type).toBe('formula');
          expect(r.startTime).toBe('2026-11-29T14:30:00');
          expect(r.endTime).toBeUndefined();
          expect(r.durationMin).toBeUndefined();
          expect(r.amountMl).toBe(140);
          expect(r.amountUnit).toBe('ml');
        },
      },
      {
        ev: {
          id: 'ev_water',
          summary: '[기록] 물 30ml',
          start: { dateTime: '2026-11-29T15:05:00+09:00' },
          end: { dateTime: '2026-11-29T15:35:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('water');
          expect(r.amountMl).toBe(30);
          expect(r.endTime).toBeUndefined();
        },
      },
      {
        ev: {
          id: 'ev_solid',
          summary: '[기록] 이유식 소고기미음 80g',
          start: { dateTime: '2026-11-29T12:00:00+09:00' },
          end: { dateTime: '2026-11-29T12:30:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('solid');
          expect(r.foodItems).toEqual(['소고기미음']);
          expect(r.amountMl).toBe(80);
          expect(r.amountUnit).toBe('g');
          expect(r.endTime).toBeUndefined();
        },
      },
      {
        ev: {
          id: 'ev_diaper',
          summary: '[기록] 기저귀 대변 황금변',
          start: { dateTime: '2026-11-29T11:20:00+09:00' },
          end: { dateTime: '2026-11-29T11:30:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('diaper');
          expect(r.diaperType).toBe('poop');
          expect(r.stoolColor).toBe('#D29335');
          expect(r.endTime).toBeUndefined();
        },
      },
      {
        ev: {
          id: 'ev_temp',
          summary: '[기록] 체온 36.8도',
          start: { dateTime: '2026-11-29T16:00:00+09:00' },
          end: { dateTime: '2026-11-29T16:10:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('temperature');
          expect(r.temperatureC).toBe(36.8);
          expect(r.endTime).toBeUndefined();
        },
      },
      {
        ev: {
          id: 'ev_growth',
          summary: '[기록] 성장 8.5kg 70.2cm 머리 43.5cm',
          start: { dateTime: '2026-11-29T09:30:00+09:00' },
          end: { dateTime: '2026-11-29T10:00:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('growth');
          expect(r.weightKg).toBe(8.5);
          expect(r.heightCm).toBe(70.2);
          expect(r.headCm).toBe(43.5);
          expect(r.endTime).toBeUndefined();
        },
      },
      {
        ev: {
          id: 'ev_custom',
          summary: '[기록] 안약',
          description: '왼쪽 1방울',
          start: { dateTime: '2026-11-29T09:00:00+09:00' },
          end: { dateTime: '2026-11-29T09:10:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('custom_a');
          expect(r.customLabel).toBe('안약');
          expect(r.memo).toBe('왼쪽 1방울');
          expect(r.endTime).toBeUndefined();
        },
      },
      {
        // Sleep duration extracted from structured Calendar start/end
        ev: {
          id: 'ev_nap',
          summary: '[기록] 낮잠',
          start: { dateTime: '2026-11-29T13:00:00+09:00' },
          end: { dateTime: '2026-11-29T14:15:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('nap');
          expect(r.startTime).toBe('2026-11-29T13:00:00');
          expect(r.endTime).toBe('2026-11-29T14:15:00');
          expect(r.durationMin).toBe(75);
        },
      },
      {
        // Overnight night_sleep across midnight
        ev: {
          id: 'ev_night',
          summary: '[기록] 밤잠',
          start: { dateTime: '2026-11-28T21:30:00+09:00' },
          end: { dateTime: '2026-11-29T06:40:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('night_sleep');
          expect(r.startTime).toBe('2026-11-28T21:30:00');
          expect(r.endTime).toBe('2026-11-29T06:40:00');
          expect(r.durationMin).toBe(550);
        },
      },
      {
        // Start-only sleep event must NOT infer endTime from default 1h Calendar block
        ev: {
          id: 'ev_nap_start',
          summary: '[기록] 낮잠 시작',
          start: { dateTime: '2026-11-29T15:10:00+09:00' },
          end: { dateTime: '2026-11-29T16:10:00+09:00' },
        },
        assertFn: (r) => {
          expect(r.type).toBe('nap');
          expect(r.startTime).toBe('2026-11-29T15:10:00');
          expect(r.endTime).toBeUndefined();
          expect(r.durationMin).toBeUndefined();
        },
      },
    ];

    for (const c of cases) {
      const parsed = parseCalendarInboxEvent(c.ev, profile, 'mom', now);
      expect(parsed, `failed to parse ${c.ev.summary}`).not.toBeNull();
      expect(parsed!.id).toBe(`gcal_${c.ev.id}`);
      expect(parsed!.importHash).toBe(`gcal:${c.ev.id}`);
      c.assertFn(parsed!);
    }
  });

  it('prevents duplicates, tombstone resurrection, personal-event loss, and cross-calendar copies', () => {
    const existingRecords: BabyRecord[] = [
      makeRec({
        id: 'gcal_already',
        importHash: 'gcal:already',
        type: 'formula',
        startTime: '2026-11-29T08:00:00',
        amountMl: 120,
      }),
      makeRec({
        id: 'gcal_deleted',
        importHash: 'gcal:deleted',
        type: 'water',
        startTime: '2026-11-29T09:00:00',
        amountMl: 20,
        deletedAt: '2026-11-29T01:00:00.000Z',
      }),
    ];

    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'cal_agisigan',
      dedicatedEvents: [
        // App-managed event -> NEVER ingested or deleted
        {
          id: 'managed1',
          summary: '[기록] 분유 100ml',
          extendedProperties: { private: { agisiganKey: 'rec_managed1' } },
          start: { dateTime: '2026-11-29T07:00:00+09:00' },
        },
        // Cancelled event -> ignored
        {
          id: 'cancel1',
          status: 'cancelled',
          summary: '[기록] 분유 100ml',
          start: { dateTime: '2026-11-29T07:30:00+09:00' },
        },
        // Already ingested -> skipped insert, scheduled for cleanup
        {
          id: 'already',
          summary: '[기록] 분유 120ml',
          start: { dateTime: '2026-11-29T08:00:00+09:00' },
        },
        // Tombstone -> NEVER resurrected, still cleaned up
        {
          id: 'deleted',
          summary: '[기록] 물 20ml',
          start: { dateTime: '2026-11-29T09:00:00+09:00' },
        },
        // Valid new event on dedicated calendar
        {
          id: 'ded_dup',
          summary: '[기록] 분유 160ml',
          start: { dateTime: '2026-11-29T14:30:00+09:00' },
          end: { dateTime: '2026-11-29T15:00:00+09:00' },
          updated: '2026-11-29T05:31:00.000Z',
        },
        // Unparseable empty [기록] -> skippedEvents, NEVER deleted
        {
          id: 'bad1',
          summary: '[기록]   ',
          start: { dateTime: '2026-11-29T15:00:00+09:00' },
        },
      ],
      primaryEvents: [
        // Personal user event -> untouched
        {
          id: 'personal_meeting',
          summary: '병원 예약',
          start: { dateTime: '2026-11-29T10:00:00+09:00' },
        },
        // Same event duplicated onto primary -> deduplicated, cleaned up from primary
        {
          id: 'prim_dup',
          summary: '[기록] 분유 160ml',
          start: { dateTime: '2026-11-29T14:30:00+09:00' },
          end: { dateTime: '2026-11-29T15:00:00+09:00' },
          updated: '2026-11-29T05:32:00.000Z',
        },
        // Event created only on primary calendar
        {
          id: 'prim_only',
          summary: '[입력] 물 40ml',
          start: { dateTime: '2026-11-29T15:20:00+09:00' },
          end: { dateTime: '2026-11-29T15:30:00+09:00' },
          updated: '2026-11-29T06:20:00.000Z',
        },
      ],
    };

    const res = ingestCalendarInboxEvents(snapshot, existingRecords, profile, 'mom', now);

    expect(res.newRecords).toHaveLength(2);
    expect(res.newRecords.map((r) => `${r.id}:${r.type}:${r.amountMl}`).sort()).toEqual([
      'gcal_ded_dup:formula:160',
      'gcal_prim_only:water:40',
    ]);
    expect(res.cleanupTargets).toEqual([
      { calendarId: 'cal_agisigan', eventId: 'already' },
      { calendarId: 'cal_agisigan', eventId: 'deleted' },
      { calendarId: 'cal_agisigan', eventId: 'ded_dup' },
      { calendarId: 'primary', eventId: 'prim_dup' },
      { calendarId: 'primary', eventId: 'prim_only' },
    ]);
    expect(res.skippedEvents).toEqual(['[기록]']);

    // Concurrent 2-device ingestion produces identical deterministic ID & updatedAt
    const devSnap: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'concurrent_cal',
          summary: '[기록] 물 50ml',
          start: { dateTime: '2026-11-29T15:40:00+09:00' },
          updated: '2026-11-29T06:40:00.000Z',
        },
      ],
    };
    const devA = ingestCalendarInboxEvents(devSnap, [], profile, 'mom', now).newRecords;
    const devB = ingestCalendarInboxEvents(
      devSnap,
      [],
      profile,
      'dad',
      new Date('2026-11-29T15:45:00+09:00')
    ).newRecords;

    expect(devA[0].id).toBe(devB[0].id);
    expect(devA[0].updatedAt).toBe(devB[0].updatedAt);
    expect(mergeRecordsLWW(devA, devB)).toHaveLength(1);
  });
});

describe('Google Apps Script OAuth bridge', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearCachedAccessToken();
  });

  it('detects bridge configuration and generates valid manifest & Code.gs templates', () => {
    expect(hasAppsScriptBridge({})).toBe(false);
    expect(hasAppsScriptBridge({ appsScriptUrl: 'https://script.google.com/macros/s/abc/exec' })).toBe(
      false
    );
    expect(
      hasAppsScriptBridge({
        appsScriptUrl: 'https://script.google.com/macros/s/abc/exec',
        appsScriptSecret: 'mysecret1234',
      })
    ).toBe(true);

    const manifest = JSON.parse(APPSSCRIPT_MANIFEST_JSON) as {
      webapp?: { executeAs?: string; access?: string };
      oauthScopes?: string[];
    };
    expect(manifest.webapp?.executeAs).toBe('USER_DEPLOYING');
    expect(manifest.webapp?.access).toBe('ANYONE_ANONYMOUS');
    expect(manifest.oauthScopes).toContain('https://www.googleapis.com/auth/drive');
    expect(manifest.oauthScopes).toContain('https://www.googleapis.com/auth/calendar');
    expect(manifest.oauthScopes).toContain('https://www.googleapis.com/auth/tasks');

    const code = buildAppsScriptCode('secret"123');
    expect(code).toContain('BRIDGE_SECRET = "secret\\"123"');
    expect(code).toContain('ScriptApp.getOAuthToken()');
    expect(code).toContain('ContentService');
    expect(code).toContain('CacheService.getScriptCache()');
    expect(code).toContain('safeEqual(');
    expect(code).toContain('PropertiesService.getScriptProperties()');
  });

  it('fetches token via CORS text/plain POST with redirect follow and verifies scopes', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://script.google.com/')) {
        expect(init?.method).toBe('POST');
        expect(init?.redirect).toBe('follow');
        expect((init?.headers as Record<string, string>)['Content-Type']).toBe(
          'text/plain;charset=utf-8'
        );
        expect(JSON.parse(String(init?.body))).toEqual({ secret: 'topsecret123' });
        return new Response(
          JSON.stringify({ ok: true, access_token: 'ya29.bridge_token', expires_in: 3000 }),
          { status: 200 }
        );
      }
      if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
        return new Response(
          JSON.stringify({
            scope:
              'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks',
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await fetchAppsScriptAccessToken(
      'https://script.google.com/macros/s/deploy123/exec',
      'topsecret123'
    );
    expect(token).toBe('ya29.bridge_token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects secret mismatch or missing Drive scope clearly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: false, error: '비밀키가 일치하지 않습니다.' }), {
          status: 200,
        })
      )
    );
    await expect(
      fetchAppsScriptAccessToken(
        'https://script.google.com/macros/s/deploy123/exec',
        'wrongsecret1'
      )
    ).rejects.toThrow('비밀키가 일치하지 않습니다.');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith('https://script.google.com/')) {
          return new Response(
            JSON.stringify({ ok: true, access_token: 'ya29.noscope', expires_in: 3000 }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ scope: 'https://www.googleapis.com/auth/userinfo.email' }),
          { status: 200 }
        );
      })
    );
    await expect(
      fetchAppsScriptAccessToken(
        'https://script.google.com/macros/s/deploy123/exec',
        'topsecret123'
      )
    ).rejects.toThrow('Google Drive 권한이 없습니다');
  });

  it('ignores external calendar invites with [기록] title while accepting own events', () => {
    const profile: BabyProfile = {
      id: 'default',
      name: '아기',
      customSlotLabel: '안약',
      updatedAt: '2026-11-30T00:00:00Z',
    };
    const now = new Date('2026-11-30T16:00:00+09:00');
    const externalEv: CalendarEventResource = {
      id: 'ext_invite_1',
      summary: '[기록] 분유 140ml',
      creator: { email: 'stranger@example.com', self: false },
      organizer: { email: 'stranger@example.com', self: false },
      start: { dateTime: '2026-11-30T15:00:00+09:00' },
    };
    const ownEv: CalendarEventResource = {
      id: 'own_ev_1',
      summary: '[기록] 물 30ml',
      creator: { email: 'parent@example.com', self: true },
      organizer: { email: 'parent@example.com', self: true },
      start: { dateTime: '2026-11-30T15:10:00+09:00' },
    };

    expect(parseCalendarInboxEvent(externalEv, profile, 'mom', now)).toBeNull();
    const res = ingestCalendarInboxEvents(
      { primaryCalendarId: 'primary', dedicatedEvents: [externalEv, ownEv] },
      [],
      profile,
      'mom',
      now
    );
    expect(res.newRecords).toHaveLength(1);
    expect(res.newRecords[0].id).toBe('gcal_own_ev_1');
    expect(res.cleanupTargets).toEqual([{ calendarId: 'primary', eventId: 'own_ev_1' }]);
    expect(res.skippedEvents).toEqual([]);
  });
});

describe('Sync reliability fixes (delta attribution, zombie timers, monotonic dirty revs)', () => {
  it('includes partner-created records edited or deleted by this caregiver in delta upload', () => {
    const ownRec = makeRec({ id: 'r_own', createdBy: '엄마' });
    const partnerEditedByMe = makeRec({
      id: 'r_partner_edited',
      createdBy: '아빠',
      updatedBy: 'cg_mom',
      deletedAt: '2026-12-04T02:00:00.000Z',
    });
    const untouchedPartnerRec = makeRec({ id: 'r_partner_untouched', createdBy: '아빠' });

    const selected = selectDeltaRecordsForCaregiver(
      [ownRec, partnerEditedByMe, untouchedPartnerRec],
      'cg_mom',
      '엄마'
    );
    expect(selected.map((r) => r.id)).toEqual(['r_own', 'r_partner_edited']);
  });

  it('clears stopped partner zombie timers once matching completed record is present', () => {
    const timers: LiveTimer[] = [
      {
        id: 'timer_cg_dad_nap',
        type: 'nap',
        startedAt: '2026-12-04T02:00:10.000Z',
        accumulatedPausedMs: 0,
        leftMs: 0,
        rightMs: 0,
        caregiverId: 'cg_dad',
        caregiverName: '아빠',
        updatedAt: '2026-12-04T02:00:10.000Z',
      },
      {
        id: 'timer_cg_dad_breast',
        type: 'breast',
        startedAt: '2026-12-04T03:00:00.000Z',
        accumulatedPausedMs: 0,
        leftMs: 0,
        rightMs: 0,
        caregiverId: 'cg_dad',
        caregiverName: '아빠',
        updatedAt: '2026-12-04T03:00:00.000Z',
      },
    ];

    const records: BabyRecord[] = [
      makeRec({
        id: 'completed_nap',
        type: 'nap',
        startTime: '2026-12-04T02:00:00.000Z',
        endTime: '2026-12-04T02:45:00.000Z',
        durationMin: 45,
        amountMl: undefined,
      }),
      // Breast record from earlier unrelated time -> must NOT clear active breast timer
      makeRec({
        id: 'old_breast',
        type: 'breast',
        startTime: '2026-12-04T00:10:00.000Z',
        durationMin: 15,
        amountMl: undefined,
      }),
    ];

    expect(findZombieTimerIdsFromRecords(timers, records)).toEqual(['timer_cg_dad_nap']);
  });

  it('preserves dirty state when local mutations bump revision mid-sync', () => {
    // Pass 1 starts with dirty rev 1 for 202612
    const pendingAtStart = computePendingMonthRevs({ '202612': 1 }, {}, []);
    expect(pendingAtStart).toEqual({ '202612': 1 });

    // User adds/deletes another record mid-upload -> dirtyMonthRevs['202612'] becomes 2
    // Pass 1 finishes and acks rev 1
    const syncedAfterPass1 = advanceSyncedRevs({}, pendingAtStart);
    expect(syncedAfterPass1).toEqual({ '202612': 1 });

    // Pending check still sees rev 2 > synced 1!
    const remainingPending = computePendingMonthRevs({ '202612': 2 }, syncedAfterPass1, []);
    expect(remainingPending).toEqual({ '202612': 2 });

    // Once rev 2 finishes uploading, month is clean
    const syncedAfterPass2 = advanceSyncedRevs(syncedAfterPass1, remainingPending);
    expect(computePendingMonthRevs({ '202612': 2 }, syncedAfterPass2, [])).toEqual({});

    // Scalar dirty rev check (timer/profile/schedules)
    expect(isRevDirty(2, 1)).toBe(true);
    expect(isRevDirty(2, 2)).toBe(false);
    expect(isRevDirty(0, 0, true)).toBe(true);
  });
});

describe('Sleep-end reflection & open-session merging (Calendar & Tasks)', () => {
  const profile: BabyProfile = {
    id: 'default',
    name: '아기',
    birthDate: '2026-01-01',
    customSlotLabel: '안약',
    updatedAt: '2026-11-29T00:00:00Z',
  };
  const now = new Date('2026-11-29T16:30:00+09:00');

  it('closes an existing open nap in-place from Calendar [기록] 낮잠 종료 without duplicating', () => {
    const openNap = makeRec({
      id: 'gcal_nap_open',
      importHash: 'gcal:nap_open',
      type: 'nap',
      startTime: '2026-11-29T14:45:00',
      endTime: undefined,
      durationMin: undefined,
      amountMl: undefined,
      memo: '시작',
      createdBy: '엄마',
      updatedAt: '2026-11-29T05:45:00.000Z',
    });

    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'nap_end_ev',
          summary: '[기록] 낮잠 종료',
          start: { dateTime: '2026-11-29T16:00:00+09:00' },
          end: { dateTime: '2026-11-29T17:00:00+09:00' },
          updated: '2026-11-29T07:00:00.000Z',
        },
      ],
    };

    const res = ingestCalendarInboxEvents(snapshot, [openNap], profile, '엄마', now, 'cg_mom');
    expect(res.newRecords).toHaveLength(0);
    expect(res.updatedRecords).toHaveLength(1);
    expect(res.updatedRecords[0].id).toBe('gcal_nap_open');
    expect(res.updatedRecords[0].startTime).toBe('2026-11-29T14:45:00');
    expect(res.updatedRecords[0].endTime).toBe('2026-11-29T16:00:00');
    expect(res.updatedRecords[0].durationMin).toBe(75);
    expect(res.updatedRecords[0].memo).toBeUndefined();
    expect(res.updatedRecords[0].updatedBy).toBe('cg_mom');
    expect(res.updatedRecords[0].updatedAt > openNap.updatedAt).toBe(true);
    expect(res.cleanupTargets).toEqual([{ calendarId: 'primary', eventId: 'nap_end_ev' }]);
  });

  it('closes overnight open night_sleep via [기록] 밤잠 종료 and generic [기록] 기상', () => {
    const openNight = makeRec({
      id: 'night_open',
      type: 'night_sleep',
      startTime: '2026-11-28T21:30:00',
      endTime: undefined,
      durationMin: undefined,
      amountMl: undefined,
      createdBy: '엄마',
      updatedAt: '2026-11-28T12:30:00.000Z',
    });

    const nightEndSnap: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'night_end_ev',
          summary: '[기록] 밤잠 종료',
          start: { dateTime: '2026-11-29T06:40:00+09:00' },
          end: { dateTime: '2026-11-29T07:40:00+09:00' },
          updated: '2026-11-28T21:40:00.000Z',
        },
      ],
    };
    const r1 = ingestCalendarInboxEvents(nightEndSnap, [openNight], profile, '엄마', now, 'cg_mom');
    expect(r1.newRecords).toHaveLength(0);
    expect(r1.updatedRecords).toHaveLength(1);
    expect(r1.updatedRecords[0].type).toBe('night_sleep');
    expect(r1.updatedRecords[0].endTime).toBe('2026-11-29T06:40:00');
    expect(r1.updatedRecords[0].durationMin).toBe(550);

    const wakeSnap: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'wake_ev',
          summary: '[기록] 기상',
          start: { dateTime: '2026-11-29T06:45:00+09:00' },
          end: { dateTime: '2026-11-29T07:45:00+09:00' },
          updated: '2026-11-28T21:45:00.000Z',
        },
      ],
    };
    const r2 = ingestCalendarInboxEvents(wakeSnap, [openNight], profile, '엄마', now, 'cg_mom');
    expect(r2.newRecords).toHaveLength(0);
    expect(r2.updatedRecords).toHaveLength(1);
    expect(r2.updatedRecords[0].type).toBe('night_sleep');
    expect(r2.updatedRecords[0].endTime).toBe('2026-11-29T06:45:00');
    expect(r2.updatedRecords[0].durationMin).toBe(555);
  });

  it('sorts out-of-order start and end events chronologically in one snapshot', () => {
    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'end_first',
          summary: '[기록] 낮잠 종료',
          start: { dateTime: '2026-11-29T16:00:00+09:00' },
          end: { dateTime: '2026-11-29T17:00:00+09:00' },
          updated: '2026-11-29T07:00:00.000Z',
        },
        {
          id: 'start_second',
          summary: '[기록] 낮잠 시작',
          start: { dateTime: '2026-11-29T14:45:00+09:00' },
          end: { dateTime: '2026-11-29T15:45:00+09:00' },
          updated: '2026-11-29T05:45:00.000Z',
        },
      ],
    };

    const res = ingestCalendarInboxEvents(snapshot, [], profile, '엄마', now, 'cg_mom');
    expect(res.newRecords).toHaveLength(1);
    expect(res.updatedRecords).toHaveLength(0);
    expect(res.newRecords[0].startTime).toBe('2026-11-29T14:45:00');
    expect(res.newRecords[0].endTime).toBe('2026-11-29T16:00:00');
    expect(res.newRecords[0].durationMin).toBe(75);
    expect(res.newRecords[0].memo).toBeUndefined();
    expect(res.cleanupTargets).toHaveLength(2);
  });

  it('merges a full-range [기록] 낮잠 onto an existing open nap within ±10 min', () => {
    const openNap = makeRec({
      id: 'open_nap_1445',
      type: 'nap',
      startTime: '2026-11-29T14:45:00',
      endTime: undefined,
      durationMin: undefined,
      amountMl: undefined,
      createdBy: '엄마',
      updatedAt: '2026-11-29T05:45:00.000Z',
    });

    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'full_range_nap',
          summary: '[기록] 낮잠',
          start: { dateTime: '2026-11-29T14:50:00+09:00' },
          end: { dateTime: '2026-11-29T16:00:00+09:00' },
          updated: '2026-11-29T07:01:00.000Z',
        },
      ],
    };

    const res = ingestCalendarInboxEvents(snapshot, [openNap], profile, '엄마', now, 'cg_mom');
    expect(res.newRecords).toHaveLength(0);
    expect(res.updatedRecords).toHaveLength(1);
    expect(res.updatedRecords[0].id).toBe('open_nap_1445');
    expect(res.updatedRecords[0].endTime).toBe('2026-11-29T16:00:00');
    expect(res.updatedRecords[0].durationMin).toBe(75);
  });

  it('is idempotent when [기록] 낮잠 종료 arrives for an already-closed nap', () => {
    const closedNap = makeRec({
      id: 'closed_nap',
      type: 'nap',
      startTime: '2026-11-29T14:45:00',
      endTime: '2026-11-29T16:00:00',
      durationMin: 75,
      amountMl: undefined,
    });

    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'nap_end_repeat',
          summary: '[기록] 낮잠 종료',
          start: { dateTime: '2026-11-29T16:01:00+09:00' },
          end: { dateTime: '2026-11-29T17:01:00+09:00' },
        },
      ],
    };

    const res = ingestCalendarInboxEvents(snapshot, [closedNap], profile, '엄마', now, 'cg_mom');
    expect(res.newRecords).toHaveLength(0);
    expect(res.updatedRecords).toHaveLength(0);
    expect(res.cleanupTargets).toEqual([{ calendarId: 'primary', eventId: 'nap_end_repeat' }]);
  });

  it('sets updatedBy when closing a spouse-created open sleep so delta upload includes it', () => {
    const spouseOpenNap = makeRec({
      id: 'spouse_nap',
      type: 'nap',
      startTime: '2026-11-29T14:45:00',
      endTime: undefined,
      durationMin: undefined,
      amountMl: undefined,
      createdBy: '아빠',
      updatedAt: '2026-11-29T05:45:00.000Z',
    });

    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'mom_closes_nap',
          summary: '[기록] 낮잠 종료',
          start: { dateTime: '2026-11-29T15:45:00+09:00' },
          updated: '2026-11-29T06:45:00.000Z',
        },
      ],
    };

    const res = ingestCalendarInboxEvents(
      snapshot,
      [spouseOpenNap],
      profile,
      '엄마',
      now,
      'cg_mom'
    );
    expect(res.updatedRecords).toHaveLength(1);
    expect(res.updatedRecords[0].updatedBy).toBe('cg_mom');
    const selected = selectDeltaRecordsForCaregiver(res.updatedRecords, 'cg_mom', '엄마');
    expect(selected.map((r) => r.id)).toEqual(['spouse_nap']);
  });

  it('closes an active sleep LiveTimer via Calendar [기록] 낮잠 종료 and returns clearedTimerIds', () => {
    const timerStartIso = new Date('2026-11-29T14:45:00').toISOString();
    const timerEndIso = new Date('2026-11-29T16:00:00');
    const activeNapTimer: LiveTimer = {
      id: 'timer_cg_dad_nap',
      type: 'nap',
      startedAt: timerStartIso,
      accumulatedPausedMs: 0,
      leftMs: 0,
      rightMs: 0,
      caregiverId: 'cg_dad',
      caregiverName: '아빠',
      updatedAt: timerStartIso,
    };

    const snapshot: CalendarInboxSnapshot = {
      primaryCalendarId: 'primary',
      dedicatedEvents: [
        {
          id: 'end_timer_ev',
          summary: '[기록] 낮잠 종료',
          start: { dateTime: timerEndIso.toISOString() },
          updated: timerEndIso.toISOString(),
        },
      ],
    };

    const res = ingestCalendarInboxEvents(
      snapshot,
      [],
      profile,
      '엄마',
      now,
      'cg_mom',
      [activeNapTimer]
    );
    expect(res.newRecords).toHaveLength(1);
    expect(res.updatedRecords).toHaveLength(0);
    expect(res.newRecords[0].type).toBe('nap');
    expect(res.newRecords[0].startTime).toBe('2026-11-29T14:45:00');
    expect(res.newRecords[0].endTime).toBe('2026-11-29T16:00:00');
    expect(res.newRecords[0].durationMin).toBe(75);
    expect(res.newRecords[0].createdBy).toBe('아빠');
    expect(res.newRecords[0].updatedBy).toBe('cg_mom');
    expect(res.clearedTimerIds).toEqual(['timer_cg_dad_nap']);
  });

  it('closes an existing open nap from Google Tasks [기록] 낮잠 종료', () => {
    const openNap = makeRec({
      id: 'gtask_nap_open',
      importHash: 'gtask:nap_open',
      type: 'nap',
      startTime: '2026-11-29T14:45:00',
      endTime: undefined,
      durationMin: undefined,
      amountMl: undefined,
      memo: '시작',
      createdBy: '엄마',
      updatedAt: '2026-11-29T05:45:00.000Z',
    });

    const res = ingestTasksInboxRecords(
      [
        {
          id: 'task_nap_end',
          title: '[기록] 2026-11-29 16:00 | 낮잠 종료',
          updated: '2026-11-29T07:00:00.000Z',
        },
      ],
      [openNap],
      profile,
      '엄마',
      now,
      'cg_mom'
    );

    expect(res.newRecords).toHaveLength(0);
    expect(res.updatedRecords).toHaveLength(1);
    expect(res.updatedRecords[0].id).toBe('gtask_nap_open');
    expect(res.updatedRecords[0].endTime).toBe('2026-11-29T16:00:00');
    expect(res.updatedRecords[0].durationMin).toBe(75);
    expect(res.updatedRecords[0].memo).toBeUndefined();
    expect(res.updatedRecords[0].updatedBy).toBe('cg_mom');
    expect(res.cleanupTaskIds).toEqual(['task_nap_end']);
  });
});
