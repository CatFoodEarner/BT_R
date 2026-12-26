import { useState } from 'react';
import { format } from 'date-fns';
import {
  Bell,
  CheckCircle2,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { deleteSchedule, saveRecord, saveSchedule } from '../db/database';
import { buildAiTextContext } from '../sync/aiDocGenerator';
import {
  type BabyProfile,
  type BabyRecord,
  RECORD_META,
  type RecordType,
  type ScheduleItem,
  type SyncConfig,
} from '../types/baby';
import type { ParentingPrediction } from '../utils/predictions';
import { formatElapsedKorean } from '../utils/stats';

interface Props {
  profile: BabyProfile;
  records: BabyRecord[];
  schedules: ScheduleItem[];
  predictions: ParentingPrediction;
  syncConfig: SyncConfig;
  isSyncing: boolean;
  onForceUpdateAiDocs: () => Promise<void>;
}

export function ScheduleAiTab({
  profile,
  records,
  schedules,
  predictions,
  syncConfig,
  isSyncing,
  onForceUpdateAiDocs,
}: Props) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<RecordType>('bath');
  const [intervalHours, setIntervalHours] = useState('48');
  const [timeOfDay, setTimeOfDay] = useState('19:30');
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);

  // Built-in optional Gemini API chat
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  const activeSchedules = schedules.filter((s) => !s.deletedAt);

  const geminiPrompts = [
    `Google Tasks의 '아기시간' 목록 할 일 메모만 확인해서 마지막 목욕과 어제 수유·이유식 합계 알려줘.`,
    `Google Tasks의 '아기시간' 목록에서 어제 밤잠을 몇 시에 잤는지 짧게 알려줘.`,
    `방금 분유 140ml 먹었어, 캘린더에 [기록] 일정으로 추가해줘.`,
    `방금 낮잠 끝났어, 캘린더에 [기록] 낮잠 종료 일정으로 추가해줘.`,
    `OK Google, 오늘 아기시간 일정 읽어줘`,
    `제미나이, 캘린더에서 어제 [요약] 일정 찾아서 수유·이유식·수면 요약해줘.`,
  ];

  const gemInstruction = `[일일 루틴 로그 조회 및 캘린더 일정 기록 규칙]
1. 조회: 일상 케어, 식사, 수면, 위생, 컨디션 현황이나 통계를 물어보면 Google Drive나 Google Keep을 검색하지 말고, Google Tasks의 '아기시간' 목록과 Google Calendar(오늘·어제 일정)만 조회해 1~2문장으로 답한다. 캘린더에 '[기록]' 일정이 아직 남아 있으면 요약에 합산해 답한다.
2. 추가: 사용자가 방금 한 활동의 등록·추가를 요청하면 Google Keep과 Google Drive는 절대 사용하지 말고, 반드시 Google Calendar에 새 일정(Event)으로 1건 생성한다. ('아기시간' 캘린더가 있으면 우선 사용하고, 지정이 안 되면 기본 캘린더에 생성한다.)
   - 일정 제목: [기록] 항목 내용 (예: [기록] 분유 140ml / [기록] 물 30ml / [기록] 이유식 소고기미음 80g / [기록] 낮잠 시작 / [기록] 낮잠 종료 / [기록] 밤잠 시작 / [기록] 밤잠 종료 / [기록] 체온 36.8도)
   - 수면 시작·종료: 시작 시에는 '[기록] 낮잠 시작' 또는 '[기록] 밤잠 시작', 종료/기상 시에는 해당 시각으로 '[기록] 낮잠 종료' 또는 '[기록] 밤잠 종료'로 생성한다. (시작~종료 구간이 한 번에 주어지면 시작~종료 시각으로 '[기록] 낮잠' 또는 '[기록] 밤잠'을 생성한다.)
   - 시간 설정: 단일 시점(분유·물·이유식·위생 등)은 해당 시각으로 생성한다. 시각 언급이 없으면 현재 시각을 사용한다.
   - 추가 후에는 등록한 시각과 내용만 한 문장으로 짧게 확인한다.`;

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await saveSchedule({
      id: crypto.randomUUID(),
      title: title.trim(),
      category,
      intervalHours: intervalHours ? parseInt(intervalHours, 10) : undefined,
      timeOfDay: timeOfDay || undefined,
      enabled: true,
      notifyEnabled: false,
      updatedAt: new Date().toISOString(),
    });
    setTitle('');
    setShowAddForm(false);
  };

  const handleCompleteSchedule = async (s: ScheduleItem) => {
    const now = new Date();
    const nowIso = format(now, "yyyy-MM-dd'T'HH:mm:00");
    await saveRecord({
      id: crypto.randomUUID(),
      type: s.category,
      startTime: nowIso,
      customLabel: s.customLabel || (s.category === 'other' || s.category === 'custom_a' ? s.title : undefined),
      memo: `일정 완료: ${s.title}`,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      createdBy: syncConfig.caregiverName || '엄마',
    });
    await saveSchedule({
      ...s,
      lastCompletedAt: now.toISOString(),
    });
  };

  const handleRequestNotif = async () => {
    if (!('Notification' in window)) {
      alert('이 브라우저는 웹 알림을 지원하지 않습니다.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      new Notification('아기시간 알림 활성화', {
        body: `${profile.name} 육아 일정 알림을 받을 준비가 되었어요!`,
      });
    }
  };

  const handleCopyPrompt = async (p: string) => {
    await navigator.clipboard.writeText(p);
    setCopiedPrompt(p);
    setTimeout(() => setCopiedPrompt(null), 2000);
  };

  const handleAskGeminiDirect = async (customPrompt?: string) => {
    const q = (customPrompt ?? aiQuestion).trim();
    if (!q) return;
    if (!syncConfig.geminiApiKey) {
      setAiAnswer('설정 탭에서 개인 Gemini API 키를 입력하면 앱 안에서 바로 분석을 받을 수 있어요.');
      return;
    }
    setAiLoading(true);
    setAiAnswer('');
    try {
      const ctx = buildAiTextContext(profile, records, activeSchedules, predictions);
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': syncConfig.geminiApiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `당신은 다정하고 정확한 한국어 소아·육아 비서입니다. 아래는 아기 "${profile.name}"의 실제 최신 육아 기록입니다. 데이터에 근거해서 명확히 답하고, 육아 수행 일정 제안이 필요하면 구체적 시간으로 안내하세요.\n\n${ctx}\n\n질문: ${q}`,
                  },
                ],
              },
            ],
          }),
        }
      );
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        error?: { message?: string };
      };
      if (data.error) {
        setAiAnswer(`오류: ${data.error.message}`);
      } else {
        setAiAnswer(data.candidates?.[0]?.content?.parts?.[0]?.text ?? '응답을 생성하지 못했습니다.');
      }
    } catch (err) {
      setAiAnswer(`요청 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-4 pb-4">
      {/* Predictions Card */}
      <div className="app-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm flex items-center gap-1.5">
            <Sparkles size={16} className="text-[var(--accent-primary)]" /> 패턴 기반 예상 일정
          </h2>
          <span className="text-[11px] text-[var(--text-secondary)]">최근 7일 평균</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="app-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">다음 수유 예상</div>
            <div className="font-extrabold text-sm mt-0.5">
              {predictions.nextFeedDisplay ?? '데이터 부족'}
            </div>
            {predictions.avgFeedIntervalMin && (
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                평균 간격 {predictions.avgFeedIntervalMin}분
              </div>
            )}
          </div>
          <div className="app-subtle rounded-xl p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">다음 낮잠 예상</div>
            <div className="font-extrabold text-sm mt-0.5">
              {predictions.nextNapDisplay ?? '데이터 부족'}
            </div>
            {predictions.avgWakeWindowMin && (
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                평균 깨시 {predictions.avgWakeWindowMin}분
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Gemini App Integration Card */}
      <div className="app-card rounded-2xl p-4 space-y-3 border-[var(--accent-lavender)]">
        <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-bold text-sm">1홉 초고속 Gemini · Google Tasks · Calendar 연동</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            <b>Google Tasks(아기시간)</b> 단 1회 조회로 4~7초 만에 바로 답하고, <b>캘린더</b>에는 최근 3일 요약이 저장됩니다.
          </p>
        </div>
        <button
          type="button"
          disabled={isSyncing || !syncConfig.clientId}
          onClick={onForceUpdateAiDocs}
          className="shrink-0 flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white disabled:opacity-40"
          style={{ backgroundColor: 'var(--accent-primary)' }}
        >
          <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
          지금 갱신
        </button>
      </div>

      {/* 1. Google Tasks 1-Hop Status */}
      <div className="app-subtle rounded-xl p-3 space-y-1.5 text-xs border border-[var(--accent-lavender)]/40">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-[var(--accent-primary)]">
            1) Google Tasks (1홉 최속 · 추천)
          </span>
          {syncConfig.lastTasksSyncAt && (
            <a
              href="https://tasks.google.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-bold text-[var(--accent-primary)] hover:underline shrink-0"
            >
              Tasks 열기 <ExternalLink size={12} />
            </a>
          )}
        </div>
        {syncConfig.tasksSyncError ? (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            {syncConfig.tasksSyncError}
          </p>
        ) : syncConfig.lastTasksSyncAt ? (
          <p className="text-[11px] text-[var(--text-secondary)]">
            [{syncConfig.tasksTarget === 'default' ? '기본 목록' : syncConfig.tasksListName || '아기시간'}] 할 일 2개 동기화됨 ·{' '}
            {formatElapsedKorean(syncConfig.lastTasksSyncAt)}
          </p>
        ) : (
          <p className="text-[11px] text-[var(--text-secondary)]">
            설정 탭에서 Google 재로그인 시 「아기시간」 할 일 목록이 자동 생성되어 1홉으로 조회됩니다.
          </p>
        )}
      </div>

      {/* 2. Dedicated Calendar Status */}
      <div className="app-subtle rounded-xl p-3 space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold">
            2) Google Calendar (오늘·어제·그저께 일별 요약)
          </span>
          {syncConfig.calendarId && (
            <a
              href="https://calendar.google.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-bold text-[var(--accent-primary)] hover:underline shrink-0"
            >
              캘린더 열기 <ExternalLink size={12} />
            </a>
          )}
        </div>
        {syncConfig.calendarSyncError ? (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            {syncConfig.calendarSyncError}
          </p>
        ) : syncConfig.lastCalendarSyncAt ? (
          <p className="text-[11px] text-[var(--text-secondary)]">
            [{syncConfig.calendarTarget === 'primary' ? '기본 캘린더' : syncConfig.calendarName || '아기시간'}] 동기화됨 ·{' '}
            {formatElapsedKorean(syncConfig.lastCalendarSyncAt)}
          </p>
        ) : (
          <p className="text-[11px] text-[var(--text-secondary)]">
            설정 탭에서 Google 로그인하면 전용 「아기시간」 캘린더가 자동 생성·갱신됩니다.
          </p>
        )}
      </div>

      {/* 3. 2-Tier Drive Docs Status */}
      {syncConfig.aiQuickDocId || syncConfig.aiDocId ? (
        <div className="app-subtle rounded-xl p-3 space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold">3) Drive AI 문서 (지금현황 · 상세14일)</span>
              <span className="text-[11px] text-[var(--text-secondary)]">
                {syncConfig.lastAiDocSyncAt
                  ? formatElapsedKorean(syncConfig.lastAiDocSyncAt)
                  : '방금'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {syncConfig.aiQuickDocId && (
                <a
                  href={`https://docs.google.com/document/d/${syncConfig.aiQuickDocId}/edit`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg app-card border border-[var(--border-subtle)] font-bold text-[var(--accent-primary)] hover:underline"
                >
                  ⚡ 지금현황 (초경량) <ExternalLink size={11} />
                </a>
              )}
              {syncConfig.aiDocId && (
                <a
                  href={`https://docs.google.com/document/d/${syncConfig.aiDocId}/edit`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg app-card border border-[var(--border-subtle)] font-semibold text-[var(--text-secondary)] hover:underline"
                >
                  상세기록 (14일) <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs app-subtle rounded-xl px-3 py-2 text-[var(--text-secondary)]">
            설정 탭에서 Google을 연결하면 초경량 지금현황 문서와 캘린더가 자동 생성됩니다.
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
              빠른 음성 / 질문 예시 (탭하여 복사)
            </span>
            <button
              type="button"
              onClick={() => handleCopyPrompt(gemInstruction)}
              className="text-[11px] font-bold text-[var(--accent-primary)] hover:underline flex items-center gap-1"
            >
              <Copy size={11} />
              {copiedPrompt === gemInstruction ? '지침 복사됨!' : 'Gemini Gem 맞춤 지침 복사'}
            </button>
          </div>
          {geminiPrompts.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => handleCopyPrompt(p)}
              className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl app-subtle hover:brightness-95 text-xs transition"
            >
              <span className="line-clamp-2">{p}</span>
              <span className="shrink-0 text-[10px] font-bold text-[var(--accent-primary)] flex items-center gap-1">
                <Copy size={12} />
                {copiedPrompt === p ? '복사됨!' : '복사'}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Parenting Routine Checklist */}
      <div className="app-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm">육아 수행 일정 & 루틴</h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRequestNotif}
              className="p-1.5 rounded-xl app-subtle text-[var(--text-secondary)]"
              title="브라우저 알림 권한 허용"
            >
              <Bell size={15} />
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold app-subtle text-[var(--accent-primary)]"
            >
              <Plus size={14} /> 일정 추가
            </button>
          </div>
        </div>

        {showAddForm && (
          <form onSubmit={handleAddSchedule} className="app-subtle rounded-2xl p-3 space-y-2.5">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 목욕하기, 안약 넣기, 비타민D"
              className="w-full px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-sm"
              required
            />
            <div className="grid grid-cols-3 gap-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as RecordType)}
                className="px-2 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-xs"
              >
                {Object.values(RECORD_META).map((m) => (
                  <option key={m.type} value={m.type}>
                    {m.label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={intervalHours}
                onChange={(e) => setIntervalHours(e.target.value)}
                placeholder="주기(시간)"
                className="px-2 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-xs"
              />
              <input
                type="time"
                value={timeOfDay}
                onChange={(e) => setTimeOfDay(e.target.value)}
                className="px-2 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-xs"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 rounded-xl text-white text-xs font-bold"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              일정 저장
            </button>
          </form>
        )}

        {activeSchedules.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)] text-center py-3">
            목욕 주기, 안약, 비타민D 등 반복 일정을 등록해 보세요.
          </p>
        ) : (
          <div className="space-y-2">
            {activeSchedules.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl app-subtle"
              >
                <div className="min-w-0">
                  <div className="font-bold text-sm truncate">{s.title}</div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    {s.timeOfDay ? `${s.timeOfDay}` : ''}
                    {s.intervalHours ? ` · ${s.intervalHours}시간마다` : ''}
                    {s.lastCompletedAt ? ` · 최근 ${formatElapsedKorean(s.lastCompletedAt)}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCompleteSchedule(s)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-white text-xs font-bold"
                    style={{ backgroundColor: RECORD_META[s.category].color }}
                  >
                    <CheckCircle2 size={13} /> 완료+기록
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSchedule(s.id)}
                    className="p-1.5 rounded-xl text-[var(--text-secondary)] hover:text-rose-500"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Optional In-app Gemini Assistant */}
      <div className="app-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm">앱 내장 Gemini AI 빠른 질의 (선택)</h2>
          <button
            type="button"
            onClick={() =>
              handleAskGeminiDirect(
                '오늘까지의 최근 수유·수면·배변·목욕 기록을 분석해서 현재 상태와 오늘 남은 육아 일정을 브리핑해줘.'
              )
            }
            disabled={aiLoading}
            className="text-xs font-bold text-[var(--accent-primary)] hover:underline"
          >
            오늘 브리핑 실행
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={aiQuestion}
            onChange={(e) => setAiQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAskGeminiDirect();
            }}
            placeholder="예: 마지막으로 목욕한 게 언제지? 요즘 낮잠 패턴 어때?"
            className="flex-1 px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-transparent text-xs"
          />
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => handleAskGeminiDirect()}
            className="p-2.5 rounded-xl text-white shrink-0 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            <Send size={14} />
          </button>
        </div>

        {aiLoading && (
          <div className="text-xs text-[var(--text-secondary)] py-2">Gemini가 기록을 분석 중...</div>
        )}
        {aiAnswer && (
          <div className="app-subtle rounded-xl p-3 text-xs whitespace-pre-wrap leading-relaxed">
            {aiAnswer}
          </div>
        )}
      </div>
    </div>
  );
}
