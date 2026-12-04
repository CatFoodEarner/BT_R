export type RecordType =
  | 'breast'
  | 'formula'
  | 'pumped_feeding'
  | 'pumping'
  | 'solid'
  | 'water'
  | 'nap'
  | 'night_sleep'
  | 'diaper'
  | 'bath'
  | 'tummy_time'
  | 'play'
  | 'temperature'
  | 'medication'
  | 'custom_a'
  | 'growth'
  | 'other';

export type BreastSide = 'left' | 'right' | 'both' | 'left_then_right' | 'right_then_left';
export type DiaperKind = 'pee' | 'poop' | 'both';
export type AmountUnit = 'ml' | 'g';

export interface BabyRecord {
  id: string;
  type: RecordType;
  startTime: string; // ISO string with local timezone or UTC ms-accurate ISO
  endTime?: string;
  durationMin?: number;

  // Breastfeeding
  breastSide?: BreastSide;
  leftMin?: number;
  rightMin?: number;

  // Formula / Pumped Feeding / Pumping / Solid
  amountMl?: number;
  amountUnit?: AmountUnit;
  leftAmountMl?: number;
  rightAmountMl?: number;
  foodItems?: string[];

  // Diaper
  diaperType?: DiaperKind;
  stoolColor?: string; // Normalized '#RRGGBB'

  // Temperature
  temperatureC?: number;

  // Growth
  weightKg?: number;
  heightCm?: number;
  headCm?: number;

  // Custom / Play / Medication / Other labels
  customLabel?: string;

  // Common
  memo?: string;
  photoIds?: string[];

  // Sync & Deduplication
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  createdBy: string;
  updatedBy?: string;
  importHash?: string;
}

export interface LiveTimer {
  id: string; // e.g., `timer_<caregiverId>_<type>`
  type: 'breast' | 'nap' | 'night_sleep' | 'pumping' | 'tummy_time';
  startedAt: string; // ISO
  pausedAt?: string;
  accumulatedPausedMs: number;
  activeSide?: 'left' | 'right';
  sideOrder?: ('left' | 'right')[];
  leftMs: number;
  rightMs: number;
  sideStartedAt?: string; // ISO when current side started
  caregiverId: string;
  caregiverName: string;
  updatedAt: string;
}

export interface ScheduleItem {
  id: string;
  title: string;
  category: RecordType;
  customLabel?: string;
  intervalHours?: number; // e.g. 48 for bath every 2 days, 24 for vitamin D / eye drops
  timeOfDay?: string; // "HH:mm"
  dueAt?: string; // ISO for one-time or next occurrence
  repeatDays?: number[]; // 0-6
  enabled: boolean;
  notifyEnabled: boolean;
  lastCompletedAt?: string;
  notes?: string;
  updatedAt: string;
  deletedAt?: string;
}

export type BabyGender = 'boy' | 'girl';

export interface BabyProfile {
  id: string; // 'default'
  name: string;
  birthDate?: string; // YYYY-MM-DD
  gender?: BabyGender;
  photoDataUrl?: string;
  customSlotLabel: string; // e.g. '안약'
  updatedAt: string;
}

export interface PhotoAsset {
  id: string; // filename or uuid
  dataUrl: string;
  mimeType: string;
  updatedAt: string;
}

export interface AppMeta {
  key: string;
  value: unknown;
}

export interface SyncConfig {
  clientId: string;
  folderId: string;
  folderName: string;
  syncFolderId?: string;
  photosFolderId?: string;
  caregiverId: string;
  caregiverName: string;
  userEmail?: string;
  autoSync: boolean;
  lastSyncAt?: string;
  lastAiDocSyncAt?: string;
  aiDocId?: string;
  aiQuickDocId?: string;
  aiSheetId?: string;
  calendarSyncEnabled?: boolean;
  calendarTarget?: 'dedicated' | 'primary';
  calendarId?: string;
  calendarName?: string;
  lastCalendarSyncAt?: string;
  calendarSyncError?: string;
  tasksSyncEnabled?: boolean;
  tasksTarget?: 'dedicated' | 'default';
  tasksListId?: string;
  tasksListName?: string;
  lastTasksSyncAt?: string;
  tasksSyncError?: string;
  appsScriptUrl?: string;
  appsScriptSecret?: string;
  geminiApiKey?: string;
}

export interface RecordMetaInfo {
  type: RecordType;
  label: string;
  shortLabel: string;
  color: string;
  bgLight: string;
  bgDark: string;
  category: 'feeding' | 'sleep' | 'diaper' | 'care' | 'health';
}

