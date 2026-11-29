import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Download,
  FolderSync,
  HelpCircle,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  Share2,
  Sun,
  Upload,
} from 'lucide-react';
import {
  bulkUpsertImportedRecords,
  db,
  saveProfile,
  saveSyncConfig,
} from '../db/database';
import { parseBabytimeInputs } from '../importers/babytimeParser';
import {
  APPSSCRIPT_MANIFEST_JSON,
  buildAppsScriptCode,
  clearCachedAccessToken,
  hasAppsScriptBridge,
} from '../sync/googleAuth';
import {
  cleanupDuplicateResources,
  connectAndEnsureFolder,
  decodeShareCode,
  encodeShareCode,
} from '../sync/syncEngine';
import type { BabyGender, BabyProfile, BabyRecord, SyncConfig } from '../types/baby';

interface Props {
  profile: BabyProfile;
  records: BabyRecord[];
  syncConfig: SyncConfig;
  darkMode: boolean;
  isSyncing: boolean;
  syncMessage: string;
  onToggleDarkMode: () => void;
  onManualSync: () => Promise<void>;
  onConfigUpdated: () => Promise<void>;
}

interface LocalSeedManifest {
  babyName: string;
  sourceZipCount: number;
  uniqueBlockCount: number;
  textFile: string;
  babyPhoto?: string | null;
  photos?: string[];
}

