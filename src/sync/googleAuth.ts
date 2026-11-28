declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            include_granted_scopes?: boolean;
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

const DRIVE_SCOPE_FULL = 'https://www.googleapis.com/auth/drive';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
const DRIVE_SCOPES = [
  DRIVE_SCOPE_FULL,
  CALENDAR_SCOPE,
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

let gsiLoadPromise: Promise<void> | null = null;
let cachedToken: string | null = null;
let tokenExpiresAt = 0;
let grantedDriveScope = false;
let grantedCalendarScope = false;

export function loadGsiScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Google 로그인 스크립트를 불러오지 못했습니다.')));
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
  if (cachedToken && grantedDriveScope && Date.now() < tokenExpiresAt - 30_000) {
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
}

export function hasGrantedCalendarScope(): boolean {
  return grantedCalendarScope;
}

function hasDriveScope(scopeStr?: string): boolean {
  if (!scopeStr) return true; // If GIS omits scope in response, verify on API call
  return /(?:^|\s)https:\/\/www\.googleapis\.com\/auth\/drive(?:\s|$)/.test(scopeStr);
}

function hasCalendarScope(scopeStr?: string): boolean {
  if (!scopeStr) return true;
  return /(?:^|\s)https:\/\/www\.googleapis\.com\/auth\/calendar(?:\s|$)/.test(scopeStr);
}

export async function requestGoogleAccessToken(
  clientId: string,
  interactive = true
): Promise<string> {
  const existing = getCachedAccessToken();
  if (existing && !interactive) return existing;
  if (existing && interactive && grantedDriveScope) return existing;

  if (!clientId.trim()) {
    throw new Error('Google OAuth Client ID가 설정되지 않았습니다.');
  }

  await loadGsiScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google OAuth 클라이언트를 초기화할 수 없습니다.');
  }

  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId.trim(),
      scope: DRIVE_SCOPES,
      include_granted_scopes: true,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google 인증 실패'));
          return;
        }
        if (!hasDriveScope(resp.scope)) {
          cachedToken = null;
          tokenExpiresAt = 0;
          grantedDriveScope = false;
          grantedCalendarScope = false;
          reject(
            new Error(
              'Google 로그인 동의 화면에서 "Google Drive의 모든 파일 보기, 수정, 만들기 및 삭제" 체크박스를 선택한 뒤 [계속]을 눌러주세요.'
            )
          );
          return;
        }
        cachedToken = resp.access_token;
        tokenExpiresAt = Date.now() + (resp.expires_in ?? 3600) * 1000;
        grantedDriveScope = true;
        grantedCalendarScope = hasCalendarScope(resp.scope);
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err instanceof Error ? err.message : 'Google 로그인 창이 닫혔습니다.'));
      },
    });
    client.requestAccessToken({ prompt: interactive ? 'consent select_account' : '' });
  });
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
