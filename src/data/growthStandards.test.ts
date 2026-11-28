import { describe, expect, it } from 'vitest';
import {
  buildGrowthChartSeries,
  calculateAgeMonths,
  estimatePercentile,
} from './growthStandards';
import type { BabyRecord } from '../types/baby';

describe('WHO growth standards & percentiles', () => {
  it('calculates age in months accurately', () => {
    expect(calculateAgeMonths('2026-01-01', '2026-01-01T10:00:00')).toBe(0);
    const m6 = calculateAgeMonths('2026-01-01', '2026-07-02T10:00:00');
    expect(m6).toBeGreaterThan(5.9);
    expect(m6).toBeLessThan(6.1);
    expect(calculateAgeMonths(undefined, '2026-07-02T10:00:00')).toBeNull();
  });

  it('estimates P3, P50, P97 percentiles accurately for boys and girls', () => {
    const boyMed = estimatePercentile('weight', 'boy', 6, 7.9);
    expect(boyMed?.percentile).toBe(50);

    const boyLow = estimatePercentile('weight', 'boy', 6, 6.4);
    expect(boyLow?.percentile).toBe(3);

    const boyHigh = estimatePercentile('weight', 'boy', 6, 9.7);
    expect(boyHigh?.percentile).toBe(97);

    const girlHeightMed = estimatePercentile('height', 'girl', 12, 74.0);
    expect(girlHeightMed?.percentile).toBe(50);

    const headMed = estimatePercentile('head', 'boy', 3, 40.5);
    expect(headMed?.percentile).toBe(50);
  });

  it('merges baby growth records onto continuous WHO reference series', () => {
    const records: BabyRecord[] = [
      {
        id: 'g1',
        type: 'growth',
        startTime: '2026-04-02T10:00:00',
        weightKg: 6.4,
        heightCm: 61.4,
        createdAt: '2026-04-02T10:00:00Z',
        updatedAt: '2026-04-02T10:00:00Z',
        createdBy: 'mom',
      },
    ];
    const series = buildGrowthChartSeries('weight', 'boy', 12, records, '2026-01-01');
    const babyPts = series.filter((pt) => pt.babyValue !== undefined);
    expect(babyPts).toHaveLength(1);
    expect(babyPts[0].babyValue).toBe(6.4);
    expect(babyPts[0].percentile).toBeGreaterThanOrEqual(49);
    expect(babyPts[0].percentile).toBeLessThanOrEqual(51);
  });
});
