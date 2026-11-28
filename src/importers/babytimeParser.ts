import JSZip from 'jszip';
import type {
  AmountUnit,
  BabyRecord,
  BreastSide,
  DiaperKind,
  PhotoAsset,
  RecordType,
} from '../types/baby';

export interface ParseTextResult {
  records: BabyRecord[];
  warnings: string[];
  imageRefs: string[];
  inferredBirthDate?: string;
}

export interface ImportResult {
  records: BabyRecord[];
  photos: PhotoAsset[];
  babyPhotoDataUrl?: string;
  inferredBirthDate?: string;
  warnings: string[];
  totalBlocks: number;
  deduplicatedCount: number;
}

/**
 * Deterministic 64-bit FNV-1a-like dual hash for fast, zero-dependency deduplication.
 */
export function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `bt_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Parse BabyTime timestamp: "2026-04-29 01:15 PM" -> local ISO "2026-04-29T13:15:00"
 */
export function parseBabytimeTimestamp(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) {
    // Also support 24h fallback just in case
    const m24 = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})$/);
    if (!m24) return null;
    const [, y, mo, d, hh, mm] = m24;
    return `${y}-${mo}-${d}T${hh.padStart(2, '0')}:${mm}:00`;
  }
  const [, y, mo, d, hStr, mm, ap] = m;
  let hour = parseInt(hStr, 10);
  const upperAp = ap.toUpperCase();
  if (upperAp === 'AM') {
    if (hour === 12) hour = 0;
  } else {
    if (hour !== 12) hour += 12;
  }
  return `${y}-${mo}-${d}T${String(hour).padStart(2, '0')}:${mm}:00`;
}

function parseNumberAndUnit(val: string): { num: number | undefined; unit: AmountUnit | undefined } {
  const m = val.match(/([\d.]+)\s*(?:\((ml|g|°C|분|kg|cm)\))?/i);
  if (!m) return { num: undefined, unit: undefined };
  const num = parseFloat(m[1]);
  const rawUnit = m[2]?.toLowerCase();
  const unit: AmountUnit | undefined = rawUnit === 'g' ? 'g' : rawUnit === 'ml' ? 'ml' : undefined;
  return { num: Number.isFinite(num) ? num : undefined, unit };
}

function mapRecordType(rawType: string): { type: RecordType; breastSide?: BreastSide } | null {
  const t = rawType.trim();
  switch (t) {
    case '모유(왼쪽)':
      return { type: 'breast', breastSide: 'left' };
    case '모유(오른쪽)':
      return { type: 'breast', breastSide: 'right' };
    case '모유(양쪽)':
      return { type: 'breast', breastSide: 'both' };
    case '모유(왼쪽 후 오른쪽)':
      return { type: 'breast', breastSide: 'left_then_right' };
    case '모유(오른쪽 후 왼쪽)':
      return { type: 'breast', breastSide: 'right_then_left' };
    case '모유':
      return { type: 'breast' };
    case '분유':
      return { type: 'formula' };
    case '유축수유':
      return { type: 'pumped_feeding' };
    case '유축':
      return { type: 'pumping' };
    case '이유식':
      return { type: 'solid' };
    case '물':
      return { type: 'water' };
    case '낮잠':
      return { type: 'nap' };
    case '밤잠':
      return { type: 'night_sleep' };
    case '기저귀':
      return { type: 'diaper' };
    case '목욕':
      return { type: 'bath' };
    case '터미타임':
      return { type: 'tummy_time' };
    case '놀이':
      return { type: 'play' };
    case '열':
      return { type: 'temperature' };
    case '투약':
      return { type: 'medication' };
    case '기록A':
      return { type: 'custom_a' };
    case '기타':
      return { type: 'other' };
    default:
      return null;
  }
}

function mapDiaperKind(val: string): DiaperKind {
  const v = val.trim();
  if (v === '소변') return 'pee';
  if (v === '대변') return 'poop';
  return 'both';
}

function isDiaryFormat(cleanText: string): boolean {
  const head = cleanText.slice(0, 600);
  return /(?:^|\n)\s*date\s*:/m.test(head) && /(?:^|\n)\s*day\s*:/m.test(head);
}

function inferBirthDateFromDay(dateStr: string, dayNum: number): string | undefined {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !Number.isFinite(dayNum) || dayNum < 1) return undefined;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - (dayNum - 1)));
  return dt.toISOString().slice(0, 10);
}

export function parseBabytimeDiaryText(
  text: string,
  sourceName = 'diary_import',
  createdBy = 'babytime_import'
): ParseTextResult {
  const clean = text.replace(/^\uFEFF/, '');
  const rawBlocks = clean
    .split(/={5,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const records: BabyRecord[] = [];
  const warnings: string[] = [];
  const imageRefs: string[] = [];
  let inferredBirthDate: string | undefined;

  for (let idx = 0; idx < rawBlocks.length; idx++) {
    const block = rawBlocks[idx];
    const normBlock = block
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .join('\n')
      .trim();

    const lines = normBlock.split('\n');
    let dayNum: number | undefined;
    let dateStr: string | undefined;
    let weightKg: number | undefined;
    let heightCm: number | undefined;
    let headCm: number | undefined;
    let contentLines: string[] = [];
    let currentKey: string | null = null;
    const blockPhotoIds: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      const keyMatch = line.match(/^(day|date|weight|height|head|content|image)\s*:(.*)$/i);
      if (keyMatch) {
        currentKey = keyMatch[1].toLowerCase();
        const val = keyMatch[2].trim();
        switch (currentKey) {
          case 'day': {
            const n = parseInt(val, 10);
            if (Number.isFinite(n)) dayNum = n;
            break;
          }
          case 'date': {
            const dm = val.match(/^(\d{4}-\d{2}-\d{2})/);
            if (dm) dateStr = dm[1];
            break;
          }
          case 'weight': {
            const { num } = parseNumberAndUnit(val);
            if (num !== undefined) weightKg = num;
            break;
          }
          case 'height': {
            const { num } = parseNumberAndUnit(val);
            if (num !== undefined) heightCm = num;
            break;
          }
          case 'head': {
            const { num } = parseNumberAndUnit(val);
            if (num !== undefined) headCm = num;
            break;
          }
          case 'content':
            if (val) contentLines.push(val);
            break;
          case 'image':
            if (val) {
              const filename = val.split('/').pop() || val;
              blockPhotoIds.push(filename);
              imageRefs.push(filename);
            }
            break;
        }
      } else if (currentKey === 'content' && line) {
        contentLines.push(line);
      }
    }

    if (!dateStr) {
      warnings.push(`[${sourceName} #${idx}] 날짜 누락: ${normBlock.slice(0, 60)}`);
      continue;
    }

    if (!inferredBirthDate && dayNum) {
      inferredBirthDate = inferBirthDateFromDay(dateStr, dayNum);
    }

    const hasMeasurement =
      weightKg !== undefined || heightCm !== undefined || headCm !== undefined;
    const contentText = contentLines.join('\n').trim();
    if (!hasMeasurement && !contentText && blockPhotoIds.length === 0) {
      continue;
    }

    const startTime = `${dateStr}T09:00:00`;
    const importHash = hashString(`diary|${normBlock}`);

    records.push({
      id: importHash,
      type: hasMeasurement ? 'growth' : 'other',
      startTime,
      weightKg,
      heightCm,
      headCm,
      customLabel: hasMeasurement ? undefined : '육아일기',
      memo: contentText || undefined,
      photoIds: blockPhotoIds.length > 0 ? Array.from(new Set(blockPhotoIds)) : undefined,
      createdAt: startTime,
      updatedAt: startTime,
      createdBy,
      importHash,
    });
  }

  return { records, warnings, imageRefs, inferredBirthDate };
}