export function SettingsTab({
  profile,
  records,
  syncConfig,
  darkMode,
  isSyncing,
  syncMessage,
  onToggleDarkMode,
  onManualSync,
  onConfigUpdated,
}: Props) {
  const [babyName, setBabyName] = useState(profile.name);
  const [birthDate, setBirthDate] = useState(profile.birthDate ?? '');
  const [gender, setGender] = useState<BabyGender>(profile.gender ?? 'boy');
  const [customSlotLabel, setCustomSlotLabel] = useState(profile.customSlotLabel || '안약');

  const [clientId, setClientId] = useState(syncConfig.clientId);
  const [folderId, setFolderId] = useState(syncConfig.folderId);
  const [folderName, setFolderName] = useState(syncConfig.folderName || 'Agisigan');
  const [caregiverName, setCaregiverName] = useState(syncConfig.caregiverName || '엄마');
  const [calendarSyncEnabled, setCalendarSyncEnabled] = useState(
    syncConfig.calendarSyncEnabled !== false
  );
  const [calendarTarget, setCalendarTarget] = useState<'dedicated' | 'primary'>(
    syncConfig.calendarTarget ?? 'dedicated'
  );
  const [tasksSyncEnabled, setTasksSyncEnabled] = useState(
    syncConfig.tasksSyncEnabled !== false
  );
  const [tasksTarget, setTasksTarget] = useState<'dedicated' | 'default'>(
    syncConfig.tasksTarget ?? 'dedicated'
  );
  const [cleanupMsg, setCleanupMsg] = useState('');
  const [appsScriptUrl, setAppsScriptUrl] = useState(syncConfig.appsScriptUrl ?? '');
  const [appsScriptSecret, setAppsScriptSecret] = useState(syncConfig.appsScriptSecret ?? '');
  const [showBridgeGuide, setShowBridgeGuide] = useState(false);
  const [copiedBridgePart, setCopiedBridgePart] = useState<'manifest' | 'code' | null>(null);
  const [geminiApiKey, setGeminiApiKey] = useState(syncConfig.geminiApiKey ?? '');

  const [showGuide, setShowGuide] = useState(false);
  const [sharePaste, setSharePaste] = useState('');
  const [copiedShare, setCopiedShare] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [localSeed, setLocalSeed] = useState<LocalSeedManifest | null>(null);

  useEffect(() => {
    setBabyName(profile.name);
    setBirthDate(profile.birthDate ?? '');
    setGender(profile.gender ?? 'boy');
    setCustomSlotLabel(profile.customSlotLabel || '안약');
  }, [profile]);

  useEffect(() => {
    setClientId(syncConfig.clientId);
    setFolderId(syncConfig.folderId);
    setFolderName(syncConfig.folderName || 'Agisigan');
    setCaregiverName(syncConfig.caregiverName || '엄마');
    setCalendarSyncEnabled(syncConfig.calendarSyncEnabled !== false);
    setCalendarTarget(syncConfig.calendarTarget ?? 'dedicated');
    setTasksSyncEnabled(syncConfig.tasksSyncEnabled !== false);
    setTasksTarget(syncConfig.tasksTarget ?? 'dedicated');
    setAppsScriptUrl(syncConfig.appsScriptUrl ?? '');
    setAppsScriptSecret(syncConfig.appsScriptSecret ?? '');
    setGeminiApiKey(syncConfig.geminiApiKey ?? '');
  }, [syncConfig]);

  useEffect(() => {
    fetch('./local-seed/manifest.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => {
        if (m && m.uniqueBlockCount) setLocalSeed(m as LocalSeedManifest);
      })
      .catch(() => {});
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveProfile({
      ...profile,
      name: babyName.trim() || '우리 아기',
      birthDate,
      gender,
      customSlotLabel: customSlotLabel.trim() || '안약',
    });
  };

  const handleSaveSyncSettings = async () => {
    await saveSyncConfig({
      ...syncConfig,
      clientId: clientId.trim(),
      folderId: folderId.trim(),
      folderName: folderName.trim() || 'Agisigan',
      caregiverName: caregiverName.trim() || '엄마',
      calendarSyncEnabled,
      calendarTarget,
      tasksSyncEnabled,
      tasksTarget,
      appsScriptUrl: appsScriptUrl.trim() || undefined,
      appsScriptSecret: appsScriptSecret.trim() || undefined,
      geminiApiKey: geminiApiKey.trim() || undefined,
    });
    await onConfigUpdated();
  };

  const generateRandomSecret = () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    setAppsScriptSecret(hex);
  };

  const handleCopyBridgePart = async (part: 'manifest' | 'code') => {
    const text =
      part === 'manifest'
        ? APPSSCRIPT_MANIFEST_JSON
        : buildAppsScriptCode(appsScriptSecret.trim());
    await navigator.clipboard.writeText(text);
    setCopiedBridgePart(part);
    setTimeout(() => setCopiedBridgePart(null), 2000);
  };

  const handleConnectBridge = async () => {
    if (!appsScriptUrl.trim() || !appsScriptSecret.trim()) {
      alert('Apps Script 웹앱 URL과 개인 비밀키를 모두 입력해 주세요.');
      return;
    }
    clearCachedAccessToken();
    await handleSaveSyncSettings();
    try {
      await connectAndEnsureFolder(true, true);
      await onConfigUpdated();
      await onManualSync();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisconnectBridge = async () => {
    clearCachedAccessToken();
    setAppsScriptUrl('');
    setAppsScriptSecret('');
    await saveSyncConfig({
      ...syncConfig,
      appsScriptUrl: undefined,
      appsScriptSecret: undefined,
    });
    await onConfigUpdated();
  };

  const handleConnectGoogle = async () => {
    await handleSaveSyncSettings();
    try {
      await connectAndEnsureFolder(true, true);
      await onConfigUpdated();
      await onManualSync();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisconnectGoogle = async () => {
    clearCachedAccessToken();
    await saveSyncConfig({ ...syncConfig, userEmail: undefined });
    await onConfigUpdated();
  };

  const handleCopyShareCode = async () => {
    if (!clientId.trim() || !folderId.trim()) {
      alert('먼저 Google 로그인을 완료해 Folder ID가 생성되어야 공유 코드를 만들 수 있어요.');
      return;
    }
    const code = encodeShareCode({
      v: 1,
      clientId: clientId.trim(),
      folderId: folderId.trim(),
      folderName: folderName.trim() || 'Agisigan',
      calendarId: syncConfig.calendarId,
      tasksListId: syncConfig.tasksListId,
    });
    await navigator.clipboard.writeText(code);
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 2000);
  };

  const handleApplyShareCode = async () => {
    const decoded = decodeShareCode(sharePaste);
    if (!decoded) {
      alert('유효하지 않은 공유 코드입니다.');
      return;
    }
    setClientId(decoded.clientId);
    setFolderId(decoded.folderId);
    setFolderName(decoded.folderName);
    await saveSyncConfig({
      ...syncConfig,
      clientId: decoded.clientId,
      folderId: decoded.folderId,
      folderName: decoded.folderName,
      calendarId: decoded.calendarId ?? syncConfig.calendarId,
      tasksListId: decoded.tasksListId ?? syncConfig.tasksListId,
      caregiverName: caregiverName.trim() || '아빠',
    });
    setSharePaste('');
    await onConfigUpdated();
  };

  const handleImportFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsImporting(true);
    setImportStatus('베이비타임 파일 분석 중...');
    try {
      const files = Array.from(fileList);
      const parsed = await parseBabytimeInputs(files);
      if (parsed.photos.length > 0) {
        await db.photos.bulkPut(parsed.photos);
      }
      if (parsed.babyPhotoDataUrl || (parsed.inferredBirthDate && !profile.birthDate)) {
        await saveProfile({
          ...profile,
          ...(parsed.babyPhotoDataUrl ? { photoDataUrl: parsed.babyPhotoDataUrl } : {}),
          ...(parsed.inferredBirthDate && !profile.birthDate
            ? { birthDate: parsed.inferredBirthDate }
            : {}),
        });
      }
      const { inserted, skipped } = await bulkUpsertImportedRecords(parsed.records);
      setImportStatus(
        `완료! 신규 ${inserted.toLocaleString()}건 등록 (중복 ${skipped.toLocaleString()}건 자동 제외${
          parsed.photos.length ? `, 사진 ${parsed.photos.length}장` : ''
        }${parsed.inferredBirthDate && !profile.birthDate ? `, 생년월일 ${parsed.inferredBirthDate} 자동 설정` : ''})`
      );
    } catch (err) {
      setImportStatus(`불러오기 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsImporting(false);
    }
  };

  const handleOneClickLocalSeed = async () => {
    if (!localSeed) return;
    setIsImporting(true);
    setImportStatus('기존 폴더 베이비타임 데이터 불러오는 중...');
    try {
      const textRes = await fetch(`./local-seed/${localSeed.textFile}`);
      const buf = await textRes.arrayBuffer();
      const parsed = await parseBabytimeInputs([{ name: localSeed.textFile, buffer: buf }]);

      // Load baby.jpg if present
      if (localSeed.babyPhoto) {
        const photoRes = await fetch(`./local-seed/${localSeed.babyPhoto}`);
        if (photoRes.ok) {
          const blob = await photoRes.blob();
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(blob);
          });
          await saveProfile({ ...profile, name: localSeed.babyName || profile.name, photoDataUrl: dataUrl });
        }
      }

      // Load activity photos if present
      for (const pName of localSeed.photos ?? []) {
        const pr = await fetch(`./local-seed/photos/${pName}`);
        if (pr.ok) {
          const blob = await pr.blob();
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(blob);
          });
          await db.photos.put({
            id: pName,
            dataUrl,
            mimeType: blob.type || 'image/jpeg',
            updatedAt: new Date().toISOString(),
          });
        }
      }

      const { inserted, skipped } = await bulkUpsertImportedRecords(parsed.records);
      setImportStatus(
        `완료! 기존 기록 ${inserted.toLocaleString()}건 등록 완료 (중복 ${skipped.toLocaleString()}건 제외)`
      );
    } catch (err) {
      setImportStatus(`불러오기 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsImporting(false);
    }
  };

  const handleExportJson = () => {
    const active = records.filter((r) => !r.deletedAt);
    const blob = new Blob([JSON.stringify({ profile, records: active }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agisigan_${profile.name}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* 1. BabyTime Import */}
      <div className="app-card rounded-2xl p-4 space-y-3">
        <h2 className="font-bold text-sm flex items-center gap-1.5">
          <Upload size={16} className="text-[var(--accent-primary)]" /> 베이비타임 기존 데이터 불러오기
        </h2>

        {localSeed && (
          <div className="p-3 rounded-2xl bg-purple-50 dark:bg-purple-950/35 border border-[var(--accent-lavender)] space-y-2">
            <div className="text-xs font-bold">
              현재 작업 폴더의 베이비타임 기록 {localSeed.uniqueBlockCount.toLocaleString()}건 감지됨!
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              2026-03 ~ 2026-11 기간의 모든 기록과 프로필·첨부 사진을 중복 없이 한 번에 등록합니다.
            </p>
            <button
              type="button"
              disabled={isImporting}
              onClick={handleOneClickLocalSeed}
              className="w-full py-2.5 rounded-xl text-white text-xs font-bold shadow-sm disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {isImporting
                ? '불러오는 중...'
                : `기존 ${localSeed.uniqueBlockCount.toLocaleString()}건 원클릭 등록하기`}
            </button>
          </div>
        )}

        <label className="block border-2 border-dashed border-[var(--border-subtle)] rounded-2xl p-4 text-center cursor-pointer hover:border-[var(--accent-lavender)] transition">
          <div className="text-xs font-semibold">
            베이비타임 파일 선택 (Activity / Diary · 성장 기록 zip / txt 다중 선택)
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-1">
            중복 파일이나 겹치는 날짜는 해시 비교로 자동 제거됩니다
          </div>
          <input
            type="file"
            multiple
            accept=".zip,.txt"
            onChange={(e) => handleImportFiles(e.target.files)}
            className="hidden"
          />
        </label>

        {importStatus && (
          <div className="text-xs px-3 py-2 rounded-xl app-subtle font-medium text-[var(--accent-primary)]">
            {importStatus}
          </div>
        )}
      </div>

      {/* 2. Google Drive & Multi-caregiver Sync */}
      <div className="app-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm flex items-center gap-1.5">
            <Cloud size={16} className="text-[var(--accent-primary)]" /> Google Drive & 공동 양육자 동기화
          </h2>
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className="flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-primary)]"
          >
            <HelpCircle size={13} /> 설정 방법
          </button>
        </div>

        {showGuide && (
          <div className="app-subtle rounded-xl p-3 text-[11px] space-y-1.5 leading-relaxed text-[var(--text-secondary)]">
            <p className="font-bold text-[var(--text-primary)]">5분 개인 Google OAuth Client ID 발급 안내</p>
            <p>1. Google Cloud Console에서 새 프로젝트 생성 → <b>Google Drive API</b>, <b>Google Calendar API</b>, <b>Google Tasks API</b> 사용 설정</p>
            <p>2. OAuth 동의 화면(데이터 액세스): <b>외부(Testing 모드)</b> 선택 → 테스트 사용자에 엄마·아빠 Gmail 추가 → 범위에 <code>.../auth/drive</code>, <code>.../auth/calendar</code>, <code>.../auth/tasks</code> 추가</p>
            <p>3. 사용자 인증 정보 → <b>OAuth 클라이언트 ID (웹 애플리케이션)</b> 생성 → 승인된 자바스크립트 원본에 현재 앱 주소 추가</p>
            <p>4. 생성된 Client ID로 로그인 후, 드라이브 공유 폴더를 배우자에게 공유하고 아래 <b>공유 코드</b>를 전달하세요.</p>
          </div>
        )}

        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Google OAuth Client ID
            </span>
            <input
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="xxxxxx.apps.googleusercontent.com"
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">양육자 별명</span>
              <input
                type="text"
                value={caregiverName}
                onChange={(e) => setCaregiverName(e.target.value)}
                placeholder="엄마 / 아빠"
                className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">드라이브 폴더명</span>
              <input
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
              공유 폴더 ID (최초 로그인 시 자동 생성 · 배우자는 공유코드로 자동 입력)
            </span>
            <input
              type="text"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              placeholder="자동 생성됨"
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
          </label>

          <div className="app-subtle rounded-xl p-2.5 space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-xs font-semibold">
                Google Tasks 1홉 초고속 연동 (Gemini용)
              </span>
              <input
                type="checkbox"
                checked={tasksSyncEnabled}
                onChange={(e) => setTasksSyncEnabled(e.target.checked)}
                className="accent-[var(--accent-primary)] w-4 h-4"
              />
            </label>
            {tasksSyncEnabled && (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--text-secondary)]">Tasks 저장 목록</span>
                <select
                  value={tasksTarget}
                  onChange={(e) => setTasksTarget(e.target.value as 'dedicated' | 'default')}
                  className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[11px] font-semibold"
                >
                  <option value="dedicated">전용 「아기시간」 목록 (기본)</option>
                  <option value="default">기본 할 일 목록 (@default)</option>
                </select>
              </div>
            )}
          </div>

          <div className="app-subtle rounded-xl p-2.5 space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-xs font-semibold">
                Google Calendar 연동 (3일 일별 요약)
              </span>
              <input
                type="checkbox"
                checked={calendarSyncEnabled}
                onChange={(e) => setCalendarSyncEnabled(e.target.checked)}
                className="accent-[var(--accent-primary)] w-4 h-4"
              />
            </label>
            {calendarSyncEnabled && (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--text-secondary)]">캘린더 저장 위치</span>
                <select
                  value={calendarTarget}
                  onChange={(e) => setCalendarTarget(e.target.value as 'dedicated' | 'primary')}
                  className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[11px] font-semibold"
                >
                  <option value="dedicated">전용 「아기시간」 캘린더 (기본)</option>
                  <option value="primary">기본 캘린더 (1홉 최속)</option>
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleConnectGoogle}
            className="flex-1 py-2.5 px-3 rounded-xl text-white text-xs font-bold flex items-center justify-center gap-1.5"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            <FolderSync size={14} />
            {syncConfig.userEmail ? '계정 재연결 / 동기화' : 'Google 로그인 및 폴더 연결'}
          </button>

          {syncConfig.userEmail && (
            <>
              <button
                type="button"
                disabled={isSyncing}
                onClick={onManualSync}
                className="py-2.5 px-3 rounded-xl app-subtle text-xs font-bold flex items-center gap-1"
              >
                <RefreshCw size={14} className={isSyncing ? 'animate-spin' : ''} /> 지금 동기화
              </button>
              <button
                type="button"
                onClick={handleDisconnectGoogle}
                className="py-2.5 px-3 rounded-xl app-subtle text-xs text-rose-500 font-bold"
                title="로그아웃"
              >
                <LogOut size={14} />
              </button>
            </>
          )}
        </div>

        {syncConfig.userEmail && (
          <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-[var(--text-secondary)]">
            <span>
              연결됨: <b>{syncConfig.userEmail}</b> · {syncMessage || '대기 중'}
            </span>
            <button
              type="button"
              onClick={async () => {
                setCleanupMsg('중복 리소스 정리 중...');
                try {
                  const res = await cleanupDuplicateResources();
                  setCleanupMsg(
                    `정리 완료: 중복 문서 ${res.trashedDocs}개, 중복 캘린더 ${res.deletedCalendars}개 제거됨`
                  );
                  await onConfigUpdated();
                } catch (err) {
                  setCleanupMsg(
                    `정리 실패: ${err instanceof Error ? err.message : String(err)}`
                  );
                }
              }}
              className="px-2.5 py-1 rounded-lg app-subtle font-bold text-[var(--accent-primary)] hover:brightness-95"
            >
              중복 캘린더·문서 정리
            </button>
          </div>
        )}
        {cleanupMsg && (
          <div className="text-[11px] px-3 py-1.5 rounded-xl app-subtle text-[var(--accent-primary)] font-medium">
            {cleanupMsg}
          </div>
        )}

        {/* Zero-expiry Apps Script OAuth Bridge */}
        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold">
                영구 자동 동기화 (Apps Script 브리지 · 세션 만료 없음)
              </span>
              {hasAppsScriptBridge(syncConfig) && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                  연결됨
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowBridgeGuide((v) => !v)}
              className="text-[11px] font-semibold text-[var(--accent-primary)] shrink-0"
            >
              {showBridgeGuide ? '가이드 닫기' : '2분 설치 가이드 & 코드 복사'}
            </button>
          </div>

          <p className="text-[11px] text-[var(--text-secondary)]">
            개인 구글 계정에 Apps Script 웹앱 1개를 배포해 두면 1시간 OAuth 만료 없이 앱을 열 때마다 자동으로 토큰을 갱신합니다.
          </p>

          {showBridgeGuide && (
            <div className="app-subtle rounded-xl p-3 text-[11px] space-y-2 leading-relaxed text-[var(--text-secondary)]">
              <p className="font-bold text-[var(--text-primary)]">
                2분 설치 방법 (script.google.com)
              </p>
              <ol className="list-decimal pl-4 space-y-1">
                <li>
                  먼저 아래 <b>비밀키 생성</b> 버튼을 눌러 비밀키를 만드세요.
                </li>
                <li>
                  <a
                    href="https://script.google.com/home/start"
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-semibold text-[var(--accent-primary)]"
                  >
                    script.google.com
                  </a>{' '}
                  접속 → <b>새 프로젝트</b> 생성 → 좌측 톱니바퀴(프로젝트 설정)에서{' '}
                  <b>&quot;편집기에서 appsscript.json 매니페스트 파일 표시&quot;</b> 체크.
                </li>
                <li>
                  <code>appsscript.json</code> 파일 내용을 지우고 아래 <b>appsscript.json 복사</b> 내용으로 덮어씁니다.
                </li>
                <li>
                  <code>Code.gs</code>(또는 <code>코드.gs</code>) 내용을 지우고 아래 <b>Code.gs 복사</b> 내용(비밀키 자동 포함)을 붙여넣어 저장합니다.
                </li>
                <li>
                  우측 상단 <b>배포 → 새 배포 → 웹 앱</b> 선택 → 다음 사용자로 실행: <b>나</b>, 액세스 권한: <b>모든 사용자</b> → <b>배포</b> → 권한 허용 → 나온 <b>웹 앱 URL</b>을 아래에 붙여넣고 <b>브리지 연결 및 동기화</b>를 누르세요.
                </li>
              </ol>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleCopyBridgePart('manifest')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg app-card border border-[var(--border-subtle)] font-bold text-[var(--accent-primary)]"
                >
                  {copiedBridgePart === 'manifest' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedBridgePart === 'manifest' ? 'appsscript.json 복사됨!' : 'appsscript.json 복사'}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyBridgePart('code')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg app-card border border-[var(--border-subtle)] font-bold text-[var(--accent-primary)]"
                >
                  {copiedBridgePart === 'code' ? <Check size={12} /> : <Copy size={12} />}
                  {copiedBridgePart === 'code' ? 'Code.gs 복사됨!' : 'Code.gs 복사'}
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <input
              type="url"
              value={appsScriptUrl}
              onChange={(e) => setAppsScriptUrl(e.target.value)}
              placeholder="Apps Script 웹앱 URL (https://script.google.com/macros/s/.../exec)"
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={appsScriptSecret}
                onChange={(e) => setAppsScriptSecret(e.target.value)}
                placeholder="개인 비밀키 (16자 이상 권장)"
                className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
              />
              <button
                type="button"
                onClick={generateRandomSecret}
                className="px-3 py-2 rounded-xl app-subtle text-xs font-bold shrink-0"
              >
                비밀키 생성
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleConnectBridge}
                className="flex-1 py-2 px-3 rounded-xl text-white text-xs font-bold"
                style={{ backgroundColor: 'var(--accent-primary)' }}
              >
                브리지 연결 및 동기화
              </button>
              {hasAppsScriptBridge(syncConfig) && (
                <button
                  type="button"
                  onClick={handleDisconnectBridge}
                  className="py-2 px-3 rounded-xl app-subtle text-xs font-bold text-rose-500"
                >
                  브리지 해제
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Spouse sharing code */}
        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold flex items-center gap-1">
              <Share2 size={13} /> 배우자와 설정 공유
            </span>
            <button
              type="button"
              onClick={handleCopyShareCode}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg app-subtle text-[11px] font-bold text-[var(--accent-primary)]"
            >
              {copiedShare ? <Check size={12} /> : <Copy size={12} />}
              {copiedShare ? '복사 완료!' : '내 설정 코드 복사'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={sharePaste}
              onChange={(e) => setSharePaste(e.target.value)}
              placeholder="배우자에게 받은 공유 코드를 붙여넣으세요"
              className="flex-1 px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
            <button
              type="button"
              onClick={handleApplyShareCode}
              className="px-3 py-1.5 rounded-xl app-subtle text-xs font-bold"
            >
              적용
            </button>
          </div>
        </div>
      </div>

      {/* 3. Baby Profile & App Preferences */}
      <form onSubmit={handleSaveProfile} className="app-card rounded-2xl p-4 space-y-3">
        <h2 className="font-bold text-sm">아기 프로필 및 화면 설정</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">아기 이름</span>
            <input
              type="text"
              value={babyName}
              onChange={(e) => setBabyName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">생년월일</span>
            <input
              type="date"
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="w-full px-2 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">성별 (성장곡선)</span>
            <select
              value={gender}
              onChange={(e) => setGender(e.target.value as BabyGender)}
              className="w-full px-2.5 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-xs"
            >
              <option value="boy">남아</option>
              <option value="girl">여아</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">사용자정의 버튼</span>
            <input
              type="text"
              value={customSlotLabel}
              onChange={(e) => setCustomSlotLabel(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1">
            <KeyRound size={11} /> 선택: 앱 내장 Gemini API 키 (기기에만 저장)
          </span>
          <input
            type="password"
            value={geminiApiKey}
            onChange={(e) => setGeminiApiKey(e.target.value)}
            placeholder="AIza..."
            className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
          />
        </label>

        <div className="flex items-center gap-2">
          <button
            type="submit"
            onClick={handleSaveSyncSettings}
            className="flex-1 py-2.5 rounded-xl text-white text-xs font-bold"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            프로필 · 설정 저장
          </button>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="px-3.5 py-2.5 rounded-xl app-subtle text-xs font-bold flex items-center gap-1.5"
          >
            {darkMode ? <Sun size={14} /> : <Moon size={14} />}
            {darkMode ? '라이트모드' : '새벽 다크모드'}
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="px-3.5 py-2.5 rounded-xl app-subtle text-xs font-bold flex items-center gap-1"
          >
            <Download size={14} /> JSON 백업
          </button>
        </div>
      </form>
    </div>
  );
}
