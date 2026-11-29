import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  CalendarClock,
  Cloud,
  CloudOff,
  Home,
  ListFilter,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import { RecordModal } from './components/RecordModal';
import {
  db,
  getDefaultProfile,
  getMeta,
  getSyncConfig,
  setMeta,
  syncBus,
} from './db/database';
import { getCachedAccessToken, hasAppsScriptBridge } from './sync/googleAuth';
import { syncWithDrive } from './sync/syncEngine';
import { HomeTab } from './tabs/HomeTab';
import { ScheduleAiTab } from './tabs/ScheduleAiTab';
import { SettingsTab } from './tabs/SettingsTab';
import { StatsTab } from './tabs/StatsTab';
import { TimelineTab } from './tabs/TimelineTab';
import type { BabyProfile, BabyRecord, RecordType, SyncConfig } from './types/baby';
import { computePredictions } from './utils/predictions';
import { activeRecords, babyDaysOld, extractRecentSolidTags } from './utils/stats';

type TabKey = 'home' | 'timeline' | 'stats' | 'schedule' | 'settings';

export function App() {
  const [tab, setTab] = useState<TabKey>('home');
  const [darkMode, setDarkMode] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalType, setModalType] = useState<RecordType>('formula');
  const [editingRecord, setEditingRecord] = useState<BabyRecord | null>(null);

  // Sync state
  const [syncConfig, setSyncConfig] = useState<SyncConfig>({
    clientId: '',
    folderId: '',
    folderName: 'Agisigan',
    caregiverId: 'local',
    caregiverName: '엄마',
    autoSync: true,
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [tokenActive, setTokenActive] = useState(() => Boolean(getCachedAccessToken()));
  const syncTimerRef = useRef<number | null>(null);

  const records = useLiveQuery(() => db.records.toArray(), [], [] as BabyRecord[]);
  const liveTimers = useLiveQuery(() => db.liveTimers.toArray(), [], []);
  const schedules = useLiveQuery(() => db.schedules.toArray(), [], []);
  const profileQuery = useLiveQuery(() => db.profiles.get('default'), [], undefined);

  const profile: BabyProfile = profileQuery ?? {
    id: 'default',
    name: '우리 아기',
    birthDate: '',
    customSlotLabel: '안약',
    updatedAt: '',
  };

  const loadConfig = useCallback(async () => {
    await getDefaultProfile();
    const cfg = await getSyncConfig();
    setSyncConfig(cfg);
    setTokenActive(Boolean(getCachedAccessToken()));
    const savedDark = await getMeta<boolean>('darkMode', false);
    setDarkMode(savedDark);
    document.documentElement.classList.toggle('dark', savedDark);
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const toggleDarkMode = async () => {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    await setMeta('darkMode', next);
  };

  const runSync = useCallback(async (interactive = false, forceAiDoc = false) => {
    const cfg = await getSyncConfig();
    const hasBridge = hasAppsScriptBridge(cfg);
    if (!hasBridge && (!cfg.clientId || !cfg.userEmail)) return;
    const hasToken = hasBridge || Boolean(getCachedAccessToken());
    setTokenActive(hasToken);
    if (!interactive && !hasToken) return;

    setIsSyncing(true);
    try {
      const res = await syncWithDrive({ interactive, forceAiDoc, forceConsent: false });
      const parts: string[] = [];
      if (res.ingestedFromCalendar && res.ingestedFromCalendar > 0) {
        parts.push(`캘린더 기록 ${res.ingestedFromCalendar}건 반영`);
      }
      if (res.ingestedFromTasks && res.ingestedFromTasks > 0) {
        parts.push(`Tasks 기록 ${res.ingestedFromTasks}건 반영`);
      }
      parts.push(res.pushedMonths.length ? `${res.pushedMonths.length}개월 전송` : '최신 상태');
      setSyncMessage(`동기화 완료 (${parts.join(' · ')})`);
      const updatedCfg = await getSyncConfig();
      setSyncConfig(updatedCfg);
      setTokenActive(Boolean(getCachedAccessToken()));
    } catch (err) {
      setSyncMessage(`동기화 대기: ${err instanceof Error ? err.message : '오프라인'}`);
      setTokenActive(Boolean(getCachedAccessToken()));
    } finally {
      setIsSyncing(false);
    }
  }, []);

  // Debounced background sync when local DB mutates (0ms UI latency!)
  useEffect(() => {
    const unsub = syncBus.subscribe(() => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(() => {
        runSync(false, false);
      }, 1500);
    });
    return () => {
      unsub();
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, [runSync]);

  // Immediate cold-start sync + resume/online pull + 20s periodic pull
  useEffect(() => {
    const triggerIfVisible = () => {
      setTokenActive(Boolean(getCachedAccessToken()));
      if (document.visibilityState === 'visible') {
        runSync(false, false);
      }
    };

    triggerIfVisible();

    document.addEventListener('visibilitychange', triggerIfVisible);
    window.addEventListener('focus', triggerIfVisible);
    window.addEventListener('online', triggerIfVisible);
    const interval = window.setInterval(triggerIfVisible, 20000);

    return () => {
      document.removeEventListener('visibilitychange', triggerIfVisible);
      window.removeEventListener('focus', triggerIfVisible);
      window.removeEventListener('online', triggerIfVisible);
      window.clearInterval(interval);
    };
  }, [runSync]);

  const active = useMemo(() => activeRecords(records), [records]);
  const predictions = useMemo(() => computePredictions(active), [active]);
  const recentSolidTags = useMemo(() => extractRecentSolidTags(active), [active]);
  const lastFormulaMl = useMemo(() => {
    const sorted = [...active]
      .filter((r) => r.type === 'formula' && r.amountMl)
      .sort((a, b) => b.startTime.localeCompare(a.startTime));
    return sorted[0]?.amountMl;
  }, [active]);

  const daysOld = babyDaysOld(profile.birthDate);
  const hasBridge = hasAppsScriptBridge(syncConfig);
  const isConnected = Boolean(syncConfig.userEmail || hasBridge);
  const sessionHealthy = hasBridge || tokenActive;

  const openQuickAdd = (type: RecordType) => {
    setEditingRecord(null);
    setModalType(type);
    setModalOpen(true);
  };

  const openEditRecord = (rec: BabyRecord) => {
    setEditingRecord(rec);
    setModalType(rec.type);
    setModalOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[var(--bg-app)]/90 border-b border-[var(--border-subtle)]">
        <div className="max-w-lg mx-auto px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="./icons/favicon.png"
              alt="아기시간"
              className="w-8 h-8 rounded-xl shadow-sm shrink-0"
            />
            {profile.photoDataUrl && (
              <img
                src={profile.photoDataUrl}
                alt={profile.name}
                className="w-8 h-8 rounded-full object-cover border-2 border-[var(--accent-lavender)] shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-sm tracking-tight">아기시간</span>
                <span className="text-xs font-bold px-2 py-0.5 rounded-full app-subtle text-[var(--accent-primary)]">
                  {profile.name} {daysOld ? `D+${daysOld}` : ''}
                </span>
              </div>
              <div className="text-[10px] truncate">
                {isConnected ? (
                  !sessionHealthy && !isSyncing ? (
                    <span className="text-amber-600 dark:text-amber-400 font-semibold">
                      세션 만료 · 구름 아이콘 눌러 동기화
                    </span>
                  ) : (
                    <span className="text-[var(--text-secondary)]">
                      {syncMessage || (hasBridge ? '영구 자동 동기화 연결됨' : 'Google Drive 연동됨')}
                    </span>
                  )
                ) : (
                  <span className="text-[var(--text-secondary)]">로컬 저장 모드 (0ms)</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => (isConnected ? runSync(true, false) : setTab('settings'))}
              className={`relative p-2 rounded-xl app-subtle text-[var(--text-secondary)] hover:text-[var(--accent-primary)] ${
                isConnected && !sessionHealthy && !isSyncing
                  ? 'ring-1 ring-amber-400/70'
                  : ''
              }`}
              title={
                isConnected && !sessionHealthy && !isSyncing
                  ? '세션 만료 · 클릭하여 Google 동기화'
                  : 'Google Drive 동기화'
              }
            >
              {isSyncing ? (
                <RefreshCw size={16} className="animate-spin text-[var(--accent-primary)]" />
              ) : isConnected ? (
                sessionHealthy ? (
                  <Cloud size={16} className="text-emerald-500" />
                ) : (
                  <>
                    <Cloud size={16} className="text-amber-500" />
                    <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-500" />
                  </>
                )
              ) : (
                <CloudOff size={16} />
              )}
            </button>
            <button
              type="button"
              onClick={toggleDarkMode}
              className="p-2 rounded-xl app-subtle text-[var(--text-secondary)]"
              title="라이트/다크 전환"
            >
              {darkMode ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-lg w-full mx-auto px-3.5 pt-3 pb-24">
        {tab === 'home' && (
          <HomeTab
            profile={profile}
            records={records}
            timers={liveTimers}
            predictions={predictions}
            caregiverId={syncConfig.caregiverId}
            onQuickAdd={openQuickAdd}
            onEditRecord={openEditRecord}
            onOpenImport={() => setTab('settings')}
          />
        )}
        {tab === 'timeline' && (
          <TimelineTab
            profile={profile}
            records={records}
            onEditRecord={openEditRecord}
          />
        )}
        {tab === 'stats' && (
          <StatsTab
            profile={profile}
            records={records}
            onAddGrowth={() => openQuickAdd('growth')}
            onEditRecord={openEditRecord}
          />
        )}
        {tab === 'schedule' && (
          <ScheduleAiTab
            profile={profile}
            records={records}
            schedules={schedules}
            predictions={predictions}
            syncConfig={syncConfig}
            isSyncing={isSyncing}
            onForceUpdateAiDocs={() => runSync(true, true)}
          />
        )}
        {tab === 'settings' && (
          <SettingsTab
            profile={profile}
            records={records}
            syncConfig={syncConfig}
            darkMode={darkMode}
            isSyncing={isSyncing}
            syncMessage={syncMessage}
            onToggleDarkMode={toggleDarkMode}
            onManualSync={() => runSync(true, false)}
            onConfigUpdated={loadConfig}
          />
        )}
      </main>

      {/* Bottom 5-Tab Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-30 backdrop-blur-md bg-[var(--bg-card)]/95 border-t border-[var(--border-subtle)] safe-bottom">
        <div className="max-w-lg mx-auto grid grid-cols-5 px-2 pt-1.5">
          {(
            [
              ['home', '기록', Home],
              ['timeline', '타임라인', ListFilter],
              ['stats', '통계', BarChart3],
              ['schedule', '일정·AI', CalendarClock],
              ['settings', '설정', Settings],
            ] as [TabKey, string, typeof Home][]
          ).map(([key, label, Icon]) => {
            const activeTab = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`flex flex-col items-center justify-center py-1 rounded-xl transition ${
                  activeTab
                    ? 'text-[var(--accent-primary)] font-bold'
                    : 'text-[var(--text-secondary)] font-medium'
                }`}
              >
                <Icon size={20} strokeWidth={activeTab ? 2.4 : 1.9} />
                <span className="text-[10px] mt-0.5">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Add/Edit Modal */}
      <RecordModal
        open={modalOpen}
        initialType={modalType}
        editingRecord={editingRecord}
        caregiverId={syncConfig.caregiverId}
        caregiverName={syncConfig.caregiverName}
        customSlotLabel={profile.customSlotLabel}
        recentSolidTags={recentSolidTags}
        recommendedBreastSide={predictions.recommendedBreastSide}
        lastFormulaMl={lastFormulaMl}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}

export default App;
