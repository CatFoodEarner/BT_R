declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            include_granted_scopes?: boolean;
            hint?: string;
            callback: (resp: TokenResponse) => void;
            error_callback?: (err: unknown) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
          revoke: (token: string, cb?: () => void) => void;
        };
      };
    };
  }
}

export interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

export interface GoogleUserInfo {
  email: string;
  name: string;
  picture?: string;
}

export interface AccessTokenOptions {
  interactive?: boolean;
  forceConsent?: boolean;
  loginHint?: string;
}

const TOKEN_STORAGE_KEY = 'agisigan_oauth_cache';
const DRIVE_SCOPE_FULL = 'https://www.googleapis.com/auth/drive';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
const DRIVE_SCOPES = [
  DRIVE_SCOPE_FULL,
  CALENDAR_SCOPE,
  TASKS_SCOPE,
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

let gsiLoadPromise: Promise<void> | null = null;
let cachedToken: string | null = null;
let tokenExpiresAt = 0;
let grantedDriveScope = false;
let grantedCalendarScope = false;
let grantedTasksScope = false;

interface StoredTokenCache {
  token: string;
  expiresAt: number;
  driveScope: boolean;
  calendarScope: boolean;
  tasksScope?: boolean;
}

function hydrateTokenFromStorage(): void {
  if (cachedToken) return;
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<StoredTokenCache>;
    if (parsed.token && typeof parsed.expiresAt === 'number' && Date.now() < parsed.expiresAt - 60_000) {
      cachedToken = parsed.token;
      tokenExpiresAt = parsed.expiresAt;
      grantedDriveScope = Boolean(parsed.driveScope);
      grantedCalendarScope = Boolean(parsed.calendarScope);
      grantedTasksScope = Boolean(parsed.tasksScope);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function saveTokenToStorage(cache: StoredTokenCache): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore
  }
}

hydrateTokenFromStorage();

export function loadGsiScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () =>
        reject(new Error('Google 로그인 스크립트를 불러오지 못했습니다.'))
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('네트워크 오프라인 또는 Google 로그인 스크립트 로드 실패'));
    };
    document.head.appendChild(script);
  });
  return gsiLoadPromise;
}

export function getCachedAccessToken(): string | null {
  hydrateTokenFromStorage();
  if (cachedToken && grantedDriveScope && Date.now() < tokenExpiresAt - 60_000) {
    return cachedToken;
  }
  return null;
}

export function clearCachedAccessToken(): void {
  if (cachedToken && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(cachedToken);
    } catch {
      // ignore
    }
  }
  cachedToken = null;
  tokenExpiresAt = 0;
  grantedDriveScope = false;
  grantedCalendarScope = false;
  grantedTasksScope = false;
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function hasGrantedCalendarScope(): boolean {
  hydrateTokenFromStorage();
  return grantedCalendarScope;
}

export function hasGrantedTasksScope(): boolean {
  hydrateTokenFromStorage();
  return grantedTasksScope;
}

function hasDriveScope(scopeStr?: string): boolean {
  if (!scopeStr) return true;
  return /(?:^|\s)https:\/\/www\.googleapis\.com\/auth\/drive(?:\s|$)/.test(scopeStr);
}

function hasCalendarScope(scopeStr?: string): boolean {
  if (!scopeStr) return true;
  return /(?:^|\s)https:\/\/www\.googleapis\.com\/auth\/calendar(?:\s|$)/.test(scopeStr);
}

function hasTasksScope(scopeStr?: string): boolean {
  if (!scopeStr) return true;
  return /(?:^|\s)https:\/\/www\.googleapis\.com\/auth\/tasks(?:\s|$)/.test(scopeStr);
}

function runGsiTokenRequest(
  clientId: string,
  prompt: string,
  loginHint?: string
): Promise<string> {
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    return Promise.reject(new Error('Google OAuth 클라이언트를 초기화할 수 없습니다.'));
  }

  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: DRIVE_SCOPES,
      include_granted_scopes: true,
      ...(loginHint ? { hint: loginHint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google 인증 실패'));
          return;
        }
        if (!hasDriveScope(resp.scope)) {
          clearCachedAccessToken();
          reject(
            new Error(
              'Google 로그인 동의 화면에서 "Google Drive의 모든 파일 보기, 수정, 만들기 및 삭제" 체크박스를 선택한 뒤 [계속]을 눌러주세요.'
            )
          );
          return;
        }
        const expiresAt = Date.now() + (resp.expires_in ?? 3600) * 1000;
        const calGranted = hasCalendarScope(resp.scope);
        const tasksGranted = hasTasksScope(resp.scope);
        cachedToken = resp.access_token;
        tokenExpiresAt = expiresAt;
        grantedDriveScope = true;
        grantedCalendarScope = calGranted;
        grantedTasksScope = tasksGranted;
        saveTokenToStorage({
          token: resp.access_token,
          expiresAt,
          driveScope: true,
          calendarScope: calGranted,
          tasksScope: tasksGranted,
        });
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err instanceof Error ? err.message : 'Google 로그인 창이 닫혔습니다.'));
      },
    });
    client.requestAccessToken({ prompt });
  });
}

export async function requestGoogleAccessToken(
  clientId: string,
  optsOrInteractive: AccessTokenOptions | boolean = true
): Promise<string> {
  const opts: AccessTokenOptions =
    typeof optsOrInteractive === 'boolean'
      ? { interactive: optsOrInteractive }
      : optsOrInteractive;
  const interactive = opts.interactive ?? true;
  const forceConsent = opts.forceConsent ?? false;
  const loginHint = opts.loginHint;

  if (!forceConsent) {
    const existing = getCachedAccessToken();
    if (existing) return existing;
  }

  if (!clientId.trim()) {
    throw new Error('Google OAuth Client ID가 설정되지 않았습니다.');
  }

  await loadGsiScript();

  // If user already signed in previously and did not request forced reconnect,
  // try silent refresh first so no repeated account picker/consent screen appears.
  if (!forceConsent && loginHint) {
    try {
      return await runGsiTokenRequest(clientId, '', loginHint);
    } catch (silentErr) {
      if (!interactive) throw silentErr;
    }
  }

  if (!interactive) {
    throw new Error('백그라운드 Google 토큰 갱신이 필요합니다.');
  }

  return runGsiTokenRequest(
    clientId,
    forceConsent ? 'consent select_account' : 'consent',
    loginHint
  );
}

export async function fetchGoogleUserInfo(accessToken: string): Promise<GoogleUserInfo> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`사용자 정보 조회 실패 (${res.status})`);
  }
  const data = (await res.json()) as { email?: string; name?: string; picture?: string };
  return {
    email: data.email || '',
    name: data.name || data.email || '양육자',
    picture: data.picture,
  };
}
