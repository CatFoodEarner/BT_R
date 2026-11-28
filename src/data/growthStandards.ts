import { differenceInDays, parseISO } from 'date-fns';
import type { BabyGender, BabyRecord } from '../types/baby';

export type GrowthMetric = 'weight' | 'height' | 'head';

export interface GrowthRefPoint {
  month: number;
  p3: number;
  p50: number;
  p97: number;
}

// Official WHO Child Growth Standards (0–24 months) — aligns with KDCA 2017 under 24 months
const BOYS_WEIGHT: GrowthRefPoint[] = [
  { month: 0, p3: 2.5, p50: 3.3, p97: 4.3 },
  { month: 1, p3: 3.4, p50: 4.5, p97: 5.7 },
  { month: 2, p3: 4.4, p50: 5.6, p97: 7.0 },
  { month: 3, p3: 5.1, p50: 6.4, p97: 7.9 },
  { month: 4, p3: 5.6, p50: 7.0, p97: 8.6 },
  { month: 5, p3: 6.1, p50: 7.5, p97: 9.2 },
  { month: 6, p3: 6.4, p50: 7.9, p97: 9.7 },
  { month: 7, p3: 6.7, p50: 8.3, p97: 10.2 },
  { month: 8, p3: 7.0, p50: 8.6, p97: 10.5 },
  { month: 9, p3: 7.2, p50: 8.9, p97: 10.9 },
  { month: 10, p3: 7.5, p50: 9.2, p97: 11.2 },
  { month: 11, p3: 7.7, p50: 9.4, p97: 11.5 },
  { month: 12, p3: 7.8, p50: 9.6, p97: 11.8 },
  { month: 15, p3: 8.4, p50: 10.3, p97: 12.7 },
  { month: 18, p3: 8.9, p50: 10.9, p97: 13.5 },
  { month: 21, p3: 9.3, p50: 11.5, p97: 14.3 },
  { month: 24, p3: 9.8, p50: 12.2, p97: 15.1 },
];

const GIRLS_WEIGHT: GrowthRefPoint[] = [
  { month: 0, p3: 2.4, p50: 3.2, p97: 4.2 },
  { month: 1, p3: 3.2, p50: 4.2, p97: 5.4 },
  { month: 2, p3: 4.0, p50: 5.1, p97: 6.5 },
  { month: 3, p3: 4.6, p50: 5.8, p97: 7.4 },
  { month: 4, p3: 5.1, p50: 6.4, p97: 8.1 },
  { month: 5, p3: 5.5, p50: 6.9, p97: 8.7 },
  { month: 6, p3: 5.8, p50: 7.3, p97: 9.2 },
  { month: 7, p3: 6.1, p50: 7.6, p97: 9.6 },
  { month: 8, p3: 6.3, p50: 7.9, p97: 10.0 },
  { month: 9, p3: 6.6, p50: 8.2, p97: 10.4 },
  { month: 10, p3: 6.8, p50: 8.5, p97: 10.7 },
  { month: 11, p3: 7.0, p50: 8.7, p97: 11.0 },
  { month: 12, p3: 7.1, p50: 8.9, p97: 11.3 },
  { month: 15, p3: 7.7, p50: 9.6, p97: 12.2 },
  { month: 18, p3: 8.2, p50: 10.2, p97: 13.0 },
  { month: 21, p3: 8.7, p50: 10.9, p97: 13.8 },
  { month: 24, p3: 9.2, p50: 11.5, p97: 14.6 },
];

const BOYS_LENGTH: GrowthRefPoint[] = [
  { month: 0, p3: 46.3, p50: 49.9, p97: 53.4 },
  { month: 1, p3: 51.1, p50: 54.7, p97: 58.4 },
  { month: 2, p3: 54.7, p50: 58.4, p97: 62.2 },
  { month: 3, p3: 57.6, p50: 61.4, p97: 65.3 },
  { month: 4, p3: 60.0, p50: 63.9, p97: 67.8 },
  { month: 5, p3: 61.9, p50: 65.9, p97: 69.9 },
  { month: 6, p3: 63.6, p50: 67.6, p97: 71.6 },
  { month: 7, p3: 65.1, p50: 69.2, p97: 73.2 },
  { month: 8, p3: 66.5, p50: 70.6, p97: 74.7 },
  { month: 9, p3: 67.7, p50: 72.0, p97: 76.2 },
  { month: 10, p3: 69.0, p50: 73.3, p97: 77.6 },
  { month: 11, p3: 70.2, p50: 74.5, p97: 78.9 },
  { month: 12, p3: 71.3, p50: 75.7, p97: 80.2 },
  { month: 15, p3: 74.4, p50: 79.1, p97: 83.9 },
  { month: 18, p3: 77.2, p50: 82.3, p97: 87.3 },
  { month: 21, p3: 79.7, p50: 85.1, p97: 90.5 },
  { month: 24, p3: 82.1, p50: 87.8, p97: 93.6 },
];

