import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBabytimeInputs } from '../importers/babytimeParser';
import type { BabyProfile, BabyRecord, ScheduleItem } from '../types/baby';
import { computePredictions } from '../utils/predictions';
import {
  buildAiQuickSnapshotHtml,
  buildAiSummaryHtml,
  buildDailyStatsCsv,
} from './aiDocGenerator';
import { buildCalendarPlan } from './calendarSync';
import { decodeShareCode, encodeShareCode, mergeRecordsLWW } from './syncEngine';
import { buildTasksPayload } from './tasksSync';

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
