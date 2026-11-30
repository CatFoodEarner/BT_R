import { clearCachedAccessToken } from './googleAuth';

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{3,200}$/;

function assertValidDriveId(id: string, label = 'Drive ID'): string {
  const trimmed = id.trim();
  if (!DRIVE_ID_RE.test(trimmed)) {
    throw new Error(`유효하지 않은 ${label} 형식입니다.`);
  }
  return trimmed;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function authFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const isInsufficientScope =
      res.status === 403 &&
      (body.includes('insufficient authentication scopes') ||
        body.includes('Insufficient Permission'));

    if (res.status === 401 || isInsufficientScope) {
      clearCachedAccessToken();
    }
    if (isInsufficientScope) {
      throw new Error(
        'Google Drive 권한이 부여되지 않았습니다 (403).\n' +
          '1) 다시 로그인할 때 동의 화면에서 "Google Drive의 모든 파일..." 체크박스를 꼭 체크해 주세요.\n' +
          '2) Google Cloud Console → OAuth 동의 화면 → 데이터 액세스(범위)에 ".../auth/drive"가 등록되어 있는지 확인해 주세요.'
      );
    }
    throw new Error(`Google Drive API 오류 (${res.status}): ${body.slice(0, 200)}`);
  }
  return res;
}

export async function listFilesInFolder(
  token: string,
  folderId: string,
  extraQuery = ''
): Promise<DriveFileMeta[]> {
  const safeFolderId = assertValidDriveId(folderId, 'folderId');
  const qParts = [`'${safeFolderId}' in parents`, 'trashed = false'];
  if (extraQuery) qParts.push(extraQuery);
  const q = encodeURIComponent(qParts.join(' and '));
  const fields = encodeURIComponent('files(id,name,mimeType,modifiedTime,webViewLink)');
  const res = await authFetch(
    `${DRIVE_API}/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  return data.files ?? [];
}

export async function findOrCreateFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<DriveFileMeta> {
  const safeParentId = parentId ? assertValidDriveId(parentId, 'parentId') : undefined;
  const parentClause = safeParentId ? `'${safeParentId}' in parents` : `'root' in parents`;
  const escaped = escapeDriveQueryValue(name);
  const q = encodeURIComponent(
    `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and ${parentClause} and trashed = false`
  );
  const res = await authFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  if (data.files && data.files.length > 0) {
    return data.files[0];
  }

  const createRes = await authFetch(`${DRIVE_API}/files?fields=id,name,mimeType,webViewLink`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(safeParentId ? { parents: [safeParentId] } : {}),
    }),
  });
  return (await createRes.json()) as DriveFileMeta;
}

export async function findSharedFolderByName(
  token: string,
  name: string
): Promise<DriveFileMeta[]> {
  const escaped = escapeDriveQueryValue(name);
  const q = encodeURIComponent(
    `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const res = await authFetch(
    `${DRIVE_API}/files?q=${q}&fields=files(id,name,mimeType,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  const data = (await res.json()) as { files?: DriveFileMeta[] };
  return data.files ?? [];
}

export async function downloadFileText(token: string, fileId: string): Promise<string> {
  const safeId = assertValidDriveId(fileId, 'fileId');
  const res = await authFetch(
    `${DRIVE_API}/files/${encodeURIComponent(safeId)}?alt=media&supportsAllDrives=true`,
    token
  );
  return res.text();
}

export async function downloadFileBlob(token: string, fileId: string): Promise<Blob> {
  const safeId = assertValidDriveId(fileId, 'fileId');
  const res = await authFetch(
    `${DRIVE_API}/files/${encodeURIComponent(safeId)}?alt=media&supportsAllDrives=true`,
    token
  );
  return res.blob();
}

async function multipartUpload(
  token: string,
  metadata: Record<string, unknown>,
  content: string | Blob,
  contentMimeType: string,
  existingFileId?: string
): Promise<DriveFileMeta> {
  const safeExistingId = existingFileId ? assertValidDriveId(existingFileId, 'fileId') : undefined;
  const boundary = `agisigan_${Math.random().toString(36).slice(2)}`;
  const metaPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
    metadata
  )}\r\n--${boundary}\r\nContent-Type: ${contentMimeType}\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;

  const bodyBlob =
    typeof content === 'string'
      ? new Blob([metaPart, content, closing], { type: `multipart/related; boundary=${boundary}` })
      : new Blob([metaPart, content, closing], { type: `multipart/related; boundary=${boundary}` });

  const url = safeExistingId
    ? `${UPLOAD_API}/files/${encodeURIComponent(
        safeExistingId
      )}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink&supportsAllDrives=true`
    : `${UPLOAD_API}/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink&supportsAllDrives=true`;

  const res = await authFetch(url, token, {
    method: safeExistingId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: bodyBlob,
  });
  return (await res.json()) as DriveFileMeta;
}

export async function upsertJsonFile(
  token: string,
  folderId: string,
  fileName: string,
  data: unknown,
  existingFileId?: string
): Promise<DriveFileMeta> {
  const jsonText = JSON.stringify(data);
  const metadata = existingFileId
    ? { name: fileName }
    : { name: fileName, parents: [folderId], mimeType: 'application/json' };
  return multipartUpload(token, metadata, jsonText, 'application/json; charset=UTF-8', existingFileId);
}

/**
 * Create or overwrite a native Google Doc from HTML so Gemini App (@Google Drive)
 * reads it directly with full structure and headings.
 */
export async function upsertGoogleDocFromHtml(
  token: string,
  folderId: string,
  docTitle: string,
  htmlContent: string,
  existingFileId?: string
): Promise<DriveFileMeta> {
  const metadata = existingFileId
    ? { name: docTitle }
    : {
        name: docTitle,
        parents: [folderId],
        mimeType: 'application/vnd.google-apps.document',
      };
  return multipartUpload(token, metadata, htmlContent, 'text/html; charset=UTF-8', existingFileId);
}

/**
 * Create or overwrite a native Google Sheet from UTF-8 CSV for longitudinal stats queries.
 */
export async function upsertGoogleSheetFromCsv(
  token: string,
  folderId: string,
  sheetTitle: string,
  csvContent: string,
  existingFileId?: string
): Promise<DriveFileMeta> {
  const metadata = existingFileId
    ? { name: sheetTitle }
    : {
        name: sheetTitle,
        parents: [folderId],
        mimeType: 'application/vnd.google-apps.spreadsheet',
      };
  return multipartUpload(token, metadata, csvContent, 'text/csv; charset=UTF-8', existingFileId);
}

export async function upsertBinaryFile(
  token: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  mimeType: string,
  existingFileId?: string
): Promise<DriveFileMeta> {
  const metadata = existingFileId
    ? { name: fileName }
    : { name: fileName, parents: [folderId], mimeType };
  return multipartUpload(token, metadata, blob, mimeType, existingFileId);
}

export async function trashDriveFile(token: string, fileId: string): Promise<void> {
  const safeId = assertValidDriveId(fileId, 'fileId');
  await authFetch(`${DRIVE_API}/files/${encodeURIComponent(safeId)}?supportsAllDrives=true`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}