const GIRLS_LENGTH: GrowthRefPoint[] = [
  { month: 0, p3: 45.6, p50: 49.1, p97: 52.7 },
  { month: 1, p3: 50.0, p50: 53.7, p97: 57.4 },
  { month: 2, p3: 53.2, p50: 57.1, p97: 60.9 },
  { month: 3, p3: 55.8, p50: 59.8, p97: 63.8 },
  { month: 4, p3: 58.0, p50: 62.1, p97: 66.2 },
  { month: 5, p3: 59.9, p50: 64.0, p97: 68.2 },
  { month: 6, p3: 61.5, p50: 65.7, p97: 70.0 },
  { month: 7, p3: 62.9, p50: 67.3, p97: 71.6 },
  { month: 8, p3: 64.3, p50: 68.7, p97: 73.2 },
  { month: 9, p3: 65.6, p50: 70.1, p97: 74.7 },
  { month: 10, p3: 66.8, p50: 71.5, p97: 76.1 },
  { month: 11, p3: 68.0, p50: 72.8, p97: 77.5 },
  { month: 12, p3: 69.2, p50: 74.0, p97: 78.9 },
  { month: 15, p3: 72.4, p50: 77.5, p97: 82.7 },
  { month: 18, p3: 75.2, p50: 80.7, p97: 86.2 },
  { month: 21, p3: 77.9, p50: 83.7, p97: 89.4 },
  { month: 24, p3: 80.3, p50: 86.4, p97: 92.5 },
];

const BOYS_HEAD: GrowthRefPoint[] = [
  { month: 0, p3: 32.1, p50: 34.5, p97: 36.9 },
  { month: 1, p3: 35.1, p50: 37.3, p97: 39.5 },
  { month: 2, p3: 36.9, p50: 39.1, p97: 41.3 },
  { month: 3, p3: 38.3, p50: 40.5, p97: 42.7 },
  { month: 4, p3: 39.4, p50: 41.6, p97: 43.9 },
  { month: 5, p3: 40.3, p50: 42.6, p97: 44.8 },
  { month: 6, p3: 41.0, p50: 43.3, p97: 45.6 },
  { month: 7, p3: 41.7, p50: 44.0, p97: 46.3 },
  { month: 8, p3: 42.2, p50: 44.5, p97: 46.9 },
  { month: 9, p3: 42.6, p50: 45.0, p97: 47.4 },
  { month: 10, p3: 43.0, p50: 45.4, p97: 47.8 },
  { month: 11, p3: 43.4, p50: 45.8, p97: 48.2 },
  { month: 12, p3: 43.6, p50: 46.1, p97: 48.5 },
  { month: 15, p3: 44.3, p50: 46.8, p97: 49.3 },
  { month: 18, p3: 44.9, p50: 47.4, p97: 49.9 },
  { month: 21, p3: 45.3, p50: 47.8, p97: 50.4 },
  { month: 24, p3: 45.7, p50: 48.3, p97: 50.8 },
];

const GIRLS_HEAD: GrowthRefPoint[] = [
  { month: 0, p3: 31.7, p50: 33.9, p97: 36.1 },
  { month: 1, p3: 34.3, p50: 36.5, p97: 38.8 },
  { month: 2, p3: 36.0, p50: 38.3, p97: 40.5 },
  { month: 3, p3: 37.2, p50: 39.5, p97: 41.9 },
  { month: 4, p3: 38.2, p50: 40.6, p97: 43.0 },
  { month: 5, p3: 39.0, p50: 41.5, p97: 43.9 },
  { month: 6, p3: 39.7, p50: 42.2, p97: 44.6 },
  { month: 7, p3: 40.4, p50: 42.8, p97: 45.3 },
  { month: 8, p3: 40.9, p50: 43.4, p97: 45.9 },
  { month: 9, p3: 41.3, p50: 43.8, p97: 46.3 },
  { month: 10, p3: 41.7, p50: 44.2, p97: 46.8 },
  { month: 11, p3: 42.0, p50: 44.6, p97: 47.1 },
  { month: 12, p3: 42.3, p50: 44.9, p97: 47.5 },
  { month: 15, p3: 43.1, p50: 45.7, p97: 48.2 },
  { month: 18, p3: 43.6, p50: 46.2, p97: 48.8 },
  { month: 21, p3: 44.1, p50: 46.7, p97: 49.4 },
  { month: 24, p3: 44.6, p50: 47.2, p97: 49.9 },
];

const TABLE_MAP: Record<GrowthMetric, Record<BabyGender, GrowthRefPoint[]>> = {
  weight: { boy: BOYS_WEIGHT, girl: GIRLS_WEIGHT },
  height: { boy: BOYS_LENGTH, girl: GIRLS_LENGTH },
  head: { boy: BOYS_HEAD, girl: GIRLS_HEAD },
};