export function parseBabytimeText(
  text: string,
  sourceName = 'import',
  createdBy = 'babytime_import'
): ParseTextResult {
  const clean = text.replace(/^\uFEFF/, '');
  if (isDiaryFormat(clean)) {
    return parseBabytimeDiaryText(clean, sourceName, createdBy);
  }
  const rawBlocks = clean
    .split(/={5,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const records: BabyRecord[] = [];
  const warnings: string[] = [];
  const imageRefs: string[] = [];

  for (let idx = 0; idx < rawBlocks.length; idx++) {
    const block = rawBlocks[idx];
    const normBlock = block
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .join('\n')
      .trim();

    const lines = normBlock
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      warnings.push(`[${sourceName} #${idx}] 줄 수가 너무 적은 블록: ${normBlock}`);
      continue;
    }

    // Line 0: "2026-04-29 01:15 PM ~ 2026-04-29 01:25 PM" or "2026-04-29 09:40 PM"
    const timeParts = lines[0].split('~').map((s) => s.trim());
    const startTime = parseBabytimeTimestamp(timeParts[0]);
    if (!startTime) {
      warnings.push(`[${sourceName} #${idx}] 시간 파싱 실패: "${lines[0]}"`);
      continue;
    }
    let endTime: string | undefined;
    if (timeParts.length >= 2 && timeParts[1]) {
      endTime = parseBabytimeTimestamp(timeParts[1]) ?? undefined;
    }

    const kv: { key: string; val: string }[] = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        kv.push({
          key: line.slice(0, colonIdx).trim(),
          val: line.slice(colonIdx + 1).trim(),
        });
      } else if (kv.length > 0 && kv[kv.length - 1].key === '메모') {
        kv[kv.length - 1].val += `\n${line}`;
      } else {
        kv.push({ key: '메모', val: line });
      }
    }

    const rawType = kv.find((p) => p.key === '기록 종류')?.val;
    if (!rawType) {
      warnings.push(`[${sourceName} #${idx}] 기록 종류 누락: ${lines[0]}`);
      continue;
    }

    const mapped = mapRecordType(rawType);
    if (!mapped) {
      warnings.push(`[${sourceName} #${idx}] 알 수 없는 기록 종류: "${rawType}"`);
      continue;
    }

    const importHash = hashString(normBlock);
    const rec: BabyRecord = {
      id: importHash,
      type: mapped.type,
      startTime,
      endTime,
      breastSide: mapped.breastSide,
      createdAt: startTime,
      updatedAt: startTime,
      createdBy,
      importHash,
    };

    for (const { key, val } of kv) {
      switch (key) {
        case '기록 종류':
          break;
        case '소요시간':
        case '유축수유 총 시간': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) rec.durationMin = Math.round(num);
          break;
        }
        case '모유 왼쪽 시간':
        case '유축 왼쪽 시간': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) rec.leftMin = Math.round(num);
          break;
        }
        case '모유 오른쪽 시간':
        case '유축 오른쪽 시간': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) rec.rightMin = Math.round(num);
          break;
        }
        case '분유 총 양(ml)':
        case '유축수유 총 양(ml)':
        case '유축 총 양(ml)':
        case '물 총 양(ml)':
        case '음료 총 양(ml)': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) {
            rec.amountMl = num;
            rec.amountUnit = 'ml';
          }
          break;
        }
        case '이유식 총 양(ml)': {
          const { num, unit } = parseNumberAndUnit(val);
          if (num !== undefined) {
            rec.amountMl = num;
            rec.amountUnit = unit ?? 'ml';
          }
          break;
        }
        case '유축 왼쪽 양(ml)': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) rec.leftAmountMl = num;
          break;
        }
        case '유축 오른쪽 양(ml)': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) rec.rightAmountMl = num;
          break;
        }
        case '이유식 종류': {
          const items = val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (items.length > 0) rec.foodItems = items;
          break;
        }
        case '배변 형태':
          rec.diaperType = mapDiaperKind(val);
          break;
        case '배변색': {
          const hex = val.replace(/^#/, '').trim().toUpperCase();
          if (/^[0-9A-F]{6}$/.test(hex)) {
            rec.stoolColor = `#${hex}`;
          }
          break;
        }
        case '체온': {
          const { num } = parseNumberAndUnit(val);
          if (num !== undefined) rec.temperatureC = num;
          break;
        }
        case '항목 이름':
        case '놀이 종류':
        case '기타 항목':
          if (val) rec.customLabel = val;
          break;
        case '메모':
          if (val) rec.memo = rec.memo ? `${rec.memo}\n${val}` : val;
          break;
        case 'image':
          if (val) {
            const filename = val.split('/').pop() || val;
            rec.photoIds = Array.from(new Set([...(rec.photoIds ?? []), filename]));
            imageRefs.push(filename);
          }
          break;
        default:
          // Preserve unexpected extra fields in memo instead of losing them
          if (val) {
            const extra = `${key}: ${val}`;
            rec.memo = rec.memo ? `${rec.memo}\n${extra}` : extra;
          }
          break;
      }
    }

    records.push(rec);
  }

  return { records, warnings, imageRefs };
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export interface BinaryInputFile {
  name: string;
  buffer: ArrayBuffer;
}

