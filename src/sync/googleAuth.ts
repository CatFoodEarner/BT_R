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
  appsScriptUrl?: string;
  appsScriptSecret?: string;
}

export function hasAppsScriptBridge(cfg: {
  appsScriptUrl?: string;
  appsScriptSecret?: string;
}): boolean {
  return Boolean(cfg.appsScriptUrl?.trim() && cfg.appsScriptSecret?.trim());
}

export const APPSSCRIPT_MANIFEST_JSON = JSON.stringify(
  {
    timeZone: 'Asia/Seoul',
    dependencies: {},
    exceptionLogging: 'STACKDRIVER',
    runtimeVersion: 'V8',
    webapp: {
      executeAs: 'USER_DEPLOYING',
      access: 'ANYONE_ANONYMOUS',
    },
    oauthScopes: [
      'https://www.googleapis.com/auth/drive',
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/tasks',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
    ],
  },
  null,
  2
);

export function buildAppsScriptCode(secret: string): string {
  const safeSecret = (secret || '여기에_비밀키_입력').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `const BRIDGE_SECRET = "${safeSecret}";

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  var maxLen = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < maxLen; i++) {
    var ca = i < a.length ? a.charCodeAt(i) : 0;
    var cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function doPost(e) {
  try {
    const cache = CacheService.getScriptCache();
    const failCount = parseInt(cache.get("bridge_fail_count") || "0", 10);
    if (failCount >= 5) {
      return jsonOut({ ok: false, error: "인증 시도가 너무 많아 15분간 차단되었습니다." });
    }
    const expectedSecret =
      PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET") || BRIDGE_SECRET;
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const body = JSON.parse(raw);
    if (!expectedSecret || !safeEqual(String(body.secret || ""), expectedSecret)) {
      cache.put("bridge_fail_count", String(failCount + 1), 900);
      return jsonOut({ ok: false, error: "비밀키가 일치하지 않습니다." });
    }
    cache.remove("bridge_fail_count");
    const token = ScriptApp.getOAuthToken();
    const email = Session.getActiveUser().getEmail() || "";
    return jsonOut({
      ok: true,
      access_token: token,
      expires_in: 3000,
      email: email
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doGet() {
  return jsonOut({ ok: true, status: "ready" });
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
}

export async function fetchAppsScriptAccessToken(
  webAppUrl: string,
  secret: string
): Promise<string> {
  const trimmedUrl = webAppUrl.trim();
  const trimmedSecret = secret.trim();
  if (!trimmedUrl.startsWith('https://script.google.com/')) {
    throw new Error('Apps Script 웹앱 URL은 https://script.google.com/ 으로 시작해야 합니다.');
  }
  if (trimmedSecret.length < 8) {
    throw new Error('개인 비밀키는 8자 이상으로 입력해 주세요.');
  }

  let res: Response;
  try {
    res = await fetch(trimmedUrl, {
      method: 'POST',
      mode: 'cors',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({ secret: trimmedSecret }),
    });
  } catch (err) {
    throw new Error(
      `Apps Script 브리지 연결 실패: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const text = await res.text().catch(() => '');
  let data: {
    ok?: boolean;
    access_token?: string;
    expires_in?: number;
    email?: string;
    error?: string;
  };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(
      `Apps Script 응답 형식 오류 (HTTP ${res.status}): 배포 시 액세스 권한을 "모든 사용자(Anyone)"로 설정했는지 확인해 주세요.`
    );
  }

  if (!res.ok || !data.ok || !data.access_token) {
    throw new Error(data.error || `Apps Script 토큰 발급 실패 (${res.status})`);
  }

  let driveOk = true;
  let calGranted = true;
  let tasksGranted = true;
  try {
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(
        data.access_token
      )}`
    );
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { scope?: string };
      if (info.scope) {
        driveOk = hasDriveScope(info.scope);
        calGranted = hasCalendarScope(info.scope);
        tasksGranted = hasTasksScope(info.scope);
      }
    }
  } catch {
    // Transient tokeninfo failure: rely on deployed manifest scopes
  }

  if (!driveOk) {
    clearCachedAccessToken();
    throw new Error(
      'Apps Script에 Google Drive 권한이 없습니다. appsscript.json을 붙여넣고 [새 배포] 또는 [배포 관리 → 새 버전]으로 다시 배포해 주세요.'
    );
  }

  const expiresAt = Date.now() + (data.expires_in ?? 3000) * 1000;
  cachedToken = data.access_token;
  tokenExpiresAt = expiresAt;
  grantedDriveScope = true;
  grantedCalendarScope = calGranted;
  grantedTasksScope = tasksGranted;
  saveTokenToStorage({
    token: data.access_token,
    expiresAt,
    driveScope: true,
    calendarScope: calGranted,
    tasksScope: tasksGranted,
  });

  return data.access_token;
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

  if (opts.appsScriptUrl?.trim() && opts.appsScriptSecret?.trim()) {
    return fetchAppsScriptAccessToken(opts.appsScriptUrl, opts.appsScriptSecret);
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