// Z-score ratio for 15th/85th (z = 1.0364) relative to 3rd/97th (z = 1.8808)
const Z_15_RATIO = 1.036433 / 1.880794;
const Z_97 = 1.880794;

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function calculateAgeMonths(
  birthDate: string | undefined,
  recordIso: string
): number | null {
  if (!birthDate) return null;
  const b = parseISO(`${birthDate}T00:00:00`);
  const r = parseISO(recordIso.slice(0, 10) + 'T00:00:00');
  if (Number.isNaN(b.getTime()) || Number.isNaN(r.getTime())) return null;
  const days = differenceInDays(r, b);
  if (days < 0) return null;
  return Number((days / 30.4375).toFixed(2));
}

export interface InterpolatedBands {
  p3: number;
  p15: number;
  p50: number;
  p85: number;
  p97: number;
}

export function interpolateStandard(
  metric: GrowthMetric,
  gender: BabyGender,
  ageMonths: number
): InterpolatedBands {
  const table = TABLE_MAP[metric][gender];
  const clamped = Math.max(0, Math.min(24, ageMonths));

  let lower = table[0];
  let upper = table[table.length - 1];
  for (let i = 0; i < table.length - 1; i++) {
    if (clamped >= table[i].month && clamped <= table[i + 1].month) {
      lower = table[i];
      upper = table[i + 1];
      break;
    }
  }

  const span = upper.month - lower.month;
  const t = span > 0 ? (clamped - lower.month) / span : 0;

  const p3 = Number((lower.p3 + (upper.p3 - lower.p3) * t).toFixed(2));
  const p50 = Number((lower.p50 + (upper.p50 - lower.p50) * t).toFixed(2));
  const p97 = Number((lower.p97 + (upper.p97 - lower.p97) * t).toFixed(2));
  const p15 = Number((p50 - (p50 - p3) * Z_15_RATIO).toFixed(2));
  const p85 = Number((p50 + (p97 - p50) * Z_15_RATIO).toFixed(2));

  return { p3, p15, p50, p85, p97 };
}

export function estimatePercentile(
  metric: GrowthMetric,
  gender: BabyGender,
  ageMonths: number,
  value: number
): { percentile: number; p3: number; p50: number; p97: number } | null {
  if (!Number.isFinite(value) || value <= 0 || ageMonths < 0 || ageMonths > 24.5) {
    return null;
  }
  const bands = interpolateStandard(metric, gender, ageMonths);
  let z = 0;
  if (value >= bands.p50) {
    const sdUpper = (bands.p97 - bands.p50) / Z_97;
    z = sdUpper > 0 ? (value - bands.p50) / sdUpper : 0;
  } else {
    const sdLower = (bands.p50 - bands.p3) / Z_97;
    z = sdLower > 0 ? (value - bands.p50) / sdLower : 0;
  }
  const pct = Math.round(normalCdf(z) * 100);
  return {
    percentile: Math.max(1, Math.min(99, pct)),
    p3: bands.p3,
    p50: bands.p50,
    p97: bands.p97,
  };
}

export interface GrowthChartPoint {
  month: number;
  p3: number;
  p15: number;
  p50: number;
  p85: number;
  p97: number;
  babyValue?: number;
  recordDate?: string;
  percentile?: number;
}

export function buildGrowthChartSeries(
  metric: GrowthMetric,
  gender: BabyGender,
  maxMonth: number,
  growthRecords: BabyRecord[],
  birthDate: string | undefined
): GrowthChartPoint[] {
  const pointMap = new Map<number, GrowthChartPoint>();

  for (let m = 0; m <= maxMonth; m++) {
    const b = interpolateStandard(metric, gender, m);
    pointMap.set(m, { month: m, ...b });
  }

  for (const r of growthRecords) {
    const val =
      metric === 'weight' ? r.weightKg : metric === 'height' ? r.heightCm : r.headCm;
    if (val === undefined || val <= 0) continue;
    const ageM = calculateAgeMonths(birthDate, r.startTime);
    if (ageM === null || ageM > maxMonth + 0.5) continue;

    const clampedM = Math.min(maxMonth, ageM);
    const b = interpolateStandard(metric, gender, clampedM);
    const est = estimatePercentile(metric, gender, clampedM, val);

    // Offset slightly only if two different dates map to identical rounded month
    let key = clampedM;
    while (pointMap.has(key) && pointMap.get(key)!.babyValue !== undefined) {
      key = Number((key + 0.01).toFixed(2));
    }

    pointMap.set(key, {
      month: key,
      ...b,
      babyValue: val,
      recordDate: r.startTime.slice(0, 10),
      percentile: est?.percentile,
    });
  }

  return Array.from(pointMap.values()).sort((a, b) => a.month - b.month);
}