export async function parseBabytimeInputs(
  inputs: (File | BinaryInputFile)[],
  createdBy = 'babytime_import'
): Promise<ImportResult> {
  const byHash = new Map<string, BabyRecord>();
  const photoMap = new Map<string, PhotoAsset>();
  const warnings: string[] = [];
  let babyPhotoDataUrl: string | undefined;
  let inferredBirthDate: string | undefined;
  let totalBlocks = 0;

  for (const input of inputs) {
    const lower = input.name.toLowerCase();
    const baseName = lower.split('/').pop() || lower;
    if (baseName === 'notice.txt') continue;

    const buf = input instanceof File ? await input.arrayBuffer() : input.buffer;

    if (lower.endsWith('.zip')) {
      const zip = await JSZip.loadAsync(buf);
      const entries = Object.values(zip.files);

      // Extract images
      for (const entry of entries) {
        if (entry.dir) continue;
        const base = entry.name.split('/').pop() || '';
        const lowerEntry = entry.name.toLowerCase();
        if (lowerEntry.startsWith('images/') && /\.(jpg|jpeg|png|webp)$/i.test(base)) {
          if (base.toLowerCase() === 'babytime.png') continue;
          const bytes = await entry.async('uint8array');
          const mime = lowerEntry.endsWith('.png') ? 'image/png' : 'image/jpeg';
          const dataUrl = bytesToDataUrl(bytes, mime);
          if (base.toLowerCase() === 'baby.jpg') {
            if (!babyPhotoDataUrl) babyPhotoDataUrl = dataUrl;
          } else if (!photoMap.has(base)) {
            photoMap.set(base, {
              id: base,
              dataUrl,
              mimeType: mime,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }

      // Parse all *_asc.txt entries (or fallback to non-notice .txt entries)
      const ascEntries = entries.filter(
        (e) => !e.dir && e.name.toLowerCase().endsWith('_asc.txt')
      );
      const txtEntries =
        ascEntries.length > 0
          ? ascEntries
          : entries.filter((e) => {
              if (e.dir) return false;
              const en = e.name.toLowerCase();
              const eb = en.split('/').pop() || en;
              return en.endsWith('.txt') && eb !== 'notice.txt' && !en.endsWith('_desc.txt');
            });

      for (const te of txtEntries) {
        const text = await te.async('string');
        const res = parseBabytimeText(text, `${input.name}/${te.name}`, createdBy);
        totalBlocks += res.records.length;
        warnings.push(...res.warnings);
        if (!inferredBirthDate && res.inferredBirthDate) {
          inferredBirthDate = res.inferredBirthDate;
        }
        for (const r of res.records) {
          if (r.importHash && !byHash.has(r.importHash)) {
            byHash.set(r.importHash, r);
          }
        }
      }

      // Always recurse into nested zips too (e.g., growth.zip, Gmail.zip containing both loose txt + nested zips)
      const nestedZips = entries.filter((e) => !e.dir && e.name.toLowerCase().endsWith('.zip'));
      if (nestedZips.length > 0) {
        const nestedInputs: BinaryInputFile[] = [];
        for (const nz of nestedZips) {
          nestedInputs.push({ name: nz.name, buffer: await nz.async('arraybuffer') });
        }
        const sub = await parseBabytimeInputs(nestedInputs, createdBy);
        totalBlocks += sub.totalBlocks;
        warnings.push(...sub.warnings);
        if (!babyPhotoDataUrl && sub.babyPhotoDataUrl) babyPhotoDataUrl = sub.babyPhotoDataUrl;
        if (!inferredBirthDate && sub.inferredBirthDate) {
          inferredBirthDate = sub.inferredBirthDate;
        }
        for (const p of sub.photos) {
          if (!photoMap.has(p.id)) photoMap.set(p.id, p);
        }
        for (const r of sub.records) {
          if (r.importHash && !byHash.has(r.importHash)) byHash.set(r.importHash, r);
        }
      }
    } else if (lower.endsWith('.txt')) {
      const text = new TextDecoder('utf-8').decode(buf);
      const res = parseBabytimeText(text, input.name, createdBy);
      totalBlocks += res.records.length;
      warnings.push(...res.warnings);
      if (!inferredBirthDate && res.inferredBirthDate) {
        inferredBirthDate = res.inferredBirthDate;
      }
      for (const r of res.records) {
        if (r.importHash && !byHash.has(r.importHash)) {
          byHash.set(r.importHash, r);
        }
      }
    }
  }

  const records = Array.from(byHash.values()).sort((a, b) =>
    a.startTime.localeCompare(b.startTime)
  );

  return {
    records,
    photos: Array.from(photoMap.values()),
    babyPhotoDataUrl,
    inferredBirthDate,
    warnings,
    totalBlocks,
    deduplicatedCount: records.length,
  };
}
