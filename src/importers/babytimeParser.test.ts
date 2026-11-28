import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  parseBabytimeInputs,
  parseBabytimeText,
  parseBabytimeTimestamp,
} from './babytimeParser';

describe('parseBabytimeTimestamp', () => {
  it('handles 12 AM and 12 PM correctly', () => {
    expect(parseBabytimeTimestamp('2026-04-30 12:09 AM')).toBe('2026-04-30T00:09:00');
    expect(parseBabytimeTimestamp('2026-05-01 12:24 PM')).toBe('2026-05-01T12:24:00');
    expect(parseBabytimeTimestamp('2026-04-29 01:15 PM')).toBe('2026-04-29T13:15:00');
  });
});

describe('parseBabytimeText unit cases', () => {
  it('parses solid food g vs ml, diaper stool hex, custom_a, temperature, and sleep photo', () => {
    const sample = `
2026-09-28 09:10 AM
기록 종류: 이유식 
이유식 총 양(ml): 5 (g)
이유식 종류: 소고기, 미음, 단호박
==================== 
2026-11-28 02:04 PM
기록 종류: 기저귀 
배변 형태: 둘다
배변색: 825422
==================== 
2026-05-09 12:36 PM
기록 종류: 기록A 
항목 이름: 안약
==================== 
2026-06-13 09:10 AM
기록 종류: 열 
체온: 37.5 (°C)
==================== 
2026-06-02 05:40 PM
기록 종류: 낮잠 
메모: 수면 교육 
image: 20260602_1740_sleep_1_0.jpg
====================
2026-11-28 03:10 PM
기록 종류: 물
물 총 양(ml): 40 (ml)
====================
`;
    const res = parseBabytimeText(sample, 'unit');
    expect(res.warnings).toHaveLength(0);
    expect(res.records).toHaveLength(6);

    const [solid, diaper, customA, temp, nap, water] = res.records;
    expect(water.type).toBe('water');
    expect(water.amountMl).toBe(40);
    expect(water.amountUnit).toBe('ml');
    expect(solid.type).toBe('solid');
    expect(solid.amountMl).toBe(5);
    expect(solid.amountUnit).toBe('g');
    expect(solid.foodItems).toEqual(['소고기', '미음', '단호박']);

    expect(diaper.type).toBe('diaper');
    expect(diaper.diaperType).toBe('both');
    expect(diaper.stoolColor).toBe('#825422');

    expect(customA.type).toBe('custom_a');
    expect(customA.customLabel).toBe('안약');

    expect(temp.type).toBe('temperature');
    expect(temp.temperatureC).toBe(37.5);

    expect(nap.type).toBe('nap');
    expect(nap.memo).toBe('수면 교육');
    expect(nap.photoIds).toEqual(['20260602_1740_sleep_1_0.jpg']);
  });

  it('parses BabyTime diary/growth format with measurements, multiline content, and nested zips', async () => {
    const diaryTxt = `
day: 1
date: 2026-04-13
height: 45 (cm)
weight: 2.56 (kg)
head: 33 (cm)
===================
day: 70
date: 2026-06-21
content:
아침 공복 측정
weight: 5.41 (kg)
===================
day: 90
date: 2026-07-11
content:
첫 뒤집기 성공!
===================
`;
    const parsed = parseBabytimeText(diaryTxt, 'diary_test');
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.inferredBirthDate).toBe('2026-04-13');
    expect(parsed.records).toHaveLength(3);

    expect(parsed.records[0].type).toBe('growth');
    expect(parsed.records[0].heightCm).toBe(45);
    expect(parsed.records[0].weightKg).toBe(2.56);
    expect(parsed.records[0].headCm).toBe(33);

    expect(parsed.records[1].type).toBe('growth');
    expect(parsed.records[1].weightKg).toBe(5.41);
    expect(parsed.records[1].memo).toBe('아침 공복 측정');

    expect(parsed.records[2].type).toBe('other');
    expect(parsed.records[2].customLabel).toBe('육아일기');
    expect(parsed.records[2].memo).toBe('첫 뒤집기 성공!');

    // Nested zip + multiple _asc.txt + NOTICE.txt
    const innerZip = new JSZip();
    innerZip.file('diary_baby_202607_asc.txt', diaryTxt);
    innerZip.file('NOTICE.txt', 'HTML 안내');
    const innerBuf = await innerZip.generateAsync({ type: 'arraybuffer' });

    const outerZip = new JSZip();
    outerZip.file('NOTICE.txt', 'HTML 안내');
    outerZip.file(
      'diary_baby_202608_asc.txt',
      'day: 111\ndate: 2026-08-01\nheight: 64 (cm)\nweight: 7 (kg)\n===================\n'
    );
    outerZip.file('Diary_baby_202607.zip', innerBuf);
    const outerBuf = await outerZip.generateAsync({ type: 'arraybuffer' });

    const combined = await parseBabytimeInputs([{ name: 'growth.zip', buffer: outerBuf }]);
    expect(combined.warnings).toHaveLength(0);
    expect(combined.deduplicatedCount).toBe(4);
    expect(combined.inferredBirthDate).toBe('2026-04-13');
  });
});

describe('Real BabyTime archives integration test', () => {
  const parentDir = path.resolve(__dirname, '..', '..', '..');
  const hasRealZips =
    fs.existsSync(parentDir) &&
    fs.readdirSync(parentDir).some((f) => f.startsWith('Activity_') && f.endsWith('.zip'));

  it.skipIf(!hasRealZips)(
    'parses and deduplicates local BabyTime Activity_*.zip archives with zero warnings',
    async () => {
      const files = fs
        .readdirSync(parentDir)
        .filter((f) => f.startsWith('Activity_') && f.endsWith('.zip'))
        .sort()
        .map((name) => {
          const buf = fs.readFileSync(path.join(parentDir, name));
          return {
            name,
            buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
          };
        });

    expect(files.length).toBeGreaterThanOrEqual(15);

    const res = await parseBabytimeInputs(files);
    expect(res.warnings).toHaveLength(0);
    expect(res.deduplicatedCount).toBe(4274);
    expect(res.babyPhotoDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(res.photos.some((p) => p.id === '20260602_1740_sleep_1_0.jpg')).toBe(true);

    // Verify all expected record categories appear
    const types = new Set(res.records.map((r) => r.type));
    expect(types.has('breast')).toBe(true);
    expect(types.has('formula')).toBe(true);
    expect(types.has('pumped_feeding')).toBe(true);
    expect(types.has('pumping')).toBe(true);
    expect(types.has('solid')).toBe(true);
    expect(types.has('nap')).toBe(true);
    expect(types.has('night_sleep')).toBe(true);
    expect(types.has('diaper')).toBe(true);
    expect(types.has('bath')).toBe(true);
    expect(types.has('tummy_time')).toBe(true);
    expect(types.has('play')).toBe(true);
    expect(types.has('temperature')).toBe(true);
    expect(types.has('custom_a')).toBe(true);
    expect(types.has('other')).toBe(true);

    // Latest record verification
    const latest = res.records[res.records.length - 1];
    expect(latest.startTime).toBe('2026-11-28T15:40:00');
    expect(latest.type).toBe('nap');
    expect(latest.durationMin).toBe(45);
  });
});