export const RECORD_META: Record<RecordType, RecordMetaInfo> = {
  breast: {
    type: 'breast',
    label: '모유',
    shortLabel: '모유',
    color: '#D972A8',
    bgLight: '#FDF0F6',
    bgDark: '#361E2C',
    category: 'feeding',
  },
  formula: {
    type: 'formula',
    label: '분유',
    shortLabel: '분유',
    color: '#D8A338',
    bgLight: '#FDF6E4',
    bgDark: '#352A16',
    category: 'feeding',
  },
  pumped_feeding: {
    type: 'pumped_feeding',
    label: '유축수유',
    shortLabel: '유축수유',
    color: '#E08E55',
    bgLight: '#FDF2EA',
    bgDark: '#352218',
    category: 'feeding',
  },
  pumping: {
    type: 'pumping',
    label: '유축',
    shortLabel: '유축',
    color: '#B57EDC',
    bgLight: '#F6EEFC',
    bgDark: '#2C1E38',
    category: 'feeding',
  },
  solid: {
    type: 'solid',
    label: '이유식',
    shortLabel: '이유식',
    color: '#4DA674',
    bgLight: '#ECF8F1',
    bgDark: '#173022',
    category: 'feeding',
  },
  water: {
    type: 'water',
    label: '물',
    shortLabel: '물',
    color: '#38BDF8',
    bgLight: '#EAF7FE',
    bgDark: '#132B3A',
    category: 'feeding',
  },
  nap: {
    type: 'nap',
    label: '낮잠',
    shortLabel: '낮잠',
    color: '#5B9BD5',
    bgLight: '#EEF5FC',
    bgDark: '#1A2A3B',
    category: 'sleep',
  },
  night_sleep: {
    type: 'night_sleep',
    label: '밤잠',
    shortLabel: '밤잠',
    color: '#6A61B3',
    bgLight: '#F0EFFA',
    bgDark: '#201D38',
    category: 'sleep',
  },
  diaper: {
    type: 'diaper',
    label: '기저귀',
    shortLabel: '기저귀',
    color: '#4AA89E',
    bgLight: '#EBF8F6',
    bgDark: '#162F2C',
    category: 'diaper',
  },
  bath: {
    type: 'bath',
    label: '목욕',
    shortLabel: '목욕',
    color: '#42B3D5',
    bgLight: '#EAF8FC',
    bgDark: '#162F38',
    category: 'care',
  },
  tummy_time: {
    type: 'tummy_time',
    label: '터미타임',
    shortLabel: '터미타임',
    color: '#88A845',
    bgLight: '#F3F8E9',
    bgDark: '#252F16',
    category: 'care',
  },
  play: {
    type: 'play',
    label: '놀이',
    shortLabel: '놀이',
    color: '#E58F3C',
    bgLight: '#FEF4EA',
    bgDark: '#362415',
    category: 'care',
  },
  temperature: {
    type: 'temperature',
    label: '체온/열',
    shortLabel: '체온',
    color: '#DF5D5D',
    bgLight: '#FDEEEE',
    bgDark: '#381B1B',
    category: 'health',
  },
  medication: {
    type: 'medication',
    label: '투약',
    shortLabel: '투약',
    color: '#7E72C2',
    bgLight: '#F3F1FC',
    bgDark: '#24203B',
    category: 'health',
  },
  custom_a: {
    type: 'custom_a',
    label: '안약/루틴',
    shortLabel: '안약',
    color: '#5C82D6',
    bgLight: '#EEF3FC',
    bgDark: '#1A243B',
    category: 'health',
  },
  growth: {
    type: 'growth',
    label: '성장',
    shortLabel: '성장',
    color: '#3CA38B',
    bgLight: '#E9F8F4',
    bgDark: '#152F29',
    category: 'health',
  },
  other: {
    type: 'other',
    label: '기타',
    shortLabel: '기타',
    color: '#8E88A6',
    bgLight: '#F4F3F8',
    bgDark: '#262432',
    category: 'care',
  },
};

export const STOOL_COLORS: { hex: string; name: string }[] = [
  { hex: '#D29335', name: '황금변' },
  { hex: '#E3C16F', name: '연노랑변' },
  { hex: '#825422', name: '갈색변' },
  { hex: '#6C7A1B', name: '녹변' },
  { hex: '#4B4B44', name: '흑변/진녹변' },
  { hex: '#B84A39', name: '붉은기(주의)' },
];

export function stoolColorLabel(hex?: string): string {
  if (!hex) return '';
  const norm = hex.startsWith('#') ? hex.toUpperCase() : `#${hex.toUpperCase()}`;
  const found = STOOL_COLORS.find((c) => c.hex === norm);
  return found ? `${found.name}(${norm})` : norm;
}

export const QUICK_GRID_ORDER: RecordType[] = [
  'breast',
  'formula',
  'pumped_feeding',
  'pumping',
  'solid',
  'water',
  'nap',
  'night_sleep',
  'diaper',
  'bath',
  'tummy_time',
  'play',
  'temperature',
  'custom_a',
  'medication',
  'growth',
  'other',
];
